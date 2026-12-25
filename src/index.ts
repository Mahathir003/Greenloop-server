import express, { Request, Response } from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { env, getAllowedOrigins } from "./config/env.js";
import { connectDatabase } from "./config/db.js";
import { initAuth } from "./config/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";

import publicRoutes from "./routes/public.routes.js";
import profileRoutes from "./routes/profile.routes.js";
import customerRoutes from "./routes/customer.routes.js";
import operatorRoutes from "./routes/operator.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import paymentRoutes, { stripeWebhookHandler } from "./routes/payment.routes.js";
import uploadRoutes from "./routes/upload.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import notificationRoutes from "./routes/notification.routes.js";

let appPromise: Promise<express.Express> | null = null;

async function createApp(): Promise<express.Express> {
  const { db, client } = await connectDatabase();
  const auth = initAuth(db, client);

  const app = express();
  const allowedOrigins = getAllowedOrigins();

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow server-to-server / curl / webhook requests with no Origin header
        if (!origin) return callback(null, true);
        const normalized = origin.replace(/\/$/, "");
        if (allowedOrigins.includes(normalized)) {
          return callback(null, true);
        }
        console.warn(`CORS blocked origin: ${origin} (allowed: ${allowedOrigins.join(", ")})`);
        return callback(null, false);
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
      exposedHeaders: ["set-auth-jwt"],
    })
  );

  // Stripe webhook MUST be mounted before express.json() for raw body signature verification
  app.post(
    "/api/payments/webhook",
    express.raw({ type: "application/json" }),
    stripeWebhookHandler
  );

  // Better Auth handler MUST be mounted before express.json()
  app.all("/api/auth/*", toNodeHandler(auth));

  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true }));

  // Root & Favicon (prevents 404 when opening backend URL directly in browser)
  app.get("/", (_req, res) => {
    res.json({
      success: true,
      service: "GreenLoop API",
      status: "running",
      health: "/api/health",
    });
  });
  app.get("/favicon.ico", (_req, res) => res.status(204).end());

  // Health Check
  app.get("/api/health", (_req, res) => {
    res.json({
      success: true,
      service: "GreenLoop API",
      status: "healthy",
      timestamp: new Date().toISOString(),
    });
  });

  // Application API Routes
  app.use("/api/public", publicRoutes);
  app.use("/api/profile", profileRoutes);
  app.use("/api/customer", customerRoutes);
  app.use("/api/operator", operatorRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/payments", paymentRoutes);
  app.use("/api/upload", uploadRoutes);
  app.use("/api/ai", aiRoutes);
  app.use("/api/notifications", notificationRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

function getApp(): Promise<express.Express> {
  if (!appPromise) {
    appPromise = createApp().catch((err) => {
      // Allow retry on next request if initial cold-start failed
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

// Vercel Serverless Function entrypoint
export default async function handler(req: Request, res: Response) {
  const app = await getApp();
  return app(req, res);
}

// Local standalone server (skipped when running on Vercel)
if (!process.env.VERCEL) {
  getApp()
    .then((app) => {
      app.listen(env.PORT, () => {
        console.log(`GreenLoop backend running at http://localhost:${env.PORT}`);
        console.log(`Allowed frontend origins: ${getAllowedOrigins().join(", ")}`);
      });
    })
    .catch((err) => {
      console.error("Failed to start GreenLoop server:", err);
      process.exit(1);
    });
}
