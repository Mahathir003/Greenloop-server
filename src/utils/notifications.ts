import { NotificationModel, INotification } from "../models/Notification.js";
import { getNativeDb } from "../config/db.js";

export async function createNotification(input: {
  userId: string;
  title: string;
  message: string;
  type: INotification["type"];
  link?: string;
}) {
  try {
    await NotificationModel.create({
      userId: input.userId,
      title: input.title,
      message: input.message,
      type: input.type,
      link: input.link || "",
      isRead: false,
    });
  } catch (err) {
    console.error("Failed to create notification:", err);
  }
}

export async function notifyAllAdmins(input: {
  title: string;
  message: string;
  type: INotification["type"];
  link?: string;
}) {
  try {
    const db = getNativeDb();
    const admins = await db
      .collection("user")
      .find({ role: "ADMIN", isActive: { $ne: false } })
      .toArray();

    await Promise.all(
      admins.map((admin) =>
        createNotification({
          userId: (admin.id as string) || admin._id.toString(),
          title: input.title,
          message: input.message,
          type: input.type,
          link: input.link,
        })
      )
    );
  } catch (err) {
    console.error("Failed to notify admins:", err);
  }
}
