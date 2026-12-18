# HackerTube

A calm, shared YouTube feed for a small group of friends. Everyone picks what they are into, follows creators, and sees what those creators just posted. No sign-ups to paid services, no ads, no ranking by views or likes.

Next.js 16 (App Router), SQLite or Turso (Drizzle), Better Auth (email and password), YouTube Data API plus WebSub and RSS.

## Interests

Seven mood lanes (Bars, Laughs, Build, Mindset, Discipline, Game day, Screen) are the quick start. On top of them every user can add **any number of their own topics** (bhajan, formula 1, conspiracies, local politics, anything). Creators carry topics too, taken from the CSV category. A feed is built from the user's lanes, their topics, and the creators they ticked, and is topped up with other recent videos (labelled "More to explore") when that is thin. In onboarding a user can paste a YouTube @handle to add a creator the grid does not have yet.

## Ranking

`score = relevance x (2 if ticked) x 1 / (1 + hours / 24) + discovery bonus - seen penalty`. Relevance is the higher of the lane weight and the topic weight. About one slot in five is a popular creator the user has not ticked. A lane or a creator that already fills the feed is pulled back, and there are never more than two videos in a row from one creator. Watching 30 s, finishing, skipping and hiding nudge the weights gently (hide is a small step down and mutes that creator for 7 days). Views and likes are never used.

## Run it

```
npm install
cp .env.example .env.local     # fill in YOUTUBE_API_KEY, BETTER_AUTH_SECRET, CRON_SECRET
npm run seed -- --resolve      # load data/*.csv, find channel ids, pull recent uploads
npm run dev
```

Ingestion: new videos arrive by WebSub push (`/api/websub`) when `PUBLIC_URL` is set, and by the RSS poll (`/api/cron/poll`, bearer `CRON_SECRET`). `/api/cron/daily` renews leases and deletes videos older than 30 days. Locally the app syncs itself on start (`HT_AUTOSYNC=0` to stop that).

## Test personas

`data/test-users/*.csv` with columns `user, platform, creator name, handle/channel id, URL, category, lane, confirmed` describe test users and who they follow (YouTube and Instagram rows; Instagram creators are stored and followed but have no videos until an Instagram token is added).

```
npm run load-users -- --resolve    # create the accounts, lanes, topics and follows, then resolve and backfill
npm run e2e -- <label>             # scripted six-user onboarding test (dev server on :3000)
node tests/e2e/personas.ts <label> <email prefix>   # sign each persona in, use the feed, measure it
```

Reviews and numbers: `docs/user-test-review.md`.

## Tests

`npm test` runs unit tests (ranking, CSV, topics, persona loader, WebSub, feed). Playwright scripts live in `tests/e2e`.
