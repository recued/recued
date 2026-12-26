/** A recipe an AI app's contract allows can still touch data that contract does not: "Send a composed email" sends
 *  from the owner's mail, which has a switch of its own ("Your mail"). The gateway refused it at its step, after the
 *  owner had been asked about the whole run and said yes, with words about paths and patterns. Now a run that is
 *  certain to be refused is refused before anyone is asked, the app reads only that it is not available for its
 *  contract (the owner, 2026-11-08), and the run's row names the switch. */

import { describe, expect, it } from 'vitest';
import { READABLE_COLLECTIONS, refusedSwitch, type RecipeDefinition } from '@recued/contracts';
import { createInMemoryCollection } from '@recued/storage';

import { recipeDataSwitches } from '../recipe-data-switches.js';
import { makeContractHandlers } from '../contract-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createMcpActionStore, type McpActionRecord } from '../mcp-action-store.js';
import { reconcileMcpAction } from '../mcp-server.js';
import { projectRunResultForAgent, runErrorForAgent } from '../run-result-agent-projection.js';
import { runQuestionReceiptOutcome } from '../run-question.js';
import { CHAT, COMPOSED, EMAIL, mailRunFixture, offForTheOwner, onlyActions, recipeOf, send } from './run-question-mail-fixture.js';

/** A contract with none of the owner's data on, as `resolveContractScopeRestrictions` derives it. */
const NO_DATA = ['connection.*', 'data.enrichment.*', 'data.shared.*', 'data.memory.*', 'data.records.*'];
const UNAVAILABLE = '"Send a composed email" is not available for this contract.';
/** Settings a run can start with: plain text, as a one-line form fills them. */
const TEXT = { to: 'dana@example.com', subject: 'Your table on Friday', body: 'Hi Dana' };
const FILE = 'file:0123456789abcdef0123456789abcdef';
const manifests = createManifestRegistry();
const needsOf = (recipe: RecipeDefinition) => recipeDataSwitches(recipe, (slug) => manifests.get(slug))
  .map(({ step_id, entry, certain, when }) => [step_id, entry, certain, ...(when !== undefined ? [when] : [])]);

describe('a recipe\'s own data switches, by the rule its steps are refused by', () => {
  it('the shipped email recipe needs "Your mail" every time, and "Your files" only to attach some', () => {
    expect(needsOf(COMPOSED)).toEqual([['send', 'data.mail', true], ['send', 'data.file', false, 'to attach files'],
      ['send', 'core.storage.data-file-read', false, 'to attach files']]);
  });

  it('a recipe with a step that reads files has that action by its own switch', () => {
    const read = { id: 'read', op: 'core.storage.data-file-read', args: { record_id: FILE } };
    expect(needsOf(recipeOf([read, send('mail', { attachments: [FILE] })])))
      .toEqual([['read', 'data.file', true], ['mail', 'data.mail', true], ['mail', 'data.file', false, 'to attach files']]);
  });

  it('⛔ certain only when every run reaches the step: nothing on it, or before it, can skip it or end the run', () => {
    const cases: Array<[string, unknown[]]> = [
      ['skipped sometimes', [send('mail', {}, { skip_when: '{{config.to}} is_empty' })]],
      ['once for each thing in a list', [send('mail', {}, { foreach: '{{config.to}}' })]],
      ['allowed to fail', [send('mail', {}, { optional: true })]],
      ['after a step that can end the run well', [{ id: 'a', transform: 'coalesce', values: ['x'], stop_when: '{{config.to}} is_empty' }, send('mail', {})]],
      ['after a step that can end it badly', [{ id: 'a', transform: 'coalesce', values: ['x'], fail_on: '{{config.to}} is_empty' }, send('mail', {})]],
      ['after a guard', [{ id: 'a', guard: '{{config.to}} is_empty' }, send('mail', {})]],
    ];
    for (const [name, steps] of cases) expect(needsOf(recipeOf(steps)), name).toEqual([['mail', 'data.mail', false]]);
    // The steps before the first, which run together, count as well, and one of them can end the run too.
    const task = { op: 'core.work-entity.task.create', args: { title: 'x' } };
    expect(needsOf({ ...recipeOf([send('mail', {})]), prefetch_steps: [{ id: 'early', ...task }] } as unknown as RecipeDefinition))
      .toEqual([['early', 'data.task', true], ['mail', 'data.mail', true]]);
    expect(needsOf({ ...recipeOf([send('mail', {})]), prefetch_steps: [{ id: 'early', ...task, fail_on: '{{config.to}} is_empty' }] } as unknown as RecipeDefinition))
      .toEqual([['early', 'data.task', true], ['mail', 'data.mail', false]]);
    // What comes after the step cannot undo it.
    expect(needsOf(recipeOf([send('mail', {}), { id: 'a', guard: '{{config.to}} is_empty' }]))).toEqual([['mail', 'data.mail', true]]);
  });

  it('names a switch the page has, or nothing: an action on data no switch covers is left to its own step', () => {
    const steps = [
      { id: 'task', op: 'core.work-entity.create', args: { kind: '{{config.subject}}', title: 'x' } },
      { id: 'which', op: 'core.work-entity.task.create', args: { title: 'x' } },
      { id: 'shared', op: 'core.shared.write', args: { key: 'k', value: 'v' } },
      { id: 'gone', ingredient: 'no-such-tool', input: {} },
    ];
    const switches = new Set(READABLE_COLLECTIONS.map((collection) => `data.${collection}`));
    const needs = needsOf(recipeOf(steps));
    expect(needs).toContainEqual(['which', 'data.task', true]);
    expect(needs.every(([, entry]) => switches.has(entry as string))).toBe(true);
    expect(needs.map(([step]) => step)).not.toContain('shared');
  });
});

describe('an app\'s run its contract is certain to refuse is refused before the owner is asked', () => {
  it('without "Your mail": nothing asked, nothing held, nothing sent; the row names the switch, the app does not hear it', async () => {
    const f = mailRunFixture();
    f.contract.data = NO_DATA;
    const response = await f.run(EMAIL);
    expect(response.awaiting_approval).not.toBe(true);
    expect(response.success).toBe(false);
    expect(response.errors).toMatchObject([{ code: 'RECIPE_POLICY_DENIED', message: UNAVAILABLE, source: { step_id: 'send' } }]);
    expect(await f.askStore.listByStatus('open')).toEqual([]);
    expect(f.rows.size).toBe(0);
    expect(f.mailSend).not.toHaveBeenCalled();

    const [row] = await f.auditLog.listByRecipe(COMPOSED.recipe_id, 5);
    expect(row!.errors).toMatchObject([{ message: UNAVAILABLE, details: { needs: ['data.mail'] } }]);
    const told = JSON.stringify(projectRunResultForAgent(response));
    expect(told).toContain(JSON.stringify(UNAVAILABLE).slice(1, -1));
    for (const word of ['data.mail', 'Your mail', 'connection.*', 'needs', 'scope']) expect(told, word).not.toContain(word);
  });

  it('with "Your mail" on, or every kind of data on, it asks as before', async () => {
    for (const data of [[...NO_DATA, 'data.mail.*'], []]) {
      const f = mailRunFixture();
      f.contract.data = data;
      const { message } = await f.question(EMAIL);
      expect(message.title).toBe('Run “Send a composed email”?');
      expect(message.text).not.toContain('turned off');
    }
  });

  it('files count only when the email carries some: none, and nothing is said of them; some, and it is refused at once', async () => {
    const f = mailRunFixture();
    f.contract.data = [...NO_DATA, 'data.mail.*'];
    expect((await f.question(EMAIL)).message.text).not.toContain('turned off');
    for (const attachments of [FILE, [FILE]]) {
      const g = mailRunFixture();
      g.contract.data = [...NO_DATA, 'data.mail.*'];
      expect(await g.run({ ...EMAIL, attachments })).toMatchObject({ success: false,
        errors: [{ message: UNAVAILABLE, details: { needs: ['data.file'] } }] });
      expect(await g.askStore.listByStatus('open')).toEqual([]);
    }
  });

  it('⛔ files need the action that reads them too, which the recipe\'s own switch does not allow', async () => {
    for (const [ops, needs] of [[[], ['core.storage.data-file-read']], [['core.storage.data-file-read'], undefined]] as const) {
      const f = mailRunFixture(COMPOSED, onlyActions(...ops));
      f.contract.data = [...NO_DATA, 'data.mail.*', 'data.file.*'];
      const ran = await f.run({ ...EMAIL, attachments: [FILE] });
      if (needs === undefined) expect(ran).toMatchObject({ awaiting_approval: true });
      else expect(ran).toMatchObject({ success: false, errors: [{ message: UNAVAILABLE, details: { needs } }] });
    }
  });

  it('⛔ the owner\'s yes to the run turns no other switch on: a file its contract keeps from it is still not sent', async () => {
    const f = mailRunFixture(recipeOf([send('mail', { to: '{{config.to}}', attachments: [FILE] }, { skip_when: '{{config.subject}} is_empty' })], TEXT), onlyActions());
    const { message } = await f.question(TEXT);
    expect(message.text).toContain('Claude\'s contract has “Read a received file” turned off, so a step that needs it will be refused.');
    await f.answer('run_once');
    expect(f.mailSend).not.toHaveBeenCalled();
    const row = (await f.auditLog.listByRecipe('write-to-people', 5)).find((each) => (each.errors ?? []).length > 0)!;
    expect(refusedSwitch(row.errors![0]!.message)).toBe('core.storage.data-file-read');
    // The recipe's own step is still allowed: with the file's switch on, the same yes sends it.
    const g = mailRunFixture(recipeOf([send('mail', { to: '{{config.to}}', attachments: [FILE] }, { skip_when: '{{config.subject}} is_empty' })], TEXT), onlyActions('core.storage.data-file-read'));
    expect((await g.question(TEXT)).message.text).not.toContain('turned off');
    await g.answer('run_once');
    expect(g.mailSend).toHaveBeenCalledTimes(1);
  });

  it('⛔ the owner\'s own chat is held by no contract\'s data, so it asks as before', async () => {
    const f = mailRunFixture();
    f.contract.data = NO_DATA;
    const { message } = await f.question(EMAIL, CHAT);
    expect(message.text).toContain('Your chat asks to run it.');
    expect(message.text).not.toContain('turned off');
  });

  it('⛔ the owner\'s own run is not asked about either when a switch of theirs is certain to refuse it, and names the switch', async () => {
    const f = mailRunFixture(COMPOSED, offForTheOwner('core.storage.data-file-read'));
    expect(await f.run({ ...EMAIL, attachments: [FILE] }, CHAT)).toMatchObject({ success: false, errors: [{ details: { needs: ['core.storage.data-file-read'] },
      message: '"Send a composed email" needs "Read a received file", which is turned off for you, so it did not run. '
        + 'To use it, turn on "Read a received file" under Self (you) → Actions on the Contracts page.' }] });
    expect(await f.askStore.listByStatus('open')).toEqual([]);
    // With no file it needs none of that.
    await f.question(EMAIL, CHAT);
    // When only some runs reach the step, the question says it.
    const g = mailRunFixture(recipeOf([send('mail', { to: '{{config.to}}', attachments: [FILE] }, { skip_when: '{{config.subject}} is_empty' })], TEXT), offForTheOwner('core.storage.data-file-read'));
    expect((await g.question(TEXT, CHAT)).message.text).toContain('“Read a received file” is turned off for you, so a step that needs it will be refused.');
  });

  it('a step only some runs reach is asked about, and refused at its step, where the app still reads no more than that', async () => {
    const f = mailRunFixture(recipeOf([send('mail', { to: '{{config.to}}' }, { skip_when: '{{config.subject}} is_empty' })], TEXT));
    f.contract.data = NO_DATA;
    // So the question says it, where the owner decides.
    const { message } = await f.question(TEXT);
    expect(message.title).toBe('Run “Write to people”?');
    expect(message.text).toContain('Claude\'s contract has “Your mail” turned off, so a step that needs it will be refused.');
    expect(message.plain?.text).toContain('“Your mail” turned off');
    await f.answer('run_once');
    expect(f.mailSend).not.toHaveBeenCalled();
    // The run's own row keeps why, for the owner.
    const row = (await f.auditLog.listByRecipe('write-to-people', 5)).find((each) => (each.errors ?? []).length > 0)!;
    expect(row.errors![0]!.message).toContain("path 'data.mail'");
    expect(refusedSwitch(row.errors![0]!.message)).toBe('data.mail');
    expect(runErrorForAgent(row.errors![0]!)).toMatchObject({ message: "'mail-send' is not available for this contract.", details: {} });
  });

  it('⛔ the whole of what an app is handed for a run refused at its step names no data and no rule', async () => {
    // A step that only reads asks nothing, so the run goes straight to it and its response comes straight back.
    const f = mailRunFixture(recipeOf([{ id: 'open', op: 'core.mail.get', args: { record_id: '{{config.to}}' }, skip_when: '{{config.subject}} is_empty' }], TEXT));
    f.contract.data = NO_DATA;
    f.contract.tools = ['mail-get'];
    const response = await f.run(TEXT);
    expect(response).toMatchObject({ success: false, errors: [{ code: 'RECIPE_POLICY_DENIED' }] });
    expect(JSON.stringify(response)).toContain('data.mail');
    const told = JSON.stringify(projectRunResultForAgent(response));
    expect(told).toContain("'mail-get' is not available for this contract.");
    expect(told).not.toMatch(/data\.mail|connection\.\*|scope_not_in|not matched by/u);
  });

  it('⛔ read back from the run\'s own row, after a restart lost its result, it says no more either', async () => {
    const f = mailRunFixture(recipeOf([send('mail', { to: '{{config.to}}' }, { skip_when: '{{config.subject}} is_empty' })], TEXT));
    f.contract.data = NO_DATA;
    await f.question(TEXT);
    await f.answer('run_once');
    const row = (await f.auditLog.listByRecipe('write-to-people', 5)).find((each) => (each.errors ?? []).length > 0)!;
    const mcpActionStore = createMcpActionStore(createInMemoryCollection<McpActionRecord>());
    const held = await mcpActionStore.createHeld({ run_id: row.run_id, principal_id: 'mcp-token-1', tool_name: 'write-to-people', kind: 'recipe' });
    const read = await reconcileMcpAction({ mcpActionStore, checkpointStore: { get: async () => null, listByRun: async () => [] },
      auditLog: { get: async () => ({ ...row, finished_at: Date.now() - 60_000 }) } } as unknown as Parameters<typeof reconcileMcpAction>[0], held);
    expect(read.status).toBe('failed');
    expect(read.status_message).toBe("'mail-send' is not available for this contract.");
    expect(JSON.stringify(read)).not.toMatch(/data\.mail|connection\.\*|scope_not_in|not matched by/u);
  });

  it('⛔ the answer to a question starts the run only if the contract still allows it, and the receipt says nothing ran', async () => {
    const f = mailRunFixture();
    await f.question(EMAIL);
    f.contract.data = NO_DATA;
    await f.answer('run_once');
    expect(f.mailSend).not.toHaveBeenCalled();
    const refused = { success: false, errors: [{ code: 'RECIPE_POLICY_DENIED', message: UNAVAILABLE, details: { needs: ['data.mail'] } }] };
    expect(runQuestionReceiptOutcome(refused as never)).toMatchObject({ status: 'failed',
      status_message: `The run did not start: ${UNAVAILABLE}` });
    const atItsStep = { success: false, errors: [{ code: 'RECIPE_POLICY_DENIED',
      message: "Gateway refused dispatch — preflight admission probe denied tool 'mail-send' (scope_not_in_restrictions: path 'data.mail' not matched by any of [connection.*])", details: {} }] };
    expect(runQuestionReceiptOutcome(atItsStep as never).status_message).toBe('The run stopped: a step it took is not available for this contract.'
      + ' Some of its steps may have gone ahead, so check Logs before running it again.');
    // Any other error reads as it did.
    expect(runQuestionReceiptOutcome({ success: false, errors: [{ code: 'STEP_FAILED', message: 'x', details: {} }] } as never).status_message)
      .toMatch(/^The run stopped on an error\. /u);
  });

  it('⛔ a run paused at a later step is not refused for a step it already took', async () => {
    const f = mailRunFixture(recipeOf([send('one', { to: '{{config.to}}' }), send('two', { to: ['kim@example.com'] })], TEXT));
    await f.question(TEXT);
    await f.answer('run_each_step');
    await f.answer('approve');
    expect(f.mailSend).toHaveBeenCalledTimes(1);
    // "Your mail" is off by the time the second is approved: refused at that step, by that step's own check.
    f.contract.data = NO_DATA;
    await f.answer('approve');
    expect(f.mailSend).toHaveBeenCalledTimes(1);
    const errors = (await f.auditLog.listByRecipe('write-to-people', 9)).flatMap((row) => row.errors ?? []);
    expect(errors.some((error) => error.source?.step_id === 'two')).toBe(true);
    expect(errors.some((error) => (error.details as { needs?: unknown } | undefined)?.needs !== undefined)).toBe(false);
  });
});

describe('contract.recipeOpUsage says what else a recipe needs, for the page where it is switched on', () => {
  const needs = async (recipes: readonly RecipeDefinition[]) => {
    const store = new Map(recipes.map((recipe) => [recipe.recipe_id, recipe] as const));
    const slice = makeContractHandlers({ store: {}, recipeStore: { ids: () => [...store.keys()], get: (id: string) => store.get(id) ?? null },
      getManifest: (slug: string) => manifests.get(slug) } as never);
    return (await slice!.handlers['contract.recipeOpUsage']!({} as never, {} as never) as { needs?: unknown }).needs;
  };

  it('each switch once, whether every run needs it, and what for when only one use of a step does', async () => {
    const twice = recipeOf([send('first', {}, { skip_when: '{{config.to}} is_empty' }), send('second', {}),
      { id: 'which', op: 'core.work-entity.task.create', args: { title: 'x' }, skip_when: '{{config.to}} is_empty' }]);
    const none = { ...recipeOf([{ id: 'a', transform: 'coalesce', values: ['x'] }]), recipe_id: 'needs-nothing' } as RecipeDefinition;
    expect(await needs([COMPOSED, twice, none])).toEqual([
      { recipe_id: 'send-composed-mail', switches: [{ entry: 'data.mail', always: true }, { entry: 'data.file', always: false, when: 'to attach files' },
        { entry: 'core.storage.data-file-read', always: false, when: 'to attach files' }] },
      { recipe_id: 'write-to-people', switches: [{ entry: 'data.mail', always: true }, { entry: 'data.task', always: false }] },
    ]);
  });
});
