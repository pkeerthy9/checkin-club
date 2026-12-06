CREATE TABLE IF NOT EXISTS registrations (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  team TEXT NOT NULL DEFAULT '',
  registered_at TEXT NOT NULL,
  checked_in_at TEXT
) STRICT;
