import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { eq } from "drizzle-orm";
import { db, rawDb, schema } from "../db/index.ts";

const baseURL = process.env.BETTER_AUTH_URL || "http://localhost:3000";

/** Wipe everything a user owns that is not covered by a foreign-key cascade, so delete-account is complete either way. */
export async function deleteUserData(userId: string) {
  const d = await db();
  await d.delete(schema.watchEvent).where(eq(schema.watchEvent.userId, userId));
  await d.delete(schema.userCreator).where(eq(schema.userCreator.userId, userId));
  await d.delete(schema.userLane).where(eq(schema.userLane.userId, userId));
  await d.delete(schema.userTopic).where(eq(schema.userTopic.userId, userId));
}

export const auth = betterAuth({
  baseURL,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [baseURL, "http://localhost:3000", "http://127.0.0.1:3000"],
  database: drizzleAdapter(rawDb(), {
    provider: "sqlite",
    schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
  }),
  emailAndPassword: { enabled: true, autoSignIn: true, minPasswordLength: 8, requireEmailVerification: false },
  user: {
    additionalFields: {
      onboardedAt: { type: "date", required: false, input: false },
      onboardStep: { type: "number", required: false, defaultValue: 2, input: false },
    },
    deleteUser: {
      enabled: true,
      beforeDelete: async (u) => {
        await deleteUserData(u.id);
      },
    },
  },
  plugins: [nextCookies()],
});
