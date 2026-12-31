// Round-trip test for the 837 parser (src/x12_837.ts): parses the synthetic 837P/837I test files, runs the
// claim-check engine on the parsed claims and compares the claim errors with the answer key.
// Run: node --experimental-strip-types --no-warnings scripts/x12-837-test-2026-12-21.mjs
import { readFileSync } from "node:fs";
import { parse837, looksLike837 } from "../src/x12_837.ts";
import { checkRequest } from "../src/engine.ts";

const root = new URL("../synthetic/", import.meta.url);
const { claims: truth } = JSON.parse(readFileSync(new URL("data/claims-2026-12-11.json", root), "utf8"));
const { ptp, mue } = JSON.parse(readFileSync(new URL("rules/ncci-mue-test-table-2026-12-11.json", root), "utf8"));
// Seeded errors the 837 file itself cannot carry: the X12 HI segment never has the decimal point (so a "decimal in the
// code" error is gone once written), and for a self-insured patient the 837 has one name (the subscriber's), so a blank
// patient first name in the answer key is not in the file.
const lostInX12 = (t, flag) =>
  (flag === "claim_error:icd10_format" && t.claim_info.diagnoses.some((d) => d.includes(".")) && t.claim_info.diagnoses.every((d) => /^[A-Z][0-9][0-9A-Z]{1,5}$/.test(d.replace(".", "")))) ||
  (flag === "claim_error:missing_demographics" && t.subscriber.relationship === "self" && !t.patient.first && !!t.subscriber.first);
const byAcct = Object.fromEntries(truth.map((c) => [c.patient.account_number, c]));
let pass = 0, fail = 0;
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; console.log("FAIL " + name + (detail !== undefined ? "  -> " + JSON.stringify(detail).slice(0, 500) : "")); } };

for (const [file, kind] of [["837p-test-2026-12-11.txt", "837P"], ["837i-test-2026-12-11.txt", "837I"]]) {
  const raw = readFileSync(new URL(`data/x12/${file}`, root), "utf8");
  ok(`${file}: detected as 837`, looksLike837(raw));
  const p = parse837(raw);
  const want = truth.filter((c) => c.transaction === kind);
  ok(`${file}: transaction`, p.transaction === kind, p.transaction);
  ok(`${file}: test indicator`, p.test_file);
  ok(`${file}: claim count`, p.claims.length === want.length, [p.claims.length, want.length]);
  let fieldsOk = 0, exact = 0, n = 0;
  const mism = [];
  for (let s = 0; s < p.claims.length; s += 500) {
    const out = checkRequest({ claims: p.claims.slice(s, s + 500), options: { ncci_ptp: ptp, mue } });
    ok(`${file}: engine accepts parsed claims [${s}]`, out.ok, out.ok ? undefined : out.errors?.slice(0, 3));
    if (!out.ok) continue;
    out.result.results.forEach((res, i) => {
      const c = p.claims[s + i], t = byAcct[c.claim_id];
      if (!t) return;
      n++;
      const same = c.lines.length === t.lines.length && c.claim_info.total_charge === t.claim_info.total_charge &&
        c.lines.every((l, j) => l.cpt === t.lines[j].cpt && l.charge === t.lines[j].charge && l.units === t.lines[j].units && l.dos_from === t.lines[j].dos_from && l.modifiers.join() === t.lines[j].modifiers.join()) &&
        c.claim_info.diagnoses.join() === t.claim_info.diagnoses.map((d) => d.replace(".", "")).join();
      if (same) fieldsOk++;
      // Only claim-level errors: the 837 carries no visit note, so note-vs-code findings cannot run.
      // An 837 carries no visit note, so a missing -25 (missing_modifier in the note check) is caught by the claim-level mod25_missing edit.
      const wantE = new Set([...t.expected.flags.filter((f) => f.startsWith("claim_error:") && !lostInX12(t, f)),
        ...(t.expected.flags.some((f) => f.startsWith("missing_modifier:")) && !t.expected.flags.includes("claim_error:mod25_non_em") ? ["claim_error:mod25_missing"] : [])]);
      // The 2026-12-11 synthetic 837 files carry no CLIA numbers (REF*X4), so the clia_missing edit (added 2026-12-31) is set aside here.
      const gotE = new Set(res.findings.filter((f) => f.kind === "claim_error" && f.rule !== "clia_missing").map((f) => `claim_error:${f.rule}`));
      if (wantE.size === gotE.size && [...wantE].every((k) => gotE.has(k))) exact++;
      else if (mism.length < 5) mism.push({ id: t.claim_id, want: [...wantE], got: [...gotE] });
    });
  }
  ok(`${file}: every claim matched to the answer key`, n === want.length, [n, want.length]);
  ok(`${file}: lines, charges, codes, dates, diagnoses round-trip`, fieldsOk === n, [fieldsOk, n]);
  ok(`${file}: claim errors match the answer key exactly`, exact === n, { exact, n, examples: mism });
  console.log(`${file}: ${p.claims.length} claims, fields ${fieldsOk}/${n}, claim-error exact ${exact}/${n}`);
}

// Delimiters come from the ISA header: other separators and no line breaks still parse.
const one = readFileSync(new URL("data/x12/837p-test-2026-12-11.txt", root), "utf8").split("~\n").slice(0, 40).join("~");
const alt = one.replace(/\*/g, "|").replace(/:/g, ">").replace(/~/g, "\n") ;
ok("alternate delimiters", (() => { try { return parse837(alt.replace(/^(ISA.{101})>(.)/s, "$1>$2")).claims.length > 0; } catch (e) { return false; } })());
ok("rejects non-X12", (() => { try { parse837("hello"); return false; } catch { return true; } })());

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
