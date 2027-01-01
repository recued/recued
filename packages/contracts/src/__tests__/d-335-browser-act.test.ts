/** D-335 slices J and K — the steps of a `core.dom.act` call (`browser-act.ts`): strict about what
 *  each step takes, so an ignored `submit`, `success_when` or `fail_when` never reads as done;
 *  bounded in count and in waiting; and what a step's checks cost the sequence's wait. */

import { describe, expect, it } from 'vitest';

import {
  BROWSER_ACT_CHECK_SECONDS,
  BROWSER_ACT_MAX_STEPS,
  BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS,
  BROWSER_ACT_PICK_SECONDS,
  browserActStepCheckSeconds,
  browserActStepMayMove,
  browserActStepSubmits,
  browserActStepWaitSeconds,
  browserActStepWatchSeconds,
  browserActStepWrites,
  browserActNamesTabs,
  browserActReadsOnly,
  browserActUploads,
  browserAddressesMatch,
  browserAddressKey,
  parseBrowserActSteps,
  type BrowserActStep,
} from '../browser-act.js';
import { bridgeRunsCommand, parseBridgeKey } from '../bridge.js';

it('keeps required click targets distinct from opening a tab and checking the result', () => {
  const record = { container: 'article', selector: 'h2', text: 'Order 7' };
  const url = 'https://example.org/orders?active=1#today';
  const click = { do: 'click', selector: '#save', success_when: { text: 'Saved' } };
  for (const require_target of [{ url }, { record }, { url, record }]) {
    const step = { ...click, require_target };
    expect(parseBrowserActSteps([step])).toMatchObject({ ok: true, steps: [step] });
  }
  for (const require_target of [{}, { url: '/orders' }, { url: 'file:///orders' }, { url: 'https://u:p@example.org/' },
    { url, url_includes: 'orders' }, { record: { ...record, text: ' ' } }, { record: { ...record, container: undefined } },
    { record: { ...record, exact: false } }]) {
    expect(parseBrowserActSteps([{ ...click, require_target }]).ok).toBe(false);
  }
  for (const other of [{ do: 'submit' }, { count: 2 }, { point: { x: 2, y: 3 } }, { button: 'right' }, { modifiers: ['Alt'] }]) {
    expect(parseBrowserActSteps([{ ...click, require_target: { url }, ...other }]).ok).toBe(false);
  }
  const args = { page: '7:DOC', selector: '#save', require_target: { url, record } };
  const old = { supported_actions: ['click', 'describe'], row_checks: true, card_rows: true };
  expect(bridgeRunsCommand(old, 'click', args)).toBe(false);
  expect(bridgeRunsCommand({ ...old, target_checks: true }, 'click', args)).toBe(true);
});

it('keeps the guarded fields together and requires explicit Bridge support for the stronger check', () => {
  const url = 'https://example.org/edit', form = 'form#sale';
  const fields = [{ selector: '#price', value: ' 10 ' }, { selector: '#groups', selected: ['1', '2'] },
    { selector: '#publish', checked: false }];
  const step = { do: 'click', selector: '#save', require_target: { url, form, fields } };
  expect(parseBrowserActSteps([step])).toMatchObject({ ok: true, steps: [step] });
  const old = { supported_actions: ['click', 'describe'], target_checks: true };
  expect(bridgeRunsCommand(old, 'click', step)).toBe(false);
  expect(bridgeRunsCommand({ ...old, form_target_checks: true }, 'click', step)).toBe(true);
  for (const require_target of [{ form, fields }, { url, form }, { url, fields }, { url, form: 'form', fields },
    ...[[], [...fields, fields[0]], [{ selector: '#price', value: '10', checked: true }], [{ selector: '#groups', selected: [] }],
      [{ selector: '#groups', selected: ['1', '1'] }], [{ selector: 'input', checked: false }], [{ selector: '#price', text: '10' }],
    ].map(fields => ({ url, form, fields }))]) {
    expect(parseBrowserActSteps([{ ...step, require_target }]).ok).toBe(false);
  }
});

const LOGIN = [
  { do: 'type', ref: 'e3', value: 'me@example.com' },
  { do: 'type', ref: 'e5', value: 'hunter2', submit: true },
];

const error = (raw: unknown): string => {
  const parsed = parseBrowserActSteps(raw);
  if (parsed.ok) throw new Error('parsed');
  return parsed.error;
};

describe('D-335 slice J — parsing a sequence', () => {
  it('accepts a retained click document with an exact label and rejects static tab and ref combinations', () => {
    const click = { do: 'click', page_from: '$ranked', page_path: [0, 'Address'], role: 'link', text: 'Read details' };
    expect(parseBrowserActSteps([click])).toMatchObject({ ok: true, steps: [{ ...click, exact: true }] });
    for (const invalid of [{ page: 'bridge:owner:1:OLD' }, { url: 'https://example.test' }, { ref: 'e1' },
      { page_path: [-1] }, { page_from: undefined }, { page_from: 'data:latest' }, { exact: false }]) {
      expect(parseBrowserActSteps([{ ...click, ...invalid }]).ok).toBe(false);
    }
  });

  it('preserves qualified operation bindings, including an unnamed single return', () => {
    const click = { do: 'click', page_from: '$offer.Address', selector: 'a' };
    const offer = { do: 'data', as: 'offer', pipeline: [{ id: 'Address', transform: 'trim', value: '/offers' }] };
    expect(parseBrowserActSteps([offer, click])).toMatchObject({ ok: true, steps: [offer, click] });

    const unnamed = { do: 'data', pipeline: [{ id: 'offer', transform: 'trim', value: '/offers' }], return: ['offer'] };
    const comparison = { do: 'data', as: 'offer', pipeline: [{ transform: 'trim', value: '/another' }] };
    const member = { ...click, page_from: '$offer.offer' };
    expect(parseBrowserActSteps([unnamed, comparison, member])).toMatchObject({ ok: true, steps: [unnamed, comparison, member] });
  });

  it('resolves a data-backed click as one exact named control', () => {
    const data = { do: 'data', as: 'choice', pipeline: [{ transform: 'trim', value: 'View offer' }] };
    const click = { do: 'click', value_from: '$choice', role: 'link' };
    expect(parseBrowserActSteps([data, click])).toMatchObject({ ok: true, steps: [data, { ...click, exact: true }] });
    for (const invalid of [{ ref: 'e2' }, { role: '' }, { exact: false }, { value_from: '$input' }]) {
      expect(parseBrowserActSteps([data, { ...click, ...invalid }]).ok).toBe(false);
    }
    expect(parseBrowserActSteps([{ ...click, value_from: 'data:latest' }]).ok).toBe(false);
  });

  it('accepts an exact computed click path with an array index and a literal column key', () => {
    const click = { do: 'click', value_from: '$ranked', value_path: [0, 'View option.v2'], role: 'link' };
    expect(parseBrowserActSteps([click])).toMatchObject({ ok: true, steps: [{ ...click, exact: true }] });
    for (const value_path of [[], [null], [-1], [0.5], ['__proto__'], Array(33).fill(0)]) {
      expect(parseBrowserActSteps([{ ...click, value_path }]).ok).toBe(false);
    }
    expect(parseBrowserActSteps([{ do: 'click', ref: 'e1', value_path: [0] }]).ok).toBe(false);
  });

  it('preserves multi-click gestures and normalizes the explicit single click', () => {
    const clicks = [1, 2, 3].map(count => ({ do: 'click', ref: 'e1', count }));
    expect(parseBrowserActSteps(clicks)).toEqual({ ok: true,
      steps: [{ do: 'click', ref: 'e1' }, clicks[1], clicks[2]] });
    expect(error([{ do: 'click', ref: 'e1', count: 4 }])).toBe('step 1: a click count must be 1, 2, or 3');
    expect(parseBrowserActSteps([{ ...clicks[2], button: 'middle' }]).ok).toBe(false);
  });
  it('preserves a click point and rejects incomplete or invalid offsets', () => {
    const click = { do: 'click', ref: 'e1' };
    const point = { x: 0, y: 27.5 };
    expect(parseBrowserActSteps([{ ...click, point }])).toEqual({ ok: true, steps: [{ ...click, point }] });
    for (const invalid of [null, { x: 19 }, { x: 19, y: -1 }, { x: Infinity, y: 27 }, { x: 19, y: '27' },
      { x: 19, y: 27, page: true }]) {
      expect(parseBrowserActSteps([{ ...click, point: invalid }]).ok).toBe(false);
    }
    expect(parseBrowserActSteps([{ ...click, do: 'hover', point }]).ok).toBe(false);
  });
  it('normalizes keys held during a click without accepting bare or duplicate modifiers', () => {
    const click = { do: 'click', ref: 'e1' };
    expect(parseBrowserActSteps([{ ...click, modifiers: ['Shift', 'Control'] }]))
      .toEqual({ ok: true, steps: [{ ...click, modifiers: ['Control', 'Shift'] }] });
    for (const modifiers of [[], 'Shift', ['Shift', 'Shift'], ['AltGraph'], [true]]) {
      expect(parseBrowserActSteps([{ ...click, modifiers }]).ok).toBe(false);
    }
    expect(parseBrowserActSteps([{ do: 'press', ref: 'e1', key: 'p', modifiers: ['Shift'] }]).ok).toBe(false);
  });
  it('takes a sign-in as typed, and keeps only what each step names', () => {
    const parsed = parseBrowserActSteps([
      ...LOGIN,
      { do: 'wait', selector: '#welcome', until: 'shown', text: 'Hello', seconds: 4 },
      { do: 'click', selector: 'a.settings', success_when: { url_includes: '/settings', seconds: 3 } },
      { do: 'submit', ref: 'e9' },
      { do: 'wait', seconds: 1.5 },
    ]);
    expect(parsed).toEqual({ ok: true, steps: [
      { do: 'type', ref: 'e3', value: 'me@example.com' },
      { do: 'type', ref: 'e5', value: 'hunter2', submit: true },
      { do: 'wait', selector: '#welcome', until: 'shown', text: 'Hello', seconds: 4 },
      { do: 'click', selector: 'a.settings', success_when: { url_includes: '/settings', seconds: 3 } },
      { do: 'submit', ref: 'e9' },
      { do: 'wait', seconds: 1.5 },
    ] });
    // `submit: false` is the same as none, so it is not carried.
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e1', value: 'x', submit: false }]))
      .toEqual({ ok: true, steps: [{ do: 'type', ref: 'e1', value: 'x' }] });
    // An empty text clears a field.
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e1', value: '' }]).ok).toBe(true);
  });

  it('counts an export click’s download wait against the batch limit', () => {
    const click = { do: 'click', ref: 'e2', download_wait: 3.5 };
    expect(parseBrowserActSteps([click])).toEqual({ ok: true, steps: [click] });
    expect(error([{ ...click, download_wait: 0 }])).toContain('download_wait is a number of seconds above 0');
    expect(error([click, { do: 'wait', seconds: BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS }])).toContain('the waits and checks add up');
  });

  it('keeps a paste payload verbatim and requires a separate submit', () => {
    const paste = { do: 'type', ref: 'e1', delivery: 'paste', value: ' North\t 4\n South\t9\n' };
    expect(parseBrowserActSteps([paste])).toEqual({ ok: true, steps: [paste] });
    expect(parseBrowserActSteps([{ ...paste, submit: true }]).ok).toBe(false);
    expect(parseBrowserActSteps([{ ...paste, value: undefined, secret: 'password' }]).ok).toBe(false);
  });

  it('requires one observed media target and a finite nonnegative seek position', () => {
    const seek = { do: 'seek', ref: 'e1', at_seconds: 0 };
    expect(parseBrowserActSteps([seek])).toEqual({ ok: true, steps: [seek] });
    for (const at_seconds of [undefined, -1, Infinity, '3']) {
      expect(error([{ ...seek, at_seconds }])).toContain('nonnegative media timestamp');
    }
    expect(error([{ do: 'seek', at_seconds: 3 }])).toContain('name the element');
  });

  it('refuses a key a step does not take, naming the step as the model counts it', () => {
    expect(error([LOGIN[0], { do: 'click', ref: 'e2', value: 'x' }]))
      .toBe('step 2: a click step takes do, ref, selector, text, role, exact, within, require_target, page_from, page_path, value_from, value_path, count, button, point, modifiers, download_wait, success_when, fail_when, then_read, then_read_controlled, then_read_form, page, url, not value');
    expect(error([{ do: 'type', ref: 'e1', value: 'x', enter: true }]))
      .toBe('step 1: a type step takes do, ref, selector, text, role, exact, within, value, value_from, value_path, secret, delivery, submit, pick, success_when, fail_when, then_read, then_read_form, page, url, not enter');
    // Slice K renamed `expect`; it was never released, so it is refused like any other key.
    expect(error([{ do: 'click', ref: 'e1', expect: { shows: '#x' } }]))
      .toBe('step 1: a click step takes do, ref, selector, text, role, exact, within, require_target, page_from, page_path, value_from, value_path, count, button, point, modifiers, download_wait, success_when, fail_when, then_read, then_read_controlled, then_read_form, page, url, not expect');
    expect(error([{ do: 'click', ref: 'e1', success_when: { shows: '#x', waits: 3 } }]))
      .toBe('step 1: success_when takes page_changes, url_includes, shows, gone, text, fresh, seconds, not waits');
    // Slice U made press a kind, and slice X hover among others; a kind that is none is still
    // refused, naming the kinds.
    expect(error([{ do: 'paste', ref: 'e1' }]))
      .toBe('step 1: "do" is type, click, press, submit, wait, read, collect, data, table, ask, scroll, go, back, reload, close, hover, wheel, drag, seek, download or upload, not "paste"');
    expect(error([LOGIN[0], 'click e2'])).toBe('step 2 is not an object');
  });

  /** ⛔ Measured: in six live runs, 7 of the 9 sequences refused named their kind under "type" or
   *  "action" (the keys other browser tools use). Either is read as "do" when it is the only one
   *  naming a kind; the steps come back with "do". */
  it('reads a step\'s kind from "type" or "action" when it has no "do"', () => {
    expect(parseBrowserActSteps([{ type: 'type', ref: 'e4', value: 'Ada Lovelace', submit: true }]))
      .toEqual({ ok: true, steps: [{ do: 'type', ref: 'e4', value: 'Ada Lovelace', submit: true }] });
    expect(parseBrowserActSteps([{ action: 'type', ref: 'e4', value: 'Ada Lovelace' }, { action: 'submit', ref: 'e4' },
      { type: 'wait', selector: '#content' }]))
      .toEqual({ ok: true, steps: [{ do: 'type', ref: 'e4', value: 'Ada Lovelace' }, { do: 'submit', ref: 'e4' },
        { do: 'wait', selector: '#content' }] });
    // Two that name a kind could each be meant.
    expect(error([{ type: 'click', action: 'submit', ref: 'e1' }]))
      .toBe('step 1 says what it does twice, in "type" and "action": say it once, in "do"');
    // Beside "do", either is a key the step does not take.
    expect(error([{ do: 'click', ref: 'e1', type: 'button' }]))
      .toBe('step 1: a click step takes do, ref, selector, text, role, exact, within, require_target, page_from, page_path, value_from, value_path, count, button, point, modifiers, download_wait, success_when, fail_when, then_read, then_read_controlled, then_read_form, page, url, not type');
    // One that names no kind is no kind: the step has none (a live run keyed it by an address).
    expect(error([{ action: 'fill', ref: 'e1' }])).toBe(error([{ 'https://example.org/': 'type', ref: 'e1' }]));
    expect(error([{ action: 'fill', ref: 'e1' }]))
      .toBe('step 1 has no "do", which says what it does: type, click, press, submit, wait, read, collect, data, table, ask, scroll, go, back, reload, close, hover, wheel, drag, seek, download or upload, such as {"do":"click","ref":"e7"}');
  });

  it('names each element one way, by a ref or by a selector', () => {
    expect(error([{ do: 'click' }])).toBe('step 1: name the element by ref, by selector or by text, one of them');
    expect(error([{ do: 'click', ref: 'e1', selector: '#a' }])).toBe('step 1: name the element by ref, by selector or by text, one of them');
    expect(error([{ do: 'click', ref: '' }])).toBe('step 1: ref is a ref from the latest inspection, such as e12');
    expect(error([{ do: 'click', selector: '  ' }])).toBe('step 1: selector is a CSS selector');
  });

  it('bounds the count and the waiting', () => {
    expect(error([])).toBe('steps must be a list of at least one step');
    expect(error('type e1')).toBe('steps must be a list of at least one step');
    const many = Array.from({ length: BROWSER_ACT_MAX_STEPS + 1 }, () => ({ do: 'click', ref: 'e1' }));
    expect(error(many)).toBe(`at most ${BROWSER_ACT_MAX_STEPS} steps, and this has ${BROWSER_ACT_MAX_STEPS + 1}`);
    expect(parseBrowserActSteps(many.slice(1)).ok).toBe(true);
    // 2026-11-21 (D-402, task H) — one wait may take 30 seconds, as long as a whole sequence may wait.
    expect(error([{ do: 'wait', seconds: 31 }])).toBe('step 1: seconds is a number above 0, at most 30');
    expect(error([{ do: 'wait', seconds: 0 }])).toBe('step 1: seconds is a number above 0, at most 30');
    expect(parseBrowserActSteps([{ do: 'wait', selector: '.quote', seconds: 30 }, { do: 'read' }]).ok).toBe(true);
    // Four pauses of 10 seconds are 40, over the 30 a sequence may wait.
    const pauses = [LOGIN[0], ...Array.from({ length: 4 }, () => ({ do: 'wait', seconds: 10 }))];
    expect(error(pauses)).toBe(`the waits and checks add up to 40 seconds, and a sequence may wait at most ${BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS}`);
    expect(parseBrowserActSteps(pauses.slice(0, 4)).ok).toBe(true);
  });

  it('needs a step that does something, and a wait that waits for something', () => {
    expect(error([{ do: 'click', ref: 'e1' }, { do: 'wait', gone: '.loading', seconds: 10 }, { do: 'read' }]))
      .toContain('"selector":"<observed selector>","until":"gone"');
    expect(error([{ do: 'wait', seconds: 2 }])).toBe('a sequence needs a step that does more than wait');
    expect(error([{ do: 'wait' }])).toBe('step 1: a wait takes seconds, a selector, text, or url_includes');
    expect(error([{ do: 'wait', until: 'gone', seconds: 2 }])).toBe('step 1: until needs a selector or text');
    expect(error([{ do: 'wait', selector: '.x', until: 'hidden' }])).toBe('step 1: until is shown or gone');
    expect(error([{ do: 'wait', text: 'Received', url_includes: '/orders' }]))
      .toBe('step 1: url_includes cannot be combined with text');
  });

  it('keeps native playback as a scoped observable wait', () => {
    const wait = { do: 'wait', ref: 'e3', playback_seconds: 25, seconds: 30 };
    expect(parseBrowserActSteps([wait])).toMatchObject({ ok: true, steps: [wait] });
    expect(error([{ ...wait, selector: 'video' }])).toContain('one observed player');
    expect(error([{ ...wait, until: 'ready' }])).toContain('one observed player');
    expect(error([{ ...wait, playback_seconds: 0 }])).toContain('finite number above 0');
    expect(error([{ ...wait, playback_seconds: undefined }])).toContain('ref with playback_seconds');
    expect(error([wait, { do: 'wait', seconds: 1 }])).toContain('the waits and checks add up to 31 seconds');
  });

  it('gives distinct players one playback timeout while keeping the serial wait limit', () => {
    const players = ['e2', 'e3', 'e4', 'e5'].map(ref => ({ ref }));
    const group = { do: 'wait', playback_players: players, playback_seconds: 25, seconds: 30 };
    expect(parseBrowserActSteps([group])).toMatchObject({ ok: true, steps: [group] });
    expect(error([group, { do: 'wait', seconds: 1 }])).toContain('the waits and checks add up to 31 seconds');
    expect(error([{ ...group, ref: 'e3' }])).toContain('distinct players');
    expect(error([{ ...group, playback_players: [players[0], players[0]] }])).toContain('distinct players');
    const serial = players.map(player => ({ do: 'wait', ...player, playback_seconds: 25, seconds: 30 }));
    expect(error(serial)).toContain('use one wait with playback_players');
    expect(error([serial[0], { do: 'click', ref: 'e1' }, ...serial.slice(1)])).not.toContain('playback_players');
  });

  it('checks a step\'s success_when: one of shows and gone, at least one check, each of its type', () => {
    const on = (success_when: unknown) => error([{ do: 'click', ref: 'e1', success_when }]);
    expect(on({})).toBe('step 1: success_when names a check: page_changes, url_includes, shows, gone or text');
    expect(on({ seconds: 3 })).toBe('step 1: success_when names a check: page_changes, url_includes, shows, gone or text');
    expect(on({ shows: '#a', gone: '#b' })).toBe('step 1: success_when takes one of shows and gone, not both');
    expect(on({ page_changes: 'yes' })).toBe('step 1: success_when.page_changes is true or false');
    expect(on({ text: 4 })).toBe('step 1: success_when.text is text');
    expect(on('the page')).toBe('step 1: success_when is an object');
  });

  it('keeps fresh checks on form actions and refuses checks with no positive confirmation', () => {
    const success_when = { shows: '#receipt', text: 'Saved', fresh: true };
    for (const action of [{ do: 'submit' }, { do: 'click' }, { do: 'press', key: 'Enter' }, { do: 'type', value: 'Ada', submit: true }]) {
      expect(parseBrowserActSteps([{ ...action, ref: 'e1', success_when }])).toMatchObject({ ok: true, steps: [{ success_when }] });
    }
    for (const check of [{ text: 'Saved', fresh: false }, { gone: '#busy', fresh: true }, { page_changes: true, fresh: true }]) {
      expect(error([{ do: 'click', ref: 'e1', success_when: check }])).toContain('success_when.fresh');
    }
    expect(error([{ do: 'type', ref: 'e1', value: 'Ada', success_when }])).toContain('success_when.fresh');
    expect(error([{ do: 'wait', success_when }])).toContain('wait.success_when');
  });

  it('refuses a page check on typing alone, which leaves the page where it is', () => {
    expect(error([{ do: 'type', ref: 'e1', value: 'x', success_when: { page_changes: true } }]))
      .toBe('step 1: typing leaves the page where it is: check page_changes or url_includes on the step that sends '
        + 'the form (submit: true), or on a click');
    expect(error([{ do: 'type', ref: 'e1', value: 'x', success_when: { url_includes: '/q' } }])).toMatch(/^step 1: typing leaves/);
    // Sending the form, it moves, and what typing shows can be checked either way.
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e1', value: 'x', submit: true, success_when: { url_includes: '/q' } }]).ok)
      .toBe(true);
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e1', value: 'x', success_when: { shows: '.suggestions' } }]).ok).toBe(true);
  });
});

describe('D-335 slice K — a step\'s fail_when', () => {
  it('takes what shows, a text or an address, and keeps it on the step', () => {
    expect(parseBrowserActSteps([{ do: 'submit', ref: 'e5', fail_when: { shows: '.flash.error', text: 'invalid' } },
      { do: 'click', ref: 'e7', success_when: { url_includes: '/home' }, fail_when: { url_includes: '/login', seconds: 8 } },
      { do: 'wait', selector: '#results', fail_when: { text: 'No results' } }]))
      .toEqual({ ok: true, steps: [
        { do: 'submit', ref: 'e5', fail_when: { shows: '.flash.error', text: 'invalid' } },
        { do: 'click', ref: 'e7', success_when: { url_includes: '/home' }, fail_when: { url_includes: '/login', seconds: 8 } },
        { do: 'wait', selector: '#results', fail_when: { text: 'No results' } },
      ] });
  });

  it('checks it as strictly as success_when', () => {
    const on = (fail_when: unknown) => error([{ do: 'click', ref: 'e1', fail_when }]);
    expect(on({})).toBe('step 1: fail_when names a check: shows, text or url_includes');
    expect(on({ seconds: 3 })).toBe('step 1: fail_when names a check: shows, text or url_includes');
    expect(on({ gone: '.spinner' })).toBe('step 1: fail_when takes shows, text, url_includes, seconds, not gone');
    expect(on({ text: '' })).toBe('step 1: fail_when.text is text');
    expect(on({ shows: '.e', seconds: 31 })).toBe('step 1: fail_when.seconds is a number above 0, at most 30');
    expect(on('an error')).toBe('step 1: fail_when is an object');
  });

  it('needs something waiting while it is watched for', () => {
    // Typing alone waits for nothing; sending, or a success_when that waits, does.
    expect(error([{ do: 'type', ref: 'e1', value: 'x', fail_when: { text: 'taken' } }]))
      .toBe('step 1: typing alone waits for nothing, so its fail_when would never be checked: put it on the step that '
        + 'sends the form (submit: true), or on a click');
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e1', value: 'x', submit: true, fail_when: { text: 'taken' } }]).ok).toBe(true);
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e1', value: 'x', success_when: { shows: '.ok' },
      fail_when: { text: 'taken' } }]).ok).toBe(true);
    // A pause waits for nothing either; a wait watches its fail_when as long as itself.
    expect(error([{ do: 'wait', seconds: 2, fail_when: { text: 'error' } }, LOGIN[0]]))
      .toBe('step 1: fail_when needs something to wait for: give the wait a selector or text');
    expect(error([{ do: 'wait', selector: '#r', fail_when: { text: 'error', seconds: 3 } }, LOGIN[0]]))
      .toBe('step 1: a wait\'s fail_when watches as long as the wait: give the wait its seconds');
  });
});

describe('D-335 slices J and K — what a step costs the sequence', () => {
  // A wait alone is no sequence, so each goes before a click.
  const step = (raw: object): BrowserActStep => {
    const parsed = parseBrowserActSteps([raw, { do: 'click', ref: 'e9' }]);
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.steps[0]!;
  };

  it('sends a form with the Bridge\'s submit: a submit step, or typing with submit', () => {
    expect(browserActStepSubmits(step({ do: 'submit', ref: 'e1' }))).toBe(true);
    expect(browserActStepSubmits(step({ do: 'type', ref: 'e1', value: 'x', submit: true }))).toBe(true);
    expect(browserActStepSubmits(step({ do: 'type', ref: 'e1', value: 'x' }))).toBe(false);
    expect(browserActStepSubmits(step({ do: 'click', ref: 'e1' }))).toBe(false);
  });

  it('runs its checks for success_when\'s seconds, else fail_when\'s, else five', () => {
    expect(browserActStepCheckSeconds(step({ do: 'click', ref: 'e1' }))).toBe(BROWSER_ACT_CHECK_SECONDS);
    expect(browserActStepCheckSeconds(step({ do: 'click', ref: 'e1', fail_when: { text: 'x', seconds: 7 } }))).toBe(7);
    expect(browserActStepCheckSeconds(step({ do: 'click', ref: 'e1', success_when: { shows: '#a', seconds: 3 },
      fail_when: { text: 'x', seconds: 7 } }))).toBe(3);
    expect(browserActStepCheckSeconds(step({ do: 'wait', selector: '#r', seconds: 4 }))).toBe(4);
  });

  it('watches for the page to move on only when its checks depend on it', () => {
    // A sent form is Recued's own check: the page moves on.
    expect(browserActStepWatchSeconds(step({ do: 'submit', ref: 'e1' }))).toBe(BROWSER_ACT_CHECK_SECONDS);
    expect(browserActStepWatchSeconds(step({ do: 'type', ref: 'e1', value: 'x', submit: true }))).toBe(BROWSER_ACT_CHECK_SECONDS);
    // Its success_when says what to look for instead, and how long.
    expect(browserActStepWatchSeconds(step({ do: 'submit', ref: 'e1', success_when: { shows: '.error' } }))).toBeUndefined();
    expect(browserActStepWatchSeconds(step({ do: 'submit', ref: 'e1', success_when: { page_changes: false, seconds: 2 } })))
      .toBe(2);
    expect(browserActStepWatchSeconds(step({ do: 'click', ref: 'e1', success_when: { url_includes: '/done', seconds: 8 } })))
      .toBe(8);
    expect(browserActStepWatchSeconds(step({ do: 'click', ref: 'e1' }))).toBeUndefined();
    expect(browserActStepWatchSeconds(step({ do: 'type', ref: 'e1', value: 'x' }))).toBeUndefined();
    // Slice K: a fail_when with nothing to wait for on the page watches for the failure meanwhile;
    // one beside a success_when that waits races it there instead.
    expect(browserActStepWatchSeconds(step({ do: 'click', ref: 'e1', fail_when: { shows: '.error', seconds: 6 } }))).toBe(6);
    expect(browserActStepWatchSeconds(step({ do: 'click', ref: 'e1', success_when: { shows: '#ok' },
      fail_when: { shows: '.error' } }))).toBeUndefined();
  });

  it('counts a wait, a watch and a check each, and a fail_when not at all', () => {
    expect(browserActStepWaitSeconds(step({ do: 'wait', seconds: 3 }))).toBe(3);
    expect(browserActStepWaitSeconds(step({ do: 'wait', selector: '#x' }))).toBe(BROWSER_ACT_CHECK_SECONDS);
    expect(browserActStepWaitSeconds(step({ do: 'wait', selector: '#x', fail_when: { text: 'no' } }))).toBe(BROWSER_ACT_CHECK_SECONDS);
    expect(browserActStepWaitSeconds(step({ do: 'click', ref: 'e1' }))).toBe(0);
    expect(browserActStepWaitSeconds(step({ do: 'submit', ref: 'e1' }))).toBe(BROWSER_ACT_CHECK_SECONDS);
    expect(browserActStepWaitSeconds(step({ do: 'submit', ref: 'e1', success_when: { shows: '#ok', seconds: 2 } }))).toBe(2);
    // Watching for the move, then for what shows: both.
    expect(browserActStepWaitSeconds(step({ do: 'click', ref: 'e1', success_when: { page_changes: true, shows: '#ok', seconds: 4 } })))
      .toBe(8);
    expect(browserActStepWaitSeconds(step({ do: 'click', ref: 'e1', fail_when: { url_includes: '/login' } })))
      .toBe(BROWSER_ACT_CHECK_SECONDS);
    expect(browserActStepWaitSeconds(step({ do: 'submit', ref: 'e1', success_when: { shows: '#ok', seconds: 2 },
      fail_when: { shows: '.error' } }))).toBe(2);
  });
});

describe('D-335 slice L — a typed field that picks its suggestion', () => {
  it('takes the suggestion to pick, by its text, on typing, and with a send after it', () => {
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e3', value: 'Lond', pick: 'London, UK' }]))
      .toEqual({ ok: true, steps: [{ do: 'type', ref: 'e3', value: 'Lond', pick: 'London, UK' }] });
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e3', value: 'Lond', pick: 'London, UK', submit: true }]))
      .toEqual({ ok: true, steps: [{ do: 'type', ref: 'e3', value: 'Lond', submit: true, pick: 'London, UK' }] });
    // Under the kind's other names too.
    expect(parseBrowserActSteps([{ action: 'type', ref: 'e3', value: 'Lond', pick: 'London, UK' }]).ok).toBe(true);
  });

  it('refuses a pick that is no text, one with nothing typed to show the suggestions, and one on another step', () => {
    expect(error([{ do: 'type', ref: 'e3', value: 'Lond', pick: '' }])).toBe('step 1: pick is the text of the suggestion to choose');
    expect(error([{ do: 'type', ref: 'e3', value: 'Lond', pick: 3 }])).toBe('step 1: pick is the text of the suggestion to choose');
    expect(error([{ do: 'type', ref: 'e3', value: 'Lond', pick: 'x'.repeat(201) }]))
      .toBe('step 1: pick is the text of the suggestion to choose');
    expect(error([{ do: 'type', ref: 'e3', value: ' ', pick: 'London, UK' }]))
      .toBe('step 1: pick needs something typed, which shows the suggestions');
    expect(error([{ do: 'click', ref: 'e3', pick: 'London, UK' }]))
      .toBe('step 1: a click step takes do, ref, selector, text, role, exact, within, require_target, page_from, page_path, value_from, value_path, count, button, point, modifiers, download_wait, success_when, fail_when, then_read, then_read_controlled, then_read_form, page, url, not pick');
  });

  it('may load a new page, since a suggestion can be a link; typing alone and a wait cannot', () => {
    const one = (raw: object): BrowserActStep => {
      const parsed = parseBrowserActSteps([raw, { do: 'click', ref: 'e9' }]);
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.steps[0]!;
    };
    expect(browserActStepMayMove(one({ do: 'type', ref: 'e3', value: 'Lond', pick: 'London, UK' }))).toBe(true);
    expect(browserActStepMayMove(one({ do: 'type', ref: 'e3', value: 'Lond' }))).toBe(false);
    expect(browserActStepMayMove(one({ do: 'type', ref: 'e3', value: 'Lond', submit: true }))).toBe(true);
    expect(browserActStepMayMove(one({ do: 'click', ref: 'e3' }))).toBe(true);
    expect(browserActStepMayMove(one({ do: 'submit', ref: 'e3' }))).toBe(true);
    expect(browserActStepMayMove(one({ do: 'wait', seconds: 1 }))).toBe(false);
  });

  it('counts the wait for its suggestion toward the sequence\'s waiting', () => {
    const steps = (raw: object) => {
      const parsed = parseBrowserActSteps([raw]);
      if (!parsed.ok) throw new Error(parsed.error);
      return parsed.steps[0]!;
    };
    expect(browserActStepWaitSeconds(steps({ do: 'type', ref: 'e3', value: 'Lond', pick: 'London, UK' })))
      .toBe(BROWSER_ACT_PICK_SECONDS);
    // Then the send, watched as a send is.
    expect(browserActStepWaitSeconds(steps({ do: 'type', ref: 'e3', value: 'Lond', pick: 'London, UK', submit: true })))
      .toBe(BROWSER_ACT_PICK_SECONDS + BROWSER_ACT_CHECK_SECONDS);
    // Six picks are 30 seconds, the most a sequence may wait.
    const pick = { do: 'type', ref: 'e3', value: 'Lond', pick: 'London, UK' };
    expect(parseBrowserActSteps(Array.from({ length: 6 }, () => pick)).ok).toBe(true);
    expect(error(Array.from({ length: 7 }, () => pick)))
      .toBe(`the waits and checks add up to 35 seconds, and a sequence may wait at most ${BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS}`);
  });
});

// D-335 slice U — a key pressed in an element: a step of a sequence, read as the Bridge reads it.
describe('D-335 slice U — keys', () => {
  it('reads a key as the page hears it, with its modifiers, and writes it back one way', () => {
    expect(parseBridgeKey('Enter')).toEqual({ name: 'Enter', key: 'Enter', code: 'Enter', keyCode: 13, ctrlKey: false,
      metaKey: false, altKey: false, shiftKey: false });
    expect(parseBridgeKey(' ctrl + enter ')).toMatchObject({ name: 'Control+Enter', key: 'Enter', ctrlKey: true });
    expect(parseBridgeKey('Shift+Tab')).toMatchObject({ name: 'Shift+Tab', key: 'Tab', shiftKey: true });
    expect(parseBridgeKey('cmd+K')).toMatchObject({ name: 'Meta+k', key: 'k', code: 'KeyK', keyCode: 75, metaKey: true });
    expect(parseBridgeKey('Shift+a')).toMatchObject({ name: 'Shift+a', key: 'A', code: 'KeyA' });
    expect(parseBridgeKey('esc')).toMatchObject({ name: 'Escape', key: 'Escape', keyCode: 27 });
    expect(parseBridgeKey('space')).toMatchObject({ name: 'Space', key: ' ', code: 'Space', keyCode: 32 });
    expect(parseBridgeKey('down')).toMatchObject({ name: 'ArrowDown', code: 'ArrowDown', keyCode: 40 });
    expect(parseBridgeKey('F12')).toMatchObject({ name: 'F12', keyCode: 123 });
    expect(parseBridgeKey('7')).toMatchObject({ name: '7', code: 'Digit7', keyCode: 55 });
    expect(parseBridgeKey('/')).toMatchObject({ name: '/', code: 'Slash', keyCode: 191 });
    expect(parseBridgeKey('\\')).toMatchObject({ name: '\\', code: 'Backslash', keyCode: 220 });
  });

  it('keeps the base chord in recipes even when the US key event has a shifted glyph', () => {
    const parsed = parseBrowserActSteps([
      { do: 'press', ref: 'e3', key: 'shift+2' },
      { do: 'press', ref: 'e3', key: 'shift+=' },
    ]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.steps.map(step => step.do === 'press' && parseBridgeKey(step.key))).toMatchObject([
      { name: 'Shift+2', key: '@', code: 'Digit2', keyCode: 50, shiftKey: true },
      { name: 'Shift+=', key: '+', code: 'Equal', keyCode: 187, shiftKey: true },
    ]);
  });

  it('refuses anything else: an unknown key or modifier, a modifier twice, a plus with nothing after it', () => {
    for (const bad of ['', 'Hyper+a', 'Control+Control+a', 'Control++', 'Enter+', '+', 'F13', 'ab', '?', 'Return', 42, null]) {
      expect(parseBridgeKey(bad), String(bad)).toBeNull();
    }
  });

  it('takes a press step with its key, written back as read, and refuses a key it does not know', () => {
    const parsed = parseBrowserActSteps([{ do: 'press', ref: 'e3', key: 'control+enter', success_when: { shows: '.sent' } }]);
    expect(parsed).toEqual({ ok: true, steps: [{ do: 'press', ref: 'e3', key: 'Control+Enter', success_when: { shows: '.sent' } }] });
    expect(parseBrowserActSteps([{ do: 'press', ref: 'e3', key: 'Hyper+a' }])).toEqual({ ok: false,
      error: 'step 1: key is a key to press, such as Enter, Escape, Tab, ArrowDown, a letter or a digit, after any of Control, '
        + 'Meta, Alt and Shift joined with + (Control+Enter)' });
    expect(parseBrowserActSteps([{ do: 'press', ref: 'e3', key: 'Enter', value: 'x' }])).toEqual({ ok: false,
      error: 'step 1: a press step takes do, ref, selector, text, role, exact, key, success_when, fail_when, then_read, then_read_form, page, url, not value' });
    // A key may load a new page, as a click may.
    if (!parsed.ok) throw new Error(parsed.error);
    const step = parsed.steps[0]!;
    expect(browserActStepMayMove(step)).toBe(true);
    expect(browserActStepSubmits(step)).toBe(false);
  });
});

describe('D-335 slice X — one batch across tabs, reading as it goes', () => {
  const steps = (raw: unknown[]): readonly BrowserActStep[] => {
    const parsed = parseBrowserActSteps(raw);
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.steps;
  };

  it('a step names its tab by handle or by address, never both, and the address is http or https', () => {
    expect(steps([
      { url: ' https://en.wikipedia.org/wiki/Python_(programming_language) ', do: 'read' },
      { page: '12:ABC', do: 'click', ref: 'e3' },
      { do: 'read', form: 'text', find: 'See also' },
    ])).toEqual([
      // The address is kept as given, trimmed: the tab it names is matched by its key.
      { url: 'https://en.wikipedia.org/wiki/Python_(programming_language)', do: 'read' },
      { page: '12:ABC', do: 'click', ref: 'e3' },
      { do: 'read', form: 'text', find: 'See also' },
    ]);
    expect(error([{ page: '1:A', url: 'https://a.example', do: 'read' }])).toBe('step 1: name its tab by page or by url, not both');
    expect(error([{ url: 'ftp://a.example/x', do: 'read' }])).toBe('step 1: url is the http or https address of the page the step runs on');
    expect(error([{ url: 'the wikipedia tab', do: 'read' }])).toBe('step 1: url is the http or https address of the page the step runs on');
    expect(error([{ page: 7, do: 'read' }])).toBe('step 1: page is a page handle, such as one List browser tabs answered');
  });

  it('explains invalid section searches without echoing the search and gives a valid read step', () => {
    for (const [find, why] of [[['private search'], 'array'], [{ text: 'private search' }, 'object'],
      ['   ', 'blank'], ['private search'.repeat(20), '200']] as const) {
      const message = error([{ do: 'read', find }]);
      expect(message).toContain(why);
      expect(message).not.toContain('private search');
      const example = JSON.parse(message.match(/\{[^{}]+\}/u)![0]);
      expect(steps([example])).toEqual([{ do: 'read', find: expect.any(String) }]);
    }
    expect(steps([{ do: 'read', find: 'x'.repeat(200) }])[0]).toHaveProperty('find', 'x'.repeat(200));
  });

  it('a read is an outline or the text, a part or one section, and refuses what Inspect a web page refuses', () => {
    expect(steps([{ do: 'read', from: 213, chars: 4000 }])).toEqual([{ do: 'read', from: 213, chars: 4000 }]);
    expect(error([{ do: 'read', form: 'html' }])).toContain('form is outline (the default) or text');
    expect(error([{ do: 'read', form: 'entries' }])).toContain('"data_format":"entries"');
    expect(parseBrowserActSteps([{ do: 'read', data_format: 'entries' }])).toMatchObject({ ok: true });
    expect(error([{ do: 'read', find: 'History', from: 3 }])).toBe('step 1: give one of find and from');
    expect(error([{ do: 'read', find: 'History', chars: 3000 }]))
      .toBe('step 1: chars sizes a part of the page, and find answers its sections: give one of the two');
    expect(error([{ do: 'read', chars: 60_001 }])).toBe('step 1: chars is how many characters the part holds, at most 60000');
    expect(error([{ do: 'read', from: '213' }])).toBe('step 1: from is a line number, such as 213');
    expect(steps([{ do: 'read', selector: ' main ', form: 'outline', from: 2 }, { do: 'read', ref: 'e12', form: 'text' }]))
      .toEqual([{ do: 'read', selector: 'main', form: 'outline', from: 2 }, { do: 'read', ref: 'e12', form: 'text' }]);
    expect(error([{ do: 'read', selector: 'main', ref: 'e12' }])).toContain('give one of ref and selector');
    expect(error([{ do: 'read', ref: 'e12', find: 'History' }])).toContain('omit find');
    expect(error([{ do: 'read', ref: 'e0' }])).toContain('observed element reference');
    expect(error([{ do: 'read', selector: '' }])).toContain('observed CSS selector');
    expect(error([{ do: 'read', selector: 'x'.repeat(1001) }])).toContain('observed CSS selector');
  });

  it('accepts a batched transcript of an observed player and its cue offset', () => {
    const read = { do: 'read', form: 'transcript', ref: 'e12', from: 0 };
    expect(steps([read])).toEqual([read]);
    expect(error([{ do: 'read', form: 'transcript' }])).toContain('one observed media player');
    expect(error([{ ...read, data_format: 'entries' }])).toContain('Omit find and data_format');
  });

  it('scrolls the page or a panel, goes to an http address only, and points at an element it names', () => {
    expect(steps([
      { do: 'scroll' }, { do: 'scroll', to: 'bottom', selector: '#feed' }, { do: 'scroll', screen: 3 },
      { do: 'go', address: 'https://example.com/next' }, { do: 'back' }, { do: 'reload' }, { do: 'close' },
      { do: 'hover', ref: 'e9' },
    ]).map((step) => step.do)).toEqual(['scroll', 'scroll', 'scroll', 'go', 'back', 'reload', 'close', 'hover']);
    const horizontal = [{ do: 'scroll', to: 'right', selector: '#grid' }, { do: 'scroll', to: 'left', ref: 'e4' }];
    expect(steps(horizontal)).toEqual(horizontal);
    expect(error([{ do: 'scroll', to: 'down' }])).toBe('step 1: to is next (the default), previous, top, bottom, left or right');
    expect(error([{ do: 'scroll', to: 'right', screen: 2 }])).toBe('step 1: give one of to and screen');
    expect(error([{ do: 'go', address: 'javascript:alert(1)' }])).toBe('step 1: address is the http or https address to load in the tab');
    expect(error([{ do: 'go', address: 'https://me:secret@example.com/' }]))
      .toBe('step 1: address is the http or https address to load in the tab');
    expect(error([{ do: 'hover' }])).toBe('step 1: name the element by ref, by selector or by text, one of them');
    expect(error([{ do: 'back', ref: 'e1' }])).toBe('step 1: a back step takes do, then_read, then_read_form, page, url, not ref');
  });

  it('a wait for an address, which is no wait for a selector too', () => {
    expect(steps([{ do: 'wait', url_includes: '/inbox', seconds: 8 }, { do: 'read' }]))
      .toEqual([{ do: 'wait', url_includes: '/inbox', seconds: 8 }, { do: 'read' }]);
    expect(error([{ do: 'wait', url_includes: '/inbox', selector: '#x' }]))
      .toBe('step 1: a wait waits for a selector or for url_includes, not both');
    expect(error([{ do: 'wait' }])).toBe('step 1: a wait takes seconds, a selector, text, or url_includes');
  });

  it('what changes something, what may move the tab, and a batch that only reads', () => {
    const all = steps([
      { do: 'read' }, { do: 'scroll' }, { do: 'wait', seconds: 1 }, { do: 'hover', ref: 'e1' },
      { do: 'type', ref: 'e2', value: 'x' }, { do: 'click', ref: 'e3' }, { do: 'press', ref: 'e2', key: 'Enter' },
      { do: 'submit', ref: 'e2' }, { do: 'go', address: 'https://a.example/' }, { do: 'back' }, { do: 'reload' }, { do: 'close' },
    ]);
    expect(all.map((step) => [step.do, browserActStepWrites(step), browserActStepMayMove(step)])).toEqual([
      ['read', false, false], ['scroll', false, false], ['wait', false, false], ['hover', false, false],
      ['type', true, false], ['click', true, true], ['press', true, true], ['submit', true, true],
      // 2026-11-23 (the owner: "make the go read no ask default too") — going to an address moves the tab and reads.
      ['go', false, true], ['back', true, true], ['reload', true, true], ['close', true, true]]);
    expect(browserActReadsOnly(all.slice(0, 4))).toBe(true);
    expect(browserActReadsOnly(all.slice(0, 5))).toBe(false);
    expect(browserActReadsOnly([...all.slice(0, 4), all[8]!])).toBe(true);
    expect(browserActReadsOnly([all[8]!, all[9]!])).toBe(false);
    expect(browserActNamesTabs(all)).toBe(false);
    expect(browserActNamesTabs(steps([{ do: 'read', url: 'https://a.example/' }]))).toBe(true);
    // Reading, moving and pointing cost the sequence's thirty seconds of waiting nothing; a click and a
    // key with no checks are counted as they always were (none), a sent form its watch.
    expect(all.map(browserActStepWaitSeconds)).toEqual([0, 0, 1, 0, 0, 0, 0, 5, 0, 0, 0, 0]);
  });

  it('charges optional read readiness against the same batch wait budget', () => {
    const read = { do: 'read', find: '#receipt', ready_seconds: BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS };
    expect(parseBrowserActSteps([read])).toMatchObject({ ok: true, steps: [read] });
    expect(parseBrowserActSteps([read, { do: 'wait', seconds: 1 }])).toMatchObject({
      ok: false, error: expect.stringContaining('the waits and checks add up'),
    });
    expect(parseBrowserActSteps([{ do: 'read', urls: ['https://example.org/'], ready_seconds: 1 }]).ok).toBe(false);
  });

  it('a batch of twenty reads across tabs parses, and a batch that only waits does not', () => {
    const reads = Array.from({ length: BROWSER_ACT_MAX_STEPS }, (_, i) => ({ do: 'read', url: `https://site${i}.example/` }));
    expect(steps(reads)).toHaveLength(BROWSER_ACT_MAX_STEPS);
    expect(error([...reads, { do: 'read' }])).toBe(`at most ${BROWSER_ACT_MAX_STEPS} steps, and this has ${BROWSER_ACT_MAX_STEPS + 1}`);
    expect(error([{ do: 'wait', seconds: 1 }])).toBe('a sequence needs a step that does more than wait');
  });

  it('an address names a tab by host without www., path without a trailing slash, its escapes undone, and query', () => {
    const same = [
      ['https://news.ycombinator.com', 'https://news.ycombinator.com/'],
      ['http://news.ycombinator.com/', 'https://news.ycombinator.com/'],
      ['https://www.example.com/a/', 'https://example.com/a'],
      ['https://EN.wikipedia.org/wiki/Ada_Lovelace#Work', 'https://en.wikipedia.org/wiki/Ada_Lovelace'],
      ['https://en.wikipedia.org/wiki/Python_%28programming_language%29', 'https://en.wikipedia.org/wiki/Python_(programming_language)'],
      ['https://example.com:443/x', 'https://example.com/x'],
    ];
    for (const [a, b] of same) expect(browserAddressesMatch(a!, b!), `${a} = ${b}`).toBe(true);
    const different = [
      ['https://example.com/a', 'https://example.com/ab'],
      ['https://example.com/a?q=1', 'https://example.com/a?q=2'],
      ['https://example.com/a', 'https://example.org/a'],
      ['https://example.com:8443/a', 'https://example.com/a'],
      ['https://mail.example.com/', 'https://example.com/'],
    ];
    for (const [a, b] of different) expect(browserAddressesMatch(a!, b!), `${a} ≠ ${b}`).toBe(false);
    expect(browserAddressKey('file:///etc/hosts')).toBeUndefined();
    expect(browserAddressesMatch('not an address', 'not an address')).toBe(false);
  });
});

describe('D-335 slice Y — an element named by its text', () => {
  it('takes text in place of a ref or a selector, on every step that names an element, with a role, both trimmed', () => {
    expect(parseBrowserActSteps([
      { do: 'click', text: ' Sign in ', role: ' button ' },
      { do: 'type', text: 'Search Wikipedia', value: 'Ada' },
      { do: 'press', text: 'Search Wikipedia', key: 'Enter' },
      { do: 'submit', text: 'Search Wikipedia' },
      { do: 'hover', text: 'Tools' },
      { do: 'scroll', text: 'Comments', to: 'bottom' },
    ])).toEqual({ ok: true, steps: [
      { do: 'click', text: 'Sign in', role: 'button' },
      { do: 'type', text: 'Search Wikipedia', value: 'Ada' },
      { do: 'press', text: 'Search Wikipedia', key: 'Enter' },
      { do: 'submit', text: 'Search Wikipedia' },
      { do: 'hover', text: 'Tools' },
      { do: 'scroll', text: 'Comments', to: 'bottom' },
    ] });
  });

  it('refuses two ways of naming one element, a role without a text, and a text or a role that is no text', () => {
    const one = 'step 1: name the element by ref, by selector or by text, one of them';
    expect(error([{ do: 'click', text: 'Sign in', ref: 'e1' }])).toBe(one);
    expect(error([{ do: 'click', text: 'Sign in', selector: '#a' }])).toBe(one);
    const role = 'step 1: role narrows an element named by text, such as "button", "link" or "field"';
    expect(error([{ do: 'click', ref: 'e1', role: 'button' }])).toBe(role);
    expect(error([{ do: 'click', text: 'Sign in', role: 'x'.repeat(41) }])).toBe(role);
    const text = 'step 1: text is what the element shows or is called on the page, such as "Sign in"';
    expect(error([{ do: 'click', text: '   ' }])).toBe(text);
    expect(error([{ do: 'click', text: 'x'.repeat(201) }])).toBe(text);
    expect(error([{ do: 'click', text: 3 }])).toBe(text);
  });

  it('a wait\'s text is still the text it waits for, never an element', () => {
    expect(parseBrowserActSteps([{ do: 'wait', selector: '#status', text: 'Saved' }])).toEqual({ ok: false,
      error: 'a sequence needs a step that does more than wait' });
    const parsed = parseBrowserActSteps([{ do: 'click', text: 'Save' }, { do: 'wait', selector: '#status', text: 'Saved' }]);
    expect(parsed.ok && parsed.steps[1]).toMatchObject({ do: 'wait', selector: '#status', text: 'Saved' });
    expect(error([{ do: 'click', text: 'Save' }, { do: 'wait', text: 'Saved', role: 'button' }]))
      .toMatch(/^step 2: a wait step takes .* not role$/);
  });
});

describe('D-335 slice Z — a secret the model never holds', () => {
  it('a type step names the kind of secret in place of the value, case aside, and sends it as asked', () => {
    expect(parseBrowserActSteps([
      { do: 'type', text: 'Password', secret: 'Password' },
      { do: 'type', text: 'Code', secret: ' sign-in code ', submit: true },
      { do: 'type', ref: 'e4', secret: 'pin' },
    ])).toEqual({ ok: true, steps: [
      { do: 'type', text: 'Password', secret: 'password' },
      { do: 'type', text: 'Code', secret: 'sign-in code', submit: true },
      { do: 'type', ref: 'e4', secret: 'PIN' },
    ] });
  });

  it('refuses a value beside it, a pick, and any word that is not a kind, so the secret itself is never taken', () => {
    expect(error([{ do: 'type', ref: 'e3', secret: 'password', value: 'hunter2' }]))
      .toBe('step 1: give value, the text to type, or secret, what kind of secret it is, not both');
    const kinds = 'step 1: secret is the kind of secret the field takes: "password", "PIN", "sign-in code"; never the secret itself';
    expect(error([{ do: 'type', ref: 'e3', secret: 'hunter2' }])).toBe(kinds);
    expect(error([{ do: 'type', ref: 'e3', secret: 3 }])).toBe(kinds);
    expect(error([{ do: 'type', ref: 'e3', secret: 'password', pick: 'x' }])).toBe('step 1: a secret is typed, never picked from suggestions');
    expect(error([{ do: 'click', ref: 'e3', secret: 'password' }]))
      .toBe('step 1: a click step takes do, ref, selector, text, role, exact, within, require_target, page_from, page_path, value_from, value_path, count, button, point, modifiers, download_wait, success_when, fail_when, then_read, then_read_controlled, then_read_form, page, url, not secret');
  });
});

it('bounds tracked visits to whole text reads of a retained source', () => {
  const read = { do: 'read', form: 'text', urls_from: 'data:' + 'a'.repeat(36), track_details: { limit: 20, exclude: { field: 'state', equals: 'Old' } } };
  expect(parseBrowserActSteps([read])).toEqual({ ok: true, steps: [read] });
  for (const option of [{ selector: 'article' }, { url_field: 'new' }, { urls_from: '$other' }, { form: 'outline' },
    ...[0, 1.5, 21].map(limit => ({ track_details: { limit } })), { track_details: { limit: 1, exclude: { field: 'state' } } },
    { track_details: { limit: 1, skip: [2] } }]) {
    expect(parseBrowserActSteps([{ ...read, ...option }]).ok).toBe(false);
  }
  expect(parseBrowserActSteps([read, { do: 'click', ref: 'e1' }]).ok).toBe(false);
});

it('binds detail verification to a listing key and disjoint named selectors', () => {
  const identity = { selector: 'h1', field: 'title' };
  const verify = { region: 'article', identity, fields: { description: '.body', date: 'time' } };
  const step = (check: unknown) => ({ do: 'read', form: 'text', urls_from: 'data:' + 'a'.repeat(36),
    track_details: { limit: 2, verify: check } });
  expect(parseBrowserActSteps([step(verify)])).toEqual({ ok: true, steps: [step(verify)] });
  for (const change of [{ region: 'article:first-child' }, { identity: { ...identity, text: 'Guessed' } },
    { identity: { selector: 'h1' } }, { optional: true }, { fields: {} }, { fields: { constructor: 'p' } },
    { fields: { label: 'h1' } }, { fields: { a: 'p', b: ' p ' } }, { fields: { a: 'p:nth-child(2)' } },
    { fields: { a: 'p', b: 'b', c: 'i', d: 'time', e: 'u' } }]) {
    expect(parseBrowserActSteps([step({ ...verify, ...change })]).ok).toBe(false);
  }
});

describe('D-335 slice AC — then_read: the part of the page an action\'s result shows in', () => {
  it('charges a controlled-region read to the same wait budget and requires a primary click', () => {
    const click = { do: 'click', ref: 'e1', then_read_controlled: true, then_read_form: 'text' };
    expect(parseBrowserActSteps([{ ...click, count: 1 }])).toEqual({ ok: true, steps: [click] });
    expect(parseBrowserActSteps(Array(6).fill(click)).ok).toBe(true);
    expect(error(Array(7).fill(click))).toContain('up to 35 seconds');
    for (const other of [{ count: 2 }, { button: 'right' }, { then_read: '#panel' }, { do: 'press', key: 'Enter' }]) {
      expect(parseBrowserActSteps([{ ...click, ...other }]).ok).toBe(false);
    }
  });

  it('an action takes it, trimmed, and it costs the sequence a check\'s wait', () => {
    const parsed = parseBrowserActSteps([
      { do: 'click', text: 'Reviews', then_read: ' #reviews ' },
      { do: 'type', ref: 'e3', value: 'Ada Lovelace', submit: true, then_read: '#firstHeading' },
      { do: 'go', address: 'https://en.wikipedia.org/wiki/Ada_Lovelace', then_read: '.infobox-caption' },
      { do: 'hover', ref: 'e9', then_read: '[role=menu]' },
      { do: 'back', then_read: 'main' },
    ]);
    if (!parsed.ok) throw new Error(parsed.error);
    const steps = parsed.steps;
    expect(steps.map((step) => ('then_read' in step ? step.then_read : undefined)))
      .toEqual(['#reviews', '#firstHeading', '.infobox-caption', '[role=menu]', 'main']);
    // Waited for once the step is done, as a check is.
    expect(browserActStepWaitSeconds(steps[0]!)).toBe(browserActStepWaitSeconds({ do: 'click', text: 'Reviews' }) + BROWSER_ACT_CHECK_SECONDS);
    expect(browserActStepWaitSeconds(steps[2]!)).toBe(BROWSER_ACT_CHECK_SECONDS);
    // Seven reads after their steps wait 35 s, more than a sequence may.
    const many = Array.from({ length: 7 }, () => ({ do: 'go', address: 'https://example.org/', then_read: 'main' }));
    expect(parseBrowserActSteps(many)).toEqual({ ok: false,
      error: `the waits and checks add up to 35 seconds, and a sequence may wait at most ${BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS}` });
  });

  it('a step that reads, waits, scrolls or closes the tab takes none, and it is a CSS selector', () => {
    const error = (steps: unknown[]) => (parseBrowserActSteps(steps) as { error?: string }).error;
    expect(error([{ do: 'read', then_read: 'main' }])).toBe('step 1: a read step takes do, form, data_format, find, from, chars, ready_seconds, ref, selector, as, urls, urls_from, url_field, track_details, check_record, capture_before, verify_saved, draft_source, verify_draft, page, url, not then_read');
    expect(error([{ do: 'close', then_read: 'main' }])).toBe('step 1: a close step takes do, page, url, not then_read');
    expect(error([{ do: 'click', ref: 'e1', then_read: '' }]))
      .toContain('then_read is a CSS selector observed on the page');
    const refused = error([{ do: 'submit', ref: 'e1', then_read_form: 'text' }]);
    expect(refused).toContain('remove then_read_form and add a separate {"do":"read","form":"text"} step');
    expect(parseBrowserActSteps([{ do: 'submit', ref: 'e1' }, { do: 'read', form: 'text' }])).toMatchObject({ ok: true });
  });

  it('validates the addresses and shared browser-step budget before reading', () => {
    const urls = ['https://example.org/first', 'https://example.org/second'];
    const step = { do: 'read', urls, form: 'text' };
    expect(parseBrowserActSteps([step], { page: 'https://example.org/' })).toEqual({ ok: true, steps: [step] });
    expect(parseBrowserActSteps([{ ...step, ref: 'e1' }])).toMatchObject({ ok: false });
    expect(parseBrowserActSteps([{ ...step, urls: [urls[0], urls[0]] }])).toMatchObject({ ok: false });
    const full = { ...step, urls: Array.from({ length: BROWSER_ACT_MAX_STEPS }, (_, index) => `https://example.org/${index}`) };
    expect(parseBrowserActSteps([full, { do: 'read' }])).toMatchObject({ ok: false, error: expect.stringContaining('expand this batch') });
  });
});

describe('D-335 slice AD — ask: a question for a tab, answered from its text', () => {
  it('takes a question, trimmed, and a line to ask on from, on the tab it names', () => {
    const parsed = parseBrowserActSteps([
      { url: 'https://en.wikipedia.org/wiki/Go_(programming_language)', do: 'ask', question: ' Who designed it? ' },
      { page: '7:DOC', do: 'ask', question: 'When did it first appear?', from: 413 },
    ]);
    expect(parsed).toEqual({ ok: true, steps: [
      { url: 'https://en.wikipedia.org/wiki/Go_(programming_language)', do: 'ask', question: 'Who designed it?' },
      { page: '7:DOC', do: 'ask', question: 'When did it first appear?', from: 413 },
    ] });
  });

  it('changes nothing and moves nothing: a batch of reads and asks asks the owner nothing', () => {
    const ask: BrowserActStep = { do: 'ask', question: 'Who designed it?' };
    expect(browserActStepWrites(ask)).toBe(false);
    expect(browserActStepMayMove(ask)).toBe(false);
    expect(browserActStepWaitSeconds(ask)).toBe(0);
    expect(browserActReadsOnly([{ do: 'read' }, ask])).toBe(true);
  });

  it('refuses no question, a question past 500 characters, a bad from, and an element', () => {
    const error = (steps: unknown[]) => (parseBrowserActSteps(steps) as { error?: string }).error;
    const said = 'step 1: question is what to find out from the page, in a sentence of at most 500 characters';
    expect(error([{ do: 'ask' }])).toBe(said);
    expect(error([{ do: 'ask', question: 'x'.repeat(501) }])).toBe(said);
    expect(error([{ do: 'ask', question: 'Who?', from: 0 }])).toBe('step 1: from is a line number to ask on from, such as 413');
    expect(error([{ do: 'ask', question: 'Who?', ref: 'e1' }])).toBe('step 1: a ask step takes do, question, from, page, url, not ref');
  });
});

describe('D-335 slice AE — the steps the model wrote in E that needed one more round', () => {
  const ADA = 'https://en.wikipedia.org/wiki/Ada_Lovelace';
  const steps = (raw: unknown[], call?: { page?: unknown }) => {
    const parsed = parseBrowserActSteps(raw, call);
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.steps;
  };

  it('a page that is an address names the tab showing it, as url does; a handle stays a handle', () => {
    expect(steps([{ do: 'ask', page: ` ${ADA} `, question: 'Who was she?' }]))
      .toEqual([{ url: ADA, do: 'ask', question: 'Who was she?' }]);
    expect(steps([{ do: 'read', page: '7:DOC1' }])).toEqual([{ page: '7:DOC1', do: 'read' }]);
    expect(parseBrowserActSteps([{ do: 'read', page: ADA, url: ADA }]))
      .toEqual({ ok: false, error: 'step 1: name its tab by page or by url, not both' });
  });

  it('a first go naming no tab, with no handle for the call, is on the tab showing its address', () => {
    expect(steps([{ do: 'go', address: ADA }, { do: 'ask', question: 'What does the caption say?' }], {}))
      .toEqual([{ url: ADA, do: 'go', address: ADA }, { do: 'ask', question: 'What does the caption say?' }]);
    // A handle for the call: the go loads the address in that tab, as before.
    expect(steps([{ do: 'go', address: ADA }], { page: '7:DOC1' })).toEqual([{ do: 'go', address: ADA }]);
    expect(steps([{ do: 'go', url: ADA }], { page: '7:DOC1' })).toEqual([{ do: 'go', address: ADA }]);
    expect(steps([{ do: 'go', page: '7:DOC1', url: ADA }])).toEqual([{ do: 'go', page: '7:DOC1', address: ADA }]);
    const other = 'https://example.org/';
    expect(steps([{ do: 'go', url: other, address: ADA }])).toEqual([{ do: 'go', url: other, address: ADA }]);
    expect(steps([{ do: 'read', url: other }, { do: 'go', url: ADA }, { do: 'read' }], { page: '7:DOC1' }))
      .toEqual([{ do: 'read', url: other }, { do: 'go', address: ADA }, { do: 'read' }]);
    expect(steps([{ do: 'read' }, { do: 'go', url: other, address: ADA }], { page: '7:DOC1' }))
      .toEqual([{ do: 'read' }, { do: 'go', url: other, address: ADA }]);
    expect(error([{ do: 'go', url: ADA }])).toContain('address is the http or https');
    // A caller that does not say what the call names reads the steps as before.
    expect(steps([{ do: 'go', address: ADA }])).toEqual([{ do: 'go', address: ADA }]);
    // An address for the call names the first step's tab.
    expect(steps([{ do: 'read' }], { page: ADA })).toEqual([{ url: ADA, do: 'read' }]);
    // A go to no web address is refused for what it is.
    expect(parseBrowserActSteps([{ do: 'go', address: 'ftp://x.org/a' }], {}))
      .toEqual({ ok: false, error: 'step 1: address is the http or https address to load in the tab' });
  });

  it('a key with no element is pressed in the field the step before typed into, on that tab', () => {
    expect(steps([{ do: 'type', text: 'Search Wikipedia', value: 'Ada Lovelace' }, { do: 'press', key: 'Enter' }]))
      .toEqual([{ do: 'type', text: 'Search Wikipedia', value: 'Ada Lovelace' },
        { do: 'press', text: 'Search Wikipedia', key: 'Enter' }]);
    expect(steps([{ do: 'type', ref: 'e4', value: 'Ada' }, { do: 'press', key: 'Enter' }])[1]).toEqual({ do: 'press', ref: 'e4', key: 'Enter' });
    const said = 'step 2: name the element by ref, by selector or by text, one of them (a key with none is pressed in the field '
      + 'the step before typed into)';
    // Not after typing that sent its form or picked a suggestion (the page may have moved), a click, or on another tab.
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e4', value: 'Ada', submit: true }, { do: 'press', key: 'Enter' }]))
      .toEqual({ ok: false, error: said });
    expect(parseBrowserActSteps([{ do: 'click', ref: 'e4' }, { do: 'press', key: 'Enter' }])).toEqual({ ok: false, error: said });
    expect(parseBrowserActSteps([{ do: 'type', ref: 'e4', value: 'Ada' }, { url: ADA, do: 'press', key: 'Enter' }]))
      .toEqual({ ok: false, error: said });
    expect(steps([{ do: 'click', ref: 'e4' }, { do: 'press', key: 'Escape' }]))
      .toEqual([{ do: 'click', ref: 'e4' }, { do: 'press', selector: ':focus', key: 'Escape' }]);
  });

  it('uses two points on one field for drag selection and keeps ordinary drops distinct', () => {
    const selection = { do: 'drag', ref: 'e4', point: { x: 8, y: 12 }, drop: { ref: 'e4', point: { x: 31, y: 12 } } };
    expect(steps([selection])).toEqual([selection]);
    expect(browserActReadsOnly(steps([selection]))).toBe(false);
    expect(error([{ ...selection, drop: { ref: 'e4' } }])).toContain('two different points');
    expect(error([{ ...selection, drop: { ref: 'e4', point: selection.point } }])).toContain('two different points');
    const drop = { do: 'drag', ref: 'e4', drop: { ref: 'e5' } };
    expect(steps([drop])).toEqual([drop]);
    expect(error([{ ...drop, drop: { ref: 'e4' } }])).toContain('different elements');
  });

  it('names the invalid ref fields and their CSS alternatives when preparing a point drag', () => {
    const point = { x: 8, y: 12 }, destination = { x: 31, y: 12 };
    const valid = { do: 'drag', selector: '#region', point, drop: { selector: '#region', point: destination } };
    const misplacedDrop = { ref: '#region', point: destination };
    expect(error([{ ...valid, drop: misplacedDrop }])).toContain('eN references such as e12 in drop.ref.');
    expect(error([{ do: 'drag', ref: '#region', point, drop: misplacedDrop }])).toContain('eN references such as e12 in ref and drop.ref.');
    expect(error([{ ...valid, drop: misplacedDrop }])).toContain('use selector at the source and drop.selector at the destination');
    expect(steps([valid])).toEqual([valid]);
  });

  it('preserves optional coordinates on distinct drag endpoints', () => {
    const start = { x: 8, y: 12 };
    const end = { x: 100, y: 50 };
    const base = { do: 'drag', ref: 'e4', drop: { selector: '#board' } };
    const both = { ...base, point: start, drop: { ...base.drop, point: end } };
    const startOnly = { ...base, point: start };
    const endOnly = { ...base, drop: { ...base.drop, point: end } };
    expect(steps([both, startOnly, endOnly])).toEqual([both, startOnly, endOnly]);
  });

  it('requires a target and direction for a wheel gesture and treats it as an action', () => {
    const authored = { do: 'wheel', ref: 'e4', direction: 'down' };
    const wheel = steps([authored]);
    expect(wheel).toEqual([{ ...authored, pixels: 120 }]);
    expect(browserActReadsOnly(wheel)).toBe(false);
    expect(error([{ do: 'wheel', direction: 'down' }])).toContain('name the element');
    expect(error([{ ...authored, direction: 'bottom' }])).toContain('wheel takes direction');
    expect(error([{ ...authored, pixels: -20 }])).toContain('optional pixels');
    const point = { x: 4.5, y: 0 };
    expect(steps([{ ...authored, point }])).toEqual([{ ...authored, pixels: 120, point }]);
    expect(error([{ ...authored, point: { x: 2, y: -1 } }])).toContain('nonnegative CSS-pixel offsets');
    const shifted = { ...authored, point, modifiers: ['Shift'] };
    expect(steps([shifted])).toEqual([{ ...shifted, pixels: 120 }]);
    expect(error([{ ...shifted, modifiers: ['Shift', 'Shift'] }])).toContain('distinct');
  });

  it.each(['middle', 'right'])('accepts one %s click with an optional position', button => {
    const click = { do: 'click', ref: 'e4', button, point: { x: 4, y: 6 } };
    expect(steps([click])).toEqual([click]);
    for (const extra of [{ count: 2 }, { modifiers: ['Shift'] }, { download_wait: 3 }]) {
      expect(error([{ ...click, ...extra }])).toContain('single unmodified click');
    }
  });

  it('allows Control, Shift, or Alt alone for a same-element point drag with a nested endpoint', () => {
    const drag = { do: 'drag', ref: 'e4', drop: { ref: 'e7' }, modifiers: ['Control'] };
    expect(steps([drag])).toEqual([drag]);
    expect(error([{ ...drag, modifiers: ['Shift', 'Shift'] }])).toContain('distinct');
    const selection = { ...drag, point: { x: 4, y: 6 }, drop: { ref: 'e4', point: { x: 24, y: 6 } } };
    expect(error([{ ...selection, modifiers: ['Meta'] }])).toContain('separate drop target');
    for (const modifier of ['Control', 'Shift', 'Alt']) {
      const modified = { ...selection, modifiers: [modifier] };
      expect(steps([modified])).toEqual([modified]);
      expect(error([{ ...modified, drop: { ref: 'e4' } }])).toContain('two different points');
    }
    expect(error([{ ...selection, modifiers: ['Alt', 'Shift'] }])).toContain('separate drop target');
    expect(error([{ ...selection, drop_point: selection.drop.point }])).toContain('inside the drop object');
  });

  it('can page at current focus before reading the same page', () => {
    expect(steps([{ do: 'press', key: 'PageDown' }, { do: 'read', form: 'text' }]))
      .toEqual([{ do: 'press', selector: ':focus', key: 'PageDown' }, { do: 'read', form: 'text' }]);
    expect(steps([{ do: 'press', ref: 'e4', key: 'PageUp' }])).toEqual([{ do: 'press', ref: 'e4', key: 'PageUp' }]);
    expect(steps([{ do: 'press', key: 'Shift+F10' }])).toEqual([{ do: 'press', selector: ':focus', key: 'Shift+F10' }]);
  });

  it('resolves plain and shifted arrows at the live focus unless a target was supplied', () => {
    expect(steps([{ do: 'press', key: 'ArrowDown' }, { do: 'press', key: 'Shift+Right' },
      { do: 'press', ref: 'e4', key: 'ArrowUp' }]))
      .toEqual([{ do: 'press', selector: ':focus', key: 'ArrowDown' },
        { do: 'press', selector: ':focus', key: 'Shift+ArrowRight' },
        { do: 'press', ref: 'e4', key: 'ArrowUp' }]);
  });

  it('uses live focus for Tab after moving within a widget', () => {
    expect(steps([{ do: 'press', ref: 'e4', key: 'Tab' }, { do: 'press', key: 'ArrowRight' },
      { do: 'press', key: 'Tab' }, { do: 'press', key: 'Shift+Tab' }]))
      .toEqual([{ do: 'press', ref: 'e4', key: 'Tab' }, { do: 'press', selector: ':focus', key: 'ArrowRight' },
        { do: 'press', selector: ':focus', key: 'Tab' }, { do: 'press', selector: ':focus', key: 'Shift+Tab' }]);
  });
});

// D-335 slice AP (2026-11-07) — a file the page links to, saved among the owner's files: the link by
// ref, selector or text, or the file's address. The owner: "for #4 and #5 it should be generic".
describe('D-335 slice AP — a download step', () => {
  it('takes the link by ref, selector or text, or the file\'s address, and changes nothing on the page', () => {
    const parsed = parseBrowserActSteps([{ do: 'download', ref: 'e12' }, { do: 'download', text: 'Annual report', role: 'link' },
      { do: 'download', selector: 'a[href$=".pdf"]' }, { do: 'download', address: 'https://example.com/files/report.pdf' }],
    { page: '7:DOC1' });
    expect(parsed).toEqual({ ok: true, steps: [{ do: 'download', ref: 'e12' }, { do: 'download', text: 'Annual report', role: 'link' },
      { do: 'download', selector: 'a[href$=".pdf"]' }, { do: 'download', address: 'https://example.com/files/report.pdf' }] });
    if (!parsed.ok) return;
    for (const step of parsed.steps) {
      expect(browserActStepWrites(step)).toBe(false);
      expect(browserActStepMayMove(step)).toBe(false);
      expect(browserActStepWaitSeconds(step)).toBe(0);
    }
    // A batch that reads and saves files asks the owner nothing.
    expect(browserActReadsOnly([...parsed.steps, { do: 'read' }])).toBe(true);
  });

  it('refuses a link and an address together, neither, an address that is not a web one, and keys it does not take', () => {
    const at = (step: Record<string, unknown>) => parseBrowserActSteps([step], { page: '7:DOC1' });
    expect(at({ do: 'download', ref: 'e12', address: 'https://example.com/a.pdf' })).toEqual({ ok: false,
      error: 'step 1: name the link by ref, by selector or by text, or give the file\'s address, one of them' });
    expect(at({ do: 'download' })).toEqual({ ok: false,
      error: 'step 1: name the link by ref, by selector or by text, or give the file\'s address, one of them' });
    expect(at({ do: 'download', address: 'ftp://example.com/a.pdf' })).toEqual({ ok: false,
      error: 'step 1: address is the http or https address of the file to save' });
    expect(at({ do: 'download', ref: 'e12', then_read: '#x' })).toMatchObject({ ok: false,
      error: expect.stringMatching(/^step 1: a download step takes do, ref, selector, text, role, exact, address, page, url, not then_read$/) });
  });
});

// D-335 slice AQ (2026-11-07) — one of the owner's files into a page's file field, always asked about.
describe('D-335 slice AQ — an upload step', () => {
  const REF = `file:${'c'.repeat(32)}`;
  it('takes the field by ref, selector or text and the file by its ref; it changes the page and is always asked about', () => {
    const parsed = parseBrowserActSteps([{ do: 'upload', ref: 'e7', file: REF }, { do: 'upload', text: 'Choose file', file: ` ${REF} ` }],
      { page: '7:DOC1' });
    expect(parsed).toEqual({ ok: true, steps: [{ do: 'upload', ref: 'e7', file: REF }, { do: 'upload', text: 'Choose file', file: REF }] });
    if (!parsed.ok) return;
    expect(browserActStepWrites(parsed.steps[0]!)).toBe(true);
    expect(browserActStepMayMove(parsed.steps[0]!)).toBe(false);
    expect(browserActUploads(parsed.steps)).toBe(true);
    expect(browserActUploads([{ do: 'click', ref: 'e1' }])).toBe(false);
  });

  it('refuses no field, and a file that is not the ref of one of the user\'s files', () => {
    expect(parseBrowserActSteps([{ do: 'upload', file: REF }])).toMatchObject({ ok: false,
      error: expect.stringMatching(/^step 1: name the element by ref, by selector or by text, one of them/) });
    for (const file of [undefined, '/Users/ada/october.pdf', 'file:xyz', `${REF}0`]) {
      expect(parseBrowserActSteps([{ do: 'upload', ref: 'e7', ...(file !== undefined ? { file } : {}) }])).toEqual({ ok: false,
        error: expect.stringContaining('malformed upload file reference') });
    }
  });

  it('requires a valid ordered selection before it can upload any of the files', () => {
    const other = `file:${'d'.repeat(32)}`;
    const step = { do: 'upload', ref: 'e7', files: [other, REF] };
    expect(parseBrowserActSteps([step])).toEqual({ ok: true, steps: [step] });
    expect(parseBrowserActSteps([{ ...step, file: REF }]).ok).toBe(false);
    expect(parseBrowserActSteps([{ ...step, files: [REF, REF] }]).ok).toBe(false);
    expect(parseBrowserActSteps([{ ...step, files: [REF, 'not-a-ref'] }]).ok).toBe(false);
  });
});

// D-347 follow-up (2026-11-08) — a wait for the page to move on, written after the step that moves it, is
// that step's check: the model wrote `{"do":"wait","page_changes":true}` in 2 of 24 runs of the head to
// head with browser-use (tasks C and G), each refused at the cost of a round.
describe('a wait written with page_changes', () => {
  const steps = (raw: unknown): readonly BrowserActStep[] => {
    const parsed = parseBrowserActSteps(raw);
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.steps;
  };

  it('is the check of the click before it, as task C wrote it', () => {
    expect(steps([{ do: 'type', ref: 'e4', value: 'Ada Lovelace' }, { do: 'click', ref: 'e5' }, { do: 'wait', page_changes: true },
      { do: 'read' }])).toEqual([{ do: 'type', ref: 'e4', value: 'Ada Lovelace' },
      { do: 'click', ref: 'e5', success_when: { page_changes: true } }, { do: 'read' }]);
  });

  it('takes the wait\'s seconds, and the watch counts toward the sequence\'s waiting', () => {
    const [click] = steps([{ do: 'click', ref: 'e5' }, { do: 'wait', page_changes: true, seconds: 8 }]);
    expect(click).toEqual({ do: 'click', ref: 'e5', success_when: { page_changes: true, seconds: 8 } });
    expect(browserActStepWatchSeconds(click!)).toBe(8);
    // Four clicks, each watching 8 s for the page: 32 s, over a sequence's 30.
    const four = [0, 1, 2, 3].flatMap((i) => [{ do: 'click', ref: `e${i}` }, { do: 'wait', page_changes: true, seconds: 8 }]);
    expect(error(four)).toBe(`the waits and checks add up to 32 seconds, and a sequence may wait at most ${BROWSER_ACT_MAX_TOTAL_WAIT_SECONDS}`);
  });

  it('follows a press, a sent form or typing sent with submit, on the same tab', () => {
    expect(steps([{ do: 'press', ref: 'e1', key: 'Enter' }, { do: 'wait', page_changes: true }])[0])
      .toMatchObject({ do: 'press', success_when: { page_changes: true } });
    expect(steps([{ do: 'submit', ref: 'e1' }, { do: 'wait', page_changes: true }])[0])
      .toMatchObject({ do: 'submit', success_when: { page_changes: true } });
    expect(steps([{ do: 'type', ref: 'e1', value: 'x', submit: true }, { do: 'wait', page_changes: true }])[0])
      .toMatchObject({ do: 'type', submit: true, success_when: { page_changes: true } });
    expect(steps([{ do: 'click', ref: 'e1', page: 'p1' }, { do: 'wait', page_changes: true, page: 'p1' }]))
      .toEqual([{ do: 'click', ref: 'e1', page: 'p1', success_when: { page_changes: true } }]);
  });

  it('is refused anywhere else, saying where page_changes goes', () => {
    const where = (n: number) => `step ${n}: page_changes is checked on the step that moves the page, not on a wait: `
      + 'give that click, press or sent form "success_when":{"page_changes":true}';
    expect(error([{ do: 'wait', page_changes: true }, { do: 'read' }])).toBe(where(1));
    expect(error([{ do: 'read' }, { do: 'wait', page_changes: true }])).toBe(where(2));
    expect(error([{ do: 'type', ref: 'e1', value: 'x' }, { do: 'wait', page_changes: true }])).toBe(where(2));
    expect(error([{ do: 'click', ref: 'e1', success_when: { shows: '.done' } }, { do: 'wait', page_changes: true }])).toBe(where(2));
    expect(error([{ do: 'click', ref: 'e1' }, { do: 'wait', page_changes: false }])).toBe(where(2));
    expect(error([{ do: 'click', ref: 'e1' }, { do: 'wait', page_changes: true, selector: '#results' }])).toBe(where(2));
    expect(error([{ do: 'click', ref: 'e1' }, { do: 'wait', page_changes: true, seconds: 0 }])).toBe(where(2));
    expect(error([{ do: 'click', ref: 'e1', page: 'p1' }, { do: 'wait', page_changes: true, page: 'p2' }])).toBe(where(2));
  });
});

it('reports independent type-target and input failures together without exposing field values', () => {
  const raw = [{ do: 'click', ref: 'e7' },
    { do: 'type', secret: 'password', value: 'secret-must-not-echo' },
    { do: 'type', text: 'Email' }];
  const original = JSON.stringify(raw), result = parseBrowserActSteps(raw);
  expect(result).toMatchObject({ ok: false, error: 'step 2: name the element by ref, by selector or by text, one of them',
    violations: [
      { path: 'steps[1]', code: 'required' },
      { path: 'steps[1].value', code: 'invalid_value' },
      { path: 'steps[2].value', code: 'required' },
    ] });
  expect(JSON.stringify(result)).not.toContain('secret-must-not-echo');
  expect(JSON.stringify(raw)).toBe(original);
  expect(parseBrowserActSteps([{ do: 'type', ref: 'e24', secret: 'password' }])).toMatchObject({ ok: true });
  expect(parseBrowserActSteps([{ do: 'type', selector: '#search', value: '' }, { do: 'press', key: 'Enter' }]))
    .toMatchObject({ ok: true, steps: [{ do: 'type', value: '' }, { do: 'press', selector: '#search' }] });
  expect(error([{ do: 'type', text: 'Email', value: 'Ada' }, { do: 'press', key: 'Enter', role: 'x'.repeat(41) }]))
    .toContain('role narrows an element named by text');
});

it('bounds multiple form errors while retaining an earlier unrelated refusal', () => {
  const result = parseBrowserActSteps([{ do: 'close', value: 'not-allowed' },
    ...Array.from({ length: 19 }, () => ({ do: 'type', secret: 'not-a-secret-kind', value: 'secret-must-not-echo', submit: 'yes' }))]);
  expect(result.ok).toBe(false);
  if (result.ok) throw Error('invalid plan accepted');
  expect(result.error).toContain('a close step takes');
  expect(result.violations?.[0]).toMatchObject({ path: 'steps', message: result.error });
  expect(result.violations).toHaveLength(16);
  expect(result.violations_truncated).toBe(true);
  expect(JSON.stringify(result)).not.toMatch(/secret-must-not-echo|not-a-secret-kind/);
});

it('accepts only reviewable fills in a draft and rejects the entire batch for any other action', () => {
  const url = 'https://example.org/contact';
  const field = { do: 'type', url, selector: '#message', value: 'Order 161, item ABC' };
  const source = { do: 'read', url: url + '/order', draft_source: { region: 'article', into: '#message',
    identity: { selector: 'h1', text: '161' }, fields: [{ selector: 'b', text: 'ABC' }] } };
  const end = { do: 'read', selector: 'form#contact', verify_draft: true };
  const valid = parseBrowserActSteps([source, field, end]);
  expect(valid.ok && !browserActReadsOnly(valid.steps)).toBe(true);
  const lookup = (copy: unknown) => ({ ...source, draft_source: { ...source.draft_source, copy } });
  const copy = { row: '.line', selector: '.sku' };
  const message = { ...field, value: 'Order 161, item ABC, SKU [[source]].' };
  const steps = [lookup(copy), message, end];
  const parsed = parseBrowserActSteps(steps);
  expect(parsed).toEqual({ ok: true, steps });
  expect(parsed.ok && !browserActReadsOnly(parsed.steps)).toBe(true);
  for (const bad of [{ ...copy, row: 'li:first-child' }, { ...copy, selector: 'b' }, { ...copy, value: 'KNOWN' },
    { selector: '.sku' }, { ...copy, selector: 'span:nth-child(2)' }]) {
    expect(parseBrowserActSteps([lookup(bad), message, end]).ok).toBe(false);
  }
  for (const bad of [[lookup(copy), field, end], [source, message, end], [lookup(copy), { ...message, submit: true }, end],
    [lookup(copy), { ...message, value: message.value + ' [[source]]' }, end],
    [lookup(copy), field, { do: 'type', selector: '#other', value: '[[source]]' }, end]]) {
    expect(parseBrowserActSteps(bad).ok).toBe(false);
  }
  expect(parseBrowserActSteps([field, end])).toMatchObject({ ok: true, steps: [field, end] });
  for (const action of [{ do: 'submit', selector: '#message' }, { do: 'click', selector: '#save' },
    { do: 'press', selector: '#message', key: 'Enter' }, { do: 'type', selector: '#name', value: 'A', pick: 'A' },
    { do: 'go', address: url }, { ...field, selector: '#second' }, { ...field, url: undefined }]) {
    expect(parseBrowserActSteps([field, action, end]).ok).toBe(false);
  }
  for (const invalid of [[source, field], [field, end, { do: 'read' }], [{ ...field, submit: true }, end],
    [field, { do: 'type', value: 'overwrite', selector: field.selector }, end],
    [{ ...source, url: 'https://other.example/order' }, field, end], [source, { ...field, selector: '#different' }, end],
    [field, { ...end, verify_draft: false }], [field, { ...end, selector: 'form' }]]) {
    expect(parseBrowserActSteps(invalid).ok).toBe(false);
  }
});
