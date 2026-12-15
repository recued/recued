/** Stable data keys for displayed table headers, including blank or repeated headings. */
export function browserTableColumns(labels: readonly string[]): Array<{ field: string; label: string }> {
  const usable = (label: string) => label.length > 0 && label.length <= 160 && !['__proto__', 'constructor', 'prototype'].includes(label);
  const reserved = new Set(labels.filter(usable));
  const used = new Set<string>();
  return labels.map((label, index) => {
    const base = usable(label) ? label : `column_${index + 1}`;
    let field = base;
    let suffix = 2;
    while (used.has(field) || field !== label && reserved.has(field)) {
      const end = `_${suffix++}`;
      field = base.slice(0, 160 - end.length).replace(/[\uD800-\uDBFF]$/u, '') + end;
    }
    used.add(field);
    return { field, label };
  });
}
