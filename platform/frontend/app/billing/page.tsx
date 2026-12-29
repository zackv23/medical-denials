"use client";
import { useEffect, useState } from "react";
import AppShell from "@/components/AppShell";
import { api } from "@/lib/api";

type Account = { configured: boolean; mode: string; status: "none" | "pending" | "active"; clinic_name: string; email: string; providers: number; has_customer: boolean;
  pricing: { prior_auth_rate: number; other_rate: number } };

function Billing() {
  const [a, setA] = useState<Account | null>(null);
  const [form, setForm] = useState({ clinic_name: "", email: "", providers: 1 });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const sid = q.get("session_id");
    const load = sid && q.get("status") === "success"
      ? api<Account>(`/api/billing/confirm?session_id=${encodeURIComponent(sid)}`, { method: "POST" })
      : api<Account>("/api/billing");
    load.then((x) => {
      setA(x);
      setForm({ clinic_name: x.clinic_name, email: x.email, providers: x.providers || 1 });
      if (sid) { history.replaceState(null, "", "/billing"); setMsg({ ok: x.status === "active", text: x.status === "active" ? "Payment method saved. You're all set." : "Checkout isn't finished yet." }); }
      if (q.get("status") === "cancel") setMsg({ ok: false, text: "Checkout was cancelled. Nothing was saved." });
    }).catch((e) => setMsg({ ok: false, text: (e as Error).message }));
  }, []);

  async function checkout(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { location.href = (await api<{ url: string }>("/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) })).url; }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); setBusy(false); }
  }
  async function portal() {
    setBusy(true);
    try { location.href = (await api<{ url: string }>("/api/billing/portal", { method: "POST" })).url; }
    catch (err) { setMsg({ ok: false, text: (err as Error).message }); setBusy(false); }
  }

  if (!a) return msg ? <p className="err">{msg.text}</p> : <div className="spin" />;
  return (
    <div className="grid g2" style={{ alignItems: "start" }}>
      <div className="panel glow">
        <span className={`pill ${a.status === "active" ? "clean" : "gold"}`}>{a.status === "active" ? "Billing active" : a.status === "pending" ? "Checkout started" : "No payment method"}</span>
        <h2 style={{ marginTop: 12 }}>Billing</h2>
        {a.status === "active" ? (
          <>
            <p className="muted">{a.clinic_name} · {a.email} · {a.providers} provider{a.providers === 1 ? "" : "s"}</p>
            <p className="muted">Your payment method is on file. You&apos;re billed only on denied claims Proclaim helps recover, after the payer pays.</p>
            <button className="btn" disabled={busy} onClick={portal}>Manage payment method</button>
          </>
        ) : !a.configured ? (
          <p className="muted" style={{ lineHeight: 1.6 }}>Card setup opens soon. Until then every scan is free, and nothing is owed for claims you recover in the meantime.</p>
        ) : (
          <form onSubmit={checkout} className="grid" style={{ gap: 12 }}>
            <label className="small muted">Clinic name<input className="text" required value={form.clinic_name} onChange={(e) => setForm({ ...form, clinic_name: e.target.value })} /></label>
            <label className="small muted">Billing email<input className="text" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="small muted">Billing providers<input className="text" type="number" min={1} max={500} value={form.providers} onChange={(e) => setForm({ ...form, providers: Number(e.target.value) || 1 })} /></label>
            <button className="btn" disabled={busy}>{busy ? "Opening Stripe…" : "Add card or bank account"}</button>
            <p className="muted small" style={{ margin: 0 }}>Secure checkout by Stripe. Nothing is charged today.{a.mode === "test" ? " (Test mode)" : ""}</p>
          </form>
        )}
        {msg && <p className={msg.ok ? "ok" : "err"} style={{ marginBottom: 0 }}>{msg.text}</p>}
      </div>
      <div className="panel">
        <h3 style={{ marginTop: 0 }}>What you pay</h3>
        <div className="grid">
          <div className="check price-row"><span>Prior-auth denials (CARC 15, 197, 198)</span><b className="metal price">{Math.round(a.pricing.prior_auth_rate * 100)}%</b></div>
          <div className="check price-row"><span>All other denied claims recovered</span><b className="metal price">⅓</b></div>
          <div className="check price-row"><span>Pre-claim and post-claim scans</span><b className="metal price">Free</b></div>
        </div>
        <p className="muted small">No setup fee, no monthly minimum, cancel any time.</p>
      </div>
    </div>
  );
}

export default function Page() { return <AppShell><Billing /></AppShell>; }
