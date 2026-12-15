/** D-338 §11 — a notice's text with the names it links: each name, in order, a link to where
 *  its record opens; the rest text; never parsed as markup. */
import { describe, expect, it } from 'vitest';
import { aiAutomationDigestLines, aiAutomationDigestMentions } from '@recued/contracts';
import { safeMentions, setTextWithMentions } from '../shell/text-with-mentions.js';
import { situationRefHref } from '../data/situation-ref-href.js';

/** A node with the DOM's own semantics where they matter: setting `textContent` clears children. */
class FakeNode {
  children: FakeNode[] = []; attrs: Record<string, string> = {}; private value: string;
  constructor(readonly tag: string, text = '') { this.value = text; }
  get textContent(): string { return this.value; }
  set textContent(value: string) { this.value = value; this.children = []; }
  setAttribute(key: string, value: string): void { this.attrs[key] = value; }
  appendChild(child: FakeNode): FakeNode { this.children.push(child); return child; }
}
const fakeDocument = { createElement: (tag: string) => new FakeNode(tag), createTextNode: (text: string) => new FakeNode('#text', text) };
const target = () => new FakeNode('p');
const shown = (element: FakeNode): string => element.textContent + element.children.map(child => child.textContent).join('');
const mention = (text: string, id: string) => ({ text, ref: { collection: 'contact', id } });

describe('D-338 setTextWithMentions', () => {
  it('links each name in order, and keeps everything else as text', () => {
    const element = target();
    setTextWithMentions(fakeDocument as never, element as never, 'Birthdays: Ann Lee and Bo Ng\nAll day · Reminder in Yours',
      [mention('Ann Lee', 'c-ann'), mention('Bo Ng', 'c-bo')], situationRefHref);
    expect(element.children.map(child => [child.tag, child.textContent, child.attrs.href ?? null])).toEqual([
      ['#text', 'Birthdays: ', null], ['a', 'Ann Lee', '#data/contact/c-ann'], ['#text', ' and ', null], ['a', 'Bo Ng', '#data/contact/c-bo'],
      ['#text', '\nAll day · Reminder in Yours', null]]);
    expect(shown(element)).toBe('Birthdays: Ann Lee and Bo Ng\nAll day · Reminder in Yours');
  });

  it('passes over a name the text does not hold, and sets plain text when none is held', () => {
    const element = target();
    setTextWithMentions(fakeDocument as never, element as never, 'Birthday: Ann Lee', [mention('Zed Q', 'c-zed'), mention('Ann Lee', 'c-ann')], situationRefHref);
    expect(element.children.filter(child => child.tag === 'a').map(child => child.textContent)).toEqual(['Ann Lee']);
    const plain = target();
    setTextWithMentions(fakeDocument as never, plain as never, 'Birthday: Ann Lee', [mention('Zed Q', 'c-zed')], situationRefHref);
    expect(plain.children).toEqual([]);
    expect(plain.textContent).toBe('Birthday: Ann Lee');
  });

  it('never reads a name as markup', () => {
    const element = target();
    setTextWithMentions(fakeDocument as never, element as never, 'Birthday: <b>Ann</b>', [mention('<b>Ann</b>', 'c-ann')], situationRefHref);
    expect(element.children.find(child => child.tag === 'a')?.textContent).toBe('<b>Ann</b>');
  });

  it('keeps only well-formed mentions', () => {
    expect(safeMentions(undefined)).toBeUndefined();
    expect(safeMentions('Ann')).toBeUndefined();
    expect(safeMentions([{ text: 'Ann', ref: { collection: 'contact', id: 'c-ann' } }, { text: 'Bo', ref: { collection: 'Bad Kind', id: 'c' } },
      { text: 42, ref: { collection: 'contact', id: 'c' } }, { text: 'Cy', ref: { collection: 'contact', id: '' } }]))
      .toEqual([{ text: 'Ann', ref: { collection: 'contact', id: 'c-ann' } }]);
  });
});

describe('D-410 slice 10 — a digest\'s sentences, each a link to its automation\'s log at what it counted (§17.1)', () => {
  const AT = 1_800_000_000_000;
  const ref = (id: string) => ({ collection: 'ai_automation_log', id });

  it('opens the log at what it counted; one this app cannot read opens the automations, never a Data page', () => {
    expect(situationRefHref(ref(`dsh_desk.on_its_own.day.${String(AT)}`))).toBe(`#automation/dishes/dsh_desk/log/on_its_own/day/${String(AT)}`);
    expect(situationRefHref(ref('dsh_desk.refused.week.0'))).toBe('#automation/dishes/dsh_desk/log/refused/week/0');
    for (const id of ['dsh_desk', 'dsh_desk.resolved.day.1', 'desk.refused.day.1', 'dsh_desk.refused.day.1.2', ''])
      expect(situationRefHref(ref(id))).toBe('#automation/dishes');
  });

  it('as the server says them: each sentence linked where its own automation\'s line says it, the rest text', () => {
    const NONE = { on_its_own: {}, resolved: 0, resolved_unconfirmed: 0, escalated: 0, leads: 0,
      no_answer: 0, follow_up_unsent: 0, errands_paid: 0, errands_kept: 0, errands_cancelled: 0,
      repairs_reported: 0, repairs_contractor_asked: 0, repairs_done: 0, rent_reminded: 0, refused: 0, nothing_to_answer: 0 };
    const entries = [
      { automation_id: 'dsh_desk', name: 'Front desk', counts: { ...NONE, on_its_own: { 4: 3 }, resolved: 2, refused: 1 } },
      { automation_id: 'dsh_sales', name: 'Sales desk', counts: { ...NONE, on_its_own: { 4: 3 } } },
    ];
    const text = ['Your day · Mon 19 Oct', 'Agenda', 'Birthday: Ann Lee', '', ...aiAutomationDigestLines('day', entries)].join('\n');
    // As the app gets them: over the wire, and through its check.
    const mentions = safeMentions(JSON.parse(JSON.stringify([
      { text: 'Ann Lee', ref: { collection: 'contact', id: 'c-ann' } }, ...aiAutomationDigestMentions('day', AT, entries)])));
    const element = target();
    setTextWithMentions(fakeDocument as never, element as never, text, mentions, situationRefHref);
    expect(element.children.filter(child => child.tag === 'a').map(child => [child.textContent, child.attrs.href])).toEqual([
      ['Ann Lee', '#data/contact/c-ann'],
      ['On its own, it sent outside 3 times', `#automation/dishes/dsh_desk/log/on_its_own/day/${String(AT)}`],
      ['It refused 1 call its grid does not allow', `#automation/dishes/dsh_desk/log/refused/day/${String(AT)}`],
      ['On its own, it sent outside 3 times', `#automation/dishes/dsh_sales/log/on_its_own/day/${String(AT)}`],
    ]);
    expect(element.children.filter(child => child.tag === 'a').map(child => child.attrs['data-recued-mention']))
      .toEqual(['contact', 'ai_automation_log', 'ai_automation_log', 'ai_automation_log']);
    expect(shown(element)).toBe(text);
  });
});
