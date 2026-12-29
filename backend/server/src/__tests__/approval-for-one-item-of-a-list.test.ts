/** A recipe goes through a list, and one yes covers one item: the only one, the last one left or, in a trial, each. The
 *  approval says what it says of the same action outside a list. The owner, 2026-12-26, of "Save an email's files" for one
 *  attachment, which named neither the file nor the folder: "go ahead". Through `handleExecute`, the real store, and the
 *  owner's answers. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RUN_QUESTION_ASK_KIND, type Checkpoint } from '@recued/contracts';
import { registerCalendarCollections } from '../collections/calendar/compose.js';
import { handleExecute } from '../execute-handler.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';
import { CHAT, recipeOf } from './run-question-mail-fixture.js';

const work = (op: string) => `core.work-entity.${op}`;
/** Longer than the preview of a call that the gateway keeps (4 KiB). */
const LETTER = 'The basket comes this Friday. '.repeat(200);
const PAGE = { target: '*://store.example/*', page: '7:ABCDEF0123', ref: '{{item.ref}}' };
/** What a recipe does with an item, and what its approval must say of that item. */
const DOES = {
  'makes a task': { op: work('task.create'), args: { title: 'Call {{item.name}}', body: 'Bring {{item.file}}' }, says: ['Call Ridge#', 'Bring file:#', 'change your data in Recued'] },
  'changes a note': { op: work('note.update'), args: { id: '{{item.note}}', body: 'Ask {{item.name}}' }, says: ['Ask Ridge#'] },
  'moves an event': { op: 'core.data.calendar.update', args: { slug: 'local', source_id: '{{item.event}}', patch: { location: 'Hall {{item.n}}' } }, says: ['Rehearsal #', 'Hall #'] },
  'keeps a contact': { op: 'core.contact.upsert', args: { email: '{{item.email}}', display_name: '{{item.name}}' }, says: ['ridge#@example.org', 'Ridge#'] },
  'saves a file': { op: 'core.storage.file.save-to-folder', args: { file_id: '{{item.file}}', folder: 'Receipts', name: '{{item.name}}.txt' }, says: ['Ridge#.txt', 'file:#', 'Receipts'] },
  'keeps a value': { op: 'core.storage.shared.write', args: { key: 'data.shared.baskets.{{item.ref}}', value: { name: '{{item.name}}' } }, says: ['Ridge#', 'e#'] },
  'clicks on a page': { op: 'core.dom.click', args: PAGE, says: ['On “Baskets” (store.example), this clicks the button “Ship e#”.'] },
  'sends an email': { op: 'core.mail.send', args: { sender_mail_instance: 'work', to: ['{{item.guest}}'], subject: 'For {{item.name}}', body: LETTER },
    says: ['Mia#', 'guest#@example.org', 'For Ridge#', 'The basket comes this Friday.'] },
} as const;
type Does = keyof typeof DOES;

describe('one yes for one item of a list', () => {
  let server: Awaited<ReturnType<typeof composedServer>>;
  let made = 7000;
  /** What was handed to a service or a page. */
  const sent: unknown[] = [];
  const typed: unknown[] = [];
  /** The field on the page is for a password. */
  let secret = false;
  beforeAll(async () => {
    server = await composedServer();
    await server.storage.bootSigningIdentity();
    const config = server.execution.executorConfig as unknown as Record<string, unknown>;
    Object.assign(config.kernelDispatchers as object, {
      mailSend: async ({ to, subject }: { to: unknown; subject: unknown }) => {
        sent.push({ to, subject });
        return { source_id: 's', message_id: '<m@example.org>', sent_at: 1, _id: null, _collection: 'data.mail' };
      },
      fileSaveToFolder: async (args: unknown) => { sent.push(args); return { ok: true, path: 'here' }; },
    });
    config.bridgeDispatcherRef = () => ({ cancel: vi.fn(), canResolve: () => false, dispatch: async ({ action, args }: { action: string; args: { ref?: string; value?: unknown } }) => {
      if (action === 'fill') typed.push(args.value);
      if (action === 'click' || action === 'fill') sent.push({ action, ref: args.ref });
      return { kind: 'completed', bridge_client_token_id: 'b', attempts: 1, result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.3', idempotency_key_seen: false, status: 'ok',
        outputs: { page: PAGE.page, url: 'https://store.example/cart', title: 'Baskets', role: 'button', label: `Ship ${args.ref}`, protected: secret } } };
    } });
    server.execution.executeDeps.listSendCapableMailboxes = () => [{ name: 'work', address: 'desk@example.org', provider: 'IMAP' }] as never;
    await calendar().startAll();
    registerCalendarCollections(calendar(), server.collection.collectionRegistry);
  }, 90_000);
  afterAll(closeComposedServers);

  const calendar = () => server.collection.calendarStack!;
  /** Things to go through, each with a number of its own in all that it holds. */
  const items = (count: number) => Promise.all(Array.from({ length: count }, async () => {
    const n = made += 1, day = Date.UTC(2027, 0, 14, 15);
    const { source_id: event } = await calendar().kernelDispatchers.calendarCreate!({ slug: 'local', calendar_id: 'local',
      event: { calendar_id: 'local', summary: `Rehearsal ${n}`, start_at: day, end_at: day + 3_600_000, timezone: 'UTC', is_all_day: false, status: 'confirmed' } } as never);
    server.execution.executeDeps.contactStore!.upsertManual({ email: `guest${n}@example.org`, name: `Mia${n}` });
    server.storage.workEntityStoreRef!.writeNote({ id: `note-${n}`, source_id: 'recued.note', title: 'About it', body: 'First', created_at: 1, related_contact_ids: [] } as never);
    return { n, event, note: `note-${n}`, name: `Ridge${n}`, email: `ridge${n}@example.org`, guest: `guest${n}@example.org`, file: `file:${n}`, ref: `e${n}` };
  }));
  type Item = Awaited<ReturnType<typeof items>>[number];
  const step = (does: Does, more: object = {}) => ({ id: 'write', op: DOES[does].op, args: DOES[does].args, ...more });
  const through = (rows: unknown[], one: object) => [{ id: 'list', transform: 'default', value: rows }, { ...one, foreach: '{{step.list}}' }];
  const outsideAList = (one: object, item: Item) => [JSON.parse(JSON.stringify(one).replace(/\{\{item\.(\w+)\}\}/gu, (_, key: string) => String(item[key as keyof Item])))];

  /** Runs it from the owner's chat, says yes to all that it asks, and gives what each approval says of its item: # is that
   *  item's number, so that another's shows. */
  const run = async (steps: unknown[], asksFor: readonly Item[], { trial = false, more = {} } = {}) => {
    const recipe = { ...recipeOf(steps, {}), ...more, recipe_id: `list-${made += 1}` };
    server.storage.recipeStore.register(recipe);
    sent.length = 0;
    const deps = server.execution.executeDeps, approvals: Array<{ text: string; plain: string; rows: string; offers: string[] }> = [];
    await handleExecute(deps, { recipe_id: recipe.recipe_id, trigger_source: 'chat', execution_source: CHAT, config: {} }, trial ? { trial: true } : {});
    for (let ask = server.asks()[0]; ask !== undefined && approvals.length < 5; ask = server.asks()[0]) {
      if (ask.handler_kind === RUN_QUESTION_ASK_KIND) { await server.answer(ask, 'run_each_step'); continue; }
      const checkpoint = await deps.checkpointStore!.get(ask.handler_payload.checkpoint_id as string) as Checkpoint;
      const of = asksFor[approvals.length];
      // What the buttons stand for has paragraphs of its own, and is compared apart.
      const said = (text = '') => text.replaceAll(recipe.recipe_id, '(recipe)').replaceAll(String(of?.n), '#').split('\n\n').filter((part) => !part.startsWith('“')).join('\n\n');
      approvals.push({ text: said(ask.message.text), plain: said(ask.message.plain?.text), rows: said(JSON.stringify(deps.heldCallDetails!(checkpoint, 'UTC', CHAT))),
        offers: (ask as unknown as { options: Array<{ id: string }> }).options.map(({ id }) => id) });
      await server.answer(ask, 'approve');
    }
    const [entry] = await server.storage.auditLog!.listByRecipe(recipe.recipe_id, 1);
    return { approvals, sent: asksFor.map((item, index) => JSON.stringify(sent[index] ?? null).replaceAll(String(item.n), '#')), errors: entry?.errors ?? [] };
  };

  describe.each(Object.keys(DOES) as Does[])('a recipe that %s', (does) => {
    let alone: Awaited<ReturnType<typeof run>>;
    beforeAll(async () => {
      const [item] = await items(1) as [Item];
      alone = await run(outsideAList(step(does), item), [item]);
      expect(alone).toMatchObject({ approvals: [{}], errors: [] });
      for (const words of DOES[does].says) expect(alone.approvals[0]!.text).toContain(words);
      // A pass for the page's site is offered outside a list only.
      if (does === 'clicks on a page') alone.approvals[0]!.offers = ['approve', 'allow_kind', 'deny'];
    });

    it('the only item', async () => {
      const rows = await items(1);
      expect(await run(through(rows, step(does)), rows)).toEqual(alone);
    });

    it('the last one left', async () => {
      const [first, last] = await items(2) as [Item, Item];
      expect(await run(through([{ ...first, done: true }, last], step(does, { skip_when: '{{item.done}} equal true' })), [last])).toEqual(alone);
    });

    it('each item of a trial, where each asks for itself', async () => {
      const [item] = await items(1) as [Item], rows = await items(3);
      const once = await run(outsideAList(step(does), item), [item], { trial: true });
      expect(await run(through(rows, step(does)), rows, { trial: true })).toEqual({
        approvals: rows.map(() => ({ ...once.approvals[0], offers: ['approve', 'deny'] })), sent: rows.map(() => once.sent[0]), errors: [] });
    });
  });

  it('what it types into a field for a password is not shown', async () => {
    secret = true;
    try {
      const [item] = await items(1) as [Item];
      const type = { id: 'write', op: 'core.dom.write', args: { ...PAGE, value: 'sesame-{{item.n}}' } };
      const alone = await run(outsideAList(type, item), [item]), only = await run(through([item], type), [item]);
      expect(alone.approvals[0]!.text).toContain('Not shown: the field is for a password');
      expect(only.approvals[0]).toEqual({ ...alone.approvals[0], offers: only.approvals[0]!.offers });
      expect(JSON.stringify([only, alone])).not.toContain('sesame');
    } finally { secret = false; }
  });

  it('two protected fields are shown separately and a yes still types both original texts', async () => {
    secret = true;
    typed.length = 0;
    try {
      const rows = await items(2);
      const type = { id: 'write', op: 'core.dom.write', args: { ...PAGE, value: 'sesame-{{item.n}}' } };
      const { approvals, errors } = await run(through(rows, type), rows);
      expect(errors).toEqual([]);
      expect(approvals).toHaveLength(1);
      for (const shown of [approvals[0]!.text, approvals[0]!.plain, approvals[0]!.rows]) {
        expect(shown).not.toContain('sesame-');
        expect(shown.match(/Not shown/g)).toHaveLength(2);
      }
      expect(typed).toEqual(rows.map(({ n }) => 'sesame-' + n));
    } finally { secret = false; }
  });

  it('before the steps proper, where nobody counts what a yes covers, it does not show one item for several', async () => {
    const rows = await items(2);
    const { approvals } = await run([], rows, { more: { variables: { list: { label: 'List', type: 'json', default: rows } }, auto_run: { interval_ms: 60_000 },
      trigger_steps: [{ ...step('makes a task'), foreach: '{{config.list}}' }] } });
    expect(approvals).toHaveLength(1);
    expect(approvals[0]!.text).not.toContain('Ridge');
  });
});
