import { expect, it } from 'vitest';
import { diffFileText } from '../file-text-diff.js';

it('pairs a replacement while keeping changes separated by matching lines in separate edits', () => {
  expect(diffFileText('Title\r\nRemove A\r\nKeep\r\nRemove B\r\nEnd', 'Title\nAdd A\nAdd B\nKeep\nEnd')).toEqual({
    added: 2, removed: 2, truncated: false,
    edits: [
      { removed: { start: 2, lines: ['Remove A'] }, added: { start: 2, lines: ['Add A', 'Add B'] } },
      { removed: { start: 4, lines: ['Remove B'] } },
    ],
  });
});

it('bounds the detailed diff and reports when only some changed lines fit', () => {
  expect(diffFileText('Old\n'.repeat(3000), 'New\n'.repeat(3000))).toBeNull();
  const diff = diffFileText('', new Array(801).fill('New line').join('\n'));
  expect(diff).toMatchObject({ added: 801, removed: 0, truncated: true });
  expect(diff?.edits[0]?.added?.lines).toHaveLength(800);
});
