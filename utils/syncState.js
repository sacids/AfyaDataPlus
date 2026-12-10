// utils/syncState.js
import { db } from './database';

/**
 * Per-scope freshness TTLs (ms). Override by passing `maxAgeMs` explicitly.
 *   - full:   the whole ProjectDetailView mount pipeline
 *   - forms:  form definitions + reactions
 *   - data:   form_data + workflow + disease knowledge
 *   - files:  binary / file metadata pulls
 *   - submit: outbound submission freshness (kept short)
 */
const TTL = {
  full:   5 * 60 * 1000,
  forms:  15 * 60 * 1000,
  data:   5 * 60 * 1000,
  files:  30 * 60 * 1000,
  submit: 2 * 60 * 1000,
};

/**
 * Ensure the sync-state table exists.
 * Normally created by migration `002_sync_and_perf_indexes`, but we
 * defensively create it here so the helper works on installs that
 * haven't run the migration yet (e.g. during development hot-reload).
 */
let _tableEnsured = false;
async function ensureTable() {
  if (_tableEnsured) return;
  try {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS project_sync_state (
        project TEXT PRIMARY KEY NOT NULL,
        scope TEXT NOT NULL DEFAULT 'full',
        last_synced_at TEXT NOT NULL,
        last_sync_version TEXT,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
    `);
    _tableEnsured = true;
  } catch (err) {
    console.warn('syncState.ensureTable failed:', err?.message);
  }
}

/**
 * Returns true if `project` + `scope` was synced within `maxAgeMs`.
 *
 * @param {string} project   Project UUID (currentProject.project)
 * @param {string} [scope]   'full' | 'forms' | 'data' | 'files' | 'submit'
 * @param {number} [maxAgeMs] Override TTL; defaults to TTL[scope] ?? TTL.full
 * @returns {Promise<boolean>}
 */
export async function isRecentlySynced(project, scope = 'full', maxAgeMs = TTL[scope] ?? TTL.full) {
  if (!project) return false;
  await ensureTable();
  try {
    const row = await db.getFirstAsync(
      `SELECT last_synced_at, scope
       FROM project_sync_state
       WHERE project = ? AND scope = ?
       LIMIT 1`,
      [project, scope]
    );
    if (!row?.last_synced_at) return false;

    const last = Date.parse(row.last_synced_at);
    if (!Number.isFinite(last)) return false;

    return Date.now() - last < maxAgeMs;
  } catch (err) {
    console.warn('isRecentlySynced failed:', err?.message);
    return false;
  }
}

/**
 * Upsert the sync timestamp for project + scope.
 *
 * @param {string} project
 * @param {string} [scope]
 * @param {string|null} [version] Optional version marker (e.g. server etag)
 * @returns {Promise<boolean>} true on success
 */
export async function markSynced(project, scope = 'full', version = null) {
  if (!project) return false;
  await ensureTable();
  const now = new Date().toISOString();
  try {
    await db.runAsync(
      `INSERT INTO project_sync_state
         (project, scope, last_synced_at, last_sync_version, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(project) DO UPDATE SET
         scope             = excluded.scope,
         last_synced_at    = excluded.last_synced_at,
         last_sync_version = excluded.last_sync_version,
         updated_at        = excluded.updated_at;`,
      [project, scope, now, version, now]
    );
    return true;
  } catch (err) {
    console.warn('markSynced failed:', err?.message);
    return false;
  }
}

/**
 * Clear cache for a project. If `scope` is omitted, clears all scopes.
 *
 * Use this before a "Force full sync" so the next mount re-syncs even
 * if the previous run crashed midway.
 *
 * @param {string} project
 * @param {string|null} [scope]
 * @returns {Promise<boolean>}
 */
export async function clearSyncCache(project, scope = null) {
  if (!project) return false;
  await ensureTable();
  try {
    if (scope) {
      await db.runAsync(
        'DELETE FROM project_sync_state WHERE project = ? AND scope = ?',
        [project, scope]
      );
    } else {
      await db.runAsync(
        'DELETE FROM project_sync_state WHERE project = ?',
        [project]
      );
    }
    return true;
  } catch (err) {
    console.warn('clearSyncCache failed:', err?.message);
    return false;
  }
}

/**
 * Read the raw sync record (for debugging / showing "last synced" in UI).
 * @returns {Promise<{scope:string,last_synced_at:string,last_sync_version:string|null}|null>}
 */
export async function getSyncState(project, scope = 'full') {
  if (!project) return null;
  await ensureTable();
  try {
    return await db.getFirstAsync(
      `SELECT scope, last_synced_at, last_sync_version
       FROM project_sync_state
       WHERE project = ? AND scope = ?
       LIMIT 1`,
      [project, scope]
    );
  } catch (err) {
    console.warn('getSyncState failed:', err?.message);
    return null;
  }
}

/**
 * Return all sync records for a project (one per scope).
 * Useful for a debug / settings screen.
 */
export async function getAllSyncStates(project) {
  if (!project) return [];
  await ensureTable();
  try {
    return await db.getAllAsync(
      `SELECT scope, last_synced_at, last_sync_version, updated_at
       FROM project_sync_state
       WHERE project = ?
       ORDER BY scope`,
      [project]
    );
  } catch (err) {
    console.warn('getAllSyncStates failed:', err?.message);
    return [];
  }
}

/**
 * Convenience: human-readable freshness, e.g. "synced 3 min ago".
 * Uses i18n elsewhere if you want to localize; this just returns a raw
 * millisecond age + boolean in case the caller wants to format it.
 */
export async function getSyncAge(project, scope = 'full') {
  const row = await getSyncState(project, scope);
  if (!row?.last_synced_at) return { ageMs: null, lastSyncedAt: null, fresh: false };
  const last = Date.parse(row.last_synced_at);
  if (!Number.isFinite(last)) return { ageMs: null, lastSyncedAt: null, fresh: false };
  const ageMs = Date.now() - last;
  const ttl = TTL[scope] ?? TTL.full;
  return { ageMs, lastSyncedAt: row.last_synced_at, fresh: ageMs < ttl };
}

export { TTL };