/** D-410 part 5b, step 1 — a lead's ask and the owner's answer (`ai-automation/lead.ts`, §7.3). Real SQLite, the real
 *  case store and codec, the owner's real Recued tasks with their dated updates, and a real notification block: the ask
 *  is raised through the block and answered through `submitAnswer`, as Approvals and every channel answer it. Nothing
 *  is stubbed but the mail rows an update reads and the owner's contacts a name is read from, which are data. Through
 *  the composed server, with the contacts its mail fills: `d-410-slice-3-automation-composed.test.ts`.
 *
 *  Each answer is paired with what must not happen: Create the lead makes one task per person (a retried answer, a
 *  second conversation, two answers at once), and never one for a person whose lead is open; a lead the owner finished
 *  or deleted is not reused. Not a lead makes nothing and asks no more in its case. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { workEntityIdFromIdempotencyKey, type CollectionRecord, type IncidentRank } from '@recued/contracts';
import {
  createAskStore, createNotificationBlock, createNotificationSettingsStore, type Channel, type NotificationSettings,
  type PendingAsk,
} from '@recued/notification';
import { createAiAutomationStore } from '../ai-automation/ai-automation-store.js';
import type { AiAutomationLeadAsk } from '../ai-automation/ai-automation-service.js';
import {
  AI_AUTOMATION_LEAD_ASK_KIND, AI_AUTOMATION_LEAD_OPTIONS, AI_AUTOMATION_LEAD_TASK_KIND, aiAutomationLeadAskMessage,
  aiAutomationLeadName, aiAutomationLeadTask, createAiAutomationLeads,
} from '../ai-automation/lead.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { ensureChatSchema } from '../storage/chat-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createTaskUpdates } from '../work-entity-task-updates.js';

const T0 = 1_800_000_000_000;
const MAILBOX = 'work';
const INCARNATION = 'inc-1';

const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const rig = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  ensureChatSchema(db);
  ensureWorkEntitySchema(db);
  let at = T0;
  const now = () => at;
  let unlocked = true;
  const store = createAiAutomationStore(db, createPreapprovalCodec(() => (unlocked ? new Uint8Array(32).fill(7) : null)), now);
  const work = createWorkEntityStore(db);
  autoRegisterRecuedBuiltinSources(work);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now });
  // The stored emails each case's messages are, by record id.
  const mail = new Map<string, CollectionRecord>();
  const getMail = (slug: string, id: string): CollectionRecord | null => (slug === MAILBOX ? mail.get(id) ?? null : null);
  const updates = createTaskUpdates({ db, work, getMail, getIncarnation: (slug) => (slug === MAILBOX ? INCARNATION : null), now });
  const ui: Channel = { name: 'ui', capability: 'inline', owns_llm_egress: true,
    deliverAsk: async () => {}, deliverNotify: async () => {}, closeAsk: async () => {} };
  const block = createNotificationBlock({
    askStore: createAskStore(createSQLiteCollection<PendingAsk>(db, 'pending_asks')), channels: [ui], now,
    settingsStore: createNotificationSettingsStore(createSQLiteCollection<NotificationSettings>(db, 'notification_settings')),
  });
  const log: Array<[string, Record<string, unknown> | undefined]> = [];
  // The owner's contacts, by address: what a person is named.
  const contacts = new Map<string, string>();
  // How long a task takes to make before the store has it: none, unless a test says (as a slower source's would).
  let createTakes = 0;
  const leads = createAiAutomationLeads({
    db, store, block, readTask: (id) => work.readTask(id),
    createTask: async (input) => {
      if (createTakes > 0) await new Promise((resolve) => setTimeout(resolve, createTakes));
      return dispatchers.taskCreate(input);
    },
    addTaskUpdate: (input) => updates.add(input),
    mailRow: (ref) => getMail(ref.slug, ref.record_id), mailboxIncarnation: () => INCARNATION, now,
    contactName: (address) => contacts.get(address),
    log: (message, detail) => { log.push([message, detail]); },
  });
  leads.register();
  let mails = 0;
  /** A case of `sender`'s in its own thread, its email stored, a lead by the owner's default (the need and the scope)
   *  read from mail that passed its sender check. */
  const leadCase = async (input: {
    readonly sender: string; readonly read?: Record<string, string>; readonly thread?: string;
  }): Promise<string> => {
    const thread = input.thread ?? `t${mails + 1}`;
    const { case: held } = store.claimSync({ thread_key: `thread:${thread}`, dish_id: 'dsh_sales', sender: input.sender, slug: MAILBOX, thread_id: thread });
    store.switchPlaybook(held.case_id, 'sales');
    mails += 1;
    const record_id = `mail-${mails}`;
    mail.set(record_id, {
      record_id, source_id: `src-${mails}`, received_at: at, hot_fields: { from: input.sender, subject: `Thread ${thread}` },
    } as unknown as CollectionRecord);
    store.enqueue({ dish_id: 'dsh_sales', slug: MAILBOX, record_id, case_id: held.case_id });
    const read = input.read ?? { need: 'oak desks', scope: '20 units' };
    await store.rate(held.case_id, { rank: 'normal', rated: 'normal', forged: false, variables: read });
    const stepped = store.step(held.case_id, { kind: 'message', at, read, authenticated: true });
    expect(stepped?.lead).toBe(true);
    return held.case_id;
  };
  const askOf = (case_id: string, extra: Partial<AiAutomationLeadAsk> = {}): AiAutomationLeadAsk => ({
    case_id, dish_id: 'dsh_sales', chat_session_id: 'chat-1', title: 'Oak desks', rank: 'normal' as IncidentRank,
    sender: store.caseById(case_id) !== null ? 'buyer@example.com' : 'nobody@example.com',
    variables: { need: 'oak desks', scope: '20 units' }, because: 'a lead', ...extra,
  });
  /** Raise the ask through the block, and answer it there, as Approvals does. */
  const askAndAnswer = async (lead: AiAutomationLeadAsk, option: string): Promise<PendingAsk> => {
    await leads.ask(lead);
    const asks = (await block.listOpenAsks()).filter((ask) => ask.handler_payload.case_id === lead.case_id);
    expect(asks).toHaveLength(1);
    await block.submitAnswer({ ask_id: asks[0]!.ask_id, via: 'ui', option });
    return asks[0]!;
  };
  /** The case's next answer step fails, once: as when the disk fills after the answer made its task. The block runs a
   *  handler that failed again at boot. */
  const failNextLeadStep = () => {
    const step = store.step;
    let failed = false;
    store.step = (id, event, settings) => {
      if (!failed && event.kind === 'lead_answer') {
        failed = true;
        throw new Error('disk full');
      }
      return step(id, event, settings);
    };
  };
  const leadTasks = () => (db.prepare(`SELECT id, title, body, done, deleted_at FROM data_task
    WHERE json_extract(source_extension_blob,'$.kind')=? ORDER BY created_at, id`).all(AI_AUTOMATION_LEAD_TASK_KIND)) as
    Array<{ id: string; title: string; body: string; done: number; deleted_at: number | null }>;
  return {
    db, store, work, dispatchers, updates, block, leads, log, mail, contacts, leadCase, askOf, askAndAnswer, leadTasks,
    failNextLeadStep, createTakes: (ms: number) => { createTakes = ms; },
    lock: () => { unlocked = false; }, unlock: () => { unlocked = true; },
    clock: (ms: number) => { at = ms; },
  };
};

describe('D-410 part 5b — the lead\'s ask: its words (§7.3)', () => {
  /** A task in Recued, the person having no open lead. */
  const NO_LEAD = { kind: 'task', open: null } as const;
  const ask: AiAutomationLeadAsk = {
    case_id: 'case_1', dish_id: 'dsh_sales', chat_session_id: 'chat-1', title: 'Oak desks', rank: 'normal',
    sender: 'ana@acme.example',
    variables: { budget: 'about $5k', off_terms: false, need: 'oak desks', scope: '20 units', timeframe: 'by March' },
    because: 'a lead',
  };

  it('reads who and the lead\'s line first, then how the case stands, then what Create the lead does', () => {
    expect(aiAutomationLeadAskMessage(ask, NO_LEAD, 'Ana Ruiz')).toEqual({
      title: 'AI automation: a new lead',
      text: 'Ana Ruiz: oak desks, 20 units, by March, about $5k.\n'
        + '“Oak desks” is a lead, read from mail that passed its sender check. The automation keeps answering from your '
        + 'notes; take the case over in its Chat to answer it yourself.\n'
        + 'Create the lead makes a task in Recued for Ana Ruiz.',
    });
  });

  it('off the listed terms says the case is the owner\'s now; held already, that it is theirs', () => {
    expect(aiAutomationLeadAskMessage({ ...ask, handed_over: 'now' }, NO_LEAD, 'Ana Ruiz').text.split('\n')[1]).toBe(
      '“Oak desks” is a lead, read from mail that passed its sender check. It asks for terms your notes do not offer, so '
      + 'the case is yours now: the automation only drafts in it until you hand it back.');
    expect(aiAutomationLeadAskMessage({ ...ask, handed_over: 'already' }, NO_LEAD, 'Ana Ruiz').text.split('\n')[1]).toBe(
      '“Oak desks” is a lead, read from mail that passed its sender check. The case is yours: the automation only drafts '
      + 'in it.');
    // Only on the listed terms does it say the automation keeps answering.
    for (const handed_over of ['now', 'already'] as const) {
      expect(aiAutomationLeadAskMessage({ ...ask, handed_over }, NO_LEAD).text).not.toMatch(/keeps answering/u);
    }
  });

  it('a person the owner\'s contacts name nobody for is not named by their address; an open lead is said', () => {
    const text = aiAutomationLeadAskMessage(ask, { kind: 'task', open: { id: 'task-1', title: 'Lead: Ana Ruiz' } }).text;
    expect(text).toBe('“Oak desks” is a lead: oak desks, 20 units, by March, about $5k.\n'
      + 'Read from mail that passed its sender check. The automation keeps answering from your notes; take the case over '
      + 'in its Chat to answer it yourself.\n'
      + 'They have an open lead already, the task “Lead: Ana Ruiz”: Create the lead adds this conversation to it.');
    expect(text).not.toContain('ana@acme.example');
  });

  it('a contact\'s name, as a lead reads it: on one line and bounded; none when it says no more than the address', () => {
    const address = 'ana.ruiz@acme.example';
    expect(aiAutomationLeadName('  Ana \n  Ruiz ', address)).toBe('Ana Ruiz');
    expect(aiAutomationLeadName('x'.repeat(130), address)).toBe('x'.repeat(120));
    // What a contact made from mail is named until someone names them: the address's first part.
    for (const none of [undefined, null, '', '   ', 'ana@acme.example', 'Ana <ana@acme.example>', 'ana.ruiz', 'Ana.Ruiz']) {
      expect(aiAutomationLeadName(none, address)).toBeUndefined();
    }
    expect(aiAutomationLeadName('ana', address)).toBe('ana');
  });

  it('a lead\'s task: who, what was read in the owner\'s words, the address, and the conversation', () => {
    expect(aiAutomationLeadTask({ details: { sender: 'ana@acme.example', variables: ask.variables }, name: 'Ana Ruiz', title: 'Oak desks' }))
      .toEqual({
        title: 'Lead: Ana Ruiz',
        body: 'What they want: oak desks\nHow many or how much: 20 units\nWhen they want it: by March\n'
          + 'Their budget: about $5k\nEmail: ana@acme.example\nFrom “Oak desks”, a conversation your AI automation worked.',
      });
    // Unnamed: by address; a reading that is not the lead's, or empty, is left out.
    expect(aiAutomationLeadTask({ details: { sender: 'ana@acme.example', variables: { need: ' oak desks ', scope: '  ', problem: 'x' } } }))
      .toEqual({ title: 'Lead: ana@acme.example', body: 'What they want: oak desks\nEmail: ana@acme.example' });
  });
});

describe('D-410 part 5b — the ask raised and answered through the owner\'s asks', () => {
  it('raises one ask with the two answers, under its kind, naming only its case', async () => {
    const t = rig();
    // A contact named by its address's first part, as one made from mail is: named nobody.
    t.contacts.set('buyer@example.com', 'buyer');
    const case_id = await t.leadCase({ sender: 'buyer@example.com' });
    await t.leads.ask(t.askOf(case_id));
    const [raised, ...more] = await t.block.listOpenAsks();
    expect(more).toEqual([]);
    expect(raised).toMatchObject({
      handler_kind: AI_AUTOMATION_LEAD_ASK_KIND, handler_payload: { case_id, title: 'Oak desks' },
      options: AI_AUTOMATION_LEAD_OPTIONS, message: { title: 'AI automation: a new lead' },
    });
    // Named nobody: by the conversation, never by address.
    expect(raised!.message.text.split('\n')[0]).toBe('“Oak desks” is a lead: oak desks, 20 units.');
    expect(raised!.message.text).not.toContain('buyer@example.com');
    expect(AI_AUTOMATION_LEAD_OPTIONS.map((option) => option.label)).toEqual(['Create the lead', 'Not a lead']);
  });

  it('Create the lead makes a task in Recued for the case\'s sender, named as the owner\'s contacts name them, and the case keeps it', async () => {
    const t = rig();
    t.contacts.set('buyer@example.com', 'Bea Cole');
    const case_id = await t.leadCase({ sender: 'buyer@example.com' });
    await t.askAndAnswer(t.askOf(case_id), 'create_lead');
    const [task, ...more] = t.leadTasks();
    expect(more).toEqual([]);
    expect(task).toMatchObject({
      title: 'Lead: Bea Cole', done: 0, deleted_at: null,
      body: 'What they want: oak desks\nHow many or how much: 20 units\nEmail: buyer@example.com\n'
        + 'From “Oak desks”, a conversation your AI automation worked.',
    });
    // Keyed by its case: the id its key makes.
    const key = `ai-automation-lead:${case_id}`.replaceAll('_', '-');
    expect(task!.id).toBe(workEntityIdFromIdempotencyKey('task', key));
    expect(t.work.readTask(task!.id)?.source_extension_blob).toEqual({
      kind: AI_AUTOMATION_LEAD_TASK_KIND, person: t.store.caseById(case_id)!.sender_key, case_id, automation_id: 'dsh_sales',
      recued_task_idempotency_key: key,
    });
    expect(t.store.caseById(case_id)!.life).toMatchObject({ state: 'qualified', lead: 'created', lead_task_id: task!.id });
    // The block keeps the answer, and the ask is closed.
    expect(await t.block.listOpenAsks()).toEqual([]);
  });

  it('an answer dispatched again makes its task once', async () => {
    const t = rig();
    const case_id = await t.leadCase({ sender: 'buyer@example.com' });
    await t.leads.answer({ case_id, title: 'Oak desks' }, 'create_lead');
    await t.leads.answer({ case_id, title: 'Oak desks' }, 'create_lead');
    expect(t.leadTasks()).toHaveLength(1);
    // Nothing joined its own lead: the task holds no update.
    expect(t.updates.read(t.work.readTask(t.leadTasks()[0]!.id)!)?.entries).toEqual([]);
  });

  it('a person\'s second conversation joins their open lead: its email is a dated update on it, and no second task', async () => {
    const t = rig();
    const first = await t.leadCase({ sender: 'buyer@example.com' });
    await t.askAndAnswer(t.askOf(first), 'create_lead');
    const [lead] = t.leadTasks();
    t.clock(T0 + 60_000);
    const second = await t.leadCase({ sender: 'BUYER@example.com', read: { need: 'oak chairs', scope: '40' } });
    // Its ask says so before the owner answers.
    expect(t.leads.openLeadOf(t.store.caseById(second)!.sender_key)).toEqual({ id: lead!.id, title: lead!.title });
    const asked = await t.askAndAnswer(t.askOf(second, { title: 'Chairs too' }), 'create_lead');
    expect(asked.message.text).toContain(`an open lead already, the task “${lead!.title}”`);
    expect(t.leadTasks()).toHaveLength(1);
    expect(t.store.caseById(second)!.life).toMatchObject({ lead: 'created', lead_task_id: lead!.id });
    const entries = t.updates.read(t.work.readTask(lead!.id)!)!.entries;
    expect(entries).toEqual([expect.objectContaining({
      note: '“Chairs too”: oak chairs, 40', email: expect.objectContaining({ subject: 'Thread t2' }),
    })]);
    // A third conversation, whose answer joined the lead and failed before its case kept it, dispatched again: its
    // update is added once.
    t.clock(T0 + 120_000);
    const third = await t.leadCase({ sender: 'buyer@example.com', read: { need: 'oak tables', scope: '2' } });
    t.failNextLeadStep();
    await expect(t.leads.answer({ case_id: third, title: 'Tables' }, 'create_lead')).rejects.toThrow('disk full');
    await t.leads.answer({ case_id: third, title: 'Tables' }, 'create_lead');
    expect(t.updates.read(t.work.readTask(lead!.id)!)!.entries.map((entry) => entry.note))
      .toEqual(['“Tables”: oak tables, 2', '“Chairs too”: oak chairs, 40']);
    expect(t.store.caseById(third)!.life).toMatchObject({ lead: 'created', lead_task_id: lead!.id });
    expect(t.leadTasks()).toHaveLength(1);
  });

  it('a lead the owner finished or deleted is not reused: the next conversation makes a new one', async () => {
    const t = rig();
    const first = await t.leadCase({ sender: 'buyer@example.com' });
    await t.leads.answer({ case_id: first }, 'create_lead');
    const [done] = t.leadTasks();
    await t.dispatchers.taskMarkDone({ id: done!.id, done: true, completed_at: T0 });
    const second = await t.leadCase({ sender: 'buyer@example.com' });
    expect(t.leads.openLeadOf(t.store.caseById(second)!.sender_key)).toBeNull();
    await t.leads.answer({ case_id: second }, 'create_lead');
    const made = t.leadTasks().filter((task) => task.id !== done!.id);
    expect(made).toHaveLength(1);
    expect(t.store.caseById(second)!.life).toMatchObject({ lead_task_id: made[0]!.id });
    await t.dispatchers.taskDelete({ id: made[0]!.id });
    const third = await t.leadCase({ sender: 'buyer@example.com' });
    await t.leads.answer({ case_id: third }, 'create_lead');
    expect(t.leadTasks().filter((task) => task.deleted_at === null && task.done === 0)).toHaveLength(1);
    expect(t.store.caseById(third)!.life.lead_task_id).not.toBe(made[0]!.id);
  });

  it('an answer its case kept, dispatched again, does nothing: though the owner put its task in the trash, or emptied it', async () => {
    for (const tombstone of [true, false]) {
      const t = rig();
      const case_id = await t.leadCase({ sender: 'buyer@example.com' });
      await t.leads.answer({ case_id }, 'create_lead');
      const [made] = t.leadTasks();
      await t.dispatchers.taskDelete({ id: made!.id, tombstone });
      await t.leads.answer({ case_id }, 'create_lead');
      await t.leads.answer({ case_id }, 'not_a_lead');
      expect(t.leadTasks().filter((task) => task.deleted_at === null)).toEqual([]);
      expect(t.store.caseById(case_id)!.life).toMatchObject({ lead: 'created', lead_task_id: made!.id });
    }
  });

  it('an answer that made its task and failed before its case kept it, dispatched again: its task, once; trashed, none', async () => {
    for (const trashed of [false, true]) {
      const t = rig();
      const case_id = await t.leadCase({ sender: 'buyer@example.com' });
      t.failNextLeadStep();
      await expect(t.leads.answer({ case_id }, 'create_lead')).rejects.toThrow('disk full');
      const [made] = t.leadTasks();
      expect(t.store.caseById(case_id)!.life.lead).toBeUndefined();
      if (trashed) await t.dispatchers.taskDelete({ id: made!.id, tombstone: true });
      await t.leads.answer({ case_id }, 'create_lead');
      expect(t.leadTasks()).toHaveLength(1);
      if (trashed) {
        expect(t.store.caseById(case_id)!.life.lead).toBeUndefined();
        expect(t.log.map(([message]) => message)).toContain('ai automation lead removed by the owner');
      } else {
        expect(t.store.caseById(case_id)!.life).toMatchObject({ lead: 'created', lead_task_id: made!.id });
        // Its own task, not a lead it joined: no update on it.
        expect(t.updates.read(t.work.readTask(made!.id)!)?.entries).toEqual([]);
      }
    }
  });

  it('one person\'s lead is theirs alone: another sender gets their own', async () => {
    const t = rig();
    const ana = await t.leadCase({ sender: 'ana@example.com' });
    const bea = await t.leadCase({ sender: 'bea@example.com' });
    await t.leads.answer({ case_id: ana }, 'create_lead');
    await t.leads.answer({ case_id: bea }, 'create_lead');
    expect(t.leadTasks().map((task) => task.title).sort()).toEqual(['Lead: ana@example.com', 'Lead: bea@example.com']);
    expect(t.store.caseById(ana)!.life.lead_task_id).not.toBe(t.store.caseById(bea)!.life.lead_task_id);
  });

  it('two answers about one person at once make one lead, though making a task takes its time', async () => {
    const t = rig();
    const one = await t.leadCase({ sender: 'buyer@example.com' });
    const two = await t.leadCase({ sender: 'buyer@example.com' });
    // While the first answer's task is being made, the second finds no open lead unless it waits its turn.
    t.createTakes(25);
    await Promise.all([t.leads.answer({ case_id: one }, 'create_lead'), t.leads.answer({ case_id: two }, 'create_lead')]);
    const tasks = t.leadTasks();
    expect(tasks).toHaveLength(1);
    expect([t.store.caseById(one)!.life.lead_task_id, t.store.caseById(two)!.life.lead_task_id]).toEqual([tasks[0]!.id, tasks[0]!.id]);
  });

  it('Not a lead makes nothing, and the case is asking again and not asked twice', async () => {
    const t = rig();
    const case_id = await t.leadCase({ sender: 'buyer@example.com' });
    await t.askAndAnswer(t.askOf(case_id), 'not_a_lead');
    expect(t.leadTasks()).toEqual([]);
    expect(t.store.caseById(case_id)!.life).toMatchObject({ state: 'inquiring', lead: 'not_a_lead' });
    const later = t.store.step(case_id, { kind: 'message', at: T0 + 1, read: { budget: '$5k' }, authenticated: true });
    expect(later?.lead).toBeUndefined();
  });

  it('an answer for a case that is gone, or that is not one of the two, does nothing', async () => {
    const t = rig();
    const case_id = await t.leadCase({ sender: 'buyer@example.com' });
    await t.leads.answer({ case_id: 'case_gone' }, 'create_lead');
    await t.leads.answer({ case_id }, 'take_over');
    await t.leads.answer({}, 'create_lead');
    expect(t.leadTasks()).toEqual([]);
    expect(t.store.caseById(case_id)!.life.lead).toBeUndefined();
    expect(t.log.map(([message]) => message)).toEqual(['ai automation lead answered for a case that is gone']);
  });

  it('while the vault is locked the answer makes nothing and fails, so the block runs it again; unlocked, it makes the lead', async () => {
    const t = rig();
    const case_id = await t.leadCase({ sender: 'buyer@example.com' });
    t.lock();
    await expect(t.leads.answer({ case_id }, 'create_lead')).rejects.toThrow();
    expect(t.leadTasks()).toEqual([]);
    expect(t.store.caseById(case_id)!.life.lead).toBeUndefined();
    t.unlock();
    await t.leads.answer({ case_id }, 'create_lead');
    expect(t.leadTasks()).toHaveLength(1);
  });
});
