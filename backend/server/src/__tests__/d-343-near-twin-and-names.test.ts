/** D-343 (the owner's day over Telegram, 2026-11-14) — two things the day's audit found.
 *  - The model miscopied a pursuit's ~90-character id by one character; the identifier gate refused
 *    it (rightly) and the model spent two calls finding it again. The refusal now names the value it
 *    was shown that differs by a character or two, so the retry needs no lookup.
 *  - "Ticks off" named the record's words ("Did the Spanish lesson"); with the task's name on the
 *    ask, it names the task. */
import { describe, expect, it } from 'vitest';
import { episodeRecordTickOffs, tier1CallDetails } from '@recued/contracts';
import { ungroundedArgumentsDetail, ungroundedArgumentsInCall } from '../tool-argument-grounding.js';

const real = `asset-idempotent-${'3863663666306366'.repeat(4)}`;
const typo = `${real.slice(0, 30)}1${real.slice(31)}`;

describe('D-343 — a miscopied long id', () => {
  it('names the value it was shown, a character or two away', () => {
    const packet = JSON.stringify({ items: [{ title: 'Read more books', ref: { collection: 'asset', id: real } }] });
    const found = ungroundedArgumentsInCall({ records: [{ item: { collection: 'asset', id: typo } }] }, packet, { tool: 'episode.record', packet });
    expect(found).toEqual([expect.objectContaining({ path: 'records[0].item.id', why: 'ungrounded', near: real })]);
    expect(ungroundedArgumentsDetail(found)).toContain(`the evidence has ${JSON.stringify(real)}, a character or two from it; if that is the one, send it.`);
  });

  // 2026-12-24 — live, Agnes sent this id with its middle left out seven times in one turn: the id has "85602d" and "8593a4" and it
  // read on from the wrong "85". Each was refused with no word of what was wrong.
  const boiler = 'commitment-occurrence-ecd8b6c1c2cafa8aaf525ce0b68ef8593a4d24acdf85602d01a596e25130f999';
  const near = (id: string, ...shown: readonly string[]) => {
    const packet = JSON.stringify(shown.map((one) => ({ id: one })));
    const found = ungroundedArgumentsInCall({ kind: 'commitment', id, done: false }, packet, { tool: 'work.update', packet });
    expect(found).toHaveLength(1); return { near: found[0]!.near, said: ungroundedArgumentsDetail(found) };
  };

  it('names the one it is but for a piece left out or sent twice', () => {
    for (const whole of [boiler, `we1:commitment:recued.commitment:local:${boiler}`]) {
      for (const piece of ['', '93a4d24acdf8593a4d24acdf85']) {
        const { near: named, said } = near(whole.replace('93a4d24acdf85', piece), whole, real);
        expect(named).toBe(whole);
        expect(said).toContain(`\`id\`: the evidence has "${whole}", the same but for a piece left out or sent twice; if that is the one, send it.`);
      }
    }
  });

  it('names none when the piece is most of it, when more than a piece differs, or when two would do', () => {
    const without = (from: number, to: number) => boiler.slice(0, from) + boiler.slice(to);
    expect(near(without(30, 74), boiler).near).toBeUndefined();
    expect(near(without(30, 73), boiler).near).toBe(boiler);
    expect(near(without(53, 66).replace('ecd8', 'ecd9'), boiler).near).toBeUndefined();
    expect(near(without(53, 66), boiler, boiler.replace('93a4d24acdf85', '0'.repeat(13))).near).toBeUndefined();
  });

  it('names none for a value far from any, or near two', () => {
    const far = `asset-idempotent-${'0'.repeat(64)}`;
    const packet = JSON.stringify({ a: real });
    expect(ungroundedArgumentsInCall({ id: far }, packet, { tool: 'work.read', packet })[0]?.near).toBeUndefined();
    const twin = `${real.slice(0, 40)}9${real.slice(41)}`;
    const two = JSON.stringify({ a: real, b: twin });
    const between = `${real.slice(0, 30)}1${real.slice(31, 40)}9${real.slice(41)}`;
    expect(ungroundedArgumentsInCall({ id: between }, two, { tool: 'work.read', packet: two })[0]?.near).toBeUndefined();
  });
});

describe('D-343 — "Ticks off" names the task', () => {
  const args = { day: '2026-11-15', records: [{ title: 'Did the Spanish lesson', outcome: 'done', item: { collection: 'task', id: 't1' } },
    { title: 'Went for a walk', outcome: 'done' }] };
  it('by its own name when the ask has it, else the owner\'s words', () => {
    expect(episodeRecordTickOffs(args, { item: { t1: 'Spanish lesson' } })).toEqual(['Spanish lesson']);
    expect(episodeRecordTickOffs(args)).toEqual(['Did the Spanish lesson']);
    expect(tier1CallDetails('episode.record', args, { item: { t1: 'Spanish lesson' } }).args).toMatchObject({ 'Ticks off': ['Spanish lesson'] });
  });
  // 2026-12-24 (D-343 §10.61) — and what else its yes closes, a bill or a booking: only what the ask says it closes, never one skipped.
  it('and the bills and bookings the ask says it closes, in the order they were said', () => {
    const day = { day: '2026-11-15', records: [{ title: 'Paid the power bill', outcome: 'done', item: { collection: 'commitment', id: 'c1' } }, ...args.records,
      { title: 'Renewed my passport', outcome: 'done', item: { collection: 'commitment', id: 'c2' } },
      { title: 'Had my hair cut', outcome: 'done', item: { collection: 'booking', id: 'b1' } },
      { title: 'Did not call the bank', outcome: 'skipped', item: { collection: 'commitment', id: 'c3' } }] };
    const labels = { item: { t1: 'Spanish lesson' }, closes: { c1: 'Pay the Acme Power bill', b1: 'Haircut', c3: 'Call the bank' } };
    expect(episodeRecordTickOffs(day, labels)).toEqual(['Pay the Acme Power bill', 'Spanish lesson', 'Haircut']);
    // With no labels (an ask from before them), nothing but the tasks is said to be closed.
    expect(episodeRecordTickOffs(day)).toEqual(['Did the Spanish lesson']);
  });
});
