const MAX_CELLS = 4_000_000;
const VISIBLE_LINES = 800;

export interface FileTextBlock {
  start: number;
  lines: string[];
}

export interface FileTextDiff {
  edits: Array<{ removed?: FileTextBlock; added?: FileTextBlock }>;
  added: number;
  removed: number;
  truncated: boolean;
}

/** Compare lines with a bounded longest common subsequence. Trimming a common
 * prefix and suffix keeps small edits in longer documents inexpensive. */
export const diffFileText = (before: string, after: string): FileTextDiff | null => {
  const earlier = before.length ? before.split(/\r\n?|\n/u) : [];
  const later = after.length ? after.split(/\r\n?|\n/u) : [];
  let start = 0, earlierEnd = earlier.length, laterEnd = later.length;
  while (start < earlierEnd && start < laterEnd && earlier[start] === later[start]) start++;
  while (earlierEnd > start && laterEnd > start && earlier[earlierEnd - 1] === later[laterEnd - 1]) {
    earlierEnd--;
    laterEnd--;
  }
  const rows = earlierEnd - start + 1, columns = laterEnd - start + 1;
  if (rows * columns > MAX_CELLS) return null;
  const common = new Uint16Array(rows * columns);
  for (let i = rows - 2; i >= 0; i--) {
    for (let j = columns - 2; j >= 0; j--) {
      const cell = i * columns + j;
      common[cell] = earlier[start + i] === later[start + j]
        ? 1 + common[cell + columns + 1]!
        : Math.max(common[cell + columns]!, common[cell + 1]!);
    }
  }
  const diff: FileTextDiff = { edits: [], added: 0, removed: 0, truncated: false };
  let edit: FileTextDiff['edits'][number] | undefined;
  const append = (kind: 'added' | 'removed', index: number, line: string): void => {
    diff[kind]++;
    if (diff.added + diff.removed > VISIBLE_LINES) { diff.truncated = true; return; }
    if (!edit) {
      edit = {};
      diff.edits.push(edit);
    }
    const block = edit[kind];
    if (block) block.lines.push(line);
    else edit[kind] = { start: index + 1, lines: [line] };
  };
  let i = 0, j = 0;
  while (i < rows - 1 || j < columns - 1) {
    if (i < rows - 1 && j < columns - 1 && earlier[start + i] === later[start + j]) {
      edit = undefined;
      i++;
      j++;
    } else if (j === columns - 1 || i < rows - 1 && common[(i + 1) * columns + j]! >= common[i * columns + j + 1]!) {
      append('removed', start + i, earlier[start + i]!);
      i++;
    } else {
      append('added', start + j, later[start + j]!);
      j++;
    }
  }
  return diff;
};
