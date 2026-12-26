import type { IngredientDraft } from '@recued/contracts';

/** Compare saved values, never a rebuild of the form. A rebuild can supply
 * defaults or drop properties that this version of the editor cannot edit. */
export const changedDraftValues = (opened: IngredientDraft, latest: IngredientDraft): string[] => {
  const changes: string[] = [];
  const show = (value: unknown): string => {
    if (value === undefined) return 'absent';
    const text = JSON.stringify(value);
    return text.length > 200 ? `${text.slice(0, 200)}…` : text;
  };
  const visit = (key: string, a: unknown, b: unknown): void => {
    if (changes.length >= 24 || a === b) return;
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      const left = a as Record<string, unknown>;
      const right = b as Record<string, unknown>;
      for (const field of new Set([...Object.keys(left), ...Object.keys(right)])) {
        visit(Array.isArray(a) ? `${key}[${field}]` : `${key}.${field}`, left[field], right[field]);
        if (changes.length >= 24) break;
      }
    } else {
      const label = key.replace(/^Composition\.operations\[(\d+)\]\.bind\.path_template$/,
        (_, index: string) => `Operation ${Number(index) + 1} path`);
      changes.push(`${label} · ${show(a)} → ${show(b)}`);
    }
  };
  visit('Title', opened.title, latest.title);
  visit('Composition', opened.body, latest.body);
  if (!opened.pack && latest.pack) changes.push('The latest save also includes pack details.');
  else visit('Pack', opened.pack, latest.pack);
  visit('Installed pack', opened.base_pack, latest.base_pack);
  if (changes.length === 24) changes.push('Showing the first 24 differences.');
  if (!changes.length) changes.push('The saved values match. Reopen the draft to check its current version.');
  return changes;
};

/** Translate validator paths into the editor controls responsible for them. */
export const operationField = (path: string, binding: string): string => {
  const key = (path.split('.').at(-1) ?? '').replace(/\[\d+\]$/, '');
  if (key === 'method' && binding === 'method_call') return 'methodCallName';
  const fields: Record<string, string> = {
    op: 'operation', bind: 'bindingKind', kind: 'bindingKind', description: 'description',
    path_template: 'restPathTemplate', method: 'rest_method', risk: 'risk', approval: 'approval',
    required_scopes: 'required_scopes', result_path: 'result_path', reviewed: 'reviewed',
    query: 'graphqlQueryText', endpoint_path: 'graphql_endpoint_path', argv: 'cliArgvText',
  };
  return Object.hasOwn(fields, key) ? fields[key]! : /^[a-z_]+$/.test(key) ? key : 'operation';
};
