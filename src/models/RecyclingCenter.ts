import mongoose, { Schema, Document } from "mongoose";

export interface IRecyclingCenter extends Document {
  name: string;
  city: string;
  address: string;
  contactPhone: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const RecyclingCenterSchema = new Schema<IRecyclingCenter>(
  {
    name: { type: String, required: true, trim: true, unique: true },
    city: { type: String, required: true, trim: true },
    address: { type: String, default: "", trim: true },
    contactPhone: { type: String, default: "", trim: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const RecyclingCenterModel: mongoose.Model<IRecyclingCenter> =
  (mongoose.models.RecyclingCenter as mongoose.Model<IRecyclingCenter>) ||
  mongoose.model<IRecyclingCenter>("RecyclingCenter", RecyclingCenterSchema);
