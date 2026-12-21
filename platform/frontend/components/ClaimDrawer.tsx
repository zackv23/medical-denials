"use client";
import { useEffect, useState } from "react";
import { api, pct, usd2 } from "@/lib/api";

type Finding = {
  rule: string; category: string; severity: string; title: string; message: string; remediation: string; field: string; carc: string;
  probability: number; lines: number[]; charge_at_risk: number; expected_loss: number; path_label?: string; deadline?: string; days_left?: number;
};
type Line = { number: number; code: string; modifiers: string[]; revenue_code?: string; units: number; charge?: number; billed?: number; paid?: number; dos: string; dx_pointers?: number[] };
type ClaimDetail = {
  id: number; kind: string; claim_id: string; form: string; payer_name: string; payer_type: string; patient_name: string; service_date: string;
  total_charge: number; paid: number; denied: number; estimated_recovery: number; denial_risk: number; risk_level: string; status: string; deadline: string;
  findings: Finding[]; detail: Record<string, unknown> & { lines: Line[]; diagnoses?: string[]; status_label?: string; payer_icn?: string };
};
const CAT: Record<string, string> = { documentation: "Missing documentation", coding: "Coding mismatch", payer: "Payer rule", data: "Claim data", denial: "Denial" };

export default function ClaimDrawer({ id, onClose, onChange }: { id: number; onClose: () => void; onChange: () => void }) {
  const [c, setC] = useState<ClaimDetail | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api<ClaimDetail>(`/api/claims/${id}`).then(setC).catch((e) => setErr(e.message)); }, [id]);
  async function setStatus(status: string) {
    await api(`/api/claims/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) });
    setC((x) => (x ? { ...x, status } : x));
    onChange();
  }
  const post = c?.kind === "post";
  return (
    <>
      <div className="drawer-bg" onClick={onClose} />
      <aside className="drawer">
        <div className="row"><span className="spacer" /><button className="btn ghost sm" onClick={onClose}>Close</button></div>
        {err && <div className="err">{err}</div>}
        {!c && !err && <span className="spin" />}
        {c && (
          <>
            <div className="row" style={{ marginTop: 6 }}>
              <h2 style={{ margin: 0 }}>Claim {c.claim_id}</h2>
              <span className={`pill ${c.risk_level}`}>{c.risk_level === "clean" ? "clean" : `${c.risk_level} risk`}</span>
              <span className="pill low">{c.form}</span>
            </div>
            <p className="muted small">{c.patient_name || "Patient"} · {c.payer_name} ({c.payer_type}) · {c.service_date || "no date"}{post && c.detail.status_label ? ` · ${c.detail.status_label}` : ""}{post && c.detail.payer_icn ? ` · ICN ${c.detail.payer_icn}` : ""}</p>
            <div className="grid g3" style={{ margin: "14px 0 20px" }}>
              <div className="panel kpi"><div className="label">{post ? "Billed" : "Charges"}</div><div className="value">{usd2(c.total_charge)}</div>{post && <div className="sub">Paid {usd2(c.paid)}</div>}</div>
              <div className="panel kpi"><div className="label">{post ? "Denied" : "Denial risk"}</div><div className="value">{post ? usd2(c.denied) : pct(c.denial_risk)}</div></div>
              <div className="panel kpi glow"><div className="label">Est. recovery</div><div className="value metal">{usd2(c.estimated_recovery)}</div>{post && c.deadline && <div className="sub">Act by {c.deadline}</div>}</div>
            </div>
            <div className="row" style={{ marginBottom: 18 }}>
              <span className="muted small">Status:</span>
              {["open", "fixed", "submitted"].map((s) => (
                <button key={s} className={`btn sm ${c.status === s ? "" : "ghost"}`} onClick={() => setStatus(s)}>{s === "fixed" && post ? "worked" : s}</button>
              ))}
            </div>
            <h3>{c.findings.length ? `${c.findings.length} finding${c.findings.length > 1 ? "s" : ""}` : "No findings: this claim looks clean."}</h3>
            {c.findings.map((f, i) => (
              <div key={i} className="finding">
                <div className="row" style={{ marginBottom: 6 }}>
                  <span className={`pill ${f.severity}`}>{f.severity}</span>
                  <span className="pill low">{f.path_label || CAT[f.category] || f.category}</span>
                  {f.carc && <span className="muted small mono">CARC {f.carc}</span>}
                  <span className="spacer" />
                  <span className="small"><span className="muted">at risk</span> {usd2(f.charge_at_risk)} · <span className="muted">recover</span> <b>{usd2(f.expected_loss)}</b></span>
                </div>
                <h4>{f.title}</h4>
                <div className="small">{f.message}</div>
                <div className="muted small mono" style={{ marginTop: 4 }}>{f.field}{f.lines?.length ? ` · line ${f.lines.join(", ")}` : ""}{f.days_left !== undefined ? ` · ${f.days_left} days left` : ""}</div>
                <div className="fix"><b>Fix:</b> {f.remediation}</div>
              </div>
            ))}
            <h3 style={{ marginTop: 22 }}>Service lines</h3>
            <table>
              <thead><tr><th>#</th><th>Code</th><th>Mods</th>{c.form === "837I" && <th>Rev</th>}<th>Date</th><th className="num">Units</th><th className="num">{post ? "Billed" : "Charge"}</th>{post && <th className="num">Paid</th>}</tr></thead>
              <tbody>
                {c.detail.lines.map((l) => (
                  <tr key={l.number}>
                    <td>{l.number}</td><td className="mono">{l.code || "—"}</td><td className="mono">{l.modifiers.join(" ")}</td>
                    {c.form === "837I" && <td className="mono">{l.revenue_code}</td>}
                    <td>{l.dos}</td><td className="num">{l.units}</td><td className="num">{usd2((l.charge ?? l.billed) || 0)}</td>{post && <td className="num">{usd2(l.paid || 0)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {!post && c.detail.diagnoses && <p className="muted small" style={{ marginTop: 12 }}>Diagnoses: <span className="mono">{c.detail.diagnoses.join(", ") || "none"}</span></p>}
            <p className="muted small" style={{ marginTop: 18 }}>Suggestions only. A certified coder or the treating clinician confirms each change against the record.</p>
          </>
        )}
      </aside>
    </>
  );
}
