-- Clerk sign-in: link local users to Clerk user ids. Clerk users have no local password
-- (password_hash/password_salt are stored as '' and can never match).
ALTER TABLE users ADD COLUMN clerk_user_id TEXT;
CREATE UNIQUE INDEX users_clerk_user_id ON users(clerk_user_id);

-- Stripe billing: one row per practice.
CREATE TABLE billing_accounts (
  practice_id TEXT PRIMARY KEY REFERENCES practices(id) ON DELETE CASCADE,
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT,
  status TEXT NOT NULL DEFAULT 'none',          -- none | active | trialing | past_due | canceled | ...
  current_period_end TEXT,
  bonus_credit_applied_cents INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Usage ledger reported to Stripe meters. claim_ref = "<claim_id>|<carc>", unique per practice.
CREATE TABLE usage_ledger (
  id TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL REFERENCES practices(id) ON DELETE CASCADE,
  claim_ref TEXT NOT NULL,
  meter TEXT NOT NULL,
  denied_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  reported_at TEXT,
  UNIQUE (practice_id, claim_ref)
);
CREATE INDEX usage_ledger_unreported ON usage_ledger(practice_id, reported_at);

-- Webhook idempotency.
CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);
