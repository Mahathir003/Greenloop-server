import mongoose, { Schema, Document } from "mongoose";

export interface INotification extends Document {
  userId: string;
  title: string;
  message: string;
  type:
    | "NEW_REQUEST"
    | "REQUEST_APPROVED"
    | "REQUEST_REJECTED"
    | "REQUEST_CANCELLED"
    | "PICKUP_SCHEDULED"
    | "WASTE_COLLECTED"
    | "FINAL_FEE_READY"
    | "PAYMENT_COMPLETED"
    | "PAYMENT_FAILED"
    | "RECYCLING_COMPLETED"
    | "SYSTEM";
  link?: string;
  isRead: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    userId: { type: String, required: true, index: true },
    title: { type: String, required: true },
    message: { type: String, required: true },
    type: {
      type: String,
      enum: [
        "NEW_REQUEST",
        "REQUEST_APPROVED",
        "REQUEST_REJECTED",
        "REQUEST_CANCELLED",
        "PICKUP_SCHEDULED",
        "WASTE_COLLECTED",
        "FINAL_FEE_READY",
        "PAYMENT_COMPLETED",
        "PAYMENT_FAILED",
        "RECYCLING_COMPLETED",
        "SYSTEM",
      ],
      default: "SYSTEM",
    },
    link: { type: String, default: "" },
    isRead: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

NotificationSchema.index({ userId: 1, createdAt: -1 });

export const NotificationModel: mongoose.Model<INotification> =
  (mongoose.models.Notification as mongoose.Model<INotification>) ||
  mongoose.model<INotification>("Notification", NotificationSchema);
