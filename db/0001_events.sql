CREATE TABLE events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  event_date TEXT,
  organizer_key_hash TEXT UNIQUE
) STRICT;

INSERT INTO events (id, name) VALUES ('campus-hackathon', 'Campus Hackathon');

CREATE TABLE event_registrations (
  code TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  team TEXT NOT NULL DEFAULT '',
  registered_at TEXT NOT NULL,
  checked_in_at TEXT,
  UNIQUE (event_id, email)
) STRICT;

INSERT INTO event_registrations (code, event_id, name, email, team, registered_at, checked_in_at)
SELECT code, 'campus-hackathon', name, email, team, registered_at, checked_in_at FROM registrations;

DROP TABLE registrations;
ALTER TABLE event_registrations RENAME TO registrations;
