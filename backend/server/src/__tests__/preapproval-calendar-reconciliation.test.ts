import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { collectionGrantEntry, opGrantEntry, type RecipeDefinition } from '@recued/contracts';
import { createGcalAdapterFactory, type GcalEvent } from '../collections/calendar/gcal-provider.js';
import type { HttpFetcher } from '../collections/mail/oauth.js';
import type { PreapprovalOrigin } from '../preapproval-model.js';
import { recordStep, resourceFixture, resourceFixtureDisposers } from './preapproval-resources-fixture.js';

afterEach(async () => {
  for (const dispose of resourceFixtureDisposers.splice(0).reverse()) await dispose();
});

const account = 'reviewer@example.test';
const eventPath = '/calendar/v3/calendars/' + encodeURIComponent(account) + '/events';
const insertedEventUrl = 'https://calendar.google.com/calendar/event?eid=ZXhhY3QtZXZlbnQ';
const response = (status: number, body: unknown) => ({
  status, ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const fixture = async () => {
  const secrets = new Map([
    ['gcal.google.access_token', 'test-access-token'],
    ['gcal.google.expires_at', String(Date.now() + 3600_000)],
  ]);
  const accountStore = {
    get: async (key: string) => secrets.get(key) ?? null,
    set: async (key: string, value: string) => { secrets.set(key, value); },
    delete: async (key: string) => { secrets.delete(key); },
  };
  let event: GcalEvent | undefined;
  const insert = vi.fn(async (path: string, body: GcalEvent) => {
    if (path !== eventPath) throw new Error('Wrong calendar');
    event = { ...body, iCalUID: body.id + '@google.test', status: 'confirmed', htmlLink: insertedEventUrl };
    throw new Error('Google inserted the event but its response was lost');
  });
  const get = vi.fn(async (_path: string) => response(200, event));
  const fetcher: HttpFetcher = async (url, init) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/users/me/calendarList')) return response(200, { items: [{ id: account, primary: true, accessRole: 'owner' }] });
    if (init?.method === 'POST') return insert(pathname, JSON.parse(init.body ?? 'null'));
    if (pathname === eventPath) return response(200, { items: [], nextSyncToken: 'fixture-cursor' });
    if (event && pathname === eventPath + '/' + event.id) return get(pathname);
    throw new Error('Unexpected Google Calendar request: ' + pathname);
  };
  const factory = createGcalAdapterFactory({
    accountStore, fetcher, scheduler: () => () => {},
    providerConfig: { tokenUrl: 'https://oauth2.googleapis.com/token', clientId: 'fixture', clientSecret: 'fixture' },
  });
  const f = await resourceFixture(undefined, { googleCalendar: { factory, config: { account_slug: 'google' } } });
  const step: RecipeDefinition['steps'][number] = { id: 'event', ingredient: 'calendar-create',
    input: { slug: 'google', calendar_id: 'primary', event: { summary: 'Reviewed event', timezone: 'UTC',
      start_at: f.clock.now + 86_400_000, end_at: f.clock.now + 90_000_000, is_all_day: false } } };
  f.save([step, recordStep('b')]);
  const prepare = async (origin: PreapprovalOrigin = f.origin) => {
    const original = await f.service.prepare(f.request(), origin);
    await f.storage.repository.decide(await f.decision(original.proposal_id), f.responder);
    const run = await f.run(original.future_execution_ref);
    expect(run.success).toBe(false);
    const before = await f.storage.repository.inspect(original.proposal_id);
    expect(before.members[0]).toMatchObject({ status: 'in_doubt', provider_verification: 'calendar' });
    return { before, request: { proposal_id: original.proposal_id, member_id: before.members[0]!.member_id } };
  };
  return { ...f, insert, get, savedEvent: () => event!, verify: f.composed.handlers.reconcile!, prepare };
};

it('verifies only the exact Google event and excludes it from a fresh review of remaining work', async () => {
  const f = await fixture();
  const { before, request } = await f.prepare();
  expect(before.recovery?.eligible).toBe(false);
  expect(f.insert).toHaveBeenCalledTimes(1);
  expect(f.savedEvent().id).toMatch(/^[a-v0-9]{5,1024}$/);
  expect(f.savedEvent().extendedProperties?.private?.recuedReviewedCreate).toMatch(/^sha256:[0-9a-f]{64}$/);

  f.get.mockResolvedValueOnce(response(404, { error: 'not found' }))
    .mockResolvedValueOnce(response(200, { ...f.savedEvent(), extendedProperties: { private: { recuedReviewedCreate: 'another attempt' } } }))
    .mockResolvedValueOnce(response(200, { ...f.savedEvent(), id: 'other-event' }))
    .mockResolvedValueOnce(response(200, { ...f.savedEvent(), status: 'cancelled' }));
  for (let check = 0; check < 4; check++) {
    const result = await f.verify(request, f.responder);
    expect(result.status).toBe('unknown');
    expect(result.inspection.recovery?.eligible).toBe(false);
    expect(result.inspection.members[0]?.verified_calendar_event_url).toBeUndefined();
  }
  const verified = await f.verify(request, f.responder);
  expect(verified.status, verified.message).toBe('verified');
  expect(verified.inspection.execution_status).toBe('in_doubt');
  expect(verified.inspection.members[0]).toMatchObject({ status: 'in_doubt', reconciled_outcome: 'succeeded',
    verified_calendar_event_url: insertedEventUrl });
  expect(verified.inspection.recovery?.eligible).toBe(true);
  const listed = await f.storage.repository.list('', 10);
  const listedOutcome = listed.proposals.find(proposal => proposal.proposal_id === request.proposal_id)?.members[0];
  expect(listedOutcome).toMatchObject({ reconciled_outcome: 'succeeded' });
  expect(listedOutcome?.verified_calendar_event_url).toBeUndefined();
  expect(f.get).toHaveBeenCalledTimes(5);
  expect(f.get).toHaveBeenLastCalledWith(eventPath + '/' + f.savedEvent().id);
  expect(f.row('b')?.title).toBe('b');

  const reopened = await f.reopen();
  const retained = await reopened.composed.handlers.reconcile!(request, reopened.responder);
  expect(retained.evidence_id).toBe(verified.evidence_id);
  expect(retained.inspection.members[0]?.verified_calendar_event_url).toBe(insertedEventUrl);
  expect(f.get).toHaveBeenCalledTimes(5);
  const next = await reopened.service.continuePlan({ proposal_id: request.proposal_id, idempotency_key: randomUUID(),
    activation: { kind: 'one_shot', run_at: reopened.clock.now + 60_000, time_zone: 'UTC' },
    decision_deadline: reopened.clock.now + 30_000, dispatch_deadline: reopened.clock.now + 120_000 }, reopened.responder);
  const review = await reopened.storage.repository.review(next.proposal_id, reopened.responder);
  expect(review.members.map(member => member.op_id)).toEqual(['fixture.note.update']);
  expect(review.continuation?.completed[0]?.action_ref).toBe(before.members[0]?.action_ref);
  expect(reopened.row('b')?.title).toBe('b');
  await reopened.storage.repository.decide(await reopened.decision(next.proposal_id), reopened.responder);
  expect((await reopened.run(next.future_execution_ref)).success).toBe(true);
  expect(reopened.row('b')?.title).toBe('Reviewed b');
  expect(f.insert).toHaveBeenCalledTimes(1);
});

const readDenials = ['missing bearer read permission', 'calendar read grant revoked during verification'] as const;
it.each(readDenials)('enforces the original calendar read authority after %s', async (scenario) => {
  const f = await fixture();
  const operations = ['core.preapproval.request', 'core.schedule.recipe', 'core.data.calendar.create', 'core.data.calendar.get', 'fixture.note.update'];
  const contract = f.definitions.mint({ minted_by: 'owner', display_name: 'Original requester', door_types: ['mcp'],
    scope: { channels: ['mcp'], actors: ['contracted_user'], operation_ids: operations } });
  for (const operation of operations) f.grants.set(contract.contract_id, opGrantEntry(operation), true, f.clock.now);
  const calendarGrant = collectionGrantEntry('calendar');
  f.grants.set(contract.contract_id, calendarGrant, true, f.clock.now);
  const revokedDuringRead = scenario === 'calendar read grant revoked during verification';
  const credential = f.inbound.issueToken({ value: { label: 'Original token', concurrency_tier: 3, chat_mode: null,
    contract_id: contract.contract_id, grants: { ['core/' + f.recipe.recipe_id]: true,
      ...(revokedDuringRead ? { 'core.data.calendar.get': true } : {}) } },
    now: f.clock.now }).record;
  const origin: PreapprovalOrigin = { mode: 'contract', contract_id: contract.contract_id, entry: 'kernel', credential_id: credential.token_id,
    credential_label: 'Original token', entry_tool_grants: [], entry_raw_op_id: 'core.preapproval.request', recipe_grant_key: null,
    display_name: 'Original requester', source: { channel: 'mcp', actor: 'contracted_user', agent_id: 'assistant', tool_call_id: 'request',
      mcp_token_id: credential.token_id, contract_id: contract.contract_id } };
  const { request } = await f.prepare(origin);
  if (revokedDuringRead) f.get.mockImplementationOnce(async () => {
    f.grants.set(contract.contract_id, calendarGrant, false, f.clock.now);
    return response(200, f.savedEvent());
  });
  const blocked = { code: revokedDuringRead ? 'preapproval_stale' : 'preapproval_authority_changed' };
  await expect(f.verify(request, f.responder)).rejects.toMatchObject(blocked);
  expect((await f.storage.repository.inspect(request.proposal_id)).members[0]?.reconciled_outcome).toBeNull();
  await expect(f.verify(request, f.responder)).rejects.toMatchObject(blocked);
  expect(f.get).toHaveBeenCalledTimes(revokedDuringRead ? 1 : 0);
  expect(f.insert).toHaveBeenCalledTimes(1);
});
