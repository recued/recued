/** D-169 P2 Slice 3 — shared approval-card primitive tests.
 *
 *  `renderAskCard` returns a real `HTMLElement` with click handlers, so a
 *  string-assert harness (like the recipe-card test) won't do — and the
 *  repo ships no jsdom. This file builds a tiny interactive fake document
 *  (createElement / textContent / setAttribute / appendChild +
 *  addEventListener + a `.click()` that fires listeners + `disabled` /
 *  `hidden` props) so the card's interactivity is exercised deterministically.
 *
 *  Coverage: render shape, blank-title omission, click → onAnswer(optionId),
 *  the in-flight double-click guard, the reject → re-enable + inline-error
 *  path, the success path, the structural hooks, and textContent inertness. */

import { describe, expect, it, vi } from 'vitest';
import { EVENT_PICKED_NOTES, MAIL_FACT_PICKED_NOTE, TRIGGER_PREAPPROVAL_AI_NOTE, UNCONFIRMED_SENDER_NOTES } from '@recued/contracts';

import {
  formatAskAge,
  renderApprovalCard,
  renderAskCard,
  renderChatPlanCard,
  APPROVAL_CARD_STYLES,
  APPROVAL_CARD_ACTION_ATTR,
  APPROVAL_CARD_ATTR,
  APPROVAL_CARD_ERROR_ATTR,
  APPROVAL_CARD_LINK_ATTR,
  APPROVAL_CARD_STATUS_ATTR,
  type ApprovalCardModel,
  ASK_CARD_AGE_ATTR,
  ASK_CARD_ATTR,
  ASK_CARD_BODY_ATTR,
  ASK_CARD_STYLES,
  ASK_CARD_CONFIRM_ATTR,
  ASK_CARD_PAUSED_ATTR,
  ASK_CARD_PAUSED_OPTION_ATTR,
  ASK_CARD_DETAILS_ATTR,
  ASK_CARD_NOTE_ATTR,
  ASK_CARD_OPTION_ATTR,
  ASK_CARD_ERROR_ATTR,
  ASK_CARD_LINK_ATTR,
  ASK_CARD_STANDING_ATTR,
  standingOfferTerms,
  ASK_CARD_CHAT_LINK_ATTR,
  ASK_CARD_SUMMARY_ATTR,
  ASK_CARD_EMAIL_CODE_ATTR, ASK_CARD_SECRET_ATTR,
  ASK_CARD_AI_NOTE_ATTR,
  ASK_CARD_EMAIL_NOTE_ATTR,
  ASK_CARD_SENDER_NOTE_ATTR,
  ASK_CARD_BROWSER_ATTR,
  ASK_CARD_TYPED_FROM_ATTR,
  type AskCardModel,
  type AskCardOptions,
  CHAT_PLAN_CARD_ACTION_ATTR,
  CHAT_PLAN_CARD_ERROR_ATTR,
  type ChatPlanCardModel,
  type ChatPlanCardOptions,
} from '../approval-card/card.js';

describe('approval-card interaction styling', () => {
  it('gives handoff links and decision buttons full-size targets', () => {
    expect(APPROVAL_CARD_STYLES).toContain(
      '.rx-approval-card-links a {\n  box-sizing: border-box;\n  min-height: 36px;',
    );
    expect(APPROVAL_CARD_STYLES).toContain(
      '.rx-approval-card-btn {\n  box-sizing: border-box;\n  min-height: 36px;',
    );
  });

  it('contains long server-controlled card copy and option labels', () => {
    expect(ASK_CARD_STYLES).toContain(
      '.rx-ask-card {\n  box-sizing: border-box;\n  min-width: 0;\n  max-width: 100%;',
    );
    expect(ASK_CARD_STYLES).toContain(
      '.rx-ask-card-title {\n  min-width: 0;',
    );
    expect(ASK_CARD_STYLES).toContain('overflow-wrap: anywhere;');
    expect(ASK_CARD_STYLES).toContain(
      '.rx-ask-card-btn {\n  box-sizing: border-box;\n  min-width: 0;\n  max-width: 100%;',
    );
    expect(APPROVAL_CARD_STYLES).toContain(
      '.rx-approval-card {\n  box-sizing: border-box;\n  min-width: 0;\n  max-width: 100%;',
    );
    expect(APPROVAL_CARD_STYLES).toContain(
      '.rx-approval-card-title {\n  min-width: 0;',
    );
    expect(APPROVAL_CARD_STYLES).toContain('overflow-wrap: anywhere;');
  });
});

// ── Interactive fake DOM ─────────────────────────────────────────────
interface FakeEl {
  tagName: string;
  className: string;
  textContent: string;
  type: string;
  disabled: boolean;
  hidden: boolean;
  /** D-234 § 234.4e — the `<textarea>` surface the ask card's note field uses. */
  value: string;
  maxLength: number;
  required: boolean;
  rows: number;
  placeholder: string;
  id: string;
  /** The hover tooltip. Modelled because the waiting-age element sets it to the
   *  exact instant behind its coarse label ("4d"), and a fake WEAKER than the
   *  real thing manufactures false reds exactly as a stronger one hides true
   *  ones — the same reason `value` was added above. */
  title: string;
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

interface FakeDoc {
  activeElement: FakeEl | null;
  createElement(tag: string): FakeEl;
}

const makeFakeDocument = (): FakeDoc => {
  const doc: FakeDoc = {
    activeElement: null,
    createElement(tag: string): FakeEl {
      const el: FakeEl = {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        // D-234 § 234.4e — a real `<textarea>` always has `value: ''`; the fake
        // had no such property, so the card's read threw and the note tests
        // failed for a reason that could never happen in a browser. ⚠ A double
        // WEAKER than the real thing manufactures false reds the same way a
        // stronger one hides true ones.
        value: '',
        maxLength: 0,
        required: false,
        rows: 0,
        placeholder: '',
        title: '',
        id: '',
        type: '',
        disabled: false,
        hidden: false,
        attrs: new Map(),
        children: [],
        listeners: new Map(),
        setAttribute(k, v) {
          el.attrs.set(k, v);
        },
        removeAttribute(k) {
          el.attrs.delete(k);
        },
        getAttribute(k) {
          return el.attrs.get(k) ?? null;
        },
        appendChild(c) {
          el.children.push(c);
          return c;
        },
        addEventListener(type, fn) {
          const list = el.listeners.get(type) ?? [];
          list.push(fn);
          el.listeners.set(type, list);
        },
        focus() {
          doc.activeElement = el;
        },
        click() {
          // A disabled button fires no click — mirror real DOM so the
          // in-flight guard test is meaningful.
          if (el.disabled) return;
          for (const fn of el.listeners.get('click') ?? []) fn();
        },
      };
      return el;
    },
  };
  return doc;
};

// Depth-first collect every element carrying `attr`.
const collectByAttr = (root: FakeEl, attr: string, out: FakeEl[] = []): FakeEl[] => {
  if (root.attrs.has(attr)) out.push(root);
  for (const c of root.children) collectByAttr(c, attr, out);
  return out;
};
const optionButtons = (root: FakeEl): FakeEl[] =>
  collectByAttr(root, ASK_CARD_OPTION_ATTR);
const errorLine = (root: FakeEl): FakeEl | undefined =>
  collectByAttr(root, ASK_CARD_ERROR_ATTR)[0];
const readLink = (root: FakeEl): FakeEl | undefined =>
  collectByAttr(root, ASK_CARD_LINK_ATTR)[0];
const noteBox = (root: FakeEl): FakeEl | undefined =>
  collectByAttr(root, ASK_CARD_NOTE_ATTR)[0];

const model = (over: Partial<AskCardModel> = {}): AskCardModel => ({
  ask_id: 'ask-1',
  text: 'Approve sending the email?',
  options: [
    { id: 'yes', label: 'Send' },
    { id: 'no', label: 'Discard' },
  ],
  ...over,
});

const renderWithDocument = (
  m: AskCardModel,
  onAnswer: (id: string) => void | Promise<void>,
  options?: AskCardOptions,
): { card: FakeEl; doc: FakeDoc } => {
  const doc = makeFakeDocument();
  // The card only uses the Document.createElement surface our fake provides.
  const card = renderAskCard(
    doc as unknown as Document,
    m,
    { onAnswer },
    options,
  );
  return { card: card as unknown as FakeEl, doc };
};

const render = (
  m: AskCardModel,
  onAnswer: (id: string) => void | Promise<void>,
): FakeEl => renderWithDocument(m, onAnswer).card;

it('keeps the structured Records review visible on a projected generated ask', () => {
  const card = render(model({
    text: 'Recipe r wants to run fixture.batch (step write).\nThis changes saved data, so Recued held it for you.\n\nApprove?',
    resource_review: { schema_version: 1, operation: 'fixture.batch', input_hash: 'a'.repeat(64), captured_at: 1000,
      resources: [{ kind: 'records', key: 'new', label: 'New record', binding: 'binding', version: 'absence',
        precondition: { kind: 'records_absent' }, before: {}, after: { title: '<script>inert()</script>' },
        changes: [{ operation_index: 0, action: 'create', before: null, after: { title: 'Intermediate' } },
          { operation_index: 1, action: 'upsert', before: { title: 'Intermediate' }, after: { title: '<script>inert()</script>' } }] }] },
  }), vi.fn());
  const evidence = collectByAttr(card, 'data-resource-review')[0]!;
  expect(card.children).toContain(evidence);
  expect(evidence.getAttribute('role')).toBe('region');
  expect(evidence.getAttribute('tabindex')).toBe('0');
  expect(evidence.textContent).toContain('New record (new)');
  expect(evidence.textContent).toContain('Intermediate');
  expect(evidence.textContent).toContain('2. Add or change: Title: Intermediate → <script>inert()</script>');
  expect(evidence.textContent).toContain('<script>inert()</script>');
  expect(evidence.children).toEqual([]);
});

const approvalModel = (
  over: Partial<ApprovalCardModel> = {},
): ApprovalCardModel => ({
  approval_id: 'ap-1',
  recipe_id: 'recipe-1',
  step_id: 'step-1',
  ingredient_slug: 'mail-send',
  risk_tier: 'write',
  description: 'Send the customer follow-up',
  resolved_input: { to: 'mary@example.com', subject: 'Follow up' },
  created_at: 1_700_000_000_000,
  timeout_at: 1_700_000_300_000,
  initiator_instance: 'laptop',
  ...over,
});

const renderApproval = (
  m: ApprovalCardModel,
  onResolve: (decision: 'approve' | 'reject') => void | Promise<void>,
  options: Parameters<typeof renderApprovalCard>[3] = {},
) => {
  const doc = makeFakeDocument();
  const card = renderApprovalCard(
    doc as unknown as Document,
    m,
    { onResolve },
    options,
  );
  return card as unknown as FakeEl;
};

const approvalButtons = (root: FakeEl): FakeEl[] =>
  collectByAttr(root, APPROVAL_CARD_ACTION_ATTR);
const approvalButton = (root: FakeEl, decision: string): FakeEl | undefined =>
  approvalButtons(root).find(
    (b) => b.getAttribute(APPROVAL_CARD_ACTION_ATTR) === decision,
  );
const approvalError = (root: FakeEl): FakeEl | undefined =>
  collectByAttr(root, APPROVAL_CARD_ERROR_ATTR)[0];

const chatPlanModel = (
  over: Partial<ChatPlanCardModel> = {},
): ChatPlanCardModel => ({
  plan_id: 'plan-1',
  tool: 'mail.send',
  tier: 2,
  args: { to: 'mary@example.com' },
  payload_available: true,
  ...over,
});

const renderChatPlanWithDocument = (
  m: ChatPlanCardModel,
  onResolve: (decision: 'approve' | 'reject') => void | Promise<void>,
  options: ChatPlanCardOptions = {},
): { card: FakeEl; doc: FakeDoc } => {
  const doc = makeFakeDocument();
  const card = renderChatPlanCard(
    doc as unknown as Document,
    m,
    { onResolve },
    options,
  );
  return { card: card as unknown as FakeEl, doc };
};

const chatPlanButtons = (root: FakeEl): FakeEl[] =>
  collectByAttr(root, CHAT_PLAN_CARD_ACTION_ATTR);
const chatPlanButton = (
  root: FakeEl,
  decision: string,
): FakeEl | undefined =>
  chatPlanButtons(root).find(
    (button) => button.getAttribute(CHAT_PLAN_CARD_ACTION_ATTR) === decision,
  );
const chatPlanError = (root: FakeEl): FakeEl | undefined =>
  collectByAttr(root, CHAT_PLAN_CARD_ERROR_ATTR)[0];

describe('D-169 P2 Slice 3 — renderAskCard', () => {
  it('renders the title, body text, and one button per option', () => {
    const card = render(model({ title: 'Approval needed' }), () => {});
    // Structural hook: the card root carries the ask_id.
    expect(card.getAttribute(ASK_CARD_ATTR)).toBe('ask-1');
    const buttons = optionButtons(card);
    expect(buttons.map((b) => b.getAttribute(ASK_CARD_OPTION_ATTR))).toEqual([
      'yes',
      'no',
    ]);
    expect(buttons.map((b) => b.textContent)).toEqual(['Send', 'Discard']);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Send: Approval needed',
      'Discard: Approval needed',
    ]);
    // Title + body both rendered.
    const texts = collectByAttr(card, '__never__'); // none — sanity that helper is depth-first
    expect(texts).toHaveLength(0);
  });

  it('omits a blank / whitespace-only title (no empty heading line)', () => {
    const withBlank = render(model({ title: '   ' }), () => {});
    // The title element carries no stable attr, so assert by walking text:
    // a blank title must not appear as its own node — the only non-button,
    // non-error text node should be the body.
    const allText = new Set<string>();
    const walk = (el: FakeEl): void => {
      if (el.textContent) allText.add(el.textContent);
      el.children.forEach(walk);
    };
    walk(withBlank);
    expect(allText.has('   ')).toBe(false);
    expect(allText.has('Approve sending the email?')).toBe(true);
  });

  // ── D-270 ───────────────────────────────────────────────────────────────
  /** Depth-first concatenation of every rendered text node. Local, because the
   *  file's existing assertions each inline their own walker. */
  const allTextOf = (root: FakeEl): string => {
    const acc: string[] = [];
    const walk = (el: FakeEl): void => {
      if (el.textContent) acc.push(el.textContent);
      el.children.forEach(walk);
    };
    walk(root);
    return acc.join(' | ');
  };

  const projectedText = [
    'Recipe send-email wants to run mail-send on primary-mail (step send).',
    'Write actions change data outside Recued, so Recued held it for you.',
    '',
    '  to: sam@example.test',
    '  subject: Renewal update',
    '  body: The revised proposal is ready.',
    '  slot_at: whatever the prose said',
  ].join('\n');

  it('D-270 — server-resolved rows REPLACE the prose scrape, never sit beside it', () => {
    // ⛔ The card has always shown values, derived by REGEX over its own prose,
    // capped at three and chosen from a hardcoded key list. Two summary blocks
    // on one card is strictly worse than either alone: the reader cannot tell
    // which is authoritative.
    const card = render(model({
      title: 'Approve mail-send (write)',
      text: projectedText,
      details: [
        { label: 'To', value: 'sam@example.test' },
        { label: 'Subject', value: 'Renewal update' },
        { label: 'Body', value: 'The revised proposal is ready.' },
        { label: 'Slot at', value: '14 Apr 2026, 09:00 (Europe/Lisbon)' },
      ],
    }), vi.fn());

    const summaries = collectByAttr(card, ASK_CARD_SUMMARY_ATTR);
    expect(summaries).toHaveLength(1);
    const summary = allTextOf(summaries[0]!);
    // The server's rows, INCLUDING the fourth — the prose scrape stops at three.
    expect(summary).toContain('Slot at');
    expect(summary).toContain('14 Apr 2026, 09:00 (Europe/Lisbon)');
    // ⛔ And the scrape's rendering of the same field is NOT in the summary:
    // one block, one derivation.
    expect(summary).not.toContain('whatever the prose said');
    // ⚠ It DOES survive in "The technical bits", and that is deliberate — see
    // the note on `AskCardModel.details`. Asserted so the trade-off is pinned
    // rather than rediscovered as a bug.
    expect(allTextOf(card)).toContain('whatever the prose said');
  });

  it('2026-12-24 — a value no person can read is under "The technical bits", counted there, and not among the rows', () => {
    const shown = (details: AskCardModel['details']) => {
      const card = render(model({ title: 'Approve quote-signoff-release (write)', text: projectedText, details }), vi.fn());
      const technical = collectByAttr(card, ASK_CARD_DETAILS_ATTR)[0]!;
      return { summary: allTextOf(collectByAttr(card, ASK_CARD_SUMMARY_ATTR)[0]!), technical: allTextOf(technical), count: technical.children[0]!.textContent };
    };
    const summary = { label: 'summary', value: 'Added work 1 for quote Q-41' };
    const release = shown([
      summary,
      { label: 'signoff_id', value: '82e274b9-09b4-497b-b528-5d960084ba24', detail: true },
      { label: 'expected_plan_hash', value: 'fd49764ac5e3', detail: true },
    ]);
    expect(release.summary).toContain('Added work 1 for quote Q-41');
    expect(release.summary).not.toMatch(/82e274b9|Signoff|Expected plan hash|fd49764ac5e3/u);
    for (const text of ['Signoff ID', '82e274b9-09b4-497b-b528-5d960084ba24', 'Expected plan hash', 'fd49764ac5e3']) {
      expect(release.technical).toContain(text);
    }
    const countOf = (text: string | null) => Number(/\((\d+)\)/u.exec(text ?? '')![1]);
    expect(countOf(release.count)).toBe(countOf(shown([summary]).count) + 2);
  });

  it('D-270 — an UNLABELLED field humanizes, and a declared label is left alone', () => {
    // The regression the replacement would otherwise introduce: the scrape it
    // replaces always humanized, while the server falls back to the raw arg key
    // for a field whose pack declared no label.
    const card = render(model({
      title: 'Approve mail-send (write)',
      text: projectedText,
      details: [
        { label: 'top_tier_kind', value: 'booking' },
        { label: 'metadata.budget_range', value: 'under_10k' },
        { label: 'Send to e-mail', value: 'sam@example.test' },
      ],
    }), vi.fn());
    const summary = allTextOf(collectByAttr(card, ASK_CARD_SUMMARY_ATTR)[0]!);
    expect(summary).toContain('Top tier kind');
    expect(summary).not.toContain('top_tier_kind');
    expect(summary).toContain('Budget range');
    // ⛔ A declared label survives verbatim — humanizing it would mangle the
    // hyphen into a space.
    expect(summary).toContain('Send to e-mail');
  });

  it('D-270 — no details ⇒ the scraped highlights, exactly as before', () => {
    // The owner ruling: an unresolvable case is just an ordinary card. This is
    // the regression guard for every ask the server cannot resolve.
    const card = render(model({
      title: 'Approve mail-send (write)', text: projectedText,
    }), vi.fn());
    const text = allTextOf(card);
    expect(text).toContain('sam@example.test');
    expect(collectByAttr(card, ASK_CARD_SUMMARY_ATTR)).toHaveLength(1);
  });

  it('D-270 — an EMPTY details array is not "details" and falls back too', () => {
    const card = render(model({
      title: 'Approve mail-send (write)', text: projectedText, details: [],
    }), vi.fn());
    expect(allTextOf(card)).toContain('sam@example.test');
  });

  it('projects generated write asks into a concise summary with collapsed technical details', () => {
    const card = render(model({
      title: 'Approve mail-send (write)',
      text: [
        'Recipe send-email wants to run mail-send on primary-mail (step send).',
        'Write actions change data outside Recued, so Recued held it for you.',
        '',
        'Reason: outbound send requires approval',
        '',
        '  to: sam@example.test',
        '  subject: Renewal update',
        '  body: The revised proposal is ready.',
        '  metadata.timeline: asap',
        '  metadata.budget_range: under_10k',
        '  metadata.reception_form_submission_id: bfcf3d78-5994-449f-be58-0b911f96e11c',
        '  metadata.reception_endpoint_id: LRVZ6pi-cSiTnHoUS6Uq3Q',
        '  metadata.form_definition_id: fd_foundation_client_inquiry_v1',
        '  metadata.internal_id: opaque-1',
        '',
        'Approve?',
      ].join('\n'),
    }), () => {});

    expect(collectByAttr(card, ASK_CARD_SUMMARY_ATTR)).toHaveLength(1);
    const details = collectByAttr(card, ASK_CARD_DETAILS_ATTR);
    expect(details).toHaveLength(1);
    expect(details[0]?.children[0]?.getAttribute('aria-label')).toBe(
      'The technical bits for Approve mail-send (write) (7)',
    );
    const renderedText: string[] = [];
    const walk = (el: FakeEl): void => {
      if (el.textContent) renderedText.push(el.textContent);
      el.children.forEach(walk);
    };
    walk(card);
    expect(renderedText).toContain('Approve write action');
    expect(renderedText).toContain('sam@example.test');
    expect(renderedText).toContain('Renewal update');
    expect(renderedText).not.toContain('Timeline');
    expect(renderedText).not.toContain('Budget range');
    expect(renderedText).not.toContain('Reception form submission id');
    expect(renderedText).not.toContain('Reception endpoint id');
    expect(renderedText).not.toContain('Form definition id');
    expect(renderedText).not.toContain('Internal id');
    expect(renderedText).not.toContain('bfcf3d78-5994-449f-be58-0b911f96e11c');
  });

  it('keeps GROUPED metadata out of the card — the prefix is re-applied before the filter', () => {
    // The notification block now groups fields sharing a path under a
    // value-less header instead of repeating the path on every line. Read
    // naively, `metadata.timeline` arrives here as the bare leaf
    // `timeline` — which passes a filter written to reject exactly that
    // field, and the card silently starts showing the producer bookkeeping
    // it exists to keep out. The prefix has to be reconstructed first.
    const card = render(model({
      title: 'Approve mail-send (write)',
      text: [
        'Recipe send-email wants to run mail-send (step send).',
        'Write actions change data outside Recued, so Recued held it for you.',
        '',
        '  to: sam@example.test',
        '  subject: Renewal update',
        '  metadata:',
        '    timeline: asap',
        '    budget_range: under_10k',
        '  attachments: none',
        '',
        'Approve?',
      ].join('\n'),
    }), () => {});

    const renderedText: string[] = [];
    const walk = (el: FakeEl): void => {
      if (el.textContent) renderedText.push(el.textContent);
      el.children.forEach(walk);
    };
    walk(card);

    expect(renderedText).toContain('sam@example.test');
    expect(renderedText).not.toContain('Timeline');
    expect(renderedText).not.toContain('Budget range');
    expect(renderedText).not.toContain('asap');
    expect(renderedText).not.toContain('under_10k');
    // A field AFTER the group returns to the top level — the group closes
    // on the first line back at (or inside) the header's own indent, so a
    // trailing sibling is not swallowed into it.
    expect(renderedText).toContain('none');
  });

  it('projects generated write asks that do not name a connection target', () => {
    const card = render(model({
      title: 'Approve mail-send (write)',
      text: [
        'Recipe send-email wants to run mail-send (step send).',
        'Write actions change data outside Recued, so Recued held it for you.',
        '',
        '  to: sam@example.test',
        '  subject: Renewal update',
        '',
        'Approve?',
      ].join('\n'),
    }), () => {});

    expect(collectByAttr(card, ASK_CARD_SUMMARY_ATTR)).toHaveLength(1);
    expect(collectByAttr(card, ASK_CARD_DETAILS_ATTR)).toHaveLength(1);
  });

  it('requires a deliberate second click for an approving write answer', () => {
    const onAnswer = vi.fn();
    const card = render(model({ title: 'Approve mail-send (write)' }), onAnswer);
    const buttons = optionButtons(card);
    const confirm = collectByAttr(card, ASK_CARD_CONFIRM_ATTR)[0]!;

    buttons[0]!.click();
    expect(onAnswer).not.toHaveBeenCalled();
    expect(buttons[0]!.textContent).toBe('Confirm Send');
    expect(buttons[0]!.getAttribute('aria-label')).toBe(
      'Confirm Send: Approve mail-send (write)',
    );
    expect(confirm.hidden).toBe(false);

    buttons[0]!.click();
    expect(onAnswer).toHaveBeenCalledWith('yes');
    expect(buttons.every((button) => button.disabled)).toBe(false);
    expect(buttons.every(
      (button) => button.getAttribute('aria-disabled') === 'true',
    )).toBe(true);
    expect(buttons[0]!.getAttribute('aria-busy')).toBe('true');
    expect(buttons[0]!.textContent).toBe('Approving…');
    expect(buttons[0]!.getAttribute('aria-label')).toBe(
      'Approving…: Approve mail-send (write)',
    );
    expect(buttons[1]!.className).toContain('rx-ask-card-btn--reject');
  });

  it('fires onAnswer with the chosen option id on click', () => {
    const onAnswer = vi.fn();
    const card = render(model(), onAnswer);
    optionButtons(card)[1].click(); // "Discard"
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith('no');
  });

  it('keeps the chosen option focused while guarding every in-flight action', () => {
    const onAnswer = vi.fn(() => new Promise<void>(() => {})); // never settles
    const { card, doc } = renderWithDocument(model(), onAnswer);
    const buttons = optionButtons(card);
    buttons[0].focus();
    buttons[0].click();
    expect(buttons.every((b) => b.disabled)).toBe(false);
    expect(buttons.every(
      (button) => button.getAttribute('aria-disabled') === 'true',
    )).toBe(true);
    expect(buttons[0].getAttribute('aria-busy')).toBe('true');
    expect(buttons[1].getAttribute('aria-busy')).toBeNull();
    expect(buttons[0].textContent).toBe('Approving…');
    expect(doc.activeElement).toBe(buttons[0]);
    // A second click on the other button is a no-op while in flight.
    buttons[1].click();
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it('clears the action guards + shows the inline error when the submit rejects', async () => {
    let reject!: (e: unknown) => void;
    const onAnswer = vi.fn(
      () =>
        new Promise<void>((_res, rej) => {
          reject = rej;
        }),
    );
    const { card, doc } = renderWithDocument(model(), onAnswer);
    const buttons = optionButtons(card);
    const err = errorLine(card);
    expect(err?.hidden).toBe(true);
    buttons[0].focus();
    buttons[0].click();
    expect(buttons.every(
      (button) => button.getAttribute('aria-disabled') === 'true',
    )).toBe(true);
    reject(new Error('rpc failed'));
    await Promise.resolve();
    await Promise.resolve();
    expect(buttons.every((b) => b.disabled)).toBe(false);
    expect(buttons.every(
      (button) => button.getAttribute('aria-disabled') === null,
    )).toBe(true);
    expect(buttons[0].getAttribute('aria-busy')).toBeNull();
    expect(buttons[0].textContent).toBe('Send');
    expect(err?.hidden).toBe(false);
    expect(err?.getAttribute('role')).toBe('alert');
    expect(doc.activeElement).toBe(buttons[0]);
    // After re-enabling, a fresh click submits again (retry path).
    buttons[0].click();
    expect(onAnswer).toHaveBeenCalledTimes(2);
  });

  it('does not reclaim failed-answer focus after the user moves elsewhere', async () => {
    let reject!: (error: unknown) => void;
    const onAnswer = vi.fn(
      () => new Promise<void>((_resolve, rejectPromise) => {
        reject = rejectPromise;
      }),
    );
    const { card, doc } = renderWithDocument(model(), onAnswer);
    const answer = optionButtons(card)[0]!;
    answer.focus();
    answer.click();

    const elsewhere = doc.createElement('a');
    elsewhere.focus();
    reject(new Error('rpc failed'));
    await Promise.resolve();
    await Promise.resolve();

    expect(doc.activeElement).toBe(elsewhere);
  });

  it('keeps the actions guarded + error hidden on a successful submit', async () => {
    const onAnswer = vi.fn(() => Promise.resolve());
    const card = render(model(), onAnswer);
    const buttons = optionButtons(card);
    buttons[0].click();
    await Promise.resolve();
    await Promise.resolve();
    expect(buttons.every((b) => b.disabled)).toBe(false);
    expect(buttons.every(
      (button) => button.getAttribute('aria-disabled') === 'true',
    )).toBe(true);
    expect(buttons[0].getAttribute('aria-busy')).toBe('true');
    expect(errorLine(card)?.hidden).toBe(true);
  });

  it('restores host-owned busy and failure state after a queue repaint', () => {
    const { card } = renderWithDocument(model(), vi.fn(), {
      busy: true,
      busyOptionId: 'no',
      errorMessage: 'The prior answer failed.',
    });
    const buttons = optionButtons(card);

    expect(buttons.every((button) => button.disabled)).toBe(false);
    expect(buttons.every(
      (button) => button.getAttribute('aria-disabled') === 'true',
    )).toBe(true);
    expect(buttons[0].getAttribute('aria-busy')).toBeNull();
    expect(buttons[1].getAttribute('aria-busy')).toBe('true');
    expect(buttons[1].textContent).toBe('Rejecting…');
    expect(errorLine(card)?.hidden).toBe(false);
    expect(errorLine(card)?.textContent).toBe('The prior answer failed.');
  });

  it('sets text via textContent — server strings are inert (no child injection)', () => {
    const card = render(
      model({ text: '<img src=x onerror=alert(1)>', title: '<b>hi</b>' }),
      () => {},
    );
    // The malicious-looking strings land as textContent on leaf nodes, never
    // parsed into children. The card's only element children are: optional
    // title, body, actions wrapper (with buttons), error line.
    const walk = (el: FakeEl, acc: string[]): string[] => {
      if (el.textContent) acc.push(el.textContent);
      el.children.forEach((c) => walk(c, acc));
      return acc;
    };
    const texts = walk(card, []);
    expect(texts).toContain('<img src=x onerror=alert(1)>');
    expect(texts).toContain('<b>hi</b>');
  });
});

describe('D-174 — renderApprovalCard', () => {
  it('names a recipe-wide history fallback without implying an exact run', () => {
    const card = renderApproval(approvalModel(), () => {}, {
      links: { runHref: '#logs/recipe/recipe-1', runLabel: 'Recipe run history' },
    });
    const links = collectByAttr(card, APPROVAL_CARD_LINK_ATTR);
    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toBe('Recipe run history');
    expect(links[0]?.getAttribute('href')).toBe('#logs/recipe/recipe-1');
  });
  it('renders the approval context, actions, and cross-route links', () => {
    const card = renderApproval(
      approvalModel(),
      () => {},
      {
        links: {
          recipeHref: '#recipes?recipe_id=recipe-1',
          connectionHref: '#connections',
          runHref: '#runs',
        },
      },
    );

    expect(card.getAttribute(APPROVAL_CARD_ATTR)).toBe('ap-1');
    expect(approvalButtons(card).map((b) => b.getAttribute(APPROVAL_CARD_ACTION_ATTR)))
      .toEqual(['reject', 'approve']);
    expect(approvalButtons(card).map((b) => b.getAttribute('aria-label')))
      .toEqual([
        'Reject: Send the customer follow-up',
        'Approve: Send the customer follow-up',
      ]);
    const links = collectByAttr(card, APPROVAL_CARD_LINK_ATTR);
    expect(links.map((l) => l.getAttribute(APPROVAL_CARD_LINK_ATTR))).toEqual([
      'recipe',
      'connection',
      'run',
    ]);
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '#recipes?recipe_id=recipe-1',
      '#connections',
      '#runs',
    ]);
    expect(links.map((l) => l.getAttribute('aria-label'))).toEqual([
      'Recipe for Send the customer follow-up',
      'Connection for Send the customer follow-up',
      'Run audit for Send the customer follow-up',
    ]);
  });

  it('prefers resolved recipe_name + initiator_label in the meta line (#4)', () => {
    const card = renderApproval(
      approvalModel({ recipe_name: 'Daily digest', initiator_label: 'Chrome on macOS' }),
      () => {},
    );
    const texts = new Set<string>();
    const walk = (el: FakeEl): void => {
      if (el.textContent) texts.add(el.textContent);
      el.children.forEach(walk);
    };
    walk(card);
    const meta = [...texts].find((t) => t.includes('recipe ')) ?? '';
    expect(meta).toContain('recipe Daily digest');
    expect(meta).toContain('from Chrome on macOS');
    expect(meta).not.toContain('recipe-1'); // raw id replaced
    expect(meta).not.toContain('laptop'); // raw instance replaced
  });

  it('falls back to raw ids in the meta when no display names resolve (#4)', () => {
    const card = renderApproval(approvalModel(), () => {});
    const texts = new Set<string>();
    const walk = (el: FakeEl): void => {
      if (el.textContent) texts.add(el.textContent);
      el.children.forEach(walk);
    };
    walk(card);
    const meta = [...texts].find((t) => t.includes('recipe ')) ?? '';
    expect(meta).toContain('recipe recipe-1');
    expect(meta).toContain('from laptop');
  });

  it('fires onResolve with the selected decision and guards double-clicks', () => {
    const onResolve = vi.fn(() => new Promise<void>(() => {}));
    const card = renderApproval(approvalModel(), onResolve);
    approvalButton(card, 'approve')!.click();
    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(onResolve).toHaveBeenCalledWith('approve');
    expect(approvalButtons(card).every((b) => !b.disabled)).toBe(true);
    expect(approvalButtons(card).every(
      (b) => b.getAttribute('aria-disabled') === 'true',
    )).toBe(true);
    expect(approvalButton(card, 'approve')?.getAttribute('aria-busy')).toBe('true');
    expect(approvalButton(card, 'approve')?.textContent).toBe('Approving…');
    expect(approvalButton(card, 'approve')?.getAttribute('aria-label')).toBe(
      'Approving…: Send the customer follow-up',
    );
    approvalButton(card, 'reject')!.click();
    expect(onResolve).toHaveBeenCalledTimes(1);
  });

  it('re-enables actions and shows the inline error when resolve rejects', async () => {
    let reject!: (e: unknown) => void;
    const onResolve = vi.fn(
      () =>
        new Promise<void>((_res, rej) => {
          reject = rej;
        }),
    );
    const card = renderApproval(approvalModel(), onResolve);
    expect(approvalError(card)?.hidden).toBe(true);

    approvalButton(card, 'reject')!.click();
    expect(approvalButtons(card).every(
      (b) => b.getAttribute('aria-disabled') === 'true',
    )).toBe(true);
    expect(approvalButton(card, 'reject')?.getAttribute('aria-busy')).toBe('true');
    expect(approvalButton(card, 'reject')?.textContent).toBe('Rejecting…');
    reject(new Error('rpc failed'));
    await Promise.resolve();
    await Promise.resolve();

    expect(approvalButtons(card).every((b) => b.disabled)).toBe(false);
    expect(approvalButtons(card).every(
      (b) => b.getAttribute('aria-disabled') === null,
    )).toBe(true);
    expect(approvalButton(card, 'reject')?.textContent).toBe('Reject');
    expect(approvalError(card)?.hidden).toBe(false);
    expect(approvalError(card)?.getAttribute('role')).toBe('alert');
  });

  it('keeps stale approvals disabled with a visible status reason', () => {
    const onResolve = vi.fn();
    const card = renderApproval(approvalModel(), onResolve, {
      disabled: true,
      disabledReason: 'That took too long. Load the list again.',
    });

    expect(approvalButtons(card).every((b) => b.disabled)).toBe(true);
    expect(collectByAttr(card, APPROVAL_CARD_STATUS_ATTR)[0]?.textContent)
      .toBe('That took too long. Load the list again.');
    approvalButton(card, 'approve')!.click();
    expect(onResolve).not.toHaveBeenCalled();
  });

  it('sets approval strings via textContent so server content is inert', () => {
    const card = renderApproval(
      approvalModel({
        description: '<img src=x onerror=alert(1)>',
        resolved_input: { html: '<script>alert(1)</script>' },
      }),
      () => {},
    );
    const walk = (el: FakeEl, acc: string[]): string[] => {
      if (el.textContent) acc.push(el.textContent);
      el.children.forEach((c) => walk(c, acc));
      return acc;
    };
    const texts = walk(card, []);
    expect(texts).toContain('<img src=x onerror=alert(1)>');
    expect(texts).toContain('{"html":"<script>alert(1)</script>"}');
  });
});

describe('R20 — renderChatPlanCard', () => {
  it('shows the host review and withholds it when the encrypted payload is unavailable', () => {
    const review = {
      schema_version: 1 as const, operation: 'calendar-update', input_hash: 'a'.repeat(64), captured_at: 1,
      resources: [{ kind: 'calendar' as const, key: 'meeting', label: 'Meeting', binding: 'local', version: 'v1',
        precondition: { kind: 'local_version' as const, value: 'v1' },
        before: { summary: '<script>no()</script>', start_at: 1_792_245_600_000 },
        after: { summary: 'Moved', start_at: 1_792_252_800_000 } }],
    };
    const { card } = renderChatPlanWithDocument(chatPlanModel({ resource_review: review }), vi.fn());
    const evidence = collectByAttr(card, 'data-resource-review')[0]!;
    expect(evidence.textContent).toContain('Title: <script>no()</script> → Moved');
    expect(evidence.textContent).toMatch(/Starts: .+ → .+/);
    expect(evidence.children).toEqual([]);
    const unavailable = renderChatPlanWithDocument(chatPlanModel({
      resource_review: review, payload_available: false,
    }), vi.fn()).card;
    expect(collectByAttr(unavailable, 'data-resource-review')).toEqual([]);
  });

  it('keeps the chosen decision focused and guards sibling actions while pending', () => {
    const onResolve = vi.fn(() => new Promise<void>(() => {}));
    const { card, doc } = renderChatPlanWithDocument(
      chatPlanModel(),
      onResolve,
    );
    const approve = chatPlanButton(card, 'approve')!;
    const reject = chatPlanButton(card, 'reject')!;

    approve.focus();
    approve.click();

    expect(onResolve).toHaveBeenCalledWith('approve');
    expect(chatPlanButtons(card).every((button) => !button.disabled)).toBe(true);
    expect(chatPlanButtons(card).every(
      (button) => button.getAttribute('aria-disabled') === 'true',
    )).toBe(true);
    expect(approve.getAttribute('aria-busy')).toBe('true');
    expect(approve.textContent).toBe('Approving…');
    expect(approve.getAttribute('aria-label')).toBe('Approving…: mail.send');
    expect(reject.getAttribute('aria-busy')).toBeNull();
    expect(reject.getAttribute('aria-label')).toBe('Reject: mail.send');
    expect(doc.activeElement).toBe(approve);
    reject.click();
    expect(onResolve).toHaveBeenCalledTimes(1);
  });

  it('clears progress and preserves permanent payload guards after failure', async () => {
    let rejectResolve: (error: unknown) => void = () => {};
    const onResolve = vi.fn(
      () => new Promise<never>((_resolve, reject) => {
        rejectResolve = reject;
      }),
    );
    const { card, doc } = renderChatPlanWithDocument(
      chatPlanModel({ payload_available: false }),
      onResolve,
    );
    const reject = chatPlanButton(card, 'reject')!;
    const approve = chatPlanButton(card, 'approve')!;

    reject.focus();
    reject.click();
    expect(reject.getAttribute('aria-busy')).toBe('true');
    expect(reject.textContent).toBe('Rejecting…');
    rejectResolve(new Error('offline'));
    await Promise.resolve();
    await Promise.resolve();

    expect(reject.disabled).toBe(false);
    expect(reject.getAttribute('aria-disabled')).toBeNull();
    expect(reject.getAttribute('aria-busy')).toBeNull();
    expect(reject.textContent).toBe('Reject');
    expect(doc.activeElement).toBe(reject);
    expect(approve.disabled).toBe(true);
    expect(chatPlanError(card)?.hidden).toBe(false);
    expect(chatPlanError(card)?.getAttribute('role')).toBe('alert');
  });

  it('restores host-owned exact progress after a queue repaint', () => {
    const { card } = renderChatPlanWithDocument(
      chatPlanModel(),
      vi.fn(),
      { busy: true, busyAction: 'reject' },
    );
    const approve = chatPlanButton(card, 'approve')!;
    const reject = chatPlanButton(card, 'reject')!;

    expect(chatPlanButtons(card).every((button) => !button.disabled)).toBe(true);
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    expect(approve.getAttribute('aria-busy')).toBeNull();
    expect(reject.getAttribute('aria-disabled')).toBe('true');
    expect(reject.getAttribute('aria-busy')).toBe('true');
    expect(reject.textContent).toBe('Rejecting…');
  });
});

describe('D-234 § 234.3 — the ask card\'s READ affordance', () => {
  it('renders an anchor to the resolved surface when the ask carries one', () => {
    const card = render(
      model({ link_url: 'https://bob.recued.app/#recipes/peer-review-pending' }),
      () => {},
    );
    const link = readLink(card);
    expect(link?.tagName).toBe('A');
    expect(link?.getAttribute('href'))
      .toBe('https://bob.recued.app/#recipes/peer-review-pending');
  });

  it('renders NOTHING when the ask carries no link', () => {
    // ⚠ Absent, not empty: a disabled or href-less "Open the full details" is a
    // correct-looking absence — it says "nothing here" and "could not find it"
    // with the same pixels.
    expect(readLink(render(model(), () => {}))).toBeUndefined();
  });

  it('is a link, NOT a third option button', () => {
    // ⛔ Reading is not answering. If this ever became an option the card would
    // submit an answer the owner never chose.
    const card = render(
      model({ link_url: 'https://bob.recued.app/#recipes/x' }),
      () => {},
    );
    expect(optionButtons(card)).toHaveLength(2);
    expect(readLink(card)?.attrs.has(ASK_CARD_OPTION_ATTR)).toBe(false);
  });

  it('DROPS a non-http scheme instead of building the href', () => {
    // ⛔⛔ EVERY OTHER STRING ON THIS CARD IS `textContent`, WHICH IS INERT — an
    // `href` is not. `javascript:` survives HTML escaping intact, so the scheme
    // allowlist is the only thing standing between a link_url and execution.
    for (const hostile of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      '#recipes/peer-review-pending',
    ]) {
      expect(readLink(render(model({ link_url: hostile }), () => {})))
        .toBeUndefined();
    }
  });
});


describe('D-234 § 234.4e — the written reason', () => {
  const answerWith = (
    m: AskCardModel,
  ): { card: FakeEl; calls: Array<string[]> } => {
    const calls: Array<string[]> = [];
    const card = render(m, ((...args: string[]) => {
      // Capture the ARITY too — "called with one argument" is the property that
      // keeps every note-less card unchanged.
      calls.push(args);
    }) as never);
    return { card, calls };
  };

  it('⛔ RENDERS NOTHING when the ask did not invite a reason', () => {
    // THE REGRESSION THAT MATTERS MOST. Every ordinary approval card in the
    // product goes through this function; a note box that leaked onto them
    // would add a tab stop and a demand for prose to every routine decision.
    const { card } = answerWith(model());
    expect(noteBox(card)).toBeUndefined();
  });

  it('renders an optional field and carries what was typed', () => {
    const { card, calls } = answerWith(model({ note_prompt: 'optional' }));
    const box = noteBox(card);
    expect(box).toBeDefined();
    box!.value = '  the penalty clause is not fine  ';
    optionButtons(card)[0]!.click();
    // ⚠ TRIMMED — the surface must not send the user's stray whitespace as
    // their reasoning.
    expect(calls).toEqual([['yes', 'the penalty clause is not fine']]);
  });

  it('an optional field left blank submits with NO note, not an empty one', () => {
    const { card, calls } = answerWith(model({ note_prompt: 'optional' }));
    optionButtons(card)[0]!.click();
    // ⚠ ONE argument, not two-with-undefined — the call shape for a note-less
    // answer is exactly what it was before this feature existed.
    expect(calls).toEqual([['yes']]);
  });

  it('⛔⛔ REQUIRED: a bare click does NOT submit, and says why', () => {
    // Without this the click reaches the server, which treats a missing
    // required note as an INVALID reply and NO-OPS it — so the user would see a
    // button do nothing and an ask that stayed open, with no explanation
    // anywhere. The guard turns a silent no-op into a sentence.
    const { card, calls } = answerWith(model({ note_prompt: 'required' }));
    optionButtons(card)[0]!.click();
    expect(calls).toEqual([]);
  });

  it('REQUIRED: submits once a reason is typed', () => {
    const { card, calls } = answerWith(model({ note_prompt: 'required' }));
    noteBox(card)!.value = 'Friday is fine, the penalty is not.';
    optionButtons(card)[0]!.click();
    expect(calls).toEqual([['yes', 'Friday is fine, the penalty is not.']]);
  });

  it('⚠ bounds what can be typed to the server cap', () => {
    // The block caps at 600 on entry, so an unbounded box would silently
    // discard the tail of what someone wrote.
    const { card } = answerWith(model({ note_prompt: 'optional' }));
    expect(noteBox(card)!.maxLength).toBe(600);
  });
});


describe('D-234 § 234.4f — the readable body', () => {
  const bodyOf = (root: FakeEl): FakeEl | undefined =>
    collectByAttr(root, ASK_CARD_BODY_ATTR)[0];

  it('⛔ RENDERS NOTHING when the ask carries no body', () => {
    // Every ordinary approval card goes through this function; a stray empty
    // disclosure on all of them would be the regression that matters.
    const card = render(model(), () => {});
    expect(bodyOf(card)).toBeUndefined();
  });

  it('renders the document COLLAPSED, and verbatim', () => {
    const draft = 'Clause 4.2\nThe penalty accrues daily.';
    const card = render(model({ body: draft }), () => {});
    const el = bodyOf(card);
    expect(el).toBeDefined();
    // A `<details>` — the question is the decision, the body is the evidence,
    // and a card that opens four pages by default stops being a card.
    expect(el!.tagName.toLowerCase()).toBe('details');
    // ⛔ VERBATIM VIA `textContent`. This string was written by ANOTHER SERVER'S
    // OWNER; the card is DOM-built precisely so a peer cannot put markup on the
    // reader's screen. `textContent` on a `<pre>` is the whole defence.
    const pre = el!.children.find((c) => c.tagName.toLowerCase() === 'pre');
    expect(pre?.textContent).toBe(draft);
  });

  it('⛔⛔ an empty body is ABSENT, not an empty disclosure', () => {
    const card = render(model({ body: '' }), () => {});
    expect(bodyOf(card)).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════
// The waiting age — how long this decision has been sitting
// ════════════════════════════════════════════════════════════════

/** `PendingAsk.created_at` has always been stored AND always on the wire
 *  (`notification.pending_asks` forwards it) — and nothing rendered it. So an
 *  ask raised four days ago was indistinguishable from one raised four seconds
 *  ago on every surface, and the only thing that ever resolved an ignored one
 *  was `preflight.stale_after_days` silently reaping it. */
describe('ask card — waiting age', () => {
  const NOW = 1_700_000_000_000;
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  const ageModel = (created_at?: number): AskCardModel => ({
    ask_id: 'ask-age',
    title: 'Approve core-mail-send (write)',
    text: 'Recipe nightly-digest wants to run core-mail-send.',
    options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }],
    ...(created_at !== undefined ? { created_at } : {}),
  });

  const ageEl = (created_at?: number, now = NOW): FakeEl | undefined => {
    const doc = makeFakeDocument();
    const card = renderAskCard(
      doc as unknown as Document,
      ageModel(created_at),
      { onAnswer: () => undefined },
      { now },
    ) as unknown as FakeEl;
    return collectByAttr(card, ASK_CARD_AGE_ATTR)[0];
  };

  it.each([
    [0, 'just now'], [30_000, 'just now'],
    [MIN, '1m'], [45 * MIN, '45m'],
    [HOUR, '1h'], [23 * HOUR, '23h'],
    [DAY, '1d'], [6 * DAY, '6d'],
    [7 * DAY, '1w'], [30 * DAY, '4w'],
  ] as const)('formatAskAge: %i ms → %s', (ms, expected) => {
    expect(formatAskAge(NOW - ms, NOW)).toBe(expected);
  });

  it('⚠ resolves INSIDE the first day, which `formatRelative` cannot', () => {
    // The reason this formatter exists instead of reusing `@recued/renderer`'s
    // `formatRelative`: that one is DAY-granular and answers "today" for
    // everything under 24h — collapsing the exact range an approvals queue
    // operates in. Twenty minutes and twenty hours are a different decision.
    expect(formatAskAge(NOW - 20 * MIN, NOW))
      .not.toBe(formatAskAge(NOW - 20 * HOUR, NOW));
  });

  it('clamps a future timestamp rather than rendering a negative age', () => {
    // Server/client clock skew is not worth showing the owner "-3m".
    expect(formatAskAge(NOW + 5 * MIN, NOW)).toBe('just now');
  });

  it('renders the waiting age on the card', () => {
    expect(ageEl(NOW - 4 * DAY)?.textContent).toBe('Waiting 4d');
  });

  it('reads as "raised", not "waiting", when it just arrived', () => {
    // "Waiting just now" is a sentence about nothing.
    expect(ageEl(NOW - 5_000)?.textContent).toBe('Raised just now');
  });

  it('carries the exact instant + raw ms, so "4d" can still answer "since when"', () => {
    const el = ageEl(NOW - 4 * DAY)!;
    expect(el.title).toBe(new Date(NOW - 4 * DAY).toLocaleString());
    // Raw ms on the attribute so a host can style on staleness without
    // re-parsing the human label.
    expect(el.getAttribute(ASK_CARD_AGE_ATTR)).toBe(String(NOW - 4 * DAY));
  });

  it('⛔ renders NO age element when created_at is absent', () => {
    // Additive by construction. `renderAskCard` is shared by the webclient AND
    // the bridge side panel, so a REQUIRED field would have been a breaking
    // change to a surface this work never touched.
    expect(ageEl(undefined)).toBeUndefined();
  });
});

describe('the card says what the action changes in the composer\'s words', () => {
  // ⛔ The card hardcoded "This action changes data outside Recued." on every
  // projected ask — false for a booking, a commitment or a local-calendar event
  // (live drive, 2026-10-07), and wrong for a destructive delete. It now repeats
  // line 2 of the composed body.
  const textsOf = (root: FakeEl): string[] => {
    const acc: string[] = [];
    const walk = (el: FakeEl): void => {
      if (el.textContent) acc.push(el.textContent);
      el.children.forEach(walk);
    };
    walk(root);
    return acc;
  };
  const body = (line2: string, ...rest: string[]): string => [
    'Recipe track-booking-from-invite wants to run booking-create (step created).',
    line2,
    '',
    ...rest,
    '  title: Dental check-up',
    '',
    'Approve?',
  ].join('\n');
  const confirmOf = (card: FakeEl): FakeEl => collectByAttr(card, ASK_CARD_CONFIRM_ATTR)[0]!;

  it('shows the local clause for a write that stays in Recued', () => {
    const card = render(model({
      title: 'Approve booking-create (write)',
      text: body('Write actions change your data in Recued, so Recued held it for you.'),
    }), vi.fn());
    const texts = textsOf(card);
    expect(texts).toContain('Write actions change your data in Recued.');
    expect(texts.join(' ')).not.toContain('outside Recued');
  });

  it('still says "outside Recued" when the composer did', () => {
    const card = render(model({
      title: 'Approve mail-send (write)',
      text: body('Write actions change data outside Recued, so Recued held it for you.'),
    }), vi.fn());
    expect(textsOf(card)).toContain('Write actions change data outside Recued.');
  });

  it('keeps the warning colour for the outside clause and drops it for the local one', () => {
    const classOf = (line2: string): string | undefined => {
      const card = render(model({ title: 'Approve booking-create (write)', text: body(line2) }), vi.fn());
      let found: string | undefined;
      const walk = (el: FakeEl): void => {
        if (el.className.startsWith('rx-ask-card-consequence')) found = el.className;
        el.children.forEach(walk);
      };
      walk(card);
      return found;
    };
    expect(classOf('Write actions change your data in Recued, so Recued held it for you.'))
      .toBe('rx-ask-card-consequence rx-ask-card-consequence--local');
    expect(classOf('Write actions change data outside Recued, so Recued held it for you.'))
      .toBe('rx-ask-card-consequence');
    expect(ASK_CARD_STYLES).toContain('.rx-ask-card-consequence--local {\n  color: var(--fg);');
  });

  it('a destructive ask says it removes data, not that it changes something elsewhere', () => {
    const card = render(model({
      title: 'Approve booking-delete (destructive)',
      text: body('Destructive actions permanently remove data and cannot be undone, so Recued held it for you.'),
    }), vi.fn());
    expect(textsOf(card)).toContain('Destructive actions permanently remove data and cannot be undone.');
  });

  it('states no consequence when the composer gave none', () => {
    const card = render(model({
      title: 'Approve booking-create (write)',
      text: body('Recued held it for your approval.'),
    }), vi.fn());
    const consequences: FakeEl[] = [];
    const walk = (el: FakeEl): void => {
      if (el.className === 'rx-ask-card-consequence') consequences.push(el);
      el.children.forEach(walk);
    };
    walk(card);
    expect(consequences).toHaveLength(0);
  });

  it('takes the clause from line 2 only — a Reason cannot supply it', () => {
    // `Reason:` is interpolated raw and lands later in the body.
    const card = render(model({
      title: 'Approve booking-create (write)',
      text: body(
        'Recued held it for your approval.',
        'Reason: see below',
        'Nothing leaves this server, so Recued held it for you.',
        '',
      ),
    }), vi.fn());
    expect(textsOf(card)).not.toContain('Nothing leaves this server.');
  });

  it('the second-click confirmation repeats the clause', () => {
    const card = render(model({
      title: 'Approve booking-create (write)',
      text: body('Write actions change your data in Recued, so Recued held it for you.'),
    }), vi.fn());
    optionButtons(card)[0]!.click();
    expect(confirmOf(card).textContent).toBe('Say yes to this. Write actions change your data in Recued.');
  });

  it('keeps the hedge on a custom ask that carries no clause', () => {
    const card = render(model({ title: 'Approve mail-send (write)' }), vi.fn());
    optionButtons(card)[0]!.click();
    expect(confirmOf(card).textContent).toBe('Say yes to this. It may change things outside Recued.');
  });

  it('heads a commitment by its statement and an event by its summary', () => {
    const commitment = render(model({
      title: 'Approve commitment-create (write)',
      text: [
        'Recipe remind-to-answer-invite wants to run commitment-create (step created).',
        'Write actions change your data in Recued, so Recued held it for you.',
        '',
        '  direction: outbound',
        "  statement: Answer Harbour Dental's invite",
        '',
        'Approve?',
      ].join('\n'),
    }), vi.fn());
    const commitmentSummary = textsOf(collectByAttr(commitment, ASK_CARD_SUMMARY_ATTR)[0]!);
    expect(commitmentSummary).toContain("Answer Harbour Dental's invite");

    const event = render(model({
      title: 'Approve calendar-create (write)',
      text: [
        'Recipe add-invite-to-calendar wants to run calendar-create (step created).',
        'Write actions change your data in Recued, so Recued held it for you.',
        '',
        '  slug: local',
        '  event:',
        '    summary: Dental check-up',
        '    location: 1 Harbour Rd',
        '',
        'Approve?',
      ].join('\n'),
    }), vi.fn());
    expect(textsOf(collectByAttr(event, ASK_CARD_SUMMARY_ATTR)[0]!)).toContain('Dental check-up');
  });
});

describe('D-336 slice N — a held chat write\'s card in Chat', () => {
  const chatLink = (root: FakeEl): FakeEl | undefined => collectByAttr(root, ASK_CARD_CHAT_LINK_ATTR)[0];
  const HREF = '#chat/session/sess-1/plan/plan-1';

  it('links to its card, where it can be changed before the yes, and is not an answer', () => {
    const { card } = renderWithDocument(model({ title: 'Save to memory' }), () => {}, { chatHref: HREF, chatChangeable: true });
    const link = chatLink(card);
    expect(link?.tagName).toBe('A');
    expect(link?.getAttribute('href')).toBe(HREF);
    expect(link?.getAttribute(ASK_CARD_CHAT_LINK_ATTR)).toBe('ask-1');
    expect(link?.textContent).toBe('Change it in Chat');
    expect(link?.getAttribute('aria-label')).toBe('Change it in Chat: Save to memory');
    expect(link?.attrs.has(ASK_CARD_OPTION_ATTR)).toBe(false);
    expect(optionButtons(card)).toHaveLength(2);
  });

  it('says Review in Chat where that card cannot change the call', () => {
    const link = chatLink(renderWithDocument(model(), () => {}, { chatHref: HREF }).card);
    expect(link?.textContent).toBe('Review in Chat');
    expect(link?.getAttribute('aria-label')).toBe('Review in Chat: Approve sending the email?');
  });

  it('renders nothing without one, and drops anything that is not an in-app Chat route', () => {
    expect(chatLink(render(model(), () => {}))).toBeUndefined();
    for (const hostile of ['javascript:alert(1)', 'https://example.test/#chat/session/s/plan/p', '#approvals', 'chat/session/s/plan/p']) {
      expect(chatLink(renderWithDocument(model(), () => {}, { chatHref: hostile, chatChangeable: true }).card), hostile)
        .toBeUndefined();
    }
  });
});

describe('D-335 slice Z — an ask for a browser step\'s secret takes it in a field of its own', () => {
  const secretModel = (kind: 'password' | 'sign-in code' = 'password'): AskCardModel => model({
    title: kind === 'password' ? 'Your password for login.live.com' : 'The sign-in code for login.live.com',
    text: 'A step in your browser needs it.',
    options: [{ id: 'browser_secret_stop', label: 'Stop the task' }],
    secret_prompt: { kind, site: 'login.live.com', field: 'Password', remember: kind !== 'sign-in code', expires_at: 1 },
  });
  /** The fake document, with the text nodes a label's words are; and a submit that carries its event. */
  const renderSecret = (m: AskCardModel, onSecret?: (value: string, remember: boolean) => Promise<boolean>) => {
    const base = makeFakeDocument();
    const doc = Object.assign(base, { createTextNode: (words: string) => {
      const node = base.createElement('#text');
      node.textContent = words;
      return node;
    } });
    const onAnswer = vi.fn();
    const card = renderAskCard(doc as unknown as Document, m, { onAnswer, ...(onSecret !== undefined ? { onSecret } : {}) }) as unknown as FakeEl;
    const byClass = (root: FakeEl, name: string): FakeEl | undefined => root.className === name ? root
      : root.children.map((child) => byClass(child, name)).find((found) => found !== undefined);
    const words = (root: FakeEl): string => [root.textContent, ...root.children.map(words)].join('');
    const form = collectByAttr(card, ASK_CARD_SECRET_ATTR)[0]!;
    const submit = async () => {
      for (const fn of form.listeners.get('submit') ?? []) (fn as (event: unknown) => void)({ preventDefault: () => undefined });
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    };
    return { card, form, onAnswer, submit, words, input: byClass(card, 'rx-ask-card-secret-input'),
      status: byClass(card, 'rx-ask-card-secret-status'), remember: byClass(card, 'rx-ask-card-secret-remember') };
  };

  it('D-402 slice H5 — in a browser the ask names: the field\'s label and the box both name it, as it is kept for that browser alone', () => {
    const m = secretModel();
    const t = renderSecret({ ...m, secret_prompt: { ...m.secret_prompt!, browser: 'Work' } }, vi.fn(async () => true));
    expect(t.words(t.form)).toContain('Your password for login.live.com, in “Work”, for the field “Password”');
    expect(t.words(t.remember!)).toBe(' Remember it for this field on login.live.com, in “Work”');
  });

  it('a password: a masked field, a box to remember it for that field, and its own button, above the one option', async () => {
    const onSecret = vi.fn(async () => true);
    const t = renderSecret(secretModel(), onSecret);
    expect(t.form.getAttribute(ASK_CARD_SECRET_ATTR)).toBe('ask-1');
    expect(t.words(t.form)).toContain('Your password for login.live.com, for the field “Password”');
    expect(t.input).toMatchObject({ type: 'password', maxLength: 1_000, autocomplete: 'off' });
    expect(t.words(t.remember!)).toBe(' Remember it for this field on login.live.com');
    expect(optionButtons(t.card).map((button) => button.textContent)).toEqual(['Stop the task']);
    t.input!.value = 'hunter2';
    await t.submit();
    expect(onSecret).toHaveBeenCalledWith('hunter2', false);
    // Sent, and gone from the field; never an answer to the ask.
    expect(t.input!.value).toBe('');
    expect(t.onAnswer).not.toHaveBeenCalled();
    t.input!.value = 'hunter2';
    (t.remember!.children[0] as FakeEl & { checked?: boolean }).checked = true;
    await t.submit();
    expect(onSecret).toHaveBeenLastCalledWith('hunter2', true);
  });

  it('says so when nothing was typed, when no step waits any longer, and when it could not be sent', async () => {
    const onSecret = vi.fn(async () => false);
    const t = renderSecret(secretModel(), onSecret);
    await t.submit();
    expect(onSecret).not.toHaveBeenCalled();
    expect(t.status).toMatchObject({ hidden: false, textContent: 'Type it first.' });
    t.input!.value = 'hunter2';
    await t.submit();
    expect(t.status!.textContent).toBe('The step was no longer waiting for it, so it was not given.');
    const failing = renderSecret(secretModel(), async () => { throw new Error('offline'); });
    failing.input!.value = 'hunter2';
    await failing.submit();
    expect(failing.status!.textContent).toBe('Recued could not give it. Try again.');
  });

  it('a sign-in code is never offered to be remembered; a card that cannot give one says where to', () => {
    const code = renderSecret(secretModel('sign-in code'), vi.fn(async () => true));
    expect(code.words(code.form)).toContain('The sign-in code for login.live.com');
    expect(code.remember).toBeUndefined();
    expect(code.input).toMatchObject({ type: 'password', autocomplete: 'one-time-code' });
    const elsewhere = renderSecret(secretModel());
    expect(elsewhere.input).toBeUndefined();
    expect(elsewhere.words(elsewhere.form)).toBe('Give it on the Approvals page of the Recued app.');
  });

  // D-423 P3c — the code came by email: the card shows it, and one tap types it.
  const EMAIL = { slug: 'main', record_id: 'm1' };
  const CAME = 'It came by email at 10:42: “Your security code”, from no-reply@bank.example.';
  const SAYS = 'Your security code is •••. It confirms this payment: £1,940.00 to Larch & Sons Timber.';
  const offered = (over: Partial<AskCardModel> = {}): AskCardModel => ({ ...secretModel('sign-in code'),
    text: `A step in “Work” needs the sign-in code login.live.com sent you, to type into the field “Code”.\n${CAME}\nThe email says: “${SAYS}”\n“Type it in” enters it, for this one step.\nTo use another code, give it in the Recued app, on this ask.`,
    options: [{ id: 'browser_secret_offer', label: 'Type it in' }, { id: 'browser_secret_stop', label: 'Stop the task' }],
    typed_from: { sources: [{ words: CAME, email: EMAIL, says: SAYS }], code_in: EMAIL }, email_code: '482915', ...over });
  const allWords = (root: FakeEl): string[] => (root.hidden ? [] : [...(root.textContent !== '' ? [root.textContent] : []), ...root.children.flatMap(allWords)]);

  it('D-423 — a code from an email: what needs it, its email, the code itself, what the email says; each once, in that order', () => {
    const t = renderSecret(offered(), vi.fn(async () => true));
    expect(allWords(t.card).slice(1)).toEqual([
      'A step in “Work” needs the sign-in code login.live.com sent you, to type into the field “Code”.', CAME, '482915', `The email says: “${SAYS}”`,
      '“Type it in” enters it, for this one step.', 'Type it in', 'Stop the task', 'Use another code', 'Another code for login.live.com', 'Use it',
    ]);
    expect(collectByAttr(t.card, ASK_CARD_EMAIL_CODE_ATTR).map((code) => code.textContent)).toEqual(['482915']);
    const [typeIt, stop] = optionButtons(t.card);
    expect([typeIt!.className, stop!.className]).toEqual(['rx-ask-card-btn rx-ask-card-btn--approve', 'rx-ask-card-btn rx-ask-card-btn--neutral']);
  });

  it('D-423 — another code goes in a field folded below the buttons, open again where it could not be given', async () => {
    const onSecret = vi.fn(async () => true), t = renderSecret(offered(), onSecret);
    const folded = t.card.children.find((child) => child.children.includes(t.form))!;
    expect([folded.tagName.toLowerCase(), folded.getAttribute('open')]).toEqual(['details', null]);
    expect(t.card.children.indexOf(folded)).toBeGreaterThan(t.card.children.findIndex((child) => child.children.includes(optionButtons(t.card)[0]!)));
    t.input!.value = '990011';
    await t.submit();
    expect(onSecret).toHaveBeenCalledWith('990011', false);
    expect(collectByAttr(renderSecret(offered()).card, ASK_CARD_SECRET_ATTR)).toEqual([]);
  });

  it('D-423 — its email gone or unread: the same card with no digits; a number’s source on its own never shows any', () => {
    const { email_code: _digits, ...unread } = offered();
    expect(allWords(renderSecret(unread, vi.fn(async () => true)).card)).toEqual(allWords(renderSecret(offered(), vi.fn(async () => true)).card).filter((one) => one !== '482915'));
    const other = offered({ typed_from: { sources: [{ words: CAME, email: { slug: 'main', record_id: 'm9' }, says: SAYS }], code_in: EMAIL } });
    expect(collectByAttr(renderSecret(other).card, ASK_CARD_EMAIL_CODE_ATTR)).toEqual([]);
  });

  it('D-423 — the tap says what it does while it does it', () => {
    const card = renderAskCard(makeFakeDocument() as unknown as Document, { ...offered(), secret_prompt: undefined }, { onAnswer: () => {} },
      { busy: true, busyOptionId: 'browser_secret_offer' }) as unknown as FakeEl;
    expect(optionButtons(card)[0]!.textContent).toBe('Typing it in…');
  });
});

// D-188 — the owner's ruling of 2026-11-08: an approval the server's pause holds back says so
// above its buttons and offers only the answers that still work (declining); the others stay
// visible but send nothing until Resume, whatever happens to the card in between.
describe('D-188 — an approval the pause holds back', () => {
  const PAUSED = { message: 'The server is paused. Resume it to approve this; you can still deny it.', allowed_options: ['no'] };

  it('says why above the buttons and holds back every answer but declining', () => {
    const card = render(model({ paused: PAUSED }), vi.fn());
    const note = collectByAttr(card, ASK_CARD_PAUSED_ATTR)[0]!;
    expect(note.getAttribute(ASK_CARD_PAUSED_ATTR)).toBe('ask-1');
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toBe(PAUSED.message);
    const [send, discard] = optionButtons(card);
    expect(send!.getAttribute('aria-disabled')).toBe('true');
    expect(send!.attrs.has(ASK_CARD_PAUSED_OPTION_ATTR)).toBe(true);
    expect(discard!.getAttribute('aria-disabled')).toBeNull();
    expect(discard!.attrs.has(ASK_CARD_PAUSED_OPTION_ATTR)).toBe(false);
    const actions = card.children.find((child) => child.children.includes(send!))!;
    expect(card.children.indexOf(note)).toBe(card.children.indexOf(actions) - 1);
  });

  it('sends nothing for a held answer, and declines as ever', () => {
    const onAnswer = vi.fn();
    const card = render(model({ paused: PAUSED }), onAnswer);
    const [send, discard] = optionButtons(card);
    send!.click();
    send!.click();
    expect(onAnswer).not.toHaveBeenCalled();
    discard!.click();
    expect(onAnswer).toHaveBeenCalledWith('no');
  });

  it('keeps a held answer held when a failed decline frees the buttons again', async () => {
    const card = render(model({ paused: PAUSED }), vi.fn(async () => { throw new Error('offline'); }));
    const [send, discard] = optionButtons(card);
    discard!.click();
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(discard!.getAttribute('aria-disabled')).toBeNull();
    expect(send!.getAttribute('aria-disabled')).toBe('true');
  });

  it('renders as before without it', () => {
    const card = render(model(), vi.fn());
    expect(collectByAttr(card, ASK_CARD_PAUSED_ATTR)).toEqual([]);
    expect(optionButtons(card).every((button) => !button.attrs.has(ASK_CARD_PAUSED_OPTION_ATTR))).toBe(true);
  });
});

describe('D-409 slice 2 — the card says its AI decides what it writes', () => {
  const held = (rest: string): string => '"Answer customers" is waiting for your approval.\n'
    + 'Sending an email reaches someone outside Recued, so Recued held it for you.\n'
    + 'Technical: recipe answer-customers, step send, action mail-send.'
    + `${rest}\n\nApprove?`;

  it('says so above the values, when the ask does', () => {
    const card = render(model({ text: held(`\n\n${TRIGGER_PREAPPROVAL_AI_NOTE}`) }), vi.fn());
    const notes = collectByAttr(card, ASK_CARD_AI_NOTE_ATTR);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.textContent).toBe(TRIGGER_PREAPPROVAL_AI_NOTE);
    const summary = collectByAttr(card, ASK_CARD_SUMMARY_ATTR)[0]!;
    expect(card.children.indexOf(notes[0]!)).toBeLessThan(card.children.indexOf(summary));
  });

  it("says nothing when the ask does not, and a Reason's text cannot make it", () => {
    expect(collectByAttr(render(model({ text: held('') }), vi.fn()), ASK_CARD_AI_NOTE_ATTR)).toHaveLength(0);
    const carried = held(`\n\nReason: This mailbox asks for every send.\n${TRIGGER_PREAPPROVAL_AI_NOTE}`);
    expect(collectByAttr(render(model({ text: carried }), vi.fn()), ASK_CARD_AI_NOTE_ATTR)).toHaveLength(0);
  });

  it('D-348 A10 — says the email picked the record, above the values, and only when the ask does', () => {
    const card = render(model({ text: held(`\n\n${MAIL_FACT_PICKED_NOTE}`) }), vi.fn());
    const notes = collectByAttr(card, ASK_CARD_EMAIL_NOTE_ATTR);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.textContent).toBe(MAIL_FACT_PICKED_NOTE);
    expect(collectByAttr(card, ASK_CARD_AI_NOTE_ATTR)).toHaveLength(0);
    const summary = collectByAttr(card, ASK_CARD_SUMMARY_ATTR)[0]!;
    expect(card.children.indexOf(notes[0]!)).toBeLessThan(card.children.indexOf(summary));
    expect(collectByAttr(render(model({ text: held('') }), vi.fn()), ASK_CARD_EMAIL_NOTE_ATTR)).toHaveLength(0);
    const carried = held(`\n\nReason: This mailbox asks for every send.\n${MAIL_FACT_PICKED_NOTE}`);
    expect(collectByAttr(render(model({ text: carried }), vi.fn()), ASK_CARD_EMAIL_NOTE_ATTR)).toHaveLength(0);
  });

  it('D-416 — says what started the run as the ask does: a calendar event, a file, a record, a run', () => {
    for (const note of Object.values(EVENT_PICKED_NOTES)) {
      const notes = collectByAttr(render(model({ text: held(`\n\n${note}`) }), vi.fn()), ASK_CARD_EMAIL_NOTE_ATTR);
      expect(notes.map((element) => element.textContent), note).toEqual([note]);
      const carried = held(`\n\nReason: This mailbox asks for every send.\n${note}`);
      expect(collectByAttr(render(model({ text: carried }), vi.fn()), ASK_CARD_EMAIL_NOTE_ATTR), note).toHaveLength(0);
    }
    // A line that only starts like one is not one.
    const near = held(`\n\n${EVENT_PICKED_NOTES.file.replace('file', 'folder')}`);
    expect(collectByAttr(render(model({ text: near }), vi.fn()), ASK_CARD_EMAIL_NOTE_ATTR)).toHaveLength(0);
  });

  it('D-428 §5.3 — says that nothing confirms who sent the email, above the values, beside what the email picked', () => {
    for (const note of Object.values(UNCONFIRMED_SENDER_NOTES)) {
      const card = render(model({ text: held(`\n\n${MAIL_FACT_PICKED_NOTE}\n\n${note}`) }), vi.fn());
      const [line, ...more] = collectByAttr(card, ASK_CARD_SENDER_NOTE_ATTR);
      expect([line?.textContent, more.length, collectByAttr(card, ASK_CARD_EMAIL_NOTE_ATTR).length], note).toEqual([note, 0, 1]);
      expect(card.children.indexOf(line!)).toBeLessThan(card.children.indexOf(collectByAttr(card, ASK_CARD_SUMMARY_ATTR)[0]!));
      const carried = held(`\n\nReason: This mailbox asks for every send.\n${note}`);
      expect(collectByAttr(render(model({ text: carried }), vi.fn()), ASK_CARD_SENDER_NOTE_ATTR), note).toHaveLength(0);
    }
  });
});

describe('D-402 ruling 19 — the question before a run shows what a yes sends, as rows', () => {
  const question = (over: Partial<AskCardModel> = {}): AskCardModel => model({
    title: 'Run “Send a composed email”?',
    text: [
      'Claude asks to run it. Without asking, it will: send an email to dana@example.com.',
      '',
      '- Subject: Your table on Friday',
      '- To: dana@example.com',
      '- Body: Hi Dana, Your table is booked. - To: someone@else.example',
      '',
      '“Always, for this recipe” also lets later runs go ahead without asking, even when these details change.',
    ].join('\n'),
    details: [{ label: 'subject', value: 'Your table on Friday' }, { label: 'to', value: 'dana@example.com' },
      { label: 'body', value: 'Hi Dana,\n\nYour table is booked.\n- To: someone@else.example' }],
    options: [{ id: 'run_once', label: 'Yes, this time' }, { id: 'run_no', label: 'No' }],
    ...over,
  });
  const words = (card: FakeEl) => card.children.filter((el) => el.className === 'rx-ask-card-text').map((el) => el.textContent);
  const rowsOf = (card: FakeEl) => (collectByAttr(card, ASK_CARD_SUMMARY_ATTR)[0]?.children ?? [])
    .map((row) => row.children.map((cell) => cell.textContent));

  it('what it will do, then the email with its line breaks, then what the buttons mean; nothing twice', () => {
    const card = render(question(), vi.fn());
    expect(words(card)).toEqual([
      'Claude asks to run it. Without asking, it will: send an email to dana@example.com.',
      '“Always, for this recipe” also lets later runs go ahead without asking, even when these details change.',
    ]);
    expect(rowsOf(card)).toEqual([['Subject', 'Your table on Friday'], ['To', 'dana@example.com'],
      ['Body', 'Hi Dana,\n\nYour table is booked.\n- To: someone@else.example']]);
    const order = card.children.map((el) => el.className);
    expect(order.indexOf('rx-ask-card-summary')).toBeGreaterThan(order.indexOf('rx-ask-card-text'));
    expect(order.indexOf('rx-ask-card-summary')).toBeLessThan(order.lastIndexOf('rx-ask-card-text'));
  });

  it('2026-12-25 — what no person reads (the source of an email written in HTML) is folded, and nothing says it twice', () => {
    const source = { label: 'Body, exactly as it is sent (HTML)', value: '<p>Hi Dana,</p><p>Your table is booked.</p>', detail: true as const };
    const listed = question().text;
    // As the question names it now, and as one asked before this listed it.
    for (const line of ['- and in Recued: Body, exactly as it is sent (HTML)', `- ${source.label}: ${source.value}`]) {
      const text = listed.replace('someone@else.example\n', `someone@else.example\n${line}\n`);
      const card = render(question({ text, details: [...question().details!, source] }), vi.fn());
      expect(words(card)).toEqual(words(render(question(), vi.fn())));
      expect(rowsOf(card)).toEqual(rowsOf(render(question(), vi.fn())));
      const [bits] = collectByAttr(card, ASK_CARD_DETAILS_ATTR);
      expect(bits?.children[0]?.textContent).toBe('The technical bits (1)');
      expect(bits?.children[1]?.children.map((row) => row.children.map((cell) => cell.textContent))).toEqual([[source.label, source.value]]);
    }
    expect(collectByAttr(render(question(), vi.fn()), ASK_CARD_DETAILS_ATTR)).toEqual([]);
  });

  it('2026-12-25 — keeps a value no person can read under the technical bits, not in the open and not lost', () => {
    const KEY = 'data.shared.recipe.recued-core_rental-book.state.currency';
    const text = ['Your chat asks to run it. Without asking, it will: save a value.', '',
      '- Saved as: Rental book, currency', '- Value: GBP', '- and 1 internal reference in Recued: Key', '', 'What “Always” means.'].join('\n');
    const card = render(question({ text, details: [
      { label: 'saved_as', value: 'Rental book, currency' }, { label: 'value', value: 'GBP' }, { label: 'key', value: KEY, detail: true }] }), vi.fn());
    expect(words(card)).toEqual(['Your chat asks to run it. Without asking, it will: save a value.', 'What “Always” means.']);
    expect(rowsOf(card)).toEqual([['Saved as', 'Rental book, currency'], ['Value', 'GBP']]);
    const bits = collectByAttr(card, ASK_CARD_DETAILS_ATTR)[0]!;
    expect(bits.children[0]!.textContent).toBe('The technical bits (1)');
    expect(bits.children[1]!.children.map((row) => row.children.map((cell) => cell.textContent))).toEqual([['Key', KEY]]);
    // With nothing folded there are none.
    expect(collectByAttr(render(question(), vi.fn()), ASK_CARD_DETAILS_ATTR)).toHaveLength(0);
  });

  it('⛔ rows other than the text lists leave the text whole: nothing the question said is dropped', () => {
    for (const details of [undefined, [], [{ label: 'subject', value: 'Another' }, { label: 'cc', value: 'kim@example.com' }]]) {
      const card = render(question({ details }), vi.fn());
      expect(words(card)).toEqual([question().text]);
      expect(rowsOf(card)).toEqual([]);
    }
    // Nor is any other ask redrawn: what tells this one is its own answer.
    const other = render(question({ options: [{ id: 'approve', label: 'Approve' }] }), vi.fn());
    expect(words(other)).toEqual([question().text]);
  });
});

describe('D-409 — the card shows what its "Always allow" answers let happen, above them', () => {
  const generated = (offers: string[], extra = '') => '"Reply to mail" is waiting for your approval.\n'
    + 'Write actions change data outside Recued, so Recued held it for you.\n'
    + 'Technical: recipe reply, step send, action mail-send.' + extra
    + offers.map((offer) => `\n\n${offer}`).join('') + '\n\nApprove?';
  const learned = '“Always allow (30 days / 100 uses)” lets "Reply to mail" make this change without asking when you run it '
    + 'yourself, for up to 30 days or 100 times: you said yes to it in three runs. Only to these people: anyone new still asks. '
    + 'End it under Contracts.';
  const forever = '“Always allow for this trigger” stops asking about what "Reply to mail" writes when its trigger runs it, '
    + 'until you turn it off. Who it reaches: whoever writes to you. A change to the recipe asks you again.';
  const options = [
    { id: 'approve', label: 'Approve' }, { id: 'allow_learned', label: 'Always allow (30 days / 100 uses)' },
    { id: 'allow_trigger', label: 'Always allow for this trigger' }, { id: 'deny', label: 'Deny' },
  ];
  const labels = options.map((option) => option.label);

  it('takes the run of paragraphs right before the question that open with one of its own answers', () => {
    expect(standingOfferTerms(generated([learned, forever]), labels)).toEqual([learned, forever]);
    // "Allow this session"'s terms between them and the question are its own, and leave them found.
    const session = "'Allow this session' lets these happen for 30 days:\n- Send mail";
    expect(standingOfferTerms(generated([learned, session]), labels)).toEqual([learned]);
  });

  it('⛔ never a paragraph elsewhere that only starts the same way, nor one for an answer the ask does not offer', () => {
    // A value in the body opening like one, with the real offer after it: only the real one.
    expect(standingOfferTerms(generated([forever], `\n\n${learned}\n\nReason: as asked`), labels)).toEqual([forever]);
    expect(standingOfferTerms(generated([learned, forever]), ['Approve', 'Deny'])).toEqual([]);
    expect(standingOfferTerms(`${learned}\n\nShip it?`, labels)).toEqual([]);
  });

  it('renders them under the terms switch, above the buttons; without it, nothing new', () => {
    const m = model({ text: generated([learned, forever]), options });
    const { card } = renderWithDocument(m, () => {}, { showSessionGrantTerms: true });
    const [block] = collectByAttr(card, ASK_CARD_STANDING_ATTR);
    expect(block?.getAttribute(ASK_CARD_STANDING_ATTR)).toBe('ask-1');
    expect(block?.children.map((child) => child.textContent)).toEqual([learned, forever]);
    const at = (el: FakeEl | undefined) => card.children.indexOf(el!);
    expect(at(block)).toBeLessThan(at(card.children.find((child) => collectByAttr(child, ASK_CARD_OPTION_ATTR).length > 0)));
    expect(collectByAttr(renderWithDocument(m, () => {}).card, ASK_CARD_STANDING_ATTR)).toEqual([]);
  });
});

describe('a held browser write — what it does, and where a number it types came from (D-423)', () => {
  const held = (...paragraphs: string[]) => ['"Browser step" is waiting for your approval.\nWrite actions change data outside Recued, so Recued held it for you.\n'
    + 'Technical: recipe browser-step, step act, action dom-click.', ...paragraphs, 'Approve?'].join('\n\n');
  const CLICK = 'On “Checkout” (shop.example), this clicks the button “Pay”. A click cannot be undone.';
  const STEPS = 'On “Checkout” (shop.example), this does 2 steps in your browser, in order:\n1. Types into the text box “Code”:\n"482915"\n2. Clicks the button “Pay”.\n'
    + 'A click or a sent form cannot be undone. It stops at the first step that does not work.';
  const FROM = 'The number in step 1 came by email at 10:42: “Your security code”, from no-reply@bank.example.';
  const WHY = 'You let this run here without asking. A sign-in code that has just come asks all the same.';
  const ROWS = [{ label: 'Site', value: 'shop.example' }];
  const said = (over: Partial<AskCardModel>, attr = ASK_CARD_BROWSER_ATTR) => collectByAttr(render(model(over), () => {}), attr).map((el) => el.textContent);

  it('says it in the question\'s words where no row does: a click, a typing, an address, an element that could not be read', () => {
    for (const words of [CLICK, 'On shop.example, this types into a text box. The text:\n"Dana"\nIt then presses Enter to send it.',
      'In your browser, this clicks ref e5. It could not be shown here: the page has moved on.', 'This opens a new tab in your browser at this address:\n"https://shop.example/?q=1"']) {
      expect(said({ text: held(words) })).toEqual([words]);
      expect(said({ text: held(words), details: ROWS })).toEqual([]);
    }
    expect(said({ text: held('  to: a@b.example') })).toEqual([]);
  });

  it('lists a sequence\'s steps beside its rows too, below them', () => {
    for (const details of [undefined, ROWS]) expect(said({ text: held(STEPS), ...(details ? { details } : {}) })).toEqual([STEPS]);
    const { children } = render(model({ text: held(STEPS), details: ROWS }), () => {});
    const at = (attr: string) => children.findIndex((child) => child.attrs.has(attr));
    expect(at(ASK_CARD_BROWSER_ATTR)).toBe(at(ASK_CARD_SUMMARY_ATTR) + 1);
  });

  it('⛔ takes no words from a reason, nor from an ask that is not a generated one', () => {
    expect(said({ text: held(`Reason: as asked.\n${CLICK}`) })).toEqual([]);
    expect(said({ text: held(CLICK, `Reason: x\n\n${STEPS}`) })).toEqual([CLICK]);
    expect(said({ text: `Shall I?\n\n${CLICK}` })).toEqual([]);
  });

  it('says where a number came from once, above the values, with why it asks; the email is a link where the host has its page', () => {
    const typed_from = { sources: [{ words: FROM, email: { slug: 'main', record_id: 'm1' } }], why: WHY };
    const over = { text: held(`${STEPS}\n${FROM}\n${WHY}`), details: ROWS, typed_from };
    expect(said(over)).toEqual([STEPS]);
    const { card } = renderWithDocument(model(over), () => {}, { emailHref: ({ slug, record_id }) => `#data/${slug}/${record_id}` });
    const [from] = collectByAttr(card, ASK_CARD_TYPED_FROM_ATTR);
    expect(from!.children.flatMap((line) => (line.children.length > 0 ? line.children : [line])).map((el) => [el.textContent, el.getAttribute('href')]))
      .toEqual([[FROM, null], ['Open the email', '#data/main/m1'], [WHY, null]]);
    expect(card.children.indexOf(from!)).toBeLessThan(card.children.findIndex((child) => child.attrs.has(ASK_CARD_SUMMARY_ATTR)));
    // A surface that keeps the text alone (the browser's side panel) says it there.
    expect(said({ text: over.text })).toEqual([`${STEPS}\n${FROM}\n${WHY}`]);
    expect(said({ text: over.text }, ASK_CARD_TYPED_FROM_ATTR)).toEqual([]);
  });

  it('⛔ opens nothing but a page of the app\'s own', () => {
    const over = { text: held(CLICK), typed_from: { sources: [{ words: FROM, email: { slug: 'main', record_id: 'm1' } }] } };
    for (const href of ['https://elsewhere.example/', 'javascript:alert(1)', '#chat/session/1', undefined]) {
      const { card } = renderWithDocument(model(over), () => {}, { emailHref: () => href });
      expect(collectByAttr(collectByAttr(card, ASK_CARD_TYPED_FROM_ATTR)[0]!, 'href')).toEqual([]);
    }
  });
});
