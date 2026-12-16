ALTER TABLE events ADD COLUMN organizer_plan TEXT NOT NULL DEFAULT 'free'
  CHECK (organizer_plan IN ('free', 'managed', 'live'));
