import type { BrowserRecordBlock } from '@recued/contracts';
import type { browserControlScope } from './browser-control-scope.js';
import type { OutlineElement } from './page-outline.js';

type Scope = ReturnType<typeof browserControlScope>;
const children = (node: OutlineElement) => node.children.filter((child): child is OutlineElement => child.kind === 'element');
const words = (text: string) => text.replace(/\s+/gu, ' ').trim();
const literal = (node: OutlineElement) => node.children.length === 1 && node.children[0]?.kind === 'text'
  ? words(node.children[0].text) : '';
const hasClass = (node: OutlineElement, token: RegExp) => String(node.attrs.class ?? '').split(/\s+/u).some(name => token.test(name));
const refOf = (node: OutlineElement) => typeof node.attrs.ref === 'string' && /^e[1-9]\d{0,8}$/u.test(node.attrs.ref)
  && node.attrs.disabled === undefined && node.attrs['aria-disabled'] !== 'true' ? node.attrs.ref : undefined;

// Only use a title inside the same repeated sibling. A menu, a second
// candidate or an incomplete sibling is never paired by position.
export function clippedRecords(cells: OutlineElement[], scope: Scope, block: string, full: string, shown: string,
  url?: string): BrowserRecordBlock | undefined {
  if (!scope.complete || scope.modal_open || !url || full.length > 16_000) return;
  const pending = [...cells];
  let group: OutlineElement[] | undefined, visited = 0;
  while (pending.length) {
    const node = pending.pop()!;
    if (++visited > 800 || !scope.allowed.has(node) || ['iframe', 'frame', 'form', 'table'].includes(node.tag)) return;
    const siblings = children(node);
    if (siblings.length >= 2 && siblings.every(child => child.tag === siblings[0]!.tag)
      && ['div', 'article', 'li'].includes(siblings[0]!.tag)) {
      const first = siblings[0]!;
      const kind = String(first.attrs.class ?? '').split(/\s+/u)[0];
      if (kind && siblings.every(child => String(child.attrs.class ?? '').split(/\s+/u).includes(kind))
        && siblings.every(child => children(child).some(grandchild => grandchild.tag === 'div' || /^h[1-6]$/u.test(grandchild.tag)))) {
        if (group || siblings.length > 32) return;
        group = siblings;
      }
    }
    pending.push(...siblings);
  }
  if (!group) return;
  const titles: BrowserRecordBlock['titles'] = [];
  const destinations = new Set<string>(), refs = new Set<string>();
  for (const card of group) {
    const elements = [card];
    let title: OutlineElement | undefined;
    while (elements.length) {
      const element = elements.pop()!;
      if (element.tag === 'a') {
        const parent = scope.parents.get(element);
        if (parent && (hasClass(parent, /(?:^|[-_])(?:title|headline)$/iu) || /^h[1-6]$/u.test(parent.tag))) {
          if (title) return;
          title = element;
        }
      }
      elements.push(...children(element));
    }
    if (!title || typeof title.attrs.href !== 'string') return;
    const ref = refOf(title), label = literal(title);
    if (!ref || refs.has(ref) || !label || label.length > 120 || label.includes('…')
      || !full.includes('](' + ref + ')') || !full.includes(label) || title.attrs['aria-label'] && title.attrs['aria-label'] !== label) return;
    let destination: URL;
    try {
      destination = new URL(title.attrs.href, url);
      if (!/^https?:$/u.test(destination.protocol) || destination.origin !== new URL(url).origin
        || destination.username || destination.password || destination.hash || destination.href === url) return;
    } catch { return; }
    if (destinations.has(destination.href)) return;
    destinations.add(destination.href); refs.add(ref);
    titles.push({ ref, title: label });
  }
  if (titles.every(item => shown.includes(item.title) && shown.includes('](' + item.ref + ')'))) return;
  const result = { block, total: titles.length, titles };
  while (titles.length > 8 || JSON.stringify(result).length > 720) titles.pop();
  return titles.length >= 2 ? result : undefined;
}

/** The accessible name of this row's sole action independently names both
 * words. Never add whitespace to arbitrary inline markup or source values. */
export function rowSubtitle(row: OutlineElement): { fused: string; label: string } | undefined {
  if (row.tag !== 'tr') return;
  const cells = children(row), header = cells[0];
  if (header?.tag !== 'th' || !cells.some(cell => cell.tag === 'td')) return;
  const links = cells.flatMap(cell => children(cell).filter(child => child.tag === 'a'));
  const name = links[0]?.attrs['aria-label'];
  if (links.length !== 1 || typeof name !== 'string') return;
  let parent = header;
  for (let depth = 0; depth < 4; depth++) {
    const [first, second] = parent.children;
    if (parent.children.length === 2 && first?.kind === 'text' && second?.kind === 'element' && second.tag === 'small') {
      const base = words(first.text), sub = literal(second), variant = sub.split(/\s+[·|–—]\s+/u)[0]!;
      const label = ' ' + words(name) + ' ';
      if (base && variant && !/\s$/u.test(first.text) && label.includes(' ' + base + ' ') && label.includes(' ' + variant + ' ')) {
        return { fused: base + sub, label: base + ' ' + sub };
      }
      return;
    }
    const nested = children(parent).filter(node => node.children.length);
    if (nested.length !== 1 || nested[0]?.tag !== 'div'
      || parent.children.some(child => child.kind === 'text' && child.text.trim())) return;
    parent = nested[0];
  }
}

/** A displayed interval belongs to this table only if the adjacent pager,
 * direction and actual number of body rows agree. No cross-page inference. */
export function pageRange(scope: Scope) {
  if (!scope.complete || scope.modal_open) return;
  const tables = scope.nodes.filter(node => node.tag === 'table');
  const table = tables[0], parent = table && scope.parents.get(table);
  if (!table || !parent || tables.length !== 1 || !scope.allowed.has(table)) return;
  const siblings = children(parent), pager = siblings[siblings.indexOf(table) + 1];
  if (!pager) return;
  const parts = children(pager);
  const ranges = parts.map(node => /^(\d{1,7})\s*[–-]\s*(\d{1,7}) of (\d{1,7})(?: [\p{L} ]{1,40})?$/iu.exec(literal(node))).filter(Boolean);
  if (ranges.length !== 1) return;
  const [, start, end, total] = ranges[0]!.map(Number);
  const bodies = children(table).filter(node => node.tag === 'tbody');
  if (!start || !end || !total || start > end || end > total || end - start + 1 >= total
    || bodies.length !== 1 || children(bodies[0]!).filter(row => row.tag === 'tr' && scope.allowed.has(row)).length !== end - start + 1) return;
  const direction = end < total ? /^next(?: page)?$/iu : /^prev(?:ious)?(?: page)?$/iu;
  const links = parts.filter(node => node.tag === 'a' && refOf(node) && scope.allowed.has(node) && direction.test(literal(node)));
  if (links.length === 1) return { first: start, last: end, total, all_records_on_this_page: false };
}

// A visible question is evidence of a pending decision. It is never a mandate
// to click the affirmative choice. Only the Bridge's active scope is a modal.
export function confirmationPrompt(scope: Scope) {
  if (!scope.complete) return;
  const modals = scope.nodes.filter(node => node.attrs.modal !== undefined || node.attrs['aria-modal'] === 'true');
  if (modals.length > 1 || scope.modal_open && (!scope.modal || !modals.includes(scope.modal))) return;
  const regions = scope.modal ? [scope.modal] : scope.nodes.filter(node =>
    ['div', 'section'].includes(node.tag) && hasClass(node, /^(?:confirm|confirmation)$/iu));
  const region = regions[0];
  if (regions.length !== 1 || !region || !scope.allowed.has(region)) return;
  for (let node: OutlineElement | undefined = region; node; node = scope.parents.get(node)) {
    if (['iframe', 'frame'].includes(node.tag) || node.attrs.contenteditable !== undefined) return;
  }
  const members = scope.nodes.filter(node => scope.inside(node, region));
  if (members.length > 40 || members.some(node => ['iframe', 'frame', 'input', 'select', 'textarea'].includes(node.tag)
    || node.attrs.contenteditable !== undefined || !scope.allowed.has(node))) return;
  const questions = members.filter(node => node.tag === 'p' && literal(node).endsWith('?'));
  if (questions.length !== 1) return;
  const question = literal(questions[0]!);
  if (question.length > 200) return;
  const controls = members.filter(node => node.attrs.ref !== undefined);
  const choices = controls.flatMap(node => {
    const ref = refOf(node), label = literal(node);
    return ref && ['button', 'a'].includes(node.tag) && label && label.length <= 48
      && (!node.attrs['aria-label'] || node.attrs['aria-label'] === label) ? [{ ref, label }] : [];
  });
  if (controls.length !== 2 || choices.length !== 2 || choices[0]!.ref === choices[1]!.ref
    || choices[0]!.label === choices[1]!.label) return;
  if (!scope.modal && (!choices.some(choice => /^(?:no|cancel)$/iu.test(choice.label))
    || !choices.some(choice => /^(?:yes|confirm|ok)$/iu.test(choice.label)))) return;
  return { kind: scope.modal ? 'active_dialog' : 'confirmation_question', question, choices };
}

export function pageMessage(scope: Scope) {
  if (!scope.complete || scope.modal_open) return;
  const notices = scope.nodes.filter(node => ['status', 'alert'].includes(String(node.attrs.role))
    || hasClass(node, /^alert$/u) && hasClass(node, /^alert-(?:success|error|danger|warning)$/u));
  const notice = notices[0];
  if (!notice || notices.length !== 1 || !scope.allowed.has(notice) || notice.attrs.contenteditable !== undefined) return;
  const text = literal(notice);
  if (text && text.length <= 120 && !text.includes('…')) return { text, application_outcome: 'unverified' };
}
