-- Keep each authenticated member/client stream ordered across lost responses.
-- This ledger is not preference history and grants no allocation credit.
CREATE TABLE IF NOT EXISTS preference_writes (
  user_id TEXT NOT NULL REFERENCES members(user_id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK(sequence > 0),
  payload_json TEXT NOT NULL,
  claim_token TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(user_id,client_id)
);
