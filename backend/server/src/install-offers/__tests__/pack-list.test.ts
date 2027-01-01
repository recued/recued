/** D-419 §5.14 — the model that reads what each pack does, for a search that found none by names and tags. */

import { describe, expect, it } from 'vitest';

import type { MarketplaceCatalogueSnapshot } from '../catalogue.js';
import { PACK_LIST, letSearchesReadPacks, offersNamed, packsThatDo, type AskTurnModel, type PackWish } from '../pack-list.js';

const [ONE, TWO, THREE] = PACK_LIST as [typeof PACK_LIST[number], typeof PACK_LIST[number], typeof PACK_LIST[number]];

/** A turn whose model answers with `answers`, one after the other. */
const turn = (...answers: readonly unknown[]) => {
  const asked: { readonly instruction: string; readonly words: string }[] = [];
  const ask: AskTurnModel = async (instruction, words) => {
    const answer = answers[asked.length]; asked.push({ instruction, words });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const state = new Map<string, unknown>(); letSearchesReadPacks(state, ask, 'What the owner wrote');
  return { asked, look: async (about: string, over: Partial<PackWish> = {}) => (await packsThatDo(state, { about, has: [], ...over }))?.map((one) => ('slug' in one ? one.slug : `the app ${one.app}`)) };
};

describe('the packs that do what a search found none for', () => {
  it('are named by the list alone, the best first and two at most', async () => {
    expect(await turn({ packs: [TWO.name, ONE.name, THREE.name] }).look('x')).toEqual([TWO.slug, ONE.slug]);
    expect(await turn({ packs: ['A pack nobody made', ONE.name, ONE.name, 7] }).look('x')).toEqual([ONE.slug]);
    // As a model writes them: in other letters, or with what the list says of it.
    expect(await turn({ packs: [` ${ONE.name.toUpperCase()}`, `${TWO.name}: ${TWO.does}`] }).look('x')).toEqual([ONE.slug, TWO.slug]);
    for (const answer of [{ packs: [ONE.name] }, JSON.stringify({ packs: [ONE.name] })]) for (const body of [answer, { response: answer }]) expect(await turn(body).look('x')).toEqual([ONE.slug]);
  });

  it('a name that begins another is not taken for it', async () => {
    const [short, long] = PACK_LIST.flatMap((one) => PACK_LIST.filter((other) => other.name.startsWith(`${one.name} `)).map((other) => [one, other] as const))[0]
      ?? expect.fail('No name in the list begins another: take this test out.');
    expect(await turn({ packs: [long.name] }).look('x')).toEqual([long.slug]);
    expect(await turn({ packs: [short.name] }).look('x')).toEqual([short.slug]);
  });

  it('⛔ none is an answer, and no answer is not none', async () => {
    expect(await turn({ packs: [] }).look('x')).toEqual([]);
    for (const answer of [undefined, null, 'none', { pack: ONE.name }, { packs: ONE.name }, new Error('The provider did not answer.')]) expect(await turn(answer).look('x')).toBeUndefined();
    // Nobody to ask: an app that calls from outside has no turn here.
    expect(await packsThatDo(undefined, { about: 'x', has: [] })).toBeUndefined(); expect(await packsThatDo(new Map(), { about: 'x', has: [] })).toBeUndefined();
  });

  it('it reads the whole list, and all that is wanted beside what was looked for and what they have', async () => {
    const { asked, look } = turn({ packs: [] }, { packs: [] });
    await look('late payers', { wants: 'Everything clients owe me is paid', has: [{ name: 'Weekly digest', does: 'Sends\n\nthe week.' }, { name: 'Long', does: `${'much work, '.repeat(90)}and more` }, { name: 'Bare' }] });
    const [long, ...rest] = asked[0]!.words.split('\n').reverse().slice(1);
    expect([...rest].reverse()).toEqual(['What they want: Everything clients owe me is paid', 'What was looked for: late payers', 'What they have already:', '- Weekly digest: Sends the week.']);
    // ⛔ Cut between two words, and seen to be cut: one cut inside "on its due date, 7 days after" left a model unsure of what it does.
    expect(long).toMatch(/^- Long: (?:much work, )+much(?: work,)?…$/u); expect(long!.length).toBeGreaterThan(780); expect(long!.length).toBeLessThan(804); expect(asked[0]!.words.endsWith('\n- Bare')).toBe(true);
    for (const { name, does } of PACK_LIST) expect(asked[0]!.instruction).toContain(`\n- ${name}: ${does}\n`);
    // In Chat, what its owner wrote is what is wanted.
    await look('late payers again');
    expect(asked[1]!.words.split('\n')).toEqual(['What they want: What the owner wrote', 'What was looked for: late payers again', 'They have nothing yet that could be it.']);
    // The provider keeps what is always the same, and nobody's words are in it: those are hidden in the other part alone.
    expect(asked[1]!.instruction).toBe(asked[0]!.instruction); expect(asked[0]!.instruction).not.toContain('What the owner wrote');
  });

  it('⛔ an app they named counts by its own name: one that is only connected has no line. One they did not name does not', async () => {
    const wants = 'Fewer missed visits by May. We book them in Sched-Uler.';
    expect(await turn({ packs: ['sched uler', ONE.name] }).look('remind of visits', { wants })).toEqual(['the app sched uler', ONE.slug]);
    // Named in the search, or in what the owner wrote in Chat.
    expect(await turn({ packs: ['Sched-Uler'] }).look('Sched-Uler visits', { wants: 'Fewer missed visits' })).toEqual(['the app Sched-Uler']);
    expect(await turn({ packs: ['owner', 'Wrote'] }).look('x')).toEqual(['the app owner', 'the app Wrote']);
    for (const name of ['Calendar Pro', 'Sche', 'Uler Two', '-', '']) expect(await turn({ packs: [name] }).look('remind of visits', { wants })).toEqual([]);
  });

  it('⛔ to add are those the marketplace has now: for an app the pack that its name alone finds, and none when that one is here', () => {
    const row = (slug: string, name: string, more: object = {}) => ({ slug, name, tags: [], publisher_id: 'recued-core', publisher_certified: true, ...more });
    const packs = [row(ONE.slug, 'By a newer name'), row('sched-uler-reports', 'Reports of every visit - Sched-Uler'), row('sched-uler', 'Visits - Sched-Uler'), row('unchecked', 'Nobody Checked', { publisher_certified: false })];
    // A recipe of that name that installs alone connects nothing.
    const copy: MarketplaceCatalogueSnapshot = { packs, recipes: [row('export-visits', 'Sched-Uler')].map(({ slug, ...one }) => ({ recipe_id: slug, ...one })), fetched_at: 0 };
    const add = (named: Parameters<typeof offersNamed>[1], here: readonly string[] = []) => offersNamed(copy, named, { packSlugs: new Set(here), hasRecipe: () => false }).map(({ offer, does }) => [offer.name, does]);
    expect(add([ONE, { app: 'Sched-Uler' }])).toEqual([['By a newer name', ONE.does], ['Visits - Sched-Uler', 'connects Sched-Uler']]);
    expect(add([{ app: 'Sched-Uler' }, { app: 'sched uler' }, TWO, { app: 'Nobody Checked' }, { app: 'Word' }])).toEqual([['Visits - Sched-Uler', 'connects Sched-Uler']]);
    expect(add([ONE, { app: 'Sched-Uler' }], [ONE.slug, 'sched-uler'])).toEqual([]);
  });

  it('the same search is read once, and no turn reads the list more than twice', async () => {
    const { asked, look } = turn({ packs: [ONE.name] }, undefined, { packs: [TWO.name] });
    expect(await Promise.all([look('Late payers'), look('  late   PAYERS ')])).toEqual([[ONE.slug], [ONE.slug]]);
    expect(await look('unpaid')).toBeUndefined(); expect(await look('unpaid')).toBeUndefined();
    expect(await look('overdue')).toBeUndefined(); expect(await look('late payers')).toEqual([ONE.slug]);
    expect(asked).toHaveLength(2);
  });
});
