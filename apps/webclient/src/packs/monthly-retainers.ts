import type {
  RetainerCloseRequest, RetainerCloseReceipt, RetainerEngagement, RetainerEngagementPage, RetainerMonthRequest,
  RetainerMonthReview, RetainerReminder, RetainerSaveRequest,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { recordsRecordAddress } from '../data/records-navigation.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { packAppViewAddress } from './pack-app-navigation.js';

export interface MonthlyRetainerCallers {
  engagements(input: { cursor?: string }): Promise<RetainerEngagementPage>;
  review(input: RetainerMonthRequest): Promise<RetainerMonthReview>;
  save(input: RetainerSaveRequest): Promise<RetainerMonthReview>;
  close(input: RetainerCloseRequest): Promise<RetainerCloseReceipt>;
}

export const retainerHours = (minutes: number): string => {
  const remainder = minutes % 60;
  return Math.floor(minutes / 60) + ' h' + (remainder ? ' ' + remainder + ' min' : '');
};
const hoursInput = (minutes: number) => String(Math.round(minutes * 100 / 60) / 100);
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/u;

export function openMonthlyRetainers(
  doc: Document, callers: MonthlyRetainerCallers, signal: AbortSignal, initial?: RetainerReminder,
) {
  const ui = createFilePickerDialog<never>(doc, 'Monthly retainers', signal);
  ui.body.parentElement!.setAttribute('data-monthly-retainers', '');
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] => {
    const value = doc.createElement(tag);
    if (text !== undefined) value.textContent = text;
    return value;
  };
  const button = (text: string) => {
    const value = element('button', text);
    value.type = 'button';
    return value;
  };
  const label = (title: string, field: HTMLElement) => {
    const named = element('label', title);
    named.append(field);
    return named;
  };
  const input = (type: string, step?: string) => {
    const field = element('input');
    field.type = type;
    if (step !== undefined) field.step = step;
    return field;
  };
  const selection = element('select');
  const month = input('month');
  month.placeholder = 'YYYY-MM';
  const inspect = button('Review month');
  const more = button('More engagements');
  const status = element('p'); status.setAttribute('role', 'status'); status.tabIndex = -1; status.hidden = true;
  const selectors = element('div'); selectors.className = 'retainer-selectors';
  const engagementLabel = label('Engagement', selection);
  engagementLabel.className = 'retainer-engagement';
  const monthLabel = label('Month', month);
  monthLabel.className = 'retainer-month';
  selectors.append(engagementLabel, monthLabel, inspect, more);

  const content = element('div'); content.className = 'retainer-review';
  const confirmation = element('div');
  confirmation.className = 'retainer-confirmation';
  confirmation.id = 'retainer-close-confirmation';
  confirmation.tabIndex = -1;
  confirmation.hidden = true;
  const confirmScope = element('strong');
  const confirmEffect = element('p');
  confirmation.append(confirmScope, confirmEffect);
  const finish = button('Close month…');
  finish.className = 'retainer-primary';
  const discard = button('Back to review'); discard.hidden = true;
  const footer = element('footer'); footer.className = 'retainer-footer';
  ui.cancel.textContent = 'Close';
  ui.body.before(element('style', RETAINER_STYLES));
  ui.body.append(status, selectors, content);
  ui.actions.before(footer);
  footer.append(confirmation, ui.actions);
  ui.actions.append(discard, finish);

  let choices: RetainerEngagement[] = initial ? [initial.engagement] : [];
  let nextCursor: string | undefined;
  let rosterLoaded = false;
  let reviewed: RetainerMonthReview | undefined;
  let busy: 'read' | 'write' | undefined;
  let confirming = false;
  let retry: RetainerCloseRequest | undefined;

  const report = (message: string, focus = false) => {
    status.textContent = message;
    status.hidden = !message;
    if (focus && message) status.focus();
  };
  const syncControls = () => {
    const locked = !!busy || !!retry || confirming;
    selection.disabled = month.disabled = !!busy || confirming || !!retry;
    inspect.textContent = rosterLoaded ? 'Review month' : 'Retry engagements';
    inspect.disabled = locked || (rosterLoaded && (!selection.value || !monthPattern.test(month.value)));
    more.hidden = !nextCursor;
    more.disabled = locked;
    ui.cancel.disabled = busy === 'write';
    for (const control of content.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input,button')) control.disabled = locked;
    finish.hidden = !reviewed?.can_close;
    finish.disabled = !!busy;
    finish.textContent = busy === 'write' ? 'Saving…' : retry ? 'Retry close' : confirming ? 'Confirm close' : 'Close month…';
    discard.hidden = !confirming || !!retry;
    discard.disabled = !!busy;
    confirmation.hidden = !confirming;
    if (confirming) finish.setAttribute('aria-describedby', confirmation.id);
    else finish.removeAttribute('aria-describedby');
  };

  const addresses = { publisher: 'recued-core', pack_slug: 'billable-hours' };
  const money = (review: RetainerMonthReview, cents: number) =>
    new Intl.NumberFormat(undefined, { style: 'currency', currency: review.terms?.currency ?? review.engagement.currency }).format(cents / 100);

  const paintReview = () => {
    content.replaceChildren();
    const data = reviewed;
    if (!data) { syncControls(); return; }
    const totals = element('p', data.terms
      ? retainerHours(data.used_minutes) + ' used of ' + retainerHours(data.terms.included_minutes)
        + ' · ' + retainerHours(data.remaining_minutes) + ' left · ' + retainerHours(data.overage_minutes) + ' over'
      : retainerHours(data.used_minutes) + ' logged');
    totals.className = 'retainer-usage';
    const overview = element('section');
    overview.className = 'retainer-overview';
    overview.setAttribute('aria-label', 'Reviewed month');
    overview.append(totals);
    if (data.terms) overview.append(element('p', 'Overage · ' + money(data, data.overage_amount_cents)));
    if (data.warning) overview.append(element('p', data.warning));
    if (data.closed) {
      overview.append(element('p', 'Closed ' + new Date(data.closed.closed_at).toLocaleDateString()));
      if (data.closed.item_id) {
        const pending = element('a', 'Open pending item');
        pending.href = recordsRecordAddress({ owner: { publisher: 'recued-core', pack_slug: 'invoice-book' },
          entity: 'billable_item', id: data.closed.item_id });
        const list = element('a', 'Open pending items in Invoice Book');
        list.href = packAppViewAddress('invoice-book', 'list-pending-items').hash;
        const links = element('p');
        links.append(pending, doc.createTextNode(' · '), list);
        overview.append(links);
      }
    } else {
      const terms = element('details');
      terms.open = !data.terms;
      const hours = input('number', '0.01'); hours.min = '0.01'; hours.required = true;
      const rate = input('number', '0.01'); rate.min = '0.01'; rate.required = true;
      const threshold = input('number', '1'); threshold.min = '1'; threshold.max = '100'; threshold.required = true;
      hours.value = data.terms ? hoursInput(data.terms.included_minutes) : '';
      rate.value = data.terms?.currency === data.engagement.currency ? String(data.terms.overage_rate_cents / 100) : '';
      threshold.value = String(data.terms?.alert_percent ?? 80);
      const form = element('form'); form.className = 'retainer-terms-form';
      const submit = element('button', 'Save terms'); submit.type = 'submit';
      form.append(label('Included hours per month', hours), label('Overage rate per hour (' + data.engagement.currency + ')', rate),
        label('Remind me at (%)', threshold), submit);
      form.addEventListener('submit', ev => {
        ev.preventDefault();
        if (busy || retry || confirming || reviewed !== data || !form.reportValidity()) return;
        const selection = inputFor(data);
        if (!selection) return;
        void run('write', 'Saving terms…', async () => {
          reviewed = await callers.save({ ...selection, review_revision: data.revision,
            terms: { starts_month: data.month, included_minutes: Math.round(hours.valueAsNumber * 60),
              overage_rate_cents: Math.round(rate.valueAsNumber * 100), alert_percent: threshold.valueAsNumber } });
          report('Terms saved from ' + data.month + '.', true);
          paintReview();
        });
      });
      terms.append(element('summary', 'Retainer terms'), element('p', 'Apply these terms from ' + data.month + '.'), form);
      overview.append(terms);
    }
    content.append(overview);
    if (data.entries.length > 0) {
      const entries = element('details');
      entries.className = data.terms ? 'retainer-ledger retainer-ledger--allocated' : 'retainer-ledger';
      const headings = element('div');
      headings.className = 'retainer-entry-headings';
      headings.setAttribute('aria-hidden', 'true');
      headings.append(element('span', 'Work'), element('span', 'Date'), element('span', 'Logged'));
      if (data.terms) headings.append(element('span', 'Covered'), element('span', 'Overage'));
      const rows = element('ul');
      rows.className = 'retainer-entries';
      rows.setAttribute('role', 'list');
      const field = (name: string, value: Node | string) => {
        const cell = element('span');
        const caption = element('span', name + ' ');
        caption.className = 'retainer-entry-caption';
        cell.append(caption, value);
        return cell;
      };
      for (const row of data.entries) {
        const item = element('li');
        item.className = 'retainer-entry';
        const link = element('a', row.description || row.worked_on);
        link.href = recordsRecordAddress({ owner: addresses, entity: 'entry', id: row.id });
        const date = element('time', row.worked_on); date.dateTime = row.worked_on;
        const allocation = element('span'); allocation.className = 'retainer-entry-data';
        allocation.append(field('Date', date), field('Logged', retainerHours(row.minutes)));
        if (data.terms) {
          allocation.append(field('Covered', retainerHours(row.included_minutes)), field('Overage', retainerHours(row.overage_minutes)));
        }
        item.append(link, allocation);
        rows.append(item);
      }
      entries.append(element('summary', 'Logged time (' + data.entries.length + ')'), headings, rows);
      content.append(entries);
    }
    syncControls();
  };
  const inputFor = (review: RetainerMonthReview): RetainerMonthRequest | undefined => {
    const item = choices.find(choice => choice.id === review.engagement.id);
    return item ? { engagement_id: item.id, engagement_revision: item.revision, month: review.month } : undefined;
  };

  const run = async (kind: 'read' | 'write', message: string, work: () => Promise<void>) => {
    if (busy || !ui.alive()) return;
    busy = kind;
    report(message);
    syncControls();
    try { await work(); }
    catch (err) {
      if (!ui.alive()) return;
      const error = classifyRpcError(err);
      if (error.code === 'resource_changed' || error.code === 'records_conflict' || error.code === 'bad_request'
        || error.code === 'not_configured' || error.code === 'unauthorized') {
        retry = undefined;
        confirming = false;
        if (kind === 'write') { reviewed = undefined; paintReview(); }
      }
      report(error.copy + (retry ? ' Retry close to check whether it was saved.' : ''), true);
    } finally {
      busy = undefined;
      if (ui.alive()) syncControls();
    }
  };

  const amendChoices = (page: RetainerEngagementPage) => {
    if (!ui.alive()) return;
    rosterLoaded = true;
    const selected = selection.value || initial?.engagement.id;
    choices = [...new Map([...choices, ...page.engagements].map(item => [item.id, item])).values()];
    selection.replaceChildren(...choices.map(item => {
      const option = element('option', item.label + ' · ' + item.client); option.value = item.id; return option;
    }));
    if (selected && choices.some(item => item.id === selected)) selection.value = selected;
    month.value ||= initial?.month ?? page.current_month;
    nextCursor = page.next_cursor;
  };

  const loadMonth = async (focus: boolean) => {
    const item = choices.find(choice => choice.id === selection.value);
    if (!item) { report('Create an engagement in Billable Hours to set up a retainer.'); return; }
    const view = await callers.review({ engagement_id: item.id, engagement_revision: item.revision, month: month.value });
    if (!ui.alive()) return;
    if (view.engagement.id !== item.id || view.month !== month.value) throw new Error('The server returned a different month.');
    reviewed = view;
    paintReview();
    report(focus ? 'Month reviewed.' : '', focus);
  };

  inspect.addEventListener('click', () => {
    void run('read', 'Reviewing logged time…', async () => {
      amendChoices(await callers.engagements({}));
      await loadMonth(true);
    });
  });
  for (const field of [selection, month]) field.addEventListener('change', () => {
    reviewed = undefined;
    report('');
    paintReview();
  });
  more.addEventListener('click', () => {
    void run('read', 'Loading engagements…', async () => { amendChoices(await callers.engagements({ cursor: nextCursor })); report(''); });
  });
  discard.addEventListener('click', () => {
    confirming = false;
    syncControls();
    finish.focus({ preventScroll: true });
  });
  finish.addEventListener('click', () => {
    const data = reviewed;
    if (!data?.can_close || busy) return;
    if (!confirming) {
      confirming = true;
      confirmScope.textContent = data.engagement.label + ' · ' + data.engagement.client + ' · ' + data.month;
      confirmEffect.textContent = data.overage_amount_cents > 0
        ? 'Closing locks the included and overage hours and prepares a pending overage of ' + money(data, data.overage_amount_cents) + '.'
        : 'Closing saves coverage and locks the billable time. Overage is ' + money(data, data.overage_amount_cents) + '.';
      syncControls();
      confirmation.focus({ preventScroll: true });
      return;
    }
    const selected = inputFor(data);
    if (!selected) return;
    retry ??= { ...selected, review_revision: data.revision };
    const request = retry;
    void run('write', 'Closing the month…', async () => {
      const closed = await callers.close(request);
      if (!ui.alive()) return;
      retry = undefined; confirming = false;
      reviewed = { ...data, can_close: false, closed };
      paintReview();
      report(closed.item_id ? 'Month closed. The overage is ready in Invoice Book.' : 'Month closed.', true);
    });
  });

  ui.show();
  if (ui.alive()) {
    ui.actions.prepend(ui.cancel);
    ui.cancel.focus();
    void run('read', 'Loading engagements…', async () => {
      amendChoices(await callers.engagements({}));
      await loadMonth(false);
    });
  }
  return { result: ui.result, writing: () => busy === 'write' };
}

const RETAINER_STYLES = `
dialog[data-chat-file-picker][data-monthly-retainers] { max-height:calc(100dvh - 32px); }
[data-monthly-retainers] .retainer-selectors,
[data-monthly-retainers] .retainer-terms-form { display:grid; gap:8px; }
[data-monthly-retainers] .retainer-selectors label {
  display:grid; grid-template-columns:6.4rem minmax(0,1fr); gap:8px; min-width:0;
}
[data-monthly-retainers] .retainer-selectors :is(select,input),
[data-monthly-retainers] .retainer-terms-form input {
  box-sizing:border-box; width:100%; min-width:0; min-height:38px; padding:7px 8px;
  border:1px solid var(--border); border-radius:6px; background:var(--surface); color:var(--fg); font:inherit;
}
[data-monthly-retainers] :is(.retainer-selectors,.retainer-terms-form)>button { justify-self:start; margin:0; min-height:38px; }
[data-monthly-retainers] .retainer-review { display:grid; gap:12px; min-width:0; margin-block-start:12px; }
[data-monthly-retainers] .retainer-review:empty { display:none; }
[data-monthly-retainers] .retainer-overview {
  min-width:0; padding:12px; border:1px solid var(--border); border-radius:10px; background:var(--surface-sunk);
}
[data-monthly-retainers] .retainer-overview>p { margin:0 0 8px; }
[data-monthly-retainers] .retainer-overview>p:last-child { margin-block-end:0; }
[data-monthly-retainers] .retainer-usage { font-weight:600; }
[data-monthly-retainers] .retainer-terms-form label { display:grid; gap:4px; }
[data-monthly-retainers] .retainer-review summary { padding-block:6px; cursor:pointer; font-weight:600; }
[data-monthly-retainers] .retainer-entry-headings { display:none; }
[data-monthly-retainers] .retainer-entries { margin:0; padding:0; list-style:none; }
[data-monthly-retainers] .retainer-entry { padding:8px 0; border-block-start:1px solid var(--border); }
[data-monthly-retainers] .retainer-entry>a { color:var(--accent); }
[data-monthly-retainers] .retainer-entry-data {
  display:flex; flex-wrap:wrap; gap:2px 8px; font-size:.8125rem; font-variant-numeric:tabular-nums;
}
[data-monthly-retainers] .retainer-entry-caption { color:var(--fg-muted); }
[data-monthly-retainers] .retainer-footer { flex:none; }
[data-monthly-retainers] .retainer-confirmation {
  margin-block-start:12px; max-height:min(28dvh,10rem); overflow:auto; overflow-wrap:anywhere;
  padding:8px 10px; border:1px solid var(--border); border-radius:8px; background:var(--surface-sunk);
}
[data-monthly-retainers] .retainer-confirmation p { margin:4px 0 0; }
[data-monthly-retainers] .file-picker-actions .retainer-primary {
  border-color:var(--accent); background:var(--accent); color:var(--on-accent);
}
@media (max-width:359px) {
  [data-monthly-retainers] .retainer-selectors label { grid-template-columns:minmax(0,1fr); gap:4px; }
}
@media (min-width:1280px) and (min-height:560px) and (hover:hover) and (pointer:fine) {
  dialog[data-chat-file-picker][data-monthly-retainers] { width:min(68rem,calc(100vw - 48px)); max-height:calc(100dvh - 36px); }
  [data-monthly-retainers] .file-picker-body { display:flex; flex-direction:column; overflow:hidden; }
  [data-monthly-retainers] .file-picker-body>[role=status] { flex:none; }
  [data-monthly-retainers] .retainer-selectors { display:flex; flex:none; flex-wrap:wrap; align-items:end; gap:10px; }
  [data-monthly-retainers] .retainer-selectors label { grid-template-columns:minmax(0,1fr); gap:4px; }
  [data-monthly-retainers] .retainer-engagement { flex:1 1 15rem; }
  [data-monthly-retainers] .retainer-month { flex:0 1 11rem; }
  [data-monthly-retainers] .retainer-review { grid-template-rows:minmax(0,1fr); min-height:0; }
  [data-monthly-retainers] .retainer-review:has(.retainer-ledger) { grid-template-columns:minmax(16rem,.9fr) minmax(0,2fr); }
  [data-monthly-retainers] :is(.retainer-overview,.retainer-ledger) { min-height:0; min-width:0; overflow:auto; overscroll-behavior:contain; }
  [data-monthly-retainers] .retainer-ledger {
    --retainer-columns:minmax(0,1fr) 5.8rem 4.6rem; --retainer-summary-height:2.25rem;
    scroll-padding-block-start:calc(var(--retainer-summary-height) + 2.25rem);
  }
  [data-monthly-retainers] .retainer-ledger--allocated { --retainer-columns:minmax(0,1fr) 5.8rem repeat(3,4.6rem); }
  [data-monthly-retainers] .retainer-ledger>summary,
  [data-monthly-retainers] .retainer-entry-headings { position:sticky; z-index:1; background:var(--surface); }
  [data-monthly-retainers] .retainer-ledger>summary {
    top:0; box-sizing:border-box; min-height:var(--retainer-summary-height);
  }
  [data-monthly-retainers] :is(.retainer-entry-headings,.retainer-entry) {
    display:grid; grid-template-columns:var(--retainer-columns); align-items:start; gap:8px; padding:8px 6px;
  }
  [data-monthly-retainers] .retainer-entry-headings {
    top:var(--retainer-summary-height); font-size:.8125rem; font-weight:600; color:var(--fg-muted);
  }
  [data-monthly-retainers] .retainer-entry-data { display:contents; font-size:inherit; }
  [data-monthly-retainers] .retainer-entry-data>span:nth-child(n+2),
  [data-monthly-retainers] .retainer-entry-headings>span:nth-child(n+3) { text-align:right; }
  [data-monthly-retainers] .retainer-entry-caption {
    position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap;
  }
}
`;
