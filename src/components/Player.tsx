"use client";

import { useEffect, useRef } from "react";
import type { FeedItem } from "@/lib/feed.ts";

type YTPlayer = { getCurrentTime(): number; getDuration(): number; destroy(): void };
type YTApi = {
  Player: new (el: HTMLElement, opts: unknown) => YTPlayer;
  PlayerState: { ENDED: number; PLAYING: number; PAUSED: number };
};
declare global {
  interface Window {
    YT?: YTApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiReady: Promise<YTApi> | null = null;
function loadApi(): Promise<YTApi> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiReady ??= new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT!);
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(s);
  });
  return apiReady;
}

function send(videoId: string, type: string, seconds: number) {
  const body = JSON.stringify({ videoId, type, seconds });
  // sendBeacon survives tab close; text/plain avoids a CORS preflight and the route parses it itself.
  if (!navigator.sendBeacon?.("/api/watch", body)) {
    void fetch("/api/watch", { method: "POST", body, keepalive: true });
  }
}

/** Plays one video and reports what it saw: open, progress, complete, or a quick skip. */
export function Player({ item, onClose }: { item: FeedItem; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef({ maxFrac: 0, seconds: 0, played: 0, completed: false, flushed: false, thirty: false });

  useEffect(() => {
    const id = item.ytId;
    state.current = { maxFrac: 0, seconds: 0, played: 0, completed: false, flushed: false, thirty: false };
    const st = state.current;
    let player: YTPlayer | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    const sample = () => {
      if (!player) return;
      const dur = player.getDuration?.() || 0;
      const cur = player.getCurrentTime?.() || 0;
      if (dur > 0) st.maxFrac = Math.max(st.maxFrac, Math.min(1, cur / dur));
      st.seconds = Math.max(st.seconds, cur);
      if (!st.completed && st.maxFrac >= 0.9) {
        st.completed = true;
        send(id, "finish", st.seconds);
      }
    };
    const flush = () => {
      if (st.flushed) return;
      sample();
      st.flushed = true;
      if (!st.completed && !st.thirty && st.maxFrac < 0.1 && st.played < 15) send(id, "skip", st.seconds);
    };

    send(id, "open", 0);
    void loadApi().then((YT) => {
      if (cancelled || !host.current) return;
      host.current.innerHTML = "<div></div>";
      player = new YT.Player(host.current.firstElementChild as HTMLElement, {
        videoId: id,
        width: "100%",
        height: "100%",
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
        events: {
          onStateChange: (e: { data: number }) => {
            if (e.data === YT.PlayerState.PLAYING) {
              timer ??= setInterval(() => {
                st.played += 3;
                sample();
                if (st.played >= 30 && !st.thirty) {
                  st.thirty = true;
                  send(id, "watch_30s", st.seconds);
                }
              }, 3000);
            } else {
              if (timer) clearInterval(timer);
              timer = null;
              if (e.data === YT.PlayerState.ENDED) {
                st.maxFrac = 1;
                sample();
              } else if (e.data === YT.PlayerState.PAUSED) sample();
            }
          },
        },
      });
    });

    const onHide = () => flush();
    window.addEventListener("pagehide", onHide);
    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", onHide);
      if (timer) clearInterval(timer);
      flush();
      try {
        player?.destroy();
      } catch {}
    };
  }, [item.ytId]);

  return (
    <aside className="dock" aria-label="Now playing">
      <div className="dock-head">
        <div className="dock-title">
          <strong>{item.title}</strong>
          <span>{item.channel}</span>
        </div>
        <button className="btn btn-quiet" onClick={onClose} aria-label="Close player">
          Close
        </button>
      </div>
      <div className="dock-video" ref={host} />
    </aside>
  );
}
