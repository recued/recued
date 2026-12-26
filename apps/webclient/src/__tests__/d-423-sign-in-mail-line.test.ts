/** D-423 — the line on an app's contract page about sign-in codes in the owner's mail (`contracts/sign-in-mail-line.ts`): when it
 *  is there, what it says, and what a choice does. The page around it is checked in a real browser (`e2e/contracts.spec.ts`). */
import { describe, expect, it, vi } from 'vitest';
import { RpcError, type SignInMailView } from '@recued/contracts';

import { mountSignInMailLine, SIGN_IN_MAIL_BROADCAST_KIND, signInMailSentence } from '../contracts/sign-in-mail-line.js';
import { WEBCLIENT_DEFAULT_SUBSCRIPTIONS } from '../realtime/subscriber.js';

interface FakeEl { tagName: string; textContent: string; hidden: boolean; disabled: boolean; value: string; children: FakeEl[]; change(): void }
const fakeDocument = () => ({ createElement: (tag: string): FakeEl => {
  const changes: Array<() => void> = [];
  const el = { tagName: tag, textContent: '', hidden: false, disabled: false, value: '', children: [] as FakeEl[], setAttribute() {}, remove: vi.fn(), focus: vi.fn(),
    append(...nodes: FakeEl[]) { el.children.push(...nodes); }, addEventListener(_type: string, fn: () => void) { changes.push(fn); }, change() { for (const fn of changes) fn(); } };
  return el;
} });

const VIEW: SignInMailView = { reads_mail: true, sign_in_mail: 'ask_first', found: { emails: 14, days: 30 } };
const mount = (read: () => Promise<SignInMailView>, choose = vi.fn(async (_args: unknown): Promise<unknown> => ({}))) => {
  const listeners = new Set<(event: { contract_id: string }) => void>(), reads = vi.fn(read);
  const line = mountSignInMailLine({ document: fakeDocument() as unknown as Document, contractId: 'k-claude', callers: { read: reads, choose },
    subscribe: ((_kind: string, listener: (event: { contract_id: string }) => void) => { listeners.add(listener); return () => listeners.delete(listener); }) as never });
  const root = line.root as unknown as FakeEl, [sentence, label, means, problem] = root.children as [FakeEl, FakeEl, FakeEl, FakeEl], select = label.children[1]!;
  return { line, reads, choose, listeners, root, sentence, select, means, problem,
    pick: async (value: string) => { select.value = value; select.change(); await vi.waitFor(() => { expect(line.pending()).toBe(false); }); } };
};

describe('D-423 — sign-in codes in the owner’s mail, on an app’s contract', () => {
  it('says what the mail brings, how often, and what this app is told, with both choices named', async () => {
    const m = mount(async () => VIEW);
    expect(m.root.hidden).toBe(true);
    await m.line.whenLoaded();
    expect(m.reads).toHaveBeenCalledWith({ contract_id: 'k-claude' });
    expect([m.root.hidden, m.sentence.textContent, m.select.value]).toEqual([false, 'Your mail brings sign-in codes and password links, about 14 in the last 30 days.', 'ask_first']);
    expect(m.select.children.map((option) => option.textContent)).toEqual(['is told to ask me first', 'may use them']);
    // ⛔ It is a request, and the page never lets it pass for a lock.
    expect(m.means.textContent).toContain('Most AIs follow it. It is not a lock.');
  });

  it.each([
    [undefined, 'Your mail can bring sign-in codes and password links.'],
    [{ emails: 0, days: 30 }, 'Your mail can bring sign-in codes and password links. None came in the last 30 days.'],
    [{ emails: 1, days: 1 }, 'Your mail brings sign-in codes and password links, one in the last day.'],
    [{ emails: 220, days: 8 }, 'Your mail brings sign-in codes and password links, about 220 in the last 8 days.'],
  ])('says %j as a person would', (found, sentence) => { expect(signInMailSentence(found)).toBe(sentence); });

  it('comes up as the switch for the owner’s mail is turned on, and goes with it', async () => {
    let now: SignInMailView = { reads_mail: false, sign_in_mail: 'ask_first' };
    const m = mount(async () => now);
    await m.line.whenLoaded();
    expect(m.root.hidden).toBe(true);
    now = VIEW; await m.line.refresh();
    expect(m.root.hidden).toBe(false);
    now = { ...VIEW, reads_mail: false }; await m.line.refresh();
    expect(m.root.hidden).toBe(true);
  });

  it('saves a choice as it is made; when that fails it says so and shows what still holds', async () => {
    const m = mount(async () => VIEW);
    await m.line.whenLoaded();
    await m.pick('may_use');
    expect(m.choose).toHaveBeenCalledWith({ contract_id: 'k-claude', sign_in_mail: 'may_use' });
    expect([m.select.value, m.problem.hidden]).toEqual(['may_use', true]);
    expect(m.means.textContent).toBe('The app gets these emails like any other. Nothing tells it to ask you first.');
    m.choose.mockRejectedValueOnce(new RpcError('not_found', 'collection.contract.setSignInMail: No editable standing contract', 404));
    await m.pick('ask_first');
    expect([m.select.value, m.problem.hidden]).toEqual(['may_use', false]);
    expect(m.problem.textContent).toMatch(/^Recued could not save this: /);
    await m.pick('ask_first');
    expect([m.select.value, m.problem.hidden]).toEqual(['ask_first', true]);
  });

  it('⛔ a read from before the choice never puts the old one back', async () => {
    const waiting: Array<(view: SignInMailView) => void> = [];
    const m = mount(() => new Promise((resolve) => { waiting.push(resolve); }));
    waiting[0]!(VIEW); await m.line.whenLoaded();
    const late = m.line.refresh();
    await m.pick('may_use');
    waiting[1]!(VIEW); await late;
    expect(m.select.value).toBe('may_use');
  });

  it('follows a change made elsewhere, for this contract only, and stops when the page is left', async () => {
    const m = mount(async () => VIEW);
    await m.line.whenLoaded();
    const hear = (contract_id: string): void => { for (const listener of m.listeners) listener({ contract_id }); };
    hear('another'); expect(m.reads).toHaveBeenCalledTimes(1);
    hear('k-claude'); expect(m.reads).toHaveBeenCalledTimes(2);
    m.line.dispose(); await m.line.refresh();
    expect([m.reads.mock.calls.length, m.listeners.size]).toEqual([2, 0]);
    expect(WEBCLIENT_DEFAULT_SUBSCRIPTIONS).toContain(SIGN_IN_MAIL_BROADCAST_KIND);
  });

  it.each(['unknown_method', 'not_configured', 'not_found'])('is not there on a server that has nothing to say (%s)', async (code) => {
    const m = mount(async () => { throw new RpcError(code, 'from the server'); });
    await m.line.whenLoaded();
    expect(m.root.hidden).toBe(true);
  });
});
