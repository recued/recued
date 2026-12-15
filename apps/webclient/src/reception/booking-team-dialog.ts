import {
  isSchedulingLinkTeam,
  outlookBookingCalendarKey,
  SCHEDULING_LINK_TEAM_MAX_HOSTS,
  type OutlookBookingCalendarOption,
  type ReceptionEndpointSetCalendarCheckInput,
  type SchedulingLinkHost,
  type SchedulingLinkTeam,
} from '@recued/contracts';
import { createFilePickerDialog } from '../chat/existing-file-picker.js';
import { humanizeRpcError } from '../shell/rpc-error-copy.js';

export const openBookingTeamDialog = (
  doc: Document,
  opts: {
    team: SchedulingLinkTeam | null;
    calendars: readonly OutlookBookingCalendarOption[];
    mailboxes: readonly string[];
    save(team: NonNullable<ReceptionEndpointSetCalendarCheckInput['team']>): Promise<void>;
    signal: AbortSignal;
  },
): Promise<void> => {
  const ui = createFilePickerDialog<void>(doc, 'Booking team', opts.signal);
  const style = doc.createElement('style');
  style.textContent = `
    [data-chat-file-picker] .booking-team label { display: block; margin-bottom: 8px; }
    .booking-team fieldset { min-width: 0; margin: 0 0 10px; padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; }
    .booking-team input, .booking-team select { display: block; box-sizing: border-box; min-width: 0; width: 100%; }
    .booking-team input { min-height: 36px; padding: 6px 8px; font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--border); border-radius: 6px; }
  `;
  const body = doc.createElement('div');
  body.className = 'booking-team';
  const description = doc.createElement('p');
  description.textContent = 'Visitors can book when one teammate is free for the whole appointment. Recued emails that teammate when the booking is confirmed, moved, or cancelled.';
  const error = doc.createElement('p');
  error.setAttribute('role', 'alert');
  error.tabIndex = -1;
  error.hidden = true;
  const rows = doc.createElement('div');
  const calendars = new Map(opts.calendars.filter(calendar => calendar.available)
    .map(({ slug, incarnation, calendar_id, name }) => {
      const ref = { slug, incarnation, calendar_id };
      return [outlookBookingCalendarKey(ref), { ref, label: `${name} · ${slug}` }] as const;
    }));

  const label = (text: string, control: HTMLElement): HTMLLabelElement => {
    const wrapper = doc.createElement('label');
    wrapper.append(text, control);
    return wrapper;
  };
  const option = (select: HTMLSelectElement, value: string, name: string, disabled = false) => {
    const item = doc.createElement('option');
    item.value = value;
    item.textContent = name;
    item.disabled = disabled;
    select.append(item);
  };
  const button = (text: string, run: () => void) => {
    const control = doc.createElement('button');
    control.type = 'button';
    control.textContent = text;
    control.addEventListener('click', run);
    return control;
  };
  const sender = doc.createElement('select');
  option(sender, '', 'Choose a mailbox');
  for (const mailbox of opts.mailboxes) option(sender, mailbox, mailbox);
  const savedSender = opts.team?.sender_mail_instance;
  if (savedSender && !opts.mailboxes.includes(savedSender)) option(sender, savedSender, `${savedSender} (unavailable)`, true);
  sender.value = savedSender ?? (opts.mailboxes.length === 1 ? opts.mailboxes[0]! : '');

  const fields = new Map<HTMLFieldSetElement, () => SchedulingLinkHost | undefined>();
  const add = button('Add teammate', () => addTeammate()?.focus());
  const save = button('Save booking team', () => { void saveTeam(); });
  const turnOff = opts.team ? button('Turn off team bookings', () => { void persist(null); }) : null;
  if (turnOff) turnOff.title = 'Existing bookings keep their assigned teammate';
  let saving = false;

  const updateControls = () => {
    sender.disabled = saving;
    ui.cancel.disabled = save.disabled = saving;
    save.textContent = saving ? 'Saving…' : 'Save booking team';
    add.disabled = saving || fields.size >= SCHEDULING_LINK_TEAM_MAX_HOSTS;
    if (turnOff) turnOff.disabled = saving;
    for (const row of fields.keys()) row.disabled = saving;
  };
  const showError = (message: string) => {
    error.textContent = message;
    error.hidden = false;
    error.focus();
  };

  function addTeammate(host?: SchedulingLinkHost): HTMLInputElement | undefined {
    if (fields.size >= SCHEDULING_LINK_TEAM_MAX_HOSTS) return undefined;
    const row = doc.createElement('fieldset');
    const legend = doc.createElement('legend');
    legend.textContent = 'Teammate';
    const name = doc.createElement('input');
    name.maxLength = 120;
    name.value = host?.name ?? '';
    const email = doc.createElement('input');
    email.type = 'email';
    email.maxLength = 254;
    email.value = host?.email ?? '';
    const calendar = doc.createElement('select');
    option(calendar, '', 'Choose an Outlook calendar');
    for (const [key, item] of calendars) option(calendar, key, item.label);
    const selected = host ? outlookBookingCalendarKey(host.calendar) : '';
    if (selected && !calendars.has(selected)) option(calendar, selected, 'Saved Outlook calendar unavailable', true);
    calendar.value = selected;
    const remove = button('Remove teammate', () => {
      fields.delete(row);
      row.remove();
      updateControls();
      add.focus();
    });
    row.append(legend, label('Name', name), label('Email', email), label('Outlook calendar', calendar), remove);
    fields.set(row, () => {
      const ref = calendars.get(calendar.value)?.ref;
      return ref ? { name: name.value.trim(), email: email.value.trim(), calendar: ref } : undefined;
    });
    rows.append(row);
    updateControls();
    return name;
  }

  async function saveTeam(): Promise<void> {
    const team = { hosts: [...fields.values()].map(read => read()), sender_mail_instance: sender.value };
    if (!opts.mailboxes.includes(sender.value) || !isSchedulingLinkTeam(team)) {
      showError('Choose a sending mailbox and enter a name, a distinct email address, and a distinct available Outlook calendar for each teammate.');
      return;
    }
    await persist(team);
  }

  async function persist(value: SchedulingLinkTeam | null): Promise<void> {
    if (saving || !ui.alive()) return;
    error.hidden = true;
    saving = true;
    updateControls();
    try {
      await opts.save({ value, expected: opts.team });
      if (ui.alive()) ui.close();
    } catch (cause) {
      if (!ui.alive()) return;
      saving = false;
      updateControls();
      showError(humanizeRpcError(cause));
    }
  }

  body.append(description, error, label('Send host notices from', sender), rows, add);
  if (turnOff) body.append(turnOff);
  ui.body.append(style, body);
  if (opts.team) {
    for (const host of opts.team.hosts) addTeammate(host);
  } else {
    addTeammate();
  }
  updateControls();
  ui.show();
  ui.actions.append(save);
  if (ui.alive()) sender.focus({ preventScroll: true });
  return ui.result.then(() => undefined);
};
