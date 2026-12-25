import { Router } from "express";
import multer from "multer";
import { requireAuth } from "../middleware/auth.js";
import { cloudinary, isCloudinaryConfigured } from "../config/cloudinary.js";
import { AppError } from "../middleware/errorHandler.js";

const router = Router();

const ALLOWED_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"]);
const MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SIZE_BYTES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_TYPES.has(file.mimetype)) {
      cb(new AppError("Invalid image type. Allowed: JPEG, PNG, WebP, GIF.", 400));
      return;
    }
    cb(null, true);
  },
});

// POST /api/upload - Upload image to Cloudinary
router.post("/", requireAuth, upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) {
      throw new AppError("Please attach an image file.", 400);
    }

    if (!isCloudinaryConfigured()) {
      throw new AppError(
        "Cloudinary is not configured on the server. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to greenloop-server/.env.",
        503
      );
    }

    const folder = String(req.body?.folder || "greenloop").replace(/[^a-zA-Z0-9/_-]/g, "");

    const result = await new Promise<{ secure_url: string; public_id: string }>(
      (resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: `greenloop/${folder}`,
            resource_type: "image",
            transformation: [{ width: 1200, height: 1200, crop: "limit", quality: "auto" }],
          },
          (error, uploadResult) => {
            if (error || !uploadResult) {
              reject(error || new Error("Cloudinary upload failed."));
              return;
            }
            resolve({
              secure_url: uploadResult.secure_url,
              public_id: uploadResult.public_id,
            });
          }
        );
        stream.end(req.file!.buffer);
      }
    );

    res.status(201).json({
      success: true,
      message: "Image uploaded successfully.",
      data: {
        url: result.secure_url,
        publicId: result.public_id,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
