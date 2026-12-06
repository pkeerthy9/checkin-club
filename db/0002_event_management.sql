ALTER TABLE events ADD COLUMN event_time TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN time_zone TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN venue TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN contact TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN status TEXT NOT NULL DEFAULT 'published'
  CHECK (status IN ('pending', 'published', 'hidden'));
ALTER TABLE events ADD COLUMN registration_open INTEGER NOT NULL DEFAULT 1
  CHECK (registration_open IN (0, 1));
