/** D-268 — the reporter's episode logic and notice text.
 *
 *  ⛔ THE SEQUENCE TEST IS THE POINT. A test that fails once and asserts one
 *  notification cannot see the dedup, and the dedup is the only part of this
 *  design that can page an owner 288 times in a day. Every block below drives a
 *  RUN SEQUENCE through the same counter the production callers keep. */

import { describe, expect, it } from 'vitest';

import type { RunNeed } from '@recued/contracts';

import {
  automationFixFor,
  automationNameOf,
  automationRuleLink,
  decideAutomationFailure,
  describeAutomationFailureNotice,
  describeFilesUnsavedNotice,
  failedOverItsFile,
  filesUnsavedOf,
  type AutomationUnitRef,
} from '../automation-failure-reporter.js';

const THRESHOLD = 5;

const unit: AutomationUnitRef = {
  kind: 'schedule',
  id: 'sch-1',
  recipe_id: 'recued-core/renewal-notice',
  name: 'Renewal notice',
};

/** Drives a sequence of outcomes through the counter exactly as a caller does:
 *  a success resets to zero, a failure asks the reporter and persists the
 *  returned count. Returns every notice that would have been delivered. */
const driveSequence = (
  outcomes: ReadonlyArray<{ ok: true } | { ok: false; code?: string; total_refusal?: boolean }>,
): { notices: string[]; disarms: number; finalCount: number } => {
  let consecutive = 0;
  let disarmed = false;
  const notices: string[] = [];
  let disarms = 0;
  for (const outcome of outcomes) {
    if (disarmed) continue; // a disarmed unit does not fire again
    if (outcome.ok) { consecutive = 0; continue; }
    const report = decideAutomationFailure({
      unit,
      ...(outcome.code !== undefined ? { code: outcome.code } : {}),
      ...(outcome.total_refusal !== undefined ? { total_refusal: outcome.total_refusal } : {}),
      reason: 'A token refresh failed.',
      prior_consecutive_failures: consecutive,
      threshold: THRESHOLD,
    });
    if (report.not_a_failure) continue;
    consecutive = report.consecutive_failures;
    if (report.notice) notices.push(report.notice.title ?? '');
    if (report.disarm) { disarmed = true; disarms += 1; }
  }
  return { notices, disarms, finalCount: consecutive };
};

describe('D-268 episode logic', () => {
  it('⛔ fail → fail → fail → success → fail sends exactly TWO notices', () => {
    // Transient code, so nothing disarms inside five. The second episode opens
    // only because the success closed the first.
    const result = driveSequence([
      { ok: false, code: 'NETWORK_ERROR' },
      { ok: false, code: 'NETWORK_ERROR' },
      { ok: false, code: 'NETWORK_ERROR' },
      { ok: true },
      { ok: false, code: 'NETWORK_ERROR' },
    ]);
    expect(result.notices).toEqual(['Renewal notice failed', 'Renewal notice failed']);
    expect(result.disarms).toBe(0);
    expect(result.finalCount).toBe(1);
  });

  it('a five-minute rule failing all day sends ONE notice, then the stop', () => {
    const outcomes = Array.from({ length: 50 }, () => ({ ok: false as const, code: 'NETWORK_ERROR' }));
    const result = driveSequence(outcomes);
    expect(result.notices).toEqual(['Renewal notice failed', 'Renewal notice has stopped']);
    expect(result.disarms).toBe(1);
  });

  it('recovery is silent — a success sends nothing', () => {
    const result = driveSequence([{ ok: true }, { ok: true }]);
    expect(result.notices).toEqual([]);
  });

  it('a fault that will not heal sends ONE notice and it is the stopped one', () => {
    const result = driveSequence([{ ok: false, code: 'TOKEN_REFRESH_FAILED' }]);
    expect(result.notices).toEqual(['Renewal notice has stopped']);
    expect(result.disarms).toBe(1);
  });

  it('total refusal runs to the breaker, so the first one only warns', () => {
    const result = driveSequence([{ ok: false, total_refusal: true }]);
    expect(result.notices).toEqual(['Renewal notice failed']);
    expect(result.disarms).toBe(0);
  });
});

describe('D-268 a non-failure changes nothing', () => {
  it('⛔ a tripped guard does not increment, does not notify and does not disarm — BECAUSE it is `conditional`', () => {
    const report = decideAutomationFailure({
      unit,
      code: 'RECIPE_GUARD_TRIGGERED',
      reason: 'A guard stopped the run.',
      prior_consecutive_failures: 4,
      threshold: THRESHOLD,
    });
    // Named cause, not a bare absence: this must pass because the code is
    // classified `conditional`, never because the reporter happened to skip it.
    expect(report.not_a_failure).toBe(true);
    expect(report.consecutive_failures).toBe(4);
    expect(report.disarm).toBe(false);
    expect(report.notice).toBeUndefined();
  });

  it('positive control — the same counter at 4 DOES disarm on a real failure', () => {
    const report = decideAutomationFailure({
      unit,
      code: 'NETWORK_ERROR',
      reason: 'The network failed.',
      prior_consecutive_failures: 4,
      threshold: THRESHOLD,
    });
    expect(report.disarm).toBe(true);
    expect(report.consecutive_failures).toBe(5);
  });
});

// D-346 follow-up (2026-11-08) — the owner's ruling: the notice carries the fix, not only the
// automation's rules. A failing one links to the pack's page, where it is fixed; a stopped one
// keeps the rules link, where it is re-armed, and says the fix.
describe('the notice says how to fix what the run needed', () => {
  const reconnect: RunNeed = {
    kind: 'connection', step_id: 'deal', problem: 'reconnect', slot: 'hubspot', pack_slug: 'hubspot', label: 'HubSpot',
  };
  const off: RunNeed = {
    kind: 'switch', step_id: 'find', ingredient_id: 'rg-catalog', operation_id: 'search', pack_slug: 'ripgrep', label: 'Ripgrep',
  };

  it('names each kind of fix and links to its pack', () => {
    expect(automationFixFor([reconnect])).toEqual({
      text: 'HubSpot did not accept its sign-in: reconnect it from its pack’s page.', link_url: '#packs/hubspot',
    });
    expect(automationFixFor([off])?.text).toBe(
      'Ripgrep runs a program on your server that is switched off for you: turn it on under Self (you) on its Access tab.',
    );
    expect(automationFixFor([{ ...off, entry_keys: ['recued-core.quote-pipeline.quote.create'], pack_slug: 'quote-pipeline', label: 'Quote Pipeline' }]))
      .toEqual({
        text: 'What it does in Quote Pipeline is switched off for you: turn it on under Self (you) on that pack’s Access tab.',
        link_url: '#packs/quote-pipeline',
      });
    expect(automationFixFor([{ kind: 'program', step_id: 'find', problem: 'not_found', tool: 'rg', pack_slug: 'ripgrep' }])?.text)
      .toBe('rg is not installed on your server: its pack’s page says what to do.');
    expect(automationFixFor([{ ...reconnect, pack_slug: undefined }])).toBeUndefined();
    expect(automationFixFor(undefined)).toBeUndefined();
  });

  it('a failing automation links to the fix; a stopped one keeps its rules link and says the fix', () => {
    const report = decideAutomationFailure({
      unit, code: 'OAUTH_EXPIRED', reason: 'HubSpot returned 401.', prior_consecutive_failures: 0, threshold: THRESHOLD, needs: [reconnect],
    });
    expect(report.notice?.text).toContain('reconnect it from its pack’s page');
    expect(report.notice?.link_url).toBe(report.disarm ? automationRuleLink(unit) : '#packs/hubspot');
    const stopped = describeAutomationFailureNotice({
      unit, reason: 'Boom.', consecutive_failures: 5, stopped: true, threshold: 5, fix: automationFixFor([off]),
    });
    expect(stopped.text).toContain('turn it on under Self (you) on its Access tab');
    expect(stopped.link_url).toBe(automationRuleLink(unit));
  });
});

describe('D-268 the notice', () => {
  it('carries a deep link to the recipe, not to a section token the backend cannot know', () => {
    expect(automationRuleLink(unit)).toBe('#automation/recued-core%2Frenewal-notice');
  });

  it('names the threshold while it is still running, and the count once stopped', () => {
    const failing = describeAutomationFailureNotice({
      unit, reason: 'Boom.', consecutive_failures: 1, stopped: false, threshold: 5,
    });
    expect(failing.text).toContain('fails 5 times');
    const stopped = describeAutomationFailureNotice({
      unit, reason: 'Boom.', consecutive_failures: 5, stopped: true, threshold: 5,
    });
    expect(stopped.text).toContain('after 5 failures');
    expect(stopped.text).toContain('re-arm');
  });

  it('says "after one failure", not "after 1 failures"', () => {
    const stopped = describeAutomationFailureNotice({
      unit, reason: 'Boom.', consecutive_failures: 1, stopped: true, threshold: 5,
    });
    expect(stopped.text).toContain('after one failure');
  });

  it('trims a long provider message rather than shipping a document to a phone', () => {
    const notice = describeAutomationFailureNotice({
      unit, reason: 'x'.repeat(1000), consecutive_failures: 1, stopped: false, threshold: 5,
    });
    expect(notice.text.length).toBeLessThan(400);
    expect(notice.text).toContain('…');
  });

  it('falls back to the recipe id when the caller could not resolve a name', () => {
    const notice = describeAutomationFailureNotice({
      unit: { kind: 'trigger', id: 't-1', recipe_id: 'pub/thing' },
      reason: 'Boom.', consecutive_failures: 1, stopped: false, threshold: 5,
    });
    expect(notice.title).toBe('pub/thing failed');
  });
});

describe('D-402 slice E4 — a hand-off counts as a failed run (the owner\'s ruling, 2026-11-17)', () => {
  it('a breaker failure: told on the first, turned off at the threshold; a plain guard stays no failure', async () => {
    const { classifyAutomationFailure } = await import('@recued/contracts');
    const { decideAutomationFailure } = await import('../automation-failure-reporter.js');
    expect(classifyAutomationFailure({ code: 'RECIPE_HAND_OFF' })).toEqual({ kind: 'failure', stop: 'breaker', basis: 'environment_transient' });
    expect(classifyAutomationFailure({ code: 'RECIPE_GUARD_TRIGGERED' })).toEqual({ kind: 'not_a_failure' });
    const unit = { kind: 'schedule', id: 'sch_1', recipe_id: 'buy-lamp' } as const;
    const first = decideAutomationFailure({ unit, code: 'RECIPE_HAND_OFF', reason: 'The page showed something this recipe has not met.',
      prior_consecutive_failures: 0, threshold: 3 });
    expect(first).toMatchObject({ consecutive_failures: 1, disarm: false, not_a_failure: false });
    expect(first.notice).toBeDefined();
    expect(decideAutomationFailure({ unit, code: 'RECIPE_HAND_OFF', reason: 'x', prior_consecutive_failures: 2, threshold: 3 }))
      .toMatchObject({ consecutive_failures: 3, disarm: true });
  });
});

/** D-348 §8.7, ruled 2026-12-20 — a run that saved some of its files and not others. The owner: tell them, and keep
 *  it running. So it is never a failure here: only the notice, once for that run. */
describe('D-348 §8.7 — a run that left some of its files unsaved', () => {
  const run = (success: boolean, ...foreach: Array<{ items: number; failed: number; files_unsaved?: number }>) => ({
    success, errors: [], steps: foreach.map((f, i) => ({ id: `s${i}`, type: 'ingredient' as const, skipped: false,
      duration_ms: 1, error: null, foreach: f })),
  });

  it('counts the files of a completed run that saved others', () => {
    expect(filesUnsavedOf(run(true, { items: 3, failed: 1, files_unsaved: 1 }))).toBe(1);
    expect(filesUnsavedOf(run(true, { items: 3, failed: 2, files_unsaved: 2 }, { items: 2, failed: 0 }))).toBe(2);
  });

  it('leaves a run that saved them all, failed, or saved none to the rules it had', () => {
    expect(filesUnsavedOf(run(true, { items: 2, failed: 0 }))).toBe(0);
    expect(filesUnsavedOf(run(true, { items: 3, failed: 1 }))).toBe(0);
    expect(filesUnsavedOf(run(false, { items: 3, failed: 1, files_unsaved: 1 }))).toBe(0);
    // Every item refused is D-268's total refusal, which the breaker handles.
    expect(filesUnsavedOf(run(true, { items: 2, failed: 2, files_unsaved: 2 }))).toBe(0);
  });

  it('says how many, where to see which, and that the automation keeps running', () => {
    const one = describeFilesUnsavedNotice({ unit, unsaved: 1, run_id: 'run 1' });
    expect(one).toEqual({
      title: 'Renewal notice did not save every file',
      text: 'One file could not be saved. The run says which and why. The automation keeps running.',
      link_url: '#logs/run%201',
    });
    const two = describeFilesUnsavedNotice({ unit: { ...unit, name: undefined }, unsaved: 2 });
    expect(two.title).toBe('recued-core/renewal-notice did not save every file');
    expect(two.text).toMatch(/^2 files could not be saved\./);
    expect(two.link_url).toBe(automationRuleLink(unit));
  });
});

/** The owner, of notices titled with a recipe id (`save-mail-attachments failed`), 2026-12-21: *"fix it"*. A notice
 *  names the automation as the app does (`by-recipe.ts`): its recipe's name, after its dish's own name when it has one. */
describe('D-427 §3.5 — a run that was handed an arriving file', () => {
  it('may have failed over that file, or over what every file would meet', () => {
    const judged = (...codes: (string | undefined)[]) => [...new Set(codes.map((code) => failedOverItsFile(code, false)))];
    expect(judged('RECIPE_GUARD_TRIGGERED', 'RECIPE_FAIL_ON_TRIGGERED')).toEqual(['not_a_failure']);
    // Dates written another way, a damaged PDF, an AI that is away, one that cannot be used, an error without a code.
    expect(judged('BAD_INPUT', 'CLI_TOOL_FAILED', 'AI_LLM_UNAVAILABLE', 'FILE_UNAVAILABLE', undefined)).toEqual(['continue']);
    expect(failedOverItsFile(undefined, true)).toBe('continue');
    // A sign-in, a program, an account, the recipe itself; and a hand-off, whose own notice carries it on.
    expect(judged('OAUTH_REVOKED', 'CLI_TOOL_NOT_FOUND', 'CONNECTION_NOT_FOUND', 'RECIPE_NOT_FOUND', 'RECIPE_HAND_OFF')).toEqual([undefined]);
  });
});

describe('D-268 — a notice names the automation as the app does', () => {
  it('is the recipe’s name, after the dish’s own name when it has one', () => {
    const recipe = { metadata: { name: 'Watch a repo' } };
    expect(automationNameOf(() => ({ recipe, dish: { name: 'repo: recued-dev' } }))).toBe('repo: recued-dev · Watch a repo');
    // A recipe's only dish has no name of its own (D-319).
    expect(automationNameOf(() => ({ recipe, dish: { name: '' } }))).toBe('Watch a repo');
    expect(automationNameOf(() => ({ recipe }))).toBe('Watch a repo');
    expect(automationNameOf(() => ({ recipe: null, dish: { name: 'Receipts' } }))).toBe('Receipts');
  });

  it('is nothing when neither is known or the lookup fails, and the notice keeps the recipe id', () => {
    expect(automationNameOf(() => ({ recipe: { metadata: { name: '  ' } }, dish: null }))).toBeUndefined();
    expect(automationNameOf(() => ({ recipe: { metadata: {} } }))).toBeUndefined();
    expect(automationNameOf(() => { throw new Error('the store is closed'); })).toBeUndefined();
    const notice = describeFilesUnsavedNotice({ unit: { ...unit, name: undefined }, unsaved: 1 });
    expect(notice.title).toBe('recued-core/renewal-notice did not save every file');
  });
});
