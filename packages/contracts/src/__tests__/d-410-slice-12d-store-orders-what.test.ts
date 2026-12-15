/** D-410 slice 12d, what the owner sees, its third step — a store-orders automation's What it does (ruling 31): what it
 *  reads, what it does with each order's case, when it tells the owner, what else follows its store, and what is
 *  missing, each piece as it stands, and one Recued could not read said so. */
import { describe, expect, it } from 'vitest';

import {
  aiAutomationSetupLine, aiAutomationStoreOrdersWhatItDoes, type AiAutomationStoreOrdersWhatFacts, type AiAutomationWhatItDoes,
  type DishAiAutomation,
} from '../index.js';

const NOW = Date.UTC(2026, 11, 13, 9, 0);
const ON = { switched_over: true, grid: { preset: 'balanced' } } as DishAiAutomation;

const facts = (over: Partial<AiAutomationStoreOrdersWhatFacts> = {}): AiAutomationStoreOrdersWhatFacts => ({
  automation_id: 'dsh_shop', name: 'Shop orders', settings: ON, dish_on: true,
  store: { connection: 'ana-shop', display_name: 'Ana\'s shop' }, shared: [], following: 2, disputes: 'read',
  paused_all: { ai: false, server: false }, now: NOW, time_zone: 'Europe/London',
  ...over,
});

const section = (page: AiAutomationWhatItDoes, key: string): Record<string, string> =>
  Object.fromEntries((page.sections.find((each) => each.key === key)?.lines ?? []).map((line) => [line.key, line.text]));

describe('D-410 slice 12d — a store-orders automation\'s What it does', () => {
  it('switched over on its store: what it reads, that it acts on none, the orders it follows, and when it tells you', () => {
    const page = aiAutomationStoreOrdersWhatItDoes(facts({ read_to: Date.UTC(2026, 11, 13, 8, 55) }));
    expect(page.automation_id).toBe('dsh_shop');
    expect(page.sections.map((each) => [each.key, each.title])).toEqual([
      ['reads', 'What it reads'], ['on_its_own', 'What it does on its own'], ['tells_you', 'When it tells you'],
    ]);
    expect(section(page, 'reads')).toEqual({
      source: 'It reads the orders of “Ana\'s shop”, the store its dish runs on, every few minutes, and follows each order paid'
        + ' from when it started as a case.',
      order: 'From each order it keeps its number, its total, whether it is paid, cancelled or refunded, and whether it was'
        + ' sent. No AI reads it.',
      read_to: 'It has read its store up to 08:55 on 13 December.',
    });
    expect(section(page, 'on_its_own')).toEqual({
      acts: 'Nothing in your store: it acts on no order. It buys no label, sends no tracking, writes to no customer and runs'
        + ' no AI model.',
      cases: 'Each order is a case until it is cancelled or refunded, or until 30 days after it was sent: then its case closes'
        + ' on its own.',
      following: 'It follows 2 orders now.',
    });
    const tells = section(page, 'tells_you');
    expect(tells.notices).toBe('An order that needs you sends you a notice at once: one cancelled or refunded.');
    expect(tells.late).toBe('It tells you of no late order until you set its days in its settings.');
    expect(tells.rank).toBe('Every order is a Routine case until you set, in its settings, a total over which one is Important.');
    expect(tells.disputes).toBe('It reads your store\'s open Shopify Payments disputes every few minutes: one of an order it'
      + ' follows tells you, and its case is Critical once the response is due within 3 days, else Important. An order paid'
      + ' through another processor, such as PayPal, has none here.');
    expect(tells.pause).toBe('It is not paused. Its own pause is on its line.');
    expect(tells.pause_all).toBe('Pause AI holds it too, as it holds every automation.');
    // Its notices are set where every notice is, and its pause on its line.
    const where = Object.fromEntries(page.sections.flatMap((each) => each.lines).map((line) => [line.key, line.where?.kind]));
    expect([where.notices, where.pause]).toEqual(['notifications', 'automation_line']);
    // Nothing of mail, of models, or of asks.
    expect(JSON.stringify(page)).not.toMatch(/email|model_source|rehearsal|always asks/iu);
  });

  it('its days and its total, as its settings name them; one order, and none', () => {
    const settings = { ...ON, store_orders: { send_within_days: 3, important_over: { currency: 'GBP', amount: '250.00' } } };
    const tells = section(aiAutomationStoreOrdersWhatItDoes(facts({ settings, following: 1 })), 'tells_you');
    expect(tells.notices).toBe('An order that needs you sends you a notice at once: one cancelled or refunded, or not sent'
      + ' within 3 days of its payment.');
    expect(tells).not.toHaveProperty('late');
    expect(tells.rank).toBe('An order over GBP 250.00 is an Important case, and every other a Routine one.');
    expect(section(aiAutomationStoreOrdersWhatItDoes(facts({ settings, following: 1 })), 'on_its_own').following)
      .toBe('It follows 1 order now.');
    expect(section(aiAutomationStoreOrdersWhatItDoes(facts({ settings: { ...ON, store_orders: { send_within_days: 1 } } })), 'tells_you')
      .notices).toContain('not sent within 1 day of its payment.');
    expect(section(aiAutomationStoreOrdersWhatItDoes(facts({ following: 0 })), 'on_its_own').following).toBe('It follows no order now.');
    // The store by its connection's name when Connections gives it none of its own.
    expect(section(aiAutomationStoreOrdersWhatItDoes(facts({ store: { connection: 'ana-shop' } })), 'reads').source)
      .toContain('the orders of “ana-shop”');
  });

  it('on today\'s rules, switched off, or paused: what it will do, and what is missing', () => {
    const today = aiAutomationStoreOrdersWhatItDoes(facts({ settings: { switched_over: false, grid: { preset: 'balanced' } } }));
    expect(section(today, 'missing')).toEqual({
      switched_over: 'It keeps today\'s rules until you switch it over: run it to see your store\'s orders paid and not yet sent.',
    });
    expect(section(today, 'reads').source).toMatch(/^Once you switch it over, it reads the orders of “Ana's shop”/u);
    const off = aiAutomationStoreOrdersWhatItDoes(facts({ dish_on: false }));
    expect(section(off, 'missing')).toEqual({ source: 'It is switched off, so it reads no order.' });
    expect(section(off, 'reads')).not.toHaveProperty('source');
    const paused = aiAutomationStoreOrdersWhatItDoes(facts({ settings: { ...ON, paused: true } }));
    expect(section(paused, 'tells_you').pause)
      .toBe('It is paused: its store\'s orders are not read until you resume it, and then it catches up.');
  });

  it('no store, for each reason, and a last read that failed, are what is missing', () => {
    const none = (why: 'not_installed' | 'no_store' | 'gone'): Record<string, string> =>
      section(aiAutomationStoreOrdersWhatItDoes(facts({ store: { none: why } })), 'missing');
    expect(none('not_installed')).toEqual({ source: 'Shopify\'s pack is not installed, so it reads no order. Install it from Packs.' });
    expect(none('no_store')).toEqual({
      source: 'No Shopify store is set up, or several are and none is the default, so it reads no order. Choose its store in'
        + ' its dish\'s settings.',
    });
    expect(none('gone')).toEqual({
      source: 'The store its dish names is no longer set up, so it reads no order. Choose another in its dish\'s settings.',
    });
    expect(section(aiAutomationStoreOrdersWhatItDoes(facts({ read_failed: 'Shopify said 401' })), 'missing')).toEqual({
      read_failed: 'Its last read of its store failed: Shopify said 401. It tries again in a few minutes.',
    });
  });

  it('another automation on its store: named, linked, and what is missing says neither reads it', () => {
    const page = aiAutomationStoreOrdersWhatItDoes(facts({
      shared: [{ automation_id: 'dsh_b', name: 'Shop B' }, { automation_id: 'dsh_c', name: 'Shop C' }],
    }));
    expect(page.sections.map((each) => each.key)).toEqual(['reads', 'on_its_own', 'tells_you', 'others', 'missing']);
    expect(page.sections.find((each) => each.key === 'others')).toEqual({
      key: 'others', title: 'What else follows its store', lines: [
        { key: 'automation:dsh_b', text: '“Shop B” follows the same store: while both are switched over, neither reads it.',
          where: { kind: 'automation', automation_id: 'dsh_b', words: '“Shop B”' } },
        { key: 'automation:dsh_c', text: '“Shop C” follows the same store: while both are switched over, neither reads it.',
          where: { kind: 'automation', automation_id: 'dsh_c', words: '“Shop C”' } },
      ],
    });
    expect(section(page, 'missing').shared).toBe('It shares its store with “Shop B” and “Shop C”, so none of them reads it, and'
      + ' its orders are left to you. Choose another store for one of them in its dish\'s settings.');
  });

  it('a piece Recued could not read says so on its own line, marked unreadable', () => {
    const page = aiAutomationStoreOrdersWhatItDoes(facts({
      store: 'unreadable', shared: 'unreadable', read_to: 'unreadable', following: 'unreadable', paused_all: 'unreadable',
    }));
    const unread = page.sections.flatMap((each) => each.lines).filter((line) => line.unreadable === true).map((line) => line.key);
    expect(unread).toEqual(['source', 'read_to', 'following', 'pause_all', 'automations']);
    expect(section(page, 'reads').source).toBe('Recued could not read which store it follows.');
  });

  it('D-410 ruling 33 — its disputes not granted by the store\'s app, or by the pack version installed, are what is missing; '
    + 'unreadable, said; with no store, unsaid', () => {
    expect(section(aiAutomationStoreOrdersWhatItDoes(facts({ disputes: 'not_granted' })), 'missing')).toEqual({
      disputes: 'Your store\'s disputes are not read: its Shopify app does not grant read_shopify_payments_disputes. Give the app'
        + ' that access in Shopify, and it reads them.',
    });
    expect(section(aiAutomationStoreOrdersWhatItDoes(facts({ disputes: 'outdated' })), 'missing')).toEqual({
      disputes: 'Your store\'s disputes are not read: the Shopify pack installed here is a version that reads none. Update it'
        + ' from Packs.',
    });
    expect(section(aiAutomationStoreOrdersWhatItDoes(facts({ disputes: 'not_granted' })), 'tells_you')).not.toHaveProperty('disputes');
    const unread = aiAutomationStoreOrdersWhatItDoes(facts({ disputes: 'unreadable' })).sections.flatMap((one) => one.lines)
      .find((line) => line.key === 'disputes');
    expect(unread).toMatchObject({ unreadable: true, text: 'Recued could not read whether its store\'s disputes are read.' });
    const { disputes: _unsaid, ...none } = facts({ store: { none: 'not_installed' } });
    expect(aiAutomationStoreOrdersWhatItDoes(none).sections.flatMap((one) => one.lines).map((line) => line.key))
      .not.toContain('disputes');
  });

  it('its Set up line, made from its page as an email automation\'s is: switched on, never "in rehearsal", its gaps listed', () => {
    const line = (page: AiAutomationWhatItDoes, dish_on = true) =>
      aiAutomationSetupLine({ recipe_id: 'follow-orders-shopify', name: 'Shop orders', dish: { automation_id: 'dsh_shop', dish_on, page } });
    expect(line(aiAutomationStoreOrdersWhatItDoes(facts()))).toMatchObject({ state: 'done', text: '“Shop orders” is switched on.', gaps: [] });
    const missing = line(aiAutomationStoreOrdersWhatItDoes(facts({ store: { none: 'not_installed' } })));
    expect(missing.state).toBe('todo');
    expect(missing.gaps.map((gap) => gap.key)).toEqual(['source']);
    expect(line(aiAutomationStoreOrdersWhatItDoes(facts({ dish_on: false })), false)).toMatchObject({
      state: 'todo', text: '“Shop orders” is switched off.',
    });
  });
});
