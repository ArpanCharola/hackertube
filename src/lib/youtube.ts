/** YouTube Data API v3 + public Atom feed helpers. Key comes from the environment only. */

const API = "https://www.googleapis.com/youtube/v3";

export function apiKey(): string | null {
  return process.env.YOUTUBE_API_KEY?.trim() || null;
}

async function api<T>(path: string, params: Record<string, string>): Promise<T> {
  const key = apiKey();
  if (!key) throw new Error("YOUTUBE_API_KEY is not set");
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("key", key);
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    // Never echo the URL: it carries the key.
    const body = await res.text().catch(() => "");
    throw new Error(`YouTube API ${path} failed: ${res.status} ${body.slice(0, 200).replace(key, "***")}`);
  }
  return (await res.json()) as T;
}

type Thumbs = Record<string, { url: string }>;
const pickThumb = (t?: Thumbs) => t?.medium?.url ?? t?.high?.url ?? t?.default?.url ?? null;

/** ISO 8601 duration (PT1H2M3S) to seconds. */
export function parseDuration(iso: string | undefined): number | null {
  if (!iso) return null;
  const m = iso.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  return (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + +(m[4] ?? 0);
}

export const SHORT_MAX_SECONDS = 180;

export function formatFor(durationS: number | null, title = ""): "short" | "long" {
  if (durationS != null) return durationS <= SHORT_MAX_SECONDS ? "short" : "long";
  return /#shorts?\b/i.test(title) ? "short" : "long";
}

const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * Handles worth trying for someone listed only by name. Resolved with channels.list?forHandle (1 quota unit each);
 * search.list (100 units) is never used anywhere in this app.
 */
export function guessHandles(name: string): string[] {
  const base = norm(name.replace(/^(dr|mr|mrs|ms)\.?\s+/i, ""));
  const full = norm(name);
  const out = new Set<string>();
  for (const b of [full, base]) if (b.length >= 3) for (const suffix of ["", "official", "tv"]) out.add("@" + b + suffix);
  return [...out];
}

/** A guessed channel is accepted only when its title is the person's name (a tiny "official" style suffix allowed). */
export function titleMatchesName(title: string, name: string): boolean {
  const t = norm(title);
  const n = [norm(name), norm(name.replace(/^(dr|mr|mrs|ms)\.?\s+/i, ""))];
  return n.some((x) => x.length >= 3 && (t === x || ["official", "tv", "vevo", "music"].some((s) => t === x + s)));
}

export type ChannelInfo = {
  ytId: string;
  name: string;
  handle: string | null;
  uploadsPlaylist: string | null;
  avatar: string | null;
};

type ChannelsResp = {
  items?: {
    id: string;
    snippet: { title: string; customUrl?: string; thumbnails?: Thumbs };
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
  }[];
};

export async function resolveChannel(ref: { ytId?: string | null; handle?: string | null }): Promise<ChannelInfo | null> {
  const params: Record<string, string> = { part: "snippet,contentDetails" };
  if (ref.ytId) params.id = ref.ytId;
  else if (ref.handle) params.forHandle = ref.handle;
  else return null;
  const r = await api<ChannelsResp>("/channels", params);
  const c = r.items?.[0];
  if (!c) return null;
  return {
    ytId: c.id,
    name: c.snippet.title,
    handle: c.snippet.customUrl?.toLowerCase() ?? ref.handle ?? null,
    uploadsPlaylist: c.contentDetails?.relatedPlaylists?.uploads ?? "UU" + c.id.slice(2),
    avatar: pickThumb(c.snippet.thumbnails),
  };
}

export type VideoInfo = {
  ytId: string;
  channelYtId: string;
  title: string;
  thumb: string | null;
  publishedAt: number;
  durationS: number | null;
  live: boolean;
};

type VideosResp = {
  items?: {
    id: string;
    snippet: { channelId: string; title: string; publishedAt: string; thumbnails?: Thumbs; liveBroadcastContent?: string };
    contentDetails?: { duration?: string };
  }[];
};

export async function videoDetails(ids: string[]): Promise<VideoInfo[]> {
  const out: VideoInfo[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const r = await api<VideosResp>("/videos", { part: "snippet,contentDetails", id: ids.slice(i, i + 50).join(","), maxResults: "50" });
    for (const v of r.items ?? []) {
      out.push({
        ytId: v.id,
        channelYtId: v.snippet.channelId,
        title: v.snippet.title,
        thumb: pickThumb(v.snippet.thumbnails) ?? `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
        publishedAt: Date.parse(v.snippet.publishedAt),
        durationS: parseDuration(v.contentDetails?.duration),
        live: v.snippet.liveBroadcastContent === "live" || v.snippet.liveBroadcastContent === "upcoming",
      });
    }
  }
  return out;
}

type PlaylistResp = { items?: { contentDetails: { videoId: string } }[] };

export async function recentUploadIds(playlistId: string, max = 15): Promise<string[]> {
  const r = await api<PlaylistResp>("/playlistItems", { part: "contentDetails", playlistId, maxResults: String(max) });
  return (r.items ?? []).map((i) => i.contentDetails.videoId);
}

// ---- Atom (WebSub payloads and the public RSS feed share this format) ----

export type AtomEntry = {
  ytId: string;
  channelYtId: string;
  title: string;
  publishedAt: number;
  updatedAt: number;
};

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? unescapeXml(m[1].trim()) : "";
};

export function parseAtom(xml: string): AtomEntry[] {
  const out: AtomEntry[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const ytId = tag(e, "yt:videoId");
    const channelYtId = tag(e, "yt:channelId");
    if (!ytId || !channelYtId) continue;
    const published = Date.parse(tag(e, "published"));
    out.push({
      ytId,
      channelYtId,
      title: tag(e, "title"),
      publishedAt: Number.isFinite(published) ? published : Date.now(),
      updatedAt: Date.parse(tag(e, "updated")) || Date.now(),
    });
  }
  return out;
}

/** Public per-channel feed: no API key needed, last ~15 uploads. Used as a fallback poll. */
export async function fetchChannelFeed(channelYtId: string): Promise<AtomEntry[]> {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelYtId)}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`RSS ${channelYtId}: ${res.status}`);
  return parseAtom(await res.text());
}
