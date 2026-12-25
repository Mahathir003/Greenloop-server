import { Router } from "express";
import { WasteCategoryModel } from "../models/WasteCategory.js";
import { ServiceAreaModel } from "../models/ServiceArea.js";
import { RecyclingCenterModel } from "../models/RecyclingCenter.js";
import { CollectionRequestModel } from "../models/CollectionRequest.js";

const router = Router();

// GET /api/public/categories - active categories only
router.get("/categories", async (_req, res, next) => {
  try {
    const categories = await WasteCategoryModel.find({ isActive: true })
      .sort({ createdAt: 1 })
      .lean();
    res.json({ success: true, data: categories });
  } catch (err) {
    next(err);
  }
});

// GET /api/public/categories/:id
router.get("/categories/:id", async (req, res, next) => {
  try {
    const category = await WasteCategoryModel.findOne({
      _id: req.params.id,
      isActive: true,
    }).lean();
    if (!category) {
      res.status(404).json({ success: false, message: "Category not found." });
      return;
    }
    res.json({ success: true, data: category });
  } catch (err) {
    next(err);
  }
});

// GET /api/public/areas - active service areas
router.get("/areas", async (_req, res, next) => {
  try {
    const areas = await ServiceAreaModel.find({ isActive: true })
      .sort({ city: 1, name: 1 })
      .lean();
    res.json({ success: true, data: areas });
  } catch (err) {
    next(err);
  }
});

// GET /api/public/recycling-centers - active centers
router.get("/recycling-centers", async (_req, res, next) => {
  try {
    const centers = await RecyclingCenterModel.find({ isActive: true })
      .sort({ name: 1 })
      .lean();
    res.json({ success: true, data: centers });
  } catch (err) {
    next(err);
  }
});

// GET /api/public/impact-stats - live aggregate stats for homepage
router.get("/impact-stats", async (_req, res, next) => {
  try {
    const [requestAgg, activeAreas, activeCategories] = await Promise.all([
      CollectionRequestModel.aggregate([
        {
          $group: {
            _id: null,
            completedPickups: {
              $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
            },
            totalRequests: { $sum: 1 },
          },
        },
      ]),
      ServiceAreaModel.countDocuments({ isActive: true }),
      WasteCategoryModel.countDocuments({ isActive: true }),
    ]);

    const weightAgg = await CollectionRequestModel.aggregate([
      { $unwind: "$items" },
      {
        $group: {
          _id: null,
          totalCollectedKg: { $sum: { $ifNull: ["$items.actualWeightKg", 0] } },
          totalRecycledKg: { $sum: { $ifNull: ["$items.recyclableWeightKg", 0] } },
        },
      },
    ]);

    const totalCollectedKg = Math.round((weightAgg[0]?.totalCollectedKg || 0) * 10) / 10;
    const totalRecycledKg = Math.round((weightAgg[0]?.totalRecycledKg || 0) * 10) / 10;
    // Conservative estimate: 1.5 kg CO2e saved per kg recycled
    const co2SavedKg = Math.round(totalRecycledKg * 1.5 * 10) / 10;
    const recyclingRate =
      totalCollectedKg > 0
        ? Math.min(100, Math.round((totalRecycledKg / totalCollectedKg) * 100))
        : 0;

    res.json({
      success: true,
      data: {
        totalCollectedKg,
        totalRecycledKg,
        co2SavedKg,
        recyclingRate,
        completedPickups: requestAgg[0]?.completedPickups || 0,
        activeAreas,
        activeCategories,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
