/** D-420 §10 — "Always, for this recipe" given before anyone has run it: on a contract's page, and once for everyone after an
 *  update. The people are a made-up shop's, each with a key at the server's own door; what the owner is asked, and what then
 *  runs without asking, is read from the server itself (`compose-approval-ahead.ts`, as it serves). */
import { approvalAheadNotes } from '@recued/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { standingApprovals } from '../approval-ahead.js';
import { closeComposedServers } from './helpers/composed-server.js';
import { REPAIR_DESK, repairDesk, staffList } from './helpers/made-up-shop.js';
import { closeShopFloors, shopFloor } from './helpers/shop-floor.js';

const DESK = ['set-up-phone', 'who-am-i', 'see-jobs', 'take-in-job', 'price-job', 'move-job', 'correct-job'];
const WORKSHOP = ['set-up-phone', 'see-jobs', 'check-job', 'move-job'];
const UPDATE = 'preapprovals_after_update';

type Floor = Awaited<ReturnType<typeof shopFloor>>;
type Member = Awaited<ReturnType<Floor['member']>>;
let shop: Floor;
beforeAll(async () => { shop = await shopFloor([staffList, repairDesk]); }, 60_000);
afterAll(async () => { await closeShopFloors(); await closeComposedServers(); });

const idsOf = (member: Member): string[] => shop.approvalAhead.list(member.contract_id).recipes.map((one) => one.recipe_id).sort();
const allowAll = (member: Member): string[] => shop.approvalAhead.allow(member.contract_id, shop.approvalAhead.list(member.contract_id).recipes);
const askAfterUpdate = () => shop.asks().filter((ask) => ask.handler_kind === UPDATE);
const runAsks = () => shop.asks().filter((ask) => ask.handler_kind === 'run_question');
/** Until what is started and not waited for (the question after an update, a waiting run let go) has happened. */
const until = async (what: string, happened: () => boolean | Promise<boolean>): Promise<void> => {
  for (let tries = 0; tries < 800; tries += 1) { if (await happened()) return; await new Promise((next) => setTimeout(next, 25)); }
  throw new Error(`never: ${what}`);
};
/** A moment for something that must not happen. */
const settled = () => new Promise((next) => setTimeout(next, 150));
/** A phone that is set up and may do all of its work without asking. */
const working = async (name: string, recipes: readonly string[]): Promise<Member> => {
  const member = await shop.member(name, recipes);
  allowAll(member);
  expect((await member.call('set-up-phone', { name })).errors).toEqual([]);
  return member;
};
const takeIn = async (member: Member, id: string): Promise<void> => { expect((await member.call('take-in-job', { id, what: 'A bike whose brakes squeal' })).errors).toEqual([]); };
const move = (member: Member, id: string, stage: string) => member.call('move-job', { id, stage });
const stageOf = (id: string): unknown => shop.storage.recordsStore!.ownerGet(REPAIR_DESK, 'job', id)?.stage;
/** What the owner's log holds of one kind of decision, newest first. */
const activity = (action: string): Array<{ target: string; detail: any }> => (shop.storage.db.prepare('SELECT data FROM audit_activities').all() as Array<{ data: string }>)
  .map((row) => JSON.parse(row.data) as { action: string; target: string; detail: string; timestamp: number }).filter((row) => row.action === action)
  .sort((a, b) => b.timestamp - a.timestamp).map((row) => ({ target: row.target, detail: JSON.parse(row.detail) }));
/** A recipe changed by a door that asks nobody, as a start's own update of Recued's packs is, or a repair. */
const changeQuietly = (recipe_id: string, change: (recipe: any) => void = () => {}): void => {
  const recipe = structuredClone(shop.storage.recipeStore.get(recipe_id)!);
  change(recipe);
  shop.storage.recipeStore.save({ ...recipe, version: recipe.version + 1 }, 'recued-core', 'pair-sync', Date.now(), shop.storage.recipeStore.getStored(recipe_id)!.pack_slug!);
};
/** A later release of the desk's pack, in which a price also changes the job. */
const touchesJob = { 'price-job': (recipe: any) => {
  recipe.steps.push({ id: 'touched', op: 'recued-core.repair-desk.job.update', args: { id: '{{step.job.record.id}}', expected_version: 1,
    expected_revision: '{{step.job.record._record.revision}}', set: { stage: 'priced' }, unset: [] } });
} };

describe('on a contract’s page', () => {
  it('shows what each first run would ask, and nothing for a recipe that only reads', async () => {
    const anna = await shop.member('Anna', DESK);
    const { name, recipes } = shop.approvalAhead.list(anna.contract_id);
    expect(name).toBe('Anna');
    expect(recipes.map((one) => one.question.recipe_name)).toEqual(['Correct a job', 'Move a job', 'Put a price on a job', 'Set up this phone', 'Take in a job']);
    // The same question as the run's own, read from the run that is held on it.
    const held = await anna.call('set-up-phone', { name: 'Anna' });
    expect(held.asked).toBe(true);
    const [ask] = runAsks();
    const { run_question } = (await shop.execution.executeDeps.checkpointStore!.get(ask!.handler_payload.checkpoint_id as string))!;
    const { unseen: _unseen, calls: _calls, ...real } = run_question!.question;
    expect(recipes.find((one) => one.recipe_id === 'set-up-phone')!.question).toEqual(real);
    expect(real.covers.map((one) => one.label)).toEqual(['Put a person on the list', 'Write down who did it']);
    await shop.answer(ask!, 'run_no');
  });

  it('⛔ allowed there, a day of work asks nothing', async () => {
    const before = shop.asks().length;
    const mary = await shop.member('Mary', DESK);
    expect(allowAll(mary)).toHaveLength(5);
    expect(idsOf(mary)).toEqual([]);
    expect((await mary.call('set-up-phone', { name: 'Mary' })).ok).toBe(true);
    await takeIn(mary, 'ahead');
    expect((await move(mary, 'ahead', 'checked')).errors).toEqual([]);
    expect(stageOf('ahead')).toBe('checked');
    expect(await mary.call('price-job', { id: 'ahead', amount: '40' })).toMatchObject({ asked: false, ok: true });
    expect(shop.asks()).toHaveLength(before);
    // The ordinary standing permission, the one "Stop allowing" ends, and written down as the owner's decision.
    const rows = shop.storage.triggerPreapprovalStore.listCallers().filter((row) => row.caller.kind === 'ai_app' && row.caller.contract_id === mary.contract_id);
    expect(rows).toHaveLength(5);
    expect(rows.find((row) => row.recipe_id === 'take-in-job')).toMatchObject({ uses: 2 });
    await until('the decision is written down', () => activity('allowed_ahead').length > 0);
    expect(activity('allowed_ahead')[0]).toMatchObject({ target: mary.contract_id,
      detail: { by: 'contract_page', recipes: expect.arrayContaining([expect.objectContaining({ recipe_id: 'move-job' })]) } });
    shop.execution.executeDeps.stopAllowing!({ caller: { kind: 'ai_app', contract_id: mary.contract_id }, recipe_id: 'move-job', by: 'owner_app' });
    expect(idsOf(mary)).toEqual(['move-job']);
    expect((await move(mary, 'ahead', 'new')).asked).toBe(true);
    await shop.answer(runAsks()[0]!, 'run_no');
  });

  it('allows the ones that were ticked, and no others', async () => {
    const eva = await shop.member('Eva', WORKSHOP);
    expect(idsOf(eva)).toEqual(['check-job', 'move-job', 'set-up-phone']);
    const ticked = shop.approvalAhead.list(eva.contract_id).recipes.find((one) => one.recipe_id === 'move-job')!;
    expect(shop.approvalAhead.allow(eva.contract_id, [ticked])).toEqual(['move-job']);
    // Allowed a second time from a page that had not read again: nothing more to give, and no error.
    expect(shop.approvalAhead.allow(eva.contract_id, [ticked])).toEqual([]);
    expect(idsOf(eva)).toEqual(['check-job', 'set-up-phone']);
  });

  it('⛔ gives nothing at all when one of them is not as it was read', async () => {
    const leo = await shop.member('Leo', WORKSHOP);
    const read = shop.approvalAhead.list(leo.contract_id).recipes;
    expect(() => shop.approvalAhead.allow(leo.contract_id, [...read.slice(1), { ...read[0]!, review_id: 'what an earlier version did' }])).toThrow(/has changed since you read it/u);
    shop.turnOn(leo.contract_id, ['check-job'], false);
    expect(() => shop.approvalAhead.allow(leo.contract_id, read)).toThrow(/is not turned on for this contract any more/u);
    expect(idsOf(leo)).toEqual(['move-job', 'set-up-phone']);
  });

  it('⛔ names a switch a recipe needs and finds off, which a yes does not turn on', async () => {
    const kim = await shop.member('Kim', ['set-up-phone', 'email-customer']), read = () => shop.approvalAhead.list(kim.contract_id).recipes;
    const [email, setUp] = read();
    expect([email!.recipe_id, email!.question.switches_off]).toEqual(['email-customer', ['data.mail']]);
    expect(approvalAheadNotes(email!.question)).toEqual(['“Your mail” is off for this contract, so a step that needs it is refused. Turn it on under the recipe.']);
    expect(setUp!.question).not.toHaveProperty('switches_off');
    shop.turn(kim.contract_id, 'data.mail', true);
    expect(read()[0]!.question).not.toHaveProperty('switches_off');
    // What was read before the switch was turned on is still what a yes is for.
    expect(shop.approvalAhead.allow(kim.contract_id, [email!])).toEqual(['email-customer']);
    expect(shop.approvalAhead.list(kim.contract_id).recipes.map((one) => one.recipe_id)).toEqual(['set-up-phone']);
  });

  it('has nothing to offer for a contract that has ended, or whose keys have a list of their own', async () => {
    const definitions = shop.execution.contractDefinitionStore!;
    const old = definitions.mint({ minted_by: 'owner', display_name: 'Old app', scope: {} });
    expect(shop.approvalAhead.list(old.contract_id).recipes).toEqual([]);
    definitions.revoke(old.contract_id, 'test');
    expect(() => shop.approvalAhead.list(old.contract_id)).toThrow(/is not there any more/u);
    expect(() => shop.approvalAhead.list('nobody')).toThrow(/is not there any more/u);
  });

  it('lets a run go on that was already waiting for the same yes', async () => {
    const tom = await shop.member('Tom', WORKSHOP);
    const held = await tom.call('set-up-phone', { name: 'Tom' });
    expect(held.asked).toBe(true);
    const other = await shop.member('Uma', WORKSHOP);
    const others = await other.call('set-up-phone', { name: 'Uma' });
    allowAll(tom);
    await until('Tom’s own run finishes', async () => (await tom.follow(held.action_ref!)).ok);
    // Somebody else's question is still theirs.
    expect((await other.follow(others.action_ref!)).ok).toBe(false);
    expect(runAsks()).toHaveLength(1);
    await shop.answer(runAsks()[0]!, 'run_no');
  });

  it('⛔ leaves a run waiting while the owner’s pause holds', async () => {
    const vic = await shop.member('Vic', WORKSHOP);
    expect((await vic.call('set-up-phone', { name: 'Vic' })).asked).toBe(true);
    shop.app.serverState!.setPaused(true);
    try { allowAll(vic); await settled(); } finally { shop.app.serverState!.setPaused(false); }
    expect(runAsks()).toHaveLength(1);
    await shop.answer(runAsks()[0]!, 'run_no');
  });

  it('⛔ a recipe turned off and on again asks first', async () => {
    const ines = await working('Ines', WORKSHOP);
    const stops = activity('stop_allowing').length;
    shop.turnOn(ines.contract_id, ['move-job', 'see-jobs'], false);
    shop.turnOn(ines.contract_id, ['move-job', 'see-jobs']);
    expect(idsOf(ines)).toEqual(['move-job']);
    // Written down once: the one that only reads had nothing to end.
    await settled();
    expect(activity('stop_allowing')).toHaveLength(stops + 1);
    expect(activity('stop_allowing')[0]!.detail).toMatchObject({ by: 'recipe_off', ended: { preapprovals: 1 } });
  });
});

describe('after an update', () => {
  let anna: Member, ben: Member;
  beforeAll(async () => {
    // The people above ran what they were allowed: gone, so the shop is Anna and Ben.
    for (const row of shop.storage.triggerPreapprovalStore.listCallers()) if (row.revoked_at === undefined) shop.storage.triggerPreapprovalStore.revokeCaller(row.id, Date.now());
    anna = await working('Anna', DESK); ben = await working('Ben', WORKSHOP);
    await takeIn(anna, 'day');
  });

  it('⛔ one question for everyone, and the next day asks nobody', async () => {
    await shop.update('repair-desk', touchesJob);
    await until('the owner is asked', () => askAfterUpdate().length === 1);
    const [ask] = askAfterUpdate();
    expect(ask!.message.title).toBe('The Repair Desk update changes 4 recipes that run without asking you');
    expect(ask!.message.text.split('\n')).toEqual([
      // Whoever runs most of them is named first.
      'Anna and Ben run these 4 recipes without asking you. The Repair Desk update changes them.',
      '',
      // What is new comes first.
      '- Put a price on a job (Anna): Put a price on a job; change the price of a job; write down who did it; change a job. New in this update: change a job.',
      '- Check a point of a job (Ben): Record a checked point; change a checked point; write down who did it.',
      '- Correct a job (Anna): Change a job; write down who did it.',
      '- Move a job (Anna and Ben): Change a job; write down who did it.',
      '',
      'Until you answer, each of them waits for you the next time somebody runs it.',
    ]);
    expect(ask!.options.map((option) => option.label)).toEqual(['Keep letting them run', 'Ask me again']);
    expect(idsOf(ben)).toEqual(['check-job', 'move-job']);

    await shop.answer(ask!, 'keep');
    expect([idsOf(anna), idsOf(ben)]).toEqual([[], []]);
    expect((await move(anna, 'day', 'checked')).errors).toEqual([]);
    expect((await ben.call('check-job', { id: 'day', point: 'brakes', mark: 'now' })).errors).toEqual([]);
    await settled();
    expect(shop.asks()).toEqual([]);
    expect(activity('allowed_ahead')[0]).toMatchObject({ target: 'Repair Desk', detail: { by: 'after_update' } });
  });

  it('⛔ “Ask me again” ends it for each of them, also for the version they had', async () => {
    const allowed = shop.storage.recipeStore.get('move-job')!, pack = shop.storage.recipeStore.getStored('move-job')!.pack_slug!;
    await shop.update('repair-desk');
    await until('the owner is asked', () => askAfterUpdate().length === 1);
    await shop.answer(askAfterUpdate()[0]!, 'ask_again');
    expect(idsOf(ben)).toEqual(['check-job', 'move-job']);
    // Going back to the earlier version brings nothing back.
    const updated = shop.storage.recipeStore.get('move-job')!;
    shop.storage.recipeStore.save(allowed, 'recued-core', 'pair-sync', Date.now(), pack);
    expect(idsOf(ben)).toEqual(['check-job', 'move-job']);
    shop.storage.recipeStore.save(updated, 'recued-core', 'pair-sync', Date.now(), pack);
    expect((await move(ben, 'day', 'new')).asked).toBe(true);
    await shop.answer(runAsks()[0]!, 'run_no');
    // The next update has nobody to ask about.
    await shop.update('repair-desk');
    await settled();
    expect(askAfterUpdate()).toEqual([]);
  });

  it('updates before the answer are one question, with everything that is new since the first yes it asks about', async () => {
    allowAll(anna); allowAll(ben);
    const twice = '- Move a job (Anna and Ben): Change a job; write down who did it, 2 times. New in this update: write down who did it, 2 times.';
    const askedAnew = async (update: () => Promise<void>) => {
      const before = askAfterUpdate()[0]?.ask_id;
      await update();
      await until('the question is asked anew', () => askAfterUpdate().length === 1 && askAfterUpdate()[0]!.ask_id !== before);
      return askAfterUpdate()[0]!;
    };
    const first = await askedAnew(() => shop.update('repair-desk', { 'move-job': (recipe) => {
      recipe.steps.push({ ...structuredClone(recipe.steps.find((step: any) => step.id === 'log')), id: 'log_twice' });
    } }));
    expect(first.message.text).toContain(twice);
    // Ben is allowed the new version on his page, and the next update ends that as well: Anna's yes is still the older one.
    allowAll(ben);
    const second = await askedAnew(() => shop.update('repair-desk'));
    expect(second.message.title).toMatch(/^The Repair Desk update changes \d recipes that run without asking you$/u);
    expect(second.message.text).toContain(twice);
    const third = await askedAnew(() => shop.update('staff-list', { 'set-up-phone': (recipe) => { recipe.metadata.description += ' It says it once.'; } }));
    expect(third.message.title).toMatch(/^The Repair Desk and Staff List updates change \d recipes that run without asking you$/u);
    expect(third.message.text).toContain(twice);
    expect(third.message.text).toContain('- Set up this phone (Anna and Ben): ');
    await shop.answer(third, 'keep');
    expect([idsOf(anna), idsOf(ben)]).toEqual([[], []]);
  });

  it('⛔ a question that has been answered elsewhere is taken back, and a key that is off is not asked about', async () => {
    const gone = await working('Gone', WORKSHOP);
    const key = shop.app.chatInboundTokenStoreRef!.listTokens().find((token) => token.contract_id === gone.contract_id)!;
    shop.app.chatInboundTokenStoreRef!.revokeToken({ token_id: key.token_id, now: Date.now() });
    await shop.update('repair-desk');
    await until('the owner is asked', () => askAfterUpdate().length === 1);
    expect(askAfterUpdate()[0]!.message.text).not.toContain('Gone');
    // Anna's on her page; Ben's one by one, as he runs them.
    allowAll(anna);
    await settled();
    expect(askAfterUpdate()).toHaveLength(1);
    await ben.tap('move-job', { id: 'day', stage: 'checked' });
    await ben.tap('check-job', { id: 'day', point: 'gears', mark: 'ok' });
    await until('nothing is left to ask', () => askAfterUpdate().length === 0);
    expect(shop.asks()).toEqual([]);
  });

  it('says nothing about an update that changes nothing they run', async () => {
    await shop.update('staff-list', { 'see-changes': (recipe) => { recipe.metadata.description += ' Newest first.'; } });
    await settled();
    expect(askAfterUpdate()).toEqual([]);
  });

  it('⛔ an answer never allows what changed after the question', async () => {
    await shop.update('repair-desk');
    await until('the owner is asked', () => askAfterUpdate().length === 1);
    changeQuietly('move-job');
    await shop.answer(askAfterUpdate()[0]!, 'keep');
    expect(idsOf(anna)).toEqual(['move-job']);
    expect(idsOf(ben)).toEqual(['move-job']);
    allowAll(anna); allowAll(ben);
  });

  it('asks about what a start updated by itself, once the server runs', async () => {
    const before = standingApprovals(shop.storage.triggerPreapprovalStore, (id) => shop.storage.recipeStore.get(id));
    expect(before.length).toBeGreaterThan(5);
    changeQuietly('move-job');
    await shop.approvalAhead.after(before, 'Recued');
    const [ask] = askAfterUpdate();
    expect(ask!.message.title).toBe('The Recued update changes “Move a job”');
    expect(ask!.message.text).toBe('Anna and Ben run “Move a job” without asking you. The Recued update changes it.\n\n'
      + '- It does this: Change a job; write down who did it, 2 times.\n\nUntil you answer, it waits for you the next time somebody runs it.');
    expect(ask!.options.map((option) => option.label)).toEqual(['Keep letting it run', 'Ask me again']);
    await shop.answer(ask!, 'keep');
    expect(idsOf(anna)).toEqual([]);
  });

  it('⛔ claims nothing is new when it can no longer read what they had', async () => {
    const once = (recipe: any): void => { recipe.steps = recipe.steps.filter((step: any) => step.id !== 'log_twice'); };
    const before = standingApprovals(shop.storage.triggerPreapprovalStore, (id) => shop.storage.recipeStore.get(id));
    changeQuietly('move-job', once);
    // An action the earlier version called is not in the pack any more.
    await shop.approvalAhead.after(before.map((was) => ({ ...was, recipe: { ...was.recipe,
      steps: [...was.recipe.steps, { id: 'gone', op: 'recued-core.repair-desk.job.vanished', args: {} }] } as typeof was.recipe })), 'Recued');
    const [ask] = askAfterUpdate();
    expect(ask!.message.text).toContain('- It does this: Change a job; write down who did it.\n');
    expect(ask!.message.text).not.toContain('New in this update');
    await shop.answer(ask!, 'keep');
  });
});
