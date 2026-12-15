import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import Database from 'better-sqlite3';
import { expect, it, vi } from 'vitest';
import { RECUED_BUILTIN_SOURCE_ID } from '@recued/contracts';
import { createReceptionPortHandler } from '../ports/reception/handler.js';
import { createReceptionRateLimiter } from '../ports/reception/rate-limiter.js';
import { createReceptionRegistryCache } from '../ports/reception/registry-cache.js';
import { createContactStore } from '../storage/contact-store.js';
import { createPublicEndpointRegistryStore } from '../storage/public-endpoint-registry-store.js';
import { ensureReceptionSchema } from '../storage/reception-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createTaskHandoffs } from '../task-handoffs.js';

const at = Date.parse('2026-11-30T16:00:00Z');
const source = RECUED_BUILTIN_SOURCE_ID('task');
const taskId = 'private-local-task-id';
const setup = () => {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  ensureWorkEntitySchema(db);
  const work = createWorkEntityStore(db), contacts = createContactStore(db);
  work.registerSource({ id: source, top_tier_kind: 'task', source_kind: 'builtin',
    source_label: 'Recued', write_capable: true, registered_at: at });
  work.writeTask({ id: taskId, source_id: source, title: 'Review <proposal>', body: 'private task notes',
    due_at: Date.parse('2026-12-03T00:00:00Z'), priority: 'high', parent_project_id: 'private-project' }, at);
  const riley = contacts.upsertManual({ email: 'riley@example.test', name: 'Riley' }, at).contact_id!;
  const morgan = contacts.upsertManual({ email: 'morgan@example.test', name: 'Morgan' }, at).contact_id!;
  let now = at, base = 'https://handoff.example.test';
  const getPepper = () => Buffer.alloc(32, 42), taskWritten = vi.fn();
  const handoffs = createTaskHandoffs({ db, work, taskWritten, getPepper, getShareBaseUrl: () => base,
    now: () => now, resolveContact: ref => contacts.getByContactIdResolved(ref) ?? contacts.get(ref) });
  const input = (contact_id: string) => ({ task_id: taskId, contact_id, note: 'Bring <draft>\nand names.',
    request_id: randomUUID(), expected_revision: handoffs.read(taskId).preview!.revision });
  const offer = (contactId: string) => handoffs.create(input(contactId)).active!;
  return { db, work, riley, morgan, handoffs, input, offer, taskWritten, getPepper,
    now: () => now, setTime: (value: number) => { now = value; }, setBase: (value: string) => { base = value; },
    task: () => work.readTask(taskId)! };
};

const credential = (responseUrl: string) => {
  const url = new URL(responseUrl);
  return [url.pathname.split('/').at(-1)!, url.searchParams.get('t')!] as const;
};
const nonce = (html: string) => /name="nonce" value="([^"]+)"/.exec(html)![1]!;

it('creates a shared link only for the reviewed tasks and revokes its remaining responses together', () => {
  const f = setup(), secondId = 'task-two', thirdId = 'task-three';
  try {
    f.work.writeTask({ id: secondId, source_id: source, title: 'Second inspection' }, at);
    f.work.writeTask({ id: thirdId, source_id: source, title: 'Photograph completed work' }, at);
    const review = () => f.handoffs.reviewBatch([taskId, secondId, thirdId]).tasks.map(row => {
      if ('unavailable' in row) throw new Error(row.unavailable);
      return { task_id: row.task_id, expected_revision: row.expected_revision };
    });
    const input = { tasks: review(), contact_id: f.riley, request_id: randomUUID(), note: 'Site visit' };
    f.work.writeTask({ ...f.work.readTask(secondId)!, title: 'Changed inspection', updated_at: at + 1 }, at + 1);
    expect(() => f.handoffs.createBatch(input)).toThrow(expect.objectContaining({ code: 'resource_changed' }));
    expect(f.handoffs.read(taskId)).toMatchObject({ active: null, history: [] });
    expect(f.db.prepare('SELECT count(*) AS count FROM task_handoff_batch').get()).toEqual({ count: 0 });
    expect(() => f.handoffs.reviewBatch([taskId, taskId])).toThrow(expect.objectContaining({ code: 'bad_request' }));

    const request = { ...input, tasks: review() };
    const batch = f.handoffs.createBatch(request);
    const [id, token] = credential(batch.response_url!);
    expect(batch).toMatchObject({ batch_id: id, task_count: 3 });
    expect(f.handoffs.read(taskId)).toMatchObject({ active: { response_url: null }, shared: batch });
    expect(f.handoffs.publicReadBatch(id, 'a'.repeat(43))).toBeNull();
    const view = f.handoffs.publicReadBatch(id, token)!;
    expect(view.note).toBe('Site visit');
    const [first, second, third] = view.items;
    expect(f.handoffs.publicRespondToBatchItem(id, token, 'a'.repeat(22), 'accepted')).toBe('closed');
    expect(f.handoffs.publicRespondToBatchItem(id, token, first!.id, 'accepted')).toBe('accepted');
    expect(f.handoffs.publicRespondToBatchItem(id, token, second!.id, 'declined')).toBe('declined');
    expect(f.handoffs.createBatch(request)).toEqual(batch);
    expect(() => f.handoffs.createBatch({ ...request, note: 'Different scope' })).toThrow(expect.objectContaining({ code: 'resource_changed' }));
    expect(f.task().assigned_contact_id).toBe(f.riley);
    expect(f.work.readTask(secondId)?.assigned_contact_id).toBeUndefined();
    expect(f.handoffs.read(taskId).completion?.state).toBe('awaiting');
    expect(f.taskWritten).toHaveBeenCalledTimes(1);

    expect(f.handoffs.revokeBatch(id)).toEqual({ revoked: true });
    expect(f.handoffs.publicReadBatch(id, token)).toBeNull();
    expect(f.handoffs.publicRespondToBatchItem(id, token, third!.id, 'accepted')).toBe('closed');
    expect(f.handoffs.publicReportBatchItem(id, token, first!.id, 'Done')).toBe('closed');
    expect(f.handoffs.read(thirdId).history[0]?.state).toBe('revoked');
    expect(f.task().assigned_contact_id).toBe(f.riley);
    expect(f.handoffs.read(taskId).completion).toBeUndefined();
  } finally { f.db.close(); }
});

it('a replaced offer cannot accept from an open form, and the current response changes the task once', async () => {
  const f = setup();
  ensureReceptionSchema(f.db);
  const registry = createPublicEndpointRegistryStore(f.db), cache = createReceptionRegistryCache();
  const rateLimiter = createReceptionRateLimiter({ db: f.db });
  let paused = false;
  const handler = createReceptionPortHandler({
    taskHandoffs: f.handoffs, getStore: () => registry, getCache: () => cache, getRateLimiter: () => rateLimiter,
    now: f.now, getPepper: f.getPepper, isPaused: () => paused,
  });
  const server = createServer((req, res) => { void handler(req, res).catch(() => { res.statusCode = 500; res.end(); }); });
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No HTTP test listener');
    f.setBase(`http://127.0.0.1:${address.port}`);
    const input = f.input(f.riley), secondInput = f.input(f.morgan);
    const riley = f.handoffs.create(input).active!;
    expect(f.handoffs.create(input).active).toEqual(riley);
    expect(() => f.handoffs.create(secondInput)).toThrow(expect.objectContaining({ code: 'resource_changed' }));
    const response = await fetch(riley.response_url!);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const oldForm = await response.text();
    expect(oldForm).toContain('Review &lt;proposal&gt;');
    expect(oldForm).toContain('Due Dec 3, 2026');
    expect(oldForm).toContain('Bring &lt;draft&gt;<br>and names.');
    expect(oldForm).not.toMatch(/private task notes|private-local-task-id|private-project|riley@|Riley/);
    expect(f.task().assigned_contact_id).toBeUndefined();
    expect(f.taskWritten).not.toHaveBeenCalled();
    const submit = (url: string, formNonce: string, decision: string, origin = 'null') => fetch(url, {
      method: 'POST', headers: { origin }, body: new URLSearchParams({ nonce: formNonce, decision }),
    });

    f.handoffs.revoke(taskId, riley.handoff_id);
    const morgan = f.offer(f.morgan);
    expect(f.handoffs.revoke(taskId, riley.handoff_id).active?.handoff_id).toBe(morgan.handoff_id);
    const stale = await submit(riley.response_url!, nonce(oldForm), 'accepted');
    expect(stale.status).toBe(404);
    expect(await stale.text()).toContain('This handoff is closed');
    expect(f.task().assigned_contact_id).toBeUndefined();
    const current = await fetch(morgan.response_url!);
    const valid = nonce(await current.text());
    const decisionNonce = nonce(await (await fetch(morgan.response_url!)).text());
    expect((await submit(morgan.response_url!, valid, 'accepted', 'https://elsewhere.example')).status).toBe(403);
    paused = true;
    expect((await submit(morgan.response_url!, valid, 'accepted')).status).toBe(503);
    paused = false;
    const [accepted, repeated] = await Promise.all([
      submit(morgan.response_url!, valid, 'accepted'), submit(morgan.response_url!, valid, 'accepted'),
    ]);
    const reportForm = await accepted.text();
    expect(reportForm).toContain('Handoff accepted');
    expect(reportForm).toContain('Report done');
    expect(await repeated.text()).toContain('Handoff accepted');
    expect(f.taskWritten).toHaveBeenCalledTimes(1);
    expect(f.task()).toMatchObject({ assigned_contact_id: f.morgan, body: 'private task notes', priority: 'high', parent_project_id: 'private-project' });
    expect(f.handoffs.read(taskId)).toMatchObject({ active: null, history: [
      { contact_id: f.morgan, state: 'accepted' }, { contact_id: f.riley, state: 'revoked' },
    ] });
    const note = 'Finished the <draft>.\n' + '完了'.repeat(180);
    const submitReport = (formNonce: string, completion_note: string, origin = 'null') => fetch(morgan.response_url!, {
      method: 'POST', headers: { origin }, body: new URLSearchParams({ nonce: formNonce, completion_note }),
    });
    const reportNonce = nonce(reportForm);
    expect((await submitReport(decisionNonce, note)).status).toBe(400);
    expect((await submitReport(reportNonce, note, 'https://elsewhere.example')).status).toBe(403);
    paused = true;
    expect((await submitReport(reportNonce, note)).status).toBe(503);
    paused = false;
    expect(f.handoffs.read(taskId).completion).toMatchObject({ state: 'awaiting' });
    const saved = await submitReport(reportNonce, note);
    expect(saved.status).toBe(200);
    expect(await saved.text()).toContain('Completion reported');
    expect(await (await submitReport(reportNonce, 'A second note')).text()).toContain('Completion reported');
    expect(f.handoffs.read(taskId).completion).toMatchObject({
      state: 'reported', note, reported_at: f.now(), handoff_id: morgan.handoff_id,
      review: { task_created_at: f.task().created_at, expected_updated_at: f.task().updated_at },
    });
    expect(f.task().done).toBe(false);
    expect(f.taskWritten).toHaveBeenCalledTimes(1);
    const logs = JSON.stringify(f.db.prepare('SELECT url_path_redacted FROM public_endpoint_access_log').all());
    expect(logs).toContain('/reception/task-handoff/<redacted>');
    expect(logs).not.toContain(credential(morgan.response_url!)[1]);
  } finally {
    if (server.listening) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    f.db.close();
  }
});

it('blocks a superseded revision, expiry and emergency revocation, and records decline without assignment', () => {
  const f = setup();
  try {
    const input = f.input(f.riley);
    const old = f.handoffs.create(input).active!;
    f.work.writeTask({ ...f.task(), title: 'Revised task', updated_at: at + 20 }, at + 20);
    expect(f.handoffs.publicRespond(...credential(old.response_url!), 'accepted')).toBe('closed');
    expect(() => f.handoffs.create({ ...input, request_id: randomUUID() })).toThrow(expect.objectContaining({ code: 'resource_changed' }));
    const expires = f.offer(f.riley);
    f.setTime(expires.expires_at);
    expect(f.handoffs.publicRespond(...credential(expires.response_url!), 'accepted')).toBe('closed');
    const emergency = f.offer(f.morgan);
    expect(f.handoffs.revokeAll()).toBe(1);
    expect(f.handoffs.publicRespond(...credential(emergency.response_url!), 'accepted')).toBe('closed');
    const offer = f.offer(f.morgan);
    expect(f.handoffs.publicRespond(...credential(offer.response_url!), 'declined')).toBe('declined');
    expect(f.handoffs.publicRespond(...credential(offer.response_url!), 'accepted')).toBe('declined');
    expect(f.task().assigned_contact_id).toBeUndefined();
    expect(f.taskWritten).not.toHaveBeenCalled();
    expect(f.handoffs.read(taskId).history.map(row => row.state)).toEqual(['declined', 'revoked', 'expired', 'changed']);
  } finally { f.db.close(); }
});

it('limits reports to the current accepted assignment and closes reporting independently of acceptance', () => {
  const f = setup();
  try {
    const riley = credential(f.offer(f.riley).response_url!);
    expect(f.handoffs.publicReportDone(...riley, 'Finished.')).toBe('closed');
    expect(f.handoffs.publicRespond(...riley, 'accepted')).toBe('accepted');
    expect(f.handoffs.publicRead(...riley)).toMatchObject({ state: 'reportable' });

    const morgan = f.offer(f.morgan);
    expect(f.handoffs.publicReportDone(...riley, 'Finished.')).toBe('closed');
    expect(f.handoffs.publicRespond(...credential(morgan.response_url!), 'declined')).toBe('declined');
    expect(f.handoffs.publicReportDone(...credential(morgan.response_url!), 'Finished.')).toBe('closed');

    const fresh = f.offer(f.riley), link = credential(fresh.response_url!);
    expect(f.handoffs.publicRespond(...link, 'accepted')).toBe('accepted');
    f.work.writeTask({ ...f.task(), title: 'Changed scope', updated_at: at + 20 }, at + 20);
    expect(f.handoffs.publicReportDone(...link, 'Finished.')).toBe('closed');
    const current = f.offer(f.riley), currentLink = credential(current.response_url!);
    expect(f.handoffs.publicRespond(...currentLink, 'accepted')).toBe('accepted');
    f.handoffs.revoke(taskId, current.handoff_id);
    expect(f.handoffs.publicReportDone(...currentLink, 'Finished.')).toBe('closed');
    expect(f.handoffs.read(taskId).history[0]?.state).toBe('accepted');
    expect(f.task().assigned_contact_id).toBe(f.riley);

    const emergency = credential(f.offer(f.riley).response_url!);
    expect(f.handoffs.publicRespond(...emergency, 'accepted')).toBe('accepted');
    f.handoffs.revokeAll();
    expect(f.handoffs.publicReportDone(...emergency, 'Finished.')).toBe('closed');
  } finally { f.db.close(); }
});

it('accepts a report on a still-current earlier handoff and retains it for the owner after expiry', () => {
  const f = setup();
  try {
    const offer = f.offer(f.riley), link = credential(offer.response_url!);
    expect(f.handoffs.publicRespond(...link, 'accepted')).toBe('accepted');
    // Earlier servers wrote the acceptance but had no completion row.
    f.db.prepare('DELETE FROM task_handoff_completion WHERE handoff_id=?').run(offer.handoff_id);
    expect(f.handoffs.publicReportDone(...link, '\r\n')).toBe('invalid');
    expect(f.handoffs.publicReportDone(...link, 'Finished the draft.')).toBe('reported');
    f.setTime(offer.expires_at);
    expect(f.handoffs.publicRead(...link)).toEqual({ state: 'closed' });
    expect(f.handoffs.publicReportDone(...link, 'A second note')).toBe('closed');
    expect(f.handoffs.read(taskId).completion).toMatchObject({ state: 'reported', note: 'Finished the draft.', review: {
      task_created_at: f.task().created_at, expected_updated_at: f.task().updated_at,
    } });
    f.work.writeTask({ ...f.task(), due_at: at, updated_at: offer.expires_at + 1 }, offer.expires_at + 1);
    expect(f.handoffs.read(taskId).completion).not.toHaveProperty('review');
    expect(f.handoffs.read(taskId).history[0]?.completion_report?.note).toBe('Finished the draft.');
  } finally { f.db.close(); }
});

it('rolls back the assignment if the response cannot commit and can accept on retry', () => {
  const f = setup();
  try {
    const offer = f.offer(f.morgan), token = credential(offer.response_url!);
    f.db.exec(`CREATE TRIGGER fail_handoff_receipt BEFORE UPDATE OF state ON task_handoff
      WHEN new.state='accepted' BEGIN SELECT RAISE(ABORT, 'receipt write failed'); END`);
    expect(() => f.handoffs.publicRespond(...token, 'accepted')).toThrow('receipt write failed');
    expect(f.handoffs.publicRead(...token)).toMatchObject({ state: 'pending' });
    expect(f.task().assigned_contact_id).toBeUndefined();
    expect(f.taskWritten).not.toHaveBeenCalled();
    f.db.exec('DROP TRIGGER fail_handoff_receipt');
    expect(f.handoffs.publicRespond(...token, 'accepted')).toBe('accepted');
    expect(f.task().assigned_contact_id).toBe(f.morgan);
    expect(f.taskWritten).toHaveBeenCalledTimes(1);
    f.setTime(offer.expires_at);
    expect(f.handoffs.publicRead(...token)).toEqual({ state: 'closed' });
    expect(f.handoffs.read(taskId).history[0]?.state).toBe('accepted');
  } finally { f.db.close(); }
});
