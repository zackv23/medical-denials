CREATE TABLE payer_policies (
  id TEXT PRIMARY KEY,
  payer_name TEXT NOT NULL,
  payer_id TEXT,
  policy_type TEXT NOT NULL DEFAULT 'NCD',
  policy_number TEXT NOT NULL,
  title TEXT NOT NULL,
  effective_date TEXT,
  source_url TEXT,
  cpt_codes TEXT NOT NULL DEFAULT '[]',
  icd10_codes TEXT NOT NULL DEFAULT '[]',
  criteria_json TEXT NOT NULL DEFAULT '[]',
  full_text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (payer_name, policy_number)
);
CREATE INDEX policies_payer_type ON payer_policies(payer_name, policy_type);
CREATE INDEX policies_number ON payer_policies(policy_number);

CREATE TABLE policy_chunks (
  id TEXT PRIMARY KEY,
  policy_id TEXT NOT NULL REFERENCES payer_policies(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  section TEXT NOT NULL DEFAULT 'general',
  content TEXT NOT NULL,
  payer_name TEXT NOT NULL,
  cpt_codes TEXT NOT NULL DEFAULT '[]',
  effective_date TEXT,
  embedding_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX policy_chunks_policy ON policy_chunks(policy_id, chunk_index);
CREATE INDEX policy_chunks_payer ON policy_chunks(payer_name);
