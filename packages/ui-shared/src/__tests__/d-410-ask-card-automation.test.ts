/** D-410 slice 4a, part 2 — an AI automation's ask on the shared card (§7, §15.5, §17.1). The card's projection matched
 *  only a recipe's ask, so an automation's read as its raw text: the Technical line in the open, the reply on one line
 *  with its line breaks gone, "open the chat in Recued" beside a link to it, and no Take over. The texts here are the
 *  gateway's, as the composed server wrote them (`d-410-slice-3-automation-composed.test.ts`).
 *
 *  The repo ships no DOM library: a fake document as the D-169 card tests build it, with what this card uses. */

import { RpcError } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import {
  renderAskCard,
  formatGoesAt,
  notifyFirstGoesLine,
  AI_AUTOMATION_LEAD_CASE_HELD_WORDS,
  AI_AUTOMATION_LEAD_TAKE_OVER_WORDS,
  AI_AUTOMATION_NOTICE_TAKE_OVER_WORDS,
  ASK_CARD_AGE_ATTR,
  ASK_CARD_GOAL_ATTR,
  ASK_CARD_GOES_ATTR,
  ASK_CARD_HELD_CALL_ATTR,
  ASK_CARD_HELD_CALLS_ATTR,
  ASK_CARD_CASE_ATTR,
  ASK_CARD_CASE_HELD_ATTR,
  ASK_CARD_CHAT_LINK_ATTR,
  ASK_CARD_CONFIRM_ATTR,
  ASK_CARD_DETAILS_ATTR,
  ASK_CARD_ERROR_ATTR,
  ASK_CARD_OPTION_ATTR,
  ASK_CARD_RECORD_LINK_ATTR,
  ASK_CARD_STYLES,
  ASK_CARD_SUMMARY_ATTR,
  ASK_CARD_TAKE_OVER_ATTR,
  ASK_CARD_WHY_ATTR,
  ASK_CARD_ADVICE_ATTR,
  type AskCardHandlers,
  type AskCardModel,
  type AskCardOptions,
} from '../approval-card/card.js';

interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  type: string;
  id: string;
  title: string;
  hidden: boolean;
  disabled: boolean;
  attrs: Map<string, string>;
  children: FakeEl[];
  listeners: Map<string, Array<() => void>>;
  setAttribute(k: string, v: string): void;
  removeAttribute(k: string): void;
  getAttribute(k: string): string | null;
  appendChild(c: FakeEl): FakeEl;
  addEventListener(type: string, fn: () => void): void;
  focus(): void;
  click(): void;
}

const makeDoc = (): { activeElement: FakeEl | null; createElement(tag: string): FakeEl } => {
  const doc = {
    activeElement: null as FakeEl | null,
    createElement(tag: string): FakeEl {
      const el: FakeEl = {
        tagName: tag.toUpperCase(), className: '', textContent: '', type: '', id: '', title: '', hidden: false,
        disabled: false, attrs: new Map(), children: [], listeners: new Map(),
        setAttribute(k, v) { el.attrs.set(k, v); },
        removeAttribute(k) { el.attrs.delete(k); },
        getAttribute(k) { return el.attrs.get(k) ?? null; },
        appendChild(c) { el.children.push(c); return c; },
        addEventListener(type, fn) { el.listeners.set(type, [...(el.listeners.get(type) ?? []), fn]); },
        focus() { doc.activeElement = el; },
        click() { if (!el.disabled) for (const fn of el.listeners.get('click') ?? []) fn(); },
      };
      return el;
    },
  };
  return doc;
};

const all = (root: FakeEl, out: FakeEl[] = []): FakeEl[] => {
  out.push(root);
  for (const child of root.children) all(child, out);
  return out;
};
const byAttr = (root: FakeEl, attr: string): FakeEl[] => all(root).filter((el) => el.attrs.has(attr));
const byClass = (root: FakeEl, cls: string): FakeEl[] => all(root).filter((el) => el.className.split(' ').includes(cls));
const rowsOf = (list: FakeEl): string[][] =>
  list.children.map((row) => row.children.map((cell) => cell.textContent));
const shownText = (root: FakeEl): string => all(root).map((el) => el.textContent).join('\n');
const option = (card: FakeEl, id: string): FakeEl =>
  byAttr(card, ASK_CARD_OPTION_ATTR).find((el) => el.getAttribute(ASK_CARD_OPTION_ATTR) === id)!;
const takeOver = (card: FakeEl): FakeEl | undefined => byAttr(card, ASK_CARD_TAKE_OVER_ATTR)[0];
const errorLine = (card: FakeEl): FakeEl => byAttr(card, ASK_CARD_ERROR_ATTR)[0]!;
const tick = async (n = 4): Promise<void> => { for (let i = 0; i < n; i += 1) await Promise.resolve(); };

const REPLY = 'Hello Ana,\n\nWe open 9 to 1 on Saturdays.\n\nSee you then!';
/** 2026-12-24 — how its grid came to it, marked as such by the server: under "The technical bits", and in no text. */
const WORKINGS = [
  { label: 'Case', value: 'Routine', detail: true as const },
  { label: 'Action', value: 'Reply, rank 4 of 5', detail: true as const },
  { label: 'Its grid', value: 'Ask until learned, from Balanced', detail: true as const },
];
const REASONS = [
  { label: 'Why', value: 'its settings ask you until you have approved this a few times' },
  { label: 'If you deny', value: 'the case becomes yours, and its AI only drafts in it until you hand it back' },
];
const WHY = [...WORKINGS, ...REASONS];
const replyText = (extra: string[] = []): string => [
  'Your AI automation wants to reply to an email.',
  'Write actions change data outside Recued, so Recued held it for you.',
  'Technical: tool case.reply.',
  '',
  '- Reply: Hello Ana, We open 9 to 1 on Saturdays. See you then!',
  '- To: ana@shop.example',
  '- Thread: “Quick question”',
  '',
  ...REASONS.map((row) => `- ${row.label}: ${row.value}`),
  ...extra,
  '',
  'To change it first, open the chat “Quick question” in Recued.',
  '',
  'Approve?',
].join('\n');

const replyAsk = (over: Partial<AskCardModel> = {}): AskCardModel => ({
  ask_id: 'ask-1',
  title: 'Approve: Reply to an email',
  text: replyText(),
  options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
  details: [
    { label: 'Reply', value: REPLY },
    { label: 'To', value: 'ana@shop.example' },
    { label: 'Thread', value: '“Quick question”' },
  ],
  ai_automation: { case_id: 'case_1', chat_session_id: 'chat_1', why: WHY },
  ...over,
});

const render = (
  model: AskCardModel,
  handlers: Partial<AskCardHandlers> = {},
  options: AskCardOptions = { chatHref: '#chat/session/chat_1/plan/plan_1', chatChangeable: true },
): FakeEl => renderAskCard(
  makeDoc() as unknown as Document, model, { onAnswer: vi.fn(), ...handlers }, options,
) as unknown as FakeEl;

it('D-430 asks for deliberate confirmation of access to future files even on an untiered card', () => {
  const onAnswer = vi.fn();
  const card = render({ ask_id: 'file', text: 'Upload these files?', options: [
    { id: 'approve', label: 'Approve once' },
    { id: 'allow_upload_any', label: 'Advanced · Always allow uploads of any readable file' },
    { id: 'deny', label: 'Deny' },
  ] }, { onAnswer });
  const all = option(card, 'allow_upload_any');
  all.click();
  expect(onAnswer).not.toHaveBeenCalled();
  expect(all.getAttribute('aria-pressed')).toBe('true');
  const warning = byClass(card, 'rx-ask-card-confirm')[0]!;
  expect(warning.hidden).toBe(false);
  expect(warning.textContent).toContain('now or in the future');
  all.click();
  expect(onAnswer.mock.calls[0]?.[0]).toBe('allow_upload_any');
});

describe('D-410 slice 4a, part 2 — an AI automation\'s ask on the card', () => {
  it('says what the reply does with the reply whole, why it asks, and keeps its ids in the technical bits', () => {
    const onAnswer = vi.fn();
    const card = render(replyAsk(), { onAnswer, onTakeOver: vi.fn(async () => {}) });

    expect(card.children.map((el) => el.className)).toEqual([
      'rx-ask-card-title', 'rx-ask-card-text', 'rx-ask-card-consequence', 'rx-ask-card-summary', 'rx-ask-card-why',
      'rx-ask-card-details', 'rx-ask-card-link', 'rx-ask-card-take-over', 'rx-ask-card-actions', 'rx-ask-card-confirm',
      'rx-ask-card-error',
    ]);
    expect(card.children[1]!.textContent).toBe('Your AI automation wants to reply to an email.');
    expect(card.children[2]!.textContent).toBe('Write actions change data outside Recued.');
    // The reply as the server gives it, its line breaks kept; the text's copy was cut to one line.
    expect(rowsOf(byAttr(card, ASK_CARD_SUMMARY_ATTR)[0]!)).toEqual([
      ['Reply', REPLY], ['To', 'ana@shop.example'], ['Thread', '“Quick question”'],
    ]);
    const why = byAttr(card, ASK_CARD_WHY_ATTR)[0]!;
    expect(why.getAttribute(ASK_CARD_WHY_ATTR)).toBe('ask-1');
    expect(why.children[0]!.textContent).toBe('Why it asks');
    expect(rowsOf(why.children[1]!)).toEqual(REASONS.map((row) => [row.label, row.value]));
    const technical = byAttr(card, ASK_CARD_DETAILS_ATTR)[0]!;
    expect(technical.children[0]!.textContent).toBe('The technical bits (4)');
    expect(rowsOf(technical.children[1]!)).toEqual([...WORKINGS.map((row) => [row.label, row.value]), ['Tool', 'case.reply']]);
    // Nothing of the text is said twice, and the question is the buttons'.
    const text = shownText(card);
    for (const gone of ['Technical: tool', '- Reply:', '- Case:', 'Approve?', 'To change it first']) {
      expect(text).not.toContain(gone);
    }
    const chat = byAttr(card, ASK_CARD_CHAT_LINK_ATTR)[0]!;
    expect([chat.getAttribute('href'), chat.textContent]).toEqual(['#chat/session/chat_1/plan/plan_1', 'Change it in Chat']);
    // One click approves, as any held chat write's ask did: its text names no tier the card arms a confirm on.
    option(card, 'approve').click();
    expect(onAnswer).toHaveBeenCalledWith('approve');
  });

  it('2026-12-24 — an ask with workings and no reason of its own has no empty "Why it asks"; an older one, unmarked, is as it was', () => {
    const only = render(replyAsk({ ai_automation: { case_id: 'case_1', chat_session_id: 'chat_1', why: WORKINGS } }));
    expect(byAttr(only, ASK_CARD_WHY_ATTR)).toEqual([]);
    expect(byAttr(only, ASK_CARD_DETAILS_ATTR)[0]!.children[0]!.textContent).toBe('The technical bits (4)');
    const older = render(replyAsk({ ai_automation: { case_id: 'case_1', chat_session_id: 'chat_1',
      why: WHY.map(({ label, value }) => ({ label, value })) } }));
    expect(rowsOf(byAttr(older, ASK_CARD_WHY_ATTR)[0]!.children[1]!)).toEqual(WHY.map((row) => [row.label, row.value]));
    expect(byAttr(older, ASK_CARD_DETAILS_ATTR)[0]!.children[0]!.textContent).toBe('The technical bits (1)');
  });

  it('keeps "open the chat" where the host links no Chat, and any paragraph it does not know', () => {
    const card = render(replyAsk({
      text: replyText(['', 'Warning: stored approval \'auto\' is below the write risk floor and was clamped.',
        '', '- Something: the server shows no row for']),
    }), {}, {});
    const paragraphs = byClass(card, 'rx-ask-card-text').map((el) => el.textContent);
    expect(paragraphs).toEqual([
      'Your AI automation wants to reply to an email.',
      'Warning: stored approval \'auto\' is below the write risk floor and was clamped.',
      '- Something: the server shows no row for',
      'To change it first, open the chat “Quick question” in Recued.',
    ]);
    expect(byAttr(card, ASK_CARD_CHAT_LINK_ATTR)).toEqual([]);
  });

  it('a task in a case: its argument in the open from the text, with its tool among the technical bits', () => {
    const card = render(replyAsk({
      title: 'Approve: Add a task',
      text: [
        'Your AI automation wants to add a task.',
        'Write actions change your data in Recued, so Recued held it for you.',
        'Technical: tool work.create.',
        '',
        '  title: Call Ana back about Saturday',
        '',
        '- Case: Routine',
        '- Action: Create inside, rank 2 of 5',
        '- Its grid: Auto, from Balanced',
        '- In rehearsal: every action asks until you switch Auto on',
        '- If you deny: the case becomes yours, and its AI only drafts in it until you hand it back',
        '',
        'Approve?',
      ].join('\n'),
      details: undefined,
      ai_automation: { case_id: 'case_1', chat_session_id: 'chat_1', why: [
        { label: 'Case', value: 'Routine' }, { label: 'Action', value: 'Create inside, rank 2 of 5' },
        { label: 'Its grid', value: 'Auto, from Balanced' },
        { label: 'In rehearsal', value: 'every action asks until you switch Auto on' },
        { label: 'If you deny', value: 'the case becomes yours, and its AI only drafts in it until you hand it back' },
      ] },
    }));
    expect(card.children[2]!.className).toBe('rx-ask-card-consequence rx-ask-card-consequence--local');
    expect(rowsOf(byAttr(card, ASK_CARD_SUMMARY_ATTR)[0]!)).toEqual([['Title', 'Call Ana back about Saturday']]);
    expect(rowsOf(byAttr(card, ASK_CARD_WHY_ATTR)[0]!.children[1]!).map(([label]) => label))
      .toEqual(['Case', 'Action', 'Its grid', 'In rehearsal', 'If you deny']);
    expect(rowsOf(byAttr(card, ASK_CARD_DETAILS_ATTR)[0]!.children[1]!))
      .toEqual([['Tool', 'work.create'], ['Title', 'Call Ana back about Saturday']]);
  });

  it('a text that does not open as a held call\'s is shown as it is, and Take over is still offered', () => {
    const card = render(replyAsk({ text: 'Something the card does not know.\n\n- Reply: kept' }),
      { onTakeOver: vi.fn(async () => {}) });
    expect(byClass(card, 'rx-ask-card-text').map((el) => el.textContent))
      .toEqual(['Something the card does not know.\n\n- Reply: kept']);
    expect(byAttr(card, ASK_CARD_WHY_ATTR)).toEqual([]);
    expect(takeOver(card)?.textContent).toBe('Take over');
  });

  it('any other ask is drawn as it was: no Take over, no reasons', () => {
    const card = render(replyAsk({ ai_automation: undefined }), { onTakeOver: vi.fn(async () => {}) });
    expect(takeOver(card)).toBeUndefined();
    expect(byAttr(card, ASK_CARD_WHY_ATTR)).toEqual([]);
    expect(byClass(card, 'rx-ask-card-text')[0]!.textContent).toBe(replyText());
  });
});

describe('D-410 slice 4a, part 2 — Take over on an AI automation\'s ask (ruling 15)', () => {
  it('says what it does, asks once, holds the answers while it runs, and says when it could not', async () => {
    let fail: (error: Error) => void = () => {};
    const onTakeOver = vi.fn(() => new Promise<void>((_resolve, reject) => { fail = reject; }));
    const onAnswer = vi.fn(async () => { throw new Error('offline'); });
    const card = render(replyAsk(), { onAnswer, onTakeOver });
    const button = takeOver(card)!;
    const hint = byClass(card, 'rx-ask-card-take-over-hint')[0]!;
    expect(hint.textContent)
      .toBe('You answer the case yourself: its asks are withdrawn, and a reply stays in its Chat as a draft.');
    expect(button.getAttribute('aria-describedby')).toBe(hint.id);
    expect(button.getAttribute('aria-label')).toBe('Take over: Approve: Reply to an email');

    button.click();
    button.click();
    option(card, 'approve').click();
    expect(onTakeOver).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();
    expect([button.textContent, button.getAttribute('aria-busy'), button.getAttribute('aria-label')])
      .toEqual(['Taking over…', 'true', 'Taking over…: Approve: Reply to an email']);
    expect(option(card, 'approve').getAttribute('aria-disabled')).toBe('true');

    fail(new Error('offline'));
    await tick();
    expect([errorLine(card).hidden, errorLine(card).textContent]).toEqual([false, 'Recued could not take it over. Try again.']);
    expect([button.textContent, button.getAttribute('aria-busy'), button.getAttribute('aria-disabled')])
      .toEqual(['Take over', null, null]);
    expect(button.getAttribute('aria-label')).toBe('Take over: Approve: Reply to an email');
    expect(option(card, 'approve').getAttribute('aria-disabled')).toBeNull();

    // An answer that fails after it says its own words.
    option(card, 'deny').click();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await tick();
    expect(errorLine(card).textContent).toBe('Recued could not send that. Try again.');
    expect(button.getAttribute('aria-disabled')).toBeNull();
  });

  it('in a case the owner holds already, it offers to withdraw what waits there', async () => {
    const card = render(replyAsk({ ai_automation: { case_id: 'case_1', handed_over: true, why: WHY } }),
      { onTakeOver: vi.fn(async () => { throw new Error('offline'); }) });
    const button = takeOver(card)!;
    expect(button.textContent).toBe('Withdraw it');
    expect(byClass(card, 'rx-ask-card-take-over-hint')[0]!.textContent)
      .toBe('The case is yours already. Withdrawn, a reply stays in its Chat as a draft.');
    button.click();
    expect([button.textContent, button.getAttribute('aria-label')]).toEqual(['Withdrawing…', 'Withdrawing…: Approve: Reply to an email']);
    await tick();
    expect(errorLine(card).textContent).toBe('Recued could not withdraw it. Try again.');
  });

  it('a host with no Take over (the Bridge\'s panel) offers none; a repaint while it runs stays busy', () => {
    expect(takeOver(render(replyAsk()))).toBeUndefined();
    const busy = render(replyAsk(), { onTakeOver: vi.fn(async () => {}) }, { takingOver: true });
    expect([takeOver(busy)!.textContent, takeOver(busy)!.getAttribute('aria-busy'), takeOver(busy)!.getAttribute('aria-disabled')])
      .toEqual(['Taking over…', 'true', 'true']);
    expect(takeOver(busy)!.getAttribute('aria-label')).toBe('Taking over…: Approve: Reply to an email');
    expect(option(busy, 'approve').getAttribute('aria-disabled')).toBe('true');
  });

  it('its styles lay the reasons out as rows and keep Take over off the answers\' row', () => {
    expect(ASK_CARD_STYLES).toContain('.rx-ask-card-why dl { display: grid;');
    expect(ASK_CARD_STYLES).toMatch(/\.rx-ask-card-take-over \{\n {2}display: flex;/u);
  });
});

describe('D-410 slice 4b — its case and its email, from the card (§15.5, §17.1)', () => {
  const CASE_LINE = 'Its case is the chat “Quick question” in Recued.';
  const named = (over: Partial<NonNullable<AskCardModel['ai_automation']>> = {}, text = replyText()): AskCardModel => replyAsk({
    text,
    ai_automation: {
      case_id: 'case_1', chat_session_id: 'chat_1', why: WHY, case_title: 'Quick question', record: { kind: 'email' }, ...over,
    },
  });
  const LINKS: AskCardOptions = {
    chatHref: '#chat/session/chat_1/plan/plan_1', chatChangeable: true,
    caseHref: '#chat/session/chat_1', recordHref: '#data/mail/record/work/mail%3Aabc',
  };
  /** A task's ask, as the gateway writes it: no change line, so its case is named by a sentence of its own; and no rows
   *  of the host's, as a reply has. */
  const task = (over: Partial<NonNullable<AskCardModel['ai_automation']>> = {}): AskCardModel =>
    ({ ...named({ record: undefined, ...over }, taskText), title: 'Approve: Add a task', details: undefined });
  const taskText = [
    'Your AI automation “Front desk” wants to add a task.',
    'Write actions change your data in Recued, so Recued held it for you.',
    'Technical: tool work.create.',
    '',
    '  title: Call Ana back about Saturday',
    '',
    ...REASONS.map((row) => `- ${row.label}: ${row.value}`),
    '',
    CASE_LINE,
    '',
    'Approve?',
  ].join('\n');

  it('names the case under what the call does, linked to its Chat, and links the email the reply answers', () => {
    const card = render(named(), { onTakeOver: vi.fn(async () => {}) }, LINKS);
    expect(card.children.map((el) => el.className)).toEqual([
      'rx-ask-card-title', 'rx-ask-card-text', 'rx-ask-card-consequence', 'rx-ask-card-case', 'rx-ask-card-summary',
      'rx-ask-card-why', 'rx-ask-card-details', 'rx-ask-card-link', 'rx-ask-card-link', 'rx-ask-card-take-over',
      'rx-ask-card-actions', 'rx-ask-card-confirm', 'rx-ask-card-error',
    ]);
    const line = byAttr(card, ASK_CARD_CASE_ATTR)[0]!;
    expect([line.tagName, line.getAttribute('href'), line.textContent, line.getAttribute(ASK_CARD_CASE_ATTR)])
      .toEqual(['A', '#chat/session/chat_1', 'Its case: “Quick question”', 'ask-1']);
    const email = byAttr(card, ASK_CARD_RECORD_LINK_ATTR)[0]!;
    expect([email.tagName, email.getAttribute('href'), email.textContent, email.getAttribute(ASK_CARD_RECORD_LINK_ATTR)])
      .toEqual(['A', '#data/mail/record/work/mail%3Aabc', 'Open the email', 'ask-1']);
    expect(email.getAttribute('aria-label')).toBe('Open the email it answers: Approve: Reply to an email');
    // After the Chat's link, the one the reply is changed by.
    expect(card.children.indexOf(email)).toBe(card.children.indexOf(byAttr(card, ASK_CARD_CHAT_LINK_ATTR)[0]!) + 1);
  });

  it('a task names its case in place of the text\'s sentence, which is not said twice; it has no email to open', () => {
    const card = render(task(), {}, { caseHref: '#chat/session/chat_1' });
    expect(byClass(card, 'rx-ask-card-text').map((el) => el.textContent))
      .toEqual(['Your AI automation “Front desk” wants to add a task.']);
    expect(shownText(card)).not.toContain('Its case is the chat');
    expect(byAttr(card, ASK_CARD_CASE_ATTR)[0]!.textContent).toBe('Its case: “Quick question”');
    expect(byAttr(card, ASK_CARD_RECORD_LINK_ATTR)).toEqual([]);
    // Unnamed, the case is the text's sentence, kept as written.
    const unnamed = render(task({ case_title: undefined }), {}, { caseHref: '#chat/session/chat_1' });
    expect(byAttr(unnamed, ASK_CARD_CASE_ATTR)).toEqual([]);
    expect(byClass(unnamed, 'rx-ask-card-text').map((el) => el.textContent)).toContain(CASE_LINE);
  });

  it('the case as its Chat is titled now, on one line; a host with no Chat to open names it unlinked', () => {
    const card = render(task({ case_title: '  Ana asks\n about  Saturday ' }), {}, {});
    const line = byAttr(card, ASK_CARD_CASE_ATTR)[0]!;
    expect([line.tagName, line.getAttribute('href'), line.textContent]).toEqual(['P', null, 'Its case: “Ana asks about Saturday”']);
    // The renamed Chat's name, never the old one in the text.
    expect(shownText(card)).not.toContain('Quick question”');
    expect(byAttr(render(named({ case_title: ' \n ' }), {}, LINKS), ASK_CARD_CASE_ATTR)).toEqual([]);
  });

  it('links only to the app\'s own pages: anything else is named without a link, or not linked at all', () => {
    for (const href of ['https://evil.example/#chat/session/x', 'javascript:alert(1)', '#data/mail/record/work/x', '']) {
      const line = byAttr(render(named(), {}, { ...LINKS, caseHref: href }), ASK_CARD_CASE_ATTR)[0]!;
      expect([line.tagName, line.getAttribute('href')], href).toEqual(['P', null]);
    }
    for (const href of ['https://evil.example/#data/x', 'javascript:alert(1)', '#chat/session/chat_1', '']) {
      expect(byAttr(render(named(), {}, { ...LINKS, recordHref: href }), ASK_CARD_RECORD_LINK_ATTR), href).toEqual([]);
    }
    // A record of a kind the card does not know, or none, is shown as nothing, whatever the host links.
    for (const record of [{ kind: 'deal' }, undefined]) {
      expect(byAttr(render(named({ record }), {}, LINKS), ASK_CARD_RECORD_LINK_ATTR)).toEqual([]);
    }
  });

  it('any other ask is drawn as it was, whatever links the host passes', () => {
    const card = render(replyAsk({ ai_automation: undefined }), {}, LINKS);
    expect(byAttr(card, ASK_CARD_CASE_ATTR)).toEqual([]);
    expect(byAttr(card, ASK_CARD_RECORD_LINK_ATTR)).toEqual([]);
  });

  it('its styles keep a long name inside the card', () => {
    expect(ASK_CARD_STYLES).toMatch(/\.rx-ask-card-case \{[^}]*overflow-wrap: anywhere;/u);
    expect(ASK_CARD_STYLES).toMatch(/\.rx-ask-card-case \{[^}]*min-width: 0;/u);
  });
});

describe('D-410 part 5b, step 4 — a lead\'s ask on the card (§7.3)', () => {
  // As the server words it (`aiAutomationLeadAskMessage`): who and the lead's line, how the case stood when it was
  // raised, and what Create the lead does.
  const LEAD_TEXT = [
    '“Oak desks” is a lead: oak desks, 20 units.',
    'Read from mail that passed its sender check. The automation keeps answering from your notes; take the case over in'
      + ' its Chat to answer it yourself.',
    'Create the lead makes a task in Recued for them.',
  ].join('\n');
  const leadAsk = (over: Partial<NonNullable<AskCardModel['ai_automation']>> = {}): AskCardModel => ({
    ask_id: 'ask-lead',
    title: 'AI automation: a new lead',
    text: LEAD_TEXT,
    options: [{ id: 'create_lead', label: 'Create the lead' }, { id: 'not_a_lead', label: 'Not a lead' }],
    ai_automation: { case_id: 'case_1', chat_session_id: 'chat_1', lead: true, why: [], case_title: 'Oak desks', ...over },
  });
  const CHAT = { caseHref: '#chat/session/chat_1' };

  it('shows its text as it is, then its case linked to its Chat, and offers Take over, saying the ask stays', async () => {
    const onTakeOver = vi.fn(async () => {});
    const onAnswer = vi.fn();
    const card = render(leadAsk(), { onTakeOver, onAnswer }, CHAT);
    const texts = byClass(card, 'rx-ask-card-text');
    expect(texts.map((el) => el.textContent)).toEqual([LEAD_TEXT]);
    const [line] = byAttr(card, ASK_CARD_CASE_ATTR);
    expect([line!.tagName, line!.getAttribute('href'), line!.textContent])
      .toEqual(['A', '#chat/session/chat_1', 'Its case: “Oak desks”']);
    expect(card.children.indexOf(line!)).toBe(card.children.indexOf(texts[0]!) + 1);
    // No reasons, no details: it holds no call.
    expect([byAttr(card, ASK_CARD_WHY_ATTR), byAttr(card, ASK_CARD_DETAILS_ATTR), byAttr(card, ASK_CARD_SUMMARY_ATTR)])
      .toEqual([[], [], []]);
    const button = takeOver(card)!;
    expect(button.textContent).toBe('Take over');
    expect(byClass(card, 'rx-ask-card-take-over-hint')[0]!.textContent).toBe('You answer the case yourself: its other asks are'
      + ' withdrawn, and a reply stays in its Chat as a draft. This ask stays until you answer it.');
    expect(AI_AUTOMATION_LEAD_TAKE_OVER_WORDS).toBe(byClass(card, 'rx-ask-card-take-over-hint')[0]!.textContent);
    expect(byAttr(card, ASK_CARD_CASE_HELD_ATTR)).toEqual([]);
    button.click();
    expect(onTakeOver).toHaveBeenCalledTimes(1);
    expect(onAnswer).not.toHaveBeenCalled();
    // Its answers are its own.
    expect(byAttr(card, ASK_CARD_OPTION_ATTR).map((el) => el.textContent)).toEqual(['Create the lead', 'Not a lead']);
  });

  it('in a case the owner holds: no Take over, but a line saying the case is theirs, which its text may not', () => {
    const card = render(leadAsk({ handed_over: true }), { onTakeOver: vi.fn(async () => {}) }, CHAT);
    expect(takeOver(card)).toBeUndefined();
    const [held] = byAttr(card, ASK_CARD_CASE_HELD_ATTR);
    expect([held!.textContent, held!.getAttribute(ASK_CARD_CASE_HELD_ATTR)])
      .toEqual(['The case is yours: the automation only drafts in it.', 'ask-lead']);
    expect(AI_AUTOMATION_LEAD_CASE_HELD_WORDS).toBe(held!.textContent);
    expect(byAttr(card, ASK_CARD_OPTION_ATTR).map((el) => el.textContent)).toEqual(['Create the lead', 'Not a lead']);
    expect(byAttr(card, ASK_CARD_CASE_ATTR)).toHaveLength(1);
    // A host with no Take over (the Bridge's panel) says it too: it is true wherever the card is shown.
    expect(byAttr(render(leadAsk({ handed_over: true }), {}, {}), ASK_CARD_CASE_HELD_ATTR)).toHaveLength(1);
  });

  it('a host with no Take over offers none; one with no Chat to open names the case unlinked; untitled, not at all', () => {
    const card = render(leadAsk(), {}, {});
    expect(takeOver(card)).toBeUndefined();
    const [line] = byAttr(card, ASK_CARD_CASE_ATTR);
    expect([line!.tagName, line!.getAttribute('href'), line!.textContent]).toEqual(['P', null, 'Its case: “Oak desks”']);
    expect(byAttr(render(leadAsk({ case_title: undefined }), {}, CHAT), ASK_CARD_CASE_ATTR)).toEqual([]);
  });

  it('a held call\'s Take over is as it was, whatever a lead\'s says', () => {
    const card = render(replyAsk(), { onTakeOver: vi.fn(async () => {}) });
    expect(byClass(card, 'rx-ask-card-take-over-hint')[0]!.textContent)
      .toBe('You answer the case yourself: its asks are withdrawn, and a reply stays in its Chat as a draft.');
    expect(byAttr(card, ASK_CARD_CASE_HELD_ATTR)).toEqual([]);
    const held = render(replyAsk({ ai_automation: { case_id: 'case_1', handed_over: true, why: WHY } }), { onTakeOver: vi.fn(async () => {}) });
    expect(takeOver(held)?.textContent).toBe('Withdraw it');
    expect(byAttr(held, ASK_CARD_CASE_HELD_ATTR)).toEqual([]);
  });
});

describe('D-410 ruling 17, part 4c — an answer the owner cancelled in the warning before it', () => {
  it('leaves the card as it was, unanswered and saying nothing; a failure of any other kind still says so', async () => {
    // A trigger's run asks, offering its Always allow; the warning before that answer was cancelled.
    const { ai_automation: _automation, ...plain } = replyAsk();
    const onAnswer = vi.fn<(optionId: string, note?: string) => Promise<void>>()
      .mockRejectedValueOnce(new RpcError('aborted', 'Nothing was changed.'))
      .mockRejectedValueOnce(new Error('offline'));
    const card = render({ ...plain, options: [{ id: 'approve', label: 'Approve' },
      { id: 'allow_trigger', label: 'Always allow for this trigger' }, { id: 'deny', label: 'Deny' }] }, { onAnswer });
    const always = (): void => { option(card, 'allow_trigger').click(); option(card, 'allow_trigger').click(); };
    always();
    expect(option(card, 'approve').getAttribute('aria-disabled')).toBe('true');
    await tick();
    expect(onAnswer).toHaveBeenCalledWith('allow_trigger');
    expect(errorLine(card).hidden).toBe(true);
    expect([option(card, 'allow_trigger').textContent, option(card, 'allow_trigger').getAttribute('aria-disabled'),
      option(card, 'approve').getAttribute('aria-disabled')]).toEqual(['Always allow for this trigger', null, null]);
    // It is asked about again too: the owner took the whole answer back.
    expect(byAttr(card, ASK_CARD_CONFIRM_ATTR)[0]!.hidden).toBe(true);
    // Answered again, and failing for another reason: said so, and one click tries it once more.
    always();
    await tick();
    expect([errorLine(card).hidden, errorLine(card).textContent]).toEqual([false, 'Recued could not send that. Try again.']);
    expect(option(card, 'allow_trigger').textContent).toBe('Confirm: Always allow for this trigger');
  });
});

describe('D-410 ruling 19 — the AI\'s advice on the ask', () => {
  const READY = {
    state: 'ready' as const, lean: 'closer' as const,
    points: ['The email asks for £15 back; the refund is £150.', 'It is the first refund for this customer.'],
    read: { message: { from: 'ana@shop.example' } },
  };
  const adviceOf = (card: FakeEl): FakeEl | undefined => byAttr(card, ASK_CARD_ADVICE_ATTR)[0];
  const at = (card: FakeEl, el: FakeEl | undefined): number => card.children.indexOf(el!);

  it('on an ordinary ask: its lean in words, its points and what it read, after what the call does', () => {
    const card = render(replyAsk({ ai_automation: undefined, details: undefined, advice: READY,
      text: 'Recipe r wants to run acme.refund.create (step refund).\nThis sends money, so Recued held it for you.\n\nApprove?' }));
    const box = adviceOf(card)!;
    expect(box.attrs.get(ASK_CARD_ADVICE_ATTR)).toBe('ask-1');
    expect(byClass(box, 'rx-ask-card-advice-title')[0]!.textContent).toBe('Recued\'s AI: look closer');
    expect(all(box).filter((el) => el.tagName.toLowerCase() === 'li').map((el) => el.textContent)).toEqual(READY.points);
    expect(byClass(box, 'rx-ask-card-advice-read')[0]!.textContent)
      .toBe('It read the action and the email from ana@shop.example, which they wrote. It decides nothing: you do.');
    const summary = byAttr(card, ASK_CARD_SUMMARY_ATTR)[0];
    const details = byAttr(card, ASK_CARD_DETAILS_ATTR)[0];
    expect(at(card, summary)).toBeLessThan(at(card, box));
    expect(at(card, box)).toBeLessThan(at(card, details));
  });

  it('on an AI automation\'s ask: after why it asks; a routine lean drawn as plainly as any, never as a pass', () => {
    const card = render(replyAsk({ advice: { ...READY, lean: 'routine', points: [], read: {} } }));
    const box = adviceOf(card)!;
    expect(at(card, byAttr(card, ASK_CARD_WHY_ATTR)[0])).toBeLessThan(at(card, box));
    expect(byClass(box, 'rx-ask-card-advice-title')[0]!.textContent).toBe('Recued\'s AI: looks routine');
    expect(all(box).filter((el) => el.tagName.toLowerCase() === 'ul')).toEqual([]);
    expect(byClass(box, 'rx-ask-card-advice-read')[0]!.textContent).toBe('It read the action. It decides nothing: you do.');
    expect(ASK_CARD_STYLES).toContain('.rx-ask-card-advice {');
    expect(ASK_CARD_STYLES).not.toContain('.rx-ask-card-advice--routine');
  });

  it('on an ask Recued shows as its text: after the text', () => {
    const card = render(replyAsk({ ai_automation: undefined, advice: READY }));
    expect(at(card, byClass(card, 'rx-ask-card-text')[0])).toBeLessThan(at(card, adviceOf(card)));
  });

  it('while it is read, and when it could not be, one line each; an ask with none shows nothing', () => {
    expect(shownText(adviceOf(render(replyAsk({ ai_automation: undefined, advice: { state: 'reading' } })))!))
      .toBe('\nRecued\'s AI is reading this ask…');
    const unread = adviceOf(render(replyAsk({ ai_automation: undefined, advice: { state: 'unread', reason: 'AI is paused' } })))!;
    expect(byClass(unread, 'rx-ask-card-advice-title')[0]!.textContent).toBe('No advice from Recued\'s AI: AI is paused.');
    expect(all(unread)).toHaveLength(2);
    expect(adviceOf(render(replyAsk({ ai_automation: undefined })))).toBeUndefined();
  });
});

describe('D-410 slice 10 — the notice of a call held for its time, on the card (§4.1, §15.5)', () => {
  // As the server words it (`notifyFirstNoticeOf`): its call's ask, its "Approve?" replaced by when it goes.
  const NOTICE_TEXT = replyText().replace(/\n\nApprove\?$/u, '\n\nThis goes in 10 minutes unless you stop it.');
  const NOW = new Date(2026, 11, 8, 14, 0).getTime();
  const GOES = new Date(2026, 11, 8, 14, 5).getTime();
  const noticeAsk = (over: Partial<NonNullable<AskCardModel['ai_automation']>> = {}): AskCardModel => ({
    ...replyAsk(),
    ask_id: 'ask-notice',
    title: 'Goes in 10 minutes: Reply to an email',
    text: NOTICE_TEXT,
    created_at: NOW - 3 * 60_000,
    options: [{ id: 'stop', label: 'Stop' }, { id: 'stop_all', label: 'Stop all' }],
    ai_automation: { case_id: 'case_1', chat_session_id: 'chat_1', why: [], case_title: 'Quick question', notify_first: { goes_at: GOES }, ...over },
  });
  const at = (options: AskCardOptions = {}): AskCardOptions => ({ chatHref: '#chat/session/chat_1/plan/plan_1', chatChangeable: true, now: NOW, ...options });

  it('says when it goes unless you stop it, in place of how long it waited: it waits for its time, not for you', () => {
    const card = render(noticeAsk(), {}, at());
    const [goes] = byAttr(card, ASK_CARD_GOES_ATTR);
    expect(goes!.getAttribute(ASK_CARD_GOES_ATTR)).toBe('ask-notice');
    expect(goes!.textContent).toBe(`Goes ${formatGoesAt(GOES, NOW)} unless you stop it`);
    expect(goes!.textContent).toMatch(/^Goes at \S/u);
    expect(goes!.title).toBe(new Date(GOES).toLocaleString());
    expect(byAttr(card, ASK_CARD_AGE_ATTR)).toEqual([]);
    expect(shownText(card)).not.toMatch(/Waiting \d|Raised just now/u);
    // Asked nothing: no reasons, and its own answers.
    expect(byAttr(card, ASK_CARD_WHY_ATTR)).toEqual([]);
    expect(byAttr(card, ASK_CARD_OPTION_ATTR).map((el) => el.textContent)).toEqual(['Stop', 'Stop all']);
    // Another day says its day.
    const tomorrow = render(noticeAsk({ notify_first: { goes_at: GOES + 24 * 3_600_000 } }), {}, at());
    expect(byAttr(tomorrow, ASK_CARD_GOES_ATTR)[0]!.textContent).toMatch(/^Goes on .+ at .+ unless you stop it$/u);
  });

  it('before its time is kept, it says it goes unless you stop it, and no time', () => {
    for (const notify_first of [{}, { goes_at: Number.NaN }]) {
      const card = render(noticeAsk({ notify_first }), {}, at());
      expect(byAttr(card, ASK_CARD_GOES_ATTR)[0]!.textContent, JSON.stringify(notify_first)).toBe('Goes unless you stop it');
      expect(byAttr(card, ASK_CARD_GOES_ATTR)[0]!.title).toBe('');
    }
    expect(notifyFirstGoesLine(undefined, NOW)).toBe('Goes unless you stop it');
  });

  it('Take over says the call does not go, and a held call\'s card keeps its age and its words', () => {
    const card = render(noticeAsk(), { onTakeOver: vi.fn(async () => {}) }, at());
    expect(takeOver(card)!.textContent).toBe('Take over');
    expect(byClass(card, 'rx-ask-card-take-over-hint')[0]!.textContent).toBe(AI_AUTOMATION_NOTICE_TAKE_OVER_WORDS);
    expect(AI_AUTOMATION_NOTICE_TAKE_OVER_WORDS).toBe('You answer the case yourself: it does not go, its other asks are'
      + ' withdrawn, and a reply stays in its Chat as a draft.');
    const held = render(replyAsk({ created_at: NOW - 3 * 60_000 }), { onTakeOver: vi.fn(async () => {}) }, at());
    expect(byAttr(held, ASK_CARD_GOES_ATTR)).toEqual([]);
    expect(byAttr(held, ASK_CARD_AGE_ATTR)[0]!.textContent).toBe('Waiting 3m');
    expect(byClass(held, 'rx-ask-card-take-over-hint')[0]!.textContent)
      .toBe('You answer the case yourself: its asks are withdrawn, and a reply stays in its Chat as a draft.');
  });

  it('shows what its call does from its text, as its call\'s ask did, with its case linked to its Chat', () => {
    const card = render(noticeAsk(), {}, at({ caseHref: '#chat/session/chat_1' }));
    expect(byAttr(card, ASK_CARD_CASE_ATTR)[0]!.textContent).toBe('Its case: “Quick question”');
    expect(shownText(card)).toContain('Hello Ana,');
    expect(shownText(card)).not.toContain('Approve?');
  });
});

describe('D-410 slice 10, part 3 — a batch an AI automation held past its limits: Release or Hold (§17.1)', () => {
  /** The batch's ask as the gateway words it (`packages/gateway/src/__tests__/d-410-slice-10-held-batch.test.ts`). */
  const heldBatch = (): AskCardModel => ({
    ask_id: 'ask-b',
    title: 'Release or hold: Reply to an email, 2 actions',
    text: [
      'Your AI automation “Front desk” wants to reply to an email 2 times, past its limits.',
      'Write actions change data outside Recued, so Recued held them for you.',
      'Technical: tool case.reply.',
      '',
      '  1. body: We open 9 to 1 on Saturdays. · to: guest1@shop.example',
      '  2. body: Your order ships on Monday. · to: guest2@shop.example',
      '',
      'Each came after the automation had done as much on its own as its limits allow, so Recued kept them to ask you once.',
      '',
      'Hold keeps each one waiting for you in Approvals and in its case, with no notice of its own.',
      '',
      'Release all 2, or hold them?',
    ].join('\n'),
    options: [{ id: 'release', label: 'Release' }, { id: 'hold', label: 'Hold' }],
  });
  const answering = () => vi.fn(() => new Promise<void>(() => {}));

  it('Release lets every call go: an approving answer, one click as Approve is on an automation\'s ask (§17.1)', () => {
    const onAnswer = answering();
    const card = render(heldBatch(), { onAnswer });
    const release = option(card, 'release');
    expect([release.className, release.getAttribute('data-intent')])
      .toEqual(['rx-ask-card-btn rx-ask-card-btn--approve', 'approve']);
    release.click();
    expect(onAnswer).toHaveBeenCalledWith('release');
    expect([release.textContent, release.getAttribute('aria-busy')]).toEqual(['Releasing…', 'true']);
    expect(option(card, 'hold').getAttribute('aria-disabled')).toBe('true');
  });

  it('what cannot be undone asks a second click for Release, as it does for Approve, and none for Hold', () => {
    const removals = { ...heldBatch(), title: 'Release or hold: Remove an event, 2 actions — cannot be undone' };
    const onAnswer = answering();
    const card = render(removals, { onAnswer });
    const release = option(card, 'release');
    release.click();
    expect(onAnswer).not.toHaveBeenCalled();
    expect(release.textContent).toBe('Confirm: Release');
    release.click();
    expect(onAnswer).toHaveBeenCalledWith('release');

    const held = answering();
    option(render(removals, { onAnswer: held }), 'hold').click();
    expect(held).toHaveBeenCalledWith('hold');
  });

  it('Hold lets none go and refuses none: neither approving nor refusing, it answers at once and says it is holding',
    () => {
      const onAnswer = answering();
      const card = render(heldBatch(), { onAnswer });
      const hold = option(card, 'hold');
      expect([hold.className, hold.getAttribute('data-intent')]).toEqual(['rx-ask-card-btn rx-ask-card-btn--neutral', 'neutral']);
      hold.click();
      expect(onAnswer).toHaveBeenCalledWith('hold');
      expect([hold.textContent, hold.getAttribute('aria-busy')]).toEqual(['Holding…', 'true']);
    });

  it('control: any other answer that neither approves nor refuses still says it is submitting while it runs', () => {
    const onAnswer = answering();
    const card = render({ ask_id: 'ask-p', title: 'A pack asks', text: 'Pick one.',
      options: [{ id: 'later', label: 'Remind me later' }] }, { onAnswer });
    option(card, 'later').click();
    expect(option(card, 'later').textContent).toBe('Submitting…');
  });
});

describe('D-410 slice 10, part 3 — a held batch\'s card lists each call\'s case (§17.1)', () => {
  const batch = (calls: AskCardModel['held_batch']): AskCardModel => ({
    ask_id: 'ask-b', title: 'Release or hold: Reply to an email, 3 actions',
    text: 'Your AI automation “Front desk” wants to reply to an email 3 times, past its limits.\n\nRelease all 3, or hold them?',
    options: [{ id: 'release', label: 'Release' }, { id: 'hold', label: 'Hold' }],
    ...(calls !== undefined ? { held_batch: calls } : {}),
  });
  const listed = (card: FakeEl) => byAttr(card, ASK_CARD_HELD_CALL_ATTR).map((item) => {
    const [n, name] = item.children;
    return [item.getAttribute(ASK_CARD_HELD_CALL_ATTR), n!.textContent, name!.tagName, name!.getAttribute('href'), name!.textContent];
  });

  it('by each call\'s number in its text, its case by its Chat\'s name, linked where the host gives a Chat', () => {
    const heldCallHref = vi.fn((call: { chat_session_id?: string }) =>
      call.chat_session_id === undefined ? undefined : `#chat/session/${call.chat_session_id}`);
    const card = render(batch({ calls: [
      { n: 1, case_id: 'case_1', chat_session_id: 'chat_1', case_title: '  Quick\n question ' },
      // A case with no Chat: named, never linked.
      { n: 2, case_id: 'case_2', case_title: 'Call Ana back' },
      // A Chat with no title yet.
      { n: 3, case_id: 'case_3', chat_session_id: 'chat_3' },
    ] }), {}, { heldCallHref });
    const box = byAttr(card, ASK_CARD_HELD_CALLS_ATTR)[0]!;
    expect([box.getAttribute(ASK_CARD_HELD_CALLS_ATTR), box.children[0]!.textContent]).toEqual(['ask-b', 'Each call\'s case']);
    expect(listed(card)).toEqual([
      ['1', '1.', 'A', '#chat/session/chat_1', '“Quick question”'],
      ['2', '2.', 'SPAN', null, '“Call Ana back”'],
      ['3', '3.', 'A', '#chat/session/chat_3', 'Its case'],
    ]);
  });

  it('a link that is not to a Chat in the app is dropped, and a host that gives no link names each case', () => {
    const calls = { calls: [{ n: 1, case_id: 'case_1', chat_session_id: 'chat_1', case_title: 'Quick question' }] };
    expect(listed(render(batch(calls), {}, { heldCallHref: () => 'https://elsewhere.example/chat_1' })))
      .toEqual([['1', '1.', 'SPAN', null, '“Quick question”']]);
    expect(listed(render(batch(calls), {}, {}))).toEqual([['1', '1.', 'SPAN', null, '“Quick question”']]);
  });

  it('control: an ask with no calls listed has no list', () => {
    expect(byAttr(render(batch(undefined)), ASK_CARD_HELD_CALLS_ATTR)).toEqual([]);
    expect(byAttr(render(batch({ calls: [] })), ASK_CARD_HELD_CALLS_ATTR)).toEqual([]);
  });
});

describe('D-410 part 5d, step 4a — an order\'s ask to send its document, on the card (§7.6)', () => {
  const FILE = `#data/files/record/received/file%3A${'a'.repeat(32)}/preview`;
  const sendAsk = (over: Partial<NonNullable<AskCardModel['ai_automation']>> = {}): AskCardModel => ({
    ask_id: 'ask-send',
    title: 'Send the document for One research brief?',
    text: `To: hannah@mailbox.example\nDocument: The PDF · SHA-256 ${'b'.repeat(64)}`,
    options: [{ id: 'yes', label: 'Send it' }, { id: 'no', label: 'Not this one' }],
    ai_automation: { case_id: 'case_1', order: true, why: [], record: { kind: 'file' }, ...over },
  });

  it('links the document it would send, to read before it goes, and offers no Take over even where the host does', () => {
    const card = render(sendAsk(), { onTakeOver: vi.fn(async () => {}) }, { recordHref: FILE });
    const [link] = byAttr(card, ASK_CARD_RECORD_LINK_ATTR);
    expect([link!.tagName, link!.getAttribute('href'), link!.textContent]).toEqual(['A', FILE, 'Read the document']);
    expect(link!.getAttribute('aria-label')).toMatch(/^Read the document it would send/u);
    expect(takeOver(card)).toBeUndefined();
    expect(byClass(card, 'rx-ask-card-take-over-hint')).toEqual([]);
    expect(byClass(card, 'rx-ask-card-text').map((el) => el.textContent)).toEqual([sendAsk().text]);
  });

  it('links only to the app\'s own pages; making it names no file', () => {
    expect(byAttr(render(sendAsk(), {}, { recordHref: 'https://elsewhere.example/file' }), ASK_CARD_RECORD_LINK_ATTR)).toEqual([]);
    expect(byAttr(render(sendAsk({ record: undefined }), {}, { recordHref: FILE }), ASK_CARD_RECORD_LINK_ATTR)).toEqual([]);
  });
});

describe('D-419 §5.11 — which goal an ask serves, on its card', () => {
  const goals = [{ goal_id: 'goal_00001', words: 'Everything clients owe us,\n paid by 31 January' }, { goal_id: 'goal_00002', words: 'Ten new clients' }];
  const lines = (card: FakeEl) => byAttr(card, ASK_CARD_GOAL_ATTR).map((el) => [el.tagName, el.getAttribute('href'), el.textContent]);
  const goalHref = (goal_id: string): string => `#automation/goals/${goal_id}`;
  const recipeAsk: AskCardModel = { ask_id: 'ask-run', title: 'Approve: Send mail', options: [{ id: 'yes', label: 'Approve' }],
    text: 'Send an email to ana@shop.example?', goals };

  it('names each goal under the title, linked to its page, on an automation\'s call and on any other ask', () => {
    for (const ask of [replyAsk({ goals }), recipeAsk]) {
      const card = render(ask, {}, { goalHref });
      expect(lines(card)).toEqual([
        ['A', '#automation/goals/goal_00001', 'For your goal “Everything clients owe us, paid by 31 January”'],
        ['A', '#automation/goals/goal_00002', 'For your goal “Ten new clients”'],
      ]);
      // Before what it would do, which is read with that in mind.
      const drawn = all(card);
      expect(drawn.indexOf(byAttr(card, ASK_CARD_GOAL_ATTR)[0]!)).toBeLessThan(drawn.indexOf(byClass(card, 'rx-ask-card-text')[0]!));
    }
  });

  it('a host with no such page names it, and a link out of Automation is dropped', () => {
    for (const options of [{}, { goalHref: () => 'https://elsewhere.example/goal' }, { goalHref: () => '#chat/session/1' }]) {
      expect(lines(render({ ...recipeAsk, goals: [goals[1]!] }, {}, options))).toEqual([['P', null, 'For your goal “Ten new clients”']]);
    }
  });

  it('control: an ask that serves none has no line', () => {
    const { goals: _goals, ...plain } = recipeAsk;
    expect(lines(render(plain, {}, { goalHref }))).toEqual([]);
    expect(lines(render({ ...plain, goals: [] }, {}, { goalHref }))).toEqual([]);
  });
});
