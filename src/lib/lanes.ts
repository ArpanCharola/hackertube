/** The seven mood lanes. Keywords match as word prefixes ("sport" hits "sports"); a trailing "!" means the whole word only. */
export const LANES = [
  { id: "bars", label: "Bars", blurb: "Rap, cyphers, new drops", aliases: ["music", "rap", "hiphop"], keywords: ["bars!", "freestyle", "rap", "cypher", "hip hop", "hip-hop", "hiphop", "lyric", "verse", "music", "song", "beat", "rapper"] },
  { id: "laughs", label: "Laughs", blurb: "Stand-up, sketches, roasts", aliases: ["comedy"], keywords: ["comed", "funny", "stand-up", "standup", "stand up", "roast", "sketch", "prank", "meme", "humor", "humour", "skit", "laugh"] },
  { id: "build", label: "Build", blurb: "Code, startups, making things", aliases: ["tech"], keywords: ["build", "coding", "programming", "startup", "entrepreneur", "engineer", "design", "ai!", "tutorial", "developer", "software", "maker", "tech", "science", "diy", "business"] },
  { id: "mindset", label: "Mindset", blurb: "Podcasts, psychology, big ideas", aliases: ["podcast", "psychology", "spirituality"], keywords: ["mindset", "motivat", "stoic", "philosoph", "psycholog", "focus", "success", "life lesson", "mental", "wisdom", "self-help", "self help", "interview", "podcast", "spiritual"] },
  { id: "discipline", label: "Discipline", blurb: "Training, habits, routines", aliases: ["fitness"], keywords: ["discipline", "habit", "routine", "workout", "gym", "fitness", "calisthenics", "bodybuilding", "training", "athlete", "health", "fasting", "self improvement", "self-improvement", "productivity", "military", "cold plunge"] },
  { id: "gameday", label: "Game day", blurb: "Highlights, matches, fights", aliases: ["game day", "game-day", "sports", "sport"], keywords: ["game day", "gameday", "sport", "highlights", "match", "nba", "nfl", "ufc", "mma", "boxing", "wrestling", "cricket", "ipl", "football", "soccer", "basketball", "tennis", "golf", "f1!", "formula 1", "playoffs", "fight"] },
  { id: "screen", label: "Screen", blurb: "Trailers, actors, film and TV", aliases: ["movies", "actors", "actor", "actress", "cinema", "films"], keywords: ["trailer", "movie", "film", "cinema", "tv!", "television", "series", "anime", "scene", "episode", "box office", "screen", "actor", "actress", "bollywood", "hollywood"] },
] as const;

export type LaneId = (typeof LANES)[number]["id"];

export const LANE_IDS: LaneId[] = LANES.map((l) => l.id);

export function isLaneId(v: unknown): v is LaneId {
  return typeof v === "string" && (LANE_IDS as string[]).includes(v);
}

export function laneLabel(id: string | null): string {
  return LANES.find((l) => l.id === id)?.label ?? "";
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, "");

/** Map free text from a CSV ("Game Day", "game_day", "Bars", "Rap/Music" is NOT handled here, see categoryToLane) to a lane id. */
export function normalizeLane(raw: string | undefined | null): LaneId | null {
  if (!raw) return null;
  const k = squash(raw);
  for (const l of LANES) {
    if ([l.id, l.label, ...l.aliases].some((n) => squash(n) === k)) return l.id;
  }
  return null;
}

/**
 * The agreed YouTube-category mapping. Categories are matched by their parts, so "Rap/Music" hits
 * Bars and "Psychology/Spirit" hits Mindset. Anything else returns null (the seed then tries keywords).
 */
const CATEGORY_RULES: [RegExp, LaneId][] = [
  [/\b(rap|music|hip.?hop)\b/i, "bars"],
  [/\bcomed/i, "laughs"],
  [/\btech/i, "build"],
  [/\b(podcast|psycholog|spirit)/i, "mindset"],
  [/\bfitness/i, "discipline"],
  [/\bsports?\b/i, "gameday"],
  [/\b(actor|actors|actress|movie|movies|film)/i, "screen"],
];

export function categoryToLane(category: string | null | undefined): LaneId | null {
  if (!category) return null;
  for (const [re, lane] of CATEGORY_RULES) if (re.test(category)) return lane;
  return null;
}

const esc = (k: string) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function hits(text: string, kw: string): boolean {
  const whole = kw.endsWith("!");
  const word = esc(whole ? kw.slice(0, -1) : kw);
  return new RegExp(`(^|[^a-z0-9])${word}${whole ? "($|[^a-z0-9])" : ""}`).test(text);
}

/** Keyword fallback for free text. Highest hit count wins; ties go to the earlier lane. */
export function classifyLane(text: string): LaneId | null {
  const t = text.toLowerCase();
  let best: LaneId | null = null;
  let bestHits = 0;
  for (const l of LANES) {
    let n = 0;
    for (const kw of l.keywords) if (hits(t, kw)) n++;
    if (n > bestHits) {
      best = l.id;
      bestHits = n;
    }
  }
  return best;
}
