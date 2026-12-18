import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const ts = (name: string) => integer(name, { mode: "timestamp_ms" });

// ---- Better Auth (email + password) ----
export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: ts("created_at").notNull().default(sql`(unixepoch() * 1000)`),
  updatedAt: ts("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
  /** set when onboarding finishes (or is skipped to the end) */
  onboardedAt: ts("onboarded_at"),
  /** where onboarding resumes: 2 = pick lanes, 3 = tick creators (screen 1 is the sign-up itself) */
  onboardStep: integer("onboard_step").notNull().default(2),
});

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: ts("created_at").notNull().default(sql`(unixepoch() * 1000)`),
    updatedAt: ts("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("session_user").on(t.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: ts("created_at").notNull().default(sql`(unixepoch() * 1000)`),
    updatedAt: ts("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("account_user").on(t.userId)],
);

/** Better Auth expects this table to exist even with email verification off. */
export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().default(sql`(unixepoch() * 1000)`),
  updatedAt: ts("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
});

// ---- catalogue (shared by every user) ----
export const lane = sqliteTable("lane", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  sort: integer("sort").notNull(),
});

/** A person or channel someone can follow. One row per creator, whatever platforms they are on. */
export const creator = sqliteTable(
  "creator",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    key: text("key").notNull().unique(), // lowercased handle, else name
    name: text("name").notNull(),
    kind: text("kind").notNull().default("channel"), // 'channel' | 'person'
    laneId: text("lane_id").references(() => lane.id),
    avatar: text("avatar"),
    /** shown in the onboarding grid; ordered by `rank` (the CSV's own order, never views or likes) */
    popular: integer("popular", { mode: "boolean" }).notNull().default(true),
    rank: integer("rank").notNull().default(0),
    createdAt: ts("created_at").notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("creator_lane").on(t.laneId)],
);

/** Where a creator lives on one platform, and which CSV row said so. */
export const creatorSource = sqliteTable(
  "creator_source",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    creatorId: integer("creator_id").notNull().references(() => creator.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(), // 'youtube' | 'instagram'
    handle: text("handle"),
    externalId: text("external_id"), // YouTube channel id (UC...)
    uploadsPlaylist: text("uploads_playlist"),
    file: text("file").notNull(), // which CSV
    line: integer("line"),
    category: text("category"),
    confidence: text("confidence"), // from the CSV, or 'guessed-handle' when matched from the name
    lastPolledAt: ts("last_polled_at"),
  },
  (t) => [
    uniqueIndex("creator_source_ext").on(t.platform, t.externalId),
    uniqueIndex("creator_source_handle").on(t.platform, t.handle),
    index("creator_source_creator").on(t.creatorId),
  ],
);

export const contentItem = sqliteTable(
  "content_item",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    platform: text("platform").notNull().default("youtube"),
    externalId: text("external_id").notNull(), // YouTube video id
    creatorId: integer("creator_id").notNull().references(() => creator.id, { onDelete: "cascade" }),
    laneId: text("lane_id"),
    title: text("title").notNull(),
    thumbUrl: text("thumb_url"),
    publishedAt: ts("published_at").notNull(),
    durationS: integer("duration_s"),
    format: text("format").notNull().default("long"), // 'short' | 'long'
    detectedAt: ts("detected_at").notNull(),
    via: text("via").notNull(), // 'websub' | 'poll' | 'seed'
  },
  (t) => [
    uniqueIndex("content_ext").on(t.platform, t.externalId),
    index("content_published").on(t.publishedAt),
    index("content_creator").on(t.creatorId),
  ],
);

// ---- per user ----
export const userLane = sqliteTable(
  "user_lane",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    laneId: text("lane_id").notNull().references(() => lane.id),
    weight: real("weight").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.userId, t.laneId] })],
);

export const userCreator = sqliteTable(
  "user_creator",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    creatorId: integer("creator_id").notNull().references(() => creator.id, { onDelete: "cascade" }),
    ticked: integer("ticked", { mode: "boolean" }).notNull().default(true),
    mutedUntil: ts("muted_until"),
  },
  (t) => [primaryKey({ columns: [t.userId, t.creatorId] })],
);

export const watchEvent = sqliteTable(
  "watch_event",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    contentId: integer("content_id").notNull().references(() => contentItem.id, { onDelete: "cascade" }),
    creatorId: integer("creator_id").notNull(),
    laneId: text("lane_id"),
    type: text("type").notNull(), // 'open' | 'watch_30s' | 'finish' | 'skip' | 'hide'
    seconds: real("seconds").notNull().default(0),
    createdAt: ts("created_at").notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("watch_user_time").on(t.userId, t.createdAt), index("watch_user_content").on(t.userId, t.contentId)],
);

/** Free-form interests ("bhajan", "conspiracy", "formula 1"): any number, beyond the seven mood lanes. */
export const topic = sqliteTable("topic", {
  id: text("id").primaryKey(), // slug
  label: text("label").notNull(),
});

export const creatorTopic = sqliteTable(
  "creator_topic",
  {
    creatorId: integer("creator_id").notNull().references(() => creator.id, { onDelete: "cascade" }),
    topicId: text("topic_id").notNull().references(() => topic.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.creatorId, t.topicId] }), index("creator_topic_topic").on(t.topicId)],
);

export const userTopic = sqliteTable(
  "user_topic",
  {
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    topicId: text("topic_id").notNull().references(() => topic.id, { onDelete: "cascade" }),
    weight: real("weight").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.userId, t.topicId] })],
);

export const websubSubscription = sqliteTable("websub_subscription", {
  channelId: text("channel_id").primaryKey(), // YouTube channel id
  topic: text("topic").notNull(),
  status: text("status").notNull().default("pending"), // 'pending' | 'active' | 'failed'
  requestedAt: ts("requested_at"),
  expiresAt: ts("expires_at"),
  lastError: text("last_error"),
});

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
