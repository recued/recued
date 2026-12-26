// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-12d-store-order-case-shipped.test.ts so the other tests can ship.
/** D-410 slice 12d, its first part — a store's order as an AI automation's case (§7.5, ruling 31): a playbook of its own,
 *  keyed by its store and order, opened by a read that finds the order paid and moved by reads alone, telling the owner
 *  what needs them (a cancel, a refund, the owner's days to send it passed, a dispute), ranked by floors its store vouches
 *  for. And the setting that names its store, amount and days, and the declaration of what it works. */
import { switchToHiringCase } from '../ai-automation-playbook.js';

import { describe, expect, it } from 'vitest';

import { parseDishAiAutomation, recipeAiAutomationWorks } from '../ai-automation.js';
import {
  AI_AUTOMATION_PLAYBOOKS, AI_AUTOMATION_PLAYBOOK_VARIABLES, STORE_ORDER_STATES, newErrandCaseLife, newGettingPaidCaseLife,
  newOrderCaseLife, newOutreachCaseLife, STORE_ORDER_STATE_WORDS, aiAutomationCaseNextTimerAt,
  newCommentCaseLife, newRentCaseLife, newStoreOrderCaseLife, newSupportCaseLife, parseAiAutomationCaseLife, stepAiAutomationCase, stepStoreOrderCase,
  switchAiAutomationCasePlaybook, switchToTenantRequestCase, type AiAutomationCaseEvent, type StoreOrderCaseLife,
} from '../ai-automation-playbook.js';
import {
  STORE_ORDER_DISPUTE_DUE_DAYS, STORE_ORDER_FLOOR_WORDS, STORE_ORDER_FOLLOW_SENT_DAYS, STORE_ORDER_SEND_WITHIN_DAYS_MAX, aiAutomationStoreOrderCaseKey,
  aiAutomationStoreOrderNotice, aiAutomationStoreOrderOf, isAiAutomationStoreOrderCaseKey,
  parseAiAutomationStoreOrdersSetting, storeOrderFloors, storeOrderLate, storeOrderOpens, storeOrderRankOf, storeOrderStageOf,
  type StoreOrderRead,
} from '../ai-automation-store-order.js';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 14, 10);
const PAID = Date.UTC(2026, 11, 13, 16);
const ID = 'gid://shopify/Order/5551234';

/** An order as a read finds it: paid, not sent; each test changes what it reads. */
const read = (over: Partial<StoreOrderRead> = {}): StoreOrderRead => ({
  order_id: ID, name: '#1052', paid: true, paid_at: PAID, fulfilled: false, delivered: false, cancelled: false,
  refunded: false, total: { currency: 'GBP', amount: '45.00' }, ...over,
});
const readAt = (life: StoreOrderCaseLife, over: Partial<StoreOrderRead> = {}, at = T0, late = false) =>
  stepAiAutomationCase(life, { kind: 'store_order', at, read: read(over), late });
const opened = (over: Partial<StoreOrderRead> = {}): StoreOrderCaseLife => newStoreOrderCaseLife('shopify', read(over), T0)!;

describe('D-410 slice 12d — its key names its store and its order', () => {
  it('round-trips an order id holding colons and slashes, apart from a paid document\'s key', () => {
    const key = aiAutomationStoreOrderCaseKey('shopify-main', ID);
    expect(key).toBe(`store_order:shopify-main:${ID}`);
    expect(isAiAutomationStoreOrderCaseKey(key)).toBe(true);
    expect(aiAutomationStoreOrderOf(key)).toEqual({ connection: 'shopify-main', order_id: ID });
    expect(isAiAutomationStoreOrderCaseKey('order:ord:off_1:sub_1')).toBe(false);
    for (const bad of ['order:ord:off_1:sub_1', 'store_order:', 'store_order:shopify', 'store_order:shopify:', 'store_order::1',
      'store_order:Shop:1', `store_order:shopify:${'x'.repeat(257)}`]) {
      expect(aiAutomationStoreOrderOf(bad), bad).toBeNull();
    }
  });
});

describe('D-410 slice 12d — where a read finds an order, and which reads open a case', () => {
  it('reads a cancel before a refund, a refund before an unpaid order, and a delivery before a sending', () => {
    expect(storeOrderStageOf(read())).toBe('paid');
    expect(storeOrderStageOf(read({ fulfilled: true }))).toBe('fulfilled');
    expect(storeOrderStageOf(read({ fulfilled: true, delivered: true }))).toBe('delivered');
    expect(storeOrderStageOf(read({ paid: false }))).toBe('unpaid');
    expect(storeOrderStageOf(read({ paid: false, refunded: true }))).toBe('refunded');
    expect(storeOrderStageOf(read({ refunded: true, cancelled: true }))).toBe('cancelled');
    expect(storeOrderStageOf(read({ delivered: true, refunded: true }))).toBe('refunded');
  });

  it('opens on an order paid, sent or not; never on one unpaid or already done', () => {
    expect(storeOrderOpens(read())).toBe(true);
    expect(storeOrderOpens(read({ fulfilled: true }))).toBe(true);
    for (const done of [{ paid: false }, { delivered: true }, { cancelled: true }, { refunded: true }]) {
      expect(storeOrderOpens(read(done)), JSON.stringify(done)).toBe(false);
      expect(newStoreOrderCaseLife('shopify', read(done), T0), JSON.stringify(done)).toBeUndefined();
    }
  });

  it('opens at the order\'s stage, its payment time the store\'s, else the read\'s; a store or order it cannot name opens none', () => {
    expect(newStoreOrderCaseLife('shopify', read({ name: ' #1052 ' }), T0)).toEqual({
      playbook: 'store_order', state: 'paid', connection: 'shopify', order_id: ID, name: '#1052', paid_at: PAID,
      closed: false, handed_over: false, reopened: 0,
    });
    expect(newStoreOrderCaseLife('shopify', read({ fulfilled: true, paid_at: undefined }), T0))
      .toMatchObject({ state: 'fulfilled', paid_at: T0, sent_at: T0 });
    expect(newStoreOrderCaseLife('Shopify!', read(), T0)).toBeUndefined();
    expect(newStoreOrderCaseLife('shopify', read({ order_id: '' }), T0)).toBeUndefined();
    expect(newStoreOrderCaseLife('shopify', read({ name: '  ' }), T0)).toBeUndefined();
  });
});

describe('D-410 slice 12d — its floors, from facts its store vouches for (§2)', () => {
  const amount = { important_over: { currency: 'GBP', amount: '100.00' } };

  it('a fraud flag is Critical; a dispute Important, Critical once its response is due within 3 days', () => {
    expect(STORE_ORDER_DISPUTE_DUE_DAYS).toBe(3);
    expect(storeOrderFloors(read({ fraud: true }), undefined, T0)).toEqual([{ kind: 'order_fraud', rank: 'critical' }]);
    expect(storeOrderFloors(read({ dispute: {} }), undefined, T0)).toEqual([{ kind: 'order_dispute', rank: 'important' }]);
    // D-410 ruling 33 — a read saying none is open sets none.
    expect(storeOrderFloors(read({ dispute: null }), undefined, T0)).toEqual([]);
    expect(storeOrderFloors(read({ dispute: { due_at: T0 + 3 * DAY + 1 } }), undefined, T0))
      .toEqual([{ kind: 'order_dispute', rank: 'important' }]);
    expect(storeOrderFloors(read({ dispute: { due_at: T0 + 3 * DAY } }), undefined, T0))
      .toEqual([{ kind: 'dispute_due', rank: 'critical' }]);
    // Overdue is due within 3 days too.
    expect(storeOrderFloors(read({ dispute: { due_at: T0 - DAY } }), undefined, T0))
      .toEqual([{ kind: 'dispute_due', rank: 'critical' }]);
  });

  it('a total over the owner\'s amount is Important, in that amount\'s currency only; none without an amount', () => {
    expect(storeOrderFloors(read({ total: { currency: 'GBP', amount: '100.01' } }), amount, T0))
      .toEqual([{ kind: 'order_amount', rank: 'important' }]);
    expect(storeOrderFloors(read({ total: { currency: 'GBP', amount: '100.00' } }), amount, T0)).toEqual([]);
    expect(storeOrderFloors(read({ total: { currency: 'EUR', amount: '900.00' } }), amount, T0)).toEqual([]);
    // A total not written with two decimals is not compared: "250000" is not read as 2,500.00.
    expect(storeOrderFloors(read({ total: { currency: 'GBP', amount: '250000' } }), amount, T0)).toEqual([]);
    expect(storeOrderFloors(read({ total: { currency: 'GBP', amount: '900.00' } }), undefined, T0)).toEqual([]);
    expect(storeOrderFloors(read({ total: undefined }), amount, T0)).toEqual([]);
  });

  it('ranks Routine with no floor, and at the highest floor otherwise', () => {
    expect(storeOrderRankOf([])).toBe('routine');
    expect(storeOrderRankOf(storeOrderFloors(read({ total: { currency: 'GBP', amount: '500.00' } }), amount, T0))).toBe('important');
    expect(storeOrderRankOf(storeOrderFloors(read({ total: { currency: 'GBP', amount: '500.00' }, dispute: { due_at: T0 } }),
      amount, T0))).toBe('critical');
    expect(Object.keys(STORE_ORDER_FLOOR_WORDS).sort()).toEqual(['dispute_due', 'order_amount', 'order_dispute', 'order_fraud']);
  });
});

describe('D-410 slice 12d — late to send, by the owner\'s days', () => {
  it('only with the owner\'s days, only while paid and not sent, from its payment', () => {
    const days = { send_within_days: 2 };
    expect(storeOrderLate(PAID, 'paid', undefined, PAID + 30 * DAY)).toBe(false);
    expect(storeOrderLate(PAID, 'paid', days, PAID + 2 * DAY - 1)).toBe(false);
    expect(storeOrderLate(PAID, 'paid', days, PAID + 2 * DAY)).toBe(true);
    expect(storeOrderLate(PAID, 'fulfilled', days, PAID + 9 * DAY)).toBe(false);
    expect(storeOrderLate(PAID, 'cancelled', days, PAID + 9 * DAY)).toBe(false);
  });
});

describe('D-410 slice 12d — a read moves its case, and nothing else does', () => {
  it('sent, then delivered, which closes it; neither needs the owner', () => {
    const sent = readAt(opened(), { fulfilled: true });
    expect(sent).toEqual({ life: { ...opened(), state: 'fulfilled', sent_at: T0 }, effects: [], because: 'its order was sent' });
    const delivered = readAt(sent.life as StoreOrderCaseLife, { fulfilled: true, delivered: true }, T0 + DAY);
    expect(delivered).toMatchObject({ life: { state: 'delivered', closed: true }, effects: ['close'],
      because: 'its order was delivered' });
    expect(delivered).not.toHaveProperty('news');
  });

  it('a cancel or a refund closes it and tells the owner', () => {
    expect(readAt(opened(), { cancelled: true })).toMatchObject({
      life: { state: 'cancelled', closed: true }, effects: ['surface', 'close'], news: ['cancelled'],
      because: 'its order was cancelled',
    });
    expect(readAt(opened({ fulfilled: true }), { fulfilled: true, refunded: true, paid: false })).toMatchObject({
      life: { state: 'refunded', closed: true }, effects: ['surface', 'close'], news: ['refunded'],
    });
  });

  it('late to send is told once, and only while it is not sent', () => {
    const late = readAt(opened(), {}, T0, true);
    expect(late).toMatchObject({ life: { late_told: true }, effects: ['surface'], news: ['late'],
      because: 'it is not sent within your days' });
    expect(readAt(late.life as StoreOrderCaseLife, {}, T0 + DAY, true))
      .toEqual({ life: late.life, effects: [], because: 'nothing changed' });
    // Sent in the same read: not late any more.
    expect(readAt(opened(), { fulfilled: true }, T0, true)).not.toHaveProperty('news');
  });

  it('a dispute is told when it appears, kept with its due date as the reads say, and dropped when a read says it ended', () => {
    const disputed = readAt(opened(), { dispute: {} });
    expect(disputed).toMatchObject({ life: { dispute: {} }, effects: ['surface'], news: ['disputed'],
      because: 'its payment is disputed' });
    const dated = readAt(disputed.life as StoreOrderCaseLife, { dispute: { due_at: T0 + 5 * DAY } }, T0 + DAY);
    expect(dated).toEqual({ life: { ...disputed.life, dispute: { due_at: T0 + 5 * DAY } }, effects: [], because: 'nothing changed' });
    // D-410 ruling 33 — a read that does not say (a store's order read, which reads no dispute) keeps it.
    expect(readAt(dated.life as StoreOrderCaseLife, {}, T0 + 2 * DAY))
      .toEqual({ life: dated.life, effects: [], because: 'nothing changed' });
    const ended = readAt(dated.life as StoreOrderCaseLife, { dispute: null }, T0 + 2 * DAY);
    expect(ended).toMatchObject({ effects: [], because: 'its dispute ended' });
    expect(ended.life).not.toHaveProperty('dispute');
  });

  it('a dispute reopens a case whose order was delivered, which closes again once the dispute ends', () => {
    const delivered = readAt(opened(), { fulfilled: true, delivered: true }).life as StoreOrderCaseLife;
    expect(delivered).toMatchObject({ closed: true, reopened: 0 });
    const disputed = readAt(delivered, { fulfilled: true, delivered: true, dispute: { due_at: T0 + 10 * DAY } }, T0 + 20 * DAY);
    expect(disputed).toMatchObject({ life: { state: 'delivered', closed: false, reopened: 1, dispute: { due_at: T0 + 10 * DAY } },
      effects: ['surface'], news: ['disputed'] });
    // An order read saying nothing of it keeps the case open; its dispute read saying it ended closes it again.
    expect(readAt(disputed.life as StoreOrderCaseLife, { fulfilled: true, delivered: true }, T0 + 30 * DAY).life)
      .toMatchObject({ closed: false, dispute: { due_at: T0 + 10 * DAY } });
    const over = readAt(disputed.life as StoreOrderCaseLife, { fulfilled: true, delivered: true, dispute: null }, T0 + 40 * DAY);
    expect(over).toMatchObject({ life: { closed: true, reopened: 1 }, effects: ['close'], because: 'its dispute ended' });
  });

  it('once its order ended only another end moves it; a read no longer finding it paid moves nothing', () => {
    const delivered = readAt(opened(), { fulfilled: true, delivered: true }).life as StoreOrderCaseLife;
    expect(readAt(delivered, { fulfilled: true })).toEqual({ life: delivered, effects: [], because: 'nothing changed' });
    // Refunded after delivery (a return): told, and it stays closed.
    expect(readAt(delivered, { fulfilled: true, delivered: true, refunded: true })).toMatchObject({
      life: { state: 'refunded', closed: true }, effects: ['surface'], news: ['refunded'],
    });
    expect(readAt(opened(), { paid: false })).toEqual({ life: opened(), effects: [],
      because: 'its store no longer says it is paid in full' });
    expect(readAt(delivered, { paid: false })).toEqual({ life: delivered, effects: [], because: 'nothing changed' });
  });

  it('a read with several news tells them in one notice, and a dispute keeps a cancelled order open', () => {
    expect(readAt(opened(), { cancelled: true, dispute: {} }, T0, true)).toMatchObject({
      life: { state: 'cancelled', closed: false, dispute: {} }, effects: ['surface'], news: ['cancelled', 'disputed'],
    });
  });

  it('reads no mail, waits on no timer, and leaves every other playbook\'s event be', () => {
    const life = opened();
    const others: AiAutomationCaseEvent[] = [
      { kind: 'timer', at: T0 }, { kind: 'reply_sent', at: T0, by: 'owner' },
      { kind: 'order', at: T0, fact: 'made' }, { kind: 'invoice', at: T0, fact: 'settled' },
      { kind: 'commitment', at: T0, fact: 'done' }, { kind: 'errand_answer', at: T0, answer: 'keep' },
      { kind: 'lead_made', at: T0, record: { kind: 'task', id: 't1' } }, { kind: 'booking_ended', at: T0, how: 'cancelled' },
    ] as AiAutomationCaseEvent[];
    for (const event of others) {
      expect(stepStoreOrderCase(life, event), event.kind).toMatchObject({ life, effects: [] });
    }
    expect(aiAutomationCaseNextTimerAt(life)).toBeUndefined();
    // Nor does another playbook's case move on a store order's read.
    expect(stepAiAutomationCase(newSupportCaseLife(), { kind: 'store_order', at: T0, read: read({ cancelled: true }), late: false }))
      .toEqual({ life: newSupportCaseLife(), effects: [], because: 'a support case is about no store order' });
  });

  it('every other playbook\'s case leaves a store order\'s read be', () => {
    for (const playbook of AI_AUTOMATION_PLAYBOOKS.filter((each) => each !== 'store_order')) {
      const life = playbook === 'support' ? newSupportCaseLife()
        : playbook === 'order' ? newOrderCaseLife('ord:off_1:sub_1')
          : playbook === 'outreach' ? newOutreachCaseLife('watch-1', T0)
            : playbook === 'getting_paid' ? newGettingPaidCaseLife('invoice-book:inv_1', '2027-02-01', T0)!
              : playbook === 'errand' ? newErrandCaseLife('renewal', 'commitment:wen_1', '2027-02-01', T0)!
                // D-410 slice 12e — a tenant's request is taken on its sender's contract alone (ruling 32).
                : playbook === 'hiring' ? switchToHiringCase(newSupportCaseLife(), 'personio')!
                : playbook === 'tenant_request' ? switchToTenantRequestCase(newSupportCaseLife(), 'rc_1')!
                  // D-410 slice 12g — a comment's case is opened by a read of its channel alone (ruling 35).
                  : playbook === 'comment' ? newCommentCaseLife('ana-channel', { thread_id: 'Ugx1' }, { name: 'Ana' }, T0)!
                    // D-410 slice 12e, its fourth part — nor into a rent case: it is opened on its live contract alone (ruling 34).
                    : playbook === 'rent' ? newRentCaseLife('rc_1', 1, T0)!
                      : switchAiAutomationCasePlaybook(newSupportCaseLife(), playbook, T0)!;
      expect(life.playbook).toBe(playbook);
      const step = stepAiAutomationCase(life, { kind: 'store_order', at: T0, read: read({ cancelled: true, dispute: {} }), late: true });
      expect(step, playbook).toMatchObject({ life, effects: [] });
      expect(step.because, playbook).toMatch(/is about no store order$/u);
      expect(step, playbook).not.toHaveProperty('news');
    }
  });

  it('a no hands it over, a closed one stays as it is; taken over and handed back as any case', () => {
    expect(stepAiAutomationCase(opened(), { kind: 'no', at: T0, cause: 'denied' }))
      .toEqual({ life: { ...opened(), handed_over: true }, effects: ['hand_over'], because: 'you said no' });
    const closed = readAt(opened(), { cancelled: true }).life;
    expect(stepAiAutomationCase(closed, { kind: 'no', at: T0, cause: 'denied' })).toMatchObject({ life: closed, effects: [] });
    const taken = stepAiAutomationCase(opened(), { kind: 'take_over', at: T0 });
    expect(taken).toMatchObject({ life: { handed_over: true, taken_over: true }, effects: ['withdraw'] });
    const back = stepAiAutomationCase(taken.life, { kind: 'hand_back', at: T0 + 1 });
    expect(back).toEqual({ life: opened(), effects: [], because: 'you handed the case back' });
  });

  it('nothing moves into it or out of it', () => {
    expect(switchAiAutomationCasePlaybook(newSupportCaseLife(), 'store_order', T0)).toBeNull();
    expect(switchAiAutomationCasePlaybook(opened(), 'support', T0)).toBeNull();
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.store_order).toEqual([]);
  });
});

describe('D-410 slice 12d, its second part — a sent order is followed 30 days with no delivery read', () => {
  it('its timer closes it quietly from 30 days after a read first found it sent; one disputed or not sent stays', () => {
    expect(STORE_ORDER_FOLLOW_SENT_DAYS).toBe(30);
    const sent = readAt(opened(), { fulfilled: true }, T0 + DAY).life as StoreOrderCaseLife;
    expect(sent).toMatchObject({ state: 'fulfilled', sent_at: T0 + DAY, closed: false });
    expect(stepAiAutomationCase(sent, { kind: 'timer', at: T0 + 31 * DAY - 1 }))
      .toEqual({ life: sent, effects: [], because: 'nothing waits on a timer' });
    expect(stepAiAutomationCase(sent, { kind: 'timer', at: T0 + 31 * DAY })).toEqual({
      life: { ...sent, closed: true }, effects: ['close'],
      because: 'sent 30 days ago, with no word of its delivery: followed no longer',
    });
    const disputed = readAt(sent, { fulfilled: true, dispute: {} }, T0 + 2 * DAY).life;
    expect(stepAiAutomationCase(disputed, { kind: 'timer', at: T0 + 90 * DAY })).toMatchObject({ effects: [] });
    expect(stepAiAutomationCase(opened(), { kind: 'timer', at: T0 + 90 * DAY })).toMatchObject({ effects: [] });
    // Its time is when a read first found it sent: a later read finding it sent again keeps it.
    expect(readAt(sent, { fulfilled: true }, T0 + 5 * DAY).life).toMatchObject({ sent_at: T0 + DAY });
    // A read finding it not sent after all drops it.
    expect(readAt(sent, {}, T0 + 3 * DAY).life).not.toHaveProperty('sent_at');
    // Closed, a later refund is still told.
    const closed = stepAiAutomationCase(sent, { kind: 'timer', at: T0 + 31 * DAY }).life as StoreOrderCaseLife;
    expect(readAt(closed, { fulfilled: true, refunded: true, paid: false }, T0 + 40 * DAY)).toMatchObject({
      life: { state: 'refunded', closed: true }, effects: ['surface'], news: ['refunded'],
    });
  });
});

describe('D-410 slice 12d — kept and read back', () => {
  it('reads back what it wrote, and a life it cannot read as a support case\'s', () => {
    const life: StoreOrderCaseLife = { ...opened(), state: 'delivered', sent_at: T0 + DAY, closed: false, reopened: 2, late_told: true,
      dispute: { due_at: T0 + DAY }, handed_over: true, taken_over: true, corrections: 1 };
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(life)))).toEqual(life);
    const bare = opened();
    expect(parseAiAutomationCaseLife(JSON.parse(JSON.stringify(bare)))).toEqual(bare);
    for (const broken of [{ state: 'escalated' }, { connection: 'Not A Name' }, { order_id: 7 }, { name: '' },
      { paid_at: 'yesterday' }, { dispute: { due_at: -1 } }, { dispute: { reason: 'fraud' } }]) {
      expect(parseAiAutomationCaseLife({ ...bare, ...broken }), JSON.stringify(broken)).toEqual(newSupportCaseLife());
    }
    expect(Object.keys(STORE_ORDER_STATE_WORDS)).toEqual([...STORE_ORDER_STATES]);
  });
});

describe('D-410 slice 12d — what the owner is told', () => {
  it('a sentence for each news, naming the order and its total; the dispute\'s day where the owner is', () => {
    expect(aiAutomationStoreOrderNotice({ name: '#1052', news: ['refunded'] }).title).toBe('AI automation: an order needs you');
    expect(aiAutomationStoreOrderNotice({ name: '#1052', news: ['cancelled'], total: { currency: 'GBP', amount: '45.00' } }).text)
      .toBe('Order #1052 (GBP 45.00) was cancelled.');
    expect(aiAutomationStoreOrderNotice({ name: '#1052', news: ['refunded'] }).text).toBe('Order #1052 was refunded.');
    expect(aiAutomationStoreOrderNotice({ name: '#1052', news: ['late'], send_within_days: 1 }).text)
      .toBe('Order #1052 is not sent yet, 1 day after it was paid.');
    expect(aiAutomationStoreOrderNotice({ name: '#1052', news: ['late'], send_within_days: 3 }).text)
      .toBe('Order #1052 is not sent yet, 3 days after it was paid.');
    // 02:00 UTC on the 20th is still the 19th in Los Angeles.
    expect(aiAutomationStoreOrderNotice({ name: '#1052', news: ['disputed'], dispute: { due_at: Date.UTC(2026, 11, 20, 2) },
      time_zone: 'America/Los_Angeles' }).text)
      .toBe('Order #1052: its payment is disputed, and the response is due by 19 December 2026.');
    expect(aiAutomationStoreOrderNotice({ name: '#1052', news: ['disputed'] }).text).toBe('Order #1052: its payment is disputed.');
    expect(aiAutomationStoreOrderNotice({ name: '#1052', news: ['cancelled', 'disputed'] }).text)
      .toBe('Order #1052 was cancelled. Order #1052: its payment is disputed.');
  });
});

describe('D-410 slice 12d — its setting, and what it works', () => {
  it('names an amount above 0 in one currency, and 1 to 60 days, and nothing else: its store is its dish\'s', () => {
    expect(parseAiAutomationStoreOrdersSetting({ important_over: { currency: 'GBP', amount: '250.00' },
      send_within_days: 3 })).toEqual({ setting: { important_over: { currency: 'GBP', amount: '250.00' },
      send_within_days: 3 } });
    expect(parseAiAutomationStoreOrdersSetting({})).toEqual({ setting: {} });
    expect(STORE_ORDER_SEND_WITHIN_DAYS_MAX).toBe(60);
    for (const bad of [null, [], { store: 'shopify' }, { connection: 'shopify' }, { connection: 7 },
      { important_over: { currency: 'gbp', amount: '250.00' } }, { important_over: { currency: 'GBP', amount: '250' } },
      { important_over: { currency: 'GBP', amount: '0.00' } }, { important_over: { currency: 'GBP', amount: '250.00', x: 1 } },
      { send_within_days: 0 }, { send_within_days: 61 }, { send_within_days: 1.5 }, { send_within_days: '3' }]) {
      expect(parseAiAutomationStoreOrdersSetting(bad), JSON.stringify(bad)).toHaveProperty('error');
    }
  });

  it('is kept on the dish, an empty one left out, and an error named as the dish\'s', () => {
    const base = { switched_over: true, grid: { preset: 'balanced' } };
    expect(parseDishAiAutomation({ ...base, store_orders: { send_within_days: 2 } }))
      .toMatchObject({ ok: true, value: { store_orders: { send_within_days: 2 } } });
    // Its store is its dish's connection (D-320), chosen where every dish's is: the setting names none.
    expect(parseDishAiAutomation({ ...base, store_orders: { connection: 'shopify', send_within_days: 2 } }))
      .toMatchObject({ ok: false, reason: expect.stringContaining('store_orders does not take connection') });
    const empty = parseDishAiAutomation({ ...base, store_orders: {} });
    expect(empty).toMatchObject({ ok: true });
    expect((empty as { value: object }).value).not.toHaveProperty('store_orders');
    expect(parseDishAiAutomation({ ...base, store_orders: { send_within_days: 0 } }))
      .toEqual({ ok: false, reason: 'ai_automation.store_orders.send_within_days is a whole number of days, 1 to 60' });
  });

  it('a recipe declares it works a store\'s orders with version 2; a version 2 naming nothing known declares nothing', () => {
    expect(recipeAiAutomationWorks({ metadata: { ai_automation: { version: 2, works: 'store_orders' } } })).toBe('store_orders');
    expect(recipeAiAutomationWorks({ metadata: { ai_automation: { version: 2, works: 'store_returns' } } })).toBeUndefined();
  });
});
