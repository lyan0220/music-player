CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  storage_backend TEXT NOT NULL CHECK (storage_backend IN ('r2', 'webdav'))
);
