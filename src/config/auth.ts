import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { jwt } from "better-auth/plugins";
import { Db, MongoClient } from "mongodb";
import { env, getAllowedOrigins, getPrimaryFrontendUrl } from "./env.js";

let authInstance: ReturnType<typeof createBetterAuth> | null = null;

function createBetterAuth(db: Db, client: MongoClient) {
  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    };
  }

  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    trustedOrigins: getAllowedOrigins(),
    database: mongodbAdapter(db, { client }),
    onAPIError: {
      errorURL: `${getPrimaryFrontendUrl()}/login`,
    },
    account: {
      storeStateStrategy: "database",
      skipStateCookieCheck: true,
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 6,
    },
    socialProviders,
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "CUSTOMER",
          input: false, // STRICT: public signup cannot pass role!
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: "",
          input: true,
        },
        address: {
          type: "string",
          required: false,
          defaultValue: "",
          input: true,
        },
        isActive: {
          type: "boolean",
          required: false,
          defaultValue: true,
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      defaultCookieAttributes: {
        // First-party cookie via Next.js /api/auth proxy works in Firefox, Safari & Chrome
        sameSite: "lax",
        secure: env.NODE_ENV === "production",
        httpOnly: true,
      },
    },
    plugins: [
      jwt({
        jwt: {
          expirationTime: "7d",
          definePayload: ({ user }) => ({
            sub: user.id,
            email: user.email,
            name: user.name,
            role: (user as Record<string, unknown>).role || "CUSTOMER",
            isActive: (user as Record<string, unknown>).isActive ?? true,
          }),
        },
      }),
    ],
  });
}

export function initAuth(db: Db, client: MongoClient) {
  authInstance = createBetterAuth(db, client);
  return authInstance;
}

export function getAuth() {
  if (!authInstance) {
    throw new Error("Auth not initialized. Call initAuth() first.");
  }
  return authInstance;
}
