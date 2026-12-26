import { isBrowserActionTarget, isBrowserExtractionTargets, isBrowserInteractionTargets, type BrowserActStep } from '@recued/contracts';
import { browserTabKey } from './bridges/browser-routing.js';

type Read = {
  page: string; url: string; observation: string; outline: string;
  extraction: unknown; targets: unknown; steps?: readonly BrowserActStep[]; action?: Record<string, unknown>;
};

function list(read: Read) {
  const { targets, extraction } = read;
  if (!isBrowserExtractionTargets(extraction) || !extraction.tables_complete || extraction.tables.length !== 1
    || !extraction.tables[0]?.columns_complete || !isBrowserInteractionTargets(targets)
    || /[?#]/u.test(read.url) || targets.scope !== 'page' || !targets.source_complete || !targets.items_complete || targets.captured_editable_fields) return;
  const collection = extraction.collection, display = collection?.table_fields?.display, links = collection?.linked_rows;
  if (!display || !links || !display.columns.every((column, i) => column === extraction.tables[0]?.headers?.[i])
    || new Set(links.map(row => row.url)).size !== links.length
    || targets.items.filter(item => item.tag === 'a').length !== links.length) return;
  const rows = new Map<string, { values: string[]; ref: string; label: string }>();
  for (const [index, link] of links.entries()) {
    const values = display.rows[index]!;
    const [item, other] = targets.items.filter(item => item.href === link.url && !item.disabled && !item.frame_path
      && item.tag === 'a' && item.actions.includes('click'));
    if (!item?.context || other || !item.label || item.label_truncated || !targets.contexts?.some(c => c.id === item.context && c.kind === 'row'
      && c.label === values[0] && !c.label_truncated) || !link.text.startsWith(values.join(' ') + ' ')
      || !read.outline.includes('| ' + values.join(' | ') + ' | ')) return;
    rows.set(link.url, { values, ref: item.ref, label: item.label });
  }
  return { rows, columns: display.columns, selector: collection.items };
}

function acknowledged(read: Read, previous: Read) {
  const { action, steps } = read;
  if (!steps || !action || action.action_status !== 'acknowledged' || action.view_status !== 'fresh'
    || action.transition !== 'new_document' || action.before_page !== previous.page || action.current_page !== read.page
    || browserTabKey(previous.page) !== browserTabKey(read.page) || action.after_step !== steps.length - 1
    || !['not_requested', 'passed'].includes(String(action.check_status)) || !isBrowserActionTarget(action.target)) return;
  const click = steps.at(-2);
  if (click?.do !== 'click' || click.ref !== action.target.ref || steps.at(-1)?.do !== 'read'
    || steps.some(step => step.url || step.page)) return;
  return action.target;
}

/** One list -> its linked editor -> the same list. No alignment by position,
 * mutable row text or refs across documents. Never infer the cause of a change. */
export function observedRowChange(reads: Read[]) {
  const [before, editor, after] = reads;
  if (reads.length !== 3 || !before || !editor || !after || before.url !== after.url || before.url === editor.url
    || before.steps?.some(step => step.do !== 'read') || editor.steps?.length !== 2
    || !after.steps || after.steps.length < 3 || after.steps.slice(0, -2).some(step => step.do !== 'type')) return;
  const opened = acknowledged(editor, before), submit = acknowledged(after, editor);
  if (opened?.tag !== 'a' || opened.href !== editor.url || submit?.tag !== 'button'
    || !editor.outline.split('\n').some(line => line.startsWith('[button')
      && line.includes('](' + submit.ref + ') [Form route: POST ') && line.includes('[submits its form]'))) return;
  const a = list(before), b = list(after);
  if (!a || !b || a.selector !== b.selector || a.rows.size !== b.rows.size || JSON.stringify(a.columns) !== JSON.stringify(b.columns)) return;
  const left = a.rows.get(editor.url), right = b.rows.get(editor.url);
  if (!left || !right || left.ref !== opened.ref || left.label !== right.label) return;
  for (const [url, row] of a.rows) {
    if (url !== editor.url && JSON.stringify(row.values) !== JSON.stringify(b.rows.get(url)?.values)) return;
  }
  const changed = a.columns.flatMap((column, i) => left.values[i] !== right.values[i]
    ? [{ column, before: left.values[i]!, after: right.values[i]! }] : []);
  if (!changed.length) return;
  const unchanged = a.columns.flatMap((column, i) => left.values[i] === right.values[i]
    ? [{ column, value: right.values[i]! }] : []);
  return { before_observation: before.observation, after_observation: after.observation, changed, unchanged };
}
