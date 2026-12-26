import type { Page } from '@playwright/test';
import type { CalendarOverlapRequest, CalendarOverlapResult, CalendarEventSnapshot, CalendarEventUpdateRequest, CalendarEventRespondRequest, CollectionRecord, CalendarEventCreateRequest, CalendarEventCreated } from '@recued/contracts';
import type { CalendarEventDeleteRequest, CalendarEventDeletionCheckRequest } from '@recued/contracts';
import type { ReminderEventCreateRequest, ReminderView } from '@recued/contracts';

/** Local RPC fixture. Clone every reply, as a real WebSocket boundary does. */
export type CalendarEventFixtureMode = 'timed' | 'all-day' | 'connected' | 'invitation' | 'outlook-proposal' | 'editable-google' | 'editable-google-occurrence' | 'editable-outlook'
  | 'cancellable-google-occurrence'
  /** D-407 slice 5 — a local event the Occasion tick is offered on, Dr. Lee waiting for its next date and matching. */
  | 'occasion' | 'event-reminder';
export const installCalendarEventFixture = async (page: Page, mode: CalendarEventFixtureMode = 'timed', agenda = false): Promise<void> => {
  await page.addInitScript(({ mode, agenda }) => {
    const cancellable = mode === 'cancellable-google-occurrence';
    const occurrence = mode === 'editable-google-occurrence' || cancellable;
    const editableRemote = mode === 'editable-google' || mode === 'editable-outlook' || occurrence;
    const proposal = mode === 'outlook-proposal';
    const invited = mode === 'invitation' || proposal;
    const connected = mode === 'connected' || invited || editableRemote;
    const provider = mode === 'editable-outlook' || proposal ? 'graph' : connected ? 'gcal' : 'local';
    const slug = connected ? 'work' : 'local';
    const day = mode === 'all-day';
    let version = 1;
    let saved: Omit<CalendarEventSnapshot, 'record'> = {
      event: { record_id: `cal:${slug}:event-1`, source_id: 'event-1', calendar_id: slug, calendar_name: day ? 'Holidays' : 'Planning',
        updated_at: 1_700_000_000_000, summary: day ? 'Team retreat' : 'Customer planning', description: '\nBring the launch agenda.', location: 'Meeting room 2',
        start_at: Date.parse(day ? '2026-10-31T00:00:00Z' : '2026-10-28T16:00:12.345Z'),
        end_at: Date.parse(day ? '2026-11-03T00:00:00Z' : '2026-10-28T17:00:12.345Z'),
        timezone: 'America/Los_Angeles', is_all_day: day, status: 'confirmed', is_recurring: false },
      resource_version: 'v1', incarnation: 'local-calendar-1', editable: !connected || editableRemote,
      alert: { usual: 15, sent_by: connected ? 'calendar' : 'recued' },
      ...(!connected ? { deletable: true as const } : {}),
      ...(connected && !editableRemote ? { read_only_reason: 'Edit this event in its connected calendar.' } : {}),
    };
    let reminder: ReminderEventCreateRequest | undefined;
    if (mode === 'event-reminder') saved.reminder_event = {
      slug, source_id: saved.event.source_id, record_id: saved.event.record_id,
      calendar_id: saved.event.calendar_id, incarnation: saved.incarnation!,
    };
    const reminderView = (): ReminderView | undefined => {
      if (!reminder) return;
      const at = saved.event.start_at - 60_000 * reminder.lead_minutes;
      return { reminder_id: 'rem-calendar-fixture', text: reminder.text, at,
        when: new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'short' }).format(at),
        state: 'pending', delivered_at: null, time_zone: 'America/Los_Angeles',
        event_anchor: { ...reminder.event, lead_minutes: reminder.lead_minutes } };
    };
    if (editableRemote) {
      saved.provider_verified = true;
      saved.editable_fields = ['summary', 'location', 'start_at', 'end_at', 'alert_minutes', ...(mode === 'editable-outlook' ? [] : ['description' as const])];
      saved.edit_notice = mode === 'editable-outlook' ? 'Changes are saved to Outlook. Edit rich notes and online-meeting details in Outlook; they are kept when saving other fields.'
        : 'Changes are saved to this Google calendar. Google is asked to notify existing guests, unless only the alert changes.';
    }
    if (occurrence) {
      saved.event.is_recurring = true;
      saved.editable = false;
      saved.occurrence_edit = 'allowed';
      saved.read_only_reason = 'Edit recurring events in their connected calendar.';
      saved.edit_notice = 'Google will be asked to notify existing guests, unless only the alert changes.';
    }
    if (cancellable) saved.occurrence_cancel = { series_id: 'weekly-planning', notify_attendees: true };
    if (invited) {
      saved.invitation = { organizer: { email: 'host@example.com', display_name: 'Customer host' },
        attendee_email: 'me@example.com', response: proposal ? 'tentative' : 'needs_action', can_respond: true, scope: 'event',
        ...(proposal ? { can_propose_time: true as const } : {}) };
      saved.provider_verified = true;
    }
    let readAvailable = true;
    const responses: CalendarEventRespondRequest[] = [];
    let removeOnDecline = false;
    let next: 'fail' | 'lost' | 'hold' | null = null;
    let release: ((fail: boolean) => void) | undefined;
    let holdRead = false;
    let releaseRead: ((fail: boolean) => void) | undefined;
    const writes: CalendarEventUpdateRequest[] = [];
    const deletes: CalendarEventDeleteRequest[] = [];
    const deletionChecks: CalendarEventDeletionCheckRequest[] = [];
    const removed = new Set<string>();
    const creates: CalendarEventCreateRequest[] = [];
    const chatSends: Record<string, unknown>[] = [];
    const created = new Map<string, CalendarEventCreated>();
    const record = () => ({ record_id: saved.event.record_id, source_id: saved.event.source_id, received_at: 1_700_000_000_000,
      modified_at: 1_700_000_000_000 + version, size_bytes: saved.event.description.length,
      hot_fields: { summary: saved.event.summary, location: saved.event.location, start_at: saved.event.start_at, end_at: saved.event.end_at,
        is_all_day: saved.event.is_all_day, status: saved.event.status }, body_inline: saved.event.description });
    // D-407 slice 5 — the event's Occasion block, as the server's adoption reads it, and each change the tick sent.
    const waitingLee = [{ occasion_id: 'occ-lee', title: 'Dr. Lee', private: false, match: true as const }];
    let occasion: CalendarEventSnapshot['occasion'] = mode === 'occasion' ? { waiting: waitingLee } : undefined;
    const occasionChanges: Record<string, unknown>[] = [];
    const view = (): CalendarEventSnapshot => structuredClone({ ...saved, record: record(), ...(occasion ? { occasion } : {}) });
    const extra = (id: string, summary: string, start: string | number, end: string | number, is_all_day = false): CollectionRecord => ({
      record_id: id, source_id: id, received_at: 1, modified_at: 1, size_bytes: 0,
      hot_fields: { summary, start_at: typeof start === 'string' ? Date.parse(start) : start,
        end_at: typeof end === 'string' ? Date.parse(end) : end, is_all_day, status: 'confirmed' },
    });
    const localRows = agenda ? [
      ...Array.from({ length: 103 }, (_, index) => extra(`page-${index}`, `Planning slot ${index + 1}`,
        Date.parse('2026-10-29T16:00:00Z') + index * 60_000, Date.parse('2026-10-29T16:01:00Z') + index * 60_000)),
      extra('retreat', 'Team retreat', '2026-10-31T00:00:00Z', '2026-11-03T00:00:00Z', true),
      extra('overnight', 'Overnight handover', '2026-11-01T06:30:00Z', '2026-11-01T10:30:00Z'),
    ] : [];
    if (cancellable) localRows.push(extra('next-occurrence', 'Next customer planning', '2026-11-04T17:00:12.345Z', '2026-11-04T18:00:12.345Z'));
    const remoteRows = agenda ? [extra('remote', 'Remote planning', '2026-11-06T17:00:00Z', '2026-11-06T18:00:00Z')] : [];
    const reads: { slug: string; offset: number; from: number; before: number; allDay: boolean }[] = [];
    let failSource: string | null = null, holdSource: string | null = null;
    let releaseList: (() => void) | undefined;
    const agendaControls = { reads,
      fail(slug: string | null) { failSource = slug; },
      holdNext(slug: string) { holdSource = slug; },
      pending() { return releaseList !== undefined; },
      release() { if (!releaseList) throw new Error('No agenda read is waiting.'); const done = releaseList; releaseList = undefined; done(); },
    };
    const controls = { writes, responses, creates, deletes, deletionChecks, chatSends, createdCount: () => created.size,
      occasionChanges: () => structuredClone(occasionChanges),
      setConferenceUrl(url?: string) { saved.event.conference_url = url; },
      setStatus(status: 'confirmed' | 'tentative' | 'cancelled') { saved.event.status = status; },
      setRecurring(value: boolean) { saved.event.is_recurring = value; },
      setSpan(milliseconds: number) { saved.event.end_at = saved.event.start_at + milliseconds; },
      setAttendees(value: NonNullable<CalendarEventSnapshot['event']['attendees']>) { saved.event.attendees = value; saved.event.attendee_count = value.length; },
      setDeleteSupported(supported: boolean) { if (supported) saved.deletable = true; else delete saved.deletable; },
      replaceCalendar() { saved.incarnation = 'replacement-calendar'; },
      setReadAvailable(available: boolean) { readAvailable = available; },
      removeOnDecline() { removeOnDecline = true; },
      /** As an Outlook invitation: a decline without a reply is offered, and a decline removes it. */
      offerDeclineWithoutReply() { if (saved.invitation) saved.invitation.can_decline_without_reply = true; removeOnDecline = true; },
      /** An invitation its calendar can remove without a reply but cannot answer. */
      offerOnlyDeclineWithoutReply() {
        if (saved.invitation) Object.assign(saved.invitation, { can_respond: false, can_decline_without_reply: true,
          unavailable_reason: 'Organizer notification could not be verified for this invitation.' });
        removeOnDecline = true;
      },
      allowResponses(allowed: boolean) { if (saved.invitation) { saved.invitation.can_respond = allowed; saved.invitation.unavailable_reason = allowed ? '' : 'This calendar is read-only.'; } },
      failNextSave() { next = 'fail'; }, loseNextReply() { next = 'lost'; }, holdNextSave() { next = 'hold'; },
      releaseSave(fail = false) { if (!release) throw new Error('No calendar save is waiting.'); const done = release; release = undefined; done(fail); },
      holdNextRead() { holdRead = true; },
      readPending() { return releaseRead !== undefined; },
      releaseRead(fail = false) { if (!releaseRead) throw new Error('No calendar read is waiting.'); const done = releaseRead; releaseRead = undefined; done(fail); },
      changeSavedTitle(title: string) { saved.event.summary = title; saved.resource_version = `v${++version}`; },
      moveSavedEvent(start: number) {
        saved.event.end_at = start + (saved.event.end_at - saved.event.start_at);
        saved.event.start_at = start;
        saved.resource_version = `v${++version}`;
      },
      saved: view,
    };
    const overlapRequests: CalendarOverlapRequest[] = [];
    let overlapHold = false, overlapRelease: (() => void) | undefined, overlapFail = false, overlapPartial = false, overlapDense = false;
    const overlapControls = { requests: overlapRequests,
      holdNext() { overlapHold = true; }, pending() { return overlapRelease !== undefined; },
      release() { if (!overlapRelease) throw new Error('No overlap read is waiting.'); const done = overlapRelease; overlapRelease = undefined; done(); },
      fail(value: boolean) { overlapFail = value; }, partial(value: boolean) { overlapPartial = value; }, dense(value: boolean) { overlapDense = value; },
    };
    Object.assign(window, { __calendarOverlap: overlapControls, __calendarEvent: controls, __calendarAgenda: agendaControls, __connectionsFixture: async (method: string, raw: unknown) => {
      const args = raw as Record<string, unknown> | undefined;
      if (mode === 'event-reminder' && method === 'reminder.create_for_event') {
        const input = raw as ReminderEventCreateRequest;
        if (JSON.stringify(input.event) !== JSON.stringify(saved.reminder_event)) throw new Error('Wrong reminder event identity.');
        reminder = structuredClone(input);
        const row = reminderView()!;
        return { result: { reminder: row, when: row.when, confirmation: row.when } };
      }
      if (mode === 'event-reminder' && method === 'reminder.get') {
        const row = reminderView();
        return { result: { reminder: row?.reminder_id === args?.reminder_id ? row : null } };
      }
      if (mode === 'event-reminder' && method === 'reminder.list') {
        const row = reminderView();
        const page = args?.page as { state?: string; from?: number; before?: number } | undefined;
        const visible = row && (page?.state === undefined || page.state === 'all' || page.state === 'pending')
          && row.at >= (page?.from ?? -Infinity) && row.at < (page?.before ?? Infinity) ? [row] : [];
        return { result: { reminders: visible, count: row ? 1 : 0, delivered: [],
          ...(page ? { page: { state: page.state, matched_count: visible.length, next_cursor: null } } : {}) } };
      }
      if (method === 'chat.send') chatSends.push(structuredClone(args!));
      if (method === 'yours.change' && (args?.action === 'occasion.adopt_event' || args?.action === 'occasion.release_event')) {
        occasionChanges.push(structuredClone(args));
        if (args.action === 'occasion.release_event') {
          occasion = { waiting: waitingLee };
          return { result: { message: 'The event is let go, and its occasion waits for its next date again. The event stays in your calendar.' } };
        }
        occasion = { owner: { occasion_id: String(args.occasion_id ?? 'occ-new'), title: args.occasion_id ? 'Dr. Lee' : saved.event.summary,
          private: args.private === true }, waiting: [] };
        return { result: { message: `This event is Dr. Lee's next one, ${args.private === true ? 'Private' : 'Shown by name'}. It stays as it is in your calendar.` } };
      }
      if (method === 'collection.listInstances') return { result: { instances: [{
        slug, platform: 'calendar', adapter_type: provider, caps: {}, auth_state: 'healthy', last_synced_at: 1_700_000_000_000,
      }, ...(agenda ? [{ slug: 'work', platform: 'calendar', adapter_type: 'gcal', caps: {}, auth_state: 'healthy', last_synced_at: Date.now() }] : [])] } };
      if (method === 'collection.calendar.event.overlaps') {
        const request = raw as CalendarOverlapRequest; overlapRequests.push(structuredClone(request));
        const start = Date.parse('2026-10-28T16:15:00Z'), end = Date.parse('2026-10-28T16:45:00Z');
        const value: CalendarOverlapResult = { start_at: request.start_at, end_at: request.end_at,
          is_all_day: request.is_all_day, timezone: request.timezone, checked_at: Date.now(), truncated: overlapPartial,
          events: mode !== 'invitation' && request.start_at < end && request.end_at > start ? [{ summary: 'Design review', start_at: start, end_at: end,
            is_all_day: false, calendars: ['Design', 'Work'] }] : [],
          sources: [{ slug: 'local', name: 'On this server', status: 'local', last_synced_at: null },
            { slug: 'work', name: 'Work', status: overlapPartial ? 'stale' : 'synced', last_synced_at: 1_700_000_000_000 }] };
        if (mode === 'invitation' && request.include_bookings) {
          value.bookings = { status: 'checked', truncated: false, overlaps: [] };
        }
        const event = saved.event;
        if (proposal && request.start_at < event.end_at && request.end_at > event.start_at) {
          value.events.push({ summary: event.summary, start_at: event.start_at, end_at: event.end_at,
            is_all_day: false, calendars: ['Work'] });
        }
        if (overlapDense && value.events[0]) {
          const first = value.events[0];
          value.events.push(...Array.from({ length: 11 }, (_, index) => ({ ...first, summary: `Design review ${index + 2}`,
            start_at: start + (index + 1) * 60_000, end_at: end + (index + 1) * 60_000 })));
        }
        if (overlapHold) { overlapHold = false; await new Promise<void>(done => { overlapRelease = done; }); }
        if (overlapFail) return { error: { code: 'unavailable', message: 'Could not read calendar data.' } };
        return { result: structuredClone(value) };
      }
      if (method === 'collection.calendar.event.destinations') return { result: { destinations: [
        { slug, calendar_id: slug, name: connected ? 'Work calendar' : 'On this server', provider, incarnation: 'local-calendar-1', ...(connected ? { can_invite: true } : {}) },
        ...(agenda ? [{ slug: 'work', calendar_id: 'work', name: 'Work calendar', provider: 'gcal', incarnation: 'work-calendar-1', can_invite: true }] : []),
      ], unavailable: [], usual_alert_minutes: 15 } };
      if (method === 'contact.search.local') return { result: { contacts: (String(args?.query ?? '').toLowerCase().includes('ada')
        ? [{ email: 'ada@example.com', name: 'Ada Lovelace' }] : []), total: 1 } };
      if (method === 'collection.calendar.event.create') {
        const request = raw as CalendarEventCreateRequest; creates.push(structuredClone(request));
        const prior = created.get(request.creation_id);
        if (prior) return { result: structuredClone(prior) };
        const behavior = next; next = null;
        const interrupted = behavior === 'hold' && await new Promise<boolean>(done => { release = done; });
        if (behavior === 'fail' || interrupted) return { error: { code: 'invalid_args', message: 'The event could not be created.' } };
        const source_id = `created-${created.size + 1}`, record_id = `cal:${request.slug}:${source_id}`;
        const record: CollectionRecord = { record_id, source_id, received_at: Date.now(), modified_at: Date.now(), size_bytes: request.description.length,
          hot_fields: { summary: request.summary, location: request.location, start_at: request.start_at, end_at: request.end_at,
            is_all_day: request.is_all_day, status: 'confirmed' }, body_inline: request.description };
        const value: CalendarEventCreated = { slug: request.slug, ...(request.send_invitations ? { invitations_requested: true as const } : {}), snapshot: { record, incarnation: request.expected_incarnation, resource_version: 'created-v1', editable: request.slug === 'local',
          ...(request.slug === 'local' ? { deletable: true as const } : { read_only_reason: 'Edit this event in its connected calendar.' }),
          event: { record_id, source_id, calendar_id: request.calendar_id, calendar_name: request.slug === 'local' ? 'On this server' : 'Work calendar',
            summary: request.summary, description: request.description, location: request.location, start_at: request.start_at, end_at: request.end_at,
            timezone: request.timezone, is_all_day: request.is_all_day, status: 'confirmed', is_recurring: false, updated_at: Date.now(),
            ...(request.guests?.length ? { attendees: request.guests.map(guest => ({ ...guest, response_status: 'needs_action' as const })), attendee_count: request.guests.length } : {}) } } };
        created.set(request.creation_id, structuredClone(value));
        if (behavior === 'lost') return { error: { code: 'timeout', message: 'The creation reply was lost.' } };
        return { result: structuredClone(value) };
      }
      if (method === 'collection.list' && args?.platform === 'calendar') {
        const range = args.calendar_window as { from: number; before: number } | undefined;
        const filters = args.filters as { is_all_day?: boolean } | undefined;
        const offset = typeof args.offset === 'number' ? args.offset : 0;
        const limit = typeof args.limit === 'number' ? args.limit : 100;
        reads.push({ slug: String(args.slug), offset, from: range?.from ?? 0, before: range?.before ?? 0, allDay: filters?.is_all_day === true });
        if (holdSource === args.slug) { holdSource = null; await new Promise<void>(done => { releaseList = done; }); }
        if (failSource === args.slug) return { error: { code: 'unavailable', message: 'Calendar service unavailable.' } };
        const rows = [...(args.slug === slug ? [record(), ...localRows] : args.slug === 'work' ? remoteRows : []),
          ...[...created.values()].filter(value => value.slug === args.slug).map(value => value.snapshot.record)];
        const matches = rows.filter(row => !removed.has(String(row.source_id)) && (!filters || row.hot_fields.is_all_day === filters.is_all_day)
          && (!range || (Number(row.hot_fields.start_at) < range.before && Number(row.hot_fields.end_at) > range.from)))
          .sort((a, b) => Number(a.hot_fields.start_at) - Number(b.hot_fields.start_at) || a.record_id.localeCompare(b.record_id));
        return { result: { records: structuredClone(matches.slice(offset, offset + limit)),
          source_freshness: { last_success_at: Date.now(), age_ms: 0, degraded: false, pending: 0, stale: false } } };
      }
      if (method === 'collection.get' && args?.platform === 'calendar') return { result: { record: args.record_id === saved.event.record_id ? removed.has(saved.event.source_id) ? null : structuredClone(record())
        : structuredClone([...created.values()].find(value => value.slug === args.slug && value.snapshot.record.record_id === args.record_id && !removed.has(value.snapshot.event.source_id))?.snapshot.record ?? null) } };
      if (method === 'collection.calendar.event.get') {
        if (removed.has(String(args?.source_id))) return { error: { code: 'not_found', message: 'This event is no longer in the calendar.' } };
        const createdEvent = [...created.values()].find(value => value.slug === args?.slug && value.snapshot.event.source_id === args?.source_id);
        if (createdEvent) return { result: structuredClone(createdEvent.snapshot) };
        if (args?.slug !== slug || args.source_id !== saved.event.source_id) throw new Error('Wrong fixture calendar event identity.');
        if (holdRead) {
          holdRead = false;
          if (await new Promise<boolean>(done => { releaseRead = done; })) return { error: { code: 'unavailable', message: 'The event read was interrupted.' } };
        }
        const value = view();
        if (!readAvailable) {
          delete value.provider_verified;
          if (editableRemote) { value.editable = false; value.editable_fields = []; }
          value.refresh_error = 'The calendar could not be refreshed. Showing the last synced details.';
          if (value.invitation) { value.invitation.can_respond = false; value.invitation.unavailable_reason = 'Organizer notification could not be verified.'; }
        }
        return { result: value };
      }
      if (method === 'collection.calendar.event.delete') {
        const request = raw as CalendarEventDeleteRequest; deletes.push(structuredClone(request));
        const behavior = next; next = null;
        const interrupted = behavior === 'hold' && await new Promise<boolean>(done => { release = done; });
        if (behavior === 'fail' || interrupted) return { error: { code: 'unavailable', message: 'The deletion was interrupted.' } };
        const permitted = request.occurrence ? saved.occurrence_cancel?.series_id === request.occurrence.series_id
          && request.occurrence.calendar_id === saved.event.calendar_id : !connected && saved.deletable;
        if (request.slug !== slug || request.source_id !== saved.event.source_id || !permitted
          || request.expected_version !== saved.resource_version || request.expected_incarnation !== saved.incarnation) {
          return { error: { code: 'resource_changed', message: 'This event or calendar changed. Check before deleting it.' } };
        }
        removed.add(request.source_id);
        if (behavior === 'lost') return { error: { code: 'timeout', message: 'The deletion reply was lost.' } };
        return { result: { slug, source_id: request.source_id, incarnation: saved.incarnation, deleted: true } };
      }
      if (method === 'collection.calendar.event.checkDeletion') {
        const request = raw as CalendarEventDeletionCheckRequest; deletionChecks.push(structuredClone(request));
        if (!readAvailable) return { error: { code: 'unavailable', message: 'This calendar is unavailable. Check again later.' } };
        if (request.slug !== slug || request.source_id !== saved.event.source_id || request.expected_incarnation !== saved.incarnation
          || cancellable && (request.occurrence?.series_id !== saved.occurrence_cancel?.series_id || request.occurrence?.calendar_id !== saved.event.calendar_id)) {
          return { error: { code: 'resource_changed', message: 'This calendar was removed or replaced. Reopen it before deleting an event.' } };
        }
        return { result: { slug, source_id: request.source_id, incarnation: saved.incarnation,
          snapshot: removed.has(request.source_id) ? null : view() } };
      }
      if (method === 'collection.calendar.event.respond') {
        const request = raw as CalendarEventRespondRequest; responses.push(structuredClone(request));
        const behavior = next; next = null;
        const interrupted = behavior === 'hold' && await new Promise<boolean>(done => { release = done; });
        if (behavior === 'fail' || interrupted) return { error: { code: 'unavailable', message: 'The response was interrupted.' } };
        if (request.expected_version !== saved.resource_version || request.expected_incarnation !== saved.incarnation || !saved.invitation
          || !(request.send_reply === false ? saved.invitation.can_decline_without_reply === true : saved.invitation.can_respond)
          || request.response === 'propose_time' && !saved.invitation.can_propose_time) {
          return { error: { code: 'resource_changed', message: 'The invitation changed before responding.' } };
        }
        saved.invitation.response = request.response === 'propose_time' ? 'tentative' : request.response;
        saved.resource_version = `v${++version}`;
        if (behavior === 'lost') return { error: { code: 'timeout', message: 'The response reply was lost.' } };
        return { result: removeOnDecline && request.response === 'declined'
          ? { removed: true, source_id: saved.event.source_id, response: 'declined' }
          : { removed: false, snapshot: view(), ...(request.response === 'propose_time' ? { proposal_submitted: true } : {}) } };
      }
      if (method === 'collection.calendar.event.update') {
        const request = raw as CalendarEventUpdateRequest; writes.push(structuredClone(request));
        const behavior = next; next = null;
        const interrupted = behavior === 'hold' && await new Promise<boolean>(done => { release = done; });
        if (behavior === 'fail' || interrupted) return { error: { code: 'unavailable', message: 'The calendar save was interrupted.' } };
        if (request.expected_version !== saved.resource_version || request.expected_incarnation !== saved.incarnation
          || request.source_id !== saved.event.source_id || (occurrence && request.scope !== 'occurrence')) {
          return { error: { code: 'resource_changed', message: 'The event changed since you opened it. Your draft is kept.' } };
        }
        const { alert_minutes: alert, ...patch } = request.patch, { alerts, ...event } = saved.event;
        const kept = alert === undefined ? alerts : alert === 'usual' ? undefined : alert === null ? [] : [alert];
        saved = { ...saved, resource_version: `v${++version}`, event: { ...event, ...patch, ...(kept ? { alerts: kept } : {}), updated_at: 1_700_000_000_000 + version } };
        if (behavior === 'lost') return { error: { code: 'timeout', message: 'The save reply was lost.' } };
        return { result: view() };
      }
      if (method === 'data.timeline') return { result: { entries: [] } };
      return undefined;
    } });
  }, { mode, agenda });
};

declare global { interface Window { __calendarEvent: {
  writes: CalendarEventUpdateRequest[];
  occasionChanges(): Record<string, unknown>[];
  creates: CalendarEventCreateRequest[];
  createdCount(): number;
  responses: CalendarEventRespondRequest[];
  deletes: CalendarEventDeleteRequest[];
  deletionChecks: CalendarEventDeletionCheckRequest[];
  chatSends: Record<string, unknown>[];
  setConferenceUrl(url?: string): void;
  setStatus(status: 'confirmed' | 'tentative' | 'cancelled'): void;
  setRecurring(value: boolean): void;
  setSpan(milliseconds: number): void;
  setAttendees(value: NonNullable<CalendarEventSnapshot['event']['attendees']>): void;
  setDeleteSupported(supported: boolean): void;
  replaceCalendar(): void;
  setReadAvailable(available: boolean): void;
  removeOnDecline(): void; offerDeclineWithoutReply(): void; offerOnlyDeclineWithoutReply(): void; allowResponses(allowed: boolean): void;
  failNextSave(): void; loseNextReply(): void; holdNextSave(): void; releaseSave(fail?: boolean): void;
  holdNextRead(): void; releaseRead(fail?: boolean): void; readPending(): boolean;
  changeSavedTitle(title: string): void; moveSavedEvent(start: number): void; saved(): CalendarEventSnapshot;
} } }
declare global { interface Window { __calendarAgenda: {
  reads: { slug: string; offset: number; from: number; before: number; allDay: boolean }[];
  fail(slug: string | null): void; holdNext(slug: string): void; pending(): boolean; release(): void;
} } }

declare global { interface Window { __calendarOverlap: {
  requests: CalendarOverlapRequest[]; holdNext(): void; pending(): boolean; release(): void;
  fail(value: boolean): void; partial(value: boolean): void; dense(value: boolean): void;
} } }
