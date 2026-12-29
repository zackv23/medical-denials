"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import AppShell from "@/components/AppShell";
import { api, usd } from "@/lib/api";

type Rule = { rule: string; title: string; category: string; count: number; value: number };
type Stats = { claims: number; total_charge: number; estimated_recovery: number; flagged: number; batches: number; denied: number; paid: number;
  risk_levels: Record<string, number>; statuses: Record<string, number>; payers: { payer_type: string; claims: number; estimated_recovery: number }[]; top_rules: Rule[] };
type Batch = { id: number; kind: string; filename: string; form: string; claim_count: number; flagged_count: number; total_charge: number; estimated_recovery: number;
  denied_total: number; paid_total: number; payer_name: string; test_file: boolean; created_at: string };

function Upload({ onDone }: { onDone: (b: Batch) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function send(f: File) {
    setBusy(true); setMsg(null);
    try {
      const fd = new FormData(); fd.append("file", f);
      const r = await api<{ batch: Batch }>("/api/claims/upload", { method: "POST", body: fd });
      const b = r.batch;
      setMsg({ ok: true, text: b.kind === "post"
        ? `${f.name}: ${b.claim_count} remitted claims, ${b.flagged_count} with denials, ${usd(b.estimated_recovery)} estimated recoverable.`
        : `${f.name}: ${b.claim_count} claims scanned, ${b.flagged_count} flagged, ${usd(b.estimated_recovery)} at risk.` });
      onDone(b);
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    finally { setBusy(false); if (ref.current) ref.current.value = ""; }
  }
  return (
    <div className="panel glow">
      <div className={`drop ${over ? "over" : ""}`} onClick={() => ref.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) send(f); }}>
        <input ref={ref} type="file" hidden accept=".txt,.837,.835,.edi,.x12,.dat,text/plain" onChange={(e) => { const f = e.target.files?.[0]; if (f) send(f); }} />
        {busy ? <><span className="spin" /><p className="muted">Parsing and scanning…</p></> : (
          <>
            <h3>Drop an <span className="metal">837</span> or <span className="metal">835</span> file</h3>
            <p className="muted small">837P / 837I goes to the pre-claim scanner, 835 remits go to the post-claim scanner. Detected automatically.</p>
            <span className="btn sm">Choose file</span>
          </>
        )}
      </div>
      {msg && <p className={msg.ok ? "ok" : "err"} style={{ marginBottom: 0 }}>{msg.text}</p>}
    </div>
  );
}

function Dashboard() {
  const [kind, setKind] = useState<"pre" | "post">("pre");
  const [stats, setStats] = useState<{ pre: Stats; post: Stats } | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [err, setErr] = useState("");
  const load = useCallback(() => {
    Promise.all([api<{ pre: Stats; post: Stats }>("/api/stats"), api<Batch[]>("/api/batches")])
      .then(([s, b]) => { setStats(s); setBatches(b); }).catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  const [bill, setBill] = useState<{ configured: boolean; status: string } | null>(null);
  useEffect(() => { api<{ configured: boolean; status: string }>("/api/billing").then(setBill).catch(() => {}); }, []);
  const s = stats?.[kind];
  const list = batches.filter((b) => b.kind === kind);
  const maxRule = Math.max(1, ...(s?.top_rules.map((r) => r.value) ?? [1]));
  return (
    <>
      <div className="row" style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0 }}>Claims <span className="metal">dashboard</span></h1>
        <span className="spacer" />
        <div className="tabs">
          <button className={kind === "pre" ? "on" : ""} onClick={() => setKind("pre")}>Pre-claim scanner</button>
          <button className={kind === "post" ? "on" : ""} onClick={() => setKind("post")}>Post-claim scanner</button>
        </div>
      </div>
      {err && <div className="err">{err}</div>}
      {bill?.configured && bill.status !== "active" && (stats?.pre.claims || stats?.post.claims) ? (
        <div className="notice">
          <span className="pill gold">Next step</span>
          <span className="muted">Add a payment method to keep working recovered denials. No charge until the payer pays.</span>
          <span className="spacer" />
          <Link href="/billing" className="btn sm">Set up billing</Link>
        </div>
      ) : null}
      <Upload onDone={(b) => { setKind(b.kind as "pre" | "post"); load(); }} />
      {s && (
        <div className="grid g4" style={{ marginTop: 16 }}>
          {kind === "pre" ? (
            <>
              <div className="panel kpi"><div className="label">Claims scanned</div><div className="value">{s.claims.toLocaleString()}</div><div className="sub">{s.batches} file{s.batches === 1 ? "" : "s"}</div></div>
              <div className="panel kpi"><div className="label">Flagged</div><div className="value">{s.flagged.toLocaleString()}</div><div className="sub">{s.claims ? Math.round((s.flagged / s.claims) * 100) : 0}% of claims</div></div>
              <div className="panel kpi"><div className="label">Charges scanned</div><div className="value">{usd(s.total_charge)}</div></div>
              <div className="panel kpi glow"><div className="label">Est. recovery</div><div className="value metal">{usd(s.estimated_recovery)}</div><div className="sub">denials prevented if fixed</div></div>
            </>
          ) : (
            <>
              <div className="panel kpi"><div className="label">Remitted claims</div><div className="value">{s.claims.toLocaleString()}</div><div className="sub">{s.batches} remit{s.batches === 1 ? "" : "s"}</div></div>
              <div className="panel kpi"><div className="label">Paid</div><div className="value">{usd(s.paid)}</div></div>
              <div className="panel kpi"><div className="label">Denied</div><div className="value">{usd(s.denied)}</div><div className="sub">{s.flagged} claims with denials</div></div>
              <div className="panel kpi glow"><div className="label">Est. recoverable</div><div className="value metal">{usd(s.estimated_recovery)}</div><div className="sub">by correcting or appealing</div></div>
            </>
          )}
        </div>
      )}
      {s && s.claims === 0 && (
        <div className="panel" style={{ marginTop: 16, textAlign: "center" }}>
          <p className="muted">No {kind === "pre" ? "837 claim" : "835 remit"} files yet. Upload one above to see {kind === "pre" ? "denial risks" : "denials to work"} here.</p>
        </div>
      )}
      {s && s.claims > 0 && (
        <div className="grid g2" style={{ marginTop: 16 }}>
          <div className="panel">
            <h3>{kind === "pre" ? "Top denial risks" : "Top denial reasons"}</h3>
            {s.top_rules.map((r) => (
              <div key={r.rule} style={{ margin: "12px 0" }}>
                <div className="row small"><span>{r.title}</span><span className="spacer" /><span className="muted">{r.count} · </span><b>{usd(r.value)}</b></div>
                <div className="bar" style={{ marginTop: 6 }}><span style={{ width: `${(r.value / maxRule) * 100}%` }} /></div>
              </div>
            ))}
          </div>
          <div className="panel">
            <h3>By payer</h3>
            <table>
              <thead><tr><th>Payer type</th><th className="num">Claims</th><th className="num">Recovery</th></tr></thead>
              <tbody>{s.payers.map((p) => <tr key={p.payer_type}><td>{p.payer_type}</td><td className="num">{p.claims}</td><td className="num">{usd(p.estimated_recovery)}</td></tr>)}</tbody>
            </table>
            <div className="row small" style={{ marginTop: 16 }}>
              {Object.entries(s.risk_levels).map(([k, v]) => <span key={k} className={`pill ${k}`}>{k} {v}</span>)}
            </div>
          </div>
        </div>
      )}
      {list.length > 0 && (
        <div className="panel" style={{ marginTop: 16 }}>
          <h3>{kind === "pre" ? "Claim files" : "Remittance files"}</h3>
          <table>
            <thead><tr><th>File</th><th>{kind === "pre" ? "Type" : "Payer"}</th><th className="num">Claims</th><th className="num">Flagged</th><th className="num">{kind === "pre" ? "Charges" : "Denied"}</th><th className="num">Recovery</th><th>Uploaded</th></tr></thead>
            <tbody>
              {list.map((b) => (
                <tr key={b.id} className="click" onClick={() => (location.href = `/batch?id=${b.id}`)}>
                  <td><Link href={`/batch?id=${b.id}`}>{b.filename}</Link> {b.test_file && <span className="pill low">test</span>}</td>
                  <td>{kind === "pre" ? b.form : b.payer_name}</td>
                  <td className="num">{b.claim_count}</td><td className="num">{b.flagged_count}</td>
                  <td className="num">{usd(kind === "pre" ? b.total_charge : b.denied_total)}</td>
                  <td className="num"><b>{usd(b.estimated_recovery)}</b></td>
                  <td className="muted small">{new Date(b.created_at).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function Page() {
  return <AppShell><Dashboard /></AppShell>;
}
