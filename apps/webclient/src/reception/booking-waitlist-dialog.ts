import type { BookingWaitlistOffer, BookingWaitlistSlot, BookingWaitlistView, MailDraft } from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';
import type { ReceptionPageShell } from './page-shell.js';
import type { BookingOfferMail } from './booking-offer-mail.js';
import { BOOKING_WAITLIST_STYLES } from './booking-waitlist-styles.js';

type HeldTime = Pick<BookingWaitlistOffer, 'waitlist_id' | 'start_at' | 'end_at'>;
const sameHold = (left: HeldTime, right: HeldTime): boolean =>
  left.waitlist_id === right.waitlist_id && left.start_at === right.start_at && left.end_at === right.end_at;
const slotKey = (slot: BookingWaitlistSlot): string =>
  JSON.stringify([slot.waitlist_id, slot.start_at, slot.end_at, slot.duration_minutes]);

export const openBookingWaitlistDialog = (
  doc: Document,
  endpointId: string,
  calls: NonNullable<ReceptionPageShell['bookingWaitlist']>,
  signal: AbortSignal,
  mail?: BookingOfferMail,
): Promise<MailDraft | null> => {
  const ui = createFilePickerDialog<MailDraft>(doc, 'Appointment waitlist', signal);
  ui.dialog.setAttribute('data-booking-waitlist', '');
  ui.cancel.textContent = 'Close';
  const style = doc.createElement('style');
  style.textContent = BOOKING_WAITLIST_STYLES;
  ui.body.before(style);

  const content = doc.createElement('div');
  const notice = doc.createElement('p');
  notice.setAttribute('role', 'status');
  notice.tabIndex = -1;
  notice.textContent = 'Loading waitlist…';
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.tabIndex = -1;
  error.hidden = true;
  ui.body.append(notice, error, content);
  let view: BookingWaitlistView | undefined;
  let unconfirmedSlot: BookingWaitlistSlot | undefined;
  let confirmingDisable = false;
  let busy = false;
  const claimButtons = new Map<string, HTMLButtonElement>();

  const button = (label: string, run: (control: HTMLButtonElement) => void): HTMLButtonElement => {
    const control = doc.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.addEventListener('click', () => run(control));
    return control;
  };
  const paragraph = (text: string, className?: string): HTMLParagraphElement => {
    const line = doc.createElement('p');
    line.textContent = text;
    if (className) line.className = className;
    return line;
  };
  const setNotice = (text: string) => {
    notice.textContent = text;
    notice.hidden = !text;
  };
  const showError = (failure: unknown) => {
    error.textContent = humanizeRpcError(failure);
    error.hidden = false;
  };
  const field = (label: string, control: HTMLElement) => {
    const element = doc.createElement('label');
    element.append(label, control);
    return element;
  };
  const heldClaim = (slot: HeldTime): HTMLButtonElement | undefined =>
    view?.offers.some(offer => sameHold(offer, slot)) ? claimButtons.get(slot.waitlist_id) : undefined;

  const refresh = button('Refresh', control => refreshFrom(control));
  ui.actions.append(refresh);
  const dateInput = doc.createElement('input');
  dateInput.type = 'date';
  dateInput.addEventListener('change', () => {
    if (dateInput.value) refreshFrom(dateInput, dateInput.value);
  });
  const slotSelect = doc.createElement('select');
  const currentSlot = () => view?.slots?.find(slot => slotKey(slot) === slotSelect.value);
  const currentVisitor = () => {
    const slot = currentSlot();
    return view?.waiting.find(row => row.id === slot?.waitlist_id);
  };
  const recipient = paragraph('', 'booking-waitlist-recipient');
  const offerError = paragraph('');
  offerError.setAttribute('role', 'alert');
  offerError.tabIndex = -1;
  offerError.hidden = true;
  const showOfferError = (text: string) => {
    offerError.textContent = text;
    offerError.hidden = false;
  };

  const primary = button('Hold time and create link', control => {
    if (unconfirmedSlot) {
      refreshFrom(control);
      return;
    }
    const slot = currentSlot();
    if (!slot || !currentVisitor()) return;
    void perform(async () => {
      setNotice('');
      let offer: BookingWaitlistOffer;
      try {
        offer = await calls.offer(endpointId, slot);
      } catch (failure) {
        if (!ui.alive()) return;
        unconfirmedSlot = slot;
        showOfferError(humanizeRpcError(failure));
        return offerError;
      }
      if (!ui.alive() || !view) return;
      view = {
        ...view, offers: [offer, ...view.offers.filter(row => row.waitlist_id !== offer.waitlist_id)],
        waiting: view.waiting.filter(row => row.id !== offer.waitlist_id), slots: [],
      };
      slotSelect.value = '';
      setNotice(`Time held for ${offer.email}.`);
      render();
      try { await load(); }
      catch (failure) { if (ui.alive()) showError(failure); }
      return heldClaim(offer) ?? notice;
    }, true);
  });
  primary.className = 'booking-waitlist-primary';
  const syncOffer = () => {
    const visitor = currentVisitor();
    recipient.hidden = !visitor;
    if (visitor) {
      const name = doc.createElement('strong');
      name.textContent = visitor.email;
      recipient.replaceChildren('First eligible visitor ', name);
    }
    primary.textContent = unconfirmedSlot ? 'Refresh availability' : 'Hold time and create link';
    primary.disabled = busy || (!unconfirmedSlot && !visitor);
    primary.hidden = !unconfirmedSlot && !view?.slots?.length;
  };
  slotSelect.addEventListener('change', syncOffer);

  function addOffer(offer: BookingWaitlistOffer, format: Intl.DateTimeFormat): HTMLLIElement {
    const row = doc.createElement('li');
    const facts = doc.createElement('div');
    const name = doc.createElement('strong');
    name.textContent = offer.email;
    facts.append(name, paragraph(format.format(offer.start_at)),
      paragraph(`Hold expires ${format.format(offer.expires_at)}`, 'booking-waitlist-meta'));
    const actions = doc.createElement('div');
    actions.className = 'booking-waitlist-row-actions';
    const link = doc.createElement('input');
    link.readOnly = true;
    link.hidden = true;
    link.value = offer.claim_url;
    link.setAttribute('aria-label', `Claim link for ${offer.email}`);
    const copy = button('Copy claim link', () => {
      void (async () => {
        try {
          const clipboard = doc.defaultView?.navigator.clipboard;
          if (!clipboard) throw new Error('Clipboard unavailable');
          await clipboard.writeText(offer.claim_url);
          if (ui.alive()) setNotice('Claim link copied.');
        } catch {
          if (!ui.alive() || !link.isConnected) return;
          link.hidden = false;
          link.focus();
          link.select();
          setNotice('Copy the selected claim link.');
        }
      })();
    });
    copy.setAttribute('aria-label', `Copy claim link for ${offer.email}`);
    claimButtons.set(offer.waitlist_id, copy);
    actions.append(copy);
    const prepare = calls.draftEmail;
    if (view?.draft_email_available && mail && prepare) {
      const draftButton = button('Draft offer email', control => {
        void perform(async () => {
          const draft = await mail.save(sender_mail_instance =>
            prepare({ endpoint_id: endpointId, waitlist_id: offer.waitlist_id, sender_mail_instance }), ui.alive);
          if (draft && ui.alive()) ui.close(draft);
          return control;
        }, true);
      });
      draftButton.setAttribute('aria-label', `Draft offer email for ${offer.email}`);
      actions.append(draftButton);
    }
    row.append(facts, actions, link);
    return row;
  }

  const toggle = (enabled: boolean, origin: HTMLButtonElement) => {
    void perform(async () => {
      await calls.setEnabled(endpointId, enabled);
      confirmingDisable = false;
      setNotice(enabled ? 'Waitlist enabled.' : 'Waitlist turned off.');
      await load();
      return dateInput.isConnected ? dateInput : content.querySelector('button') ?? origin;
    }, true);
  };
  const waiting = doc.createElement('details');
  const turnOff = button('Turn off waitlist', () => { confirmingDisable = true; render(); });
  const keep = button('Keep waitlist', () => { confirmingDisable = false; render(); turnOff.focus(); });

  function renderOffer(current: BookingWaitlistView): HTMLElement {
    const form = doc.createElement('section');
    form.className = 'booking-waitlist-offer';
    const heading = doc.createElement('h3');
    heading.textContent = 'Offer a time';
    dateInput.min = current.first_date;
    dateInput.max = current.last_date;
    dateInput.value = current.date;
    form.append(heading, paragraph(`Times in ${current.timezone}. Holds last up to 24 hours.`, 'booking-waitlist-meta'), field('Date', dateInput));
    const choice = slotSelect.value;
    slotSelect.replaceChildren(new Option('Choose an open time', ''));
    if (current.slots?.length) {
      for (const slot of current.slots) slotSelect.add(new Option(`${slot.display_label} · ${slot.duration_minutes} min`, slotKey(slot)));
      if (current.slots.some(slot => slotKey(slot) === choice)) slotSelect.value = choice;
      form.append(field('Time to offer', slotSelect), recipient);
    } else if (!unconfirmedSlot) {
      form.append(paragraph(current.slots === null
        ? 'Calendar availability could not be checked. Refresh to try again.'
        : 'No open times on this date fit a waiting visitor.'));
    }
    syncOffer();
    form.append(offerError, primary);
    return form;
  }

  function renderQueue(current: BookingWaitlistView): HTMLElement {
    const queue = doc.createElement('div');
    queue.className = 'booking-waitlist-queue';
    if (current.waiting.length) {
      const heading = doc.createElement('summary');
      heading.textContent = `Waiting (${current.waiting.length})`;
      const waiters = doc.createElement('ul');
      waiters.setAttribute('role', 'list');
      for (const waiter of current.waiting) {
        const row = doc.createElement('li');
        const name = doc.createElement('strong');
        name.textContent = waiter.email;
        const dates = waiter.first_date === waiter.last_date ? waiter.first_date : `${waiter.first_date} to ${waiter.last_date}`;
        row.append(name, paragraph(`${dates} · ${waiter.duration_minutes} min`, 'booking-waitlist-meta'));
        waiters.append(row);
      }
      waiting.replaceChildren(heading, waiters);
      queue.append(waiting);
    } else queue.append(paragraph('Nobody is waiting for an appointment.'));
    if (current.offers.length) {
      const held = doc.createElement('section');
      held.className = 'booking-waitlist-held';
      const heading = doc.createElement('h3');
      heading.textContent = 'Held times';
      const list = doc.createElement('ul');
      list.setAttribute('role', 'list');
      list.setAttribute('aria-label', 'Held times');
      const options = { dateStyle: 'medium', timeStyle: 'short' } as const;
      let format: Intl.DateTimeFormat;
      try { format = new Intl.DateTimeFormat(undefined, { ...options, timeZone: current.timezone }); }
      catch { format = new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }); }
      list.append(...current.offers.map(offer => addOffer(offer, format)));
      held.append(heading, list);
      queue.append(held);
    }
    const management = doc.createElement('div');
    management.className = 'booking-waitlist-management';
    if (confirmingDisable) {
      const actions = doc.createElement('div');
      actions.className = 'booking-waitlist-row-actions';
      actions.append(keep, button('Turn off and clear waitlist', control => toggle(false, control)));
      management.append(paragraph('Turning off the waitlist clears the queue and releases unclaimed offers.'), actions);
    } else management.append(turnOff);
    queue.append(management);
    return queue;
  }

  function render(): void {
    if (!view || !ui.alive()) return;
    content.replaceChildren();
    claimButtons.clear();
    const planning = view.enabled && view.active && view.waiting.length > 0;
    ui.dialog.toggleAttribute('data-waitlist-planning', planning);
    if (!view.enabled) {
      content.append(paragraph('Visitors can join when the booking link has no open times for their chosen duration.'),
        button('Enable waitlist', control => toggle(true, control)));
      return;
    }
    if (!view.active) content.append(paragraph('Make this booking link active to create new offers.'));
    const layout = doc.createElement('div');
    layout.className = 'booking-waitlist-layout';
    if (planning) layout.append(renderOffer(view));
    layout.append(renderQueue(view));
    content.append(layout);
    if (confirmingDisable && !busy) keep.focus();
  }

  async function load(date = view?.date): Promise<void> {
    const result = await calls.view(endpointId, date);
    if (!ui.alive()) return;
    if (result.date !== view?.date) slotSelect.value = '';
    const pending = unconfirmedSlot;
    if (pending) {
      const held = result.offers.find(offer => sameHold(offer, pending));
      if (result.slots !== null || held) {
        unconfirmedSlot = undefined;
        slotSelect.value = '';
        offerError.hidden = true;
        if (held) setNotice(`Time held for ${held.email}.`);
      } else {
        showOfferError('Calendar availability could not be checked. Refresh to try again.');
      }
    }
    if (!view && !pending) setNotice('');
    view = result;
    render();
  }

  function refreshFrom(origin: HTMLElement, date?: string): void {
    void perform(async () => {
      const rejected = unconfirmedSlot;
      try { await load(date); }
      catch (failure) {
        if (!ui.alive()) return;
        if (view) dateInput.value = view.date;
        if (!rejected) throw failure;
        showOfferError(humanizeRpcError(failure));
        return offerError;
      }
      if (!rejected) return origin;
      if (unconfirmedSlot) return offerError;
      return heldClaim(rejected) ?? (slotSelect.isConnected ? slotSelect : dateInput.isConnected ? dateInput : refresh);
    });
  }

  async function perform(operation: () => Promise<HTMLElement | undefined>, saving = false): Promise<void> {
    if (busy || !ui.alive()) return;
    busy = true;
    error.hidden = true;
    ui.cancel.disabled = saving;
    primary.disabled = true;
    refresh.disabled = true;
    content.inert = true;
    let focus: HTMLElement | undefined;
    try {
      focus = await operation();
    } catch (failure) {
      if (ui.alive()) {
        if (!view) setNotice('');
        showError(failure);
        focus = error;
      }
    } finally {
      busy = false;
      if (ui.alive()) {
        ui.cancel.disabled = false;
        refresh.disabled = false;
        content.inert = false;
        syncOffer();
        if (focus?.isConnected && !focus.matches(':disabled')) focus.focus();
        else refresh.focus();
      }
    }
  }

  ui.show();
  void perform(async () => {
    await load();
    return ui.cancel;
  });
  return ui.result;
};
