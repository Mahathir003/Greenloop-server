import { Router } from "express";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { CollectionRequestModel } from "../models/CollectionRequest.js";
import { RecyclingCenterModel } from "../models/RecyclingCenter.js";
import {
  schedulePickupSchema,
  recordCollectionSchema,
  recordRecyclingSchema,
} from "../utils/validators.js";
import { parsePagination, roundMoney } from "../utils/helpers.js";
import { createNotification } from "../utils/notifications.js";
import { AppError } from "../middleware/errorHandler.js";

const router = Router();
router.use(requireAuth, requireRole("OPERATOR"));

// GET /api/operator/overview
router.get("/overview", async (req, res, next) => {
  try {
    const operatorId = req.user!.id;

    const [statusAgg, categoryAgg, monthlyAgg] = await Promise.all([
      CollectionRequestModel.aggregate([
        { $match: { operatorId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      CollectionRequestModel.aggregate([
        { $match: { operatorId } },
        { $unwind: "$items" },
        {
          $group: {
            _id: "$items.categoryName",
            collectedKg: { $sum: { $ifNull: ["$items.actualWeightKg", 0] } },
            recycledKg: { $sum: { $ifNull: ["$items.recyclableWeightKg", 0] } },
            count: { $sum: 1 },
          },
        },
        { $sort: { collectedKg: -1 } },
      ]),
      CollectionRequestModel.aggregate([
        { $match: { operatorId } },
        {
          $group: {
            _id: {
              year: { $year: "$createdAt" },
              month: { $month: "$createdAt" },
            },
            requests: { $sum: 1 },
            completed: {
              $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
            },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
        { $limit: 12 },
      ]),
    ]);

    const statusCounts: Record<string, number> = {};
    let totalAssigned = 0;
    for (const row of statusAgg) {
      statusCounts[row._id] = row.count;
      totalAssigned += row.count;
    }

    const totalCollectedWeightKg = roundMoney(
      categoryAgg.reduce((sum, c) => sum + (c.collectedKg || 0), 0)
    );
    const totalRecycledWeightKg = roundMoney(
      categoryAgg.reduce((sum, c) => sum + (c.recycledKg || 0), 0)
    );

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    res.json({
      success: true,
      data: {
        summary: {
          totalAssigned,
          newAssigned: statusCounts.APPROVED || 0,
          scheduledPickups: statusCounts.SCHEDULED || 0,
          collectedRequests:
            (statusCounts.COLLECTED || 0) +
            (statusCounts.AWAITING_PAYMENT || 0) +
            (statusCounts.PAID || 0),
          completedRequests: statusCounts.COMPLETED || 0,
          totalCollectedWeightKg,
          totalRecycledWeightKg,
        },
        statusDistribution: statusAgg.map((s) => ({ status: s._id, count: s.count })),
        categoryDistribution: categoryAgg.map((c) => ({
          name: c._id,
          collectedKg: roundMoney(c.collectedKg),
          recycledKg: roundMoney(c.recycledKg),
          count: c.count,
        })),
        monthlyStats: monthlyAgg.map((m) => ({
          month: `${monthNames[m._id.month - 1]} ${m._id.year}`,
          requests: m.requests,
          completed: m.completed,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/operator/requests - Strictly own assigned requests
router.get("/requests", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();
    const sortBy = String(req.query.sort || "newest");

    const filter: Record<string, unknown> = { operatorId: req.user!.id };
    if (status && status !== "ALL") {
      filter.status = status;
    }
    if (search) {
      filter.$or = [
        { requestNumber: { $regex: search, $options: "i" } },
        { "customerSnapshot.name": { $regex: search, $options: "i" } },
        { pickupAddress: { $regex: search, $options: "i" } },
      ];
    }

    const sortObj: Record<string, 1 | -1> =
      sortBy === "oldest"
        ? { createdAt: 1 }
        : sortBy === "preferredDate"
        ? { preferredDate: 1 }
        : { createdAt: -1 };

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

// GET /api/operator/requests/:id - Strict ownership check
router.get("/requests/:id", async (req, res, next) => {
  try {
    const doc = await CollectionRequestModel.findOne({
      _id: req.params.id,
      operatorId: req.user!.id,
    }).lean();
    if (!doc) {
      throw new AppError("Assigned collection request not found.", 404);
    }
    res.json({ success: true, data: doc });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/operator/requests/:id/schedule - Step 2: Confirm pickup schedule
router.patch("/requests/:id/schedule", async (req, res, next) => {
  try {
    const parsed = schedulePickupSchema.parse(req.body);
    const doc = await CollectionRequestModel.findOne({
      _id: req.params.id,
      operatorId: req.user!.id,
    });
    if (!doc) {
      throw new AppError("Assigned collection request not found.", 404);
    }

    if (!["APPROVED", "SCHEDULED"].includes(doc.status)) {
      throw new AppError(
        `Pickup schedule can only be confirmed when status is APPROVED or SCHEDULED (current: ${doc.status}).`,
        400
      );
    }

    doc.confirmedDate = new Date(parsed.confirmedDate);
    doc.confirmedTimeSlot = parsed.confirmedTimeSlot;
    doc.status = "SCHEDULED";
    doc.statusHistory.push({
      status: "SCHEDULED",
      note: `Pickup confirmed for ${parsed.confirmedDate} (${parsed.confirmedTimeSlot}).`,
      changedBy: req.user!.id,
      changedByRole: "OPERATOR",
      changedAt: new Date(),
    });
    await doc.save();

    await createNotification({
      userId: doc.customerId,
      title: "Pickup Scheduled",
      message: `Your request ${doc.requestNumber} is scheduled for ${parsed.confirmedDate} (${parsed.confirmedTimeSlot}).`,
      type: "PICKUP_SCHEDULED",
      link: `/dashboard/requests/${doc._id}`,
    });

    res.json({
      success: true,
      message: "Pickup schedule confirmed.",
      data: doc,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/operator/requests/:id/collect - Step 3: Record actual waste weights
router.patch("/requests/:id/collect", async (req, res, next) => {
  try {
    const parsed = recordCollectionSchema.parse(req.body);
    const doc = await CollectionRequestModel.findOne({
      _id: req.params.id,
      operatorId: req.user!.id,
    });
    if (!doc) {
      throw new AppError("Assigned collection request not found.", 404);
    }

    if (!["SCHEDULED", "COLLECTED"].includes(doc.status)) {
      throw new AppError(
        `Waste collection can only be recorded for SCHEDULED requests (current: ${doc.status}).`,
        400
      );
    }

    const weightMap = new Map(parsed.items.map((i) => [i.itemId, i.actualWeightKg]));

    for (const item of doc.items) {
      const idStr = (item as unknown as { _id: { toString(): string } })._id.toString();
      const actual = weightMap.get(idStr);
      if (actual === undefined || actual <= 0) {
        throw new AppError(
          `Please enter a valid actual weight (> 0 kg) for ${item.categoryName}.`,
          400
        );
      }
      // STRICT: Operator cannot alter item.unitPrice!
      item.actualWeightKg = roundMoney(actual);
    }

    doc.collectionDate = new Date(parsed.collectionDate);
    doc.collectionProofUrl = parsed.collectionProofUrl || doc.collectionProofUrl || "";
    doc.collectionNotes = parsed.collectionNotes || "";
    // Backend calculates final fee from actual weight * saved unit price
    doc.finalFee = roundMoney(
      doc.items.reduce((sum, item) => sum + (item.actualWeightKg || 0) * item.unitPrice, 0)
    );
    doc.status = "COLLECTED";
    doc.statusHistory.push({
      status: "COLLECTED",
      note: `Actual waste weights recorded. Calculated fee: $${doc.finalFee.toFixed(2)}.`,
      changedBy: req.user!.id,
      changedByRole: "OPERATOR",
      changedAt: new Date(),
    });
    await doc.save();

    await createNotification({
      userId: doc.customerId,
      title: "Waste Collected",
      message: `Waste for request ${doc.requestNumber} has been collected and weighed.`,
      type: "WASTE_COLLECTED",
      link: `/dashboard/requests/${doc._id}`,
    });

    res.json({
      success: true,
      message: "Waste collection recorded. Confirm final fee to notify the customer for payment.",
      data: doc,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/operator/requests/:id/finalize-fee - Confirm backend-computed final fee -> AWAITING_PAYMENT
router.patch("/requests/:id/finalize-fee", async (req, res, next) => {
  try {
    const doc = await CollectionRequestModel.findOne({
      _id: req.params.id,
      operatorId: req.user!.id,
    });
    if (!doc) {
      throw new AppError("Assigned collection request not found.", 404);
    }
    if (doc.status !== "COLLECTED") {
      throw new AppError(
        `Final fee can only be confirmed when status is COLLECTED (current: ${doc.status}).`,
        400
      );
    }

    // Recompute strictly on backend using saved unit prices
    const computedFinalFee = roundMoney(
      doc.items.reduce((sum, item) => {
        if (!item.actualWeightKg || item.actualWeightKg <= 0) {
          throw new AppError(`Missing actual collected weight for ${item.categoryName}.`, 400);
        }
        return sum + item.actualWeightKg * item.unitPrice;
      }, 0)
    );

    doc.finalFee = computedFinalFee;
    doc.status = "AWAITING_PAYMENT";
    doc.statusHistory.push({
      status: "AWAITING_PAYMENT",
      note: `Final collection fee confirmed: $${computedFinalFee.toFixed(2)}.`,
      changedBy: req.user!.id,
      changedByRole: "OPERATOR",
      changedAt: new Date(),
    });
    await doc.save();

    await createNotification({
      userId: doc.customerId,
      title: "Final Fee Ready for Payment",
      message: `Your final fee for ${doc.requestNumber} is $${computedFinalFee.toFixed(2)}. Please complete payment to proceed with recycling.`,
      type: "FINAL_FEE_READY",
      link: `/dashboard/requests/${doc._id}`,
    });

    res.json({
      success: true,
      message: `Final fee ($${computedFinalFee.toFixed(2)}) confirmed. Awaiting customer payment.`,
      data: doc,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/operator/recycling - List PAID and COMPLETED assigned requests for sorting/recycling
router.get("/recycling", async (req, res, next) => {
  try {
    const requests = await CollectionRequestModel.find({
      operatorId: req.user!.id,
      status: { $in: ["PAID", "COMPLETED"] },
      paymentStatus: "PAID",
    })
      .sort({ updatedAt: -1 })
      .lean();

    res.json({ success: true, data: requests });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/operator/recycling/:requestId - Record recyclable vs non-recyclable for one item
router.patch("/recycling/:requestId", async (req, res, next) => {
  try {
    const parsed = recordRecyclingSchema.parse(req.body);
    const doc = await CollectionRequestModel.findOne({
      _id: req.params.requestId,
      operatorId: req.user!.id,
    });
    if (!doc) {
      throw new AppError("Assigned request not found.", 404);
    }
    if (doc.paymentStatus !== "PAID" || !["PAID", "COMPLETED"].includes(doc.status)) {
      throw new AppError(
        "Recycling can only be recorded after customer payment is verified (PAID).",
        400
      );
    }

    const item = doc.items.find(
      (i) => (i as unknown as { _id: { toString(): string } })._id.toString() === parsed.itemId
    );
    if (!item) {
      throw new AppError("Waste category item not found in this request.", 404);
    }

    const actual = roundMoney(item.actualWeightKg || 0);
    const sum = roundMoney(parsed.recyclableWeightKg + parsed.nonRecyclableWeightKg);
    if (Math.abs(sum - actual) > 0.01) {
      throw new AppError(
        `Recyclable (${parsed.recyclableWeightKg} kg) + Non-recyclable (${parsed.nonRecyclableWeightKg} kg) must equal Actual Collected Weight (${actual} kg).`,
        400
      );
    }

    let centerName = "";
    let centerId = null;
    if (parsed.recyclingCenterId) {
      const center = await RecyclingCenterModel.findOne({
        _id: parsed.recyclingCenterId,
        isActive: true,
      }).lean();
      if (!center) {
        throw new AppError("Selected recycling center is invalid or inactive.", 400);
      }
      centerId = center._id;
      centerName = center.name;
    }

    item.recyclableWeightKg = roundMoney(parsed.recyclableWeightKg);
    item.nonRecyclableWeightKg = roundMoney(parsed.nonRecyclableWeightKg);
    item.recyclingCenterId = centerId;
    item.recyclingCenterName = centerName;
    item.processingNotes = parsed.processingNotes || "";
    item.processingStatus = "PROCESSED";
    item.processedAt = new Date();

    await doc.save();

    res.json({
      success: true,
      message: `Recycling record saved for ${item.categoryName}.`,
      data: doc,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/operator/recycling/:requestId/complete - Mark request COMPLETED once all items PROCESSED
router.patch("/recycling/:requestId/complete", async (req, res, next) => {
  try {
    const doc = await CollectionRequestModel.findOne({
      _id: req.params.requestId,
      operatorId: req.user!.id,
    });
    if (!doc) {
      throw new AppError("Assigned request not found.", 404);
    }
    if (doc.status !== "PAID" || doc.paymentStatus !== "PAID") {
      throw new AppError("Only PAID requests can be marked COMPLETED.", 400);
    }

    const pendingItems = doc.items.filter((i) => i.processingStatus !== "PROCESSED");
    if (pendingItems.length > 0) {
      throw new AppError(
        `Process all waste categories first. Remaining: ${pendingItems
          .map((i) => i.categoryName)
          .join(", ")}.`,
        400
      );
    }

    doc.status = "COMPLETED";
    doc.statusHistory.push({
      status: "COMPLETED",
      note: "All waste categories sorted and processed.",
      changedBy: req.user!.id,
      changedByRole: "OPERATOR",
      changedAt: new Date(),
    });
    await doc.save();

    await createNotification({
      userId: doc.customerId,
      title: "Recycling Completed",
      message: `Your request ${doc.requestNumber} is now COMPLETED. View your recycling summary in request details.`,
      type: "RECYCLING_COMPLETED",
      link: `/dashboard/requests/${doc._id}`,
    });

    res.json({
      success: true,
      message: `Request ${doc.requestNumber} marked as COMPLETED.`,
      data: doc,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
