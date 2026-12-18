// 002_add_instance_logs.js
export default {
  id: "002_add_instance_logs",
  description: "Add local mirror of InstanceLog for offline activity history",

  up: [
    // ---------- core table ----------
    `CREATE TABLE IF NOT EXISTS tb_instance_logs (
      id TEXT PRIMARY KEY NOT NULL,
      record_uuid TEXT NOT NULL,
      instance_uuid TEXT,
      project_id TEXT,
      actor TEXT,
      actor_name TEXT,
      action_type TEXT NOT NULL,
      action_code TEXT NOT NULL,
      action_label TEXT,
      description TEXT,
      payload TEXT,
      legacy_workflow_log_id TEXT,
      created_at TEXT NOT NULL,
      sync_status INTEGER DEFAULT 1
    );`,

    // ---------- indexes ----------
    // History panel for a single record (by lineage root).
    `CREATE INDEX IF NOT EXISTS idx_instance_logs_record
     ON tb_instance_logs(record_uuid, created_at DESC);`,

    // Project-scoped incremental sync cursor.
    `CREATE INDEX IF NOT EXISTS idx_instance_logs_project
     ON tb_instance_logs(project_id, created_at DESC);`,

    // Pinpoint a specific version of a record (before/after a change request).
    `CREATE INDEX IF NOT EXISTS idx_instance_logs_instance
     ON tb_instance_logs(instance_uuid, created_at DESC);`,

    // Filter the feed by action type (e.g., "show only workflow events").
    `CREATE INDEX IF NOT EXISTS idx_instance_logs_type
     ON tb_instance_logs(action_type, created_at DESC);`,

    // Global "latest activity" ordering across a project.
    `CREATE INDEX IF NOT EXISTS idx_instance_logs_created
     ON tb_instance_logs(created_at DESC);`,
  ],

  // Reverse order matters for DROP dependencies.
  down: [
    `DROP INDEX IF EXISTS idx_instance_logs_created;`,
    `DROP INDEX IF EXISTS idx_instance_logs_type;`,
    `DROP INDEX IF EXISTS idx_instance_logs_instance;`,
    `DROP INDEX IF EXISTS idx_instance_logs_project;`,
    `DROP INDEX IF EXISTS idx_instance_logs_record;`,
    `DROP TABLE IF EXISTS tb_instance_logs;`,
  ],
};