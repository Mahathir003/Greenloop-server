import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { env } from "../config/env.js";

export class AppError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({
    success: false,
    message: "API endpoint not found.",
  });
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      message: err.message,
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: "Validation failed.",
      errors: err.errors.map((e) => ({
        path: e.path.join("."),
        message: e.message,
      })),
    });
    return;
  }

  const anyErr = err as { code?: number; message?: string; name?: string };
  if (anyErr?.code === 11000) {
    res.status(409).json({
      success: false,
      message: "A record with this unique value already exists.",
    });
    return;
  }

  if (anyErr?.name === "CastError") {
    res.status(400).json({
      success: false,
      message: "Invalid resource identifier.",
    });
    return;
  }

  console.error("Unhandled server error:", err);
  res.status(500).json({
    success: false,
    message: "Internal server error.",
    detail: env.NODE_ENV === "development" ? anyErr?.message : undefined,
  });
}
