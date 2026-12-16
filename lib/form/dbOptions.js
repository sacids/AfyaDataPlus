// lib/form/dbOptions.js
import { useFormStore } from '../../store/useFormStore';
import { db } from '../../utils/database';
import { parseDbParameters } from './dbFieldParams';
import { expandMetaTokens } from './metaResolver';

const SAFE_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** SQL-escape a scalar for inline use inside single quotes. */
function escapeSql(v) {
    return String(v).replace(/'/g, "''");
}

/**
 * Resolves ${meta:ancestor:N} tokens to a correlated SQL subquery that walks
 * the form_data.parent_id -> form_data.original_uuid chain N hops up from
 * the current record's direct parent (parentUUID).
 *
 *   N = 1 -> direct parent's original_uuid  (i.e. parentUUID)
 *   N = 2 -> grandfather's original_uuid
 *   N = 3 -> great-grandfather, etc.
 *
 * Returns a SQL snippet safe to embed unquoted in a WHERE clause.
 *
 * NOTE: This must run BEFORE the generic ${field} -> quoted-literal
 * substitution, otherwise the ancestor subquery would be wrapped in quotes.
 */
function resolveAncestorTokens(expr, formData) {
    if (!expr) return expr;

    return expr.replace(/\$\{meta:ancestor:(\d+)\}/g, (_, nStr) => {
        const hops = Math.max(0, parseInt(nStr, 10) || 0);

        // Starting point: the current record's direct parent UUID.
        // matches what metaResolver's readMeta('parentUUID') returns.
        const parentUUID = formData?.parentUUID ?? null;

        if (hops < 1) return 'NULL';

        if (hops === 1) {
            return parentUUID == null ? 'NULL' : `'${escapeSql(parentUUID)}'`;
        }

        // For hops >= 2, walk (hops - 1) levels above the direct parent.
        let sql = parentUUID == null
            ? 'NULL'
            : `'${escapeSql(parentUUID)}'`;

        for (let depth = 0; depth < hops - 1; depth++) {
            sql = `(SELECT parent_id FROM form_data WHERE original_uuid = ${sql})`;
        }

        // Guard against missing links so the WHERE never accidentally matches NULLs.
        console.log('[ancestor] hops=', hops, 'parentUUID=', parentUUID, '-> sql=', sql);
        return `COALESCE(${sql}, '__ancestor_not_found__')`;
    });
}

/**
 * Returns [{name, 'label::<lang>': ...}] in the same shape as normal choice lists.
 * Guarantees option `name` values are unique (dedup by value; first row wins).
 */
export async function loadDbOptions(field) {
    const cfg = parseDbParameters(field?.parameters || '');
    const table = cfg.table;

    if (!table || !SAFE_IDENT.test(table)) {
        console.warn('[dbOptions] invalid table', field, table);
        return [];
    }

    const valueCol = cfg.value || 'name';
    const labelCol = cfg.label || 'label';
    if (!SAFE_IDENT.test(valueCol) || !SAFE_IDENT.test(labelCol)) {
        console.warn('[dbOptions] invalid value/label column', valueCol, labelCol);
        return [];
    }

    // 1. Resolve ${meta:...} tokens inside filter (parentUUID, formUUID, etc.)
    //    via the existing metaResolver.
    const formData = useFormStore.getState().formData;
    let filter = cfg.filter ? expandMetaTokens(cfg.filter) : '';

    // 2. Resolve ${meta:ancestor:N} tokens -> raw SQL subqueries.
    //    MUST run before step 3, otherwise these tokens would already have
    //    been treated as ${field} references (they contain "meta" which
    //    doesn't match \w+ anyway, but order still matters for clarity).
    filter = resolveAncestorTokens(filter, { parentUUID: useFormStore.getState().parentUUID });

    console.log('[ancestor] filter after ancestor pass:', filter);
    // 3. Resolve ${field_name} against formData -> SQL literal.
    filter = filter.replace(/\$\{(\w+)\}/g, (_, name) => {
        const v = formData[name];
        if (v === undefined || v === null) return 'NULL';
        if (typeof v === 'number') return String(v);
        return `'${escapeSql(v)}'`;
    });

    const order = cfg.order && /^[A-Za-z_][\w ]*( (ASC|DESC))?(, ?[A-Za-z_][\w ]*( (ASC|DESC))?)*$/i.test(cfg.order)
        ? cfg.order
        : `${labelCol} ASC`;

    const limit = Number(cfg.limit) > 0 ? Math.min(Number(cfg.limit), 2000) : 500;

    // Push dedup into SQL so we don't fetch duplicates we'd throw away anyway.
    // GROUP BY the value column ensures one row per name; MIN() picks a deterministic label.
    const sql =
        `SELECT ${valueCol} AS name,
                MIN(${labelCol}) AS label_raw
         FROM ${table}
         ${filter ? `WHERE ${filter}` : ''}
         GROUP BY ${valueCol}
         ORDER BY ${order}
         LIMIT ${limit};`;
    console.log('sql', sql);
    try {
        const rows = await db.getAllAsync(sql, []);

        // Belt-and-suspenders: dedup in JS too (in case DB collation differs,
        // or the table has rows that GROUP BY didn't fully collapse).
        const seen = new Set();
        const unique = [];
        for (const r of rows) {
            const key = r.name == null ? '' : String(r.name);
            if (seen.has(key)) continue;
            seen.add(key);
            unique.push(r);
        }

        const languages = field?.languages || [];
        return unique.map(r => ({
            name: r.name,
            'label::Default': r.label_raw,
            ...Object.fromEntries(
                languages.map(l => [`label::${l}`, r.label_raw])
            ),
        }));
    } catch (err) {
        console.error('[dbOptions] query failed', { sql, err });
        return [];
    }
}