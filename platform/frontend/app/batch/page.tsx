"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import AppShell from "@/components/AppShell";
import ClaimDrawer from "@/components/ClaimDrawer";
import { api, pct, usd, usd2 } from "@/lib/api";

type Row = { id: number; claim_id: string; patient_name: string; payer_name: string; payer_type: string; service_date: string; total_charge: number;
  paid: number; denied: number; deadline: string; estimated_recovery: number; denial_risk: number; risk_level: string; finding_count: number; status: string; categories: string[] };
type Data = { batch: { id: number; kind: string; filename: string; form: string; claim_count: number; flagged_count: number; total_charge: number; estimated_recovery: number; denied_total: number; payer_name: string };
  claims: Row[]; by_rule: { rule: string; title: string; count: number }[]; by_category: { category: string; label: string; count: number }[] };

function BatchView() {
  const [id, setId] = useState<number | null>(null);
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [risk, setRisk] = useState("flagged");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => { const v = Number(new URLSearchParams(location.search).get("id")); if (v) setId(v); else setErr("No file selected."); }, []);
  const load = useCallback(() => { if (id) api<Data>(`/api/batches/${id}`).then(setD).catch((e) => setErr(e.message)); }, [id]);
  useEffect(load, [load]);
  const rows = useMemo(() => (d?.claims ?? []).filter((c) =>
    (risk === "all" || (risk === "flagged" ? c.finding_count > 0 : c.risk_level === risk)) &&
    (!q || `${c.claim_id} ${c.patient_name} ${c.payer_name}`.toLowerCase().includes(q.toLowerCase()))), [d, risk, q]);
  async function del() {
    if (!d || !confirm(`Delete ${d.batch.filename} and its ${d.batch.claim_count} claims?`)) return;
    await api(`/api/batches/${d.batch.id}`, { method: "DELETE" });
    location.href = "/dashboard";
  }
  if (err) return <div className="err">{err}</div>;
  if (!d) return <span className="spin" />;
  const post = d.batch.kind === "post";
  return (
    <>
      <p className="small"><Link href="/dashboard">← Dashboard</Link></p>
      <div className="row">
        <h1 style={{ margin: 0 }}>{d.batch.filename}</h1>
        <span className="pill low">{post ? "835 post-claim" : `${d.batch.form} pre-claim`}</span>
        <span className="spacer" />
        <button className="btn ghost sm" onClick={del}>Delete file</button>
      </div>
      <div className="grid g4" style={{ margin: "18px 0" }}>
        <div className="panel kpi"><div className="label">Claims</div><div className="value">{d.batch.claim_count}</div></div>
        <div className="panel kpi"><div className="label">{post ? "With denials" : "Flagged"}</div><div className="value">{d.batch.flagged_count}</div></div>
        <div className="panel kpi"><div className="label">{post ? "Denied" : "Charges"}</div><div className="value">{usd(post ? d.batch.denied_total : d.batch.total_charge)}</div></div>
        <div className="panel kpi glow"><div className="label">Est. recovery</div><div className="value metal">{usd(d.batch.estimated_recovery)}</div></div>
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="panel">
          <h3>{post ? "Work paths" : "Categories"}</h3>
          <div className="row">{d.by_category.map((c) => <span key={c.category} className="pill low">{c.label} · {c.count}</span>)}</div>
        </div>
        <div className="panel">
          <h3>Most common</h3>
          {d.by_rule.slice(0, 5).map((r) => <div key={r.rule} className="row small" style={{ margin: "6px 0" }}><span>{r.title}</span><span className="spacer" /><b>{r.count}</b></div>)}
        </div>
      </div>
      <div className="panel">
        <div className="row" style={{ marginBottom: 12 }}>
          <div className="tabs">
            {["flagged", "high", "medium", "low", "clean", "all"].map((k) => <button key={k} className={risk === k ? "on" : ""} onClick={() => setRisk(k)}>{k}</button>)}
          </div>
          <span className="spacer" />
          <input className="text" style={{ maxWidth: 280 }} placeholder="Search claim, patient, payer" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <table>
          <thead><tr><th>Claim</th><th>Patient</th><th>Payer</th><th>DOS</th><th>Risk</th><th className="num">{post ? "Denied" : "Charges"}</th><th className="num">{post ? "Act by" : "Risk %"}</th><th className="num">Recovery</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="click" onClick={() => setOpen(c.id)}>
                <td className="mono">{c.claim_id}</td><td>{c.patient_name}</td><td className="small">{c.payer_type}</td><td className="small">{c.service_date}</td>
                <td><span className={`pill ${c.risk_level}`}>{c.risk_level}</span> <span className="muted small">{c.finding_count || ""}</span></td>
                <td className="num">{usd2(post ? c.denied : c.total_charge)}</td>
                <td className="num small">{post ? c.deadline || "—" : pct(c.denial_risk)}</td>
                <td className="num"><b>{usd2(c.estimated_recovery)}</b></td>
                <td className="small">{c.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="muted" style={{ textAlign: "center" }}>No claims match this filter.</p>}
      </div>
      {open && <ClaimDrawer id={open} onClose={() => setOpen(null)} onChange={load} />}
    </>
  );
}

export default function Page() {
  return <AppShell><BatchView /></AppShell>;
}
