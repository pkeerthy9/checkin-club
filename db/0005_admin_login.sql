CREATE TABLE admin_login_attempts (
  client TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE INDEX admin_login_attempts_expiry ON admin_login_attempts (expires_at);
