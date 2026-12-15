/** D-410 slice 10 — "Waiting to go" in Today (§4.1, §17, §17.1): what an AI automation holds for its time, which goes
 *  unless the owner stops it, read from `ai_automation.waiting.list` and stopped through each one's notice. */
import { AI_AUTOMATION_NOTIFY_FIRST_OPTIONS, type AiAutomationWaitingItem, type AiAutomationWaitingList } from '@recued/contracts';
import { notifyFirstGoesLine } from '@recued/ui-shared/approval-card';
import { describe, expect, it, vi } from 'vitest';

import {
  createTodayWaitingToGo, todayWaitingLine, TODAY_WAITING_REFRESH, TODAY_WAITING_STOP, TODAY_WAITING_STOP_ALL,
  type TodayWaitingCallers,
} from '../waiting-to-go.js';

const NOW = 1_700_000_000_000;
const ATTR = 'data-act';
const NOT_YET = 'Not counting down yet: you are told first, then it goes unless you stop it';

const item = (over: Partial<AiAutomationWaitingItem> = {}): AiAutomationWaitingItem => ({
  hold_run_id: 'run-1', state: 'waiting', goes_at: NOW + 10 * 60_000, automation_id: 'dsh_desk', automation_name: 'Front desk',
  case_id: 'case-1', chat_session_id: 'chat-1', case_name: 'Ana asks about Saturday', what: 'Reply to an email',
  notice_ask_id: 'ask-1', ...over,
});

/** A section over hand-driven callers: each list read and each answer waits until the test settles it. */
const rig = (lists: Array<AiAutomationWaitingList | Error> = []) => {
  const changed = vi.fn();
  const answers: Array<{ args: { ask_id: string; option_id: string }; settle: (error?: Error) => void }> = [];
  // Not readonly here: a test can swap a reader for one it settles by hand.
  const callers: { list: TodayWaitingCallers['list']; answer: TodayWaitingCallers['answer'] } = {
    list: vi.fn(async () => {
      const next = lists.shift() ?? { items: [] };
      if (next instanceof Error) throw next;
      return next;
    }),
    answer: vi.fn((args: { ask_id: string; option_id: string }) => new Promise<unknown>((resolve, reject) => {
      answers.push({ args, settle: (error) => (error === undefined ? resolve({ ok: true }) : reject(error)) });
    })),
  };
  const section = createTodayWaitingToGo({ callers, now: () => NOW, changed });
  return { section, callers, changed, answers, html: () => section.render(ATTR) };
};

/** The buttons drawn, in order: their action, the notice they answer, and their label. */
const buttons = (html: string): Array<[string, string | null, string]> =>
  [...html.matchAll(/<button type="button"\s+data-act="([^"]+)"(?:\s+data-ask-id="([^"]*)")?[^>]*>([^<]*)<\/button>/gu)]
    .map((m) => [m[1]!, m[2] ?? null, m[3]!]);
const headings = (html: string): string[] => [...html.matchAll(/<h3>([^<]*)<\/h3>/gu)].map((m) => m[1]!);
const unknownMethod = () => Object.assign(new Error('Unknown rpc method: ai_automation.waiting.list'), { code: 'unknown_method' });

describe('D-410 slice 10 — where each call stands', () => {
  it('going now; when it goes once its notice is out; and not counting down before it is', () => {
    expect(todayWaitingLine(item({ state: 'going', notice_ask_id: undefined }), NOW)).toBe('Going now');
    expect(todayWaitingLine(item({ goes_at: undefined, notice_ask_id: undefined }), NOW)).toBe(NOT_YET);
    expect(todayWaitingLine(item(), NOW)).toBe(notifyFirstGoesLine(NOW + 10 * 60_000, NOW));
    expect(todayWaitingLine(item(), NOW)).toMatch(/^Goes at .+ unless you stop it$/u);
    expect(todayWaitingLine(item({ goes_at: undefined }), NOW)).toBe('Goes unless you stop it');
  });
});

describe('D-410 slice 10 — "Waiting to go" in Today', () => {
  it('shows nothing while nothing waits; each automation\'s calls under its name, with what each does, its case and '
    + 'when it goes, Stop where a notice is out, and Stop all where two or more wait', async () => {
    const t = rig([{
      items: [
        item(),
        item({ hold_run_id: 'run-2', case_id: 'case-2', chat_session_id: 'chat-2', case_name: undefined, what: 'Create a task',
          goes_at: undefined, notice_ask_id: undefined }),
        item({ hold_run_id: 'run-3', automation_id: 'dsh_sales', automation_name: undefined, case_id: 'case-3',
          chat_session_id: null, case_name: undefined, state: 'going', notice_ask_id: undefined }),
      ],
    }]);
    expect(t.html()).toBe('');
    expect(t.section.canClaimEmpty()).toBe(true);
    await t.section.load();
    expect(t.changed).toHaveBeenCalledTimes(1);
    expect(t.section.canClaimEmpty()).toBe(false);
    const html = t.html();
    expect(html).toContain('<h2 tabindex="-1" data-today-waiting-heading>Waiting to go</h2>');
    expect(headings(html)).toEqual(['Front desk', 'AI automation']);
    // Its case links its Chat; a case with no name is opened by that; one with no Chat is not linked.
    // Kept with the case's name, so the separator never starts a line.
    expect(html).toContain('<a href="#chat/session/chat-1">Ana asks about Saturday</a>&nbsp;· ');
    expect(html).toContain('<a href="#chat/session/chat-2">Open the case</a>&nbsp;· ');
    expect(html.match(/<a /gu)).toHaveLength(2);
    expect(html).toContain(notifyFirstGoesLine(NOW + 10 * 60_000, NOW));
    expect(html).toContain(NOT_YET);
    expect(html).toContain('<p class="today-meta">Going now</p>');
    // Stop all, through the notice that is out, stops both of Front desk's; the call going now has nothing to stop.
    expect(buttons(html)).toEqual([
      [TODAY_WAITING_STOP_ALL, 'ask-1', 'Stop all'],
      [TODAY_WAITING_STOP, 'ask-1', 'Stop'],
    ]);
    expect(html).toContain('aria-label="Stop: Reply to an email, Ana asks about Saturday"');
    expect(html).toContain('aria-label="Stop all: Front desk"');
    expect(html).not.toContain('aria-disabled');
  });

  it('Stop all only where two or more still wait and one has its notice out to answer through', async () => {
    const shown = async (items: AiAutomationWaitingItem[]) => {
      const t = rig([{ items }]);
      await t.section.load();
      return buttons(t.html());
    };
    // One waiting, one going: Stop only.
    expect(await shown([item(), item({ hold_run_id: 'run-2', state: 'going', notice_ask_id: undefined })]))
      .toEqual([[TODAY_WAITING_STOP, 'ask-1', 'Stop']]);
    // Two waiting, no notice out yet: nothing to answer through.
    expect(await shown([item({ notice_ask_id: undefined }), item({ hold_run_id: 'run-2', notice_ask_id: undefined })])).toEqual([]);
    // Two waiting, the second's notice out: Stop all answers it.
    expect(await shown([item({ notice_ask_id: undefined }), item({ hold_run_id: 'run-2', notice_ask_id: 'ask-2' })]))
      .toEqual([[TODAY_WAITING_STOP_ALL, 'ask-2', 'Stop all'], [TODAY_WAITING_STOP, 'ask-2', 'Stop']]);
    // Each automation's own: one each is no Stop all.
    expect(await shown([item(), item({ hold_run_id: 'run-2', automation_id: 'dsh_sales', notice_ask_id: 'ask-2' })]))
      .toEqual([[TODAY_WAITING_STOP, 'ask-1', 'Stop'], [TODAY_WAITING_STOP, 'ask-2', 'Stop']]);
  });

  it('shows the owner\'s words as text, and its Chat\'s id as an address', async () => {
    const t = rig([{
      items: [item({
        what: '<img src=x onerror=alert(1)>', case_name: 'Ana "the" <b>', automation_name: 'Desk & co',
        chat_session_id: "chat 1/'x'", notice_ask_id: 'ask"1',
      })],
    }]);
    await t.section.load();
    const html = t.html();
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('Ana &quot;the&quot; &lt;b&gt;');
    expect(html).toContain('<h3>Desk &amp; co</h3>');
    expect(html).toContain(`href="#chat/session/chat%201%2F&#39;x&#39;"`);
    expect(html).toContain('data-ask-id="ask&quot;1"');
  });

  it('Stop answers its notice with Stop, and Stop all with Stop all; while one is out the buttons wait and another '
    + 'press does nothing; once answered, the list is read again', async () => {
    const t = rig([{ items: [item(), item({ hold_run_id: 'run-2', notice_ask_id: 'ask-2' })] }, { items: [item({ hold_run_id: 'run-2', notice_ask_id: 'ask-2' })] }, { items: [] }]);
    await t.section.load();
    const stopping = t.section.stop('ask-1', false);
    expect(t.section.busy()).toBe(true);
    expect(t.html().match(/aria-disabled="true"/gu)).toHaveLength(3);
    // Another press while one is out does nothing.
    await t.section.stop('ask-2', true);
    expect(t.callers.answer).toHaveBeenCalledTimes(1);
    expect(t.answers[0]!.args).toEqual({ ask_id: 'ask-1', option_id: AI_AUTOMATION_NOTIFY_FIRST_OPTIONS[0].id });
    expect(t.answers[0]!.args.option_id).toBe('stop');
    t.answers[0]!.settle();
    await stopping;
    expect(t.section.busy()).toBe(false);
    expect(t.callers.list).toHaveBeenCalledTimes(2);
    expect(buttons(t.html())).toEqual([[TODAY_WAITING_STOP, 'ask-2', 'Stop']]);
    // Stop all.
    const all = t.section.stop('ask-2', true);
    expect(t.answers[1]!.args).toEqual({ ask_id: 'ask-2', option_id: 'stop_all' });
    t.answers[1]!.settle();
    await all;
    expect(t.html()).toBe('');
    expect(t.section.canClaimEmpty()).toBe(true);
  });

  it('a read running when Stop is pressed cannot paint what the Stop changed, whether it answers while the Stop is '
    + 'out or after the list is read again', async () => {
    // A read starts (a bus event, say), and is still out when the owner presses Stop. It answers while the Stop is
    // out, with a call that came meanwhile: it is not painted, and the read after the Stop says what stands.
    let releaseOld!: (list: AiAutomationWaitingList) => void;
    const t = rig([{ items: [item()] }]);
    await t.section.load();
    t.callers.list = vi.fn()
      .mockImplementationOnce(() => new Promise<AiAutomationWaitingList>((resolve) => { releaseOld = resolve; }))
      .mockImplementationOnce(async () => ({ items: [] }));
    const old = t.section.load();
    const stopping = t.section.stop('ask-1', false);
    const told = t.changed.mock.calls.length;
    releaseOld({ items: [item(), item({ hold_run_id: 'run-late', notice_ask_id: 'ask-late' })] });
    await old;
    expect(t.html()).not.toContain('run-late');
    expect(t.changed).toHaveBeenCalledTimes(told);
    t.answers[0]!.settle();
    await stopping;
    expect(t.html()).toBe('');
    // It answers last, after the list was read again, with the call the Stop stopped: it is not painted either.
    let releaseLast!: (list: AiAutomationWaitingList) => void;
    const u = rig([{ items: [item()] }]);
    await u.section.load();
    u.callers.list = vi.fn()
      .mockImplementationOnce(() => new Promise<AiAutomationWaitingList>((resolve) => { releaseLast = resolve; }))
      .mockImplementationOnce(async () => ({ items: [] }));
    const last = u.section.load();
    const stopped = u.section.stop('ask-1', false);
    u.answers[0]!.settle();
    await stopped;
    expect(u.html()).toBe('');
    releaseLast({ items: [item()] });
    await last;
    expect(u.html()).toBe('');
  });

  it('a Stop that got no reply says Recued did not confirm it, keeps what is listed, and reads nothing; read again, '
    + 'the list says what stands', async () => {
    const t = rig([{ items: [item()] }, { items: [] }]);
    await t.section.load();
    const stopping = t.section.stop('ask-1', false);
    t.answers[0]!.settle(new Error('The connection to Recued closed.'));
    await stopping;
    expect(t.callers.list).toHaveBeenCalledTimes(1);
    const html = t.html();
    expect(html).toMatch(/<p role="alert">Recued did not confirm the Stop\. [^<]+ <button type="button" data-act="today-waiting-refresh">Refresh<\/button><\/p>/u);
    expect(buttons(html)).toEqual([[TODAY_WAITING_REFRESH, null, 'Refresh'], [TODAY_WAITING_STOP, 'ask-1', 'Stop']]);
    expect(t.section.canClaimEmpty()).toBe(false);
    await t.section.load();
    expect(t.html()).toBe('');
    expect(t.section.canClaimEmpty()).toBe(true);
  });

  it('an older server, without the list, shows nothing and claims nothing; another failure shows, with Refresh, over '
    + 'what was read before', async () => {
    const older = rig([unknownMethod()]);
    await older.section.load();
    expect(older.html()).toBe('');
    expect(older.section.canClaimEmpty()).toBe(true);
    expect(older.changed).not.toHaveBeenCalled();
    // Listed, then refused as an older server: what was listed goes.
    const downgraded = rig([{ items: [item()] }, unknownMethod()]);
    await downgraded.section.load();
    await downgraded.section.load();
    expect(downgraded.html()).toBe('');
    expect(downgraded.changed).toHaveBeenCalledTimes(2);
    // Any other failure: said, with Refresh, over what was read before.
    const failing = rig([{ items: [item()] }, new Error('Recued is busy.')]);
    await failing.section.load();
    await failing.section.load();
    expect(failing.html()).toContain('<p role="alert">Recued is busy. <button type="button" data-act="today-waiting-refresh">Refresh</button></p>');
    expect(failing.html()).toContain('Reply to an email');
    expect(failing.section.canClaimEmpty()).toBe(false);
  });

  it('says more wait than are shown, when the list says so', async () => {
    const t = rig([{ items: [item()], more: true }, { items: [item()] }]);
    await t.section.load();
    expect(t.html()).toContain('More are waiting than are shown here. Each is in its case.');
    await t.section.load();
    expect(t.html()).not.toContain('More are waiting');
    expect(t.changed).toHaveBeenCalledTimes(2);
  });

  it('read again unchanged, tells nothing', async () => {
    const t = rig([{ items: [item()] }, { items: [item()] }]);
    await t.section.load();
    await t.section.load();
    expect(t.changed).toHaveBeenCalledTimes(1);
  });

  it('disposed, reads nothing, answers nothing, and tells nothing of a read still out', async () => {
    let release!: (list: AiAutomationWaitingList) => void;
    const t = rig();
    t.callers.list = vi.fn(() => new Promise<AiAutomationWaitingList>((resolve) => { release = resolve; }));
    const out = t.section.load();
    t.section.dispose();
    release({ items: [item()] });
    await out;
    await t.section.load();
    await t.section.stop('ask-1', false);
    expect(t.callers.list).toHaveBeenCalledTimes(1);
    expect(t.callers.answer).not.toHaveBeenCalled();
    expect(t.changed).not.toHaveBeenCalled();
    expect(t.html()).toBe('');
  });

  it('without callers, it is never there', async () => {
    const changed = vi.fn();
    const section = createTodayWaitingToGo({ now: () => NOW, changed });
    await section.load();
    await section.stop('ask-1', false);
    expect(section.render(ATTR)).toBe('');
    expect(section.canClaimEmpty()).toBe(true);
    expect(changed).not.toHaveBeenCalled();
  });
});
