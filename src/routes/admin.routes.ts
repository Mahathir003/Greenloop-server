import { Router } from "express";
import { ObjectId } from "mongodb";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { getAuth } from "../config/auth.js";
import { getNativeDb } from "../config/db.js";
import { WasteCategoryModel } from "../models/WasteCategory.js";
import { ServiceAreaModel } from "../models/ServiceArea.js";
import { RecyclingCenterModel } from "../models/RecyclingCenter.js";
import { CollectionRequestModel } from "../models/CollectionRequest.js";
import { PaymentModel } from "../models/Payment.js";
import {
  categoryCreateSchema,
  categoryUpdateSchema,
  areaCreateSchema,
  areaUpdateSchema,
  recyclingCenterCreateSchema,
  recyclingCenterUpdateSchema,
  operatorCreateSchema,
  operatorUpdateSchema,
  approveAssignSchema,
  rejectRequestSchema,
} from "../utils/validators.js";
import { slugify, parsePagination, roundMoney } from "../utils/helpers.js";
import { createNotification } from "../utils/notifications.js";
import { AppError } from "../middleware/errorHandler.js";

const router = Router();
router.use(requireAuth, requireRole("ADMIN"));

// ==================== OVERVIEW & CHALLENGE 3 AGGREGATIONS ====================
router.get("/overview", async (_req, res, next) => {
  try {
    const db = getNativeDb();
    const userCol = db.collection("user");

    const [
      totalCustomers,
      totalOperators,
      statusAgg,
      weightAndCategoryAgg,
      monthlyRequestsAgg,
      monthlyRevenueAgg,
      areaAgg,
      centerAgg,
      totalRevenueAgg,
    ] = await Promise.all([
      userCol.countDocuments({ role: "CUSTOMER" }),
      userCol.countDocuments({ role: "OPERATOR" }),
      CollectionRequestModel.aggregate([
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      CollectionRequestModel.aggregate([
        { $unwind: "$items" },
        {
          $group: {
            _id: "$items.categoryName",
            collectedKg: { $sum: { $ifNull: ["$items.actualWeightKg", 0] } },
            recyclableKg: { $sum: { $ifNull: ["$items.recyclableWeightKg", 0] } },
            nonRecyclableKg: { $sum: { $ifNull: ["$items.nonRecyclableWeightKg", 0] } },
            requestCount: { $sum: 1 },
          },
        },
        { $sort: { collectedKg: -1 } },
      ]),
      CollectionRequestModel.aggregate([
        {
          $group: {
            _id: {
              year: { $year: "$createdAt" },
              month: { $month: "$createdAt" },
            },
            count: { $sum: 1 },
            completed: {
              $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
            },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
        { $limit: 12 },
      ]),
      PaymentModel.aggregate([
        { $match: { status: "PAID" } },
        {
          $group: {
            _id: {
              year: { $year: { $ifNull: ["$paidAt", "$createdAt"] } },
              month: { $month: { $ifNull: ["$paidAt", "$createdAt"] } },
            },
            revenue: { $sum: "$amount" },
            transactions: { $sum: 1 },
          },
        },
        { $sort: { "_id.year": 1, "_id.month": 1 } },
        { $limit: 12 },
      ]),
      CollectionRequestModel.aggregate([
        {
          $group: {
            _id: {
              name: "$areaSnapshot.name",
              city: "$areaSnapshot.city",
            },
            totalRequests: { $sum: 1 },
            completed: {
              $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
            },
            revenue: {
              $sum: {
                $cond: [
                  { $eq: ["$paymentStatus", "PAID"] },
                  { $ifNull: ["$finalFee", 0] },
                  0,
                ],
              },
            },
          },
        },
        { $sort: { totalRequests: -1 } },
      ]),
      CollectionRequestModel.aggregate([
        { $unwind: "$items" },
        {
          $match: {
            "items.processingStatus": "PROCESSED",
            "items.recyclingCenterName": { $nin: ["", null] },
          },
        },
        {
          $group: {
            _id: "$items.recyclingCenterName",
            processedItems: { $sum: 1 },
            recyclableKg: { $sum: { $ifNull: ["$items.recyclableWeightKg", 0] } },
            nonRecyclableKg: { $sum: { $ifNull: ["$items.nonRecyclableWeightKg", 0] } },
          },
        },
        { $sort: { recyclableKg: -1 } },
      ]),
      PaymentModel.aggregate([
        { $match: { status: "PAID" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ]),
    ]);

    const statusCounts: Record<string, number> = {};
    let totalRequests = 0;
    for (const s of statusAgg) {
      statusCounts[s._id] = s.count;
      totalRequests += s.count;
    }

    const totalWasteCollectedKg = roundMoney(
      weightAndCategoryAgg.reduce((sum, c) => sum + (c.collectedKg || 0), 0)
    );
    const totalRecycledWasteKg = roundMoney(
      weightAndCategoryAgg.reduce((sum, c) => sum + (c.recyclableKg || 0), 0)
    );
    const totalNonRecycledWasteKg = roundMoney(
      weightAndCategoryAgg.reduce((sum, c) => sum + (c.nonRecyclableKg || 0), 0)
    );

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    res.json({
      success: true,
      data: {
        summary: {
          totalCustomers,
          totalOperators,
          totalRequests,
          pendingRequests: statusCounts.REQUESTED || 0,
          scheduledPickups: statusCounts.SCHEDULED || 0,
          completedRequests: statusCounts.COMPLETED || 0,
          totalWasteCollectedKg,
          totalRecycledWasteKg,
          totalNonRecycledWasteKg,
          totalRevenue: roundMoney(totalRevenueAgg[0]?.total || 0),
        },
        charts: {
          monthlyRequests: monthlyRequestsAgg.map((m) => ({
            month: `${monthNames[m._id.month - 1]} ${m._id.year}`,
            requests: m.count,
            completed: m.completed,
          })),
          monthlyRevenue: monthlyRevenueAgg.map((m) => ({
            month: `${monthNames[m._id.month - 1]} ${m._id.year}`,
            revenue: roundMoney(m.revenue),
            transactions: m.transactions,
          })),
          wasteByCategory: weightAndCategoryAgg.map((c) => ({
            name: c._id,
            collectedKg: roundMoney(c.collectedKg),
            recyclableKg: roundMoney(c.recyclableKg),
            nonRecyclableKg: roundMoney(c.nonRecyclableKg),
            requestCount: c.requestCount,
          })),
          recycledVsNonRecycled: [
            { name: "Recyclable", value: totalRecycledWasteKg },
            { name: "Non-Recyclable", value: totalNonRecycledWasteKg },
          ],
          statusDistribution: statusAgg.map((s) => ({
            status: s._id,
            count: s.count,
          })),
          areaStats: areaAgg.map((a) => ({
            area: `${a._id.name || "Unknown"}, ${a._id.city || ""}`.trim(),
            totalRequests: a.totalRequests,
            completed: a.completed,
            revenue: roundMoney(a.revenue),
          })),
          recyclingCenterPerformance: centerAgg.map((c) => ({
            center: c._id,
            processedItems: c.processedItems,
            recyclableKg: roundMoney(c.recyclableKg),
            nonRecyclableKg: roundMoney(c.nonRecyclableKg),
          })),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

// ==================== WASTE CATEGORIES CRUD ====================
router.get("/categories", async (_req, res, next) => {
  try {
    const categories = await WasteCategoryModel.find({}).sort({ createdAt: -1 }).lean();
    const usageAgg = await CollectionRequestModel.aggregate([
      { $unwind: "$items" },
      { $group: { _id: "$items.categoryId", count: { $sum: 1 } } },
    ]);
    const usageMap = new Map(usageAgg.map((u) => [u._id.toString(), u.count]));

    res.json({
      success: true,
      data: categories.map((c) => ({
        ...c,
        usageCount: usageMap.get(c._id.toString()) || 0,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/categories", async (req, res, next) => {
  try {
    const parsed = categoryCreateSchema.parse(req.body);
    const category = await WasteCategoryModel.create({
      ...parsed,
      slug: slugify(parsed.name),
    });
    res.status(201).json({
      success: true,
      message: "Waste category created.",
      data: category,
    });
  } catch (err) {
    next(err);
  }
});

router.patch("/categories/:id", async (req, res, next) => {
  try {
    const parsed = categoryUpdateSchema.parse(req.body);
    const update: Record<string, unknown> = { ...parsed };
    if (parsed.name) {
      update.slug = slugify(parsed.name);
    }
    const category = await WasteCategoryModel.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true, runValidators: true }
    );
    if (!category) {
      throw new AppError("Waste category not found.", 404);
    }
    res.json({
      success: true,
      message: "Waste category updated.",
      data: category,
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/categories/:id", async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      throw new AppError("Invalid category ID.", 400);
    }
    const usageCount = await CollectionRequestModel.countDocuments({
      "items.categoryId": new ObjectId(req.params.id),
    });
    if (usageCount > 0) {
      throw new AppError(
        `This category is used in ${usageCount} collection request(s) and cannot be deleted. Please deactivate it instead.`,
        409
      );
    }
    const deleted = await WasteCategoryModel.findByIdAndDelete(req.params.id);
    if (!deleted) {
      throw new AppError("Waste category not found.", 404);
    }
    res.json({ success: true, message: "Waste category deleted." });
  } catch (err) {
    next(err);
  }
});

// ==================== OPERATORS CRUD ====================
router.get("/operators", async (req, res, next) => {
  try {
    const db = getNativeDb();
    const search = String(req.query.search || "").trim();
    const filter: Record<string, unknown> = { role: "OPERATOR" };
    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: "i" } },
        { email: { $regex: search, $options: "i" } },
      ];
    }

    const operators = await db
      .collection("user")
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    const statsAgg = await CollectionRequestModel.aggregate([
      { $match: { operatorId: { $ne: null } } },
      {
        $group: {
          _id: "$operatorId",
          totalAssigned: { $sum: 1 },
          completed: {
            $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
          },
          active: {
            $sum: {
              $cond: [
                { $in: ["$status", ["APPROVED", "SCHEDULED", "COLLECTED", "AWAITING_PAYMENT", "PAID"]] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);
    const statsMap = new Map(statsAgg.map((s) => [s._id, s]));

    const formatted = operators.map((op) => {
      const id = (op.id as string) || op._id.toString();
      const s = statsMap.get(id) || { totalAssigned: 0, completed: 0, active: 0 };
      return {
        id,
        name: op.name,
        email: op.email,
        phone: op.phone || "",
        image: op.image || null,
        isActive: op.isActive !== false,
        createdAt: op.createdAt,
        stats: {
          totalAssigned: s.totalAssigned,
          completed: s.completed,
          active: s.active,
        },
      };
    });

    res.json({ success: true, data: formatted });
  } catch (err) {
    next(err);
  }
});

router.post("/operators", async (req, res, next) => {
  try {
    const parsed = operatorCreateSchema.parse(req.body);
    const db = getNativeDb();

    const existing = await db
      .collection("user")
      .findOne({ email: parsed.email.toLowerCase() });
    if (existing) {
      throw new AppError("An account with this email already exists.", 409);
    }

    const auth = getAuth();
    // Create account securely via Better Auth so password hashing matches exactly
    const created = await auth.api.signUpEmail({
      body: {
        name: parsed.name,
        email: parsed.email.toLowerCase(),
        password: parsed.password,
        phone: parsed.phone,
      },
    });

    if (!created?.user?.id) {
      throw new AppError("Failed to create operator account.", 500);
    }

    // Elevate role strictly inside Admin-only endpoint
    const userFilter = ObjectId.isValid(created.user.id)
      ? { $or: [{ id: created.user.id }, { _id: new ObjectId(created.user.id) }] }
      : { id: created.user.id };

    await db.collection("user").updateOne(userFilter, {
      $set: {
        role: "OPERATOR",
        phone: parsed.phone,
        isActive: true,
        updatedAt: new Date(),
      },
    });

    res.status(201).json({
      success: true,
      message: "Operator account created successfully.",
      data: {
        id: created.user.id,
        name: parsed.name,
        email: parsed.email.toLowerCase(),
        phone: parsed.phone,
        role: "OPERATOR",
        isActive: true,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get("/operators/:id/requests", async (req, res, next) => {
  try {
    const requests = await CollectionRequestModel.find({
      operatorId: req.params.id,
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    res.json({ success: true, data: requests });
  } catch (err) {
    next(err);
  }
});

router.patch("/operators/:id", async (req, res, next) => {
  try {
    const parsed = operatorUpdateSchema.parse(req.body);
    const db = getNativeDb();
    const filter = ObjectId.isValid(req.params.id)
      ? {
          role: "OPERATOR",
          $or: [{ id: req.params.id }, { _id: new ObjectId(req.params.id) }],
        }
      : { role: "OPERATOR", id: req.params.id };

    const update: Record<string, unknown> = { ...parsed, updatedAt: new Date() };
    const result = await db.collection("user").findOneAndUpdate(
      filter,
      { $set: update },
      { returnDocument: "after" }
    );
    if (!result) {
      throw new AppError("Operator not found.", 404);
    }

    res.json({
      success: true,
      message: "Operator updated successfully.",
      data: {
        id: (result.id as string) || result._id.toString(),
        name: result.name,
        email: result.email,
        phone: result.phone || "",
        isActive: result.isActive !== false,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.delete("/operators/:id", async (req, res, next) => {
  try {
    const usageCount = await CollectionRequestModel.countDocuments({
      operatorId: req.params.id,
    });
    if (usageCount > 0) {
      throw new AppError(
        `This operator has ${usageCount} assigned collection record(s) and cannot be deleted. Please deactivate instead.`,
        409
      );
    }
    const db = getNativeDb();
    const filter = ObjectId.isValid(req.params.id)
      ? {
          role: "OPERATOR",
          $or: [{ id: req.params.id }, { _id: new ObjectId(req.params.id) }],
        }
      : { role: "OPERATOR", id: req.params.id };

    const deleted = await db.collection("user").findOneAndDelete(filter);
    if (!deleted) {
      throw new AppError("Operator not found.", 404);
    }
    // Clean up auth sessions/accounts
    await Promise.all([
      db.collection("session").deleteMany({ userId: req.params.id }),
      db.collection("account").deleteMany({ userId: req.params.id }),
    ]);
    res.json({ success: true, message: "Operator account deleted." });
  } catch (err) {
    next(err);
  }
});

// ==================== SERVICE AREAS CRUD ====================
router.get("/areas", async (_req, res, next) => {
  try {
    const areas = await ServiceAreaModel.find({}).sort({ createdAt: -1 }).lean();
    const usageAgg = await CollectionRequestModel.aggregate([
      { $group: { _id: "$serviceAreaId", count: { $sum: 1 } } },
    ]);
    const usageMap = new Map(usageAgg.map((u) => [u._id.toString(), u.count]));

    res.json({
      success: true,
      data: areas.map((a) => ({
        ...a,
        usageCount: usageMap.get(a._id.toString()) || 0,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post("/areas", async (req, res, next) => {
  try {
    const parsed = areaCreateSchema.parse(req.body);
    const area = await ServiceAreaModel.create(parsed);
    res.status(201).json({
      success: true,
      message: "Service area created.",
      data: area,
    });
  } catch (err) {
    next(err);
  }
});

router.patch("/areas/:id", async (req, res, next) => {
  try {
    const parsed = areaUpdateSchema.parse(req.body);
    const area = await ServiceAreaModel.findByIdAndUpdate(
      req.params.id,
      { $set: parsed },
      { new: true, runValidators: true }
    );
    if (!area) {
      throw new AppError("Service area not found.", 404);
    }
    res.json({ success: true, message: "Service area updated.", data: area });
  } catch (err) {
    next(err);
  }
});

router.delete("/areas/:id", async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      throw new AppError("Invalid service area ID.", 400);
    }
    const usageCount = await CollectionRequestModel.countDocuments({
      serviceAreaId: new ObjectId(req.params.id),
    });
    if (usageCount > 0) {
      throw new AppError(
        `This area is referenced by ${usageCount} request(s). Please deactivate it instead.`,
        409
      );
    }
    const deleted = await ServiceAreaModel.findByIdAndDelete(req.params.id);
    if (!deleted) {
      throw new AppError("Service area not found.", 404);
    }
    res.json({ success: true, message: "Service area deleted." });
  } catch (err) {
    next(err);
  }
});

// ==================== RECYCLING CENTERS CRUD ====================
router.get("/recycling-centers", async (_req, res, next) => {
  try {
    const centers = await RecyclingCenterModel.find({}).sort({ createdAt: -1 }).lean();
    res.json({ success: true, data: centers });
  } catch (err) {
    next(err);
  }
});

router.post("/recycling-centers", async (req, res, next) => {
  try {
    const parsed = recyclingCenterCreateSchema.parse(req.body);
    const center = await RecyclingCenterModel.create(parsed);
    res.status(201).json({
      success: true,
      message: "Recycling center created.",
      data: center,
    });
  } catch (err) {
    next(err);
  }
});

router.patch("/recycling-centers/:id", async (req, res, next) => {
  try {
    const parsed = recyclingCenterUpdateSchema.parse(req.body);
    const center = await RecyclingCenterModel.findByIdAndUpdate(
      req.params.id,
      { $set: parsed },
      { new: true, runValidators: true }
    );
    if (!center) {
      throw new AppError("Recycling center not found.", 404);
    }
    res.json({ success: true, message: "Recycling center updated.", data: center });
  } catch (err) {
    next(err);
  }
});

router.delete("/recycling-centers/:id", async (req, res, next) => {
  try {
    if (!ObjectId.isValid(req.params.id)) {
      throw new AppError("Invalid recycling center ID.", 400);
    }
    const usageCount = await CollectionRequestModel.countDocuments({
      "items.recyclingCenterId": new ObjectId(req.params.id),
    });
    if (usageCount > 0) {
      throw new AppError(
        `This recycling center is linked to ${usageCount} request(s). Please deactivate it instead.`,
        409
      );
    }
    const deleted = await RecyclingCenterModel.findByIdAndDelete(req.params.id);
    if (!deleted) {
      throw new AppError("Recycling center not found.", 404);
    }
    res.json({ success: true, message: "Recycling center deleted." });
  } catch (err) {
    next(err);
  }
});

// ==================== COLLECTION REQUESTS MANAGEMENT ====================
router.get("/requests", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const search = String(req.query.search || "").trim();
    const status = String(req.query.status || "").trim();
    const paymentStatus = String(req.query.paymentStatus || "").trim();
    const areaId = String(req.query.areaId || "").trim();
    const sortBy = String(req.query.sort || "newest");

    const filter: Record<string, unknown> = {};
    if (status && status !== "ALL") filter.status = status;
    if (paymentStatus && paymentStatus !== "ALL") filter.paymentStatus = paymentStatus;
    if (areaId && ObjectId.isValid(areaId)) filter.serviceAreaId = new ObjectId(areaId);
    if (search) {
      filter.$or = [
        { requestNumber: { $regex: search, $options: "i" } },
        { "customerSnapshot.name": { $regex: search, $options: "i" } },
        { "customerSnapshot.email": { $regex: search, $options: "i" } },
        { pickupAddress: { $regex: search, $options: "i" } },
      ];
    }

    const sortObj: Record<string, 1 | -1> =
      sortBy === "oldest"
        ? { createdAt: 1 }
        : sortBy === "feeDesc"
        ? { estimatedFee: -1 }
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

router.get("/requests/:id", async (req, res, next) => {
  try {
    const doc = await CollectionRequestModel.findById(req.params.id).lean();
    if (!doc) {
      throw new AppError("Collection request not found.", 404);
    }
    const payments = await PaymentModel.find({ requestId: doc._id })
      .sort({ createdAt: -1 })
      .lean();
    res.json({ success: true, data: { ...doc, payments } });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/requests/:id/approve - Approve & assign Operator (or reassign before collection)
router.patch("/requests/:id/approve", async (req, res, next) => {
  try {
    const parsed = approveAssignSchema.parse(req.body);
    const doc = await CollectionRequestModel.findById(req.params.id);
    if (!doc) {
      throw new AppError("Collection request not found.", 404);
    }

    const allowed = ["REQUESTED", "APPROVED", "SCHEDULED"];
    if (!allowed.includes(doc.status)) {
      throw new AppError(
        `Cannot assign operator once request is in ${doc.status} status.`,
        400
      );
    }

    const db = getNativeDb();
    const opFilter = ObjectId.isValid(parsed.operatorId)
      ? {
          role: "OPERATOR",
          isActive: { $ne: false },
          $or: [{ id: parsed.operatorId }, { _id: new ObjectId(parsed.operatorId) }],
        }
      : { role: "OPERATOR", isActive: { $ne: false }, id: parsed.operatorId };

    const operator = await db.collection("user").findOne(opFilter);
    if (!operator) {
      throw new AppError("Selected Operator does not exist or is inactive.", 400);
    }

    const opId = (operator.id as string) || operator._id.toString();
    const isReassign = doc.operatorId && doc.operatorId !== opId;

    doc.operatorId = opId;
    doc.operatorSnapshot = {
      name: String(operator.name || ""),
      email: String(operator.email || ""),
      phone: String(operator.phone || ""),
    };
    if (doc.status === "REQUESTED") {
      doc.status = "APPROVED";
    }
    doc.statusHistory.push({
      status: doc.status,
      note: isReassign
        ? `Reassigned to Operator ${operator.name}.`
        : `Approved and assigned to Operator ${operator.name}.`,
      changedBy: req.user!.id,
      changedByRole: "ADMIN",
      changedAt: new Date(),
    });
    await doc.save();

    await Promise.all([
      createNotification({
        userId: doc.customerId,
        title: isReassign ? "Operator Updated" : "Request Approved",
        message: isReassign
          ? `Your request ${doc.requestNumber} has been reassigned to ${operator.name}.`
          : `Your request ${doc.requestNumber} has been approved and assigned to ${operator.name}.`,
        type: "REQUEST_APPROVED",
        link: `/dashboard/requests/${doc._id}`,
      }),
      createNotification({
        userId: opId,
        title: "New Pickup Assigned",
        message: `You have been assigned request ${doc.requestNumber} in ${doc.areaSnapshot.name}.`,
        type: "REQUEST_APPROVED",
        link: `/operator/requests/${doc._id}`,
      }),
    ]);

    res.json({
      success: true,
      message: isReassign
        ? `Operator reassigned to ${operator.name}.`
        : `Request approved and assigned to ${operator.name}.`,
      data: doc,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/requests/:id/reject
router.patch("/requests/:id/reject", async (req, res, next) => {
  try {
    const parsed = rejectRequestSchema.parse(req.body);
    const doc = await CollectionRequestModel.findById(req.params.id);
    if (!doc) {
      throw new AppError("Collection request not found.", 404);
    }

    const allowed = ["REQUESTED", "APPROVED", "SCHEDULED"];
    if (!allowed.includes(doc.status)) {
      throw new AppError(
        `Cannot reject a request once collection has started (${doc.status}).`,
        400
      );
    }

    doc.status = "REJECTED";
    doc.rejectionReason = parsed.rejectionReason;
    doc.statusHistory.push({
      status: "REJECTED",
      note: parsed.rejectionReason,
      changedBy: req.user!.id,
      changedByRole: "ADMIN",
      changedAt: new Date(),
    });
    await doc.save();

    await createNotification({
      userId: doc.customerId,
      title: "Request Rejected",
      message: `Your request ${doc.requestNumber} was rejected. Reason: ${parsed.rejectionReason}`,
      type: "REQUEST_REJECTED",
      link: `/dashboard/requests/${doc._id}`,
    });

    res.json({
      success: true,
      message: "Collection request rejected.",
      data: doc,
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/admin/requests/:id/cancel - Admin cancels a request before collection starts
router.patch("/requests/:id/cancel", async (req, res, next) => {
  try {
    const cancelReason = String(
      req.body?.cancelReason || "Cancelled by Admin before collection"
    )
      .trim()
      .slice(0, 500);
    const doc = await CollectionRequestModel.findById(req.params.id);
    if (!doc) {
      throw new AppError("Collection request not found.", 404);
    }

    const cancellable = ["REQUESTED", "APPROVED", "SCHEDULED"];
    if (!cancellable.includes(doc.status)) {
      throw new AppError(
        `Cannot cancel a request once collection has started (${doc.status}).`,
        400
      );
    }

    doc.status = "CANCELLED";
    doc.cancelReason = cancelReason;
    doc.cancelledBy = req.user!.id;
    doc.statusHistory.push({
      status: "CANCELLED",
      note: cancelReason,
      changedBy: req.user!.id,
      changedByRole: "ADMIN",
      changedAt: new Date(),
    });
    await doc.save();

    const notifications = [
      createNotification({
        userId: doc.customerId,
        title: "Request Cancelled",
        message: `Your request ${doc.requestNumber} was cancelled by Admin. Reason: ${cancelReason}`,
        type: "REQUEST_CANCELLED",
        link: `/dashboard/requests/${doc._id}`,
      }),
    ];
    if (doc.operatorId) {
      notifications.push(
        createNotification({
          userId: doc.operatorId,
          title: "Assigned Request Cancelled",
          message: `Request ${doc.requestNumber} was cancelled by Admin.`,
          type: "REQUEST_CANCELLED",
          link: `/operator/requests`,
        })
      );
    }
    await Promise.all(notifications);

    res.json({
      success: true,
      message: "Collection request cancelled.",
      data: doc,
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/admin/requests/:id - Strictly disallowed if collection or payment records exist
router.delete("/requests/:id", async (req, res, next) => {
  try {
    const doc = await CollectionRequestModel.findById(req.params.id);
    if (!doc) {
      throw new AppError("Collection request not found.", 404);
    }
    const paymentCount = await PaymentModel.countDocuments({ requestId: doc._id });
    const hasCollectionData =
      doc.items.some((i) => i.actualWeightKg && i.actualWeightKg > 0) ||
      ["COLLECTED", "AWAITING_PAYMENT", "PAID", "COMPLETED"].includes(doc.status);

    if (paymentCount > 0 || hasCollectionData) {
      throw new AppError(
        "Requests with collection or payment records cannot be deleted.",
        409
      );
    }

    await doc.deleteOne();
    res.json({ success: true, message: "Collection request deleted." });
  } catch (err) {
    next(err);
  }
});

export default router;
