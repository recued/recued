/** How the billing pages name a payment, a credit or a refund: by its amount and its day, as a person knows it. Its code, the
 *  run that was approved and the app it was prepared in stand folded below it: they are for looking one up (D-270, "folded,
 *  never dropped"). Until 2026-12-25 a heading said "Corrected payment 6f0c1a52-…". */
export const addRecordCodes = (doc: Document, card: HTMLElement, codes: ReadonlyArray<readonly [label: string, code: string | null | undefined]>): void => {
  const known = codes.filter((row): row is readonly [string, string] => Boolean(row[1]));
  if (!known.length) return;
  const fold = doc.createElement('details'); fold.setAttribute('data-record-codes', '');
  const title = doc.createElement('summary'); title.textContent = 'Technical details'; fold.appendChild(title);
  for (const [label, code] of known) { const line = doc.createElement('p'); line.textContent = `${label}: ${code}`; fold.appendChild(line); }
  card.appendChild(fold);
};

/** Names for a list to choose from. Two that read the same also say the end of their code, so they can be told apart. */
export const choiceNames = (rows: ReadonlyArray<{ name: string; code: string }>): string[] => {
  const count = new Map<string, number>();
  for (const row of rows) count.set(row.name, (count.get(row.name) ?? 0) + 1);
  return rows.map(row => count.get(row.name)! > 1 ? `${row.name} · ending ${row.code.slice(-4)}` : row.name);
};
