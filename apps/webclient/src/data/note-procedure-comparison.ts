interface ProcedurePassage {
  approved: string;
  working: string;
  changed: boolean;
}

const lines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/gu) ?? [];
const MAX_LINE_COMPARISONS = 1_000_000;

/** Pair matching lines and group consecutive edits. Keep review responsive
 * even when the two texts contain thousands of short, unmatched lines. */
export function compareProcedureText(approved: string, working: string): ProcedurePassage[] {
  const before = lines(approved);
  const after = lines(working);
  const passages: ProcedurePassage[] = [];
  const append = (left: string, right: string, changed: boolean) => {
    if (!left && !right) return;
    const prior = passages.at(-1);
    if (prior?.changed === changed) {
      prior.approved += left;
      prior.working += right;
    } else {
      passages.push({ approved: left, working: right, changed });
    }
  };

  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  const prefix = before.slice(0, start).join('');
  append(prefix, prefix, false);
  const removed = before.slice(start, beforeEnd);
  const added = after.slice(start, afterEnd);
  const stride = added.length + 1;
  const cells = (removed.length + 1) * stride;
  if (!removed.length || !added.length || cells > MAX_LINE_COMPARISONS) {
    append(removed.join(''), added.join(''), true);
  } else {
    const matches = new Uint32Array(cells);
    for (let i = removed.length - 1; i >= 0; i--) {
      for (let j = added.length - 1; j >= 0; j--) {
        const cell = i * stride + j;
        matches[cell] = removed[i] === added[j] ? 1 + matches[cell + stride + 1]!
          : Math.max(matches[cell + stride]!, matches[cell + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < removed.length || j < added.length) {
      const cell = i * stride + j;
      if (i < removed.length && j < added.length && removed[i] === added[j]) {
        append(removed[i++]!, added[j++]!, false);
      } else if (j === added.length || (i < removed.length && matches[cell + stride]! >= matches[cell + 1]!)) {
        append(removed[i++]!, '', true);
      } else {
        append('', added[j++]!, true);
      }
    }
  }
  const suffix = before.slice(beforeEnd).join('');
  append(suffix, suffix, false);
  return passages;
}
