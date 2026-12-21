// Payer medical policy store & hybrid RAG retrieval (D1 + optional Cloudflare Vectorize/Workers AI).
// Supports CMS NCD/LCD, commercial CPBs (UHC, Aetna, Cigna, BCBS), and practice shadow rules.
import { type Env, uid } from "./lib";

export interface PolicyInput {
  payer_name: string;
  payer_id?: string;
  policy_type?: "NCD" | "LCD" | "CPB" | "COMMERCIAL" | "SHADOW";
  policy_number: string;
  title: string;
  effective_date?: string;
  source_url?: string;
  cpt_codes?: string[];
  icd10_codes?: string[];
  criteria?: string[];
  full_text: string;
}

export interface PolicyChunkHit {
  chunk_id: string;
  policy_id: string;
  payer_name: string;
  policy_type: string;
  policy_number: string;
  title: string;
  effective_date: string | null;
  source_url: string | null;
  section: string;
  content: string;
  cpt_codes: string[];
  criteria: string[];
  score: number;
}

export interface PolicySearchQuery {
  payer?: string;
  cpt?: string;
  carc?: string;
  query?: string;
  limit?: number;
}

const STOP = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "not", "but", "have", "has", "had", "will", "can", "may", "must", "shall",
  "all", "any", "per", "code", "codes", "claim", "claims", "policy",
]);

function tokenize(s: string): string[] {
  return (s.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []).filter((t) => !STOP.has(t));
}

// Split a policy document into ~800-char chunks preserving markdown/section headers.
export function chunkPolicyText(text: string, maxChars = 800): { section: string; content: string }[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const chunks: { section: string; content: string }[] = [];
  let section = "overview";
  let buf = "";

  const flush = () => {
    const trimmed = buf.trim();
    if (trimmed) chunks.push({ section, content: trimmed });
    buf = "";
  };

  for (const line of lines) {
    const heading = line.match(/^#{1,4}\s+(.+)$/) ?? line.match(/^([A-Z][A-Z0-9 /\-]{3,50}):\s*$/);
    if (heading) {
      flush();
      section = heading[1].trim().toLowerCase().slice(0, 60);
      continue;
    }
    if (buf.length + line.length + 1 > maxChars && buf.trim()) {
      flush();
    }
    buf += (buf ? "\n" : "") + line;
  }
  flush();
  return chunks.length ? chunks : [{ section: "overview", content: text.trim().slice(0, maxChars) }];
}

export async function upsertPolicy(env: Env, input: PolicyInput) {
  const payerName = input.payer_name.trim();
  const policyNumber = input.policy_number.trim();
  const policyType = input.policy_type ?? "NCD";
  const cptCodes = [...new Set((input.cpt_codes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const icd10Codes = [...new Set((input.icd10_codes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const criteria = (input.criteria ?? []).map((c) => c.trim()).filter(Boolean);

  const existing = await env.DB.prepare(
    "SELECT id FROM payer_policies WHERE payer_name=? AND policy_number=?"
  ).bind(payerName, policyNumber).first<{ id: string }>();

  const policyId = existing?.id ?? uid();
  const cptJson = JSON.stringify(cptCodes);
  const icdJson = JSON.stringify(icd10Codes);
  const criteriaJson = JSON.stringify(criteria);

  if (existing) {
    await env.DB.prepare(
      `UPDATE payer_policies
       SET payer_id=?, policy_type=?, title=?, effective_date=?, source_url=?,
           cpt_codes=?, icd10_codes=?, criteria_json=?, full_text=?, updated_at=datetime('now')
       WHERE id=?`
    ).bind(
      input.payer_id ?? null, policyType, input.title.trim(), input.effective_date ?? null,
      input.source_url ?? null, cptJson, icdJson, criteriaJson, input.full_text.trim(), policyId
    ).run();
    await env.DB.prepare("DELETE FROM policy_chunks WHERE policy_id=?").bind(policyId).run();
  } else {
    await env.DB.prepare(
      `INSERT INTO payer_policies
       (id, payer_name, payer_id, policy_type, policy_number, title, effective_date, source_url, cpt_codes, icd10_codes, criteria_json, full_text)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(
      policyId, payerName, input.payer_id ?? null, policyType, policyNumber, input.title.trim(),
      input.effective_date ?? null, input.source_url ?? null, cptJson, icdJson, criteriaJson, input.full_text.trim()
    ).run();
  }

  const chunks = chunkPolicyText(input.full_text);
  const stmts = chunks.map((ch, idx) => {
    const chunkId = uid();
    return env.DB.prepare(
      `INSERT INTO policy_chunks (id, policy_id, chunk_index, section, content, payer_name, cpt_codes, effective_date)
       VALUES (?,?,?,?,?,?,?,?)`
    ).bind(chunkId, policyId, idx, ch.section, ch.content, payerName, cptJson, input.effective_date ?? null);
  });
  if (stmts.length) await env.DB.batch(stmts);

  return { policy_id: policyId, chunks: chunks.length, updated: !!existing };
}

export async function searchPolicies(env: Env, q: PolicySearchQuery): Promise<PolicyChunkHit[]> {
  const limit = Math.min(Math.max(Number(q.limit) || 5, 1), 25);
  const payer = q.payer?.trim() ?? "";
  const cpt = q.cpt?.trim().toUpperCase() ?? "";
  const queryText = [q.query ?? "", q.carc ? `CARC ${q.carc}` : "", cpt].filter(Boolean).join(" ").trim();
  const queryTokens = tokenize(queryText);

  const where: string[] = [];
  const binds: unknown[] = [];
  if (payer) {
    where.push("LOWER(c.payer_name) LIKE ?");
    binds.push(`%${payer.toLowerCase()}%`);
  }
  if (cpt) {
    where.push("c.cpt_codes LIKE ?");
    binds.push(`%"${cpt}"%`);
  }

  const sql = `
    SELECT c.id chunk_id, c.policy_id, c.section, c.content, c.cpt_codes, c.effective_date,
           p.payer_name, p.policy_type, p.policy_number, p.title, p.source_url, p.criteria_json
    FROM policy_chunks c
    JOIN payer_policies p ON p.id = c.policy_id
    ${where.length ? "WHERE " + where.join(" AND ") : ""}
    LIMIT 200
  `;
  const rows = (await env.DB.prepare(sql).bind(...binds).all<any>()).results ?? [];

  const scored: PolicyChunkHit[] = rows.map((r) => {
    const cpts: string[] = JSON.parse(r.cpt_codes || "[]");
    const criteria: string[] = JSON.parse(r.criteria_json || "[]");
    let score = 0;
    if (payer && r.payer_name.toLowerCase().includes(payer.toLowerCase())) score += 4;
    if (cpt && cpts.includes(cpt)) score += 6;
    if (queryTokens.length) {
      const hay = `${r.title} ${r.section} ${r.content} ${criteria.join(" ")}`.toLowerCase();
      let hits = 0;
      for (const tok of queryTokens) {
        if (hay.includes(tok)) hits++;
      }
      score += (hits / queryTokens.length) * 10;
    } else {
      score += 1;
    }
    return {
      chunk_id: r.chunk_id,
      policy_id: r.policy_id,
      payer_name: r.payer_name,
      policy_type: r.policy_type,
      policy_number: r.policy_number,
      title: r.title,
      effective_date: r.effective_date ?? null,
      source_url: r.source_url ?? null,
      section: r.section,
      content: r.content,
      cpt_codes: cpts,
      criteria,
      score: Math.round(score * 100) / 100,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}
