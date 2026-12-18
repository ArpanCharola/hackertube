"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { Mark } from "./Mark";

type Lane = { id: string; label: string; blurb: string; picked: boolean };
type Creator = { id: number; name: string; avatar: string | null; kind: string; recent: number; ticked: boolean };
type GridLane = { id: string; label: string; kind: "lane" | "topic"; creators: Creator[] };
type Topic = { id: string; label: string };
type State = { email: string; step: number; done: boolean; lanes: Lane[]; minLanes: number; topics: Topic[]; suggestions: Topic[]; canAdd: boolean; grid: GridLane[] };

async function post(body: Record<string, unknown>) {
  const res = await fetch("/api/onboarding", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? String(res.status));
}

const Check = () => (
  <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden>
    <path d="M5 10.5l3.3 3.2L15 6.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function Onboarding({ signedIn }: { signedIn: boolean }) {
  const [state, setState] = useState<State | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(signedIn ? 2 : 1);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/onboarding", { cache: "no-store" });
    if (res.status === 401) return setStep(1);
    const s = (await res.json()) as State;
    if (s.done) return void window.location.assign("/");
    setState(s);
    setStep(s.step === 3 ? 3 : 2);
  }, []);
  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const finish = (action: "finish" | "creators-skip") =>
    run(async () => {
      await post({ action });
      window.location.assign("/");
    });

  return (
    <div className="ob">
      <header className="ob-top">
        <h1 className="brand">
          <Mark />
          <span>
            Hacker<b>Tube</b>
          </span>
        </h1>
        <ol className="ob-steps" aria-label={`Step ${step} of 3`}>
          {[1, 2, 3].map((n) => (
            <li key={n} data-on={n <= step || undefined} data-here={n === step || undefined} />
          ))}
        </ol>
        {step === 2 && (
          <button className="ob-skip" disabled={busy} onClick={() => run(async () => { await post({ action: "lanes-skip" }); await load(); })}>
            Skip
          </button>
        )}
        {step === 3 && (
          <button className="ob-skip" disabled={busy} onClick={() => finish("creators-skip")}>
            Skip
          </button>
        )}
        {step === 1 && <a className="ob-skip" href="/signin">Sign in</a>}
      </header>

      <main className="ob-main" key={step}>
        {step === 1 && <SignUp onDone={load} />}
        {step === 2 && state && (
          <Lanes
            state={state}
            setState={setState}
            busy={busy}
            error={error}
            onContinue={() => run(async () => { await post({ action: "lanes-continue" }); await load(); })}
            onError={setError}
          />
        )}
        {step === 3 && state && (
          <Creators
            state={state}
            setState={setState}
            busy={busy}
            error={error}
            onFinish={() => finish("finish")}
            onBack={() => run(async () => { await post({ action: "back" }); await load(); })}
            onError={setError}
            onReload={load}
          />
        )}
        {(step === 2 || step === 3) && !state && <p className="ob-sub">Loading your picks…</p>}
      </main>
    </div>
  );
}

function SignUp({ onDone }: { onDone: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<{ field?: "email" | "password"; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) return setErr({ field: "email", msg: "That doesn’t look like an email address." });
    if (password.length < 8) return setErr({ field: "password", msg: "Use at least 8 characters." });
    setBusy(true);
    const { error } = await authClient.signUp.email({ email, password, name: email.split("@")[0] });
    setBusy(false);
    if (error) return setErr({ field: /exist|already/i.test(error.message ?? "") ? "email" : undefined, msg: /exist|already/i.test(error.message ?? "") ? "That email already has an account. Sign in instead." : (error.message ?? "Couldn’t create the account.") });
    await onDone();
  };
  return (
    <form className="ob-card" onSubmit={submit} noValidate>
      <h2 className="ob-h">Your own feed, in under a minute</h2>
      <p className="ob-sub">Pick what you’re into and see what those creators just posted. Email and password, nothing else.</p>
      <label className="field">
        <span>Email</span>
        <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={err?.field === "email"} aria-describedby={err?.field === "email" ? "e-email" : undefined} required />
        {err?.field === "email" && <em id="e-email" role="alert">{err.msg}</em>}
      </label>
      <label className="field">
        <span>Password</span>
        <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} aria-invalid={err?.field === "password"} aria-describedby="h-pw" required />
        {err?.field === "password" ? <em id="h-pw" role="alert">{err.msg}</em> : <small id="h-pw">8 characters or more</small>}
      </label>
      {err && !err.field && <p className="ob-err" role="alert">{err.msg}</p>}
      <button className="btn btn-wide" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
      <p className="ob-alt">Already have one? <a href="/signin">Sign in</a></p>
    </form>
  );
}

function Lanes({ state, setState, busy, error, onContinue, onError }: { state: State; setState: (s: State) => void; busy: boolean; error: string; onContinue: () => void; onError: (m: string) => void }) {
  const [text, setText] = useState("");
  const picked = state.lanes.filter((l) => l.picked).length + state.topics.length;
  const addTopic = async (label: string) => {
    const clean = label.replace(/\s+/g, " ").trim();
    if (clean.length < 2) return;
    if (state.topics.some((t) => t.label.toLowerCase() === clean.toLowerCase())) return setText("");
    try {
      await post({ action: "topic", label: clean, on: true });
      const res = await fetch("/api/onboarding", { cache: "no-store" });
      setState((await res.json()) as State);
      setText("");
      onError("");
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const dropTopic = async (t: Topic) => {
    setState({ ...state, topics: state.topics.filter((x) => x.id !== t.id), suggestions: [t, ...state.suggestions] });
    try {
      await post({ action: "topic", label: t.label, on: false });
    } catch {
      onError("Couldn’t remove that one. Try again.");
    }
  };
  const toggle = async (l: Lane) => {
    const on = !l.picked;
    setState({ ...state, lanes: state.lanes.map((x) => (x.id === l.id ? { ...x, picked: on } : x)) });
    try {
      await post({ action: "lane", laneId: l.id, on });
    } catch {
      setState({ ...state, lanes: state.lanes.map((x) => (x.id === l.id ? { ...x, picked: !on } : x)) });
      onError("Couldn’t save that one. Try again.");
    }
  };
  return (
    <section className="ob-wide">
      <h2 className="ob-h">What are you in the mood for?</h2>
      <p className="ob-sub">Pick at least {state.minLanes}. Your feed is built from these, and it adapts as you watch.</p>
      <ul className="ob-lanes">
        {state.lanes.map((l, i) => (
          <li key={l.id} style={{ ["--i" as string]: i }}>
            <button className="ob-lane" aria-pressed={l.picked} onClick={() => toggle(l)}>
              <span className="ob-lane-t">{l.label}</span>
              <span className="ob-lane-b">{l.blurb}</span>
              <span className="ob-tick"><Check /></span>
            </button>
          </li>
        ))}
      </ul>
      <div className="ob-more">
        <h3>Into something else?</h3>
        <p className="ob-sub">Type anything: bhajan, formula 1, conspiracies, chess, local politics. It doesn’t have to fit a lane.</p>
        <form className="ob-add" onSubmit={(e) => { e.preventDefault(); void addTopic(text); }}>
          <input aria-label="Add an interest" placeholder="Add an interest" value={text} maxLength={40} onChange={(e) => setText(e.target.value)} />
          <button className="btn btn-quiet" disabled={text.trim().length < 2}>Add</button>
        </form>
        {(state.topics.length > 0 || state.suggestions.length > 0) && (
          <ul className="ob-chips">
            {state.topics.map((t) => (
              <li key={t.id}>
                <button className="tag" aria-pressed="true" onClick={() => dropTopic(t)} aria-label={`Remove ${t.label}`}>
                  {t.label}
                  <span aria-hidden>×</span>
                </button>
              </li>
            ))}
            {state.suggestions.slice(0, 10).map((t) => (
              <li key={t.id}>
                <button className="tag" onClick={() => addTopic(t.label)}>+ {t.label}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p className="ob-err" role="alert">{error}</p>}
      <div className="ob-bar">
        <span className="ob-count" aria-live="polite">{picked} picked</span>
        <button className="btn" disabled={busy || picked < state.minLanes} onClick={onContinue}>
          {picked < state.minLanes ? `Pick ${state.minLanes - picked} more` : "Continue"}
        </button>
      </div>
    </section>
  );
}

function Creators({ state, setState, busy, error, onFinish, onBack, onError, onReload }: { state: State; setState: (s: State) => void; busy: boolean; error: string; onFinish: () => void; onBack: () => void; onError: (m: string) => void; onReload: () => Promise<void> }) {
  const [adding, setAdding] = useState<string | null>(null);
  const [handle, setHandle] = useState<Record<string, string>>({});
  const add = async (sectionId: string, label: string | null) => {
    const h = (handle[sectionId] ?? "").trim();
    if (!h) return;
    setAdding(sectionId);
    onError("");
    try {
      await post({ action: "add-creator", handle: h, topic: label });
      setHandle({ ...handle, [sectionId]: "" });
      await onReload();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setAdding(null);
    }
  };
  const ticked = state.grid.reduce((n, l) => n + l.creators.filter((c) => c.ticked).length, 0);
  const lock = useRef(new Set<number>());
  const toggle = async (c: Creator) => {
    if (lock.current.has(c.id)) return;
    lock.current.add(c.id);
    const on = !c.ticked;
    const set = (v: boolean) => setState({ ...state, grid: state.grid.map((l) => ({ ...l, creators: l.creators.map((x) => (x.id === c.id ? { ...x, ticked: v } : x)) })) });
    set(on);
    try {
      await post({ action: "creator", creatorId: c.id, on });
    } catch {
      set(!on);
      onError("Couldn’t save that one. Try again.");
    } finally {
      lock.current.delete(c.id);
    }
  };
  return (
    <section className="ob-wide">
      <h2 className="ob-h">Who do you want to see more of?</h2>
      <p className="ob-sub">Tick the creators you like. They get first say in your feed; the rest of each lane fills in around them.</p>
      {state.grid.map((lane) => (
        <div key={lane.id} className="ob-group">
          <h3>{lane.label}</h3>
          {lane.creators.length === 0 && (
            <p className="ob-sub">
              {lane.kind === "topic" ? (state.canAdd ? "No creators here yet. Add a channel below and you’ll get its videos." : "No creators here yet. We’ll fill this in as channels are added.") : "Nobody is in this lane yet. You’ll still get its videos."}
            </p>
          )}
          <ul className="ob-creators">
            {lane.creators.map((c) => (
              <li key={c.id}>
                <button className="ob-creator" aria-pressed={c.ticked} onClick={() => toggle(c)}>
                  <span className="avatar ob-av" aria-hidden>
                    {c.avatar ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={c.avatar} alt="" loading="lazy" referrerPolicy="no-referrer" /> : c.name.charAt(0).toUpperCase()}
                  </span>
                  <span className="ob-cn">{c.name}</span>
                  <span className="ob-cs">{c.recent > 0 ? `${c.recent} new this month` : "Quiet lately"}</span>
                  <span className="ob-tick"><Check /></span>
                </button>
              </li>
            ))}
          </ul>
          {lane.kind === "topic" && state.canAdd && (
            <form className="ob-add" onSubmit={(e) => { e.preventDefault(); void add(lane.id, lane.label); }}>
              <input aria-label={`Add a YouTube channel for ${lane.label}`} placeholder="Know a channel? Paste its @handle" value={handle[lane.id] ?? ""} onChange={(e) => setHandle({ ...handle, [lane.id]: e.target.value })} />
              <button className="btn btn-quiet" disabled={adding !== null || !(handle[lane.id] ?? "").trim()}>{adding === lane.id ? "Looking…" : "Add"}</button>
            </form>
          )}
        </div>
      ))}
      {error && <p className="ob-err" role="alert">{error}</p>}
      <div className="ob-bar">
        <button className="btn btn-quiet" disabled={busy} onClick={onBack}>Back</button>
        <span className="ob-count" aria-live="polite">{ticked} ticked</span>
        <button className="btn" disabled={busy} onClick={onFinish}>Show my feed</button>
      </div>
    </section>
  );
}
