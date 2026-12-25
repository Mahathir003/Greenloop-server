import mongoose, { Schema, Document } from "mongoose";

export interface IPayment extends Document {
  requestId: mongoose.Types.ObjectId;
  requestNumber: string;
  customerId: string;
  transactionId: string;
  stripeSessionId?: string;
  stripePaymentIntentId?: string;
  amount: number;
  currency: string;
  method: string;
  status: "PENDING" | "PAID" | "FAILED";
  paidAt?: Date;
  failureReason?: string;
  gatewayResponse?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const PaymentSchema = new Schema<IPayment>(
  {
    requestId: { type: Schema.Types.ObjectId, ref: "CollectionRequest", required: true },
    requestNumber: { type: String, required: true, index: true },
    customerId: { type: String, required: true, index: true },
    transactionId: { type: String, required: true, unique: true },
    stripeSessionId: { type: String, unique: true, sparse: true },
    stripePaymentIntentId: { type: String, sparse: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: "usd" },
    method: { type: String, default: "STRIPE" },
    status: {
      type: String,
      enum: ["PENDING", "PAID", "FAILED"],
      default: "PENDING",
      index: true,
    },
    paidAt: { type: Date },
    failureReason: { type: String, default: "" },
    gatewayResponse: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

// Prevent multiple PAID payments for the same collection request at DB level
PaymentSchema.index(
  { requestId: 1 },
  { unique: true, partialFilterExpression: { status: "PAID" } }
);

export const PaymentModel: mongoose.Model<IPayment> =
  (mongoose.models.Payment as mongoose.Model<IPayment>) ||
  mongoose.model<IPayment>("Payment", PaymentSchema);
