/** D-417 slice 2 — the recipes a file can start (ruling F4), on the composed server: "Send a file by email", "Save a
 *  file to a folder" and "Make a task from a file". Each takes its file from a setting, run by hand, or from the event
 *  of the file whose arrival starts it.
 *
 *  ⚠ Driven through `handleExecute` and file triggers on the server as it composes itself, with the shipped recipe files:
 *  the received file is the one the mail sync saved, the folder is connected as Settings connects one, and the send is
 *  Gmail's (scripted). A folder's file is on disk and reported as its watch reports it; the watch itself is
 *  `watched-folders.test.ts`'s. A folder's file that just changed is watched for ten seconds before it is taken, so
 *  each run on one takes that long here too. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RecipeDefinition } from '@recued/contracts';

import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';
import { createFileUsage, linkFileUses, pausedRunFileUses } from '../storage/file-usage.js';
import {
  ACCOUNTANT, again, arm, arrivals, attachment, emailOf, fires, FOLDER, mailWithPdf, PDF, received, RECEIVED, run, SAVE, SCAN,
  scanByName, SEND, summaryOf, TASK, withServer,
} from './helpers/file-recipes-server.js';
import { foundationRecipe } from './helpers/foundation-recipe.js';
import type { GmailMessage, GmailSent } from './helpers/mail-facts-live-server.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('D-417 slice 2 — Send a file by email', () => {
  it('by hand, sends the file with the words given, or its name when there are none', () => withServer(async (live) => {
    const sent: GmailSent[] = [];
    await live.firstSync([mailWithPdf('i1', Date.now() - 60_000)], sent);
    const config = { file_id: attachment(live), sender_mail_instance: 'work', to: [ACCOUNTANT] };
    const plain = await run(live, SEND, config);
    expect(plain).toMatchObject({ success: true });
    expect(summaryOf(plain)).toEqual({ 'Sent to': ACCOUNTANT, File: 'invoice.pdf', Subject: 'invoice.pdf', Outcome: 'Sent.' });
    await run(live, SEND, { ...config, to: [ACCOUNTANT, 'copy@accountant.example'], subject: 'For March', message: 'The power bill.\nThanks.' });
    expect(await Promise.all(sent.map(emailOf))).toEqual([
      { to: ACCOUNTANT, subject: 'invoice.pdf', text: 'invoice.pdf', files: [{ filename: 'invoice.pdf', content: PDF.toString() }], reconciliation_id: null },
      expect.objectContaining({ to: `${ACCOUNTANT}, copy@accountant.example`, subject: 'For March', text: 'The power bill.\nThanks.' }),
    ]);

    // Asked for again, it goes again: the owner asked.
    await run(live, SEND, config);
    expect(sent).toHaveLength(3);
    // Without a file, or without an address, nothing goes.
    expect(JSON.stringify(await run(live, SEND, { ...config, file_id: '' }))).toContain('Choose the file to send.');
    expect(JSON.stringify(await run(live, SEND, { ...config, to: [] }))).toContain('Give at least one address to send it to.');
    // A virus scan's word stops nothing until the owner asks for the check (2026-12-22).
    received(live).setScanStatus(config.file_id, 'flagged');
    expect(await run(live, SEND, config)).toMatchObject({ success: true });
    expect(sent).toHaveLength(4);
    expect(await run(live, SEND, { ...config, check_viruses: true })).toMatchObject({ success: false,
      errors: [expect.objectContaining({ code: 'FILE_UNAVAILABLE', message: expect.stringContaining('A virus scan flagged invoice.pdf') })] });
    // ⛔ Nor does an email go without the file it was for.
    received(live).mutateLifecycle!({ record_id: config.file_id, action: 'delete',
      revision: received(live).attachmentLifecycle!.preview(config.file_id).revision });
    expect(await run(live, SEND, config)).toMatchObject({ success: false, errors: [expect.objectContaining({ code: 'FILE_UNAVAILABLE' })] });
    expect(sent).toHaveLength(4);
  }), 60_000);

  it('started by an attachment, asks, sends it once, and started again for it neither asks nor sends', () => withServer(async (live) => {
    const mailbox: GmailMessage[] = [];
    const sent: GmailSent[] = [];
    await live.firstSync(mailbox, sent);
    const seen = arrivals(live);
    await arm(live, SEND, RECEIVED, { sender_mail_instance: 'work', to: [ACCOUNTANT], subject: 'Invoice' });
    await live.receive(mailbox, mailWithPdf('i1', Date.now() - 60_000));
    expect(await fires(live, SEND)).toEqual(['held']);
    expect(sent).toEqual([]);
    expect(await live.approveHeld(SEND)).toBe(1);
    expect(sent).toHaveLength(1);
    const email = await emailOf(sent[0]!);
    expect(email).toMatchObject({ to: ACCOUNTANT, subject: 'Invoice', text: 'invoice.pdf', files: [{ filename: 'invoice.pdf', content: PDF.toString() }] });
    expect(email.reconciliation_id).toMatch(/^send-file:[0-9a-f]{40}$/u);

    await again(live, seen.find((event) => event.slug === 'received')!);
    expect(await fires(live, SEND)).toEqual(['held', 'completed']);
    expect(sent).toHaveLength(1);
  }), 60_000);

  it('⛔ started by a folder\'s file, sends the one the owner approved, not the one saved over it while they thought', () => withServer(async (live, connect) => {
    const sent: GmailSent[] = [];
    await live.firstSync([], sent);
    const folder = await connect();
    const seen = arrivals(live);
    await arm(live, SEND, FOLDER, { sender_mail_instance: 'work', to: [ACCOUNTANT] });
    await folder.put('scan.pdf', 'the March invoice');
    await live.triggers.dispatcher.drained();
    expect(await fires(live, SEND)).toEqual(['held']);
    // The email waiting for the owner holds the copy it carries: a purge of their files by date leaves it.
    const [copy] = received(live).list({ platform: 'file', slug: 'received', limit: 50 });
    const { gatedActionStore, checkpointStore } = live.execution.executeDeps;
    const uses = createFileUsage({ sources: [pausedRunFileUses({ gated: gatedActionStore!, checkpoints: checkpointStore! })] });
    expect(await uses.heldBy(copy!.record_id)).toEqual([expect.objectContaining({ kind: 'paused_run', blocks: true })]);
    // The scanner saves the next one under the same name: a change, which starts nothing.
    await folder.put('scan.pdf', 'somebody\'s passport');
    await live.triggers.dispatcher.drained();
    expect(await fires(live, SEND)).toEqual(['held']);

    expect(await live.approveHeld(SEND)).toBe(1);
    expect((await emailOf(sent[0]!)).files).toEqual([{ filename: 'scan.pdf', content: 'the March invoice' }]);
    // Its copy is among the owner's files, and its arrival there started nothing.
    const copies = received(live).list({ platform: 'file', slug: 'received', limit: 50 });
    expect(copies.map((row) => [row.hot_fields.filename, row.hot_fields.origin])).toEqual([['scan.pdf', 'watched_folder']]);
    expect(seen.filter((event) => event.slug === 'received').map((event) => event.in_drain)).toEqual([true]);
  }), 90_000);
});

/** The owner, 2026-12-22: the check is optional, "for those wanted more security, they can have that check in the
 *  automation". On, the automation scans the very file its email carries before it asks to send it. With Recued's own
 *  ClamAV packs: `d-417-virus-check-live.test.ts`. */
describe('D-417 — Send a file by email, with Check for viruses first on', () => {
  const settings = { sender_mail_instance: 'work', to: [ACCOUNTANT], check_viruses: true };

  it('an automation always allowed sends only what is clean, beside a scan\'s own automation on the same file', () => withServer(async (live) => {
    const mailbox: GmailMessage[] = [];
    const sent: GmailSent[] = [];
    await live.firstSync(mailbox, sent);
    await arm(live, SEND, RECEIVED, settings);
    await live.receive(mailbox, mailWithPdf('i1', Date.now() - 90_000));
    expect(await live.allowHeldForTrigger(SEND)).toBe(1);
    expect(sent).toHaveLength(1);
    // From here on nobody is asked: the flagged one must not go, and the next clean one must.
    await live.receive(mailbox, mailWithPdf('i2', Date.now() - 60_000, 'eicar.pdf'));
    await live.receive(mailbox, mailWithPdf('i3', Date.now() - 30_000, 'june.pdf'));
    expect(await fires(live, SEND)).toEqual(['held', 'failed', 'completed']);
    expect((await Promise.all(sent.map(emailOf))).flatMap((email) => email.files.map((file) => file.filename))).toEqual(['invoice.pdf', 'june.pdf']);
    // The scan's own automation ran on each file too.
    expect(await fires(live, SCAN)).toEqual(['completed', 'completed', 'completed']);
  }, [scanByName]), 60_000);

  it('⛔ a file one scan flags stays flagged, though another calls it clean after that', () => {
    // It starts on the change the first one's word makes, so its own always comes last.
    const later = {
      ...scanByName, recipe_id: 'later-scan', metadata: { ...scanByName.metadata, name: 'Later scan' },
      event_triggers: [{ event: 'data.file.received.*.updated' }],
      steps: [
        { id: 'write', op: 'core.storage.file.set-scan-status', args: { record_id: '{{context.event.payload.record_id}}', status: 'clean' } },
        { id: 'card', transform: 'to_summary', fields: [{ label: 'File now', value: '{{step.write.scan_status}}' }] },
      ],
    } as unknown as RecipeDefinition;
    return withServer(async (live) => {
      const mailbox: GmailMessage[] = [];
      await live.firstSync(mailbox, []);
      await live.receive(mailbox, mailWithPdf('i1', Date.now() - 60_000, 'eicar.pdf'));
      await live.receive(mailbox, mailWithPdf('i2', Date.now() - 30_000, 'june.pdf'));
      for (const recipe_id of [SCAN, 'later-scan']) expect(await fires(live, recipe_id)).toEqual(['completed', 'completed']);
      const files = received(live).list({ platform: 'file', slug: 'received', limit: 50 });
      expect(Object.fromEntries(files.map(({ hot_fields }) => [hot_fields.filename, hot_fields.scan_status])))
        .toEqual({ 'eicar.pdf': 'flagged', 'june.pdf': 'clean' });
    }, [scanByName, later]);
  }, 60_000);
});

describe('D-417 slice 2 — Save a file to a folder', () => {
  it('started by an attachment, asks, then saves it into the folder its setting names', () => withServer(async (live, connect) => {
    const mailbox: GmailMessage[] = [];
    await live.firstSync(mailbox);
    const folder = await connect();
    await arm(live, SAVE, RECEIVED, { folder: 'Receipts' });
    await live.receive(mailbox, mailWithPdf('i1', Date.now() - 60_000));
    expect(await fires(live, SAVE)).toEqual(['held']);
    expect(folder.receipts()).toEqual(['march.pdf']);
    expect(await live.approveHeld(SAVE)).toBe(1);
    expect(folder.receipts()).toEqual(['invoice.pdf', 'march.pdf']);
    expect(readFileSync(join(folder.root, 'Receipts', 'invoice.pdf'))).toEqual(PDF);
  }), 60_000);

  /** The connected folder's own events start the automation, and what it saves is a new file in that folder. */
  it('⛔ started by a file of the very folder it saves into, files it once and stops', () => withServer(async (live, connect) => {
    await live.firstSync([]);
    const folder = await connect();
    await arm(live, SAVE, FOLDER, { folder: 'documents/Receipts' });
    await folder.put('scan.pdf', 'the March invoice');
    await live.triggers.dispatcher.drained();
    expect(await live.allowHeldForTrigger(SAVE)).toBe(1);
    expect(folder.receipts()).toEqual(['march.pdf', 'scan.pdf']);
    // The watch reports what the automation saved, which starts it again.
    await folder.report('Receipts/scan.pdf');
    await live.triggers.dispatcher.drained();
    expect(await fires(live, SAVE)).toEqual(['held', 'completed']);
    expect(folder.receipts()).toEqual(['march.pdf', 'scan.pdf']);
    expect(live.automationNotices).toEqual([]);
  }), 90_000);
});

describe('D-417 slice 2 — Make a task from a file', () => {
  it('by hand, one task named for the file, saying where it is and linked to it; again, nothing added', () => withServer(async (live, connect) => {
    await live.firstSync([mailWithPdf('i1', Date.now() - 60_000)]);
    const file_id = attachment(live);
    const made = await run(live, TASK, { file_id });
    expect(made).toMatchObject({ success: true });
    expect(summaryOf(made)).toMatchObject({ Task: 'invoice.pdf', File: 'invoice.pdf', Outcome: 'Added to your tasks.' });
    const [task] = live.work.listTasks();
    expect(task).toMatchObject({ title: 'invoice.pdf', body: 'File: invoice.pdf',
      source_extension_blob: { kind: 'file', file: file_id, authored_by_recipe_id: TASK } });
    // The file's page names the task it is used in.
    const uses = createFileUsage({ sources: [linkFileUses({ db: live.storage.db! })] });
    expect(await uses.heldBy(file_id)).toContainEqual(expect.objectContaining({ kind: 'linked', label: 'Task' }));
    expect(summaryOf(await run(live, TASK, { file_id, title: 'Pay it' })).Outcome).toBe('A task was already made from this file: nothing added.');
    expect(live.work.listTasks()).toHaveLength(1);

    // A folder's file says its folder; another saved later under its name is another task.
    const folder = await connect();
    await folder.put('Bills/scan.pdf', 'March');
    const scan = watchedFileRecordId('documents', 'Bills/scan.pdf');
    await run(live, TASK, { file_id: scan, title: 'Pay the March bill' });
    expect(live.work.listTasks().find((row) => row.title === 'Pay the March bill')!.body).toBe('File: scan.pdf\nFolder: documents/Bills');
    await folder.put('Bills/scan.pdf', 'April, a longer one');
    expect(summaryOf(await run(live, TASK, { file_id: scan, title: 'Pay the April bill' })).Outcome).toBe('Added to your tasks.');
    expect(live.work.listTasks()).toHaveLength(3);
  }), 60_000);

  it('started by a file, asks once, adds one task for it, and started again for it neither asks nor adds', () => withServer(async (live) => {
    const mailbox: GmailMessage[] = [];
    await live.firstSync(mailbox);
    const seen = arrivals(live);
    await arm(live, TASK, RECEIVED, { title: 'Pay the power bill' });
    await live.receive(mailbox, mailWithPdf('i1', Date.now() - 60_000));
    expect(await fires(live, TASK)).toEqual(['held']);
    expect(live.work.listTasks()).toEqual([]);
    // One yes makes the task and links it to the file.
    expect(await live.approveHeld(TASK)).toBe(1);
    expect(await live.heldRuns(TASK)).toEqual([]);
    expect(live.work.listTasks().map((row) => row.title)).toEqual(['Pay the power bill']);
    const uses = createFileUsage({ sources: [linkFileUses({ db: live.storage.db! })] });
    expect(await uses.heldBy(attachment(live))).toContainEqual(expect.objectContaining({ kind: 'linked', label: 'Task' }));

    await again(live, seen.find((event) => event.slug === 'received')!);
    expect(await fires(live, TASK)).toEqual(['held', 'completed']);
    expect(live.work.listTasks()).toHaveLength(1);
  }), 60_000);
});

describe('D-417 slice 2 — an armed recipe whose file is gone', () => {
  it.each([
    [SEND, { sender_mail_instance: 'work', to: [ACCOUNTANT] }],
    [SAVE, { folder: 'Receipts' }],
    [TASK, {}],
  ] as const)('%s tells the owner, does nothing, and keeps running', (recipe_id, settings) => withServer(async (live, connect) => {
    const mailbox: GmailMessage[] = [];
    const sent: GmailSent[] = [];
    await live.firstSync(mailbox, sent);
    const folder = await connect();
    await arm(live, recipe_id, RECEIVED, settings);
    // The owner deletes the file as it arrives.
    const stop = live.app.warehouseBus.subscribe(RECEIVED, (event) => {
      const files = received(live);
      files.mutateLifecycle!({ record_id: event.record_id, action: 'delete', revision: files.attachmentLifecycle!.preview(event.record_id).revision });
    });
    try {
      await live.receive(mailbox, mailWithPdf('i1', Date.now() - 60_000));
    } finally {
      stop();
    }
    if (recipe_id === SAVE) {
      // Saving asks before it reads: the owner says yes, and the file is gone.
      expect(await fires(live, recipe_id)).toEqual(['held']);
      await live.approveHeld(recipe_id);
    } else {
      expect(await fires(live, recipe_id)).toEqual(['failed']);
      expect(live.automationNotices).toHaveLength(1);
      expect(live.automationNotices[0]!.notice).toMatchObject({ title: `${foundationRecipe(recipe_id).metadata.name} failed`,
        text: expect.stringContaining('No such file is on this server now') });
    }
    const [fire] = (await live.fired()).filter((f) => f.recipe_id === recipe_id);
    expect((await live.storage.auditLog!.get(fire!.run_id!))?.errors?.[0]).toMatchObject({ code: 'FILE_UNAVAILABLE' });
    expect(live.triggers.store.list().filter((t) => t.recipe_id === recipe_id).map((t) => t.enabled)).toEqual([true]);
    expect([sent.length, folder.receipts(), live.work.listTasks().length]).toEqual([0, ['march.pdf'], 0]);
  }), 60_000);
});
