/** D-409 slice 3 — a recipe's learned changes on Contracts: under their own headings, by the recipe and how it is
 *  started, counted in runs, each send by the person it reaches and the mailbox it goes from; its accept names its
 *  bounds, **Always allow (30 days / 100 uses)** (ruling 12). A chat's request beside it reads as before. */

import { describe, expect, it, vi } from 'vitest';
import {
  CHAIN_RECIPIENT_PIN,
  type ChainRuleRow,
  type ChainSuggestionRow,
} from '@recued/contracts';

import {
  CHAIN_ACCEPT_ATTR,
  CHAIN_CONFIRM_ATTR,
  CHAIN_DISMISS_ATTR,
  CHAIN_MINT_ATTR,
  CHAIN_RULE_ATTR,
  CHAIN_SUGGESTION_ATTR,
  CHAIN_ACCEPT_LABEL,
  mountChainRulesPanel,
} from '../contracts/chain-rules-panel.js';

interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  type: string;
  value: string;
  disabled: boolean;
  attrs: Map<string, string>;
  children: FakeEl[];
  parent: FakeEl | null;
  listeners: Map<string, Array<() => void>>;
  readonly firstChild: FakeEl | null;
  setAttribute(k: string, v: string): void;
  getAttribute(k: string): string | null;
  appendChild(c: FakeEl): FakeEl;
  removeChild(c: FakeEl): FakeEl;
  addEventListener(type: string, fn: () => void): void;
  click(): void;
}

const element = (tag: string): FakeEl => {
  const el: FakeEl = {
    tagName: tag.toUpperCase(), className: '', textContent: '', type: '', value: '', disabled: false,
    attrs: new Map(), children: [], parent: null, listeners: new Map(),
    get firstChild() { return el.children[0] ?? null; },
    setAttribute(k, v) { el.attrs.set(k, v); },
    getAttribute(k) { return el.attrs.get(k) ?? null; },
    appendChild(c) { el.children.push(c); c.parent = el; return c; },
    removeChild(c) { el.children.splice(el.children.indexOf(c), 1); c.parent = null; return c; },
    addEventListener(type, fn) { el.listeners.set(type, [...(el.listeners.get(type) ?? []), fn]); },
    click() { if (!el.disabled) for (const fn of el.listeners.get('click') ?? []) fn(); },
  };
  return el;
};
const all = (root: FakeEl, attr: string): FakeEl[] => [
  ...(root.attrs.has(attr) ? [root] : []),
  ...root.children.flatMap((c) => all(c, attr)),
];
const text = (root: FakeEl): string => [root.textContent, ...root.children.map(text)].join(' ');
const headings = (root: FakeEl): string[] => root.children[0]!.children.filter((c) => c.tagName === 'H2').map((c) => c.textContent);

const DAY = 86_400_000;
const NOW = 1_760_000_000_000;
const OP = 'step:reply@h1|mail-send||';
/** A send learned per address, named as its ask card names it. */
const toAnn = {
  signature_hash: 'h-ann', title: 'Send mail',
  signature: { op: OP, pins: { [CHAIN_RECIPIENT_PIN]: ['ann@example.com'], sender_mail_instance: ['recueddev'] } },
  pin_labels: { sender_mail_instance: { recueddev: 'recued.dev@gmail.com (Gmail)' } },
};
const toBen = { ...toAnn, signature_hash: 'h-ben', signature: { ...toAnn.signature, pins: { ...toAnn.signature.pins, [CHAIN_RECIPIENT_PIN]: ['ben@example.com'] } } };
const CLEAR = {
  signature_hash: 'h-clear', title: 'Delete a task',
  signature: { op: 'step:reply@h1|task-delete||', pins: {}, delete: true as const },
};
const evidence = { occasions: 3, members: ['h-ann', 'h-ben'], deletes: [], first_at: NOW - 2 * DAY, last_at: NOW };
const byHand: ChainSuggestionRow = {
  key_hash: 'kh-hand', words: 'Reply to the landlord', members: [toAnn, toBen], deletes: [], evidence, suggested_at: NOW,
  recipe: { recipe_id: 'reply', started: 'by_hand' },
};
const chat: ChainSuggestionRow = {
  key_hash: 'kh-chat', words: 'Tell the guests the new time', members: [toAnn], deletes: [], evidence, suggested_at: NOW,
};
const scheduledRule: ChainRuleRow = {
  rule_id: 'rule-cron', key_hash: 'kh-cron', words: 'File the bill', members: [toAnn], deletes: [CLEAR],
  created_at: NOW, expires_at: NOW + 10 * DAY, max_uses: 100, uses_remaining: 97, recipe: { recipe_id: 'file-bill', started: 'schedule' },
};

const mount = (lists: { suggestions?: ChainSuggestionRow[]; rules?: ChainRuleRow[] } = {}) => {
  const host = element('div');
  const state = { suggestions: lists.suggestions ?? [byHand, chat], rules: lists.rules ?? [scheduledRule] };
  const accept = vi.fn(async (args: { key_hash: string }) => {
    state.suggestions = state.suggestions.filter((row) => row.key_hash !== args.key_hash);
    return { rule: { ...scheduledRule, rule_id: 'rule-new' }, suggestion: byHand };
  });
  const dismiss = vi.fn(async (args: { key_hash: string; part?: 'all' | 'deletes' }) => ({ key_hash: args.key_hash, part: args.part ?? 'all' }));
  const panel = mountChainRulesPanel({
    host: host as never,
    document: { createElement: element } as never,
    listSuggestions: async () => ({ suggestions: state.suggestions }),
    listRules: async () => ({ rules: state.rules }),
    accept, dismiss, revoke: vi.fn(async () => ({ rule: scheduledRule })),
  });
  return { host, panel, accept, dismiss };
};

describe('D-409 slice 3 — a recipe\'s learned changes, on Contracts', () => {
  it('a recipe\'s suggestion sits under its own heading, by the recipe and how it is started, in runs', async () => {
    const h = mount();
    await h.panel.whenLoaded();
    expect(headings(h.host)).toEqual([
      'Let these requests run without asking?',
      'Let these recipes make these changes without asking?',
      'Recipes\' changes that go without asking',
    ]);
    const [card] = all(h.host, CHAIN_SUGGESTION_ATTR).filter((el) => el.getAttribute(CHAIN_SUGGESTION_ATTR) === 'kh-hand');
    expect(text(card!)).toContain('Reply to the landlord, when you run it yourself');
    expect(text(card!)).not.toContain('When you ask');
    // Each send by the person it reaches, from the mailbox as its ask card names it.
    expect(text(card!)).toContain('Send mail · Recipient: ann@example.com · From: recued.dev@gmail.com (Gmail)');
    expect(text(card!)).toContain('Send mail · Recipient: ben@example.com');
    expect(text(card!)).toContain('You said yes to it in 3 runs');
    expect(text(h.host)).toContain('A send goes without asking only to the people listed; anyone else still asks.');
    // The chat's request beside it reads as it did.
    const [chatCard] = all(h.host, CHAIN_SUGGESTION_ATTR).filter((el) => el.getAttribute(CHAIN_SUGGESTION_ATTR) === 'kh-chat');
    expect(text(chatCard!)).toContain('When you ask “Tell the guests the new time”');
    expect(text(chatCard!)).toContain('You said yes to it on 3 different days');
  });

  it('its accept names its bounds, then mints it as a chat\'s does', async () => {
    const h = mount({ suggestions: [byHand], rules: [] });
    await h.panel.whenLoaded();
    const [accept] = all(h.host, CHAIN_ACCEPT_ATTR);
    expect(CHAIN_ACCEPT_LABEL).toBe('Always allow (30 days / 100 uses)');
    expect(accept!.textContent).toBe(CHAIN_ACCEPT_LABEL);
    accept!.click();
    expect(h.accept).not.toHaveBeenCalled();
    all(h.host, CHAIN_MINT_ATTR)[0]!.click();
    await vi.waitFor(() => expect(h.accept).toHaveBeenCalledWith({ key_hash: 'kh-hand', ttl_ms: 30 * DAY, max_uses: 100 }));
    // D-409 ruling 17 — a chat's request says the same.
    const c = mount({ suggestions: [chat], rules: [] });
    await c.panel.whenLoaded();
    expect(all(c.host, CHAIN_ACCEPT_ATTR)[0]!.textContent).toBe('Always allow (30 days / 100 uses)');
    expect(text(c.host)).toContain('Choose Always allow and Recued makes a rule');
  });

  it('a schedule\'s rule, and one that runs by itself, say so; a delete on one is only what the same run found', async () => {
    const reactive: ChainRuleRow = { ...scheduledRule, rule_id: 'rule-auto', words: undefined, recipe: { recipe_id: 'watch-mail', started: 'reactive' } };
    const h = mount({ suggestions: [], rules: [scheduledRule, reactive] });
    await h.panel.whenLoaded();
    const cards = all(h.host, CHAIN_RULE_ATTR);
    expect(text(cards[0]!)).toContain('File the bill, on its schedule');
    expect(text(cards[0]!)).toContain('Delete a task (only what the same run found itself)');
    expect(text(cards[0]!)).toContain('97 of 100 left');
    expect(text(cards[1]!)).toContain('watch-mail, when it runs by itself');
    expect(headings(h.host)).toEqual(['Recipes\' changes that go without asking']);
  });

  it('dismissing a recipe\'s suggestion asks once more, in its own words', async () => {
    const h = mount({ suggestions: [byHand], rules: [] });
    await h.panel.whenLoaded();
    all(h.host, CHAIN_DISMISS_ATTR)[0]!.click();
    expect(text(h.host)).toContain('Recued will not suggest this again.');
    expect(text(h.host)).not.toContain('this request');
    all(h.host, CHAIN_CONFIRM_ATTR)[0]!.click();
    await vi.waitFor(() => expect(h.dismiss).toHaveBeenCalledWith({ key_hash: 'kh-hand', part: 'all' }));
  });
});
