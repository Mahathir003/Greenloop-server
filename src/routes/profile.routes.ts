import { Router } from "express";
import { ObjectId } from "mongodb";
import { requireAuth } from "../middleware/auth.js";
import { getNativeDb } from "../config/db.js";
import { profileUpdateSchema } from "../utils/validators.js";
import { isValidHttpUrl } from "../utils/helpers.js";
import { AppError } from "../middleware/errorHandler.js";

const router = Router();
router.use(requireAuth);

// GET /api/profile/me - Authoritative profile for current user
router.get("/me", async (req, res) => {
  res.json({ success: true, data: req.user });
});

// PATCH /api/profile/me - Update own profile (role & email are strictly immutable!)
router.patch("/me", async (req, res, next) => {
  try {
    const parsed = profileUpdateSchema.parse(req.body);
    if (parsed.image && !isValidHttpUrl(parsed.image)) {
      throw new AppError("Invalid profile image URL.", 400);
    }

    const db = getNativeDb();
    const userId = req.user!.id;
    const filter = ObjectId.isValid(userId)
      ? { $or: [{ id: userId }, { _id: new ObjectId(userId) }] }
      : { id: userId };

    const updateFields: Record<string, unknown> = {
      name: parsed.name,
      phone: parsed.phone,
      address: parsed.address,
      updatedAt: new Date(),
    };
    if (parsed.image !== undefined) {
      updateFields.image = parsed.image;
    }

    await db.collection("user").updateOne(filter, { $set: updateFields });

    res.json({
      success: true,
      message: "Profile updated successfully.",
      data: {
        ...req.user,
        name: parsed.name,
        phone: parsed.phone,
        address: parsed.address,
        image: parsed.image !== undefined ? parsed.image : req.user!.image,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
