/** D-410 part 4c's second step (ruling 17, §6.1) — the warning in front of the connection: a change that would let an
 *  AI automation's records start one of the owner's recipes, or let one they start act without asking, is previewed
 *  first, and when it adds anything Recued names it, offers to make each recipe that acts without asking ask first, and
 *  waits for Continue or Cancel. Cancel sends nothing; "Ask me first" turns the recipe's Always allow off before the
 *  change goes, and a failure to do so keeps the dialog open with nothing sent. The production dialog runs unchanged on
 *  a small document double; the words are the contracts' (`d-410-slice-4c-record-starts-warning.test.ts` there), the
 *  preview the server's, and a real browser shows the dialog itself. */
import { AUTOMATION_CONFLICT_CHANGES, RpcError, type AiAutomationRecordStartsPreview, type AutomationConflicts } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import {
  RECORD_STARTS_ACTION_ATTR, RECORD_STARTS_ASK_FIRST_ATTR, RECORD_STARTS_ERROR_ATTR, RECORD_STARTS_LINE_ATTR,
  RECORD_STARTS_WARNING_ATTR, mayGainRecordStarts, mayMeetAnother, openRecordStartsWarning, withRecordStartsWarning,
} from '../automation/record-starts-warning.js';

type Listener = (event: { preventDefault(): void }) => void;
class El {
  readonly tagName: string;
  children: El[] = [];
  parent: El | null = null;
  readonly attrs = new Map<string, string>();
  ownText = '';
  className = '';
  id = '';
  tabIndex = 0;
  type = '';
  name = '';
  value = '';
  checked = false;
  disabled = false;
  hidden = false;
  open = false;
  modal = false;
  readonly listeners = new Map<string, Listener[]>();
  constructor(tag: string, private readonly doc: FakeDoc) { this.tagName = tag.toUpperCase(); }
  get textContent(): string { return this.ownText + this.children.map((child) => child.textContent).join(''); }
  set textContent(value: string | null) { this.ownText = value ?? ''; for (const child of this.children) child.parent = null; this.children = []; }
  appendChild(child: El): El { child.parent?.removeChild(child); child.parent = this; this.children.push(child); return child; }
  append(...nodes: El[]): void { for (const node of nodes) this.appendChild(node); }
  removeChild(child: El): El { this.children = this.children.filter((each) => each !== child); child.parent = null; return child; }
  remove(): void { this.parent?.removeChild(this); }
  setAttribute(name: string, value: string): void { this.attrs.set(name, value); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  addEventListener(type: string, listener: Listener): void { this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]); }
  fire(type: string): boolean {
    let prevented = false;
    for (const listener of this.listeners.get(type) ?? []) listener({ preventDefault() { prevented = true; } });
    return prevented;
  }
  click(): void { if (!this.disabled) this.fire('click'); }
  focus(): void { this.doc.activeElement = this; }
  showModal(): void { this.open = true; this.modal = true; }
  close(): void { this.open = false; this.modal = false; }
  all(): El[] { return this.children.flatMap((child) => [child, ...child.all()]); }
  find(attr: string, value?: string): El[] {
    return this.all().filter((node) => node.attrs.has(attr) && (value === undefined || node.attrs.get(attr) === value));
  }
}
class FakeDoc {
  activeElement: El | null = null;
  readonly body: El = new El('body', this);
  createElement(tag: string): El { return new El(tag, this); }
  createTextNode(text: string): El { const node = new El('#text', this); node.ownText = text; return node; }
}

const ALWAYS = 'Always allow: when its trigger runs, it may create tasks without asking.';
const GAINS: AiAutomationRecordStartsPreview = {
  automations: [{
    automation_id: 'dsh_desk', name: 'Front desk', kinds: ['task'], deeper: false,
    recipes: [
      { trigger_id: 'trg_follow', name: 'Follow up', kinds: ['task'], gained: 'starts',
        preapprovals: [{ id: 'pa_1', description: ALWAYS }, { id: 'pa_2', description: 'Always allow: it may add notes.' }] },
      { trigger_id: 'trg_log', name: 'Log it', kinds: ['task'], gained: 'starts', preapprovals: [] },
    ],
  }],
};

const settle = async (): Promise<void> => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

/** The connection behind the warning: each call recorded; the preview answered as given; a revoke as given. What D-432
 *  asks beside it (`dishes.conflicts`) is recorded by itself, in `asked`, and finds nothing unless given. */
const harness = (opts: {
  preview?: unknown | (() => Promise<unknown>);
  conflicts?: readonly AutomationConflicts[] | (() => Promise<unknown>);
  revoke?: (id: string) => Promise<unknown>;
  document?: boolean;
} = {}) => {
  const doc = new FakeDoc();
  const calls: Array<[string, unknown]> = [];
  const asked: unknown[] = [];
  const call = vi.fn(async (method: string, args?: unknown): Promise<unknown> => {
    if (method === 'dishes.conflicts') {
      asked.push(args);
      return typeof opts.conflicts === 'function' ? opts.conflicts() : { automations: opts.conflicts ?? [] };
    }
    calls.push([method, args]);
    if (method === 'ai_automation.record_starts.preview') {
      return typeof opts.preview === 'function' ? (opts.preview as () => Promise<unknown>)() : opts.preview ?? { automations: [] };
    }
    if (method === 'collection.contract.revokeTriggerPreapproval') {
      return opts.revoke !== undefined ? opts.revoke((args as { id: string }).id) : { revoked: true };
    }
    return { done: method };
  });
  const conn = withRecordStartsWarning({ call, other: 'kept' },
    () => (opts.document === false ? undefined : doc as unknown as Document));
  const dialog = (): El | undefined => doc.body.find(RECORD_STARTS_WARNING_ATTR)[0];
  /** The dialog a test expects open: a change that went on without it fails here, and says so. */
  const open = (): El => {
    expect(dialog(), 'the warning is open').toBeDefined();
    return dialog()!;
  };
  const action = (which: 'continue' | 'cancel'): El => open().find(RECORD_STARTS_ACTION_ATTR, which)[0]!;
  const methods = (): string[] => calls.map(([method]) => method);
  return { doc, call, conn, calls, asked, methods, dialog, open, action };
};

const refusal = async (promise: Promise<unknown>): Promise<{ code: string; message: string }> => {
  const error = await promise.then(() => undefined, (thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(RpcError);
  return { code: (error as RpcError).code, message: (error as RpcError).message };
};

describe('D-410 ruling 17 — which changes the warning stands before', () => {
  it('a change that can add a recipe: a dish made, or switched on or over or given settings; a rule made, switched on, changed or moved; '
    + 'an Always allow turned on; a recipe written or installed', () => {
    const may = (method: string, request: unknown): boolean => mayGainRecordStarts(method, request);
    expect([
      may('dishes.create', { recipe_id: 'r' }),
      may('dishes.update', { dish_id: 'd', enabled: true }),
      may('dishes.update', { dish_id: 'd', ai_automation: {} }),
      may('dishes.update', { dish_id: 'd', config_overlay: {} }),
      may('dishes.update', { dish_id: 'd', group_id: null }),
      may('triggers.create', { recipe_id: 'r' }),
      may('triggers.update', { trigger_id: 't', enabled: true }),
      may('triggers.update', { trigger_id: 't', pattern: 'data.work.task.item.created' }),
      may('triggers.update', { trigger_id: 't', on: 'task.created' }),
      may('triggers.update', { trigger_id: 't', dish_id: 'd' }),
      may('collection.contract.grantTriggerPreapproval', { trigger: { kind: 'event_trigger' } }),
      // Slice 2b: a rehearsal's reviewed activation of a rule; an ask answered "Always allow for this trigger".
      may('automation.rehearsal.activate', { target: { kind: 'trigger', id: 't' }, review_id: 'r' }),
      may('notification.submitAnswer', { ask_id: 'a', option_id: 'allow_trigger' }),
      // Slice 2c: a recipe saved in the Kitchen, or a reviewed release activated, whatever it changed.
      may('recipe.save', { recipe: { recipe_id: 'r' } }),
      may('recipe.release.activate', { recipe_id: 'r', expected_revision: 1, review_id: 'v', request_id: 'q' }),
      // Slice 2d: a recipe installed from Discover, a new one or a newer version; a reviewed dependency update applied.
      may('recipe.installBySlug', { slug: 'follow-up' }),
      may('packs.update.apply', { pack_slug: 'front-desk', expected_revision: 1, review_id: 'v', request_id: 'q' }),
      // A pack installed, by its manifest or from the marketplace.
      may('packs.install', { manifest: {} }),
      may('packs.installBySlug', { slug: 'front-desk' }),
    ]).toEqual(Array(19).fill(true));
    // Switched off, renamed, made off, switched back to today's rules, or something else altogether: nothing to
    // preview.
    expect([
      may('dishes.update', { dish_id: 'd', enabled: false }),
      may('dishes.update', { dish_id: 'd', name: 'Desk' }),
      may('dishes.update', { dish_id: 'd', main: true }),
      may('triggers.create', { recipe_id: 'r', enabled: false }),
      may('triggers.update', { trigger_id: 't', enabled: false }),
      may('dishes.update', { dish_id: 'd', ai_automation: { switched_over: false, grid: { preset: 'balanced' } } }),
      may('dishes.delete', { dish_id: 'd' }),
      may('triggers.list', undefined),
      // A schedule's or a timer's rehearsal runs on the clock; an ask approved once or denied turns nothing on; chat's
      // "Always allow" is a scheduled prompt's or the chat's own.
      may('automation.rehearsal.activate', { target: { kind: 'schedule', id: 's' }, review_id: 'r' }),
      may('automation.rehearsal.activate', { target: { kind: 'timer', id: 'd' }, review_id: 'r' }),
      may('notification.submitAnswer', { ask_id: 'a', option_id: 'approve' }),
      may('notification.submitAnswer', { ask_id: 'a', option_id: 'deny' }),
      may('chat.plan.approve', { plan_id: 'p', always_allow: true }),
      // A release's draft saved, tested or reviewed writes no recipe; nor does checking one.
      may('recipe.release.save', { recipe_id: 'r' }),
      may('recipe.release.prepare', { recipe_id: 'r' }),
      may('recipe.validate', { recipe: { recipe_id: 'r' } }),
    ]).toEqual(Array(16).fill(false));
  });

  it('every other call, and a change that cannot add one, goes at once with no preview', async () => {
    const h = harness({ preview: GAINS });
    const renamed = h.conn.call('dishes.update', { dish_id: 'd', name: 'Desk' });
    const listed = h.conn.call('triggers.list', undefined);
    const removed = h.conn.call('packs.uninstall', { slug: 'front-desk' });
    // Each is answered with no dialog: one that opened one would wait for the owner.
    await settle();
    expect(h.dialog()).toBeUndefined();
    expect(h.methods()).toEqual(['dishes.update', 'triggers.list', 'packs.uninstall']);
    expect([await renamed, await listed, await removed])
      .toEqual([{ done: 'dishes.update' }, { done: 'triggers.list' }, { done: 'packs.uninstall' }]);
    // The rest of the connection is kept as it was.
    expect((h.conn as unknown as { other: string }).other).toBe('kept');
  });
});

describe('D-410 ruling 17 — the preview, then the change', () => {
  it('a change that adds nothing goes after its preview, with no dialog; the preview is sent the change\'s own request', async () => {
    const h = harness();
    const request = { trigger_id: 'trg_follow', enabled: true };
    const pending = h.conn.call('triggers.update', request);
    await settle();
    expect(h.dialog()).toBeUndefined();
    expect(await pending).toEqual({ done: 'triggers.update' });
    expect(h.calls).toEqual([
      ['ai_automation.record_starts.preview', { method: 'triggers.update', request }], ['triggers.update', request],
    ]);
  });

  it('a server without the preview has no AI automation to warn of: the change goes', async () => {
    for (const error of [
      new RpcError('unknown_method', 'Unknown rpc method: ai_automation.record_starts.preview'),
      new RpcError('not_configured', 'rpc method "ai_automation.record_starts.preview" is not wired up on this server'),
    ]) {
      const h = harness({ preview: () => Promise.reject(error) });
      const pending = h.conn.call('dishes.update', { dish_id: 'd', enabled: true });
      await settle();
      expect(h.dialog(), error.code).toBeUndefined();
      expect(await pending).toEqual({ done: 'dishes.update' });
      expect(h.methods()).toEqual(['ai_automation.record_starts.preview', 'dishes.update']);
    }
    // With no document, there is no one to show it to.
    const none = harness({ preview: GAINS, document: false });
    expect(await none.conn.call('dishes.update', { dish_id: 'd', enabled: true })).toEqual({ done: 'dishes.update' });
    expect(none.methods()).toEqual(['dishes.update']);
  });

  it('a preview Recued could not read is said so, never taken as none; Continue still makes the change', async () => {
    for (const preview of [
      () => Promise.reject(new RpcError('not_configured', 'This server cannot read what a change would let its AI automations start.')),
      () => Promise.reject(new Error('The vault is locked.')),
      () => Promise.resolve({}),
      () => Promise.resolve(null),
    ]) {
      const h = harness({ preview });
      const pending = h.conn.call('dishes.update', { dish_id: 'd', enabled: true });
      await settle();
      expect(h.open().textContent).toContain('Recued could not check your recipes');
      expect(h.open().find(RECORD_STARTS_LINE_ATTR)).toEqual([]);
      expect(h.methods()).toEqual(['ai_automation.record_starts.preview']);
      h.action('continue').click();
      expect(await pending).toEqual({ done: 'dishes.update' });
      expect(h.methods()).toEqual(['ai_automation.record_starts.preview', 'dishes.update']);
      expect(h.dialog()).toBeUndefined();
    }
  });
});

describe('D-410 ruling 17 — the dialog', () => {
  it('names each recipe, and beside one that acts without asking both choices, its own setting chosen', async () => {
    const h = harness({ preview: GAINS });
    void h.conn.call('triggers.update', { trigger_id: 'trg_follow', enabled: true });
    await settle();
    const dialog = h.open();
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog.modal).toBe(true);
    expect(h.doc.activeElement?.tagName).toBe('H2');
    expect(h.doc.activeElement?.textContent).toBe('This lets an AI automation start your recipes');
    expect(dialog.find(RECORD_STARTS_LINE_ATTR).map((line) => line.getAttribute(RECORD_STARTS_LINE_ATTR)))
      .toEqual(['trg_follow', 'trg_log']);
    expect(dialog.find(RECORD_STARTS_LINE_ATTR, 'trg_follow')[0]!.textContent).toContain(
      `Tasks it makes will start “Follow up”, which acts without asking. ${ALWAYS}`);
    expect(dialog.find(RECORD_STARTS_LINE_ATTR, 'trg_log')[0]!.textContent)
      .toBe('Tasks it makes will start “Log it”, whose changes ask you.');
    // Only the recipe that acts without asking is offered the choice, named both ways, keeping as it is chosen.
    const sets = dialog.find(RECORD_STARTS_ASK_FIRST_ATTR);
    expect(sets.map((set) => set.getAttribute(RECORD_STARTS_ASK_FIRST_ATTR))).toEqual(['trg_follow']);
    expect(sets[0]!.getAttribute('aria-label')).toBe('What “Follow up” does with them');
    const radios = sets[0]!.all().filter((node) => node.tagName === 'INPUT');
    expect(radios.map((radio) => [radio.type, radio.value, radio.checked, radio.parent!.textContent]))
      .toEqual([['radio', 'keep', true, 'Keep acting without asking'], ['radio', 'ask', false, 'Ask me first']]);
    expect(new Set(radios.map((radio) => radio.name)).size).toBe(1);
    expect(dialog.textContent).toContain('Ask me first turns its Always allow off, as the Contracts page does.');
    expect(dialog.find(RECORD_STARTS_ERROR_ATTR)[0]!.hidden).toBe(true);
  });

  it('Continue, kept as it is: the change goes, and nothing is turned off', async () => {
    const h = harness({ preview: GAINS });
    const pending = h.conn.call('triggers.update', { trigger_id: 'trg_follow', enabled: true });
    await settle();
    expect(h.methods()).toEqual(['ai_automation.record_starts.preview']);
    h.action('continue').click();
    expect(await pending).toEqual({ done: 'triggers.update' });
    expect(h.methods()).toEqual(['ai_automation.record_starts.preview', 'triggers.update']);
    expect(h.dialog()).toBeUndefined();
  });

  it('Ask me first: each of the recipe\'s Always allows is turned off first, then the change goes', async () => {
    const h = harness({ preview: GAINS });
    const pending = h.conn.call('triggers.update', { trigger_id: 'trg_follow', enabled: true });
    await settle();
    h.open().find(RECORD_STARTS_ASK_FIRST_ATTR)[0]!.all().find((node) => node.value === 'ask')!.checked = true;
    h.action('continue').click();
    expect(await pending).toEqual({ done: 'triggers.update' });
    expect(h.calls).toEqual([
      ['ai_automation.record_starts.preview', { method: 'triggers.update', request: { trigger_id: 'trg_follow', enabled: true } }],
      ['collection.contract.revokeTriggerPreapproval', { id: 'pa_1' }],
      ['collection.contract.revokeTriggerPreapproval', { id: 'pa_2' }],
      ['triggers.update', { trigger_id: 'trg_follow', enabled: true }],
    ]);
  });

  it('an Always allow Recued could not turn off keeps the dialog open, says why, and sends nothing; it can be tried again', async () => {
    let fail = true;
    const h = harness({ preview: GAINS, revoke: async (id) => {
      if (fail && id === 'pa_2') throw new RpcError('not_found', 'That Always allow is no longer there.');
      return { revoked: true };
    } });
    const pending = h.conn.call('triggers.update', { trigger_id: 'trg_follow', enabled: true });
    await settle();
    h.open().find(RECORD_STARTS_ASK_FIRST_ATTR)[0]!.all().find((node) => node.value === 'ask')!.checked = true;
    h.action('continue').click();
    await settle();
    const error = h.open().find(RECORD_STARTS_ERROR_ATTR)[0]!;
    expect([error.hidden, error.getAttribute('role'), error.textContent]).toEqual([false, 'alert',
      'Recued could not turn its Always allow off, so nothing went on: That Always allow is no longer there.']);
    expect(h.methods().filter((method) => method === 'triggers.update')).toEqual([]);
    expect([h.action('continue').disabled, h.action('cancel').disabled]).toEqual([false, false]);
    fail = false;
    h.action('continue').click();
    expect(await pending).toEqual({ done: 'triggers.update' });
    expect(h.methods()).toEqual(['ai_automation.record_starts.preview', 'collection.contract.revokeTriggerPreapproval',
      'collection.contract.revokeTriggerPreapproval', 'collection.contract.revokeTriggerPreapproval',
      'collection.contract.revokeTriggerPreapproval', 'triggers.update']);
  });

  it('Cancel, or Esc: nothing is sent, nothing is turned off, and the call ends as the caller\'s own abort', async () => {
    for (const how of ['button', 'escape'] as const) {
      const h = harness({ preview: GAINS });
      const pending = h.conn.call('dishes.create', { recipe_id: 'follow-up' });
      await settle();
      h.open().find(RECORD_STARTS_ASK_FIRST_ATTR)[0]!.all().find((node) => node.value === 'ask')!.checked = true;
      if (how === 'button') h.action('cancel').click();
      else expect(h.open().fire('cancel')).toBe(true);
      expect(await refusal(pending)).toEqual({ code: 'aborted', message: 'Nothing was changed.' });
      expect(h.methods()).toEqual(['ai_automation.record_starts.preview']);
      expect(h.dialog()).toBeUndefined();
    }
  });

  it('while an Always allow is being turned off, Continue, Cancel and Esc do nothing more', async () => {
    let release!: () => void;
    const h = harness({ preview: GAINS, revoke: () => new Promise((resolve) => { release = () => resolve({ revoked: true }); }) });
    const pending = h.conn.call('triggers.update', { trigger_id: 'trg_follow', enabled: true });
    await settle();
    h.open().find(RECORD_STARTS_ASK_FIRST_ATTR)[0]!.all().find((node) => node.value === 'ask')!.checked = true;
    h.action('continue').click();
    await settle();
    expect([h.action('continue').disabled, h.action('cancel').disabled]).toEqual([true, true]);
    h.action('continue').fire('click');
    h.action('cancel').fire('click');
    expect(h.open().fire('cancel')).toBe(true);
    expect(h.dialog()).toBeDefined();
    release();
    await settle();
    release();
    expect(await pending).toEqual({ done: 'triggers.update' });
    expect(h.methods()).toEqual(['ai_automation.record_starts.preview', 'collection.contract.revokeTriggerPreapproval',
      'collection.contract.revokeTriggerPreapproval', 'triggers.update']);
  });
});

// The question before the marketplace's version replaces the owner's own recipe (`replace-own-recipes.test.ts`) has two ways
// to go on.
describe('the dialog with a second word to go on', () => {
  const opened = () => {
    const doc = new FakeDoc();
    const chosen = vi.fn();
    const answer = openRecordStartsWarning(doc as unknown as Document, { title: 'T', intro: 'I', blocks: [] },
      async () => undefined, 'Keep both', { words: 'Replace', chosen });
    const press = (words: string): void => doc.body.find(RECORD_STARTS_ACTION_ATTR).find((button) => button.textContent === words)!.click();
    return { doc, chosen, answer, press };
  };

  it('has it between Cancel and the first; pressed, it says so before it goes on', async () => {
    const h = opened();
    expect(h.doc.body.find(RECORD_STARTS_ACTION_ATTR).map((button) => button.textContent)).toEqual(['Cancel', 'Replace', 'Keep both']);
    h.press('Replace');
    expect(h.chosen).toHaveBeenCalledOnce();
    expect(await h.answer).toBe(true);
    expect(h.doc.body.find(RECORD_STARTS_WARNING_ATTR)).toEqual([]);
  });

  it.each([['Keep both', true], ['Cancel', false]] as const)('%s leaves it unsaid', async (words, goesOn) => {
    const h = opened();
    h.press(words);
    expect(await h.answer).toBe(goesOn);
    expect(h.chosen).not.toHaveBeenCalled();
  });
});

describe('D-432 — a change that would put an automation in the way of another', () => {
  const MEETS: AutomationConflicts[] = [{ dish_id: 'dsh_b', name: 'Track requests', conflicts: [
    { kind: 'made_twice', step_id: 'make', text: '“Emails to tasks” also makes a task from the same email.', others: [{ dish_id: 'dsh_a', name: 'Emails to tasks' }] },
    { kind: 'made_twice', step_id: 'again', text: '“Emails to tasks” also makes a task from the same email.', others: [{ dish_id: 'dsh_a', name: 'Emails to tasks' }] },
    { kind: 'same_field', step_id: 'set', text: '“Park deals” also sets the stage.', others: [{ dish_id: 'dsh_c', name: 'Park deals' }] },
  ] }];
  const words = (h: ReturnType<typeof harness>) => ({
    title: h.open().find('data-recued-record-starts-warning')[0]?.textContent ?? h.open().all().find((node) => node.tagName === 'H2')!.textContent,
    heads: h.open().all().filter((node) => node.tagName === 'H3').map((node) => node.textContent),
    lines: h.open().find(RECORD_STARTS_LINE_ATTR).map((node) => node.textContent),
  });

  it('asks the server only for a change that switches one on, or changes what starts it or what it does', () => {
    const asks: ReadonlyArray<readonly [string, unknown]> = [
      ['dishes.create', { recipe_id: 'r' }], ['dishes.update', { dish_id: 'd', enabled: true }], ['dishes.update', { dish_id: 'd', config_overlay: {} }],
      ['dishes.update', { dish_id: 'd', group_id: null }], ['dishes.update', { dish_id: 'd', connections: {} }], ['dishes.update', { dish_id: 'd', ai_automation: {} }],
      ['triggers.create', { recipe_id: 'r' }], ['triggers.update', { trigger_id: 't', enabled: true }], ['triggers.update', { trigger_id: 't', where: {} }],
      ['schedules.create', { recipe_id: 'r' }], ['schedules.update', { schedule_id: 's', enabled: true }], ['schedules.update', { schedule_id: 's', dish_id: 'd' }],
      ['auto_run.update', { dish_id: 'd', enabled: true }], ['automation.rehearsal.activate', { target: { kind: 'timer', id: 'd' } }],
    ];
    expect(asks.filter(([method, request]) => !mayMeetAnother(method, request))).toEqual([]);
    // Every method the server takes for it is asked about in some request.
    expect(new Set(asks.map(([method]) => method))).toEqual(new Set(AUTOMATION_CONFLICT_CHANGES));
    const goes: ReadonlyArray<readonly [string, unknown]> = [
      ['dishes.create', { recipe_id: 'r', enabled: false }], ['dishes.update', { dish_id: 'd', enabled: false }], ['dishes.update', { dish_id: 'd', name: 'New' }],
      ['triggers.create', { enabled: false }], ['triggers.update', { trigger_id: 't', enabled: false }], ['triggers.update', { trigger_id: 't', watch_interval_ms: 5 }],
      ['schedules.create', { enabled: false }], ['schedules.update', { schedule_id: 's', cron_expression: '0 9 * * *' }], ['auto_run.update', { dish_id: 'd', enabled: false }],
      ['dishes.delete', { dish_id: 'd' }], ['recipe.save', {}], ['dishes.list', {}],
    ];
    expect(goes.filter(([method, request]) => mayMeetAnother(method, request))).toEqual([]);
  });

  it('says it first, each line once, and Continue makes the change', async () => {
    const h = harness({ conflicts: MEETS });
    const request = { dish_id: 'dsh_b', enabled: true };
    const pending = h.conn.call('dishes.update', request);
    await settle();
    expect(words(h)).toEqual({
      title: expect.stringContaining('It can get in the way of another automation'), heads: ['“Track requests” and your other automations'],
      lines: ['“Emails to tasks” also makes a task from the same email.', '“Park deals” also sets the stage.'],
    });
    expect(h.open().textContent).toContain('You can go on. To keep them apart, change one of them first, or switch one off.');
    expect(h.asked).toEqual([{ change: { method: 'dishes.update', request } }]);
    expect(h.methods()).toEqual(['ai_automation.record_starts.preview']);
    h.action('continue').click();
    expect(await pending).toEqual({ done: 'dishes.update' });
    expect(h.calls.at(-1)).toEqual(['dishes.update', request]);
  });

  it('Cancel leaves everything as it was', async () => {
    const h = harness({ conflicts: MEETS });
    const pending = h.conn.call('schedules.create', { recipe_id: 'r' });
    await settle();
    h.action('cancel').click();
    expect(await refusal(pending)).toEqual({ code: 'aborted', message: 'Nothing was changed.' });
    expect(h.calls).toEqual([]);
  });

  it('stands in one dialog with what an AI automation\'s records would start', async () => {
    const h = harness({ preview: GAINS, conflicts: MEETS });
    const pending = h.conn.call('dishes.update', { dish_id: 'dsh_b', enabled: true });
    await settle();
    expect(h.doc.body.find(RECORD_STARTS_WARNING_ATTR)).toHaveLength(1);
    const { heads, lines } = words(h);
    expect(heads.at(-1)).toBe('“Track requests” and your other automations');
    expect(heads.length).toBeGreaterThan(1);
    expect(lines).toEqual(expect.arrayContaining(['“Park deals” also sets the stage.']));
    expect(h.open().textContent).not.toContain('It can get in the way of another automation');
    h.action('continue').click();
    expect(await pending).toEqual({ done: 'dishes.update' });
  });

  it('holds nothing back when it finds nothing, or cannot tell', async () => {
    for (const conflicts of [
      [], () => Promise.reject(new RpcError('unknown_method', 'Unknown rpc method: dishes.conflicts')), () => Promise.reject(new Error('The database is busy.')),
      () => Promise.resolve({}), () => Promise.resolve(null),
    ]) {
      const h = harness({ conflicts });
      const pending = h.conn.call('schedules.update', { schedule_id: 's', enabled: true });
      await settle();
      expect(h.dialog()).toBeUndefined();
      expect(await pending).toEqual({ done: 'schedules.update' });
      expect(h.asked).toHaveLength(1);
    }
    const alone = harness({ conflicts: MEETS, document: false });
    expect(await alone.conn.call('schedules.update', { schedule_id: 's', enabled: true })).toEqual({ done: 'schedules.update' });
    expect(alone.asked).toEqual([]);
  });
});
