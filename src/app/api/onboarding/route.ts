import { requireUser } from "@/lib/session.ts";
import { LANES, isLaneId } from "@/lib/lanes.ts";
import { creatorGrid, finishOnboarding, MIN_LANES, setLane, setStep, setTick, skipLanes, userLaneRows } from "@/lib/user-data.ts";
import { cleanLabel, setUserTopic, suggestTopics, userTopicRows } from "@/lib/topics.ts";
import { addedCreatorCount, cleanHandle, ensureCreator } from "@/lib/follow.ts";
import { resolveAndBackfill } from "@/lib/jobs.ts";
import { apiKey } from "@/lib/youtube.ts";


export const dynamic = "force-dynamic";

/** Where onboarding stands, enough to resume after a reload or a sign-in. */
export async function GET(req: Request) {
  const a = await requireUser(req);
  if ("res" in a) return a.res;
  const lanes = await userLaneRows(a.user.id);
  const picked = lanes.map((l) => l.laneId);
  const topics = await userTopicRows(a.user.id);
  const done = !!a.user.onboardedAt;
  const step = done ? 4 : a.user.onboardStep >= 3 && (picked.length || topics.length) ? 3 : 2;
  return Response.json({
    email: a.user.email,
    step,
    done,
    lanes: LANES.map((l) => ({ id: l.id, label: l.label, blurb: l.blurb, picked: picked.includes(l.id) })),
    minLanes: MIN_LANES,
    topics: topics.map((t) => ({ id: t.id, label: t.label })),
    suggestions: step === 2 ? (await suggestTopics(14)).filter((t) => !topics.some((x) => x.id === t.id)) : [],
    canAdd: !!apiKey(),
    grid: step === 3 ? await creatorGrid(a.user.id, picked) : [],
  });
}

/** Every tap is saved as it happens. */
export async function POST(req: Request) {
  const a = await requireUser(req);
  if ("res" in a) return a.res;
  const b = (await req.json().catch(() => ({}))) as { action?: string; laneId?: unknown; creatorId?: unknown; on?: unknown; label?: unknown; handle?: unknown; topic?: unknown };
  const id = a.user.id;
  switch (b.action) {
    case "lane":
      if (!isLaneId(b.laneId)) return Response.json({ error: "Unknown lane" }, { status: 400 });
      await setLane(id, b.laneId, b.on !== false);
      break;
    case "topic": {
      if (typeof b.label !== "string" || cleanLabel(b.label).length < 2) return Response.json({ error: "Type a word or two" }, { status: 400 });
      if (b.on !== false && (await userTopicRows(id)).length >= 12) return Response.json({ error: "That's plenty of interests for now" }, { status: 400 });
      const t = await setUserTopic(id, b.label, b.on !== false);
      if (b.on !== false && !t) return Response.json({ error: "Try a word with letters in it" }, { status: 400 });
      break;
    }
    case "add-creator": {
      // a creator the grid doesn't have yet: a YouTube handle, resolved now and followed
      const handle = typeof b.handle === "string" ? cleanHandle(b.handle) : null;
      if (!handle) return Response.json({ error: "Paste a YouTube @handle or channel link" }, { status: 400 });
      if (!apiKey()) return Response.json({ error: "Adding creators isn't switched on yet" }, { status: 503 });
      if ((await addedCreatorCount(id)) >= 15) return Response.json({ error: "That's plenty of added channels for now" }, { status: 429 });
      const topic = typeof b.topic === "string" ? cleanLabel(b.topic) : "";
      const creatorId = await ensureCreator({ platform: "youtube", name: handle, handle, topics: topic ? [topic] : [], file: "user-added", line: 0 });
      if (!(await resolveAndBackfill(creatorId).catch(() => false))) return Response.json({ error: "Couldn't find that channel on YouTube" }, { status: 404 });
      await setTick(id, creatorId, true);
      break;
    }
    case "lanes-continue": {
      const interests = (await userLaneRows(id)).length + (await userTopicRows(id)).length;
      if (interests < MIN_LANES) return Response.json({ error: `Pick at least ${MIN_LANES} interests` }, { status: 400 });
      await setStep(id, 3);
      break;
    }
    case "lanes-skip":
      await skipLanes(id);
      await setStep(id, 3);
      break;
    case "back":
      await setStep(id, 2);
      break;
    case "creator":
      if (typeof b.creatorId !== "number" || !Number.isInteger(b.creatorId)) return Response.json({ error: "Bad creator" }, { status: 400 });
      await setTick(id, b.creatorId, b.on !== false);
      break;
    case "finish":
    case "creators-skip":
      // landing on the feed with no lanes at all (a user who skipped both screens) means every lane at half weight
      if (!(await userLaneRows(id)).length && !(await userTopicRows(id)).length) await skipLanes(id);
      await finishOnboarding(id);
      break;
    default:
      return Response.json({ error: "Unknown action" }, { status: 400 });
  }
  return new Response(null, { status: 204 });
}
