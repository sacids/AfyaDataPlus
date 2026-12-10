// lib/form/metaResolver.js
import { useFormStore } from '../../store/useFormStore';
import useProjectStore from '../../store/projectStore';
import { useAuthStore } from '../../store/authStore';

/**
 * Resolve ${meta:xxx} tokens against live stores.
 * Returns the *literal* value (string/number/bool/null).
 */
function readMeta(path) {
  const form = useFormStore.getState();
  const project = useProjectStore.getState();
  const auth = useAuthStore.getState();

  switch (path) {
    case 'formUUID':       return form.formUUID ?? '';
    case 'parentUUID':     return form.parentUUID ?? '';
    case 'workflowAction': return form.workflowAction ?? '';
    case 'currentPage':    return form.currentPage ?? 0;
    case 'language':       return form.language ?? '';
    case 'schemaTitle':    return form.schema?.title ?? '';
    case 'schemaVersion':  return form.schema?.version ?? '';

    case 'project':        return project.currentProject?.project ?? '';
    case 'projectTitle':   return project.currentProject?.title ?? '';
    case 'projectCode':    return project.currentProject?.code ?? '';

    case 'now':            return new Date().toISOString();
    case 'today':          return new Date().toISOString().slice(0, 10);

    // user.* nested
    default: {
      if (path.startsWith('user.')) {
        const key = path.slice('user.'.length);
        return auth.user?.[key] ?? '';
      }
      console.warn(`[metaResolver] Unknown meta path: ${path}`);
      return '';
    }
  }
}

/** Quote a value so it can be inlined into a JS expression safely. */
function literalize(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  // Escape single quotes and backslashes
  const s = String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return `'${s}'`;
}

/**
 * Replace every ${meta:xxx} token in `expression` with a literal.
 * Returns the rewritten expression (same shape as the input).
 */
export function expandMetaTokens(expression) {
  if (!expression || typeof expression !== 'string') return expression;
  if (!expression.includes('${meta:')) return expression;

  return expression.replace(/\$\{meta:([A-Za-z_][\w.]*)\}/g, (_, path) => {
    return literalize(readMeta(path));
  });
}