import mongoose, { Schema, Document } from "mongoose";

export type UserRole = "CUSTOMER" | "OPERATOR" | "ADMIN";

export interface IUser extends Document {
  _id: mongoose.Types.ObjectId;
  id?: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  image?: string | null;
  role: UserRole;
  phone?: string;
  address?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },
    image: { type: String, default: null },
    role: {
      type: String,
      enum: ["CUSTOMER", "OPERATOR", "ADMIN"],
      default: "CUSTOMER",
    },
    phone: { type: String, default: "" },
    address: { type: String, default: "" },
    isActive: { type: Boolean, default: true },
  },
  {
    collection: "user",
    timestamps: true,
    strict: false,
  }
);

export const UserModel: mongoose.Model<IUser> =
  (mongoose.models.User as mongoose.Model<IUser>) ||
  mongoose.model<IUser>("User", UserSchema);
