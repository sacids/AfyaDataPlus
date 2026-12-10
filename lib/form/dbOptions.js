// lib/form/dbOptions.js
import { useFormStore } from '../../store/useFormStore';
import { db } from '../../utils/database';
import { parseDbParameters } from './dbFieldParams';
import { expandMetaTokens } from './metaResolver';
// Fields that we always expose in addition to the value/label
const SAFE_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;



/**
 * Returns [{name, 'label::<lang>': ...}] in the same shape as normal choice lists.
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

    // 1. Resolve ${meta:...} and ${field} tokens inside filter/order
    const formData = useFormStore.getState().formData;
    let filter = cfg.filter ? expandMetaTokens(cfg.filter) : '';
    // Resolve ${field_name} against formData → literal
    filter = filter.replace(/\$\{(\w+)\}/g, (_, name) => {
        const v = formData[name];
        if (v === undefined || v === null) return 'NULL';
        if (typeof v === 'number') return String(v);
        const s = String(v).replace(/'/g, "''");   // SQL-escape
        return `'${s}'`;
    });

    const order = cfg.order && /^[A-Za-z_][\w ]*( (ASC|DESC))?(, ?[A-Za-z_][\w ]*( (ASC|DESC))?)*$/i.test(cfg.order)
        ? cfg.order
        : `${labelCol} ASC`;

    const limit = Number(cfg.limit) > 0 ? Math.min(Number(cfg.limit), 2000) : 500;

    const sql =
        `SELECT ${valueCol} AS name, ${labelCol} AS label_raw
     FROM ${table}
     ${filter ? `WHERE ${filter}` : ''}
     ORDER BY ${order}
     LIMIT ${limit};`;


    try {
        const rows = await db.getAllAsync(sql, []);
        return rows.map(r => ({
            name: r.name,
            'label::Default': r.label_raw,
            // Mirror label to every active language key so getLabel-style consumers work
            ...Object.fromEntries(
                (field?.languages || []).map(l => [`label::${l}`, r.label_raw])
            ),
        }));
    } catch (err) {
        console.error('[dbOptions] query failed', { sql, err });
        return [];
    }
}