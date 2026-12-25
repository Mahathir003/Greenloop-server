import { CollectionRequestModel } from "../models/CollectionRequest.js";

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export async function generateRequestNumber(): Promise<string> {
  const year = new Date().getFullYear();
  const prefix = `GL-${year}-`;
  const last = await CollectionRequestModel.findOne({
    requestNumber: { $regex: `^${prefix}` },
  })
    .sort({ createdAt: -1 })
    .select("requestNumber")
    .lean();

  let seq = 1;
  if (last?.requestNumber) {
    const parts = last.requestNumber.split("-");
    const parsed = parseInt(parts[2] || "0", 10);
    if (!Number.isNaN(parsed)) seq = parsed + 1;
  }
  const randomSuffix = Math.floor(Math.random() * 90 + 10);
  const candidate = `${prefix}${String(seq).padStart(4, "0")}`;
  const exists = await CollectionRequestModel.exists({ requestNumber: candidate });
  return exists ? `${prefix}${String(seq).padStart(4, "0")}-${randomSuffix}` : candidate;
}

export function parsePagination(query: Record<string, unknown>) {
  const page = Math.max(1, parseInt(String(query.page || "1"), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(query.limit || "10"), 10) || 10));
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

export function isValidHttpUrl(val: string): boolean {
  if (!val) return true;
  if (val.startsWith("/")) return true;
  try {
    const u = new URL(val);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}
