import { formatClientDateTime } from '../date-time.js';
import type {
  Booking,
  BookingHistorySummary,
  BookingIntakeSummary,
} from '@recued/contracts';
import { renderReaderCopyFallback, type WorkReaderCopyView } from './reader-copy.js';
import { e } from '../template.js';

export interface BookingReaderActionsView {
  customer: { state: 'loading' | 'ready' | 'missing' | 'error' | 'none'; label: string; message?: string; can_open: boolean; can_retry: boolean };
  can_email: boolean; can_history: boolean; busy?: 'contact' | 'mail' | 'history'; busy_key?: string; error?: string;
  history?: ReadonlyArray<{ key: string; error?: string }>;
}

export interface BookingDetailProps {
  readonly booking: Booking;
  readonly history?: BookingHistorySummary;
  readonly intake?: BookingIntakeSummary;
  readonly actions?: BookingReaderActionsView;
  readonly copy?: WorkReaderCopyView;
  /** D-408 — `continues`: the booking's Chat has history, so the button reads "Continue in Chat". */
  readonly chat?: { available: boolean; busy?: boolean; error?: string; continues?: boolean };
  readonly close_label?: string;
  readonly inline?: boolean;
  readonly can_mint_manage_link?: boolean;
  readonly manage_link_busy?: boolean;
  readonly manage_link_notice?: { readonly kind: 'ok' | 'error'; readonly text: string };
}

export const bookingTimeLabel = (value: number | undefined): string =>
  value === undefined ? 'Not set' : formatClientDateTime(value);

const dateTime = bookingTimeLabel;
export const bookingReaderWarning = (booking: Booking): string | undefined => booking.pending_write ? 'A change is waiting for source confirmation.'
  : booking.sync_state === 'orphaned' ? 'This booking’s source was removed.' : booking.sync_state !== 'live' ? 'This source cannot be reached. The booking may be out of date.' : undefined;

const money = (booking: Booking): string =>
  booking.monetary_value === undefined
    ? 'Not set'
    : `${booking.monetary_value.amount} ${booking.monetary_value.currency}`;

/** Owner-only booking detail. The history projection contains opaque contact
 * ids and terminal booking facts only; no visitor email or Reception values. */
export const renderBookingDetail = (props: BookingDetailProps): string => {
  const { booking, history, actions, inline } = props;
  const blocked = actions?.busy ? ' disabled aria-busy="true"' : '';
  const canMintManageLink = props.can_mint_manage_link === true
    && typeof booking.reception_record_id === 'string'
    && booking.reception_record_id.length > 0;
  const manageLinkButton = canMintManageLink
    ? `<button type="button" class="work-entity-booking-manage" data-action="copy-booking-manage-link" data-booking-focus="manage-link"
        data-entity-id="${e(booking.id)}"${props.manage_link_busy === true ? ' disabled' : ''}>${
          props.manage_link_busy === true ? 'Minting link…' : 'Copy reschedule link'
        }</button>`
    : '';
  const manageLinkNotice = props.manage_link_notice === undefined
    ? ''
    : `<p class="work-entity-booking-manage-notice work-entity-booking-manage-notice--${
        props.manage_link_notice.kind
      }" role="${props.manage_link_notice.kind === 'error' ? 'alert' : 'status'}">${
        e(props.manage_link_notice.text)
      }</p>`;
  const historyHtml = history === undefined
    ? '<p class="work-entity-booking-history-empty">No linked customer history.</p>'
    : history.entries.length === 0
      ? '<p class="work-entity-booking-history-empty">No previous completed or no-show bookings.</p>'
      : `<ul class="work-entity-booking-history">${history.entries.map((entry) => `
          <li>
            <strong>${e(entry.title)}</strong>
            <span>${e(entry.lifecycle_state.replace('_', ' '))}</span>
            <time>${e(dateTime(entry.slot_start_at ?? entry.state_changed_at))}</time>
            ${actions?.can_history ? (() => { const row = actions.history?.find(row => row.key === JSON.stringify([entry.id, entry.created_at]));
              return row ? `<div class="work-entity-booking-history-action"><button type="button" class="data-button" data-action="booking-open-history" data-booking-history-key="${e(row.key)}" data-booking-focus="history:${e(row.key)}" aria-label="Open previous booking ${e(entry.title)}"${blocked}>${actions.busy === 'history' && actions.busy_key === row.key ? 'Checking booking…' : row.error ? 'Try booking again' : 'Open booking'}</button>
                ${row.error ? `<p role="alert">${e(row.error)}</p>` : ''}</div>` : ''; })() : ''}
          </li>`).join('')}
        </ul>`;
  const closeLabel = props.close_label ?? (inline ? 'Close booking' : 'Back to bookings');
  const closeIcon = inline && props.close_label === undefined;
  const close = `<button type="button" class="work-entity-booking-back${closeIcon ? ' work-entity-booking-close' : ''}"
    data-action="close-booking-detail" data-booking-focus="back"${closeIcon ? ` aria-label="${e(closeLabel)}"` : ''}>${closeIcon ? '×' : e(closeLabel)}</button>`;
  const edit = `<button type="button" class="work-entity-booking-edit" data-action="edit-booking-detail"
    data-entity-id="${e(booking.id)}" data-kind="booking" data-booking-focus="edit">Edit / reschedule</button>`;
  const draft = actions?.can_email ? `<button type="button" class="data-button" data-action="booking-draft-email" data-booking-focus="mail"${blocked}>${actions.busy === 'mail' ? 'Checking booking…' : 'Draft email'}</button>` : '';
  const tools = `${props.copy ? `<button type="button" class="data-button" data-action="work-copy-details" data-booking-focus="copy-details"${props.copy.disabled ? ' aria-disabled="true"' : ''}>Copy summary</button>${props.copy.can_link ? `<button type="button" class="data-button" data-action="work-copy-link" data-booking-focus="copy-link"${props.copy.disabled ? ' aria-disabled="true"' : ''}>Copy link</button>` : ''}` : ''}
    ${props.chat?.available ? `<button type="button" class="data-button" data-action="chat-about-booking" data-booking-focus="chat"${props.chat.busy || actions?.busy ? ' disabled' : ''}>${props.chat.busy ? 'Checking booking…' : props.chat.continues ? 'Continue in Chat' : 'Chat about this'}</button>` : ''}`;
  const copyNotice = props.copy?.notice ? `<p role="status" data-work-copy-notice>${e(props.copy.notice.text)}</p>` : '';
  const notices = `${renderReaderCopyFallback(props.copy, 'booking')}
    ${props.chat?.error ? `<p role="alert" data-booking-chat-error>${e(props.chat.error)}</p>` : ''}`;
  const actionError = actions?.error ? `<p role="alert" data-booking-action-error>${e(actions.error)}</p>` : '';
  const value = `<div><dt>Value</dt><dd>${e(money(booking))}</dd></div>`;
  const customer = `<div><dt>Customer</dt><dd data-booking-customer-state="${actions?.customer.state ?? 'missing'}">${e(actions?.customer.label ?? (booking.counterparty_contact_id ? 'Customer unavailable' : 'Not linked'))}
    ${actions?.customer.message ? `<p role="status">${e(actions.customer.message)}</p>` : ''}
    ${actions?.customer.can_open ? `<button type="button" class="data-button" data-action="booking-open-customer" data-booking-focus="customer"${blocked}>${actions.busy === 'contact' ? 'Checking customer…' : 'Open contact'}</button>` : ''}
    ${actions?.customer.can_retry && (actions.customer.state === 'error' || actions.customer.state === 'missing') ? `<button type="button" class="data-button" data-action="booking-retry-customer" data-booking-focus="retry-customer"${blocked}>Try customer again</button>` : ''}
  </dd></div>`;
  const host = booking.assigned_host;
  const hostNotices = { pending: 'Host notice pending', sent: 'Host notified', unconfirmed: 'Host notice unconfirmed' } as const;
  const assignedHost = host ? `<div><dt>Assigned teammate</dt><dd>${e(host.name)}<p>${hostNotices[host.notice]}</p></dd></div>` : '';
  const state = `<span class="work-entity-booking-state">${e(booking.lifecycle_state.replace('_', ' '))}</span>`;
  const times = `<div><dt>Starts</dt><dd>${e(dateTime(booking.slot_start_at))}</dd></div>
    <div><dt>Ends</dt><dd>${e(dateTime(booking.slot_end_at))}</dd></div>`;
  const timestamps = `<div><dt>Created</dt><dd>${e(dateTime(booking.created_at))}</dd></div>
    <div><dt>Last updated</dt><dd>${e(dateTime(booking.updated_at))}</dd></div>`;
  const intake = props.intake;
  const intakeLabels = { awaiting_response: 'Awaiting response', received: 'Response received',
    closed: 'Intake closed', unavailable: 'Form unavailable' } as const;
  const intakeSection = intake ? `<section class="${inline ? 'work-entity-booking-context-card work-entity-booking-intake' : 'work-entity-booking-history-section'}">
    <h2>Pre-appointment intake</h2>
    <p>${e(intake.form_name)} · ${e(intakeLabels[intake.state])}</p>
    ${intake.response_id ? '<button type="button" class="data-button" data-action="booking-open-intake-response" data-booking-focus="intake">Open intake response</button>' : ''}
  </section>` : '';
  const previous = `<section class="work-entity-booking-history-section">
        <h2>Previous bookings${history !== undefined ? ` (${history.total})` : ''}</h2>
        ${history && history.total > history.entries.length ? `<p>Showing ${history.entries.length} of ${history.total} previous bookings.</p>` : ''}
        ${historyHtml}
      </section>`;
  const identity = `data-kind="booking" data-booking-id="${e(booking.id)}"`;
  if (inline) return `<section class="work-entity-booking-detail work-entity-booking-detail--inline work-entity-reader--inline" ${identity} aria-labelledby="work-entity-booking-heading">
    <header class="work-entity-booking-toolbar">
      <div class="work-entity-booking-heading-row">
        <div>
          <h2 id="work-entity-booking-heading" tabindex="-1" data-booking-focus="heading">${e(booking.title)}</h2>
          ${state}
        </div>
        <div class="work-entity-booking-detail-actions">${draft}${edit}${close}</div>
      </div>
      ${manageLinkNotice}${copyNotice}
    </header>
    <div class="work-entity-booking-content" data-booking-scroll>
      ${actionError}${notices}
      <div class="work-entity-booking-schedule">
        <dl class="work-entity-booking-slot" aria-label="Appointment time">${times}</dl>
        ${props.copy || props.chat?.available || manageLinkButton ? `<details class="work-entity-booking-tools" data-booking-tools>
          <summary data-booking-focus="tools">Booking tools</summary>
          <div class="work-entity-booking-detail-actions">${manageLinkButton}${tools}</div>
        </details>` : ''}
      </div>
      ${host ? `<dl class="work-entity-booking-host">${assignedHost}</dl>` : ''}
      <div class="work-entity-booking-context">
        <dl class="work-entity-booking-context-card">${customer}</dl>
        ${intakeSection}
      </div>
      <dl class="work-entity-booking-facts">${value}${timestamps}</dl>
      ${previous}
    </div>
  </section>`;
  const summary = `<header><p class="work-entity-booking-kicker">Booking</p>
    <h1 tabindex="-1" data-booking-focus="heading">${e(booking.title)}</h1>${state}</header>
    <dl class="work-entity-booking-facts">${times}${assignedHost}${value}${customer}${timestamps}</dl>`;
  return `
    <section class="work-entity-booking-detail" ${identity}>
      <div class="work-entity-booking-detail-nav">${close}<div class="work-entity-booking-detail-actions">${manageLinkButton}${edit}</div></div>
      ${manageLinkNotice}
      <div class="work-entity-booking-detail-actions">${tools}</div>
      ${copyNotice}${notices}${draft ? `<p>${draft}</p>` : ''}${actionError}${summary}${intakeSection}${previous}
    </section>
  `;
};
