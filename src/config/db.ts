import dns from "node:dns";
import mongoose from "mongoose";
import { MongoClient, Db } from "mongodb";
import { env } from "./env.js";

if (process.env.NODE_ENV !== "production") {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
}

let mongoClient: MongoClient | null = null;
let mongoDb: Db | null = null;

export async function connectDatabase(): Promise<{
  db: Db;
  client: MongoClient;
}> {
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(env.MONGODB_URI);
  }
  if (!mongoClient || !mongoDb) {
    mongoClient = new MongoClient(env.MONGODB_URI);
    await mongoClient.connect();
    // Extract db name from URI or use mongoose's connected db name
    const dbName = mongoose.connection.name || "greenloop";
    mongoDb = mongoClient.db(dbName);
  }
  console.log(`MongoDB connected: ${mongoDb.databaseName}`);
  return { db: mongoDb, client: mongoClient };
}

export function getNativeDb(): Db {
  if (!mongoDb) {
    throw new Error("Database not initialized. Call connectDatabase() first.");
  }
  return mongoDb;
}

export function getNativeClient(): MongoClient {
  if (!mongoClient) {
    throw new Error(
      "Database client not initialized. Call connectDatabase() first.",
    );
  }
  return mongoClient;
}
