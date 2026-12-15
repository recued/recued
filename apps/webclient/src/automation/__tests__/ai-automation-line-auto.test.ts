/** D-410 slice 10, part 4 — Auto on an AI automation's line (`ai-automation-line.ts`; §1.1; the owner, 2026-12-11:
 *  "Yes, your call"): its state and chip once Auto is on, Switch Auto on behind its review, and Turn off Auto after what
 *  it ends. The page that holds it is `d-410-slice-10-auto-line.test.ts`. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_AUTO_NOTHING_MORE,
  AI_AUTOMATION_AUTO_REVIEW_MOVED,
  AI_AUTOMATION_START_LIMITS,
  aiAutomationAutoColumns,
  aiAutomationAutoColumnWords,
  aiAutomationAutoLimitsWords,
  aiAutomationAutoRehearsalWords,
  type AiAutomationAutoReview,
  type DishAiAutomation,
} from '@recued/contracts';
import { e } from '@recued/ui-shared';

import {
  AI_AUTOMATION_ACTIONS,
  AI_AUTOMATION_LINE_STYLES,
  aiAutomationLineState,
  aiAutomationOpenFits,
  renderAiAutomationLine,
  type AiAutomationAutoRead,
  type AiAutomationLineView,
  type AiAutomationOpen,
} from '../ai-automation-line.js';

const ON = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1', auto: { on_at: 1_700_000_000_000 } } as DishAiAutomation;
const OFF = { switched_over: true, grid: { preset: 'balanced' }, model_source_id: 'slot_1' } as DishAiAutomation;

const view = (settings: DishAiAutomation | undefined, over: Partial<AiAutomationLineView> = {}): AiAutomationLineView => ({
  dish_id: 'dsh_desk', called: 'Support desk', settings,
  models: [{ id: 'slot_1', label: 'Your key: Fast · anthropic', goesTo: "Customers' emails go to anthropic, on your own key." }],
  open: null, busy: false, canChange: true, autoSwitch: true, ...over,
});
const docs = (settings: DishAiAutomation | undefined, over: Partial<AiAutomationLineView> = {}): AiAutomationLineView =>
  view(settings, { dish_id: 'dsh_docs', called: 'Paid briefs', works: 'paid_documents', models: 'unavailable', ...over });

const REVIEW = (over: Partial<AiAutomationAutoReview> = {}): AiAutomationAutoReview => ({
  automation_id: 'dsh_desk', automation_name: 'Support desk', switched_over: true, grid: 'balanced',
  rehearsal: { read: 40, total: 31, more: true, on_its_own: 9 },
  columns: aiAutomationAutoColumns({ preset: 'balanced' }),
  learned: [{ what: 'Reply in the case', where: 'in Routine cases' }],
  limits: AI_AUTOMATION_START_LIMITS,
  review_digest: 'a'.repeat(64),
  ...over,
});

const open = (kind: 'auto-on' | 'auto-off', review: AiAutomationAutoRead): AiAutomationOpen => ({ kind, review });
const flat = (html: string): string => html.replace(/\s+/g, ' ');
/** The button for one action, as the line draws it, or undefined when it draws none. */
const button = (html: string, action: string): string | undefined =>
  new RegExp(`<button[^>]*data-recued-automation-action="${action}"[^>]*>[^<]*</button>`).exec(html)?.[0];

describe('D-410 slice 10, part 4 — Auto on an AI automation\'s line', () => {
  it('Auto on is its own state, with its chip and its sentence; a pause says paused first, and on today\'s rules none', () => {
    expect(aiAutomationLineState(view(ON))).toBe('auto');
    expect(aiAutomationLineState(view(OFF))).toBe('rehearsal');
    expect(aiAutomationLineState(view({ ...ON, paused: true }))).toBe('paused');
    // Auto is on only while it is switched over: left on a dish switched back, its line keeps today's rules.
    expect(aiAutomationLineState(view({ ...ON, switched_over: false }))).toBe('today');
    const html = flat(renderAiAutomationLine(view(ON)));
    expect(html).toContain('data-state="auto"');
    expect(html).toContain('<span class="automation-ai-chip automation-ai-chip--auto">Auto on</span>');
    expect(html).toContain('Its AI works each new email as a case. With Auto on, what its grid lets go goes without asking'
      + ' you, within its limits.');
    expect(html).not.toContain('In rehearsal');
    expect(AI_AUTOMATION_LINE_STYLES).toContain('.automation-ai-chip--auto {');
  });

  it('a paid-documents automation with Auto on: its grid decides making a document; sending one asks every time', () => {
    expect(aiAutomationLineState(docs(ON))).toBe('auto');
    expect(flat(renderAiAutomationLine(docs(ON)))).toContain('It works each paid order as a case. With Auto on, its grid'
      + ' decides whether it asks you before making each document, and it asks you every time before sending one.');
  });

  it('offers Switch Auto on while it is off and Turn off Auto while it is on, paused or not, beside its other controls', () => {
    const off = renderAiAutomationLine(view(OFF));
    expect(button(off, AI_AUTOMATION_ACTIONS.autoOn)).toContain('aria-label="Switch Auto on for Support desk"');
    expect(button(off, AI_AUTOMATION_ACTIONS.autoOn)).toContain('>Switch Auto on</button>');
    expect(button(off, AI_AUTOMATION_ACTIONS.autoOff)).toBeUndefined();
    expect(button(off, AI_AUTOMATION_ACTIONS.pause)).toBeDefined();
    expect(button(off, AI_AUTOMATION_ACTIONS.switchBack)).toBeDefined();
    const on = renderAiAutomationLine(view(ON));
    expect(button(on, AI_AUTOMATION_ACTIONS.autoOff)).toContain('>Turn off Auto</button>');
    expect(button(on, AI_AUTOMATION_ACTIONS.autoOn)).toBeUndefined();
    // A pause keeps Auto, so its line still offers to turn it off.
    const paused = renderAiAutomationLine(view({ ...ON, paused: true }));
    expect(button(paused, AI_AUTOMATION_ACTIONS.resume)).toBeDefined();
    expect(button(paused, AI_AUTOMATION_ACTIONS.autoOff)).toBeDefined();
    // Waiting for a model it may still be switched on: no email reaches its AI until one is chosen.
    expect(button(renderAiAutomationLine(view({ ...OFF, model_source_id: undefined })), AI_AUTOMATION_ACTIONS.autoOn)).toBeDefined();
  });

  it('offers neither on today\'s rules, on a page that cannot switch it, one that cannot change the dish, or under a panel', () => {
    for (const html of [
      renderAiAutomationLine(view({ ...ON, switched_over: false })),
      renderAiAutomationLine(view(OFF, { autoSwitch: undefined })),
      renderAiAutomationLine(view(ON, { autoSwitch: undefined })),
      renderAiAutomationLine(view(OFF, { canChange: false })),
      renderAiAutomationLine(view(OFF, { open: { kind: 'switch-over', model: 'slot_1' } })),
    ]) {
      expect(button(html, AI_AUTOMATION_ACTIONS.autoOn)).toBeUndefined();
      expect(button(html, AI_AUTOMATION_ACTIONS.autoOff)).toBeUndefined();
    }
  });
});

describe('D-410 slice 10, part 4 — Switch Auto on, behind its review', () => {
  it('while its review reads, it says so and its switch waits', () => {
    const html = renderAiAutomationLine(view(OFF, { open: open('auto-on', { state: 'reading' }) }));
    expect(html).toContain('<p class="automation-ai-panel-title">Switch Auto on?</p>');
    expect(html).toContain('<li>Reading what Auto would let it do…</li>');
    expect(button(html, AI_AUTOMATION_ACTIONS.autoOnConfirm)).toContain('aria-disabled="true"');
    expect(button(html, AI_AUTOMATION_ACTIONS.cancel)).not.toContain('aria-disabled');
    // The panel stands in for the line's controls.
    expect(button(html, AI_AUTOMATION_ACTIONS.pause)).toBeUndefined();
  });

  it('read: what it would have done in rehearsal, each column it acts in, the rules that go at once, its limits, the way back', () => {
    const review = REVIEW();
    const html = flat(renderAiAutomationLine(view(OFF, { open: open('auto-on', { state: 'read', review }) })));
    expect(html).toContain(`<li>${e(aiAutomationAutoRehearsalWords(review.rehearsal))}</li>`);
    expect(html).toContain('Of the last 31 calls it asked you about in rehearsal, its grid would have made 9 without asking.');
    const lines = review.columns.flatMap((column) => aiAutomationAutoColumnWords(column));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(html).toContain(`<li>${e(line)}</li>`);
    expect(html).not.toContain(e(AI_AUTOMATION_AUTO_NOTHING_MORE));
    expect(html).toContain('<li>The rule your approvals taught it goes at once:<ul><li>Reply in the case (in Routine cases)</li></ul></li>');
    expect(html).toContain(`<li>${e(aiAutomationAutoLimitsWords(review.limits))}</li>`);
    expect(html).toContain('<li>Turn off Auto puts it back in rehearsal at once, and ends the rules it learned.</li>');
    expect(button(html, AI_AUTOMATION_ACTIONS.autoOnConfirm)).not.toContain('aria-disabled');
    expect(button(html, AI_AUTOMATION_ACTIONS.autoOnConfirm)).toContain('>Switch Auto on</button>');
    expect(html).not.toContain(e(AI_AUTOMATION_AUTO_REVIEW_MOVED));
  });

  it('with no call in rehearsal, no column it acts in, and no rule learned, it says so for each', () => {
    const review = REVIEW({ rehearsal: { read: 0, total: 0, more: false, on_its_own: 0 }, columns: [], learned: [] });
    const html = flat(renderAiAutomationLine(view(OFF, { open: open('auto-on', { state: 'read', review }) })));
    expect(html).toContain('<li>It has made no call in rehearsal yet, so there is nothing to compare.</li>');
    expect(html).toContain(`<li>${e(AI_AUTOMATION_AUTO_NOTHING_MORE)}</li>`);
    expect(html).not.toContain('taught it');
    // Still its switch: the owner may switch Auto on before it has worked any case.
    expect(button(html, AI_AUTOMATION_ACTIONS.autoOnConfirm)).not.toContain('aria-disabled');
  });

  it('several rules go at once; what a rule says is shown as text', () => {
    const review = REVIEW({ learned: [{ what: 'Reply <b>in</b> the case', where: 'in Routine cases' }, { what: 'Add a task', where: 'in every case' }] });
    const html = flat(renderAiAutomationLine(view(OFF, { open: open('auto-on', { state: 'read', review }) })));
    expect(html).toContain('<li>The rules your approvals taught it go at once:<ul><li>Reply &lt;b&gt;in&lt;/b&gt; the case (in Routine cases)</li>'
      + '<li>Add a task (in every case)</li></ul></li>');
    expect(html).not.toContain('<b>in</b>');
  });

  it('read again after a switch refused because it moved, it says why first', () => {
    const html = flat(renderAiAutomationLine(view(OFF, { open: open('auto-on', { state: 'read', review: REVIEW(), moved: true }) })));
    expect(html).toContain(`<p class="automation-ai-note" role="alert">${e(AI_AUTOMATION_AUTO_REVIEW_MOVED)}</p>`);
    expect(html.indexOf(e(AI_AUTOMATION_AUTO_REVIEW_MOVED))).toBeLessThan(html.indexOf('automation-ai-panel-list'));
    expect(flat(renderAiAutomationLine(view(OFF, { open: open('auto-on', { state: 'reading', moved: true }) }))))
      .toContain(e(AI_AUTOMATION_AUTO_REVIEW_MOVED));
  });

  it('a review that could not be read switches nothing, and one a server has no Auto for says to update it', () => {
    const failed = renderAiAutomationLine(view(OFF, { open: open('auto-on', { state: 'failed' }) }));
    expect(flat(failed)).toContain('Recued could not read what Auto would let it do, so it cannot be switched on from here.');
    expect(button(failed, AI_AUTOMATION_ACTIONS.autoOnConfirm)).toContain('aria-disabled="true"');
    const newer = renderAiAutomationLine(view(OFF, { open: open('auto-on', { state: 'failed', newer: true }) }));
    expect(flat(newer)).toContain('Switching Auto on needs a newer Recued server. Update your server, then try again.');
    expect(newer).not.toContain('could not read');
    expect(button(newer, AI_AUTOMATION_ACTIONS.autoOnConfirm)).toContain('aria-disabled="true"');
  });

  it('while its switch is sent, it says so', () => {
    const html = renderAiAutomationLine(view(OFF, { busy: true, open: open('auto-on', { state: 'read', review: REVIEW() }) }));
    expect(button(html, AI_AUTOMATION_ACTIONS.autoOnConfirm)).toContain('>Switching on…</button>');
    expect(button(html, AI_AUTOMATION_ACTIONS.autoOnConfirm)).toContain('aria-busy="true"');
  });
});

describe('D-410 slice 10, part 4 — Turn off Auto, after what it ends', () => {
  it('says it goes back to rehearsal from its next action, and names each rule that ends', () => {
    const review = REVIEW({ learned: [{ what: 'Reply in the case', where: 'in Routine cases' }, { what: 'Add a task', where: 'in every case' }] });
    const html = flat(renderAiAutomationLine(view(ON, { open: open('auto-off', { state: 'read', review }) })));
    expect(html).toContain('<p class="automation-ai-panel-title">Turn off Auto?</p>');
    expect(html).toContain('<li>It goes back to rehearsal: it drafts, and asks you before anything goes out. It starts with its'
      + ' next action, in a case it is working on now too.</li>');
    expect(html).toContain('<li>The rules your approvals taught it end:<ul><li>Reply in the case (in Routine cases)</li>'
      + '<li>Add a task (in every case)</li></ul></li>');
    expect(button(html, AI_AUTOMATION_ACTIONS.autoOffConfirm)).toContain('>Turn off Auto</button>');
    expect(button(html, AI_AUTOMATION_ACTIONS.cancel)).toContain('aria-label="Keep Auto on for Support desk"');
  });

  it('one rule, none, or rules it could not read: each said; its button never waits for them, since it only tightens', () => {
    const one = flat(renderAiAutomationLine(view(ON, { open: open('auto-off', { state: 'read', review: REVIEW() }) })));
    expect(one).toContain('<li>The rule your approvals taught it ends:<ul><li>Reply in the case (in Routine cases)</li></ul></li>');
    const none = flat(renderAiAutomationLine(view(ON, { open: open('auto-off', { state: 'read', review: REVIEW({ learned: [] }) }) })));
    expect(none).toContain('<li>It has learned no rule, so none ends.</li>');
    const reading = renderAiAutomationLine(view(ON, { open: open('auto-off', { state: 'reading' }) }));
    expect(flat(reading)).toContain('<li>Reading the rules it learned…</li>');
    expect(button(reading, AI_AUTOMATION_ACTIONS.autoOffConfirm)).not.toContain('aria-disabled');
    const failed = renderAiAutomationLine(view(ON, { open: open('auto-off', { state: 'failed' }) }));
    expect(flat(failed)).toContain('<li>Recued could not read the rules it learned: turning Auto off ends each of them.</li>');
    expect(button(failed, AI_AUTOMATION_ACTIONS.autoOffConfirm)).not.toContain('aria-disabled');
    const busy = renderAiAutomationLine(view(ON, { busy: true, open: open('auto-off', { state: 'reading' }) }));
    expect(button(busy, AI_AUTOMATION_ACTIONS.autoOffConfirm)).toContain('>Turning off…</button>');
  });

  it('a paid-documents automation goes back to asking before each document, from the next one', () => {
    const html = flat(renderAiAutomationLine(docs(ON, { open: open('auto-off', { state: 'read', review: REVIEW({ learned: [] }) }) })));
    expect(html).toContain('<li>It goes back to rehearsal: it asks you before making each document, and every time before'
      + ' sending one. It starts with the next document it would make.</li>');
    expect(html).not.toContain('drafts');
  });
});

describe('D-410 slice 10, part 4 — whether an open panel still fits its dish', () => {
  const read: AiAutomationAutoRead = { state: 'read', review: REVIEW() };

  it('Switch Auto on fits while it is switched over with Auto off; Turn off Auto, while Auto is on', () => {
    expect(aiAutomationOpenFits(open('auto-on', read), OFF)).toBe(true);
    expect(aiAutomationOpenFits(open('auto-on', read), ON)).toBe(false);
    expect(aiAutomationOpenFits(open('auto-on', read), { ...OFF, switched_over: false })).toBe(false);
    expect(aiAutomationOpenFits(open('auto-on', read), undefined)).toBe(false);
    expect(aiAutomationOpenFits(open('auto-off', read), ON)).toBe(true);
    expect(aiAutomationOpenFits(open('auto-off', read), OFF)).toBe(false);
    expect(aiAutomationOpenFits(open('auto-off', read), { ...ON, switched_over: false })).toBe(false);
  });

  it('switching over and back are not Auto\'s to close', () => {
    expect(aiAutomationOpenFits({ kind: 'switch-over', model: '' }, { ...OFF, switched_over: false })).toBe(true);
    expect(aiAutomationOpenFits({ kind: 'switch-back', preapprovals: { state: 'reading' } }, ON)).toBe(true);
  });
});
