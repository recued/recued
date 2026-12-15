import type {
  Asset, YoursAssetReservation, YoursAssetReservationMove, YoursCommandResult, YoursReadRequest, YoursSnapshot,
  YoursKitReservationReview, YoursKitReservationReviewRequest,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { classifyRpcError } from '../shell/rpc-error-copy.js';
import { assetAvailabilityWords } from './asset-lending-availability.js';
import { yoursCalendarDate } from './yours-dates.js';

type Destination = Pick<Asset, 'id' | 'created_at' | 'name'>;

export const openAssetReservationMove = (doc: Document, opts: {
  asset: Destination;
  reservation: YoursAssetReservation;
  today: string;
  read(input: YoursReadRequest): Promise<YoursSnapshot>;
  reviewReplacementKit?(input: YoursKitReservationReviewRequest): Promise<YoursKitReservationReview>;
  save(input: YoursAssetReservationMove): Promise<YoursCommandResult>;
  signal: AbortSignal;
}): Promise<YoursCommandResult | null> => {
  const { asset, reservation } = opts;
  const dates = { pickup_on: reservation.pickup_on < opts.today ? opts.today : reservation.pickup_on, due_on: reservation.due_on };
  const ui = createFilePickerDialog<YoursCommandResult>(doc, 'Move reservation', opts.signal);
  const details = doc.createElement('p');
  details.textContent = [
    asset.name, reservation.borrower.name ?? 'Contact no longer on file',
    `${yoursCalendarDate(reservation.pickup_on)} to ${yoursCalendarDate(reservation.due_on)}`,
  ].join(' · ');
  const parts = doc.createElement('p');
  const included = reservation.included_parts ?? [];
  parts.hidden = !included.length;
  parts.textContent = opts.reviewReplacementKit
    ? `Choose a kit to replace the booked equipment, including ${included.map(part => part.name).join(', ')}.`
    : `The reservation moves with ${included.map(part => part.name).join(', ')}.`;
  const replacement = doc.createElement('div');
  const form = doc.createElement('form');
  const query = doc.createElement('input');
  query.type = 'search'; query.setAttribute('aria-label', 'Search available assets');
  const search = doc.createElement('button'); search.type = 'submit'; search.textContent = 'Search';
  form.append(query, search);
  const choices = doc.createElement('fieldset');
  const legend = doc.createElement('legend'); legend.textContent = 'Choose the destination asset';
  const list = doc.createElement('div'); list.className = 'file-options';
  choices.append(legend, list);
  const more = doc.createElement('button'); more.type = 'button'; more.textContent = 'More available assets';
  const status = doc.createElement('p');
  status.setAttribute('role', 'status'); status.tabIndex = -1;
  status.style.cssText = 'flex-basis:100%; margin:0; overflow-wrap:anywhere;';
  const move = doc.createElement('button'); move.type = 'button';
  ui.body.append(details, parts, form, choices, more, replacement);
  ui.actions.append(status, move);

  const shown = new Set<string>();
  let searchText = '';
  let nextOffset: number | undefined;
  let selected: Destination | undefined;
  let reviewedKit: YoursKitReservationReview | undefined;
  let request: YoursAssetReservationMove | undefined;
  let busy: 'load' | 'review' | 'save' | undefined;
  const report = (message: string) => { status.textContent = message; status.hidden = !message; };
  const paint = () => {
    search.disabled = query.disabled = choices.disabled = !!busy || !!request;
    more.disabled = search.disabled;
    more.hidden = nextOffset === undefined;
    ui.cancel.disabled = busy === 'save';
    ui.cancel.textContent = request && !busy ? 'Close' : 'Cancel';
    move.disabled = !!busy || !selected || !!opts.reviewReplacementKit && !reviewedKit;
    move.textContent = busy === 'save' ? 'Moving…' : request ? 'Retry move' : 'Move reservation';
  };
  const selectDestination = async (destination: Destination) => {
    selected = destination;
    const review = opts.reviewReplacementKit;
    if (!review) { paint(); return; }
    reviewedKit = undefined;
    replacement.replaceChildren();
    busy = 'review';
    report('Checking the replacement kit’s parts…');
    paint();
    try {
      const kit = await review({ asset_id: destination.id, asset_created_at: destination.created_at, ...dates });
      if (!ui.alive()) return;
      const heading = doc.createElement('h3');
      heading.textContent = 'Replacement kit contents';
      const list = doc.createElement('ul');
      for (const part of kit.parts) {
        const item = doc.createElement('li');
        item.textContent = `${part.name} · ${assetAvailabilityWords(part.availability)}`;
        list.append(item);
      }
      replacement.append(heading, list);
      const unavailable = kit.kit.status === 'blocked' || kit.parts.some(part => part.availability.status === 'blocked');
      if (!unavailable) reviewedKit = kit;
      report(unavailable ? 'Choose a kit whose parts are all available.' : '');
    } catch (cause) {
      if (ui.alive()) report(classifyRpcError(cause).copy);
    } finally {
      busy = undefined;
      if (ui.alive()) {
        paint();
        list.querySelector<HTMLInputElement>('input:checked')?.focus();
      }
    }
  };
  const load = async (offset = 0, notice = '') => {
    if (!ui.alive() || busy || request) return;
    busy = 'load';
    if (!offset) {
      shown.clear(); list.replaceChildren(); replacement.replaceChildren();
      selected = undefined; reviewedKit = undefined; nextOffset = undefined;
    }
    report(notice || 'Checking availability…');
    paint();
    try {
      const snapshot = await opts.read({ asset_lending_dates: dates, search: searchText || undefined,
        limit: 24, offset, pursuits: 'exclude', mark_shown: false });
      if (!ui.alive()) return;
      const found = snapshot.asset_lending_availability?.search;
      if (!found || found.dates.pickup_on !== dates.pickup_on || found.dates.due_on !== dates.due_on) {
        throw new Error('Recued could not check availability for these dates.');
      }
      const assets = new Map(snapshot.assets.map(item => [item.id, item]));
      for (const entry of found.entries) {
        const destination = assets.get(entry.asset_id);
        if (!destination || destination.id === asset.id || entry.status === 'blocked' || shown.has(destination.id)) continue;
        shown.add(destination.id);
        const label = doc.createElement('label');
        const radio = doc.createElement('input'); radio.type = 'radio'; radio.name = 'reservation-destination';
        radio.addEventListener('change', () => { void selectDestination(destination); });
        label.append(radio, `${destination.name} · ${assetAvailabilityWords(entry)}`);
        list.append(label);
      }
      const end = offset + found.entries.length;
      nextOffset = found.entries.length && end < found.counts.available + found.counts.due_back ? end : undefined;
      report(notice || (shown.size || nextOffset !== undefined ? '' : 'No other assets are available for these dates.'));
    } catch (cause) {
      if (ui.alive()) report([notice, classifyRpcError(cause).copy].filter(Boolean).join(' '));
    } finally {
      busy = undefined;
      if (ui.alive()) paint();
    }
  };
  const save = async () => {
    const destination = selected;
    if (move.disabled || !destination || !ui.alive()) return;
    request ??= { action: 'asset.reservation.move', id: asset.id, asset_created_at: asset.created_at,
      reservation_id: reservation.id, expected_revision: reservation.revision,
      target_asset_id: destination.id, target_asset_created_at: destination.created_at,
      request_id: `reservation-move:${globalThis.crypto.randomUUID()}`,
      ...(reviewedKit ? { replacement_kit_revision: reviewedKit.revision } : {}) };
    busy = 'save';
    report('Moving reservation…');
    paint();
    let conflict = '';
    try {
      const result = await opts.save(request);
      if (!ui.alive()) return;
      if (result.id !== destination.id) throw new Error('Recued could not confirm the move.');
      ui.close({ ...result, message: `Reservation moved to ${destination.name}.` });
    } catch (cause) {
      if (!ui.alive()) return;
      const failure = classifyRpcError(cause);
      if (failure.code === 'conflict') { request = undefined; conflict = failure.copy; }
      if (failure.code === 'resource_changed' || failure.code === 'bad_request' || failure.code === 'unknown_method') {
        request = undefined;
        selected = undefined;
        reviewedKit = undefined;
        replacement.replaceChildren();
        const checked = list.querySelector<HTMLInputElement>('input:checked');
        if (checked) checked.checked = false;
      }
      report(request ? `${failure.copy} Retry to check whether the move was saved.` : failure.copy);
      status.focus();
    } finally {
      busy = undefined;
      if (ui.alive()) paint();
    }
    if (conflict) await load(0, conflict);
  };

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (busy || request) return;
    searchText = query.value.trim();
    void load();
  });
  more.addEventListener('click', () => { if (nextOffset !== undefined) void load(nextOffset); });
  move.addEventListener('click', () => { void save(); });
  paint();
  ui.show();
  if (ui.alive()) { ui.cancel.focus({ preventScroll: true }); void load(); }
  return ui.result;
};
