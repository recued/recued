/** An event keeps its place when a recipe changes it and nobody gave a place, and no approval says that it goes. The owner,
 *  2026-12-25: "keep the place". Through `handleExecute`, Recued's own calendar, and the owner's answers. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RUN_QUESTION_ASK_KIND } from '@recued/contracts';
import { registerCalendarCollections } from '../collections/calendar/compose.js';
import { handleExecute } from '../execute-handler.js';
import { closeComposedServers, composedServer } from './helpers/composed-server.js';
import { CHAT, recipeOf } from './run-question-mail-fixture.js';

const DAY = Date.UTC(2027, 0, 14, 15);
const place = { place: { label: 'Place', type: 'string', optional: true } };
const TIDY = [{ id: 'tidy', transform: 'trim', input: '{{config.place}}' }];

describe('a recipe changes an event, and its optional place is left empty', () => {
  let server: Awaited<ReturnType<typeof composedServer>>;
  let recipes = 0;
  const calendar = () => server.collection.calendarStack!;
  beforeAll(async () => {
    server = await composedServer();
    await server.storage.bootSigningIdentity();
    await calendar().startAll();
    registerCalendarCollections(calendar(), server.collection.collectionRegistry);
  }, 90_000);
  afterAll(closeComposedServers);

  const add = async (summary: string, guests: string[] = []): Promise<string> => (await calendar().kernelDispatchers.calendarCreate!({ slug: 'local', calendar_id: 'local',
    event: { calendar_id: 'local', summary, description: 'Bring scores', location: 'Room 5', start_at: DAY, end_at: DAY + 3_600_000,
      timezone: 'UTC', is_all_day: false, status: 'confirmed', ...(guests.length ? { attendees: guests.map((email) => ({ email })) } : {}) } } as never)).source_id;
  const event = (id: string) => calendar().listLive().find(({ slug }) => slug === 'local')!.table.get(id)!.event;
  /** Runs it from the owner's chat and says yes until nothing is asked any more; comes back with every approval's text. */
  const run = async (steps: unknown[], config: Record<string, unknown>, first: 'run_once' | 'run_each_step'): Promise<string[]> => {
    const recipe = { ...recipeOf(steps, place), recipe_id: `move-${recipes += 1}` };
    server.storage.recipeStore.register(recipe);
    await handleExecute(server.execution.executeDeps, { recipe_id: recipe.recipe_id, trigger_source: 'chat', execution_source: CHAT, config });
    const texts: string[] = [];
    for (let ask = server.asks()[0]; ask !== undefined && texts.length < 4; ask = server.asks()[0]) {
      texts.push(ask.message.text);
      await server.answer(ask, ask.handler_kind === RUN_QUESTION_ASK_KIND ? first : 'approve');
    }
    return texts;
  };
  const change = (id: string, location: unknown) =>
    ({ id: 'move', op: 'core.data.calendar.update', args: { slug: 'local', source_id: id, patch: { summary: 'Choir rehearsal', location } } });

  describe.each([['run_once', 1], ['run_each_step', 2]] as const)('approved with %s', (first, approvals) => {
    it.each([
      ['never filled in', '{{config.place}}', {}, []],
      ['left empty', '{{config.place}}', { place: '' }, []],
      ['nothing', '{{config.place}}', { place: null }, []],
      ['only spaces, which a step trims', '{{step.tidy}}', { place: '  ' }, TIDY],
      ['a value that an earlier step does not have', '{{step.earlier.place}}', {}, [{ id: 'earlier', transform: 'default', value: { title: 'x' }, fallback: {} }]],
    ])('%s: the event keeps its place', async (_what, location, config, before) => {
      const id = await add('Choir');
      const texts = await run([...before, change(id, location)], config, first);
      expect(texts).toHaveLength(approvals);
      for (const text of texts) {
        expect(text).toContain('- New summary: Choir rehearsal');
        expect(text).not.toContain('Empties');
      }
      expect(event(id)).toMatchObject({ summary: 'Choir rehearsal', location: 'Room 5', description: 'Bring scores', start_at: DAY });
    });

    it('no value for the place, in a change that a step built: the event keeps its place', async () => {
      const id = await add('Choir');
      const texts = await run([{ id: 'built', transform: 'default', value: { summary: 'Choir rehearsal', location: '{{config.place}}' }, fallback: {} },
        { id: 'move', op: 'core.data.calendar.update', args: { slug: 'local', source_id: id, patch: '{{step.built}}' } }], {}, first);
      expect(texts).toHaveLength(approvals);
      expect(texts.join('\n')).not.toContain('Empties');
      expect(event(id)).toMatchObject({ summary: 'Choir rehearsal', location: 'Room 5' });
    });

    it.each([
      ['the recipe says that there is none', null, []],
      ['a step says that there is none, as for an invitation without its place', '{{step.none}}', [{ id: 'none', transform: 'default', value: '', fallback: '' }]],
    ])('%s: it goes, and each approval names it first', async (_what, location, before) => {
      const id = await add('Choir');
      const texts = await run([...before, change(id, location)], {}, first);
      expect(texts).toHaveLength(approvals);
      for (const text of texts) expect(text).toContain('- Empties: Location (now: Room 5)');
      expect(event(id).location ?? '').toBe('');
      expect(event(id).summary).toBe('Choir rehearsal');
    });
  });

  it('in a loop, for each of its events', async () => {
    const ids = [await add('Choir'), await add('Chess')];
    const texts = await run([{ id: 'events', transform: 'default', value: ids, fallback: [] },
      { ...change('{{item}}', '{{config.place}}'), foreach: '{{step.events}}' }], { place: '' }, 'run_each_step');
    // One for the run, and one for each event: a yes to a calendar change holds for the event as it was reviewed.
    expect(texts).toHaveLength(3);
    expect(texts.join('\n')).not.toContain('Empties');
    for (const id of ids) expect(event(id)).toMatchObject({ summary: 'Choir rehearsal', location: 'Room 5' });
  });

  // Sent on as an empty list, or as a guest without an address, it would take every guest of the event away.
  it.each([
    ['alone in the list: the event keeps its guests', [{ email: '{{config.place}}' }], ['jo@example.com']],
    ['beside another: the other is the whole list', [{ email: 'mia@example.com' }, { email: '{{config.place}}' }], ['mia@example.com']],
  ])('a guest that nobody gave, %s', async (_what, attendees, guests) => {
    for (const config of [{}, { place: '' }, { place: null }]) {
      const id = await add('Choir', ['jo@example.com']);
      const texts = await run([{ id: 'move', op: 'core.data.calendar.update', args: { slug: 'local', source_id: id, patch: { summary: 'Choir rehearsal', attendees } } }], config, 'run_once');
      expect(texts).toHaveLength(1);
      expect(texts[0]).not.toContain('Empties');
      expect(event(id)).toMatchObject({ summary: 'Choir rehearsal', attendees: guests.map((email) => ({ email })) });
      expect(event(id).attendees).toHaveLength(1);
    }
  });
});
