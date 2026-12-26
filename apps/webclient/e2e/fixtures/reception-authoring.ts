import type { ApprovalWorkflowTargetsResult, BookingCoverApplyRequest, BookingCoverReview, ReceptionEndpointKind, ReceptionPageConfig, ViewAsVisitorPanel } from '@recued/contracts';

export const installReceptionAuthoringFixture = (fixture: { page: ReceptionPageConfig; panels: Partial<Record<ReceptionEndpointKind, ViewAsVisitorPanel>> }) => {
  const view = window as any, original = view.__receptionFixture;
  const params = new URLSearchParams(location.search), now = 1_700_000_000_000;
  const cover = params.has('authoring_booking_cover');
  const expandedCover = params.get('authoring_booking_cover') === 'expanded';
  let coverAttempts = 0;
  const coverage: BookingCoverReview = { time_zone: 'UTC', appointments: [] };
  if (cover) {
    const endpoint = view.__endpoints.endpoints.find((row: { kind: string }) => row.kind === 'scheduling_link');
    endpoint.metadata = {
      display_name: 'Design consultation', available_window_definition: { tz: 'UTC' },
      team: {
        hosts: [
          { name: 'Maya', email: 'maya@example.test',
            calendar: { slug: 'outlook-work', incarnation: 'work-connection', calendar_id: 'work-calendar' } },
          { name: 'Alex', email: 'alex@example.test',
            calendar: { slug: 'outlook-work', incarnation: 'work-connection', calendar_id: 'personal-calendar' } },
        ],
        sender_mail_instance: 'studio-mail',
      },
    };
    endpoint.expires_at = null;
    const start = Date.parse('2026-12-08T17:00:00Z');
    const titles = expandedCover
      ? ['Project kickoff', 'Plan review', 'Lighting consultation', 'Site visit', 'Budget review', 'Finish selection', 'Client walkthrough', 'Studio handoff']
      : ['Project kickoff', 'Plan review', 'Studio visit'];
    coverage.appointments = titles.map((title, index) => ({
      booking_id: 'booking-' + (index + 1), title, start_at: start + index * 1_800_000,
      end_at: start + (index + 1) * 1_800_000, revision: String(index + 1).repeat(64),
      candidates: (expandedCover ? ![2, 6].includes(index) : index < 2) ? [{ email: 'alex@example.test', name: 'Alex' }] : [],
    }));
  }
  const state = view.__authoring = { page: params.has('authoring_new_page') ? null : fixture.page,
    previews: {} as Record<string, string>, created: [] as Array<Record<string, any>>, saves: [] as ReceptionPageConfig[] };
  const canonical = (args: any) => JSON.stringify({ kind: args.kind, packet: args.packet_declaration, expires: args.expires_at ?? null, metadata: args.metadata });
  view.__receptionFixture = async (method: string, raw: unknown) => {
    const args = structuredClone((raw ?? {}) as Record<string, any>);
    const result = await original(method, raw); // Includes every call in the shared recorder and honors holds/failures.
    if (result?.error) return result;
    if (method === 'reception.endpoints.list') {
      const intake = params.has('authoring_booking_intake') ? {
        booking_intake_supported: true,
        endpoints: result.result.endpoints.map((row: import('@recued/contracts').EndpointSummary) =>
          row.endpoint_id === 'customer-intake' ? { ...row, enabled: true, expires_at: null,
            metadata: { display_name: 'Service visit details' } } : row),
      } : {};
      const closures = params.has('authoring_booking_closures') ? { booking_closure_calendars: [
        { calendar_id: 'e05bce13-0e39-4c79-a6f3-4012248583cc', revision: 3, name: 'Office holidays' },
      ] } : {};
      const team = cover || params.has('authoring_booking_team') ? { booking_team_mailboxes: ['studio-mail'] } : {};
      if (cover) result.result.booking_cover_supported = true;
      return { result: { ...result.result, ...intake, ...closures, ...team, intake_details_supported: true, local_calendar_booking_supported: true, one_booking_at_a_time_supported: true, special_hours_supported: true, outlook_booking_calendars: [
        { slug: 'outlook-work', incarnation: 'work-connection', calendar_id: 'work-calendar', name: 'Work', available: true },
        { slug: 'outlook-work', incarnation: 'work-connection', calendar_id: 'personal-calendar', name: 'Personal', available: true },
      ] } };
    }
    if (cover && method === 'reception.booking_cover.review') return { result: coverage };
    if (cover && method === 'reception.booking_cover.apply') {
      if (expandedCover) {
        ++coverAttempts;
        if (coverAttempts === 1) return { error: { code: 'connection_lost', message: 'Apply reply lost.' } };
        if (coverAttempts === 2) return { error: { code: 'booking_cover_changed', message: 'Coverage changed. Review again.' } };
      }
      const request = args as BookingCoverApplyRequest;
      return { result: { recorded_at: now, transfers: request.transfers.map(choice => {
        const { booking_id, start_at, end_at, candidates } = coverage.appointments.find(row => row.booking_id === choice.booking_id)!;
        return { booking_id, start_at, end_at, previous_host: 'Maya', new_host: candidates.find(c => c.email === choice.replacement_email)!.name };
      }) } };
    }
    const revision = () => state.page ? JSON.stringify(state.page) : 'absent';
    if (method === 'reception.page.get') return { result: { config: structuredClone(state.page),
      last_updated_at: state.page ? now : null, ...(params.has('legacy_page') ? {} : { revision: revision(), setup_retry_supported: true }) } };
    if (method === 'reception.page.upsert') {
      if (args.expected_revision !== undefined && args.expected_revision !== revision()) {
        return { error: { code: 'reception_page_changed', message: 'The Reception page changed.' } };
      }
      state.page = args.config;
      state.saves.push(structuredClone(args.config));
      return { result: { ok: true, last_updated_at: now } };
    }
    if (method === 'reception.approval.targets') return { result: { targets: [
      { kind: 'task', id: 'task-project', label: 'Prepare customer project' },
      { kind: 'commitment', id: 'commitment-project', label: 'Deliver customer project' },
      { kind: 'recipe', id: 'recipe-project', label: 'Customer project intake' },
    ], truncated: false } satisfies ApprovalWorkflowTargetsResult };
    if (method === 'reception.endpoint.preview_draft') {
      const hash = 'authoring-preview-' + (Object.keys(state.previews).length + 1); state.previews[hash] = canonical(args);
      return { result: { html: '<!doctype html><html><body><h1>Customer project preview</h1><p>Preview supplied by the local fixture.</p></body></html>',
        preview_hash: hash, visible_fields: [], expires_at: now + 600_000, view_as_visitor: fixture.panels[args.kind as ReceptionEndpointKind] } };
    }
    if (method === 'reception.endpoint.create') {
      if (state.previews[args.preview_hash] !== canonical(args)) return { error: { code: 'preview_hash_mismatch', message: 'Review the updated settings before creating the link.' } };
      const prior = args.setup_request_id ? state.created.findIndex(row => row.setup_request_id === args.setup_request_id) : -1;
      if (prior >= 0) return { error: { code: 'reception_setup_link_exists', message: 'This link has already been created.',
        details: { endpoint_id: 'created-' + (prior + 1), setup_request_id: args.setup_request_id } } };
      const id = 'created-' + (state.created.length + 1); state.created.push(args);
      view.__endpoints.endpoints.push({ endpoint_id: id, kind: args.kind, enabled: false, packet_declaration: args.packet_declaration,
        metadata: args.metadata, expires_at: args.expires_at ?? null, created_at: now, created_by_client_id: 'fixture-owner',
        long_lived_acknowledged_at: args.expires_at ? null : now, revoked_at: null, revocation_reason: null, audit_count: 0, last_accessed_at: null });
      return { result: { endpoint_id: id, public_locator: '/reception/created/' + id, bearer_secret_once: 'created-once',
        share_url_once: 'https://fixture.example.test/reception/created/' + id + '?t=created-once', enabled: false } };
    }
    if (method === 'reception.endpoint.set_intake_details') {
      const endpoint = view.__endpoints.endpoints.find((row: any) => row.endpoint_id === args.endpoint_id);
      if (!endpoint || endpoint.kind !== 'intake_form') return { error: { code: 'endpoint_not_found', message: 'Form unavailable' } };
      const metadata = { ...endpoint.metadata };
      if (args.allow_additional_details === true) metadata.allow_additional_details = true;
      else delete metadata.allow_additional_details;
      endpoint.metadata = metadata;
      return { result: { ok: true } };
    }
    if (method === 'reception.endpoint.set_calendar_check') {
      const endpoint = view.__endpoints.endpoints.find((row: any) => row.endpoint_id === args.endpoint_id);
      if (!endpoint || endpoint.kind !== 'scheduling_link') return { error: { code: 'endpoint_not_found', message: 'Link unavailable' } };
      endpoint.metadata = { ...endpoint.metadata };
      if (typeof args.check_local_calendar === 'boolean') endpoint.metadata.check_local_calendar = args.check_local_calendar;
      if (typeof args.one_booking_at_a_time === 'boolean') endpoint.metadata.one_booking_at_a_time = args.one_booking_at_a_time;
      if (args.outlook_calendar === null) delete endpoint.metadata.outlook_calendar;
      else if (args.outlook_calendar !== undefined) endpoint.metadata.outlook_calendar = args.outlook_calendar;
      if (args.pre_appointment_form) {
        if (args.pre_appointment_form.form_id === null) delete endpoint.metadata.pre_appointment_form_id;
        else endpoint.metadata.pre_appointment_form_id = args.pre_appointment_form.form_id;
      }
      if (args.special_hours) {
        endpoint.metadata.available_window_definition = {
          ...endpoint.metadata.available_window_definition,
          special_hours: args.special_hours.dates,
        };
      }
      if (args.team) {
        if (args.team.value === null) delete endpoint.metadata.team;
        else endpoint.metadata.team = args.team.value;
      }
      if (args.closure_calendar) {
        const calendar = args.closure_calendar.calendar;
        if (calendar === null) delete endpoint.metadata.closure_calendar_id;
        else endpoint.metadata.closure_calendar_id = calendar.calendar_id;
      }
      return { result: { ok: true } };
    }
    return result;
  };
};
