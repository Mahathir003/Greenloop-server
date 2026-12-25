import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { NotificationModel } from "../models/Notification.js";
import { parsePagination } from "../utils/helpers.js";

const router = Router();
router.use(requireAuth);

// GET /api/notifications - Current user's notifications
router.get("/", async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>);
    const filter = { userId: req.user!.id };

    const [items, total, unreadCount] = await Promise.all([
      NotificationModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      NotificationModel.countDocuments(filter),
      NotificationModel.countDocuments({ userId: req.user!.id, isRead: false }),
    ]);

    res.json({
      success: true,
      data: items,
      unreadCount,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
    });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/notifications/read-all
router.patch("/read-all", async (req, res, next) => {
  try {
    await NotificationModel.updateMany(
      { userId: req.user!.id, isRead: false },
      { $set: { isRead: true } }
    );
    res.json({ success: true, message: "All notifications marked as read." });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/notifications/:id/read
router.patch("/:id/read", async (req, res, next) => {
  try {
    const notif = await NotificationModel.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!.id },
      { $set: { isRead: true } },
      { new: true }
    );
    if (!notif) {
      res.status(404).json({ success: false, message: "Notification not found." });
      return;
    }
    res.json({ success: true, data: notif });
  } catch (err) {
    next(err);
  }
});

export default router;
