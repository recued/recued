/** D-419 §5.13 — what a goal's automations found reaches its AI: real runs of a recipe and of a scheduled prompt on the
 *  server's own contexts, composed as `recued serve` composes them, and a scripted model. What is kept and given, case by
 *  case, is in `../goals/__tests__/goal-findings.test.ts`. */
import type { GoalAutomationDraft, RecipeDefinition } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { createDish } from '../dish-handler.js';
import { handleExecute } from '../execute-handler.js';
import { answer, asks, boot, END, goesOn, goals, heard, live, page, SOON, start, told, waits, type Packet } from './helpers/goals-scripted-model.js';

const ROWS = [{ name: 'Garden Post', site: 'https://post.example' }, { name: 'Seed Club', site: 'https://seed.example' }];
/** Finds places to write to, which is made up; `more` is its later steps. */
const FINDS = (more: object = {}): RecipeDefinition => ({
  recipe_id: 'find-places', version: 1, ttl: 0, metadata: { name: 'Find places', description: 'Places that take guests.', author: 'me', supported_platforms: [] }, variables: { from: { type: 'string', label: 'From', default: 'Gardening' } },
  steps: [{ id: 'places', transform: 'to_table', array: ROWS, columns: [{ field: 'name', label: 'Name' }, { field: 'site', label: 'Site' }] }, { id: 'note', transform: 'default', value: '{{config.from}}: both take guests.', fallback: '' }],
  output: { render: [{ type: 'table', source: 'step.places', label: 'Places' }, { type: 'text', source: 'step.note' }, { type: 'json', source: 'step.places', label: 'Raw' }] }, ...more,
}) as unknown as RecipeDefinition;
const save = (recipe: RecipeDefinition): void => { live!.storage.recipeStore.save(recipe, 'me', 'inline'); };
const run = (dish_id: string, more: object = {}) => handleExecute(live!.execution.executeDeps, { recipe_id: 'find-places', dish_id, trigger_source: 'scheduled',
  execution_source: { channel: 'schedule', actor: 'system', session_id: 'schedule:test' }, ...more } as never);
/** Its owner opens its page, which runs what only reads. */
const LOOKED = { trigger_source: 'manual', execution_source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'test' } };
const all = (ref: GoalAutomationDraft['ref']): GoalAutomationDraft => ({ ref, counts: { kind: 'all' } });
/** What the record it was given last says of each automation, by name. */
const found = (packet: Packet | undefined): unknown => ((told(packet, 'goal.record')!.result as { automations: { name: string; what_it_found?: unknown }[] }).automations).map((one) => [one.name, one.what_it_found]);

describe('D-419 §5.13 — what its automations found, on the server\'s own runs', () => {
  it('⛔ what a run showed is in its next turn\'s record, as the page shows it, and in none after that', async () => {
    const { asked, rounds } = await boot([[END]]); save(FINDS()); const { dish_id } = createDish(live!.dishDeps, { recipe_id: 'find-places' }).dish;
    const other = createDish(live!.dishDeps, { recipe_id: 'find-places', name: 'Somebody else\'s' }).dish.dish_id;
    await run(dish_id); await start({ kinds: [], packs: [] }, undefined, [all({ kind: 'dish', dish_id })]); await waits();
    // ⛔ What it found before the goal began is not its news.
    expect(found(asked[0])).toEqual([['Find places', undefined]]);
    const ran = await run(dish_id); expect([ran.success, ran.errors]).toEqual([true, []]); await run(other);
    // ⛔ Its owner only looking at its page is no run of the automation.
    await run(dish_id, { ...LOOKED, config: { from: 'Looking' } });
    rounds.push([END]); await goesOn(2);
    expect(found(asked.at(-1))).toEqual([['Find places', [{ when: expect.any(String), what: 'Places:\nName | Site\nGarden Post | pii.Url1\nSeed Club | pii.Url2\n\nGardening: both take guests.' }]]]);
    expect(asked.at(-1)!.user_message).toContain('what_it_found in the record'); expect(asked.at(-1)!.user_message).not.toContain('Garden Post');
    rounds.push([END]); await goesOn(3); expect(found(asked.at(-1))).toEqual([['Find places', undefined]]);
  }, 90_000);

  it('⛔ a run its schedule was late with is heard, and one of a pass over old mail is not', async () => {
    await boot([[END]]); save(FINDS()); const { dish_id } = createDish(live!.dishDeps, { recipe_id: 'find-places' }).dish;
    await start({ kinds: [], packs: [] }, undefined, [all({ kind: 'dish', dish_id })]); await waits(); const kept = () => live!.storage.goalStore.findings('goal_00001').length;
    await run(dish_id, { trigger_source: 'backfill' }); expect(kept()).toBe(0);
    // A laptop that slept at seven: the server starts it once it is awake.
    await run(dish_id, { trigger_source: 'backfill', backfill: { missed_cycles: 0, last_run_at_before: 1 } }); expect(kept()).toBe(1);
  }, 90_000);

  it('⛔ a run that failed found nothing; one that waited for its owner\'s yes, what it showed after it', async () => {
    const { asked, rounds } = await boot([[END]]);
    save(FINDS()); const { dish_id } = createDish(live!.dishDeps, { recipe_id: 'find-places' }).dish;
    await start({ kinds: [], packs: [] }, undefined, [all({ kind: 'dish', dish_id })]); await waits(); const { steps } = FINDS();
    save(FINDS({ steps: [...steps, { id: 'stop', guard: '{{config.from}} is_not_null', fail_reason: 'No.' }] })); expect((await run(dish_id)).success).not.toBe(true);
    expect(live!.storage.goalStore.findings('goal_00001')).toEqual([]);
    save(FINDS({ steps: [...steps, { id: 'keep', op: 'core.work-entity.task.create', args: { title: 'Write to them', idempotency_key: 'write-to-them' } }] }));
    expect(await run(dish_id)).toMatchObject({ awaiting_approval: true }); expect(live!.storage.goalStore.findings('goal_00001')).toEqual([]);
    expect(await asks()).toHaveLength(1); await answer('approve'); await expect.poll(() => live!.storage.goalStore.findings('goal_00001').length, SOON).toBe(1); await heard();
    rounds.push([END]); await goesOn(2); expect(JSON.stringify(found(asked.at(-1)))).toContain('Garden Post');
  }, 90_000);

  it('⛔ nothing of an automation that Recued\'s AI works: what that one reads is the company\'s letters', async () => {
    await boot([[END]]); save(FINDS()); const { dish_id } = createDish(live!.dishDeps, { recipe_id: 'find-places' }).dish;
    await start({ kinds: [], packs: [] }, undefined, [all({ kind: 'dish', dish_id })]); await waits(); const dishes = live!.dishDeps.store;
    dishes.set({ ...dishes.get(dish_id)!, ai_automation: { switched_over: true } as never }); await run(dish_id); expect(live!.storage.goalStore.findings('goal_00001')).toEqual([]);
    dishes.set({ ...dishes.get(dish_id)!, ai_automation: undefined }); await run(dish_id); expect(live!.storage.goalStore.findings('goal_00001')).toHaveLength(1);
    await goals!.dispose(); await run(dish_id, { config: { from: 'After' } }); expect(live!.storage.goalStore.findings('goal_00001')).toHaveLength(1);
  }, 90_000);

  it('⛔ a scheduled prompt\'s answer, once, and never what its own Chat holds besides', async () => {
    const { asked, rounds } = await boot([[END]]); const prompts = live!.app.chatOrchestratorRef!.promptSchedules!;
    const made = (await prompts.create({ title: 'Places to write to', prompt: 'Find places that take guests.', mode: 'recurring', cron_expression: '0 9 * * 1', time_zone: 'UTC', model_source_id: 'free_pool' }, 'create-1')) as { schedule_id: string; revision: number };
    await start({ kinds: [], packs: [] }, undefined, [all({ kind: 'prompt', schedule_id: made.schedule_id })]); await waits();
    rounds.push('The Garden Post takes guests: write to Ana.'); await prompts.runNow({ schedule_id: made.schedule_id, expected_revision: made.revision, submission_id: 'by-hand' });
    await expect.poll(async () => (await prompts.runs({ schedule_id: made.schedule_id })).runs[0]?.outcome.status, SOON).toBe('finished');
    rounds.push([END]); await goesOn(2);
    expect(found(asked.at(-1))).toEqual([['Places to write to', [{ when: expect.any(String), what: 'The Garden Post takes guests: write to Ana.' }]]]);
    rounds.push([END]); await goesOn(3); expect(found(asked.at(-1))).toEqual([['Places to write to', undefined]]);
  }, 90_000);

  it('⛔ a turn whose model sent only notes, and not a word, has not read it: it is tried again, with all of it', async () => {
    const { asked, rounds } = await boot([[END]]); save(FINDS()); const { dish_id } = createDish(live!.dishDeps, { recipe_id: 'find-places' }).dish;
    await start({ kinds: [], packs: [] }, undefined, [{ ...all({ kind: 'dish', dish_id }), wakes: true }]); await waits(); const before = asked.length;
    rounds.push({ notes: [{ kind: 'extraction.note', text: 'Garden Post takes guests.', confidence: 0.9 }] }); await run(dish_id);
    await expect.poll(async () => (await page()).trail.map((entry) => entry.text), SOON).toContain('Its turn failed. It tries again later.');
    expect(asked).toHaveLength(before + 1); expect(JSON.stringify(found(asked.at(-1)))).toContain('Garden Post'); expect(live!.storage.goalStore.findings('goal_00001')).toHaveLength(1);
  }, 90_000);

  const BY_ITSELF = 'You work now because one of its automations found something, which is in the record';
  it('⛔ a run its owner lets start the goal\'s work does, by itself', async () => {
    const { asked, rounds } = await boot([[['mail.search', { query: 'guest' }]], [END]]); save(FINDS()); const { dish_id } = createDish(live!.dishDeps, { recipe_id: 'find-places' }).dish;
    await start({ kinds: ['mail'], packs: [] }, undefined, [{ ...all({ kind: 'dish', dish_id }), wakes: true }]); await waits();
    // It writes to an address that only this run showed (the first its model is shown is the mailbox's own), and the question says who found it.
    rounds.push([['mail.search', { query: 'post' }]], [['goal.send_email', { to: 'm2@d2.invalid', subject: 'A guest post', text: 'Hello Ana, may I write one for you?' }]], [END]); await run(dish_id, { config: { from: 'Write to ana@post.example' } }); await waits(2);
    expect(asked.at(-1)!.user_message).toContain(BY_ITSELF); expect(JSON.stringify(found(asked.at(-1)))).toContain('Garden Post');
    expect((await asks()).map((ask) => ask.message.plain!.text)).toEqual([expect.stringMatching(/- To: ana@post\.example\n- Address found by: Your automation “Find places”, on \d+ \w+\n/u)]);
  }, 90_000);

  it('⛔ and so does a scheduled prompt, as soon as its own Chat has the answer', async () => {
    const { asked, rounds } = await boot([[END]]); const prompts = live!.app.chatOrchestratorRef!.promptSchedules!;
    const made = (await prompts.create({ title: 'Places to write to', prompt: 'Find places that take guests.', mode: 'recurring', cron_expression: '0 9 * * 1', time_zone: 'UTC', model_source_id: 'free_pool' }, 'create-1')) as { schedule_id: string; revision: number };
    await start({ kinds: [], packs: [] }, undefined, [{ ...all({ kind: 'prompt', schedule_id: made.schedule_id }), wakes: true }]); await waits();
    // ⛔ What Chat says where its model gave no answer is nothing it found: twice nothing, then an address it had read nowhere, twice.
    for (const [at, none] of ([['', ''], ['Write to ana@post.example.', 'Write to ana@post.example.']] as const).entries()) {
      rounds.push(...none); await prompts.runNow({ schedule_id: made.schedule_id, expected_revision: made.revision, submission_id: `none-${String(at)}` });
      await expect.poll(async () => (await prompts.runs({ schedule_id: made.schedule_id })).runs.map(({ outcome }) => outcome.status), SOON).toEqual(Array.from({ length: at + 1 }, () => 'finished'));
      await goals!.service.tick(); await waits(1);
    }
    rounds.push('The Garden Post takes guests: write to Ana.', [END]); await prompts.runNow({ schedule_id: made.schedule_id, expected_revision: made.revision, submission_id: 'by-hand' }); await waits(2);
    expect(asked.at(-1)!.user_message).toContain(BY_ITSELF); expect(found(asked.at(-1))).toEqual([['Places to write to', [{ when: expect.any(String), what: 'The Garden Post takes guests: write to Ana.' }]]]);
  }, 90_000);
});
