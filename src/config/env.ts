import "dotenv/config";

export const env = {
  PORT: Number(process.env.PORT) || 5000,
  NODE_ENV: process.env.NODE_ENV || "development",
  MONGODB_URI: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/greenloop",
  FRONTEND_URL: process.env.FRONTEND_URL || "http://localhost:3000",
  BETTER_AUTH_SECRET:
    process.env.BETTER_AUTH_SECRET ||
    "greenloop-dev-secret-change-in-production-min-32-chars",
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL || "http://localhost:5000",
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || "",
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || "",
  ADMIN_EMAIL: process.env.ADMIN_EMAIL || "admin@greenloop.eco",
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || "Admin@123456",
  ADMIN_NAME: process.env.ADMIN_NAME || "GreenLoop Admin",
  OPERATOR_EMAIL: process.env.OPERATOR_EMAIL || "operator@greenloop.eco",
  OPERATOR_PASSWORD: process.env.OPERATOR_PASSWORD || "Operator@123456",
  CUSTOMER_EMAIL: process.env.CUSTOMER_EMAIL || "customer@greenloop.eco",
  CUSTOMER_PASSWORD: process.env.CUSTOMER_PASSWORD || "Customer@123456",
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY || "",
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET || "",
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
  GEMINI_MODEL: process.env.GEMINI_MODEL || "gemini-flash-lite-latest",
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || "",
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || "",
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || "",
};

export function getAllowedOrigins(): string[] {
  return env.FRONTEND_URL.split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

export function getPrimaryFrontendUrl(): string {
  return getAllowedOrigins()[0] || "http://localhost:3000";
}
