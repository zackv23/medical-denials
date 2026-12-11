// Prints the claim checker's flags for the claims in results/openemr-output-2026-12-11.json, as JSON.
import { readFileSync } from "node:fs";
import { checkClaim } from "../../src/claimcheck.ts";
const oe = JSON.parse(readFileSync(new URL("../results/openemr-output-2026-12-11.json", import.meta.url), "utf8"));
const { claims } = JSON.parse(readFileSync(new URL("../data/claims-2026-12-11.json", import.meta.url), "utf8"));
const { ptp, mue } = JSON.parse(readFileSync(new URL("../rules/ncci-mue-test-table-2026-12-11.json", import.meta.url), "utf8"));
const out = {};
for (const c of claims) if (c.claim_id in oe) out[c.claim_id] = checkClaim(c, { ptp, mue }).flags.map((f) => (f.type === "claim_error" ? `claim_error:${f.rule}` : `${f.type}:${f.code}`));
console.log(JSON.stringify(out));
