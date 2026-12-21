# Real-format claims from public CMS data (2026-12-20)

`data/cms-realformat-2026-12-20.json`: 180 CMS-1500 claims (132 clean, 48 with one published error) for urgent care and pediatrics.

**Real:** the CPT/HCPCS codes, their 2024 national average submitted charges (Medicare Part B, office setting) from CMS's
*Medicare Physician & Other Practitioners - by Geography and Service* (data.cms.gov dataset `6fea9d79-0129-4e4c-b1b8-23cd86a4f435`,
release 2024-12-01), and the ICD-10-CM codes for each visit type. Pediatric preventive visits and child vaccines have no Medicare row,
so those lines carry test charges (`real_sources.charges` on each claim says which).
**Fake:** people, member IDs (start with TEST), NPIs (start with 9), payers (end in "(TEST)"). No patient data of any kind.

Each seeded error comes from a published rule; its expected flag is set from that rule, not from the checker. Sources per rule are in
the file's `sources` block: NCCI policy manual (93000/93010, 81002/81003), CMS MLN (99211 with 96372), CMS CLIA-waived list (QW),
CPT (modifier 25, preventive age bands, 90460/90461 through age 18, preventive + problem visit), Medicare NCD/LCD medical necessity,
ICD-10-CM guidelines (7th character), Medicare Benefit Policy Manual ch. 16 (routine physicals), 42 CFR 424.44 (timely filing).

Not used (on purpose): CMS DE-SynPUF and the NCCI/MUE quarterly files. The NCCI/MUE files are served only after accepting the
AMA/ADA/AHA license, DE-SynPUF (2008-2010) predates ICD-10, and neither download host (downloads.cms.gov, www.cms.gov) was reachable from the build environment.
