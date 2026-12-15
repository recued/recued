/** D-410 slice 4a, part 2 — an AI automation's held reply on its card in the case's Chat: which card offers the field,
 *  what approving sends, and how the field is drawn (`plan-reply-editor.ts`). The route's own use is in
 *  `d-137-p3-plan-approval-card.test.ts`. */
import { describe, expect, it } from 'vitest';
import { AI_AUTOMATION_REPLY_BODY_MAX_CHARS, AI_AUTOMATION_REPLY_TOOL } from '@recued/contracts';

import {
  PLAN_REPLY_EMPTY, PLAN_REPLY_FIELD_ATTR, PLAN_REPLY_NOTE, PLAN_REPLY_TOO_LONG, planReplyDraft, planReplyEdit,
  planReplyEditable, renderPlanReplyEditor,
} from '../plan-reply-editor.js';

const ARGS = { body: 'Hello Ana,\n\nWe open 9 to 1 on Saturdays.', to: 'ana@shop.example', answers: { slug: 'work', record_id: 'mail:1' } };
const CARD = { status: 'proposed', held: true, tool: AI_AUTOMATION_REPLY_TOOL, editable_args: ['body'], args: ARGS };

describe('D-410 slice 4a — an AI automation\'s held reply, changed on its card', () => {
  it('is a field only on a held reply that still waits, whose server takes a change to its text', () => {
    expect(planReplyEditable(CARD)).toBe(true);
    for (const other of [
      { ...CARD, status: 'approved' }, { ...CARD, held: false }, { ...CARD, payload_available: false },
      { ...CARD, tool: 'memory.write' }, { ...CARD, editable_args: [] }, { ...CARD, editable_args: undefined },
      { ...CARD, args: { ...ARGS, body: 7 } }, { ...CARD, args: null }, { ...CARD, args: ['body'] },
    ]) expect(planReplyEditable(other), JSON.stringify(other)).toBe(false);
  });

  it('sends the reply only when it differs from the proposal, trimmed, and never an empty or overlong one', () => {
    const draft = planReplyDraft(ARGS);
    expect(draft).toEqual({ proposed: ARGS.body, body: ARGS.body });
    expect(planReplyEdit(draft)).toBeUndefined();
    // The same words with space around them are no change, as is a proposal that ends in a line break, left alone:
    // the server would otherwise log the automation's reply as the owner's.
    expect(planReplyEdit({ ...draft, body: `\n  ${ARGS.body}  \n` })).toBeUndefined();
    expect(planReplyEdit(planReplyDraft({ body: 'Hello Ana,\n\nSee you Saturday.\n' }))).toBeUndefined();
    expect(planReplyEdit({ ...draft, body: '  Hello Ana, we open at 9.\n' })).toEqual({ body: 'Hello Ana, we open at 9.' });
    expect(planReplyEdit({ ...draft, body: ' \n ' })).toEqual({ error: PLAN_REPLY_EMPTY });
    expect(planReplyEdit({ ...draft, body: 'x'.repeat(AI_AUTOMATION_REPLY_BODY_MAX_CHARS + 1) })).toEqual({ error: PLAN_REPLY_TOO_LONG });
    expect(planReplyEdit({ ...draft, body: 'x'.repeat(AI_AUTOMATION_REPLY_BODY_MAX_CHARS) })).toEqual({ body: 'x'.repeat(AI_AUTOMATION_REPLY_BODY_MAX_CHARS) });
  });

  it('draws the reply whole, its line breaks and markup kept as text, read-only while it is answered', () => {
    const body = 'Hello <b>Ana</b> & co,\n\nWe open 9 to 1.';
    const html = renderPlanReplyEditor({ proposed: body, body }, 'p1', false);
    expect(html).toContain(PLAN_REPLY_NOTE);
    expect(html).toContain('<label class="chat-plan-reply-label" for="p1-body">The reply</label>');
    expect(html).toContain(`${PLAN_REPLY_FIELD_ATTR}="body">Hello &lt;b&gt;Ana&lt;/b&gt; &amp; co,\n\nWe open 9 to 1.</textarea>`);
    expect(html).not.toContain('readonly');
    expect(html).not.toContain('role="alert"');
    expect(renderPlanReplyEditor({ proposed: body, body }, 'p1', true)).toContain(' readonly>');
    expect(renderPlanReplyEditor({ proposed: body, body: '', error: PLAN_REPLY_EMPTY }, 'p1', false))
      .toContain(`<p class="chat-plan-reply-error" role="alert">${PLAN_REPLY_EMPTY}</p>`);
  });

  it('gives a short reply four rows and a long one at most fourteen', () => {
    const rows = (body: string): string => /rows="(\d+)"/.exec(renderPlanReplyEditor({ proposed: body, body }, 'p', false))![1]!;
    expect(rows('Thanks!')).toBe('4');
    expect(rows(Array.from({ length: 8 }, (_, i) => `Line ${String(i)}`).join('\n'))).toBe('8');
    expect(rows('word '.repeat(2_000))).toBe('14');
  });
});
