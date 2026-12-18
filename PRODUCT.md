# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
Next.js (App Router) with API routes as the backend, SQLite for v1 behind a thin data layer. Hosting and a hosted database (Render) come later. Inferred from the call notes, not interviewed: no answer mechanism in this run.

## Users
Arpan, one person, scrolling a personal feed of the YouTube channels and people he follows, mostly on a phone or laptop in spare moments. Single-user in v1 (no accounts). [from call]

## Product Purpose
One feed of what the people he follows just posted, in real time, that learns from what he watches so the lanes he actually watches rise ("like the algorithm YouTube or Hotstar does"), without the rest of YouTube around it. [from call]

## Positioning
Not a recommender over all of YouTube: the candidate pool is only his own list, so the ranking is about order and mood, not discovery. Push-driven freshness (WebSub) rather than polling.

## Operating Context
Eight mood lanes: Discipline, Sports, Music, Laughs, Entertainment, Movies & Actors, Mindset, Build. Each lane mixes short clips, long videos and new releases. Version 1 is YouTube only; Instagram and X come later. Sources are CSVs (channels, personalities, Instagram) placed in data/.

## Capabilities and Constraints
- Home layout is undecided (one blended scroll vs picking a lane first). V1 ships a blended scroll with lane tabs. [open decision]
- YouTube Data API key arrives later via .env.local; never committed.
- No cloud resources or deploys in v1 work.
- Instagram list is stored but not used in v1.

## Evidence on Hand
No CSVs received yet at time of writing. Do not fabricate channels.

## Product Principles
- The feed is only people he chose.
- New uploads outrank everything for a short window, then settle.
- Watching teaches the ranking; the reason a video is where it is is visible.
- Every lane carries short, long and new.
