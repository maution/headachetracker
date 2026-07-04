CREATE TABLE episodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,            -- 'YYYY-MM-DD' (fecha local del usuario)
  start_time TEXT,               -- 'HH:MM' o NULL
  end_time TEXT,                 -- 'HH:MM' o NULL si todavía duele
  intensity INTEGER NOT NULL CHECK (intensity BETWEEN 0 AND 10),
  symptoms TEXT NOT NULL DEFAULT '[]',  -- JSON array de strings
  triggers TEXT NOT NULL DEFAULT '[]',  -- JSON array de strings
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_episodes_date ON episodes(date);

CREATE TABLE doses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,            -- 'YYYY-MM-DD'
  time TEXT NOT NULL,            -- 'HH:MM'
  med TEXT NOT NULL CHECK (med IN ('migtan','flunarizina')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_doses_date ON doses(date);
