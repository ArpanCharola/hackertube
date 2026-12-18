"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { Mark } from "./Mark";

export function SignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    const { error } = await authClient.signIn.email({ email, password });
    if (error) {
      setBusy(false);
      return setErr("That email and password don’t match. Check them and try again.");
    }
    window.location.assign("/");
  };
  return (
    <div className="ob">
      <header className="ob-top">
        <h1 className="brand">
          <Mark />
          <span>Hacker<b>Tube</b></span>
        </h1>
        <span />
        <a className="ob-skip" href="/onboarding">Create account</a>
      </header>
      <main className="ob-main">
        <form className="ob-card" onSubmit={submit}>
          <h2 className="ob-h">Welcome back</h2>
          <label className="field">
            <span>Email</span>
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {err && <p className="ob-err" role="alert">{err}</p>}
          <button className="btn btn-wide" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          <p className="ob-alt">New here? <a href="/onboarding">Create an account</a></p>
        </form>
      </main>
    </div>
  );
}
