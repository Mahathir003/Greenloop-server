import mongoose, { Schema, Document } from "mongoose";

export type RequestStatus =
  | "REQUESTED"
  | "APPROVED"
  | "REJECTED"
  | "SCHEDULED"
  | "COLLECTED"
  | "AWAITING_PAYMENT"
  | "PAID"
  | "COMPLETED"
  | "CANCELLED";

export type PaymentStatus = "UNPAID" | "PENDING" | "PAID" | "FAILED";
export type ProcessingStatus = "PENDING" | "PROCESSED";

export interface IRequestItem {
  categoryId: mongoose.Types.ObjectId;
  categoryName: string;
  categoryImage: string;
  unitPrice: number;
  estimatedWeightKg: number;
  description?: string;
  wasteImageUrl?: string;
  actualWeightKg?: number;
  recyclableWeightKg?: number;
  nonRecyclableWeightKg?: number;
  recyclingCenterId?: mongoose.Types.ObjectId | null;
  recyclingCenterName?: string;
  processingNotes?: string;
  processingStatus: ProcessingStatus;
  processedAt?: Date;
}

export interface IStatusHistoryEntry {
  status: RequestStatus;
  note?: string;
  changedBy: string;
  changedByRole: string;
  changedAt: Date;
}

export interface ICollectionRequest extends Document {
  requestNumber: string;
  customerId: string;
  customerSnapshot: {
    name: string;
    email: string;
    phone: string;
  };
  operatorId?: string | null;
  operatorSnapshot?: {
    name: string;
    email: string;
    phone: string;
  } | null;
  serviceAreaId: mongoose.Types.ObjectId;
  areaSnapshot: {
    name: string;
    city: string;
  };
  pickupAddress: string;
  preferredDate: Date;
  preferredTimeSlot: string;
  instructions?: string;
  confirmedDate?: Date;
  confirmedTimeSlot?: string;
  collectionDate?: Date;
  collectionProofUrl?: string;
  collectionNotes?: string;
  items: IRequestItem[];
  estimatedFee: number;
  finalFee?: number;
  status: RequestStatus;
  paymentStatus: PaymentStatus;
  rejectionReason?: string;
  cancelReason?: string;
  cancelledBy?: string;
  statusHistory: IStatusHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const RequestItemSchema = new Schema<IRequestItem>(
  {
    categoryId: { type: Schema.Types.ObjectId, ref: "WasteCategory", required: true },
    categoryName: { type: String, required: true },
    categoryImage: { type: String, default: "" },
    unitPrice: { type: Number, required: true, min: 0 },
    estimatedWeightKg: { type: Number, required: true, min: 0.1 },
    description: { type: String, default: "" },
    wasteImageUrl: { type: String, default: "" },
    actualWeightKg: { type: Number, min: 0 },
    recyclableWeightKg: { type: Number, min: 0 },
    nonRecyclableWeightKg: { type: Number, min: 0 },
    recyclingCenterId: { type: Schema.Types.ObjectId, ref: "RecyclingCenter", default: null },
    recyclingCenterName: { type: String, default: "" },
    processingNotes: { type: String, default: "" },
    processingStatus: {
      type: String,
      enum: ["PENDING", "PROCESSED"],
      default: "PENDING",
    },
    processedAt: { type: Date },
  },
  { _id: true }
);

const StatusHistorySchema = new Schema<IStatusHistoryEntry>(
  {
    status: {
      type: String,
      enum: [
        "REQUESTED",
        "APPROVED",
        "REJECTED",
        "SCHEDULED",
        "COLLECTED",
        "AWAITING_PAYMENT",
        "PAID",
        "COMPLETED",
        "CANCELLED",
      ],
      required: true,
    },
    note: { type: String, default: "" },
    changedBy: { type: String, required: true },
    changedByRole: { type: String, required: true },
    changedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const CollectionRequestSchema = new Schema<ICollectionRequest>(
  {
    requestNumber: { type: String, required: true, unique: true, index: true },
    customerId: { type: String, required: true, index: true },
    customerSnapshot: {
      name: { type: String, required: true },
      email: { type: String, required: true },
      phone: { type: String, default: "" },
    },
    operatorId: { type: String, default: null, index: true },
    operatorSnapshot: {
      name: { type: String, default: "" },
      email: { type: String, default: "" },
      phone: { type: String, default: "" },
    },
    serviceAreaId: { type: Schema.Types.ObjectId, ref: "ServiceArea", required: true },
    areaSnapshot: {
      name: { type: String, required: true },
      city: { type: String, required: true },
    },
    pickupAddress: { type: String, required: true, trim: true },
    preferredDate: { type: Date, required: true },
    preferredTimeSlot: { type: String, required: true },
    instructions: { type: String, default: "" },
    confirmedDate: { type: Date },
    confirmedTimeSlot: { type: String },
    collectionDate: { type: Date },
    collectionProofUrl: { type: String, default: "" },
    collectionNotes: { type: String, default: "" },
    items: { type: [RequestItemSchema], required: true, validate: [(v: unknown[]) => v.length > 0, "At least one category item is required"] },
    estimatedFee: { type: Number, required: true, min: 0 },
    finalFee: { type: Number, min: 0 },
    status: {
      type: String,
      enum: [
        "REQUESTED",
        "APPROVED",
        "REJECTED",
        "SCHEDULED",
        "COLLECTED",
        "AWAITING_PAYMENT",
        "PAID",
        "COMPLETED",
        "CANCELLED",
      ],
      default: "REQUESTED",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ["UNPAID", "PENDING", "PAID", "FAILED"],
      default: "UNPAID",
      index: true,
    },
    rejectionReason: { type: String, default: "" },
    cancelReason: { type: String, default: "" },
    cancelledBy: { type: String, default: "" },
    statusHistory: { type: [StatusHistorySchema], default: [] },
  },
  { timestamps: true }
);

CollectionRequestSchema.index({ createdAt: -1 });
CollectionRequestSchema.index({ "customerSnapshot.name": "text", requestNumber: "text" });

export const CollectionRequestModel: mongoose.Model<ICollectionRequest> =
  (mongoose.models.CollectionRequest as mongoose.Model<ICollectionRequest>) ||
  mongoose.model<ICollectionRequest>("CollectionRequest", CollectionRequestSchema);
