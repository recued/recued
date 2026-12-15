import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { makeContactHandlers } from '../contact-handler.js';
import { createContactStore, type ContactStore } from '../storage/contact-store.js';
import type { WsClient } from '../ws-server.js';

const owner = { instance_id: null, token_instance_id: 'owner-web' } as WsClient;
const anonymous = { instance_id: null } as WsClient;
const id = '00000000000000000000000000000001';
const desk = 'alex+desk@example.test';
let db: Database.Database;
let store: ContactStore;

beforeEach(() => { db = new Database(':memory:'); store = createContactStore(db); });
afterEach(() => db.close());

const fixtures = () => {
  const alex = store.upsertManual({ email: 'alex@example.test', name: 'Alex' });
  const blair = store.upsertManual({ email: 'blair@example.test', name: 'Blair' });
  const alias = store.upsertContactAlias({ contact_id: alex.contact_id!, kind: 'email_alias', alias_pattern: desk, source: 'manual' });
  const members = [{ contact_id: alex.contact_id!, email: desk }, { contact_id: blair.contact_id!, email: blair.email }];
  return { alex, blair, alias, members, request: { id, name: 'Team update', expected_revision: 0, members } };
};

it('keeps the chosen address and historical IDs across store reopen, primary changes, merge, and split', async () => {
  const { alex, blair, members, request } = fixtures();
  const saved = await makeContactHandlers({ store })!.handlers['contact.recipient_groups.save'](request, owner);
  expect(saved.members).toEqual(members.map((member, index) => ({ ...member, name: index ? 'Blair' : 'Alex', status: 'ready' })));

  store = createContactStore(db);
  const handlers = makeContactHandlers({ store })!.handlers;
  expect(await handlers['contact.recipient_groups.list']({}, owner)).toEqual({ groups: [{ id, name: request.name, member_count: 2 }] });
  store.changeVerifiedEmail({ contact_id: alex.contact_id!, email: 'alex@new.example.test' });
  const alexAfterChange = store.getByContactId(alex.contact_id!)!;
  store.setMergedInto([alexAfterChange], blair.email, 2_000);
  const merged = await handlers['contact.recipient_groups.get']({ id }, owner);
  expect(merged.members).toMatchObject(members.map(member => ({ ...member, status: 'ready' })));
  store.setMergedInto([store.getByContactId(alex.contact_id!)!], null, 3_000);
  const split = await handlers['contact.recipient_groups.get']({ id }, owner);
  expect(split.members).toEqual(saved.members);
});

it('flags removed, reassigned and deleted recipients and validates a replacement on save', async () => {
  const { alex, blair, alias, request } = fixtures();
  const handlers = makeContactHandlers({ store })!.handlers;
  const save = handlers['contact.recipient_groups.save'];
  const read = () => handlers['contact.recipient_groups.get']({ id }, owner);
  await save(request, owner);

  store.deleteContactAlias(alias.id);
  expect((await read()).members[0]).toMatchObject({ email: desk, status: 'address_unlinked' });
  store.upsertContactAlias({ contact_id: blair.contact_id!, kind: 'email_alias', alias_pattern: desk, source: 'manual' });
  expect((await read()).members[0]).toMatchObject({ contact_id: alex.contact_id, email: desk, status: 'address_unlinked' });
  await expect(save({ ...request, name: 'Updated', expected_revision: 1 }, owner))
    .rejects.toMatchObject({ code: 'bad_request' });
  const corrected = await save({ ...request, expected_revision: 1,
    members: [{ contact_id: alex.contact_id!, email: alex.email }, request.members[1]!] }, owner);
  expect(corrected.members[0]).toMatchObject({ email: alex.email, status: 'ready' });
  store.delete(alex.email);
  expect((await read()).members[0]).toMatchObject({ email: alex.email, status: 'contact_missing' });
});

it('requires a paired client and protects concurrent edits and delayed retries', async () => {
  const { request } = fixtures();
  const handlers = makeContactHandlers({ store })!.handlers;
  const list = handlers['contact.recipient_groups.list'];
  const get = handlers['contact.recipient_groups.get'];
  const save = handlers['contact.recipient_groups.save'];
  const remove = handlers['contact.recipient_groups.delete'];
  const deletion = { id, expected_revision: 1 };
  for (const promise of [list({}, anonymous), get({ id }, anonymous), save(request, anonymous), remove(deletion, anonymous)]) {
    await expect(promise).rejects.toMatchObject({ code: 'unauthorized' });
  }

  const created = await save(request, owner);
  expect(await save(request, owner)).toEqual(created);
  const rename = { ...request, expected_revision: created.revision, name: 'Weekly update' };
  const renamed = await save(rename, owner);
  expect(await save(rename, owner)).toEqual(renamed);
  await expect(save({ ...rename, name: 'Another edit' }, owner)).rejects.toMatchObject({ code: 'conflict' });
  await expect(remove(deletion, owner)).rejects.toMatchObject({ code: 'conflict' });
  expect(await get({ id }, owner)).toEqual(renamed);
  const deleteLatest = { id, expected_revision: renamed.revision };
  expect(await remove(deleteLatest, owner)).toEqual({ deleted: true });
  expect(await remove(deleteLatest, owner)).toEqual({ deleted: true });
  await expect(save(request, owner)).rejects.toMatchObject({ code: 'conflict' });
  await expect(get({ id }, owner)).rejects.toMatchObject({ code: 'not_found' });
  expect(await list({}, owner)).toEqual({ groups: [] });
});
