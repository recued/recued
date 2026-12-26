/** D-348 slice 1 — path 1's first recipes (ruling A9) on the composed server:
 *  "Forward an email", "Save an email's files" and "Make a task from an email".
 *  Each takes its email from a setting, run by hand, or from the mail fact that
 *  starts it.
 *
 *  ⚠ Driven through `handleExecute` and the mail-fact triggers on the server as
 *  it composes itself, with the shipped recipe files: the reads are the app's,
 *  the send is Gmail's (scripted, `helpers/mail-facts-live-server.ts`) and the
 *  email's file is the one the mail sync saved. A run a fact starts is
 *  unattended, so its write asks the owner first; each recipe finds what it did
 *  before it writes, so an email read again asks nothing more. */

import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { simpleParser } from 'mailparser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAIL_RECONCILIATION_ID_HEADER, type ExecutionSource, type RecipeDefinition } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import { createAdapterRegistry } from '../collections/file/adapter-registry.js';
import { FILE_SAVE_NAME_TRIES, numberedName } from '../collections/file/folder-save.js';
import { fsAdapterFactory } from '../collections/file/adapters/fs/index.js';
import { probeFsCaps } from '../collections/file/adapters/fs/probe.js';
import { handleFileEnroll } from '../collections/file/enroll.js';
import { handleExecute } from '../execute-handler.js';
import { handleTriggersCreate } from '../triggers/handler.js';
import {
  bootMailFactsServer,
  mailRecordId,
  OWNER,
  senderPassed,
  withoutMessageId,
  type GmailMessage,
  type GmailSent,
} from './helpers/mail-facts-live-server.js';
import { scanByName } from './helpers/file-recipes-server.js';
import { foundationRecipe } from './helpers/foundation-recipe.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const FORWARD = 'forward-mail';
const SAVE = 'save-mail-attachments';
const TASK = 'make-task-from-mail';
const ACCOUNTANT = 'books@accountant.example';
const CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner' };
/** The owner's own run from the app: a write runs as they asked. */
const FROM_THE_APP: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'client-1' };
const PDF = Buffer.from('%PDF-1.4 Acme Power invoice INV-12\n');

/** An Acme Power bill, its invoice in schema.org markup (the standards pass reads it
 *  with no template) and in a PDF that came with it. */
const billEmail = (id: string, at: number, opts: {
  status?: string; pdf?: Buffer; number?: string; also?: { name: string; content: Buffer };
} = {}): GmailMessage => ({
  id,
  at,
  raw: [
    ...senderPassed('billing@acme-power.example'),
    'From: "Acme Power" <billing@acme-power.example>',
    `To: ${OWNER}`,
    `Subject: Your Acme Power bill ${opts.number ?? 'INV-12'}`,
    `Message-ID: <${id}@acme-power.example>`,
    `Date: ${new Date(at).toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="m1"',
    '',
    '--m1',
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Your bill is ready. The invoice is attached.',
    '--b1',
    'Content-Type: text/html; charset=utf-8',
    '',
    `<html><head><script type="application/ld+json">${JSON.stringify({
      '@context': 'http://schema.org',
      '@type': 'Invoice',
      provider: { '@type': 'Organization', name: 'Acme Power' },
      confirmationNumber: opts.number ?? 'INV-12',
      paymentStatus: `http://schema.org/${opts.status ?? 'PaymentDue'}`,
      paymentDueDate: new Date(at + 20 * 86_400_000).toISOString().slice(0, 10),
      totalPaymentDue: { '@type': 'PriceSpecification', price: '42.10', priceCurrency: 'USD' },
    })}</script></head><body><p>Your bill is ready. The invoice is attached.</p></body></html>`,
    '--b1--',
    '--m1',
    'Content-Type: application/pdf; name="invoice.pdf"',
    'Content-Disposition: attachment; filename="invoice.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    (opts.pdf ?? PDF).toString('base64'),
    ...(opts.also === undefined ? [] : [
      '--m1',
      `Content-Type: application/pdf; name="${opts.also.name}"`,
      `Content-Disposition: attachment; filename="${opts.also.name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      opts.also.content.toString('base64'),
    ]),
    '--m1--',
    '',
  ].join('\r\n'),
});

type Live = Awaited<ReturnType<typeof bootMailFactsServer>>;

const run = (live: Live, recipe_id: string, config: Record<string, unknown>, execution_source: ExecutionSource) =>
  handleExecute(live.execution.executeDeps, { recipe_id, config, trigger_source: 'manual', execution_source } as never);

const summaryOf = (result: unknown): Record<string, unknown> => {
  const render = (result as { output?: { render?: Array<{ data?: { fields?: Array<{ label: string; value: unknown }> } }> } })
    .output?.render ?? [];
  return Object.fromEntries((render[0]?.data?.fields ?? []).map((field) => [field.label, field.value]));
};

/** How each fire of `recipe_id` ended, oldest first: `held` (a write waits for the owner) or `completed`. */
const fires = async (live: Live, recipe_id: string): Promise<string[]> =>
  (await live.fired())
    .filter((f) => f.recipe_id === recipe_id)
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((f) => f.detail ?? '');

/** The server with path 1's recipes: "Forward an email" comes with Mail (its pack is
 *  installed at boot), and the owner installs the other two from the marketplace. */
const boot = (scans: readonly RecipeDefinition[] = []) =>
  bootMailFactsServer([], { installed: [foundationRecipe(SAVE), foundationRecipe(TASK), ...scans], sendCapable: true });

/** Armed on bills, as path 1's arming arms an installed recipe: a trigger on the
 *  fact, run with the settings of the recipe's dish (one its install made, else
 *  one made for it). */
const armOnBills = (live: Live, recipe_id: string, settings: Record<string, unknown>) => {
  const dishes = live.execution.executeDeps.dishStore!;
  const dish = dishes.getDefault(recipe_id);
  const on = { recipe_id, publisher_id: 'recued-core', on: 'mail_fact.bill' };
  if (dish === null) return handleTriggersCreate(live.triggers.triggersDeps, { ...on, config_overlay: settings });
  dishes.set({ ...dish, config_overlay: { ...dish.config_overlay, ...settings } });
  return handleTriggersCreate(live.triggers.triggersDeps, { ...on, dish_id: dish.dish_id });
};

const forwarded = async (out: GmailSent) => {
  const parsed = await simpleParser(Buffer.from(out.raw));
  return {
    to: parsed.to && !Array.isArray(parsed.to) ? parsed.to.text : null,
    subject: parsed.subject,
    text: parsed.text ?? '',
    files: parsed.attachments.map((file) => ({ filename: file.filename, content: Buffer.from(file.content) })),
    reconciliation_id: parsed.headers.get(MAIL_RECONCILIATION_ID_HEADER) ?? null,
  };
};

describe('D-348 slice 1 — Forward an email', () => {
  it('forwards the email the owner names, whole: its text under the note, and its invoice', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      await live.firstSync([billEmail('i1', Date.now() - 60_000)], sent);
      const email = { slug: 'work', record_id: mailRecordId('i1') };
      const config = { ...email, to: [ACCOUNTANT], note: 'For the books.' };

      // In the owner's chat a send asks first, and nothing goes until then.
      await expect(run(live, FORWARD, config, CHAT)).resolves.toMatchObject({ awaiting_approval: true });
      expect(sent).toEqual([]);

      const result = await run(live, FORWARD, config, FROM_THE_APP);
      expect(result).toMatchObject({ success: true });
      expect(summaryOf(result)).toMatchObject({
        'Forwarded to': ACCOUNTANT, Subject: 'Fwd: Your Acme Power bill INV-12', Files: 'invoice.pdf', Outcome: 'Forwarded.',
      });
      expect(sent).toHaveLength(1);
      const message = await forwarded(sent[0]!);
      expect(message).toMatchObject({ to: ACCOUNTANT, subject: 'Fwd: Your Acme Power bill INV-12', files: [{ filename: 'invoice.pdf', content: PDF }] });
      expect(message.text.startsWith('For the books.\n\n---------- Forwarded message ----------\n')).toBe(true);
      expect(message.text).toContain('Acme Power');
      expect(message.text).toContain('Subject: Your Acme Power bill INV-12');
      expect(message.text).toContain('Your bill is ready. The invoice is attached.');
      // Run by hand, it proves nothing sent once: the owner asked for each.
      expect(message.reconciliation_id).toBeNull();
    } finally {
      await live.close();
    }
  }, 60_000);

  it('started by a bill, forwards that bill once, and the email back after it went starts nothing (D-348)', async () => {
    const live = await boot();
    try {
      const mailbox: GmailMessage[] = [];
      const sent: GmailSent[] = [];
      await live.firstSync(mailbox, sent);
      await armOnBills(live, FORWARD, { to: [ACCOUNTANT] });
      await live.receive(mailbox, billEmail('i1', Date.now() - 60_000));
      expect(await fires(live, FORWARD)).toEqual(['held']);
      expect(sent).toEqual([]);
      expect(await live.approveHeld(FORWARD)).toBe(1);
      expect(sent).toHaveLength(1);
      const first = await forwarded(sent[0]!);
      expect(first).toMatchObject({ to: ACCOUNTANT, subject: 'Fwd: Your Acme Power bill INV-12', files: [{ filename: 'invoice.pdf', content: PDF }] });
      expect(first.reconciliation_id).toMatch(/^forward:[0-9a-f]{40}$/u);

      // The email goes and comes back (restored from the trash): read here
      // before, by its Message-ID, it is not news, so nothing starts.
      expect(live.collection.collectionRegistry.get('mail', 'work')!.delete(mailRecordId('i1'))).toBe(true);
      await live.receive(mailbox);
      expect(await fires(live, FORWARD)).toEqual(['held']);
      expect(sent).toHaveLength(1);
    } finally {
      await live.close();
    }
  }, 60_000);

  it('an email with no Message-ID back after it went starts it again, and the forward knows it went: it neither asks nor sends', async () => {
    const live = await boot();
    try {
      const mailbox: GmailMessage[] = [];
      const sent: GmailSent[] = [];
      await live.firstSync(mailbox, sent);
      await armOnBills(live, FORWARD, { to: [ACCOUNTANT] });
      await live.receive(mailbox, withoutMessageId(billEmail('i1', Date.now() - 60_000)));
      expect(await live.approveHeld(FORWARD)).toBe(1);
      expect(sent).toHaveLength(1);

      // Nothing knows it again, so back, it is a new bill; the forward is
      // keyed on its record then, which Gmail keeps.
      expect(live.collection.collectionRegistry.get('mail', 'work')!.delete(mailRecordId('i1'))).toBe(true);
      await live.receive(mailbox);
      expect(await fires(live, FORWARD)).toEqual(['held', 'completed']);
      expect(sent).toHaveLength(1);
    } finally {
      await live.close();
    }
  }, 60_000);

  /** The scan flags a file by its name. With the ClamAV packs: `d-417-virus-check-live.test.ts`. */
  it('with Check for viruses first on, scans every file it carries: ⛔ one flagged, and none of the email goes', async () => {
    const live = await boot([scanByName]);
    try {
      const mailbox: GmailMessage[] = [];
      const sent: GmailSent[] = [];
      await live.firstSync(mailbox, sent);
      await armOnBills(live, FORWARD, { to: [ACCOUNTANT], check_viruses: true });
      await live.receive(mailbox, billEmail('i1', Date.now() - 90_000));
      expect(await fires(live, FORWARD)).toEqual(['held']);
      expect(await live.approveHeld(FORWARD)).toBe(1);
      expect(sent).toHaveLength(1);

      await live.receive(mailbox, billEmail('i2', Date.now() - 60_000, { number: 'INV-13', also: { name: 'eicar.pdf', content: PDF } }));
      expect(await fires(live, FORWARD)).toEqual(['held', 'failed']);
      expect(live.automationNotices[0]!.notice.text).toContain('A virus scan flagged eicar.pdf, so nothing was done with it.');
      expect(sent).toHaveLength(1);
    } finally {
      await live.close();
    }
  }, 60_000);

  it('with the check on and no scan installed, an email with no file goes; one with a file does not, and says what to install', async () => {
    const live = await boot();
    try {
      const sent: GmailSent[] = [];
      const plain: GmailMessage = { id: 'p1', at: Date.now() - 90_000, raw: [
        'From: "Acme Power" <billing@acme-power.example>', `To: ${OWNER}`, 'Subject: Office hours', 'Message-ID: <p1@acme-power.example>',
        `Date: ${new Date().toUTCString()}`, 'Content-Type: text/plain; charset=utf-8', '', 'We are closed on Friday.'].join('\r\n') };
      await live.firstSync([plain, billEmail('i1', Date.now() - 60_000)], sent);
      const config = { slug: 'work', to: [ACCOUNTANT], check_viruses: true };
      expect(await run(live, FORWARD, { ...config, record_id: mailRecordId('p1') }, FROM_THE_APP)).toMatchObject({ success: true });
      expect(sent).toHaveLength(1);
      expect(await run(live, FORWARD, { ...config, record_id: mailRecordId('i1') }, FROM_THE_APP)).toMatchObject({ success: false,
        errors: [expect.objectContaining({ code: 'NOT_CONFIGURED', message: expect.stringContaining('no virus scan is installed') })] });
      expect(sent).toHaveLength(1);
    } finally {
      await live.close();
    }
  }, 60_000);
});

describe('D-348 slice 1 — Make a task from an email', () => {
  it('by hand, one task titled with its subject and linked to its conversation; again, nothing added', async () => {
    const live = await boot();
    try {
      await live.firstSync([billEmail('i1', Date.now() - 60_000)]);
      const email = { slug: 'work', record_id: mailRecordId('i1') };
      const made = await run(live, TASK, email, FROM_THE_APP);
      expect(made).toMatchObject({ success: true });
      expect(summaryOf(made)).toMatchObject({ Task: 'Your Acme Power bill INV-12', Outcome: 'Added to your tasks.' });
      const [task] = live.work.listTasks();
      expect(live.work.listTasks()).toHaveLength(1);
      expect(task).toMatchObject({
        title: 'Your Acme Power bill INV-12',
        // The sender as the mail sync stores it: the address.
        body: 'From billing@acme-power.example',
        linked_mail_thread_id: 'i1',
        source_extension_blob: { kind: 'mail', mail_slug: 'work', mail_record_id: email.record_id, authored_by_recipe_id: TASK },
      });

      const again = await run(live, TASK, { ...email, title: 'Pay the power bill' }, FROM_THE_APP);
      expect(summaryOf(again).Outcome).toBe('Already in your tasks: nothing added.');
      expect(live.work.listTasks()).toHaveLength(1);
    } finally {
      await live.close();
    }
  }, 60_000);

  it('started by a bill, asks before it adds one, and an email read again asks nothing more', async () => {
    const live = await boot();
    try {
      const mailbox: GmailMessage[] = [];
      await live.firstSync(mailbox);
      await armOnBills(live, TASK, { title: 'Pay the power bill' });
      // No Message-ID: back after it went, nothing knows it (D-348), so it
      // starts the recipe again, and the task must find its own.
      await live.receive(mailbox, withoutMessageId(billEmail('i1', Date.now() - 60_000)));
      expect(await fires(live, TASK)).toEqual(['held']);
      expect(live.work.listTasks()).toEqual([]);
      expect(await live.approveHeld(TASK)).toBe(1);
      expect(live.work.listTasks()).toEqual([expect.objectContaining({ title: 'Pay the power bill' })]);

      expect(live.collection.collectionRegistry.get('mail', 'work')!.delete(mailRecordId('i1'))).toBe(true);
      await live.receive(mailbox);
      expect(await fires(live, TASK)).toEqual(['held', 'completed']);
      expect(live.work.listTasks()).toHaveLength(1);
    } finally {
      await live.close();
    }
  }, 60_000);
});

/** The `fs` adapter with no live watch, as `d-318-save-to-folder-live.test.ts` connects a folder. */
const foldersWalkedOnce = createAdapterRegistry();
foldersWalkedOnce.register({
  ...fsAdapterFactory,
  probeCaps: (config) => probeFsCaps({ path: String(config.path) }, { probeRealtimeWatch: async () => false }),
});

const connectFolder = async (live: Live): Promise<string> => {
  const root = mkdtempSync(join(tmpdir(), 'd348-save-mail-attachments-'));
  mkdirSync(join(root, 'Receipts'), { recursive: true });
  // The walk knows a folder by the files in it.
  writeFileSync(join(root, 'Receipts', 'march.pdf'), 'an older receipt');
  live.storage.fileStack!.attachWatchedFolders({
    registry: live.collection.collectionRegistry,
    bus: createWarehouseEventBus(),
    gates: {
      get: (slug) => createStorageGate({ quota: 512 * 1024 * 1024, reservePct: 1, surface: `collection:file:${slug}` }),
      release: () => {},
    },
  });
  await handleFileEnroll({ ...live.storage.fileStack!.enrollDeps, adapters: foldersWalkedOnce },
    { slug: 'documents', adapter_type: 'fs', config: { path: root } });
  return root;
};

describe('D-348 slice 1 — Save an email’s files', () => {
  it('saves the file the email came with into the folder the owner named, never over another', async () => {
    const live = await boot();
    let root: string | undefined;
    try {
      await live.firstSync([billEmail('i1', Date.now() - 60_000)]);
      root = await connectFolder(live);
      const config = { slug: 'work', record_id: mailRecordId('i1'), folder: 'Receipts' };
      await vi.waitFor(async () => {
        const saved = await run(live, SAVE, config, FROM_THE_APP);
        expect(saved).toMatchObject({ success: true });
        expect(summaryOf(saved)).toMatchObject({ Saved: '1 of 1', 'Not saved': 'None', 'Not on this server': 0 });
      }, { timeout: 10_000, interval: 200 });
      expect(readFileSync(join(root, 'Receipts', 'invoice.pdf'))).toEqual(PDF);
      expect(readFileSync(join(root, 'Receipts', 'march.pdf'), 'utf8')).toBe('an older receipt');

      // An email no mailbox holds saves nothing, and says why.
      const gone = await run(live, SAVE, { ...config, record_id: mailRecordId('i2') }, FROM_THE_APP);
      expect(gone).toMatchObject({ success: false, errors: [expect.objectContaining({ code: 'MAIL_MESSAGE_GONE' })] });
      expect(JSON.stringify(gone)).toContain('That mailbox holds no such email now');
      expect(readdirSync(join(root, 'Receipts')).sort()).toEqual(['invoice.pdf', 'march.pdf']);
    } finally {
      await live.storage.fileStack!.disposeAll();
      await live.close();
      if (root) rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});

/** D-348 §8.7, ruled 2026-12-20 — an automation whose email is gone by the time it reads it is heard of, as an
 *  armed forward is: the run fails `MAIL_MESSAGE_GONE`, the owner is told once, and the trigger stays on, since
 *  the next email may be there. Before, its `fail_on` stopped it as `not_a_failure`: nothing was saved or made, and
 *  nobody heard. */
describe('D-348 slice 1 — an armed save or task whose email is gone', () => {
  it.each([
    [SAVE, { folder: 'Receipts' }],
    [TASK, { title: 'Pay the power bill' }],
  ] as const)('%s tells the owner and keeps running', async (recipe_id, settings) => {
    const live = await boot();
    try {
      const mailbox: GmailMessage[] = [];
      await live.firstSync(mailbox);
      await armOnBills(live, recipe_id, settings);
      // The owner deletes the bill as it arrives: its fact starts the run, which finds the email gone.
      const stop = live.app.warehouseBus.subscribe('data.mail_fact.**', () => {
        live.collection.collectionRegistry.get('mail', 'work')!.delete(mailRecordId('i1'));
      });
      try {
        await live.receive(mailbox, billEmail('i1', Date.now() - 60_000));
      } finally {
        stop();
      }

      expect(await fires(live, recipe_id)).toEqual(['failed']);
      const [fire] = (await live.fired()).filter((f) => f.recipe_id === recipe_id);
      expect((await live.storage.auditLog!.get(fire!.run_id!))?.errors?.[0]).toMatchObject({ code: 'MAIL_MESSAGE_GONE' });
      expect(live.automationNotices).toHaveLength(1);
      // Named as the app names it, not by its recipe id (the owner, 2026-12-21: "fix it").
      expect(live.automationNotices[0]!.notice.title).toBe(`${foundationRecipe(recipe_id).metadata.name} failed`);
      expect(live.automationNotices[0]!.notice.text).toContain('That mailbox holds no such email now');
      expect(live.triggers.store.list().filter((t) => t.recipe_id === recipe_id).map((t) => t.enabled)).toEqual([true]);
      expect(live.work.listTasks()).toEqual([]);
    } finally {
      await live.close();
    }
  }, 60_000);
});

/** D-348 §8.7, ruled 2026-12-20 — an armed save that kept some of an email's files and not others tells the owner,
 *  once for that run, and keeps running. Before, the run counted as a success and nobody heard: its card listed the
 *  file not saved, for whoever opened it. A run the owner answered is not one of these: they were there. */
describe('D-348 slice 1 — an armed save that keeps some of an email’s files and not others', () => {
  it('tells the owner, links the run that says which, and stays on', async () => {
    const live = await boot();
    let root: string | undefined;
    try {
      const mailbox: GmailMessage[] = [];
      await live.firstSync(mailbox);
      root = await connectFolder(live);
      const receipts = join(root, 'Receipts');
      await armOnBills(live, SAVE, { folder: 'Receipts' });

      // The first bill's save asks, and the owner lets this trigger save without asking from now on.
      await live.receive(mailbox, billEmail('i1', Date.now() - 90_000));
      expect(await fires(live, SAVE)).toEqual(['held']);
      expect(await live.allowHeldForTrigger(SAVE)).toBe(1);
      expect(readFileSync(join(receipts, 'invoice.pdf'))).toEqual(PDF);

      // The next one saves every file without asking, and nobody is told anything.
      const second = Buffer.from('%PDF-1.4 Acme Power invoice INV-13\n');
      await live.receive(mailbox, billEmail('i2', Date.now() - 60_000, { number: 'INV-13', pdf: second }));
      expect(await fires(live, SAVE)).toEqual(['held', 'completed']);
      expect(readFileSync(join(receipts, numberedName('invoice.pdf', 2)))).toEqual(second);
      expect(live.automationNotices).toEqual([]);

      // Every name the third invoice could take is taken, so it is not saved; the statement it came with is.
      for (let n = 3; n <= FILE_SAVE_NAME_TRIES; n++) writeFileSync(join(receipts, numberedName('invoice.pdf', n)), 'taken');
      const statement = Buffer.from('%PDF-1.4 Acme Power statement\n');
      await live.receive(mailbox, billEmail('i3', Date.now() - 30_000, {
        number: 'INV-14', pdf: Buffer.from('%PDF-1.4 Acme Power invoice INV-14\n'),
        also: { name: 'statement.pdf', content: statement },
      }));
      expect(await fires(live, SAVE)).toEqual(['held', 'completed', 'completed']);
      expect(readFileSync(join(receipts, 'statement.pdf'))).toEqual(statement);
      const third = (await live.fired()).filter((f) => f.recipe_id === SAVE).sort((a, b) => a.timestamp - b.timestamp)[2]!;
      expect(live.automationNotices).toEqual([{
        notice: {
          title: 'Save an email\'s files did not save every file',
          text: 'One file could not be saved. The run says which and why. The automation keeps running.',
          link_url: `#logs/${encodeURIComponent(third.run_id!)}`,
        },
        unit: expect.objectContaining({ kind: 'trigger', recipe_id: SAVE }),
      }]);
      expect(live.triggers.store.list().filter((t) => t.recipe_id === SAVE).map((t) => t.enabled)).toEqual([true]);
    } finally {
      await live.storage.fileStack!.disposeAll();
      await live.close();
      if (root) rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
