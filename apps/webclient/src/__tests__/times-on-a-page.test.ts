/** A page writes a time to the minute. The second stands in a `title`, or where this list says why. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../../..');
const FOLDERS = ['apps/webclient/src', 'packages/ui-shared/src', 'apps/bridge/src/side-panel'];
/** Files that may write a second as text, and why. */
const SHOWS_SECONDS: Readonly<Record<string, string>> = {
  'packages/ui-shared/src/date-time.ts': 'the shared formatter itself',
  'apps/webclient/src/logs/bootstrap-logs-route.ts': 'the start, steps and errors of one run fall within a minute',
  'apps/webclient/src/logs/run-comparison-dialog.ts': 'two runs of one workflow often start within the same minute',
  'apps/webclient/src/automation/prompt-schedule-preview.ts': 'only when the start is not on a whole minute',
  'apps/webclient/src/automation/prompt-search-timing.ts': 'only when the start is not on a whole minute',
  'apps/webclient/src/data/calendar-edit-conflicts.ts': 'only when an event is not on a whole minute',
  'apps/webclient/src/data/calendar-edit-recovery-ui.ts': 'only when an event is not on a whole minute',
  'apps/webclient/src/data/calendar-event-actions.ts': 'only when an event is not on a whole minute',
  'apps/webclient/src/data/calendar-event-surface.ts': 'only when an event is not on a whole minute',
  'apps/webclient/src/data/calendar-time-finder.ts': 'only when a time is not on a whole minute',
  'apps/webclient/src/data/offline-files-view.ts': 'only for two copies of one file kept within the same minute',
  'apps/webclient/src/reminders/reminder-time.ts': 'only when a reminder is not on a whole minute',
};
/** A second asked for by name, or by a program's own full time (`12/25/2026, 3:07:21 PM`). */
const SECOND = /includeSeconds: true|formatExactDateTime\(|\bsecond: ?'(?:2-digit|numeric)'|timeStyle: ?'(?:medium|long|full)'|(?:new Date\((?:[^()\n]|\([^()\n]*\))*\)|\b(?:date|time|when|at|\w+(?:Date|At)))\.toLocale(?:Time)?String\((?:undefined, ?\{ ?timeZone(?:Name)?: ?[^,}]*\} ?)?\)/u;
const IN_A_TITLE = /title\s*=|'title',|title="|, false, formatExactDateTime\(/u;
const writesSeconds = (text: string): string[] => text.split('\n')
  .filter(line => !/^\s*(?:\/\/|\*|\/\*)/u.test(line) && SECOND.test(line) && !IN_A_TITLE.test(line));

it('no page writes a second as text, except where the list above says why', () => {
  const files = FOLDERS.filter(folder => existsSync(join(ROOT, folder))).flatMap(folder =>
    (readdirSync(join(ROOT, folder), { recursive: true }) as string[]).filter(file => file.endsWith('.ts')
      && !file.includes('__tests__') && !file.endsWith('.test.ts')).map(file => `${folder}/${file}`));
  expect(files.length).toBeGreaterThan(700);
  const found = files.map(file => ({ file, lines: writesSeconds(readFileSync(join(ROOT, file), 'utf8')) })).filter(row => row.lines.length > 0);
  expect(found.filter(row => !(row.file in SHOWS_SECONDS)).map(row => `${row.file}: ${row.lines[0]!.trim().slice(0, 140)}`)).toEqual([]);
  // An entry for a file that shows none any more comes off the list.
  expect(Object.keys(SHOWS_SECONDS).filter(file => existsSync(join(ROOT, file)) && !found.some(row => row.file === file))).toEqual([]);
});

it('the search for seconds finds each way of writing one, and lets a title and a number pass', () => {
  for (const line of ['new Date(row.started_at).toLocaleString()', 'new Date(Date.now()).toLocaleTimeString()', 'e(date.toLocaleString())',
    'dueAt.toLocaleString()', "new Date(at).toLocaleString(undefined, { timeZoneName: 'short' })", 'formatExactDateTime(at)',
    "{ hour: 'numeric', second: '2-digit' }", "{ dateStyle: 'medium', timeStyle: 'medium' }"]) expect(writesSeconds(line), line).toHaveLength(1);
  for (const line of ['time.title = formatExactDateTime(at);', 'rows.length.toLocaleString()', 'formatClientDateTime(at)',
    "new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })", ' * new Date(at).toLocaleString()']) expect(writesSeconds(line), line).toEqual([]);
});
