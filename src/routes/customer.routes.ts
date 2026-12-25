import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { CollectionRequestModel } from "../models/CollectionRequest.js";
import { WasteCategoryModel } from "../models/WasteCategory.js";
import { ServiceAreaModel } from "../models/ServiceArea.js";
import { PaymentModel } from "../models/Payment.js";
import { createRequestSchema } from "../utils/validators.js";
import { generateRequestNumber, parsePagination, roundMoney } from "../utils/helpers.js";
import { notifyAllAdmins } from "../utils/notifications.js";
import { AppError } from "../middleware/errorHandler.js";

const router = Router();
router.use(requireAuth, requireRole("CUSTOMER"));

// GET /api/customer/overview
router.get("/overview", async (req, res, next) => {
  try {
    const customerId = req.user!.id;

    const [requests, paidAgg, weightAgg, statusAgg] = await Promise.all([
      CollectionRequestModel.find({ customerId })
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),
      PaymentModel.aggregate([
        { $match: { customerId, status: "PAID" } },
        { $group: { _id: null, totalPaid: { $sum: "$amount" } } },
      ]),
      CollectionRequestModel.aggregate([
        { $match: { customerId } },
        { $unwind: "$items" },
        {
          $group: {
            _id: null,
            totalWeightKg: { $sum: { $ifNull: ["$items.actualWeightKg", 0] } },
            totalRecycledKg: { $sum: { $ifNull: ["$items.recyclableWeightKg", 0] } },
          },
        },
      ]),
      CollectionRequestModel.aggregate([
        { $match: { customerId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    const statusCounts: Record<string, number> = {};
    let totalRequests = 0;
    for (const row of statusAgg) {
      statusCounts[row._id] = row.count;
      totalRequests += row.count;
    }

    const pendingRequests =
      (statusCounts.REQUESTED || 0) + (statusCounts.APPROVED || 0);
    const scheduledPickups = statusCounts.SCHEDULED || 0;
    const completedCollections = statusCounts.COMPLETED || 0;

    res.json({
      success: true,
      data: {
        summary: {
          totalRequests,
          pendingRequests,
          scheduledPickups,
          completedCollections,
          awaitingPayment: statusCounts.AWAITING_PAYMENT || 0,
          totalWasteCollectedKg: roundMoney(weightAgg[0]?.totalWeightKg || 0),
          totalRecycledKg: roundMoney(weightAgg[0]?.totalRecycledKg || 0),
          totalAmountPaid: roundMoney(paidAgg[0]?.totalPaid || 0),
        },
        statusDistribution: statusAgg.map((s) => ({ status: s._id, count: s.count })),
        recentRequests: requests,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/customer/requests - Create a new waste collection request
router.post("/requests", async (req, res, next) => {
  try {
    const parsed = createRequestSchema.parse(req.body);

    const area = await ServiceAreaModel.findOne({
      _id: parsed.serviceAreaId,
      isActive: true,
    }).lean();
    if (!area) {
      throw new AppError("Selected service area is unavailable or inactive.", 400);
    }

    const categoryIds = [...new Set(parsed.items.map((i) => i.categoryId))];
    const categories = await WasteCategoryModel.find({
      _id: { $in: categoryIds },
      isActive: true,
    }).lean();

    const categoryMap = new Map(categories.map((c) => [c._id.toString(), c]));

    const items = parsed.items.map((item) => {
      const cat = categoryMap.get(item.categoryId);
      if (!cat) {
        throw new AppError(
          "One or more selected waste categories are inactive or no longer exist.",
          400
        );
      }
      return {
        categoryId: cat._id,
        categoryName: cat.name,
        categoryImage: cat.imageUrl,
        unitPrice: cat.pricePerKg, // Server-authoritative price snapshot
        estimatedWeightKg: item.estimatedWeightKg,
        description: item.description || "",
        wasteImageUrl: item.wasteImageUrl || "",
        processingStatus: "PENDING" as const,
      };
    });

    const estimatedFee = roundMoney(
      items.reduce((sum, i) => sum + i.unitPrice * i.estimatedWeightKg, 0)
    );

    const requestNumber = await generateRequestNumber();
    const user = req.user!;

    const newRequest = await CollectionRequestModel.create({
      requestNumber,
      customerId: user.id,
      customerSnapshot: {
        name: user.name,
        email: user.email,
        phone: user.phone || "",
      },
      serviceAreaId: area._id,
      areaSnapshot: {
        name: area.name,
        city: area.city,
      },
      pickupAddress: parsed.pickupAddress,
      preferredDate: new Date(parsed.preferredDate),
      preferredTimeSlot: parsed.preferredTimeSlot,
      instructions: parsed.instructions || "",
      items,
      estimatedFee,
      status: "REQUESTED",
      paymentStatus: "UNPAID",
      statusHistory: [
        {
          status: "REQUESTED",
          note: "Collection request submitted by customer.",
          changedBy: user.id,
          changedByRole: "CUSTOMER",
          changedAt: new Date(),
        },
      ],
    });

    await notifyAllAdmins({
      title: "New Collection Request",
      message: `${user.name} submitted request ${requestNumber} in ${area.name}, ${area.city}.`,
      type: "NEW_REQUEST",
      link: `/admin/requests`,
    });

    res.status(201).json({
      success: true,
      message: `Collection request ${requestNumber} submitted successfully.`,
      data: newRequest,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/customer/requests - List logged-in customer's requests
router.get("/requests", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();
    const sortBy = String(req.query.sort || "newest");

    const filter: Record<string, unknown> = { customerId: req.user!.id };
    if (status && status !== "ALL") {
      filter.status = status;
    }
    if (search) {
      filter.requestNumber = { $regex: search, $options: "i" };
    }

    const sortObj: Record<string, 1 | -1> =
      sortBy === "oldest" ? { createdAt: 1 } : { createdAt: -1 };

    const [items, total] = await Promise.all([
      CollectionRequestModel.find(filter)
        .sort(sortObj)
        .skip(skip)
        .limit(limit)
        .lean(),
      CollectionRequestModel.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/customer/requests/:id - Strictly own request only
router.get("/requests/:id", async (req, res, next) => {
  try {
    const doc = await CollectionRequestModel.findOne({
      _id: req.params.id,
      customerId: req.user!.id,
    }).lean();
    if (!doc) {
      throw new AppError("Collection request not found.", 404);
    }

    const payments = await PaymentModel.find({
      requestId: doc._id,
      customerId: req.user!.id,
    })
      .sort({ createdAt: -1 })
      .lean();

    res.json({ success: true, data: { ...doc, payments } });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/customer/requests/:id/cancel - Allowed only in REQUESTED, APPROVED, SCHEDULED
router.patch("/requests/:id/cancel", async (req, res, next) => {
  try {
    const reason = String(req.body?.reason || "Cancelled by customer").trim().slice(0, 400);
    const doc = await CollectionRequestModel.findOne({
      _id: req.params.id,
      customerId: req.user!.id,
    });
    if (!doc) {
      throw new AppError("Collection request not found.", 404);
    }

    const cancellable = ["REQUESTED", "APPROVED", "SCHEDULED"];
    if (!cancellable.includes(doc.status)) {
      throw new AppError(
        `Requests cannot be cancelled once in ${doc.status} status.`,
        400
      );
    }

    doc.status = "CANCELLED";
    doc.cancelReason = reason;
    doc.cancelledBy = req.user!.id;
    doc.statusHistory.push({
      status: "CANCELLED",
      note: reason,
      changedBy: req.user!.id,
      changedByRole: "CUSTOMER",
      changedAt: new Date(),
    });
    await doc.save();

    await notifyAllAdmins({
      title: "Request Cancelled",
      message: `Customer ${req.user!.name} cancelled request ${doc.requestNumber}.`,
      type: "REQUEST_CANCELLED",
      link: `/admin/requests`,
    });

    res.json({
      success: true,
      message: "Collection request cancelled.",
      data: doc,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/customer/payments - Logged-in customer's payment records
router.get("/payments", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const filter = { customerId: req.user!.id };

    const [items, total] = await Promise.all([
      PaymentModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      PaymentModel.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: items,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
