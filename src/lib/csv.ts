/** Minimal RFC 4180 CSV parser: quoted fields, escaped quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

export function parseCsvObjects(text: string): Record<string, string>[] {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
  return rows.slice(1).map((r) => {
    const o: Record<string, string> = {};
    head.forEach((h, i) => (o[h] = (r[i] ?? "").trim()));
    return o;
  });
}

export type SourceRow = {
  name: string;
  handle: string | null;
  ytId: string | null;
  lane: string | null;
  category: string | null;
  covers: string | null;
  confidence: string | null;
  note: string | null;
  /** the CSV's channel cell said "Not found" */
  notFound: boolean;
};

const PLACEHOLDER = new Set(["", "-", "--", "n/a", "na", "none", "null", "unknown", "?", "tbd", "no handle", "not found"]);

/** Pull a handle (@name) or channel id (UC...) out of a URL, a bare handle, or free text. */
export function extractRef(value: string, opts: { bare?: boolean } = {}): { handle: string | null; ytId: string | null } {
  const v = value.trim();
  if (PLACEHOLDER.has(v.toLowerCase())) return { handle: null, ytId: null };
  const id = v.match(/(?:\/channel\/|^)(UC[\w-]{22})(?:[/?#\s]|$)/);
  if (id) return { handle: null, ytId: id[1] };
  const at = v.match(/(?:youtube\.com\/|youtu\.be\/|^|\s)@([\w.\-]{3,})/i);
  if (at) return { handle: "@" + at[1].toLowerCase(), ytId: null };
  // legacy links: youtube.com/c/Name, /user/Name or youtube.com/Name resolve as handles too
  const legacy = v.match(/youtube\.com\/(?:c\/|user\/)?([\w.\-]{3,})\/?(?:[?#]|$)/i);
  if (legacy && !/^(channel|watch|playlist|results|feed|shorts|@)/i.test(legacy[1])) return { handle: "@" + legacy[1].toLowerCase(), ytId: null };
  // bare handle without "@": a single token, no URL or spaces
  const bare = v.match(/^([\w.\-]{3,})$/);
  if (opts.bare !== false && bare && !/^UC[\w-]{22}$/.test(v)) return { handle: "@" + bare[1].toLowerCase(), ytId: null };
  return { handle: null, ytId: null };
}

const g = (o: Record<string, string>, k: string) => (o[k] ?? "").trim();

const isPlaceholder = (v: string) => PLACEHOLDER.has(v.trim().toLowerCase());

/** youtube-channels.csv: set,category,name_as_written,channel,handle,url,what_it_covers,confidence,note */
export function mapYoutubeRow(o: Record<string, string>): SourceRow {
  const fromHandle = extractRef(g(o, "handle"));
  const fromUrl = extractRef(g(o, "url"));
  const ch = g(o, "channel");
  // the channel column sometimes holds "Not found": fall back to the name as written
  const name = !ch || isPlaceholder(ch) ? g(o, "name_as_written") : ch;
  return {
    name,
    handle: fromHandle.handle ?? fromUrl.handle,
    ytId: fromHandle.ytId ?? fromUrl.ytId,
    lane: null,
    category: g(o, "category") || null,
    covers: g(o, "what_it_covers") || null,
    confidence: g(o, "confidence") || null,
    note: g(o, "note") || null,
    notFound: /^not found$/i.test(ch),
  };
}

/**
 * personalities.csv: category,name,lane,notes (+ an optional handle or url column).
 * Without one of those, a handle or link inside notes is used if present; otherwise the person has no handle yet.
 */
export function mapPersonRow(o: Record<string, string>): SourceRow {
  // notes is free text ("cricket"): only an explicit @handle or a youtube link counts, never a bare word
  const explicit = extractRef(g(o, "handle") || g(o, "url") || g(o, "youtube"));
  const ref = explicit.handle || explicit.ytId ? explicit : extractRef(g(o, "notes"), { bare: false });
  return {
    name: g(o, "name"),
    handle: ref.handle,
    ytId: ref.ytId,
    lane: g(o, "lane") || null,
    category: g(o, "category") || null,
    covers: g(o, "notes") || null,
    confidence: null,
    note: null,
    notFound: false,
  };
}

/** instagram-accounts.csv: set,name_as_written,display_name,handle,url,what_they_post,lane,confidence,note */
export function mapInstagramRow(o: Record<string, string>): SourceRow {
  const h = g(o, "handle") || g(o, "url").replace(/\/+$/, "").split("/").pop() || "";
  const clean = h.replace(/^@/, "").trim();
  return {
    name: g(o, "display_name") || g(o, "name_as_written"),
    handle: PLACEHOLDER.has(clean.toLowerCase()) ? null : "@" + clean.toLowerCase(),
    ytId: null,
    lane: g(o, "lane") || null,
    category: null,
    covers: g(o, "what_they_post") || null,
    confidence: g(o, "confidence") || null,
    note: g(o, "note") || null,
    notFound: false,
  };
}
