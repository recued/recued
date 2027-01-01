/** D-427 §3.5 — a recipe that asks for a file and never reads an event, started by one: on the composed server, with a file
 *  that came by email and one saved into a connected folder (`helpers/file-recipes-server.ts`). A folder's file that just
 *  changed is watched for ten seconds before it is taken, so its run takes that long here too. */
import { afterEach, expect, it, vi } from 'vitest';
import type { RecipeDefinition } from '@recued/contracts';

import { arm, attachment, fires, FOLDER, mailWithPdf, RECEIVED, run, summaryOf, withServer } from './helpers/file-recipes-server.js';
import type { GmailMessage } from './helpers/mail-facts-live-server.js';

afterEach(() => { vi.unstubAllGlobals(); });

const ID = 'import-sheet';
/** Makes a task from the first line of the sheet it is given, then says what an import says that left a line out. */
const IMPORT = {
  recipe_id: ID, version: 1, ttl: 0,
  metadata: { name: 'Import a sheet', description: 'test', author: 'recued-core', supported_platforms: [] },
  variables: { sheet: { label: 'Sheet', type: 'file_ref' }, card: { label: 'Card', type: 'string' } },
  steps: [
    { id: 'read', op: 'core.storage.data-file-read', args: { record_id: '{{config.sheet}}' } },
    { id: 'text', transform: 'decode_base64', input: '{{step.read.bytes_b64}}' },
    { id: 'add', op: 'core.work-entity.task.create', args: { title: '{{config.card}}: {{step.text}}' } },
    { id: 'took', transform: 'default', value: { rows_read: 2, written: 1, replayed: 0, updated: 0, skipped: 0, failed: 1, not_attempted: 0, unparsed: 0 } },
    { id: 'card', transform: 'to_summary', fields: [{ label: 'Line', value: '{{step.text}}' }] },
  ],
  output: { render: [{ type: 'summary', source: 'step.card' }] },
} as unknown as RecipeDefinition;
/** One that looks at the file only once it has made two tasks, so after the owner was asked twice. */
const LATE = { ...IMPORT, recipe_id: 'late', metadata: { ...IMPORT.metadata, name: 'Look late' }, steps: [...IMPORT.steps.slice(0, 4),
  { ...IMPORT.steps[2], id: 'again' }, { id: 'check', guard: '{{step.text}} equal Nonsense', fail_reason: 'This is no sheet.' }, IMPORT.steps[4]] } as unknown as RecipeDefinition;

it('works on the file that arrived, by email or in a folder, and asks until the owner lets that start go on', () => withServer(async (live, folder) => {
  const titles = () => live.work.listTasks().map((task) => task.title).sort();
  const leftOut = () => live.automationNotices.map(({ notice }) => notice.text);
  const oneLine = (name: string) => `“${name}”: 1 of its 2 lines was not recorded. The automation keeps running.`;
  const mailbox: GmailMessage[] = [];
  await live.firstSync(mailbox);
  const { put } = await folder();
  // One start on a file by email whose name is like the example, one on the folder; neither saves a file.
  const byMail = { filter: { 'record.origin': 'mail_attachment', 'record.name_shape': 'Statement 2026-11.csv' } };
  await arm(live, ID, RECEIVED, { card: 'Savings' }, { fills: 'sheet', ...byMail });
  await arm(live, ID, FOLDER, { card: 'Savings' }, { fills: 'sheet' });
  expect(live.execution.executeDeps.dishStore!.getDefault(ID)!.config_overlay).toEqual({ card: 'Savings' });

  await live.receive(mailbox, mailWithPdf('i1', Date.now() - 90_000, 'Statement 2026-12.csv', 'Rent'));
  await live.receive(mailbox, mailWithPdf('i2', Date.now() - 60_000, 'Agenda.csv', 'Not a statement'));
  expect(await fires(live, ID)).toEqual(['held']);
  expect(titles()).toEqual([]);
  expect(leftOut()).toEqual([]);
  // The owner's yes, for this start from now on. What its import left out is told although the yes came first.
  expect(await live.allowHeldForTrigger(ID)).toBe(1);
  expect(titles()).toEqual(['Savings: Rent']);
  expect(leftOut()).toEqual([oneLine('Statement 2026-12.csv')]);
  await live.receive(mailbox, mailWithPdf('i3', Date.now() - 30_000, 'Statement 2027-01.csv', 'Fee'));
  expect(titles()).toEqual(['Savings: Fee', 'Savings: Rent']);

  // The folder's start has no such yes. The server is restarted while it waits for the file to be whole.
  await put('january.csv', 'Interest');
  await new Promise((resolve) => { setTimeout(resolve, 1_000); });
  live.triggers.dispatcher.dispose();
  await live.triggers.dispatcher.drained();
  expect(live.triggers.store.listParkedTriggerEvents!(0, 10)).toHaveLength(1);
  live.triggers.dispatcher.rebuild();
  await vi.waitFor(async () => expect(await fires(live, ID)).toEqual(['held', 'completed', 'held']), { timeout: 30_000, interval: 250 });
  expect(await live.approveHeld(ID)).toBe(1);
  expect(titles()).toEqual(['Savings: Fee', 'Savings: Interest', 'Savings: Rent']);
  const told = ['Statement 2026-12.csv', 'Statement 2027-01.csv', 'january.csv'].map(oneLine);
  expect(leftOut()).toEqual(told);

  // By hand it still works on the file the owner picks, whose result is in front of them.
  expect(summaryOf(await run(live, ID, { sheet: attachment(live) }))).toEqual({ Line: expect.any(String) });
  expect(leftOut()).toEqual(told);

  // One refused only after the yes is told as well, one the owner says no to is not, and under a lasting yes each is told once.
  await arm(live, 'late', RECEIVED, { card: 'Late' }, { fills: 'sheet', filter: { 'record.name_shape': 'Late 1.csv' } });
  const { approveHeld, denyHeld, allowHeldForTrigger } = live;
  for (const [n, answers] of [[approveHeld, approveHeld], [approveHeld, denyHeld], [allowHeldForTrigger], []].entries()) {
    await live.receive(mailbox, mailWithPdf(`late-${n}`, Date.now() - 20_000 + n, `Late ${n}.csv`, 'Nonsense'));
    for (const answer of answers) expect(await answer('late')).toBe(1);
  }
  const partly = (n: number) => `“Late ${n}.csv”: 1 of its 2 lines was not recorded.`;
  await vi.waitFor(() => expect(leftOut()).toEqual([...told, partly(0), '“Late 0.csv”: This is no sheet. The automation keeps running.', partly(1), partly(2), partly(3)]));
  // The first at once, the others together (D-268 amendment 4: as if they had not waited).
  live.triggers.dispatcher.dispose();
  expect(leftOut().slice(told.length + 5)).toEqual(['“Late 2.csv”, “Late 3.csv”. About the first: This is no sheet. The automation keeps running.']);
}, [IMPORT, LATE]), 90_000);
