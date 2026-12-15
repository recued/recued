/** D-410 slice 4a, part 2 — a case's Chat says whether its AI automation works it, and the owner takes it over or hands
 *  it back from there (ruling 15). The Chat page's own wiring is `__tests__/d-410-slice-4a-case-chat.test.ts`'s. */
import {
  aiAutomationPresetsRow, decideInsideAiAutomation, newCommentCaseLife,
  type ActionRank, type AiAutomationCaseAction, type AiAutomationCaseView, type AiAutomationTakeOverResult,
  type IncidentRank,
} from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';
import { formatClientDateTime } from '@recued/ui-shared';
import {
  CHAT_AI_CASE_ATTR, CHAT_AI_CASE_AUTOMATION_ATTR, CHAT_AI_CASE_BOOKING_ATTR, CHAT_AI_CASE_CONTROL_ATTR, CHAT_AI_CASE_FACTS_ATTR, CHAT_AI_CASE_ITEM_ATTR,
  CHAT_AI_CASE_MORE_ATTR, CHAT_AI_CASE_QUOTE_ATTR, CHAT_AI_CASE_SAID_ATTR, aiCaseBookingWords, aiCaseFacts, aiCaseFollowUpWords, aiCaseGoesAt, aiCaseWaiting, aiCaseWaitingWords,
  // D-410 slice 12b, its fourth part — an invoice's case's reminders.
  CHAT_AI_CASE_REMINDERS_ATTR, aiCaseReminderWords,
  // D-410 slice 12c, its fourth part — an errand's case.
  CHAT_AI_CASE_ERRAND_ATTR, aiCaseErrandWords,
  // D-410 slice 12e, its fifth part — a tenant's request and a rent case, and the owner's Done.
  CHAT_AI_CASE_RENT_ATTR, CHAT_AI_CASE_TENANT_ATTR, aiCaseRentWords, aiCaseTenantRequestWords, requestDoneWords,
  createAiAutomationCaseBar, handedBackWords, tookOverWords,
} from '../ai-automation-case-bar.js';

/** Enough DOM for a box of lines and buttons: tags, attributes, properties, children and clicks. */
interface FakeNode {
  tag: string; attrs: Record<string, string>; children: FakeNode[]; textContent: string; type?: string; className?: string;
  /** A `<details>`'s state, as the owner leaves it before its `toggle` (slice 4b). */
  open?: boolean;
  setAttribute(name: string, value: string): void; appendChild(child: FakeNode): FakeNode;
  addEventListener(type: string, listener: () => void): void; click(): void; fire(type: string): void;
}
const node = (tag: string): FakeNode => {
  let own = '';
  const listeners = new Map<string, Array<() => void>>();
  const self: FakeNode = {
    tag, attrs: {}, children: [],
    get textContent() { return own + self.children.map((child) => child.textContent).join(''); },
    set textContent(value: string) { own = value; self.children = []; },
    setAttribute: (name, value) => { self.attrs[name] = value; },
    appendChild: (child) => { self.children.push(child); return child; },
    addEventListener: (type, listener) => { listeners.set(type, [...(listeners.get(type) ?? []), listener]); },
    click: () => { for (const listener of listeners.get('click') ?? []) listener(); },
    fire: (type) => { for (const listener of listeners.get(type) ?? []) listener(); },
  };
  return self;
};
const doc = { createElement: (tag: string) => node(tag) } as unknown as Document;
const all = (box: FakeNode): FakeNode[] => [box, ...box.children.flatMap(all)];
const controls = (box: FakeNode): FakeNode[] => all(box).filter((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR] !== undefined);
const control = (box: FakeNode, name: string): FakeNode => {
  const found = controls(box).find((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR] === name);
  if (found === undefined) throw new Error(`no ${name} control`);
  return found;
};
const said = (box: FakeNode): string | undefined =>
  all(box).find((item) => item.attrs[CHAT_AI_CASE_SAID_ATTR] !== undefined)?.textContent;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const ask = (id: string, outcome?: AiAutomationCaseAction['outcome']): AiAutomationCaseAction => ({
  action_id: id, tool_name: 'mail_reply', turn_id: 't', decision: 'ask', decided_at: 1, ...(outcome !== undefined ? { outcome } : {}),
});
const view = (over: { handed_over?: boolean; closed?: boolean; actions?: AiAutomationCaseAction[]; case_id?: string } = {}): AiAutomationCaseView => ({
  case_id: over.case_id ?? 'case_1', automation_id: 'dsh_desk', chat_session_id: 'chat', rank: 'normal',
  life: { playbook: 'support', state: 'open', closed: over.closed ?? false, handed_over: over.handed_over ?? false, reopened: 0 },
  variables: {}, actions: over.actions ?? [], created_at: 1, updated_at: 2,
});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const rig = (read: (sessionId: string) => Promise<AiAutomationCaseView | null>) => {
  const repaint = vi.fn();
  const takeOver = vi.fn<(caseId: string) => Promise<AiAutomationTakeOverResult>>();
  const handBack = vi.fn<(caseId: string) => Promise<{ case: AiAutomationCaseView; working_newest: boolean }>>();
  const readSpy = vi.fn(read);
  const bar = createAiAutomationCaseBar({ read: readSpy, takeOver, handBack, repaint });
  const box = (sessionId = 'chat') => bar.build(doc, sessionId) as unknown as FakeNode | null;
  return { bar, repaint, takeOver, handBack, read: readSpy, box };
};

describe('D-410 slice 4a — a case\'s Chat: its AI automation, Take over and Hand back (ruling 15)', () => {
  it('links to the original message in the confirmed Discord server and channel', async () => {
    const discord = { guild_id: '1350000000000000001', bot_id: '1350000000000000002', channel_id: '1397654321012345678' };
    const thread_id = '1497654321012345678';
    const life = newCommentCaseLife('bakery', { thread_id, discord }, { name: 'Ana', channel_id: '1350000000000000003' }, 1)!;
    const h = rig(async () => ({ ...view(), life }));
    h.bar.refresh('chat');
    await settle();
    expect(all(h.box()!).find(el => el.attrs.target === '_blank')?.attrs.href)
      .toBe(`https://discord.com/channels/${discord.guild_id}/${discord.channel_id}/${thread_id}`);
  });

  it('shows the latest unanswered follow-up even when a posted reply is last, and clears it on refresh', async () => {
    const life = newCommentCaseLife('bakery', { thread_id: 'Ugx1', video_id: 'bread' }, { name: 'Ana' }, 1)!;
    let current: AiAutomationCaseView = { ...view(), life, comments: [
      { by: 'commenter', name: 'Ana', text: 'Sunday?', at: 10 },
      { by: 'commenter', name: 'Ben', text: 'Monday?', at: 10, unanswered_id: 'Ugx1.z' },
      { by: 'commenter', name: 'Jo', text: 'Can I collect <after> 4?', at: 10, unanswered_id: 'Ugx1.a' },
      { by: 'owner', text: 'Sundays until 4.', at: 12 },
    ] };
    const h = rig(async () => current);
    h.bar.refresh('chat');
    await settle();
    const summary = () => all(h.box()!).find(el => el.attrs[CHAT_AI_CASE_MORE_ATTR] === 'comments')!.textContent;
    const link = () => all(h.box()!).find(el => el.attrs.target === '_blank')!;
    expect(summary()).toContain('2 unanswered');
    expect(summary()).toContain('Jo');
    expect(summary()).toContain('Can I collect <after> 4?');
    expect(link().attrs).toMatchObject({ href: 'https://www.youtube.com/watch?v=bread&lc=Ugx1.a', rel: 'noopener noreferrer' });
    const rows = all(h.box()!).filter(el => el.tag === 'dt' && el.textContent.includes('Unanswered'));
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('Ben');
    expect(rows[1]!.textContent).toContain('Jo');
    expect(rows.map(row => all(row).find(el => el.tag === 'a')?.attrs.href)).toEqual([
      'https://www.youtube.com/watch?v=bread&lc=Ugx1.z', 'https://www.youtube.com/watch?v=bread&lc=Ugx1.a',
    ]);
    current = { ...current, life: { ...life, state: 'answered' }, comments: [
      { by: 'commenter', name: 'Jo', text: 'Can I collect <after> 4?', at: 10 },
      { by: 'owner', text: 'Yes.', at: 14 },
    ] };
    h.bar.changed({ case_id: current.case_id, chat_session_id: 'chat' });
    await settle();
    expect(summary()).not.toMatch(/unanswered|collect/i);
    expect(link().attrs.href).toBe('https://www.youtube.com/watch?v=bread&lc=Ugx1');
  });

  it('opens the unanswered Discord message in the confirmed channel, including during takeover', async () => {
    const discord = { guild_id: '1350000000000000001', bot_id: '1350000000000000002', channel_id: '1397654321012345678' };
    const thread_id = '1497654321012345678';
    const life = newCommentCaseLife('bakery', { thread_id, discord }, { name: 'Ana', channel_id: '1350000000000000003' }, 1)!;
    let target = '1497654321012345679';
    const h = rig(async () => ({ ...view(), life: { ...life, handed_over: true }, comments: [
      { by: 'commenter', name: 'Ana', text: 'Even Sundays?', at: 12, unanswered_id: target },
    ] }));
    const path = () => all(h.box()!).find(el => el.attrs.target === '_blank')?.attrs.href;
    h.bar.refresh('chat');
    await settle();
    expect(path()).toBe(`https://discord.com/channels/${discord.guild_id}/${discord.channel_id}/${target}`);
    target = '../outside';
    h.bar.refresh('chat');
    await settle();
    expect(path()).toBe(`https://discord.com/channels/${discord.guild_id}/${discord.channel_id}/${thread_id}`);
  });

  it('keeps the YouTube thread and its link with the owner while they hold the case', async () => {
    const life = newCommentCaseLife('bakery', { thread_id: 'Ugx_1-2', video_id: 'bread' }, { name: 'Ana' }, 1)!;
    const thread = { ...view(), life: { ...life, handed_over: true }, comments: [
      { by: 'commenter' as const, name: 'Ana', text: '<img> Is it open?', at: 10 },
      { by: 'owner' as const, text: 'Yes, on Sunday.', at: 12 },
    ] };
    const h = rig(async () => thread);
    h.bar.refresh('chat');
    await settle();
    const box = h.box()!;
    expect(box.textContent).toContain('You have this thread');
    expect(box.textContent).not.toContain('email');
    expect(box.textContent).toContain('<img> Is it open?');
    expect(all(box).find((el) => el.attrs[CHAT_AI_CASE_MORE_ATTR] === 'comments')?.textContent).toContain('bakery');
    expect(all(box).find((el) => el.attrs.target === '_blank')?.attrs.href)
      .toBe('https://www.youtube.com/watch?v=bread&lc=Ugx_1-2');
    expect(handedBackWords({ case: thread, working_newest: true })).toContain('newest unanswered comment');
  });

  it('says an AI automation works the case; Take over withdraws what waits and says what became of it', async () => {
    const h = rig(async () => view());
    h.bar.refresh('chat');
    // The read has not answered: nothing shows, and nothing repaints while the Chat renders.
    expect(h.box()).toBeNull();
    expect(h.repaint).not.toHaveBeenCalled();
    await settle();
    expect(h.repaint).toHaveBeenCalledTimes(1);
    const box = h.box()!;
    expect(box.attrs[CHAT_AI_CASE_ATTR]).toBe('working');
    expect(box.children[0]!.textContent).toBe('An AI automation works this case.');
    expect(controls(box).map((item) => [item.attrs[CHAT_AI_CASE_CONTROL_ATTR], item.textContent])).toEqual([['take-over', 'Take over']]);
    expect(box.textContent).toContain('Withdraws what waits in the case; a reply stays here as a draft.');

    const answer = deferred<AiAutomationTakeOverResult>();
    h.takeOver.mockReturnValue(answer.promise);
    control(box, 'take-over').click();
    expect(h.takeOver).toHaveBeenCalledWith('case_1');
    const waiting = h.box()!;
    expect(control(waiting, 'take-over').textContent).toBe('Taking over…');
    expect(control(waiting, 'take-over').attrs['aria-disabled']).toBe('true');
    // Pressed again while it runs: nothing more is sent, from the old bar or the new.
    control(box, 'take-over').click();
    control(waiting, 'take-over').click();
    expect(h.takeOver).toHaveBeenCalledTimes(1);

    answer.resolve({ case: view({ handed_over: true }), withdrawn: 2, drafts: 1, dropped: 1 });
    await settle();
    const after = h.box()!;
    expect(after.attrs[CHAT_AI_CASE_ATTR]).toBe('yours');
    expect(after.children[0]!.textContent).toBe('This case is yours: its AI automation only drafts here, and you send.');
    expect(controls(after).map((item) => [item.attrs[CHAT_AI_CASE_CONTROL_ATTR], item.attrs['aria-disabled']]))
      .toEqual([['hand-back', 'false']]);
    expect(said(after)).toBe('Taken over: 2 asks withdrawn, and the reply among them is kept in this Chat as a draft. '
      + '1 email it had not worked yet is yours to answer.');
  });

  it('a case already the owner\'s: Hand back, and Withdraw for the asks of it still waiting', async () => {
    const waiting = [ask('a1'), ask('a2'), ask('a3', 'approved'), { ...ask('r1'), decision: 'run' as const, outcome: 'auto' as const }];
    const h = rig(async () => view({ handed_over: true, actions: waiting }));
    h.bar.refresh('chat'); await settle();
    const box = h.box()!;
    expect(controls(box).map((item) => [item.attrs[CHAT_AI_CASE_CONTROL_ATTR], item.textContent]))
      .toEqual([['hand-back', 'Hand back'], ['withdraw', 'Withdraw them']]);
    expect(box.textContent).toContain('It then works the customer\'s newest unanswered email.');
    expect(box.textContent).toContain('2 asks it made still wait for your answer; withdrawn, any reply among them stays here as a draft.');

    h.takeOver.mockResolvedValue({ case: view({ handed_over: true, actions: [ask('a1', 'withdrawn'), ask('a2', 'withdrawn')] }), withdrawn: 2, drafts: 2, dropped: 0 });
    control(box, 'withdraw').click();
    await settle();
    expect(h.takeOver).toHaveBeenCalledWith('case_1');
    expect(said(h.box()!)).toBe('Done: 2 asks withdrawn, and the 2 replies among them are kept in this Chat as drafts.');
    // Nothing waits any more: only Hand back is left.
    expect(controls(h.box()!).map((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR])).toEqual(['hand-back']);

    h.handBack.mockResolvedValue({ case: view(), working_newest: true });
    control(h.box()!, 'hand-back').click();
    await settle();
    expect(h.handBack).toHaveBeenCalledWith('case_1');
    expect(said(h.box()!)).toBe('Handed back: it is working the customer\'s newest email.');
    expect(controls(h.box()!).map((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR])).toEqual(['take-over']);
  });

  it('names one waiting ask as one, and says "or more" when the log it read is full', async () => {
    const one = rig(async () => view({ handed_over: true, actions: [ask('a1')] }));
    one.bar.refresh('chat'); await settle();
    expect(control(one.box()!, 'withdraw').textContent).toBe('Withdraw it');
    expect(one.box()!.textContent).toContain('1 ask it made still waits for your answer; withdrawn, a reply stays here as a draft.');

    const full = [ask('a1'), ...Array.from({ length: 49 }, (_, i) => ask(`d${String(i)}`, 'denied'))];
    const many = rig(async () => view({ handed_over: true, actions: full }));
    many.bar.refresh('chat'); await settle();
    expect(control(many.box()!, 'withdraw').textContent).toBe('Withdraw them');
    expect(many.box()!.textContent).toContain('1 or more asks it made still wait for your answer');
  });

  it('says what each control did, closed cases and nothing waiting included', () => {
    expect(tookOverWords({ withdrawn: 0, drafts: 0, dropped: 0 }, false)).toBe('Taken over. Nothing was waiting.');
    expect(tookOverWords({ withdrawn: 0, drafts: 0, dropped: 0 }, true)).toBe('Nothing was waiting any more.');
    expect(tookOverWords({ withdrawn: 1, drafts: 0, dropped: 2 }, false))
      .toBe('Taken over: 1 ask withdrawn. 2 emails it had not worked yet are yours to answer.');
    // In the case's Chat it is this Chat; from an ask in Approvals or the tray, its Chat (D-410 slice 4a, part 2).
    expect(tookOverWords({ withdrawn: 2, drafts: 1, dropped: 0 }, false))
      .toBe('Taken over: 2 asks withdrawn, and the reply among them is kept in this Chat as a draft.');
    expect(tookOverWords({ withdrawn: 3, drafts: 2, dropped: 1 }, true, 'its Chat'))
      .toBe('Done: 3 asks withdrawn, and the 2 replies among them are kept in its Chat as drafts. '
        + '1 email it had not worked yet is yours to answer.');
    expect(handedBackWords({ case: view({ closed: true }), working_newest: false }))
      .toBe('Handed back. It works the customer\'s next email, which opens the case again.');
    expect(handedBackWords({ case: view(), working_newest: false })).toBe('Handed back: it works the customer\'s next email.');
  });

  it('says a case is closed, whoever holds it', async () => {
    const h = rig(async () => view({ handed_over: true, closed: true }));
    h.bar.refresh('chat'); await settle();
    expect(h.box()!.children[0]!.textContent).toBe('This case is yours: its AI automation only drafts here, and you send. '
      + 'It is closed: the customer\'s next email opens it again.');
  });

  it('shows nothing for a Chat that is no case or for an answer it cannot read, never another Chat\'s case, and stops asking a server without the call', async () => {
    const h = rig(async (sessionId) => {
      if (sessionId === 'old') throw Object.assign(new Error('Unknown rpc method: ai_automation.case.get'), { code: 'unknown_method' });
      if (sessionId === 'odd') return { case_id: 'case_1' } as unknown as AiAutomationCaseView;
      return sessionId === 'chat' ? view() : null;
    });
    h.bar.refresh('plain'); await settle();
    expect(h.box('plain')).toBeNull();
    h.bar.refresh('odd'); await settle();
    expect(h.box('odd')).toBeNull();
    h.bar.refresh('chat'); await settle();
    expect(h.box('chat')).not.toBeNull();
    expect(h.box('other')).toBeNull();
    h.bar.refresh('old'); await settle();
    h.bar.refresh('chat'); await settle();
    expect(h.read.mock.calls.map(([sessionId]) => sessionId)).toEqual(['plain', 'odd', 'chat', 'old']);
    expect(h.box('chat')).toBeNull();
  });

  it('a failed read keeps what is shown; a refused control says why and can be pressed again', async () => {
    let fail = false;
    const h = rig(async () => {
      if (fail) throw new Error('The connection to your server dropped.');
      return view();
    });
    h.bar.refresh('chat'); await settle();
    fail = true;
    h.bar.changed({ case_id: 'case_1' }); await settle();
    expect(h.read).toHaveBeenCalledTimes(2);
    expect(h.box()).not.toBeNull();

    h.takeOver.mockRejectedValueOnce(Object.assign(new Error('That case is no longer there.'), { code: 'not_found' }));
    control(h.box()!, 'take-over').click();
    await settle();
    expect(said(h.box()!)).toBe('Could not take it over: That case is no longer there.');
    expect(control(h.box()!, 'take-over').attrs['aria-disabled']).toBe('false');
    h.takeOver.mockResolvedValueOnce({ case: view({ handed_over: true }), withdrawn: 0, drafts: 0, dropped: 0 });
    control(h.box()!, 'take-over').click();
    await settle();
    expect(h.takeOver).toHaveBeenCalledTimes(2);
    expect(said(h.box()!)).toBe('Taken over. Nothing was waiting.');

    h.handBack.mockRejectedValueOnce(Object.assign(new Error('Unknown rpc method: ai_automation.case.hand_back'), { code: 'unknown_method' }));
    control(h.box()!, 'hand-back').click();
    await settle();
    expect(said(h.box()!)).toBe('Could not hand it back: This needs a newer Recued server. Update your server, then try again.');
  });

  it('reads again when the server says this Chat\'s case changed, by its Chat or by the case, and for no other', async () => {
    const h = rig(async () => view());
    h.bar.refresh('chat'); await settle();
    h.bar.changed({ case_id: 'case_2', chat_session_id: 'other' });
    expect(h.read).toHaveBeenCalledTimes(1);
    h.bar.changed({ case_id: 'case_1' });
    expect(h.read).toHaveBeenCalledTimes(2);
    // A Chat that becomes a case: the event names it.
    h.bar.changed({ case_id: 'case_9', chat_session_id: 'chat' });
    expect(h.read).toHaveBeenCalledTimes(3);
    expect(h.read.mock.calls.every(([sessionId]) => sessionId === 'chat')).toBe(true);
    // With no Chat open, nothing is read.
    h.bar.refresh(null);
    h.bar.changed({ case_id: 'case_1', chat_session_id: 'chat' });
    expect(h.read).toHaveBeenCalledTimes(3);
  });

  it('what a control did is said until the case changes again, and not when its own change is read back', async () => {
    let current = view();
    const h = rig(async () => current);
    h.bar.refresh('chat'); await settle();
    current = view({ handed_over: true });
    h.takeOver.mockResolvedValue({ case: current, withdrawn: 2, drafts: 0, dropped: 0 });
    control(h.box()!, 'take-over').click();
    await settle();
    // The take-over's own change, said on the bus and read back: the same case, so what it did still shows.
    h.bar.changed({ case_id: 'case_1' }); await settle();
    expect(said(h.box()!)).toBe('Taken over: 2 asks withdrawn.');
    // The server then changes the case again: what the take-over said no longer holds.
    current = view({ handed_over: true, actions: [ask('n1')] });
    h.bar.changed({ case_id: 'case_1' }); await settle();
    expect(said(h.box()!)).toBeUndefined();
    expect(controls(h.box()!).map((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR])).toEqual(['hand-back', 'withdraw']);
  });

  it('drops an answer for a Chat no longer open, and shows what a control did only in its own Chat', async () => {
    const slow = deferred<AiAutomationCaseView | null>();
    const h = rig(async (sessionId) => sessionId === 'a' ? slow.promise : view({ case_id: 'case_b' }));
    h.bar.refresh('a');
    h.bar.refresh('b'); await settle();
    slow.resolve(view({ case_id: 'case_a' })); await settle();
    expect(h.box('a')).toBeNull();
    expect(h.box('b')).not.toBeNull();

    const answer = deferred<AiAutomationTakeOverResult>();
    h.takeOver.mockReturnValue(answer.promise);
    control(h.box('b')!, 'take-over').click();
    h.bar.refresh('c'); await settle();
    answer.resolve({ case: view({ case_id: 'case_b', handed_over: true }), withdrawn: 1, drafts: 0, dropped: 0 });
    await settle();
    // The Chat now open shows nothing of it, nor its case; Chat b, open again, shows its case as it now reads.
    expect(h.box('c')).not.toBeNull();
    expect(said(h.box('c')!)).toBeUndefined();
    expect(h.box('c')!.attrs[CHAT_AI_CASE_ATTR]).toBe('working');
    h.bar.refresh('b'); await settle();
    expect(said(h.box('b')!)).toBeUndefined();
  });

  it('a bar the Chat let go of draws nothing more', async () => {
    const slow = deferred<AiAutomationCaseView | null>();
    const h = rig(() => slow.promise);
    h.bar.refresh('chat');
    h.bar.dispose();
    slow.resolve(view()); await settle();
    expect(h.repaint).not.toHaveBeenCalled();
  });

  it('a read that started before the control answered does not undo what the control did', async () => {
    const reads: Array<ReturnType<typeof deferred<AiAutomationCaseView | null>>> = [];
    const h = rig(async () => {
      const next = deferred<AiAutomationCaseView | null>();
      reads.push(next);
      return next.promise;
    });
    h.bar.refresh('chat');
    reads[0]!.resolve(view()); await settle();
    h.takeOver.mockResolvedValue({ case: view({ handed_over: true }), withdrawn: 0, drafts: 0, dropped: 0 });
    // The case changed (the take-over itself, said on the bus) while the call is out: a read starts.
    control(h.box()!, 'take-over').click();
    h.bar.changed({ case_id: 'case_1' });
    await settle();
    reads[1]!.resolve(view()); await settle();
    expect(h.box()!.attrs[CHAT_AI_CASE_ATTR]).toBe('yours');
  });
});

describe('D-410 slice 4b — the rest of a case\'s header, and its items (§7, §17.1, §17.2)', () => {
  const decided = (incident: IncidentRank, action: ActionRank, rehearsal = true) => decideInsideAiAutomation({
    automationId: 'dsh_desk', grid: { preset: 'balanced' }, incident, action, actionBecause: 'a reply goes out', rehearsal,
  });
  const facts = (box: FakeNode): FakeNode => all(box).find((item) => item.attrs[CHAT_AI_CASE_FACTS_ATTR] !== undefined)!;
  /** One of the header's two lists, by the name on its summary. */
  const list = (box: FakeNode, name: string): FakeNode | undefined =>
    all(box).find((item) => item.tag === 'details' && item.children[0]?.attrs[CHAT_AI_CASE_MORE_ATTR] === name);
  const items = (host: FakeNode): FakeNode[] => all(host).filter((item) => item.attrs[CHAT_AI_CASE_ITEM_ATTR] !== undefined);
  const pairs = (host: FakeNode): string[][] => all(host)
    .filter((item) => item.tag === 'div' && item.children[0]?.tag === 'dt')
    .map((row) => [row.children[0]!.textContent, row.children[1]!.textContent]);
  const shown = async (value: AiAutomationCaseView): Promise<FakeNode> => {
    const h = rig(async () => value);
    h.bar.refresh('chat');
    await settle();
    return h.box()!;
  };

  it('names its rank, playbook and state, and links its automation\'s own page, named or not', async () => {
    const named = facts(await shown({
      ...view(), rank: 'important', automation_name: 'Front desk',
      life: { playbook: 'support', state: 'needs_info', closed: false, handed_over: false, reopened: 0 },
    }));
    expect(named.textContent).toBe('Important support case · Waiting on the customer · Automation: Front desk');
    const link = all(named).find((item) => item.attrs[CHAT_AI_CASE_AUTOMATION_ATTR] !== undefined)!;
    expect(link.tag).toBe('a');
    expect(link.attrs).toMatchObject({ [CHAT_AI_CASE_AUTOMATION_ATTR]: 'dsh_desk', href: '#automation/dishes/dsh_desk' });
    expect(facts(await shown(view())).textContent).toBe('Normal support case · Open · Its automation');
  });

  it('D-410 part 5a: a sales case in sales\' words; a playbook this app does not know says nothing of it', async () => {
    const lead = { playbook: 'sales', state: 'qualified', closed: false, handed_over: false, reopened: 0 } as const;
    expect(facts(await shown({ ...view(), life: lead })).textContent).toBe('Normal sales case · A lead · Its automation');
    // A state of another playbook is not read in this one's words.
    expect(facts(await shown({ ...view(), life: { ...lead, state: 'needs_info' } as never })).textContent)
      .toBe('Normal sales case · Its automation');
    // A newer server's playbook: no kind, no state, and nothing thrown.
    expect(facts(await shown({ ...view(), life: { ...lead, playbook: 'bookings', state: 'booked' } as never })).textContent)
      .toBe('Normal case · Its automation');
  });

  it('D-410 part 5c: a booking case in booking\'s words', async () => {
    const asking = { playbook: 'booking', state: 'requested', closed: false, handed_over: false, reopened: 0 } as const;
    expect(facts(await shown({ ...view(), life: asking })).textContent).toBe('Normal booking case · Asking for a time · Its automation');
    expect(facts(await shown({ ...view(), life: { ...asking, state: 'escalated', handed_over: true } })).textContent)
      .toBe('Normal booking case · Escalated to you · Its automation');
  });

  it('D-410 part 5c, step 4c: a booking case says the booking it keeps, and a call that waits for the owner\'s answer', () => {
    const when = (at: number): string => `@${String(at)}`;
    const asking = { playbook: 'booking', state: 'requested', closed: false, handed_over: false, reopened: 0 } as const;
    const kept = { app: 'calcom', id: 'uid-1', start: 1_000 } as const;
    expect(aiCaseBookingWords({ life: asking }, when)).toBe('');
    expect(aiCaseBookingWords({ life: { ...asking, state: 'booked', booking: kept } }, when)).toBe('Its booking: @1000, at Cal.com.');
    expect(aiCaseBookingWords({ life: { ...asking, booking_run: { run_id: 'r', action: 'book', app: 'acuity', start: 2_000 } } }, when))
      .toBe('Booking @2000, at Acuity Scheduling, waits for your answer.');
    expect(aiCaseBookingWords({ life: { ...asking, state: 'booked', booking: kept,
      booking_run: { run_id: 'r', action: 'move', app: 'calcom', start: 3_000 } } }, when))
      .toBe('Its booking: @1000, at Cal.com. Moving its booking to @3000, at Cal.com, waits for your answer.');
    expect(aiCaseBookingWords({ life: { ...asking, state: 'booked', booking: kept,
      booking_run: { run_id: 'r', action: 'cancel', app: 'calcom' } } }, when))
      .toBe('Its booking: @1000, at Cal.com. Cancelling its booking at Cal.com waits for your answer.');
    // A run that names no time says none; an app this app does not know is "its app"; a support case says nothing.
    expect(aiCaseBookingWords({ life: { ...asking, booking_run: { run_id: 'r', action: 'book', app: 'calendly' } } }, when))
      .toBe('A booking at Calendly waits for your answer.');
    expect(aiCaseBookingWords({ life: { ...asking, booking: { ...kept, app: 'setmore' } } as never }, when))
      .toBe('Its booking: @1000, at its app.');
    expect(aiCaseBookingWords({ life: view().life }, when)).toBe('');
  });

  it('keeps the hiring decision with the owner and the interview visible after handover', async () => {
    const box = await shown({ ...view(), rank: 'important', life: { playbook: 'hiring', tracker: 'greenhouse',
      state: 'escalated', closed: false, handed_over: true, reopened: 0,
      booking: { app: 'calcom', id: 'uid-1', start: Date.UTC(2026, 11, 10, 14) } } });
    const interview = box.children.find((child) => child.attrs[CHAT_AI_CASE_BOOKING_ATTR] !== undefined)!;
    expect(interview.textContent).toContain('Greenhouse candidate');
    expect(interview.textContent).toContain('Interview at Cal.com');
    expect(facts(box).textContent).toContain('With you');
    expect(box.textContent).toContain('This candidate needs your reply.');
  });

  it('D-410 part 5c, step 4c: the header shows it under its facts, its time with its weekday; no line where there is none', async () => {
    const start = Date.UTC(2026, 11, 10, 14);
    const box = await shown({ ...view(), life: { playbook: 'booking', state: 'booked', closed: false, handed_over: false, reopened: 0,
      booking: { app: 'calcom', id: 'uid-1', start } } });
    const lines = box.children.map((child) => child.attrs);
    const at = lines.findIndex((attrs) => attrs[CHAT_AI_CASE_BOOKING_ATTR] !== undefined);
    expect(at).toBe(lines.findIndex((attrs) => attrs[CHAT_AI_CASE_FACTS_ATTR] !== undefined) + 1);
    expect(box.children[at]!.tag).toBe('p');
    expect(box.children[at]!.textContent)
      .toBe(`Its booking: ${formatClientDateTime(start, { includeSeconds: false, includeWeekday: true })}, at Cal.com.`);
    expect(all(await shown(view())).some((item) => item.attrs[CHAT_AI_CASE_BOOKING_ATTR] !== undefined)).toBe(false);
    expect(all(await shown({ ...view(), life: { playbook: 'booking', state: 'cancelled', closed: false, handed_over: false, reopened: 0 } }))
      .some((item) => item.attrs[CHAT_AI_CASE_BOOKING_ATTR] !== undefined)).toBe(false);
  });

  it('what it read, in the playbook\'s order; a case it could not open says so; nothing read shows no list', async () => {
    const read = list(await shown({ ...view(), variables: { angry: true, problem: 'The parcel is late' } }), 'read')!;
    // Closed to begin with, so on a phone the conversation stays in view.
    expect(read.attrs.open).toBeUndefined();
    expect(read.children[0]!.textContent).toBe('What it read (2)');
    expect(pairs(read)).toEqual([['The problem', 'The parcel is late'], ['Angry', 'Yes']]);
    const locked = list(await shown({ ...view(), variables_unread: true }), 'read')!;
    expect(locked.children[0]!.textContent).toBe('What it read');
    expect(locked.textContent).toContain('Unlock Recued to see what it read in this case.');
    const none = await shown(view());
    expect(list(none, 'read')).toBeUndefined();
    expect(list(none, 'items')).toBeUndefined();
  });

  it('D-410 part 5e: a sales case\'s price, line by line, or why it has none; one it cannot read, and none, show no list', async () => {
    const PRICE = {
      currency: 'GBP', customer: 'ana@shop.example', total: '975.00', lowest_total: '950.00', valid_until: '2026-12-20',
      figures: [{ label: '10 large platters', amount: '960.00' }, { label: 'Delivery', amount: '15.00' }],
    };
    const priced = list(await shown({ ...view(), price: { price: PRICE, at: 1_765_000_000_000 } }), 'price')!;
    // Closed to begin with, as the others.
    expect(priced.attrs.open).toBeUndefined();
    expect(priced.children[0]!.textContent).toBe('Price (GBP 975.00)');
    expect(pairs(priced)).toEqual([
      ['10 large platters', 'GBP 960.00'], ['Delivery', 'GBP 15.00'], ['Total', 'GBP 975.00'],
      ['Lowest total', 'GBP 950.00'], ['Valid until', '20 December 2026'],
      ['Worked out', formatClientDateTime(1_765_000_000_000, { includeSeconds: false })],
    ]);
    // Whose price it is: the case's sender, not said again.
    expect(priced.textContent).not.toContain('ana@shop.example');
    const none = list(await shown({ ...view(), price: {
      none: ['No price: your price recipe needs how many or how much, which this case does not have yet.'], missing: ['scope'], at: 1,
    } }), 'price')!;
    expect(none.children[0]!.textContent).toBe('No price');
    expect(none.textContent).toContain('Your price recipe needs how many or how much, which this case does not have yet.');
    expect(pairs(none)).toEqual([]);
    expect(list(await shown({ ...view(), price: { price: { currency: 'GBP' }, at: 1 } as never }), 'price')).toBeUndefined();
    expect(list(await shown(view()), 'price')).toBeUndefined();
    // Step 4 — the owner's own quote, below the rows, as a reply puts it in, its lines kept; none without one.
    const QUOTE = 'Quote for Ana\n10 large platters    £960.00\nTotal               £975.00';
    const quoted = list(await shown({ ...view(), price: { price: { ...PRICE, quote_text: QUOTE }, at: 1 } }), 'price')!;
    const quote = all(quoted).filter((node) => node.attrs[CHAT_AI_CASE_QUOTE_ATTR] !== undefined);
    expect(quote.map((node) => node.textContent)).toEqual([QUOTE]);
    expect(quote[0]!.className).toBe('chat-ai-case-quote');
    expect(quoted.textContent).toContain('Your quote, which a reply puts in as your recipe wrote it:');
    expect(pairs(quoted).map(([label]) => label)).toContain('Total');
    expect(all(priced).filter((node) => node.attrs[CHAT_AI_CASE_QUOTE_ATTR] !== undefined)).toEqual([]);
  });

  it('its items, newest first: what each was, what became of it, why, and in rehearsal what each preset would have done', async () => {
    const actions: AiAutomationCaseAction[] = [
      { action_id: 'a2', tool_name: 'case.reply', turn_id: 't2', decision: 'ask', grid: decided('important', 4), hold_run_id: 'run-2', decided_at: 2_000 },
      { action_id: 'a1', tool_name: 'work.create', turn_id: 't1', decision: 'refuse', outcome: 'refused', grid: decided('critical', 5, false), decided_at: 1_000 },
    ];
    const did = list(await shown(view({ actions })), 'items')!;
    expect(did.attrs.open).toBeUndefined();
    expect(did.children[0]!.textContent).toBe('What it did (2)');
    const [reply, task] = items(did);
    expect([reply!.attrs[CHAT_AI_CASE_ITEM_ATTR], task!.attrs[CHAT_AI_CASE_ITEM_ATTR]]).toEqual(['a2', 'a1']);
    expect(reply!.children[0]!.textContent).toMatch(/^A reply to the customer · Waiting for your answer · \S/);
    expect(pairs(reply!).map(([label]) => label)).toEqual(expect.arrayContaining(['Case', 'Action', 'Its grid', 'Each preset']));
    expect(pairs(reply!)).toContainEqual(['Case', 'Important']);
    expect(pairs(reply!)).toContainEqual(['Each preset', aiAutomationPresetsRow(decided('important', 4))!.value]);
    // A refusal says why it was not done; decided outside rehearsal, it keeps no preset's cell to show.
    expect(task!.children[0]!.textContent).toMatch(/^A task for you · Not done: its grid does not allow it · \S/);
    expect(pairs(task!)).toContainEqual(['Case', 'Critical']);
    expect(pairs(task!).map(([label]) => label)).not.toContain('Each preset');
    // An item whose decision could not be read back shows its line alone; a full log says only the newest came.
    const full = Array.from({ length: 50 }, (_, i) => ask(`a${String(i)}`));
    const fifty = list(await shown(view({ actions: full })), 'items')!;
    expect(fifty.children[0]!.textContent).toBe('What it did (the newest 50)');
    expect(pairs(items(fifty)[0]!)).toEqual([]);
  });

  it('a list the owner opened stays open across the Chat\'s redraws, until another Chat opens', async () => {
    const h = rig(async () => view({ actions: [ask('a1')] }));
    h.bar.refresh('chat');
    await settle();
    const first = list(h.box()!, 'items')!;
    first.open = true;
    first.fire('toggle');
    expect(list(h.box()!, 'items')!.attrs.open).toBe('');
    expect(list(h.box()!, 'items')!.attrs.open).toBe('');
    // Closed again by the owner: closed on the next redraw.
    const again = list(h.box()!, 'items')!;
    again.open = false;
    again.fire('toggle');
    expect(list(h.box()!, 'items')!.attrs.open).toBeUndefined();
    // Opened, then another Chat's case opened and this one again: it starts closed.
    const reopened = list(h.box()!, 'items')!;
    reopened.open = true;
    reopened.fire('toggle');
    h.bar.refresh('chat-2');
    await settle();
    expect(list(h.box('chat-2')!, 'items')!.attrs.open).toBeUndefined();
    h.bar.refresh('chat');
    await settle();
    expect(list(h.box()!, 'items')!.attrs.open).toBeUndefined();
  });
});

describe('D-410 slice 10 — the case\'s calls held for their time, for their cards (§4.1)', () => {
  const noon = new Date(2026, 11, 7, 12, 5).getTime();
  const timeOf = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

  it('lists what its view lists, leaving out what it cannot read; an older server\'s view lists none', () => {
    const items = [
      { hold_run_id: 'run_told', state: 'waiting', goes_at: noon },
      { hold_run_id: 'run_untold', state: 'waiting' },
      { hold_run_id: 'run_going', state: 'going', goes_at: noon },
      { hold_run_id: 'run_newer', state: 'a_state_from_a_newer_server' },
      { hold_run_id: 7, state: 'waiting' },
      { hold_run_id: 'run_bad_time', state: 'waiting', goes_at: 'noon' },
      { hold_run_id: 'run_no_time', state: 'waiting', goes_at: Number.NaN },
      null,
    ];
    expect(aiCaseWaiting({ waiting: items as never }).map((one) => one.hold_run_id))
      .toEqual(['run_told', 'run_untold', 'run_going']);
    expect(aiCaseWaiting(view())).toEqual([]);
    expect(aiCaseWaiting({ waiting: 'none' as never })).toEqual([]);
  });

  it('says when it goes: at a time on its day, else its day and time', () => {
    expect(aiCaseGoesAt(noon, noon - 60_000)).toBe(`at ${timeOf(noon)}`);
    const later = noon + 2 * 86_400_000;
    const day = new Date(later).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    expect(aiCaseGoesAt(later, noon)).toBe(`on ${day} at ${timeOf(later)}`);
  });

  it('words it as going unless stopped, never as waiting for a yes; once its time came, as going', () => {
    const told = aiCaseWaitingWords({ state: 'waiting', goes_at: noon }, noon - 60_000);
    expect(told).toEqual({
      status: 'Waiting to go', scope: `Goes at ${timeOf(noon)} unless you stop it`,
      hint: `It goes at ${timeOf(noon)} unless you stop it. Stop it, or let it go now, with exactly these details.`,
    });
    // Its notice not out yet (quiet hours hold it): its time has not started.
    expect(aiCaseWaitingWords({ state: 'waiting' }, noon)).toEqual({
      status: 'Waiting to go', scope: 'Goes unless you stop it',
      hint: 'It goes unless you stop it: its time starts once Recued has told you. Stop it, or let it go now, with '
        + 'exactly these details.',
    });
    expect(aiCaseWaitingWords({ state: 'going', goes_at: noon }, noon)).toEqual({
      status: 'Going ahead', scope: 'Nobody stopped it, so it is going',
      hint: 'Nobody stopped it in its time, so Recued is doing it now, and Chat will say when it is done.',
    });
    for (const words of [told, aiCaseWaitingWords({ state: 'going' }, noon)]) {
      expect(Object.values(words).join(' ')).not.toMatch(/approv|yes/i);
    }
  });

  it('gives the open Chat\'s case\'s list, read again when the case changes; none for another Chat, or before its read', async () => {
    let waiting: AiAutomationCaseView['waiting'] = [{ hold_run_id: 'run_1', state: 'waiting' }];
    const h = rig(async () => (waiting === undefined ? view() : { ...view(), waiting }));
    expect(h.bar.waiting('chat')).toEqual([]);
    h.bar.refresh('chat'); await settle();
    expect(h.bar.waiting('chat')).toEqual([{ hold_run_id: 'run_1', state: 'waiting' }]);
    expect(h.bar.waiting('other')).toEqual([]);
    expect(h.bar.waiting(null)).toEqual([]);
    const paints = h.repaint.mock.calls.length;
    waiting = [{ hold_run_id: 'run_1', state: 'waiting', goes_at: noon }];
    h.bar.changed({ case_id: 'case_1' }); await settle();
    expect(h.bar.waiting('chat')).toEqual([{ hold_run_id: 'run_1', state: 'waiting', goes_at: noon }]);
    // Its time on the card changed: the Chat is drawn again.
    expect(h.repaint.mock.calls.length).toBe(paints + 1);
    waiting = undefined;
    h.bar.changed({ case_id: 'case_1' }); await settle();
    expect(h.bar.waiting('chat')).toEqual([]);
  });
});

describe('D-410 slice 12a, part 4 — an outreach case\'s header (ruling 29)', () => {
  const DAY = 86_400_000;
  const when = (at: number) => `@${String(at)}`;
  const life = { playbook: 'outreach', state: 'waiting', watch_id: 'mfw_1', waiting_since: 1_000, follow_ups: 0, closed: false,
    handed_over: false, reopened: 0 } as const;

  it('says how many follow-ups went, and when the next goes or the case closes, if nobody replies', () => {
    expect(aiCaseFollowUpWords({ life }, when)).toBe(`If they do not reply, follow-up 1 of 2 goes @${String(1_000 + 3 * DAY)}.`);
    expect(aiCaseFollowUpWords({ life: { ...life, reminded: true } }, when)).toBe('Follow-up 1 of 2 is due.');
    expect(aiCaseFollowUpWords({ life: { ...life, follow_ups: 1, waiting_since: 5_000 } }, when))
      .toBe(`Follow-up 1 of 2 went @5000. If they do not reply, follow-up 2 of 2 goes @${String(5_000 + 3 * DAY)}.`);
    expect(aiCaseFollowUpWords({ life: { ...life, follow_ups: 2, waiting_since: 9_000 } }, when))
      .toBe(`Follow-up 2 of 2 went @9000. If they do not reply by @${String(9_000 + 3 * DAY)}, the case closes.`);
  });

  it('a case that waits on nothing says nothing of follow-ups: its state says what became of it', () => {
    for (const other of [{ ...life, closed: true }, { ...life, handed_over: true }, { ...life, state: 'no_answer' as const },
      { playbook: 'support', state: 'open', closed: false, handed_over: false, reopened: 0 } as const]) {
      expect(aiCaseFollowUpWords({ life: other as never }, when)).toBe('');
    }
    expect(aiCaseFacts({ rank: 'normal', life: { ...life, state: 'ended', closed: true } } as never)).toBe('Normal follow-up case · Follow-ups ended');
  });
});

describe('D-410 slice 12b, its fourth part — an invoice\'s case\'s header (§7.5)', () => {
  const shown = async (value: AiAutomationCaseView): Promise<FakeNode> => {
    const h = rig(async () => value);
    h.bar.refresh('chat');
    await settle();
    return h.box()!;
  };
  const DAY = 86_400_000;
  const when = (at: number) => `@${String(at)}`;
  const life = { playbook: 'getting_paid', state: 'sent', invoice_key: 'inv_1', due_at: 1_000, reminders: 0, slot: 0,
    next_at: 1_000, closed: false, handed_over: false, reopened: 0 } as const;

  it('says how many reminders went, and when the next goes or the case is yours as overdue, if it is still unpaid', () => {
    expect(aiCaseReminderWords({ life }, when)).toBe('If it is still unpaid, reminder 1 of 3 goes @1000.');
    expect(aiCaseReminderWords({ life: { ...life, state: 'due', slot: 1, reminded: true, next_at: 1_000 + 7 * DAY } }, when))
      .toBe('Reminder 1 of 3 is due.');
    expect(aiCaseReminderWords({ life: { ...life, state: 'due', slot: 1, reminders: 1, next_at: 9_000 } }, when))
      .toBe('Reminders sent: 1 of 3. If it is still unpaid, reminder 2 of 3 goes @9000.');
    expect(aiCaseReminderWords({ life: { ...life, state: 'due', slot: 2, reminders: 1, reminded: true } }, when))
      .toBe('Reminders sent: 1 of 3. Reminder 2 of 3 is due.');
    expect(aiCaseReminderWords({ life: { ...life, state: 'due', slot: 3, reminders: 3, next_at: 7_000 } }, when))
      .toBe('Reminders sent: 3 of 3. If it is still unpaid @7000, the case is yours, as overdue.');
    // A case opened after its first reminder's time passed that one over: the next is its second.
    expect(aiCaseReminderWords({ life: { ...life, state: 'due', slot: 1, next_at: 8_000 } }, when))
      .toBe('If it is still unpaid, reminder 2 of 3 goes @8000.');
    // A date they promised holds the next until the day after it.
    expect(aiCaseReminderWords({ life: { ...life, state: 'promised', slot: 1, reminders: 1, next_at: 6_000 } }, when))
      .toBe('Reminders sent: 1 of 3. If it is still unpaid, reminder 2 of 3 goes @6000.');
  });

  it('a case that waits on nothing says nothing of reminders: its state says what became of it', () => {
    for (const other of [{ ...life, closed: true, state: 'paid' as const }, { ...life, handed_over: true, state: 'says_paid' as const },
      { playbook: 'support', state: 'open', closed: false, handed_over: false, reopened: 0 } as const]) {
      expect(aiCaseReminderWords({ life: other as never }, when)).toBe('');
    }
    expect(aiCaseFacts({ rank: 'normal', life: { ...life, state: 'says_paid', handed_over: true } } as never))
      .toBe('Normal invoice case · They say they paid');
  });

  it('the header shows it under its facts, its time with its weekday; no line where there is none', async () => {
    const next_at = Date.UTC(2026, 11, 15, 9);
    const box = await shown({ ...view(), life: { ...life, state: 'due', slot: 1, reminders: 1, next_at } });
    const lines = box.children.map((child) => child.attrs);
    const at = lines.findIndex((attrs) => attrs[CHAT_AI_CASE_REMINDERS_ATTR] !== undefined);
    expect(at).toBe(lines.findIndex((attrs) => attrs[CHAT_AI_CASE_FACTS_ATTR] !== undefined) + 1);
    expect(box.children[at]!.tag).toBe('p');
    expect(box.children[at]!.textContent).toBe('Reminders sent: 1 of 3. If it is still unpaid, reminder 2 of 3 goes '
      + `${formatClientDateTime(next_at, { includeSeconds: false, includeWeekday: true })}.`);
    expect(all(await shown(view())).some((item) => item.attrs[CHAT_AI_CASE_REMINDERS_ATTR] !== undefined)).toBe(false);
    expect(all(await shown({ ...view(), life: { ...life, closed: true, state: 'paid' } }))
      .some((item) => item.attrs[CHAT_AI_CASE_REMINDERS_ATTR] !== undefined)).toBe(false);
  });
});

describe('D-410 slice 12c, its fourth part — an errand\'s case in its header (ruling 30)', () => {
  const shown = async (value: AiAutomationCaseView): Promise<FakeNode> => {
    const h = rig(async () => value);
    h.bar.refresh('chat');
    await settle();
    return h.box()!;
  };
  const when = (at: number) => `@${String(at)}`;
  const day = (at: number) => `day ${String(at)}`;
  const bill = { playbook: 'errand', state: 'noted', kind: 'bill', commitment_key: 'commitment:wen_1', due_at: 1_000, next_at: 2_000,
    asks: 0, closed: false, handed_over: false, reopened: 0 } as const;
  const renewal = { ...bill, kind: 'renewal' } as const;

  it('says its day, and what it waits for: its ask, the owner\'s answer, or the company\'s confirmation', () => {
    expect(aiCaseErrandWords({ life: bill }, when, day))
      .toBe('Due day 1000. If no email says it was paid, you are asked @2000 whether you paid it.');
    expect(aiCaseErrandWords({ life: renewal }, when, day)).toBe('Decide by day 1000. You are asked @2000 whether to keep it or cancel it.');
    expect(aiCaseErrandWords({ life: { ...bill, state: 'asked', asks: 1 } }, when, day)).toBe('Due day 1000. You were asked whether you paid it.');
    expect(aiCaseErrandWords({ life: { ...renewal, state: 'asked', asks: 1 } }, when, day))
      .toBe('Decide by day 1000. You were asked whether to keep it or cancel it.');
    expect(aiCaseErrandWords({ life: { ...bill, state: 'unpaid', asks: 1, next_at: 9_000 } }, when, day))
      .toBe('Due day 1000. Not paid yet, you said: you are asked again @9000.');
    expect(aiCaseErrandWords({ life: { ...renewal, state: 'cancelling', asks: 1 } }, when, day))
      .toBe('Decide by day 1000. You chose to cancel it: the case waits for the company\'s confirmation.');
  });

  it('a case that waits on nothing says nothing of it: its state says what became of it', () => {
    for (const other of [{ ...bill, closed: true, state: 'paid' as const }, { ...renewal, handed_over: true, state: 'escalated' as const },
      { playbook: 'support', state: 'open', closed: false, handed_over: false, reopened: 0 } as const]) {
      expect(aiCaseErrandWords({ life: other as never }, when, day)).toBe('');
    }
    expect(aiCaseFacts({ rank: 'normal', life: { ...renewal, state: 'kept', closed: true } } as never)).toBe('Normal errand case · Kept');
  });

  it('the header shows it under its facts; no line where there is none', async () => {
    const box = await shown({ ...view(), life: { ...renewal, state: 'asked', asks: 1, due_at: Date.UTC(2026, 11, 20, 9) } });
    const lines = box.children.map((child) => child.attrs);
    const at = lines.findIndex((attrs) => attrs[CHAT_AI_CASE_ERRAND_ATTR] !== undefined);
    expect(at).toBeGreaterThan(-1);
    expect(box.children[at]!.textContent).toMatch(/^Decide by .+\. You were asked whether to keep it or cancel it\.$/u);
    const plain = await shown(view());
    expect(plain.children.some((child) => child.attrs[CHAT_AI_CASE_ERRAND_ATTR] !== undefined)).toBe(false);
  });
});

describe('D-410 slice 12e, its fifth part — a tenant\'s request and a rent case in their header, and the owner\'s Done (rulings 32 and 34)', () => {
  const when = (at: number) => `@${String(at)}`;
  const day = (date: string) => `day ${date}`;
  const DAY_MS = 24 * 60 * 60_000;
  const request = { playbook: 'tenant_request', state: 'reported', contract_id: 'rec_c1', details_read: ['repair'], reported_at: 1_000,
    closed: false, handed_over: false, reopened: 0 } as const;
  const asked = { ...request, state: 'contractor_asked', details_read: ['repair', 'repair_where', 'repair_since', 'repair_access'],
    contractor_asked_at: 5_000 } as const;
  const rent = { playbook: 'rent', state: 'watching', contract_id: 'rec_c1', due_day: 1, due_on: '2026-12-01', slot: 0, next_at: 8_000,
    reminders: 0, closed: false, handed_over: false, reopened: 0 } as const;

  it('a request says what it still asks the tenant, and when the repair comes to the owner all the same', () => {
    expect(aiCaseTenantRequestWords({ life: request }, when, day)).toBe('It asks the tenant where, since when and when someone can'
      + ` get in. If they have not said it all by @${String(1_000 + 2 * DAY_MS)}, the repair comes to you with what is known.`);
    expect(aiCaseTenantRequestWords({ life: { ...request, details_read: ['repair', 'repair_where', 'repair_since'] } }, when, day))
      .toMatch(/^It asks the tenant when someone can get in\. /u);
  });

  it('…the contractor asked, and when their silence is told; their answer with no day, or none, told', () => {
    expect(aiCaseTenantRequestWords({ life: asked }, when, day))
      .toBe(`Recued asked the contractor for a day on @5000. If they have not answered by @${String(5_000 + 2 * DAY_MS)}, you are told.`);
    expect(aiCaseTenantRequestWords({ life: { ...asked, contractor_heard: true } }, when, day))
      .toBe('Recued asked the contractor for a day on @5000. They answered without a day Recued could read: you were told.');
    expect(aiCaseTenantRequestWords({ life: { ...asked, contractor_late_told: true } }, when, day))
      .toBe('Recued asked the contractor for a day on @5000. They have not answered: you were told.');
  });

  it('…the visit booked, its time when the contractor gave one, even in a case the owner holds', () => {
    const booked = { ...asked, state: 'booked', contractor_heard: true, visit: { date: '2027-01-21', time: '09:00-12:00' } } as const;
    expect(aiCaseTenantRequestWords({ life: booked }, when, day)).toBe('The contractor comes on day 2027-01-21, at 09:00–12:00.');
    expect(aiCaseTenantRequestWords({ life: { ...booked, visit: { date: '2027-01-21' }, handed_over: true } }, when, day))
      .toBe('The contractor comes on day 2027-01-21.');
  });

  it('a request that waits on nothing says nothing: closed, with the owner, or held by them (its timers stop)', () => {
    for (const life of [{ ...request, state: 'done', closed: true }, { ...request, state: 'with_owner' }, { ...request, handed_over: true },
      { ...asked, handed_over: true }, { ...request, reported_at: undefined }, rent]) {
      expect(aiCaseTenantRequestWords({ life: life as never }, when, day), JSON.stringify(life)).toBe('');
    }
    expect(aiCaseFacts({ rank: 'normal', life: asked } as never)).toBe('Normal tenant request case · Contractor asked');
  });

  it('a rent case says when its next reminder is asked if rent is still owing, one waiting for the owner, and how many went', () => {
    expect(aiCaseRentWords({ life: rent }, when, day))
      .toBe('If the rent due on day 2026-12-01 is still owing on @8000, you are asked to send reminder 1 of 2.');
    expect(aiCaseRentWords({ life: { ...rent, state: 'reminding', slot: 1, reminded: true, reminders: 3 } }, when, day))
      .toBe('Reminder 1 of 2, for the rent due on day 2026-12-01, waits for your answer. 3 reminders have gone so far.');
    expect(aiCaseRentWords({ life: { ...rent, state: 'reminding', slot: 1, reminders: 1 } }, when, day))
      .toBe('If the rent due on day 2026-12-01 is still owing on @8000, you are asked to send reminder 2 of 2. 1 reminder has gone so far.');
    expect(aiCaseRentWords({ life: { ...rent, slot: 2, next_at: 9_000 } }, when, day))
      .toBe('Both reminders for the rent due on day 2026-12-01 are behind it. Next month\'s first is asked on @9000, if rent is owing then.');
    for (const life of [{ ...rent, closed: true, state: 'ended' }, { ...rent, handed_over: true },
      { ...rent, state: 'says_paid' }, request]) {
      expect(aiCaseRentWords({ life: life as never }, when, day), JSON.stringify(life)).toBe('');
    }
  });

  const caseOf = (life: unknown): AiAutomationCaseView => ({ ...view(), life } as unknown as AiAutomationCaseView);
  const doneRig = (read: () => Promise<AiAutomationCaseView | null>, withDone = true) => {
    const repaint = vi.fn();
    const takeOver = vi.fn<(caseId: string) => Promise<AiAutomationTakeOverResult>>();
    const handBack = vi.fn<(caseId: string) => Promise<{ case: AiAutomationCaseView; working_newest: boolean }>>();
    const done = vi.fn<(caseId: string) => Promise<{ case: AiAutomationCaseView }>>();
    const bar = createAiAutomationCaseBar({ read, takeOver, handBack, ...(withDone ? { done } : {}), repaint });
    return { bar, done, takeOver, box: () => bar.build(doc, 'chat') as unknown as FakeNode | null };
  };

  it('the header shows each line under its facts; no line where there is none', async () => {
    const h = doneRig(async () => caseOf(asked));
    h.bar.refresh('chat');
    await settle();
    const lines = h.box()!.children.filter((child) => child.attrs[CHAT_AI_CASE_TENANT_ATTR] !== undefined);
    expect(lines.map((line) => line.textContent)).toEqual([expect.stringMatching(/^Recued asked the contractor for a day on .+, you are told\.$/u)]);
    const r = doneRig(async () => caseOf(rent));
    r.bar.refresh('chat');
    await settle();
    expect(r.box()!.children.filter((child) => child.attrs[CHAT_AI_CASE_RENT_ATTR] !== undefined)).toHaveLength(1);
    expect(r.box()!.children.some((child) => child.attrs[CHAT_AI_CASE_TENANT_ATTR] !== undefined)).toBe(false);
  });

  it('Done, after who works it, on an open request, working or held; it closes it and says the contractor is the owner\'s to tell',
    async () => {
      const h = doneRig(async () => caseOf(asked));
      h.bar.refresh('chat');
      await settle();
      const box = h.box()!;
      expect(controls(box).map((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR])).toEqual(['take-over', 'done']);
      expect(control(box, 'done').textContent).toBe('Mark done');
      expect(box.textContent).toContain('Recued does not tell the contractor.');
      // As its playbook steps it: the tenant's email saying the repair is done keeps it closed; any other opens it.
      expect(box.textContent).toContain('The tenant\'s next email opens it again, unless it says the repair is done.');
      const answer = deferred<{ case: AiAutomationCaseView }>();
      h.done.mockReturnValue(answer.promise);
      control(box, 'done').click();
      expect(h.done).toHaveBeenCalledWith('case_1');
      expect(control(h.box()!, 'done').textContent).toBe('Marking done…');
      // Pressed again while it runs: nothing more is sent.
      control(h.box()!, 'done').click();
      control(h.box()!, 'take-over').click();
      expect(h.done).toHaveBeenCalledTimes(1);
      expect(h.takeOver).not.toHaveBeenCalled();
      answer.resolve({ case: caseOf({ ...asked, state: 'done', closed: true }) });
      await settle();
      expect(said(h.box()!)).toBe(requestDoneWords({ life: asked } as never));
      expect(said(h.box()!)).toBe('Done: the request is closed. Recued does not tell the contractor: let them know it is no longer needed.');
      // Closed: no Done.
      expect(controls(h.box()!).map((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR])).not.toContain('done');
      // Held by the owner, Done still: after Hand back.
      const held = doneRig(async () => caseOf({ ...request, handed_over: true }));
      held.bar.refresh('chat');
      await settle();
      expect(controls(held.box()!).map((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR])).toEqual(['hand-back', 'done']);
      expect(held.box()!.textContent).not.toContain('Recued does not tell the contractor.');
    });

  it('Done on a booked visit says the contractor is the owner\'s to tell, as one asked for a day does', async () => {
    const booked = { ...asked, state: 'booked', contractor_heard: true, visit: { date: '2027-01-21', time: '09:00-12:00' } };
    const h = doneRig(async () => caseOf(booked));
    h.bar.refresh('chat');
    await settle();
    expect(h.box()!.textContent).toContain('Recued does not tell the contractor.');
    h.done.mockResolvedValueOnce({ case: caseOf({ ...booked, state: 'done', closed: true }) });
    control(h.box()!, 'done').click();
    await settle();
    expect(said(h.box()!)).toBe('Done: the request is closed. Recued does not tell the contractor: let them know it is no longer needed.');
  });

  it('a request with no contractor asked is simply closed; a Done that fails says so; none for another playbook or an older page',
    async () => {
      const h = doneRig(async () => caseOf(request));
      h.bar.refresh('chat');
      await settle();
      h.done.mockResolvedValueOnce({ case: caseOf({ ...request, state: 'done', closed: true }) });
      control(h.box()!, 'done').click();
      await settle();
      expect(said(h.box()!)).toBe('Done: the request is closed.');
      const failing = doneRig(async () => caseOf(request));
      failing.bar.refresh('chat');
      await settle();
      failing.done.mockRejectedValueOnce(new Error('socket closed'));
      control(failing.box()!, 'done').click();
      await settle();
      expect(said(failing.box()!)).toMatch(/^Could not mark it done: /u);
      for (const life of [view().life, rent]) {
        const other = doneRig(async () => caseOf(life));
        other.bar.refresh('chat');
        await settle();
        expect(controls(other.box()!).map((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR])).not.toContain('done');
      }
      const older = doneRig(async () => caseOf(request), false);
      older.bar.refresh('chat');
      await settle();
      expect(controls(older.box()!).map((item) => item.attrs[CHAT_AI_CASE_CONTROL_ATTR])).toEqual(['take-over']);
    });
});

