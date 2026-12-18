"use client";

import { useState } from "react";
import type { FeedItem } from "@/lib/feed.ts";
import { ageLabel, durationLabel } from "@/lib/time.ts";

export function Avatar({ item }: { item: Pick<FeedItem, "avatar" | "channel"> }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="avatar" aria-hidden>
      {item.avatar && !failed ? (
        // no-referrer: Google's image host rejects some referrers with 429
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        item.channel.trim().charAt(0).toUpperCase()
      )}
    </span>
  );
}

function Thumb({ item, newChip }: { item: FeedItem; newChip?: boolean }) {
  return (
    <div className="thumb">
      {item.thumb && /* eslint-disable-next-line @next/next/no-img-element */ <img src={item.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />}
      {newChip && item.isNew && <span className="chip chip-new">New</span>}
      {item.durationS != null && <span className="chip chip-time">{durationLabel(item.durationS)}</span>}
    </div>
  );
}

const label = (i: FeedItem) => `Play ${i.title} by ${i.channel}`;

type Props = { item: FeedItem; now: number; onPlay: (i: FeedItem) => void; onHide: (i: FeedItem) => void };

function HideBtn({ item, onHide }: { item: FeedItem; onHide: (i: FeedItem) => void }) {
  return (
    <button className="hide-btn" onClick={() => onHide(item)} aria-label={`Hide ${item.title} and mute ${item.channel} for 7 days`} title={`Hide this and mute ${item.channel} for 7 days`}>
      Hide
    </button>
  );
}

/** Standard long-video card. */
export function Card({ item, now, onPlay, onHide }: Props) {
  return (
    <article className="card">
      <HideBtn item={item} onHide={onHide} />
      <button className="hit" onClick={() => onPlay(item)} aria-label={label(item)}>
        <Thumb item={item} newChip />
      </button>
      <div className="card-body">
        <Avatar item={item} />
        <div>
          <button className="hit" onClick={() => onPlay(item)} aria-hidden tabIndex={-1}>
            <h3 className="card-title">
              <span className="u">{item.title}</span>
            </h3>
          </button>
          <div className="meta">
            <span className="ch">{item.channel}</span>
            <span>{ageLabel(item.publishedAt, now)}</span>
            {item.reason && !item.isNew && <span className="why">{item.reason}</span>}
          </div>
        </div>
      </div>
    </article>
  );
}

/** Portrait card for the shorts shelf. */
export function ShortCard({ item, now, onPlay, onHide }: Props) {
  return (
    <article className="short">
      <HideBtn item={item} onHide={onHide} />
      <button className="hit" onClick={() => onPlay(item)} aria-label={label(item)}>
        <Thumb item={item} newChip />
        <h3 className="card-title" style={{ marginTop: 10 }}>
          <span className="u">{item.title}</span>
        </h3>
      </button>
      <div className="meta">
        <span className="ch">{item.channel}</span>
        <span>{ageLabel(item.publishedAt, now)}</span>
      </div>
    </article>
  );
}

/** The age stamp shown on the band: minutes while it is fresh, then hours. */
export function AgeFig({ publishedAt, now }: { publishedAt: number; now: number }) {
  const s = ageLabel(publishedAt, now);
  return <span className="age-fig">{s === "just now" ? "now" : s.replace(" ago", "")}</span>;
}

/** Large lead card for the band. */
export function BigCard({ item, now, onPlay, onHide }: Props) {
  return (
    <article className="big">
      <HideBtn item={item} onHide={onHide} />
      <button className="hit" onClick={() => onPlay(item)} aria-label={label(item)}>
        <Thumb item={item} />
        <h3 className="big-title">{item.title}</h3>
      </button>
      <div className="big-meta">
        <AgeFig publishedAt={item.publishedAt} now={now} />
        <span>{item.channel}</span>
      </div>
    </article>
  );
}

/** Compact row for the band's side stack. */
export function RowCard({ item, now, onPlay, onHide }: Props) {
  return (
    <article className="row-wrap">
      <HideBtn item={item} onHide={onHide} />
      <button className="hit row-card" onClick={() => onPlay(item)} aria-label={label(item)}>
        <Thumb item={item} />
        <div>
          <h3 className="row-title">{item.title}</h3>
          <div className="row-meta">
            {item.channel} · <AgeFig publishedAt={item.publishedAt} now={now} />
          </div>
        </div>
      </button>
    </article>
  );
}
