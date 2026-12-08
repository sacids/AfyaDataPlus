export default {
  id: "003_create_project_csv_files",
  description: "Create project_csv_files table and index",

  up: [
    `CREATE TABLE IF NOT EXISTS project_csv_files (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id    TEXT NOT NULL,
      name          TEXT NOT NULL,
      title         TEXT,
      version       TEXT,
      local_path    TEXT NOT NULL,
      content_hash  TEXT,
      downloaded_at TEXT,
      UNIQUE(project_id, name)
    );`,
    `CREATE INDEX IF NOT EXISTS idx_csv_project ON project_csv_files(project_id);`
  ],
  down: [
    `DROP INDEX IF EXISTS idx_csv_project;`,
    `DROP TABLE IF EXISTS project_csv_files;`
  ]
};