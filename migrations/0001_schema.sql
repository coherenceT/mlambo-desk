-- Mlambo Desk: client support schema (D1 / SQLite).
PRAGMA foreign_keys = ON;

CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  full_name     TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('Admin', 'Agent')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE clients (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL UNIQUE,
  contact_email TEXT NOT NULL,
  plan          TEXT NOT NULL CHECK (plan IN ('Free', 'Business', 'Enterprise')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per priority. The ticket row copies its due dates at creation time,
-- so changing a policy never rewrites history.
CREATE TABLE sla_policies (
  priority              TEXT PRIMARY KEY CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  first_response_minutes INTEGER NOT NULL,
  resolution_minutes     INTEGER NOT NULL
);

CREATE TABLE tickets (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  reference          TEXT NOT NULL UNIQUE,
  subject            TEXT NOT NULL,
  description        TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('new', 'open', 'pending', 'resolved', 'closed')),
  priority           TEXT NOT NULL CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  category           TEXT NOT NULL CHECK (category IN ('Bug', 'Question', 'Billing', 'Access', 'Other')),
  channel            TEXT NOT NULL CHECK (channel IN ('Portal', 'Email', 'Phone')),
  client_id          INTEGER REFERENCES clients(id),
  requester_name     TEXT NOT NULL,
  requester_email    TEXT NOT NULL,
  assignee_id        INTEGER REFERENCES users(id),
  first_response_at  TEXT,
  resolved_at        TEXT,
  closed_at          TEXT,
  due_first_response TEXT NOT NULL,
  due_resolution     TEXT NOT NULL,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id   INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_kind TEXT NOT NULL CHECK (author_kind IN ('customer', 'agent', 'system')),
  author_id   INTEGER REFERENCES users(id),
  author_name TEXT NOT NULL,
  body        TEXT NOT NULL,
  internal    INTEGER NOT NULL DEFAULT 0 CHECK (internal IN (0, 1)),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE kb_articles (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  slug       TEXT NOT NULL UNIQUE,
  title      TEXT NOT NULL,
  category   TEXT NOT NULL,
  summary    TEXT NOT NULL DEFAULT '',
  body       TEXT NOT NULL,
  published  INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0, 1)),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor      TEXT NOT NULL,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT,
  detail     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_tickets_status ON tickets(status);
CREATE INDEX idx_tickets_priority ON tickets(priority);
CREATE INDEX idx_tickets_assignee ON tickets(assignee_id);
CREATE INDEX idx_tickets_created ON tickets(created_at DESC);
CREATE INDEX idx_messages_ticket ON messages(ticket_id);
CREATE INDEX idx_events_created ON events(created_at DESC);
