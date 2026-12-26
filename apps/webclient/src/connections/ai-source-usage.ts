/** An open editor can outlive a UTC day. Read local counters again at the
 * boundary, once per current day, without polling any provider. */
export function onTokenDayEnd(doc: Document, day: string, reload: () => void) {
  const win = doc.defaultView;
  const now = Date.now();
  if (!win?.setTimeout || day !== new Date(now).toISOString().slice(0, 10)) return;
  const delay = Date.parse(day + 'T00:00:00Z') + 86_400_000 - now;
  const timer = win.setTimeout(reload, delay + 100);
  return () => win.clearTimeout(timer);
}

/** A local UTC-day snapshot. Provider points, credit windows and retry
 * times have separate units and are shown by the account controls. */
export function renderTokenUsage(
  doc: Document, parent: HTMLElement, label: string, day: string, used: number, limit?: number, now = Date.now(),
) {
  const el = doc.createElement('div');
  el.className = 'rq-ai-usage';
  const total = doc.createElement('span');
  const period = day === new Date(now).toISOString().slice(0, 10) ? 'today' : 'on ' + day + ' UTC';
  const capped = limit !== undefined && limit > 0;
  total.textContent = used.toLocaleString() + (capped ? ' of ' + limit.toLocaleString() : '') + ' tokens ' + period;
  el.appendChild(total);
  const detail = doc.createElement('span');
  if (capped) {
    const left = Math.max(0, limit - used);
    const bar = doc.createElement('progress');
    bar.setAttribute('aria-label', label + ' daily token usage');
    bar.max = limit;
    bar.value = Math.min(limit, used);
    bar.setAttribute('aria-valuetext', total.textContent);
    el.setAttribute('data-limit', left === 0 ? 'reached' : 'active');
    el.appendChild(bar);
    detail.textContent = (left ? left.toLocaleString() + ' left' : 'Daily limit reached') + ' · Resets at midnight UTC';
  } else detail.textContent = 'No daily token limit';
  el.appendChild(detail);
  parent.appendChild(el);
  return el;
}
