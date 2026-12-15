/** D-410 part 5d, step 1 — an order's case (§7.5, §7.6): opened by the payment, keyed by the order, moved by its order's
 *  facts and never by mail; disputed surfaced; refunded or cancelled closed (step 3b: with no notice of their own). */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_PLAYBOOKS, AI_AUTOMATION_PLAYBOOK_VARIABLES, ORDER_STATES, ORDER_STATE_WORDS, aiAutomationCaseNextTimerAt,
  newBookingCaseLife, newOrderCaseLife, newSalesCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, stepAiAutomationCase,
  switchAiAutomationCasePlaybook, type AiAutomationCaseEvent, type OrderCaseLife, type OrderFact,
} from '../index.js';

const KEY = 'ord:off_1:sub_1';
const HASH = 'a'.repeat(64);
const T0 = Date.UTC(2026, 11, 8, 10);
const fact = (f: OrderFact, artifact_hash?: string): AiAutomationCaseEvent =>
  ({ kind: 'order', at: T0, fact: f, ...(artifact_hash !== undefined ? { artifact_hash } : {}) });
const step = (life: OrderCaseLife, event: AiAutomationCaseEvent) => stepAiAutomationCase(life, event);

describe('D-410 part 5d, step 1 — an order\'s case', () => {
  it('is a playbook of its own, which reads no message', () => {
    expect(AI_AUTOMATION_PLAYBOOKS).toContain('order');
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.order).toEqual([]);
    expect(newOrderCaseLife(KEY)).toEqual({ playbook: 'order', state: 'paid', order_key: KEY, closed: false, handed_over: false, reopened: 0 });
    for (const state of ORDER_STATES) expect(ORDER_STATE_WORDS[state].length, state).toBeGreaterThan(0);
  });

  it('opens paid; its document made, then sent, which closes it', () => {
    const made = step(newOrderCaseLife(KEY), fact('made', HASH));
    expect(made).toEqual({ life: { ...newOrderCaseLife(KEY), state: 'made', artifact_hash: HASH }, effects: [], because: 'its document was made' });
    // Made again (regenerated): the newer document is the one it pins.
    const again = step(made.life as OrderCaseLife, fact('made', 'b'.repeat(64)));
    expect(again.life).toMatchObject({ state: 'made', artifact_hash: 'b'.repeat(64) });
    expect(step(again.life as OrderCaseLife, fact('delivered'))).toEqual({
      life: { ...again.life, state: 'delivered', closed: true }, effects: ['close'], because: 'its document was sent',
    });
  });

  it('step 3b — a document its run could not make surfaces, the order waiting as it was; once done, nothing', () => {
    const paid = newOrderCaseLife(KEY);
    expect(step(paid, fact('not_made'))).toEqual({ life: paid, effects: ['surface'], because: 'its document could not be made' });
    expect(step({ ...paid, state: 'refunded', closed: true }, fact('not_made')).effects).toEqual([]);
  });

  it('a delivery that failed surfaces; a refund or a cancel closes it, told already; a dispute surfaces it at Important', () => {
    const made = step(newOrderCaseLife(KEY), fact('made', HASH)).life as OrderCaseLife;
    expect(step(made, fact('delivery_failed'))).toEqual({ life: made, effects: ['surface'], because: 'its document could not be sent' });
    // Step 3b — no notice of the case's own: D-200 tells the owner of a refund, and a cancel is the owner's own run.
    expect(step(made, fact('refunded'))).toEqual({ life: { ...made, state: 'refunded', closed: true }, effects: ['close'],
      because: 'its payment was refunded' });
    expect(step(made, fact('cancelled'))).toEqual({ life: { ...made, state: 'cancelled', closed: true }, effects: ['close'],
      because: 'its order was cancelled' });
    expect(step(made, fact('disputed'))).toMatchObject({ life: { state: 'disputed', closed: false }, effects: ['surface', 'raise'] });
    // A document made once the order is done is no change to it.
    for (const done of ['delivered', 'refunded', 'cancelled'] as const) {
      const life: OrderCaseLife = { ...made, state: done };
      expect(step(life, fact('made', 'c'.repeat(64))), done).toEqual({ life, effects: [], because: 'a document made for an order already done' });
    }
  });

  it('mail, timers and other playbooks\' events move nothing; it waits on no timer', () => {
    const life = newOrderCaseLife(KEY);
    for (const event of [
      { kind: 'message', at: T0, read: { wants: 'book' } }, { kind: 'reply_sent', at: T0, by: 'automation', offers_fix: false },
      { kind: 'timer', at: T0 + 365 * 86_400_000 }, { kind: 'lead_answer', at: T0, answer: 'created' },
      { kind: 'booking_ended', at: T0, run_id: 'r' },
    ] as AiAutomationCaseEvent[]) {
      expect(step(life, event).effects, event.kind).toEqual([]);
      expect(step(life, event).life, event.kind).toEqual(life);
    }
    expect(aiAutomationCaseNextTimerAt(life)).toBeUndefined();
    // And the other playbooks ignore an order's facts.
    for (const other of [newSupportCaseLife(), newSalesCaseLife(), newBookingCaseLife()]) {
      expect(stepAiAutomationCase(other, fact('made', HASH)), other.playbook).toMatchObject({ life: other, effects: [] });
    }
  });

  it('step 3b — a no that comes once its order is done (an ask answered late) moves nothing', () => {
    const made = step(newOrderCaseLife(KEY), fact('made', HASH)).life as OrderCaseLife;
    for (const done of ['delivered', 'refunded', 'cancelled'] as const) {
      const life: OrderCaseLife = { ...made, state: done, closed: true };
      for (const cause of ['denied', 'not_allowed'] as const) {
        expect(step(life, { kind: 'no', at: T0, cause }), `${done} ${cause}`).toEqual({ life, effects: [], because: 'its order is done' });
      }
    }
  });

  it('a no hands it over; taken over, it withdraws; handed back, it carries on from where its order stands', () => {
    const made = step(newOrderCaseLife(KEY), fact('made', HASH)).life as OrderCaseLife;
    const denied = step(made, { kind: 'no', at: T0, cause: 'denied' });
    expect(denied).toMatchObject({ life: { state: 'escalated', handed_over: true }, effects: ['hand_over'] });
    expect(step(made, { kind: 'take_over', at: T0 })).toMatchObject({ life: { handed_over: true, taken_over: true }, effects: ['withdraw'] });
    const back = step(denied.life as OrderCaseLife, { kind: 'hand_back', at: T0 });
    expect(back).toEqual({ life: { ...made, state: 'made' }, effects: ['keep_going'], because: 'you handed the case back' });
    const unmade = step(newOrderCaseLife(KEY), { kind: 'no', at: T0, cause: 'denied' }).life as OrderCaseLife;
    expect(step(unmade, { kind: 'hand_back', at: T0 }).life).toMatchObject({ state: 'paid', handed_over: false });
  });

  it('never moves to another playbook, and nothing moves into it', () => {
    expect(switchAiAutomationCasePlaybook(newOrderCaseLife(KEY), 'support', T0)).toBeNull();
    for (const life of [newSupportCaseLife(), newSalesCaseLife(), newBookingCaseLife()]) {
      expect(switchAiAutomationCasePlaybook(life, 'order', T0), life.playbook).toBeNull();
    }
  });

  it('is read back as it was kept; a state or an order key it does not have is a new support case', () => {
    const kept: OrderCaseLife = { ...newOrderCaseLife(KEY), state: 'made', artifact_hash: HASH, corrections: 1 };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    // A hash that is not one is dropped, and the case keeps the rest.
    const { artifact_hash: _dropped, ...unhashed } = kept;
    expect(parseAiAutomationCaseLife({ ...kept, artifact_hash: 'not-a-hash' })).toEqual(unhashed);
    expect(parseAiAutomationCaseLife({ ...kept, state: 'booked' })).toMatchObject({ playbook: 'support', state: 'open' });
    expect(parseAiAutomationCaseLife({ ...kept, order_key: 'not an order' })).toMatchObject({ playbook: 'support', state: 'open' });
  });
});

describe('D-410 slice 11 — the AI\'s draft its case\'s run read, kept with that document alone', () => {
  const made = (artifact_hash: string, draft_placeholders?: readonly string[]): AiAutomationCaseEvent =>
    ({ kind: 'order', at: T0, fact: 'made', artifact_hash, ...(draft_placeholders !== undefined ? { draft_placeholders } : {}) });

  it('is kept with the document it was read in; the same document recorded again keeps it; another drops it', () => {
    const read = step(newOrderCaseLife(KEY), made(HASH, ['[Date]'])).life as OrderCaseLife;
    expect(read).toMatchObject({ state: 'made', artifact_hash: HASH, draft: { artifact_hash: HASH, placeholders: ['[Date]'] } });
    // The order's change records the same document without its draft: what was read of it stands.
    expect((step(read, made(HASH)).life as OrderCaseLife).draft).toEqual({ artifact_hash: HASH, placeholders: ['[Date]'] });
    // Made again, another document: a draft read in the first says nothing of it.
    const remade = step(read, made('b'.repeat(64))).life as OrderCaseLife;
    expect(remade.artifact_hash).toBe('b'.repeat(64));
    expect(remade.draft).toBeUndefined();
    // ...unless that one's draft was read too, none left in it.
    expect((step(read, made('b'.repeat(64), [])).life as OrderCaseLife).draft).toEqual({ artifact_hash: 'b'.repeat(64), placeholders: [] });
  });

  it('is read back as kept; a draft not of its shape is none, so its send asks', () => {
    const kept: OrderCaseLife = { ...newOrderCaseLife(KEY), state: 'made', artifact_hash: HASH,
      draft: { artifact_hash: HASH, placeholders: ['[Date]', '[Your Name]'] } };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    const { draft: _none, ...undrafted } = kept;
    for (const draft of [{ artifact_hash: 'nope', placeholders: [] }, { artifact_hash: HASH, placeholders: ['Date'] },
      { artifact_hash: HASH, placeholders: [7] }, { artifact_hash: HASH }, { artifact_hash: HASH, placeholders: Array(9).fill('[X]') }, 'drafted']) {
      expect(parseAiAutomationCaseLife({ ...kept, draft }), JSON.stringify(draft)).toEqual(undrafted);
    }
  });
});

describe('D-410 ruling 33 — a dispute read at its processor tells an order\'s case once', () => {
  const disputed = (dispute_id?: string, due_on?: string): AiAutomationCaseEvent => ({
    kind: 'order', at: T0, fact: 'disputed', ...(dispute_id !== undefined ? { dispute_id } : {}), ...(due_on !== undefined ? { due_on } : {}),
  });
  const delivered = { ...newOrderCaseLife(KEY), state: 'delivered', closed: true } as OrderCaseLife;

  it('raises and surfaces it, saying when its response is due, and keeps the dispute: read again, it moves nothing', () => {
    const first = step(delivered, disputed('du_1', '2026-12-20'));
    expect(first).toMatchObject({
      life: { state: 'disputed', dispute_id: 'du_1', closed: true }, effects: ['surface', 'raise'],
      because: 'its payment is disputed, and its response is due by 20 December 2026',
    });
    expect(step(first.life as OrderCaseLife, disputed('du_1', '2026-12-20'))).toMatchObject({
      life: first.life, effects: [], because: 'its dispute was told already',
    });
    // Another dispute of it is news.
    expect(step(first.life as OrderCaseLife, disputed('du_2'))).toMatchObject({
      life: { dispute_id: 'du_2' }, effects: ['surface', 'raise'], because: 'its payment is disputed',
    });
  });

  it('a due day that is not one, or an id that is not one, is left out', () => {
    expect(step(delivered, disputed('du_1', 'next week')).because).toBe('its payment is disputed');
    const odd = step(delivered, disputed('du 1'));
    expect(odd.life).not.toHaveProperty('dispute_id');
    expect(odd.effects).toEqual(['surface', 'raise']);
  });

  it('is kept as read back: the dispute\'s id, and none that is not one', () => {
    const told = step(delivered, disputed('du_1')).life;
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(told)))).toEqual(told);
    expect(parseAiAutomationCaseLife({ ...told, dispute_id: 'du 1' })).not.toHaveProperty('dispute_id');
    expect(parseAiAutomationCaseLife({ ...told, dispute_id: 7 })).not.toHaveProperty('dispute_id');
  });
});
