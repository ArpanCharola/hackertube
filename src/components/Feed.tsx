"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FeedItem, FeedPage } from "@/lib/feed.ts";
import { authClient } from "@/lib/auth-client";
import { BigCard, Card, RowCard, ShortCard } from "./Card";
import { Mark } from "./Mark";
import { Player } from "./Player";

type Status = "loading" | "ready" | "error";
type Lane = FeedPage["lanes"][number];

const BAND_MAX = 4;
const BAND_FRESH_MS = 12 * 3_600_000;
const POLL_MS = 45_000;

type Block = { kind: "grid" | "shelf"; items: FeedItem[] };

/** Keep rank order, but gather shorts into shelves between runs of long videos. */
export function toBlocks(items: FeedItem[]): Block[] {
  const longs = items.filter((i) => i.format === "long");
  const shorts = items.filter((i) => i.format === "short");
  const rank = new Map(items.map((it, i) => [it.ytId, i]));
  const blocks: Block[] = [];
  while (longs.length || shorts.length) {
    const l = longs[0] ? rank.get(longs[0].ytId)! : Infinity;
    const s = shorts[0] ? rank.get(shorts[0].ytId)! : Infinity;
    if (l <= s) blocks.push({ kind: "grid", items: longs.splice(0, 6) });
    else blocks.push({ kind: "shelf", items: shorts.splice(0, 8) });
  }
  return blocks;
}

export function Feed({ email }: { email: string }) {
  const [lane, setLane] = useState<string>("all");
  const [lanes, setLanes] = useState<Lane[]>([]);
  const [items, setItems] = useState<FeedItem[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [more, setMore] = useState(false);
  const [pending, setPending] = useState(0);
  const [playing, setPlaying] = useState<FeedItem | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [toast, setToast] = useState<{ item: FeedItem } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const laneRef = useRef(lane);
  laneRef.current = lane;
  const asof = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (which: string, offset = 0, at?: number) => {
    const q = new URLSearchParams({ offset: String(offset), limit: "30" });
    if (which !== "all") q.set("lane", which);
    if (at) q.set("asof", String(at));
    const res = await fetch(`/api/feed?${q}`, { cache: "no-store" });
    if (res.status === 401) {
      window.location.assign("/signin");
      throw new Error("signed out");
    }
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as FeedPage;
  }, []);

  const refresh = useCallback(
    async (which = laneRef.current) => {
      try {
        const page = await load(which);
        if (laneRef.current !== which) return;
        setItems(page.items);
        setNext(page.nextOffset);
        setLanes(page.lanes);
        asof.current = page.asof;
        setPending(0);
        setStatus("ready");
        setNow(Date.now());
      } catch {
        setStatus((s) => (s === "ready" ? s : "error"));
      }
    },
    [load],
  );

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("lane");
    if (p) setLane(p);
  }, []);
  useEffect(() => {
    setStatus((s) => (s === "ready" ? s : "loading"));
    window.scrollTo({ top: 0, behavior: "instant" });
    const url = new URL(window.location.href);
    if (lane === "all") url.searchParams.delete("lane");
    else url.searchParams.set("lane", lane);
    window.history.replaceState(null, "", url);
    void refresh(lane);
  }, [lane, refresh]);

  // freshness: ask every 45s how many videos arrived since this feed was made, and offer them in a pill
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible" || !asof.current) return;
      try {
        const q = new URLSearchParams({ since: String(asof.current) });
        if (laneRef.current !== "all") q.set("lane", laneRef.current);
        const r = (await (await fetch(`/api/feed/new?${q}`, { cache: "no-store" })).json()) as { count: number };
        setPending(r.count);
      } catch {}
      setNow(Date.now());
    };
    const t = setInterval(check, POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  // infinite scroll, on the same ranking snapshot
  useEffect(() => {
    const el = sentinel.current;
    if (!el || next == null) return;
    const io = new IntersectionObserver(
      async ([e]) => {
        if (!e.isIntersecting || more) return;
        setMore(true);
        try {
          const page = await load(laneRef.current, next, asof.current);
          setItems((prev) => {
            const seen = new Set(prev.map((i) => i.ytId));
            return [...prev, ...page.items.filter((i) => !seen.has(i.ytId))];
          });
          setNext(page.nextOffset);
        } finally {
          setMore(false);
        }
      },
      { rootMargin: "700px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [next, more, load]);

  const hide = async (item: FeedItem) => {
    setItems((prev) => prev.filter((i) => i.ytId !== item.ytId));
    if (playing?.ytId === item.ytId) setPlaying(null);
    setToast({ item });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 9000);
    await fetch("/api/hide", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ videoId: item.ytId }) });
  };
  const undo = async () => {
    if (!toast) return;
    const id = toast.item.ytId;
    setToast(null);
    await fetch("/api/hide", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ videoId: id }) });
    void refresh();
  };

  const { band, rest } = useMemo(() => {
    const byAge = [...items].sort((a, b) => b.publishedAt - a.publishedAt);
    // the big card and its neighbours are full-length videos; Shorts have their own shelves below.
    // Only when there are too few long videos does the band fall back to the newest of anything.
    const longs = byAge.filter((i) => i.format === "long");
    const pick = (longs.length >= 2 ? longs : byAge).slice(0, BAND_MAX);
    const ids = new Set(pick.map((p) => p.ytId));
    return { band: pick, rest: items.filter((i) => !ids.has(i.ytId)) };
  }, [items]);
  const blocks = useMemo(() => toBlocks(rest), [rest]);
  const bandFresh = band.length > 0 && now - band[0].publishedAt < BAND_FRESH_MS;
  const laneName = lane === "all" ? "Your feed" : lanes.find((l) => l.id === lane)?.label ?? "";
  const empty = status === "ready" && items.length === 0;

  return (
    <div className="shell">
      <aside className="rail">
        <div className="rail-top">
          <h1 className="brand">
            <Mark />
            <span>
              Hacker<b>Tube</b>
            </span>
          </h1>
        </div>
        <ul className="lanes" aria-label="Lanes">
          {[{ id: "all", label: "All", weight: 0 }, ...lanes].map((l) => (
            <li key={l.id}>
              <button className="lane" title={l.id === "all" ? undefined : "The bar shows how much of your feed this takes"} aria-pressed={lane === l.id} onClick={() => setLane(l.id)} style={{ ["--share" as string]: l.id === "all" ? 0 : l.weight / 3 }}>
                <i className="bar" aria-hidden />
                <span>{l.label}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="rail-foot acct">
          <b title={email}>{email}</b>
          <button className="linkbtn" onClick={async () => { await authClient.signOut(); window.location.assign("/signin"); }}>
            Sign out
          </button>
          <button className="linkbtn danger" onClick={() => setDeleting(true)}>
            Delete account
          </button>
        </div>
      </aside>

      {pending > 0 && (
        <button className="pill" onClick={() => (window.scrollTo({ top: 0 }), void refresh())}>
          {pending} new {pending === 1 ? "video" : "videos"}
        </button>
      )}

      <main className="main" data-docked={playing ? "" : undefined}>
        <div className="head">
          <h2>{laneName}</h2>
          {status === "ready" && items.length > 0 && <p>Fresh first, shaped by your picks.</p>}
        </div>

        {status === "loading" && (
          <>
            <div className="band-skeleton" aria-hidden />
            <ul className="grid" aria-busy="true" aria-label="Loading feed" style={{ listStyle: "none" }}>
              {Array.from({ length: 6 }, (_, i) => (
                <li key={i} className="skeleton" />
              ))}
            </ul>
          </>
        )}

        {status === "error" && (
          <div className="empty">
            <h2>Can’t reach the feed</h2>
            <p>The server didn’t answer. Try again in a moment.</p>
            <button className="btn" onClick={() => void refresh()}>
              Try again
            </button>
          </div>
        )}

        {empty && (
          <div className="empty">
            <h2>{lane === "all" ? "Nothing new in your lanes" : "Nothing in this lane right now"}</h2>
            <p>
              {lane === "all"
                ? "Your creators haven’t posted in the last 30 days, or you’ve hidden what they did. New uploads show up here within a minute of landing."
                : "None of the creators in this lane have posted lately. Try All, or check back soon."}
            </p>
          </div>
        )}

        {status === "ready" && items.length > 0 && (
          <>
            {band.length > 0 && (
              <section className="band" aria-label={bandFresh ? "Just dropped" : "Latest uploads"}>
                <div className="band-head">
                  <span className="live-dot" aria-hidden />
                  <h2>{bandFresh ? "Just dropped" : "Latest uploads"}</h2>
                </div>
                <div className="band-grid">
                  <BigCard item={band[0]} now={now} onPlay={setPlaying} onHide={hide} />
                  {band.length > 1 && (
                    <div className="stack">
                      {band.slice(1).map((it) => (
                        <RowCard key={it.ytId} item={it} now={now} onPlay={setPlaying} onHide={hide} />
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}

            {blocks.map((b, i) =>
              b.kind === "grid" ? (
                <ul key={i} className="grid">
                  {b.items.map((it) => (
                    <li key={it.ytId}>
                      <Card item={it} now={now} onPlay={setPlaying} onHide={hide} />
                    </li>
                  ))}
                </ul>
              ) : (
                <section key={i} className="shelf" aria-label="Shorts">
                  <div className="section-h">
                    <h2>Shorts</h2>
                  </div>
                  <ul className="shelf-row">
                    {b.items.map((it) => (
                      <li key={it.ytId} style={{ listStyle: "none" }}>
                        <ShortCard item={it} now={now} onPlay={setPlaying} onHide={hide} />
                      </li>
                    ))}
                  </ul>
                </section>
              ),
            )}
          </>
        )}
        <div ref={sentinel} className="sentinel" aria-hidden />
        {more && <p className="more">Loading more…</p>}
      </main>

      {toast && (
        <div className="toast" role="status">
          <span>Hidden. {toast.item.channel} is muted for 7 days.</span>
          <button onClick={undo}>Undo</button>
        </div>
      )}
      {playing && <Player key={playing.ytId} item={playing} onClose={() => setPlaying(null)} />}
      {deleting && <DeleteSheet onClose={() => setDeleting(false)} />}
    </div>
  );
}

function DeleteSheet({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const { error } = await authClient.deleteUser({ password: pw });
    if (error) {
      setBusy(false);
      return setErr("That password isn’t right.");
    }
    window.location.assign("/onboarding");
  };
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="del-h">
      <form onSubmit={submit}>
        <h2 id="del-h">Delete your account?</h2>
        <p>This removes your picks, your history and your login for good. It can’t be undone.</p>
        <label className="field">
          <span>Confirm with your password</span>
          <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus required />
        </label>
        {err && <p className="ob-err" role="alert">{err}</p>}
        <div className="row">
          <button type="button" className="btn btn-quiet" onClick={onClose}>Keep my account</button>
          <button className="btn btn-danger" disabled={busy}>{busy ? "Deleting…" : "Delete account"}</button>
        </div>
      </form>
    </div>
  );
}
