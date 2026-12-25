import { Request, Response, NextFunction } from "express";
import { jwtVerify, createLocalJWKSet, JSONWebKeySet } from "jose";
import { ObjectId } from "mongodb";
import { getNativeDb } from "../config/db.js";
import { env } from "../config/env.js";
import { UserRole } from "../models/User.js";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  phone?: string;
  address?: string;
  image?: string | null;
  isActive: boolean;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      tokenPayload?: Record<string, unknown>;
    }
  }
}

// Cache the JWKS keys from MongoDB `jwks` collection briefly
let cachedJwks: { keys: JSONWebKeySet; fetchedAt: number } | null = null;
const JWKS_CACHE_MS = 60_000;

async function getJwksKeySet() {
  const now = Date.now();
  if (cachedJwks && now - cachedJwks.fetchedAt < JWKS_CACHE_MS) {
    return createLocalJWKSet(cachedJwks.keys);
  }
  const db = getNativeDb();
  const docs = await db.collection("jwks").find({}).toArray();
  const keys = docs.map((doc) => {
    const publicKey =
      typeof doc.publicKey === "string"
        ? JSON.parse(doc.publicKey)
        : doc.publicKey;
    return {
      ...publicKey,
      kid: doc.id || (doc._id ? doc._id.toString() : undefined),
    };
  });
  const keySet: JSONWebKeySet = { keys };
  cachedJwks = { keys: keySet, fetchedAt: now };
  return createLocalJWKSet(keySet);
}

async function verifyBearerToken(token: string) {
  const expectedIssuer = env.BETTER_AUTH_URL.replace(/\/$/, "");
  try {
    const keySet = await getJwksKeySet();
    const { payload } = await jwtVerify(token, keySet, {
      issuer: expectedIssuer,
      audience: expectedIssuer,
    });
    return payload;
  } catch {
    // Force refresh JWKS cache once in case keys rotated
    cachedJwks = null;
    const keySet = await getJwksKeySet();
    const { payload } = await jwtVerify(token, keySet, {
      issuer: expectedIssuer,
      audience: expectedIssuer,
    });
    return payload;
  }
}

export async function lookupUserById(userId: string): Promise<AuthUser | null> {
  const db = getNativeDb();
  const col = db.collection("user");
  let doc = await col.findOne({ id: userId });
  if (!doc && ObjectId.isValid(userId)) {
    doc = await col.findOne({ _id: new ObjectId(userId) });
  }
  if (!doc) {
    doc = await col.findOne({ _id: userId as unknown as ObjectId });
  }
  if (!doc) return null;

  return {
    id: (doc.id as string) || doc._id.toString(),
    email: String(doc.email || ""),
    name: String(doc.name || ""),
    role: (doc.role as UserRole) || "CUSTOMER",
    phone: String(doc.phone || ""),
    address: String(doc.address || ""),
    image: doc.image ? String(doc.image) : null,
    isActive: doc.isActive !== false,
  };
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      res.status(401).json({
        success: false,
        message: "Authentication required. Missing Bearer token.",
      });
      return;
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      res.status(401).json({
        success: false,
        message: "Authentication required. Empty Bearer token.",
      });
      return;
    }

    const payload = await verifyBearerToken(token);
    const userId = String(payload.sub || payload.id || "");
    if (!userId) {
      res.status(401).json({
        success: false,
        message: "Invalid authentication token payload.",
      });
      return;
    }

    // Fetch authoritative user record from MongoDB so role/active status cannot be forged
    const user = await lookupUserById(userId);
    if (!user) {
      res.status(401).json({
        success: false,
        message: "User account not found.",
      });
      return;
    }

    if (!user.isActive) {
      res.status(403).json({
        success: false,
        message: "Your account has been deactivated. Please contact Admin.",
      });
      return;
    }

    req.user = user;
    req.tokenPayload = payload as Record<string, unknown>;
    next();
  } catch (err) {
    res.status(401).json({
      success: false,
      message: "Invalid or expired authentication token.",
      error: env.NODE_ENV === "development" ? String(err) : undefined,
    });
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        message: "Access denied. You do not have permission for this resource.",
      });
      return;
    }
    next();
  };
}
