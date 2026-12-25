import { z } from "zod";

export const categoryCreateSchema = z.object({
  name: z.string().trim().min(2, "Category name must be at least 2 characters").max(80),
  description: z.string().trim().min(10, "Description must be at least 10 characters").max(1000),
  examples: z.array(z.string().trim().min(1)).default([]),
  pricePerKg: z.coerce.number().min(0, "Price must be 0 or greater").max(10000),
  imageUrl: z.string().trim().min(1, "Category image is required"),
  isActive: z.boolean().optional().default(true),
});

export const categoryUpdateSchema = categoryCreateSchema.partial();

export const areaCreateSchema = z.object({
  name: z.string().trim().min(2, "Area name is required").max(100),
  city: z.string().trim().min(2, "City or district is required").max(100),
  description: z.string().trim().max(500).optional().default(""),
  isActive: z.boolean().optional().default(true),
});

export const areaUpdateSchema = areaCreateSchema.partial();

export const recyclingCenterCreateSchema = z.object({
  name: z.string().trim().min(2, "Center name is required").max(120),
  city: z.string().trim().min(2, "City is required").max(100),
  address: z.string().trim().max(300).optional().default(""),
  contactPhone: z.string().trim().max(30).optional().default(""),
  isActive: z.boolean().optional().default(true),
});

export const recyclingCenterUpdateSchema = recyclingCenterCreateSchema.partial();

export const operatorCreateSchema = z.object({
  name: z.string().trim().min(2, "Full name is required").max(100),
  email: z.string().trim().email("Valid email address is required"),
  phone: z.string().trim().min(6, "Phone number is required").max(30),
  password: z.string().min(6, "Temporary password must be at least 6 characters").max(100),
});

export const operatorUpdateSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().min(6).max(30).optional(),
  isActive: z.boolean().optional(),
});

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  phone: z.string().trim().max(30).optional().default(""),
  address: z.string().trim().max(300).optional().default(""),
  image: z.string().trim().optional().nullable(),
});

export const createRequestSchema = z.object({
  serviceAreaId: z.string().min(1, "Please select an active service area"),
  pickupAddress: z.string().trim().min(5, "Pickup address is required").max(300),
  preferredDate: z.string().min(1, "Preferred pickup date is required"),
  preferredTimeSlot: z.string().trim().min(1, "Preferred time slot is required"),
  instructions: z.string().trim().max(600).optional().default(""),
  items: z
    .array(
      z.object({
        categoryId: z.string().min(1, "Category ID is required"),
        estimatedWeightKg: z.coerce
          .number()
          .min(0.1, "Estimated weight must be at least 0.1 kg")
          .max(10000),
        description: z.string().trim().max(500).optional().default(""),
        wasteImageUrl: z.string().trim().optional().default(""),
      })
    )
    .min(1, "Select at least one waste category"),
});

export const approveAssignSchema = z.object({
  operatorId: z.string().min(1, "Please select an active Operator"),
});

export const rejectRequestSchema = z.object({
  rejectionReason: z.string().trim().min(5, "Please provide a clear rejection reason").max(500),
});

export const schedulePickupSchema = z.object({
  confirmedDate: z.string().min(1, "Confirmed pickup date is required"),
  confirmedTimeSlot: z.string().trim().min(1, "Confirmed time slot is required"),
});

export const recordCollectionSchema = z.object({
  collectionDate: z.string().min(1, "Collection date is required"),
  collectionProofUrl: z.string().trim().optional().default(""),
  collectionNotes: z.string().trim().max(1000).optional().default(""),
  items: z
    .array(
      z.object({
        itemId: z.string().min(1),
        actualWeightKg: z.coerce
          .number()
          .min(0.1, "Actual weight must be greater than 0 kg")
          .max(50000),
      })
    )
    .min(1),
});

export const recordRecyclingSchema = z.object({
  itemId: z.string().min(1),
  recyclableWeightKg: z.coerce.number().min(0, "Cannot be negative"),
  nonRecyclableWeightKg: z.coerce.number().min(0, "Cannot be negative"),
  recyclingCenterId: z.string().optional().nullable(),
  processingNotes: z.string().trim().max(1000).optional().default(""),
});

export const aiChatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(2000),
      })
    )
    .min(1)
    .max(30),
});
