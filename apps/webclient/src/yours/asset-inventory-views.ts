import {
  assetInventoryHref, hasAssetInventoryDiscrepancy, sameInventoryIdentity,
  type AssetInventoryCount, type AssetInventoryIdentity, type AssetInventoryItem, type AssetInventoryPage, type AssetInventoryState,
} from '@recued/contracts';
import { e } from '@recued/ui-shared/template';
import { returnDateWords, yoursDateTime } from './yours-dates.js';

export const inventoryLabel = (identity: AssetInventoryIdentity) =>
  identity.name + (identity.serial_number ? ' · ' + identity.serial_number : '');

const amount = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');

export function inventoryList(page: AssetInventoryPage, offset: number) {
  if (!page.counts.length && !offset) return `<section class="inventory-card">
    <h2>Start your first count</h2>
    <p>Choose equipment, mark what you find and create follow-ups for anything missing. You can pause and resume at any time.</p>
  </section>`;
  const group = (open: boolean) => {
    const rows = page.counts.filter(row => (row.finished_at === null) === open);
    return rows.length ? `<section class="inventory-card">
      <h2>${open ? 'In progress' : 'Finished'}</h2>
      <ul>${rows.map(row => `<li><a class="inventory-entry" href="${assetInventoryHref(row.id)}" aria-label="${e(row.title)}">
        <span><strong>${e(row.title)}</strong><small>${amount(row.asset_count, 'item')} · ${open ? 'Started' : 'Finished'}
          ${e(yoursDateTime(row.finished_at ?? row.started_at))}</small></span><b>${open ? 'Resume' : 'View'} →</b>
      </a></li>`).join('')}</ul></section>` : '';
  };
  return group(true) + group(false) + `<div class="inventory-actions">
    ${offset ? '<button type="button" data-list-page="prev">Previous</button>' : ''}
    ${page.next_offset === undefined ? '' : '<button type="button" data-list-page="next">Next</button>'}
  </div>`;
}

/** `day`: the owner's day the state is of. */
function custody(state: AssetInventoryState, day: string | undefined): string {
  if (state.status === 'unavailable') return 'Asset record unavailable';
  const labels: string[] = [];
  if (state.loan) {
    const { borrower, due_on, kit } = state.loan;
    labels.push('On loan' + (kit ? ' with ' + kit : '') + (borrower ? ' to ' + borrower : '')
      + (due_on ? ' · ' + returnDateWords(due_on, day) : ' · No return date'));
  } else if (state.status === 'lent') labels.push('Marked lent · No open loan on file');
  if (state.repair) labels.push('Repair hold · ' + state.repair.description);
  if (state.status === 'lost') labels.push('Marked lost');
  return labels.join(' · ');
}

const compare = (before: string, after: string, closed: boolean) => `<div class="inventory-change">
  <div><small>At start</small><strong>${e(before)}</strong></div>
  <div><small>${closed ? 'At finish' : 'Now'}</small><strong>${e(after)}</strong></div>
</div>`;

function itemRow(item: AssetInventoryItem, index: number, phase: 'count' | 'review' | 'finished', checked: boolean, days: AssetInventoryCount['days']) {
  const identity = item.current_identity ?? item;
  const current = inventoryLabel(identity);
  const unavailable = item.current.status === 'unavailable';
  const different = !sameInventoryIdentity(identity, item);
  const label = e(current);
  const state = custody(item.current, days?.current);
  const opening = custody(item.at_start, days?.at_start);
  const closed = phase === 'finished';
  const custodyChanged = item.custody_changed ?? (item.changed && !different);
  const finding = item.finding === 'seen' ? 'Seen' : item.finding === 'not_found' ? 'Not found' : 'Unchecked';
  const decide = phase === 'count' || (!closed && (item.recheck_required || !item.finding || different));
  const follow = phase === 'review' && hasAssetInventoryDiscrepancy(item);
  const none = 'No loan or repair hold';
  return `<li data-inventory-item="${index}"${item.recheck_required ? ' data-recheck' : ''}>
    <div class="inventory-item-identity">
      <h3>${e(identity.name)}</h3>
      ${!different && identity.serial_number ? `<small>${unavailable ? 'Serial at start' : 'Serial'} ${e(identity.serial_number)}</small>` : ''}
    </div>
    <div class="inventory-item-state">
      <span class="inventory-finding" data-state="${item.finding ?? 'unchecked'}">${finding}</span>
      ${closed && item.checked_at !== null ? `<small>${e(yoursDateTime(item.checked_at))}</small>` : ''}
      ${!custodyChanged && state ? `<p>${e(state)}</p>` : ''}
    </div>
    ${different ? compare(inventoryLabel(item), current, closed) : ''}
    ${custodyChanged ? state !== opening ? compare(opening || none, state || none, closed)
      : `<p class="inventory-changed">Custody changed during the count and returned to its starting state. ${e(state || none)}.</p>` : ''}
    ${item.recheck_required ? '<p class="inventory-changed">The name or serial changed after this check. Confirm the finding or clear it.</p>'
      : different && !closed && !item.finding ? '<p class="inventory-changed">Check the current name and serial before marking this item.</p>' : ''}
    ${different && phase === 'count' ? `<div data-original-match hidden>
      <p>Only the details at the start match this search.</p>
      <button type="button" data-show-current>Show current equipment</button>
    </div>` : ''}
    ${decide ? `<div class="inventory-actions">
      <button type="button" data-finding="seen"${unavailable ? ' disabled' : ''} aria-label="Mark ${e(identity.name)} seen${identity.serial_number ? ' · ' + e(identity.serial_number) : ''}" aria-pressed="${item.finding === 'seen' && !item.recheck_required}">${item.recheck_required ? 'Confirm seen' : 'Seen'}</button>
      <button type="button" data-finding="not_found" aria-label="Mark ${e(identity.name)} not found${identity.serial_number ? ' · ' + e(identity.serial_number) : ''}" aria-pressed="${item.finding === 'not_found' && !item.recheck_required}">${item.recheck_required ? 'Confirm not found' : 'Not found'}</button>
      ${item.finding ? `<button type="button" data-finding="clear" aria-label="Clear finding for ${label}">Clear</button>` : ''}
    </div>` : ''}
    ${follow ? `<label><input type="checkbox" data-follow-up="${index}"${checked ? ' checked' : ''}>
      <span>Create follow-up for ${label}</span></label>` : ''}
  </li>`;
}

export function countView(view: AssetInventoryCount, reviewing: boolean, selected: Set<string>, term: string) {
  const closed = view.finished_at !== null;
  const seen = view.items.filter(item => item.finding === 'seen').length;
  const missing = view.items.filter(item => item.finding === 'not_found').length;
  const unchecked = view.items.length - seen - missing;
  const progress = `<div class="inventory-progress">
    <progress value="${seen + missing}" max="${view.items.length}" aria-label="Equipment checked"></progress>
    <p data-inventory-progress>${seen} seen · ${missing} not found · ${unchecked} unchecked</p>
  </div>`;
  const rows = view.items.map((item, index) => ({ item,
    html: itemRow(item, index, closed ? 'finished' : reviewing ? 'review' : 'count', selected.has(item.asset_id), view.days) }));
  const roster = () => `<ul class="inventory-items inventory-count-items">${rows.map(row => row.html).join('')}</ul>`;
  if (closed) {
    const tasks = view.items.filter(item => item.task_id);
    return `${progress}<section class="inventory-card inventory-result">
      <h2>${tasks.length ? amount(tasks.length, 'follow-up') + ' created' : 'No follow-ups created'}</h2>
      <ul>${tasks.map(item => {
        const label = e(inventoryLabel(item.current_identity ?? item));
        return `<li><a class="inventory-entry" href="#data/task/${e(encodeURIComponent(item.task_id!))}" aria-label="Open follow-up for ${label}"><strong>${label}</strong><b>Open task →</b></a></li>`;
      }).join('')}</ul>
      <small>Finished ${e(yoursDateTime(view.finished_at!))}</small>
    </section><details class="inventory-card"><summary>Count record · ${amount(view.items.length, 'item')}</summary>${roster()}</details>`;
  }
  if (!reviewing) return `
    <div class="inventory-count-tools">
      ${progress}
      <input type="search" aria-label="Find in count" placeholder="Find item" title="Search by name or serial" maxlength="200" value="${e(term)}">
      <select aria-label="Show equipment" data-inventory-filter>
        <option value="all">All items</option><option value="unchecked">Unchecked</option>
        <option value="not_found">Not found</option><option value="changed">Changed</option><option value="seen">Seen</option>
      </select>
      <button type="button" data-inventory-refresh>Refresh</button>
      <button type="button" class="inventory-primary" data-inventory-open-review>Review count</button>
    </div>
    <p hidden role="status" data-inventory-no-match>No equipment in this count matches.</p>${roster()}`;

  const groupFor = (item: AssetInventoryItem) => item.changed ? 'changes'
    : item.finding === null ? 'unchecked' : hasAssetInventoryDiscrepancy(item) ? 'missing'
    : item.current.loan || item.current.repair ? 'custody' : 'seen';
  const sections = { changes: 'Changed since the count began', unchecked: 'Still unchecked', missing: 'Not found',
    custody: 'Loans and repairs', seen: 'Seen' };
  const groups = Object.entries(sections).map(([key, name]) => {
    const members = rows.filter(row => groupFor(row.item) === key);
    if (!members.length) return '';
    const list = `<ul class="inventory-items">${members.map(row => row.html).join('')}</ul>`;
    return key === 'seen' ? `<details class="inventory-card"><summary>Seen (${members.length})</summary>${list}</details>`
      : `<section class="inventory-card"><h3 class="inventory-group">${name} <span>${members.length}</span></h3>${list}</section>`;
  });
  const rechecks = view.items.filter(item => item.recheck_required).length;
  return `${progress}
    <div class="inventory-review-workspace">
      <div class="inventory-review-content">
        <h2 tabindex="-1" data-inventory-review>Review count</h2>
        <div data-inventory-review-items>${groups.join('')}</div>
      </div>
      <div class="inventory-review-panel inventory-card">
        <h2>Finish count</h2>
        <details data-inventory-tasks><summary></summary><ul></ul></details>
        ${rechecks ? `<button type="button" data-recheck-first>Recheck ${amount(rechecks, 'item')}</button>`
          : view.items.some(item => item.changed) ? '<label><input type="checkbox" data-inventory-reviewed>I reviewed the changes</label>' : ''}
        ${unchecked ? `<label><input type="checkbox" data-inventory-partial>Leave ${amount(unchecked, 'item')} unchecked</label>` : ''}
        <div class="inventory-actions">
          <button type="button" data-inventory-back>Back to count</button>
          <button type="button" class="inventory-primary" data-inventory-finish disabled>Finish count</button>
        </div>
      </div>
    </div>`;
}
