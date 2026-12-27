CREATE TABLE IF NOT EXISTS replay_choices (
  user_id TEXT NOT NULL REFERENCES members(user_id) ON DELETE CASCADE,
  game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  played_on TEXT NOT NULL REFERENCES meetings(id),
  rating TEXT NOT NULL CHECK (rating IN ('want','will')),
  status TEXT NOT NULL CHECK (status IN ('pending','off','paused')),
  months INTEGER,
  resume_month TEXT,
  PRIMARY KEY (user_id, game_id),
  CHECK ((status='paused' AND months IS NOT NULL AND months BETWEEN 1 AND 12 AND resume_month IS NOT NULL)
      OR (status!='paused' AND months IS NULL AND resume_month IS NULL))
);
