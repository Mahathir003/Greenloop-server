import mongoose, { Schema, Document } from "mongoose";

export interface IWasteCategory extends Document {
  name: string;
  slug: string;
  description: string;
  examples: string[];
  pricePerKg: number;
  imageUrl: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const WasteCategorySchema = new Schema<IWasteCategory>(
  {
    name: { type: String, required: true, trim: true, unique: true },
    slug: { type: String, required: true, trim: true, unique: true, lowercase: true },
    description: { type: String, required: true, trim: true },
    examples: { type: [String], default: [] },
    pricePerKg: { type: Number, required: true, min: 0 },
    imageUrl: { type: String, required: true, trim: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const WasteCategoryModel: mongoose.Model<IWasteCategory> =
  (mongoose.models.WasteCategory as mongoose.Model<IWasteCategory>) ||
  mongoose.model<IWasteCategory>("WasteCategory", WasteCategorySchema);
