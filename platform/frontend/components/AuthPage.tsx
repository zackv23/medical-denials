"use client";
import { SignIn, SignUp } from "@clerk/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import AuthRoot, { clerkAppearance, useConfig } from "@/components/Auth";
import { Brand } from "@/components/Nav";
import { TOKEN_KEY } from "@/lib/api";

function safeNext(): string {
  if (typeof window === "undefined") return "/dashboard";
  const n = new URLSearchParams(location.search).get("next") || "/dashboard";
  return n.startsWith("/") && !n.startsWith("//") ? n : "/dashboard";
}

function TokenLogin() {
  const [v, setV] = useState("");
  const [err, setErr] = useState("");
  const router = useRouter();
  async function go(e: React.FormEvent) {
    e.preventDefault();
    const r = await fetch("/api/stats", { headers: { Authorization: `Bearer ${v}` } });
    if (!r.ok) return setErr("That access token was not accepted.");
    localStorage.setItem(TOKEN_KEY, v);
    router.push(safeNext());
  }
  return (
    <form onSubmit={go} className="panel glow" style={{ width: "min(420px, 100%)" }}>
      <h2>Sign in</h2>
      <p className="muted small">Enter your practice access token.</p>
      <input className="text" type="password" value={v} onChange={(e) => setV(e.target.value)} placeholder="Access token" autoFocus />
      {err && <p className="err">{err}</p>}
      <button className="btn" style={{ width: "100%", marginTop: 14 }}>Continue</button>
    </form>
  );
}

function Form({ mode }: { mode: "login" | "signup" }) {
  const cfg = useConfig();
  const [next, setNext] = useState("/dashboard");
  useEffect(() => setNext(safeNext()), []);
  if (cfg?.auth === "clerk") {
    return mode === "login"
      ? <SignIn routing="hash" signUpUrl="/signup" forceRedirectUrl={next} appearance={clerkAppearance as never} />
      : <SignUp routing="hash" signInUrl="/login" forceRedirectUrl={next} appearance={clerkAppearance as never} />;
  }
  if (cfg?.auth === "token") return <TokenLogin />;
  return <div className="err">Sign-in is not configured on this server yet.</div>;
}

export default function AuthPage({ mode }: { mode: "login" | "signup" }) {
  return (
    <>
      <nav className="nav"><div className="wrap"><Brand /></div></nav>
      <div className="auth-wrap">
        <aside className="auth-side">
          <span className="pill gold" style={{ alignSelf: "flex-start" }}>{mode === "login" ? "Welcome back" : "Free first scan"}</span>
          <h1 style={{ fontSize: 44, marginTop: 18 }}>
            {mode === "login" ? <>Your claims, <span className="metal">scanned</span> and ranked.</> : <>Catch the denial <span className="metal">before</span> the payer does.</>}
          </h1>
          <div style={{ marginTop: 20 }}>
            <div className="check">✦ <span><b>Pre-claim</b>: 837P / 837I scanned against 50+ denial rules</span></div>
            <div className="check">✦ <span><b>Post-claim</b>: 835 denials sorted into correct, appeal or write off</span></div>
            <div className="check">✦ <span><b>Recovery value</b> and remediation on every claim</span></div>
            <div className="check">✦ <span><b>AHCCCS-aware</b> for Arizona primary care, pediatrics and urgent care</span></div>
          </div>
        </aside>
        <main className="auth-form">
          <AuthRoot><Form mode={mode} /></AuthRoot>
        </main>
      </div>
    </>
  );
}
