import { browserItemReferences, browserRowConditionalReferences, parseBrowserRowExpression } from '@recued/contracts';
import type { CsvJoinRename } from '@recued/transforms/csv-toolkit.js';

/** Change exact field references only when the join recorded a unique rename.
 * Keep the projection's output keys, expression literals and predicates. */
export function bindJoinedProjection(expression: unknown, columns: readonly string[], renames: readonly CsvJoinRename[],
  checkLiteralFallbacks = false) {
  if (!renames.length) return;
  const existing = new Set(columns);
  const fields = new Map<string, CsvJoinRename>();
  let unresolved = false;

  const rewrite = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(rewrite);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rewrite(child)]));
    }
    if (typeof value !== 'string') return value;
    const ordinary = browserItemReferences(value);
    const fallback = checkLiteralFallbacks ? parseBrowserRowExpression(value, true) : undefined;
    const first = fallback && 'choices' in fallback && fallback.choices.length === 1 && 'value' in fallback.otherwise
      ? fallback.choices[0] : undefined;
    const references = ordinary ?? browserRowConditionalReferences(value)
      ?? (first && 'path' in first && first.span ? [{ path: first.path, ...first.span }] : undefined);
    if (!references) return value;
    let edited = '', end = 0;
    for (const ref of references) {
      const from = ref.path[0];
      if (from === undefined || existing.has(from)) continue;
      const [match, another] = renames.filter(field => field.from === from);
      if (!match || another || ref.path.length !== 1 || match.to.length > 160) {
        unresolved = true;
        continue;
      }
      fields.set(from, match);
      const name = 'item[' + JSON.stringify(match.to) + ']';
      edited += value.slice(end, ref.start) + (ordinary ? '{{' + name + '}}' : name);
      end = ref.end;
    }
    return edited + value.slice(end);
  };
  const projected = rewrite(expression);
  const renamed_fields = [...fields.values()];
  if (unresolved || renamed_fields.length === 0 || renamed_fields.length > 8) return;
  return { expression: projected, renamed_fields };
}
