import { formatExactDateTime } from '@recued/ui-shared';
import type {
  AssetEvidence, AssetReadingCorrectionReview as Review, AssetReadingEquipment, AssetReadingHistoryEntry as Entry,
  AssetReadingRuleImpact as Impact, AssetReadingSample as Sample,
} from '@recued/contracts';
import { renderIcon } from '@recued/ui-shared/icon-render';
import { renderAssetSource } from './asset-provenance.js';
import { readingValueWords } from './reading-words.js';
import { yoursCalendarDate, yoursDateTime } from './yours-dates.js';
import { yoursNode as node } from './yours-view.js';

export type Evidence = (parent: HTMLElement, evidence: readonly AssetEvidence[]) => void;
export const amount = (sample: Pick<Sample, 'value' | 'unit'>) => readingValueWords(sample.value, sample.unit);
export const readingTime = (at: number) => yoursDateTime(at);
const same = (a: Sample | null, b: Sample | null) => a?.as_of === b?.as_of && a?.value === b?.value && a?.unit === b?.unit;
export function equipment(parent: HTMLElement, asset: AssetReadingEquipment) {
  const identity = node(parent, 'div', 'kit-name');
  node(identity, 'strong', '', asset.name);
  if (asset.serial_number) node(identity, 'code', '', asset.serial_number);
}
export function readingDetails(parent: HTMLElement, row: Entry, evidence: Evidence, selected = false) {
  const bar = node(parent, 'div', 'rh-reading');
  node(bar, selected ? 'strong' : 'h3', 'rh-value', amount(row.reading));
  const time = node(bar, 'time', 'rh-time', readingTime(row.reading.as_of));
  time.dateTime = new Date(row.reading.as_of).toISOString(); time.title = formatExactDateTime(row.reading.as_of);
  if (row.source) renderAssetSource(parent, row.source, `history-${selected ? 'choice' : 'row'}:${row.revision}`);
  else node(parent, 'small', 'yours-muted', 'Source unavailable');
  evidence(parent, row.reading.evidence);
}
export function currentValue(host: HTMLElement, label: string, value: Sample | null) {
  const line = node(host, 'div', 'kit-line rh-current');
  node(line, 'span', 'yours-muted', label);
  const reading = node(line, 'div', '');
  node(reading, 'strong', '', value ? amount(value) : 'No current reading');
  if (value) node(reading, 'small', 'rh-time', readingTime(value.as_of));
}

function outcome(impact: Impact, today: string) {
  switch (impact.effect) {
    case 'opens': return impact.due_on === today ? 'Opens a task today' : 'Opens a task';
    case 'stays': return 'Task stays open';
    case 'fulfills': return 'Marks task fulfilled';
    case 'cancels': return 'Cancels task';
    case 'none': return 'No new task';
  }
}
export function outcomeSummary(review: Review) {
  const affected = review.impacts.filter(impact => impact.effect !== 'none');
  if (!affected.length) return 'No change in Due';
  return affected.length === 1 ? outcome(affected[0]!, review.today) : `${affected.length} tasks to review`;
}
function impactDetails(impact: Impact, current: Sample | null) {
  const { prior, target, due_on, estimated } = impact;
  const parts: string[] = [];
  if (prior && current) {
    const change = prior.value === current.value ? 'stay at ' + amount(current)
      : `${current.value > prior.value ? 'rise' : 'fall'} from ${amount(prior)} to ${amount(current)}`;
    parts.push(`The last two readings used by this rule ${change}.`);
  }
  if (target) {
    if (!current || target.unit !== current.unit) parts.push(`The rule needs a reading in ${target.unit}.`);
    else if (target.direction === 'rising' ? current.value >= target.value : current.value <= target.value)
      parts.push(`The reading has reached the ${amount(target)} target.`);
    else parts.push(`The reading hasn’t reached the ${amount(target)} target.`);
  }
  if (impact.effect === 'stays' && !prior && target && current?.unit === target.unit && !due_on)
    parts.push('There’s no earlier reading to establish a change in direction.');
  if (due_on && impact.effect !== 'cancels' && impact.effect !== 'fulfills')
    parts.push(`${estimated ? 'Estimated due date' : 'Due'} · ${yoursCalendarDate(due_on)}.`);
  return parts.join(' ');
}

export function decision(host: HTMLElement, review: Review, evidence: Evidence) {
  const { entry, current_before, current_after, impacts } = review;
  const title = node(host, 'h3', 'move-title');
  node(title, 'span', 'move-icon').innerHTML = renderIcon('task', undefined, { decorative: true, size: 20 });
  node(title, 'span', '', entry.correction ? 'Review restoration' : 'Review correction');
  const choice = node(host, 'div', 'kit-impact rh-choice');
  equipment(choice, review.asset);
  readingDetails(choice, entry, evidence, true);
  const comparison = node(host, 'div', 'kit-summary');
  if (same(current_before, current_after)) currentValue(comparison, 'Current stays', current_after);
  else {
    currentValue(comparison, 'Before', current_before);
    currentValue(comparison, 'After', current_after);
  }
  const due = node(host, 'div', 'rh-impacts');
  node(due, 'h4', 'rh-kicker', 'Due');
  if (!impacts.length) node(due, 'p', 'yours-muted', 'No task rule uses this reading.');
  for (const impact of impacts) {
    const box = node(due, 'div', 'kit-impact rh-effect ' + impact.effect);
    node(box, 'strong', '', outcome(impact, review.today));
    node(box, 'span', '', impact.title);
    const details = impactDetails(impact, current_after);
    if (details) node(due, 'p', 'yours-muted', details);
  }
  node(host, 'p', 'rh-hint', entry.correction ? 'Trends and rule checks will include this reading again.'
    : 'Trends and rule checks will skip this reading. The original and its evidence stay in history.');
}

// A small time series. Scale by elapsed time and compare only like units.
// The text above and beside it remains authoritative for sparse or mixed data.
export function plot(host: HTMLElement, series: Sample[], review?: Review) {
  const selected = review?.entry.reading;
  const unit = selected?.unit ?? series[0]?.unit;
  const values = series.filter(row => row.unit === unit).slice(0, 6).reverse();
  if (selected && review?.entry.correction && !values.some(row => same(row, selected))) values.unshift(selected);
  const excluded = selected && !review?.entry.correction ? selected : undefined;
  const points = excluded ? [...values, excluded].sort((a, b) => a.as_of - b.as_of) : values;
  if (points.length < 2 || !unit) {
    node(host, 'p', 'rh-hint', !values.length ? 'No readings to plot in this unit.' : 'One reading in this unit. A trend needs two.');
    return;
  }
  const first = points[0]!, last = points.at(-1)!;
  const targets = review?.impacts.flatMap(i => i.target?.unit === unit ? [i.target.value] : []) ?? [];
  const target = new Set(targets).size === 1 ? targets[0] : undefined;
  const range = [...points.map(p => p.value), ...targets];
  const min = Math.min(...range), max = Math.max(...range);
  const x = (p: Sample) => 39 + 362 * (p.as_of - first.as_of) / (last.as_of - first.as_of || 1);
  const y = (v: number) => max === min ? 69 : 108 - 74 * (v - min) / (max - min);
  const doc = host.ownerDocument;
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 440 160');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', points.map(p => `${readingTime(p.as_of)} · ${amount(p)}${p === excluded ? ' excluded' : ''}`).join(', '));
  function shape(tag: string, style: string, attrs: Record<string, number | string>, label?: string) {
    const el = doc.createElementNS(svg.namespaceURI, tag);
    el.setAttribute('class', style);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    if (label) el.textContent = label;
    svg.append(el);
  }
  for (const y of [34, 71, 108]) shape('line', 'rh-gridline', { x1: 4, x2: 436, y1: y, y2: y });
  if (target !== undefined) shape('line', 'rh-target', { x1: 4, x2: 436, y1: y(target), y2: y(target) });
  if (values.length > 1) shape('polyline', 'rh-line', { points: values.map(p => `${x(p)},${y(p.value)}`).join(' ') });
  const compact = (p: Sample) => new Date(p.as_of).toLocaleString(undefined,
    last.as_of - first.as_of >= 86_400_000 ? { month: 'short', day: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
  let labelEnd = -Infinity;
  for (const p of points) {
    const cx = x(p), cy = y(p.value);
    shape('circle', p === excluded ? 'rh-off' : 'rh-dot', { cx, cy, r: p === excluded ? 10 : 7 });
    if (p === excluded) shape('text', 'rh-cross', { x: cx, y: cy + 5 }, '×');
    if (cx - labelEnd < 86 || (p !== last && x(last) - cx < 86)) continue;
    if (String(p.value).length <= 6) shape('text', p === excluded ? 'rh-number rh-cross' : 'rh-number', { x: cx, y: cy - 16 }, String(p.value));
    if (compact(first) !== compact(last)) shape('text', 'rh-axis', { x: cx, y: 146 }, compact(p));
    labelEnd = cx;
  }
  host.append(svg);
  const legend = node(host, 'div', 'rh-legend');
  if (values.length) node(legend, 'span', '', 'Included · ' + unit);
  if (excluded) node(legend, 'span', 'off', 'Excluded');
  if (target !== undefined) node(legend, 'span', 'target', amount({ value: target, unit }) + ' target');
}
