// lib/form/csvHelpers.js
import { File } from 'expo-file-system';
import Papa from 'papaparse';
import { select } from '../../utils/database';

// ---------------------------------------------------------------------------
// Module-level CSV cache — keyed by "<local_path>:<version>".
// ---------------------------------------------------------------------------
const csvCache = new Map();

export const loadCsvForProject = async (projectId, fileName) => {
    if (!projectId || !fileName) return null;

    const bare = fileName.replace(/\.csv$/i, '');

    let rows = await select(
        'project_csv_files',
        'project_id = ? AND name = ?',
        [projectId, bare],
    );
    // Fallback for the older convention where the row stores the ".csv" suffix.
    if (!rows.length && bare !== fileName) {
        rows = await select(
            'project_csv_files',
            'project_id = ? AND name = ?',
            [projectId, fileName],
        );
    }

    const meta = rows[0];
    if (!meta) return null;

    const cacheKey = `${meta.local_path}:${meta.version}`;
    if (csvCache.has(cacheKey)) return csvCache.get(cacheKey);

    const f = new File(meta.local_path);
    if (!f.exists) return null;

    const text = await f.text();
    const { data } = Papa.parse(text, { header: true, skipEmptyLines: true });

    for (const k of csvCache.keys()) {
        if (k.startsWith(`${meta.local_path}:`) && k !== cacheKey) csvCache.delete(k);
    }
    csvCache.set(cacheKey, data);
    return data;
};

export const evaluateChoiceFilter = (expr, formData, row) => {
    try {
        let js = expr.replace(/\$\{([^}]+)\}/g, (_, key) => {
            const v = formData[key];
            if (v === undefined || v === null || v === '') return '""';
            if (typeof v === 'number' || typeof v === 'boolean') return String(v);
            return JSON.stringify(String(v));
        });

        Object.keys(row)
            .sort((a, b) => b.length - a.length)
            .forEach(col => {
                const esc = col.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const re = new RegExp(`\\b${esc}\\b`, 'g');
                const v = row[col];
                const rep = typeof v === 'number'
                    ? String(v)
                    : JSON.stringify(String(v ?? ''));
                js = js.replace(re, rep);
            });

        js = js
            .replace(/\band\b/gi, '&&')
            .replace(/\bor\b/gi, '||')
            .replace(/!=/g, '!==')
            .replace(/([^<>!=])=([^=])/g, '$1===$2');

        return !!new Function('return (' + js + ')')();
    } catch (e) {
        console.warn('choice_filter eval failed:', expr, e);
        return true;
    }
};

export const getOptionLabel = (opt, language) => {
    if (!opt) return '';
    if (language) {
        const key = `label::${language}`;
        if (opt[key]) return opt[key];
    }
    return opt.label || opt.name || '';
};

export const resolveFileName = (element) => {
    if (element.parameters?.file) return element.parameters.file;
    if (element.file) return element.file;
    if (element.fileName) return element.fileName;
    if (typeof element.type === 'string') {
        const m = element.type.match(/from_file\s+(\S+)/);
        if (m) return m[1];
    }
    return null;
};

export const clearCsvCache = () => csvCache.clear();