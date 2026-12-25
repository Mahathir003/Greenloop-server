import { Router, Request, Response } from "express";
import Stripe from "stripe";
import { env, getPrimaryFrontendUrl } from "../config/env.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { CollectionRequestModel } from "../models/CollectionRequest.js";
import { PaymentModel } from "../models/Payment.js";
import { createNotification } from "../utils/notifications.js";
import { AppError } from "../middleware/errorHandler.js";

const router = Router();

function getStripe(): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw new AppError(
      "Stripe is not configured on the server. Add STRIPE_SECRET_KEY to greenloop-server/.env to enable payments.",
      503
    );
  }
  return new Stripe(env.STRIPE_SECRET_KEY);
}

// Shared idempotent verification helper (never trusts frontend directly!)
async function finalizeVerifiedStripeSession(session: Stripe.Checkout.Session) {
  const sessionId = session.id;
  const requestId = session.metadata?.requestId;
  if (!requestId) {
    throw new AppError("Stripe session missing request metadata.", 400);
  }

  const request = await CollectionRequestModel.findById(requestId);
  if (!request) {
    throw new AppError("Associated collection request not found.", 404);
  }

  // Prevent duplicate successful payment processing
  const existingPaid = await PaymentModel.findOne({
    requestId: request._id,
    status: "PAID",
  });
  if (existingPaid) {
    if (request.paymentStatus !== "PAID" || request.status === "AWAITING_PAYMENT") {
      request.paymentStatus = "PAID";
      if (request.status === "AWAITING_PAYMENT") request.status = "PAID";
      await request.save();
    }
    return { payment: existingPaid, request, alreadyProcessed: true };
  }

  if (session.payment_status !== "paid") {
    await PaymentModel.findOneAndUpdate(
      { stripeSessionId: sessionId },
      {
        $set: {
          status: session.status === "expired" ? "FAILED" : "PENDING",
          failureReason: session.status === "expired" ? "Checkout session expired." : "",
        },
      }
    );
    if (session.status === "expired" && request.paymentStatus !== "PAID") {
      request.paymentStatus = "FAILED";
      await request.save();
    }
    return { payment: null, request, verifiedPaid: false };
  }

  const amountPaid = (session.amount_total || 0) / 100;
  const expectedAmount = request.finalFee || 0;
  if (Math.abs(amountPaid - expectedAmount) > 0.05) {
    throw new AppError("Verified payment amount does not match final collection fee.", 400);
  }

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id || "";

  const payment = await PaymentModel.findOneAndUpdate(
    { stripeSessionId: sessionId },
    {
      $set: {
        requestId: request._id,
        requestNumber: request.requestNumber,
        customerId: request.customerId,
        transactionId: paymentIntentId || sessionId,
        stripeSessionId: sessionId,
        stripePaymentIntentId: paymentIntentId,
        amount: amountPaid,
        currency: session.currency || "usd",
        method: "STRIPE",
        status: "PAID",
        paidAt: new Date(),
        gatewayResponse: {
          id: session.id,
          payment_status: session.payment_status,
          status: session.status,
          amount_total: session.amount_total,
          currency: session.currency,
        },
      },
    },
    { upsert: true, new: true }
  );

  request.paymentStatus = "PAID";
  request.status = "PAID";
  request.statusHistory.push({
    status: "PAID",
    note: `Payment verified via Stripe (${payment.transactionId}).`,
    changedBy: "STRIPE_GATEWAY",
    changedByRole: "SYSTEM",
    changedAt: new Date(),
  });
  await request.save();

  await createNotification({
    userId: request.customerId,
    title: "Payment Completed",
    message: `Your payment of $${amountPaid.toFixed(2)} for ${request.requestNumber} has been verified.`,
    type: "PAYMENT_COMPLETED",
    link: `/dashboard/requests/${request._id}`,
  });

  if (request.operatorId) {
    await createNotification({
      userId: request.operatorId,
      title: "Customer Paid — Ready for Recycling",
      message: `Request ${request.requestNumber} is now PAID. You can record waste sorting and recycling.`,
      type: "PAYMENT_COMPLETED",
      link: `/operator/recycling`,
    });
  }

  return { payment, request, verifiedPaid: true, alreadyProcessed: false };
}

// POST /api/payments/create-checkout-session (Customer only)
router.post(
  "/create-checkout-session",
  requireAuth,
  requireRole("CUSTOMER"),
  async (req, res, next) => {
    try {
      const stripe = getStripe();
      const requestId = String(req.body?.requestId || "").trim();
      if (!requestId) {
        throw new AppError("Collection request ID is required.", 400);
      }

      const request = await CollectionRequestModel.findOne({
        _id: requestId,
        customerId: req.user!.id,
      });
      if (!request) {
        throw new AppError("Collection request not found.", 404);
      }

      if (request.status !== "AWAITING_PAYMENT") {
        throw new AppError(
          `Payment is only available when request status is AWAITING_PAYMENT (current: ${request.status}).`,
          400
        );
      }

      if (request.paymentStatus === "PAID") {
        throw new AppError("This request has already been paid.", 409);
      }

      const alreadyPaid = await PaymentModel.findOne({
        requestId: request._id,
        status: "PAID",
      });
      if (alreadyPaid) {
        throw new AppError("A verified payment already exists for this request.", 409);
      }

      const finalFee = request.finalFee || 0;
      if (finalFee <= 0) {
        throw new AppError("Final collection fee must be greater than $0.", 400);
      }

      const frontendUrl = getPrimaryFrontendUrl();
      const unitAmountCents = Math.max(50, Math.round(finalFee * 100)); // Stripe minimum $0.50

      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        payment_method_types: ["card"],
        customer_email: req.user!.email,
        line_items: [
          {
            price_data: {
              currency: "usd",
              product_data: {
                name: `GreenLoop Waste Collection (${request.requestNumber})`,
                description: request.items
                  .map(
                    (i) =>
                      `${i.categoryName}: ${i.actualWeightKg || 0} kg × $${i.unitPrice.toFixed(2)}/kg`
                  )
                  .join(" • "),
              },
              unit_amount: unitAmountCents,
            },
            quantity: 1,
          },
        ],
        metadata: {
          requestId: request._id.toString(),
          requestNumber: request.requestNumber,
          customerId: req.user!.id,
        },
        success_url: `${frontendUrl}/dashboard/payments/success?session_id={CHECKOUT_SESSION_ID}&request_id=${request._id.toString()}`,
        cancel_url: `${frontendUrl}/dashboard/payments/cancel?request_id=${request._id.toString()}`,
      });

      await PaymentModel.create({
        requestId: request._id,
        requestNumber: request.requestNumber,
        customerId: req.user!.id,
        transactionId: session.id,
        stripeSessionId: session.id,
        amount: finalFee,
        currency: "usd",
        method: "STRIPE",
        status: "PENDING",
      });

      request.paymentStatus = "PENDING";
      await request.save();

      res.json({
        success: true,
        data: {
          url: session.url,
          sessionId: session.id,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/payments/verify-session - Server-side verification via Stripe API
router.post(
  "/verify-session",
  requireAuth,
  requireRole("CUSTOMER"),
  async (req, res, next) => {
    try {
      const stripe = getStripe();
      const sessionId = String(req.body?.sessionId || "").trim();
      if (!sessionId) {
        throw new AppError("Stripe session ID is required.", 400);
      }

      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.metadata?.customerId !== req.user!.id) {
        throw new AppError("Access denied for this payment session.", 403);
      }

      const result = await finalizeVerifiedStripeSession(session);
      res.json({
        success: true,
        data: {
          paymentStatus: result.request.paymentStatus,
          requestStatus: result.request.status,
          requestId: result.request._id,
          requestNumber: result.request.requestNumber,
          payment: result.payment,
          alreadyProcessed: result.alreadyProcessed || false,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// POST /api/payments/mark-cancelled - Safely reset paymentStatus when user cancels checkout
router.post(
  "/mark-cancelled",
  requireAuth,
  requireRole("CUSTOMER"),
  async (req, res, next) => {
    try {
      const requestId = String(req.body?.requestId || "").trim();
      const request = await CollectionRequestModel.findOne({
        _id: requestId,
        customerId: req.user!.id,
      });
      if (!request) {
        throw new AppError("Collection request not found.", 404);
      }
      if (request.paymentStatus === "PAID") {
        res.json({ success: true, message: "Request is already paid." });
        return;
      }

      await PaymentModel.updateMany(
        { requestId: request._id, status: "PENDING" },
        { $set: { status: "FAILED", failureReason: "Payment cancelled by customer." } }
      );
      request.paymentStatus = "FAILED";
      await request.save();

      res.json({
        success: true,
        message: "Payment cancelled. You may retry payment anytime.",
      });
    } catch (err) {
      next(err);
    }
  }
);

// Stripe Webhook Handler (mounted with express.raw in index.ts)
export async function stripeWebhookHandler(req: Request, res: Response) {
  try {
    const stripe = getStripe();
    const sig = req.headers["stripe-signature"];
    if (!env.STRIPE_WEBHOOK_SECRET || !sig) {
      res.status(400).send("Missing Stripe webhook signature or secret.");
      return;
    }

    const event = stripe.webhooks.constructEvent(
      req.body as Buffer,
      sig,
      env.STRIPE_WEBHOOK_SECRET
    );

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      await finalizeVerifiedStripeSession(session);
    } else if (event.type === "checkout.session.expired") {
      const session = event.data.object as Stripe.Checkout.Session;
      await finalizeVerifiedStripeSession(session);
    }

    res.json({ received: true });
  } catch (err) {
    console.error("Stripe webhook error:", err);
    res.status(400).send(`Webhook Error: ${(err as Error).message}`);
  }
}

export default router;
