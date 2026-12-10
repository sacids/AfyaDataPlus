// migrations/002_sync_and_perf_indexes.js
export default {
  id: "004_sync_and_perf_indexes",
  description: "Add sync-state table and performance indexes for form_data / form_defn / workflow",

  up: [
    // ---------- project sync state (replaces the AsyncStorage approach) ----------
    `CREATE TABLE IF NOT EXISTS project_sync_state (
      project TEXT PRIMARY KEY NOT NULL,
      scope TEXT NOT NULL DEFAULT 'full',        -- 'full' | 'forms' | 'data' | 'files'
      last_synced_at TEXT NOT NULL,              -- ISO8601 timestamp
      last_sync_version TEXT,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );`,

    // ---------- perf indexes on form_data ----------
    // Used by getProjectStats (project = ? AND parent_uuid IS NULL) and by the list screen
    `CREATE INDEX IF NOT EXISTS idx_form_data_project_parent
     ON form_data(project, parent_uuid);`,

    // Used by status filters / counts inside a project
    `CREATE INDEX IF NOT EXISTS idx_form_data_project_status
     ON form_data(project, status);`,

    // Used by "new/unseen" filters + getProjectStats seen_by INSTR scan.
    // Composite so it can serve the project+seen_by combo in one seek.
    `CREATE INDEX IF NOT EXISTS idx_form_data_project_seen
     ON form_data(project, seen_by);`,

    // Used by FormDataList sorting/listing by project and archive flag
    `CREATE INDEX IF NOT EXISTS idx_form_data_project_archived
     ON form_data(project, archived);`,

    // Used by sync (only unsynced rows are interesting)
    `CREATE INDEX IF NOT EXISTS idx_form_data_project_synced
     ON form_data(project, synced) WHERE synced = 0;`,

    // ---------- perf indexes on form_defn ----------
    // getProjectFormDefinitions: WHERE project = ? ORDER BY is_root DESC
    `CREATE INDEX IF NOT EXISTS idx_form_defn_project_is_root
     ON form_defn(project, is_root DESC);`,

    // ---------- perf indexes on workflow ----------
    `CREATE INDEX IF NOT EXISTS idx_workflow_project_state
     ON tb_form_data_workflow(project_id, workflow_state);`,

    `CREATE INDEX IF NOT EXISTS idx_workflow_form_data_uuid
     ON tb_form_data_workflow(form_data_uuid);`,

    `CREATE INDEX IF NOT EXISTS idx_workflow_sync_pending
     ON tb_form_data_workflow(project_id) WHERE sync_status = 0;`,

    `CREATE INDEX IF NOT EXISTS idx_workflow_logs_project_created
     ON tb_workflow_action_logs(project_id, created_at DESC);`,

    // ---------- perf indexes on messages ----------
    `CREATE INDEX IF NOT EXISTS idx_messages_form_data
     ON messages(formDataUUID, created_at DESC);`,

    `CREATE INDEX IF NOT EXISTS idx_messages_sync_pending
     ON messages(sync_status) WHERE sync_status = 'pending';`
  ],

  down: [
    `DROP INDEX IF EXISTS idx_messages_sync_pending;`,
    `DROP INDEX IF EXISTS idx_messages_form_data;`,
    `DROP INDEX IF EXISTS idx_workflow_logs_project_created;`,
    `DROP INDEX IF EXISTS idx_workflow_sync_pending;`,
    `DROP INDEX IF EXISTS idx_workflow_form_data_uuid;`,
    `DROP INDEX IF EXISTS idx_workflow_project_state;`,
    `DROP INDEX IF EXISTS idx_form_defn_project_is_root;`,
    `DROP INDEX IF EXISTS idx_form_data_project_synced;`,
    `DROP INDEX IF EXISTS idx_form_data_project_archived;`,
    `DROP INDEX IF EXISTS idx_form_data_project_seen;`,
    `DROP INDEX IF EXISTS idx_form_data_project_status;`,
    `DROP INDEX IF EXISTS idx_form_data_project_parent;`,
    `DROP TABLE IF EXISTS project_sync_state;`
  ]
};