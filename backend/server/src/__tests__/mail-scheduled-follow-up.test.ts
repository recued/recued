import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAIL_UNDO_SEND_MS, parsePreapprovalJson, type MailDraftContent } from '@recued/contracts';
import { createMailScheduledFollowUpFixture, prepareLinkedFollowUpDraft } from './fixtures/mail-scheduled-follow-up-fixture.js';
import { createContactMailAutomationStore } from '../storage/contact-mail-automation-store.js';
import { createScheduleStore } from '../schedule-store.js';
import { createScheduler } from '../scheduler.js';

const fixtures: Awaited<ReturnType<typeof createMailScheduledFollowUpFixture>>[] = [];
afterEach(() => { for (const f of fixtures.splice(0)) f.dispose(); });
const fixture = async (tasks = false) => { const f = await createMailScheduledFollowUpFixture({ tasks }); fixtures.push(f); return f; };
const content = (): MailDraftContent => ({ sender_mail_instance: 'work', to: ['alex@example.test'], cc: ['copy@example.test'],
  subject: 'Scheduled renewal', body: 'Please confirm the revised renewal.', body_format: 'text', follow_up: { after_ms: 2 * 86400000, notify_on_reply: true } });

describe('Undo Send for manually reviewed mail', () => {
  const prepareUndoSend = async (f: Awaited<ReturnType<typeof fixture>>, draftContent: MailDraftContent) => {
    const draft = await f.handlers['mail.drafts.create']({ idempotency_key: randomUUID(), content: draftContent }, f.client);
    const prepared = await f.handlers['preapproval.prepare']({
      ...f.request(draft), activation: { kind: 'mail_undo_send' },
    }, f.client);
    return { draft, prepared };
  };

  it('starts the hold at approval and atomically restores the exact reviewed draft when Undo wins', async () => {
    const f = await fixture();
    const message = { ...content(), in_reply_to: '<original@example.test>', references: ['<original@example.test>'] };
    const { draft, prepared } = await prepareUndoSend(f, message);
    const locator = { proposal_id: prepared.proposal_id };
    expect((await f.handlers['preapproval.get'](locator, f.client)).mail_undo_send).toBeUndefined();
    f.time(f.now() + 60_000);
    const sendAt = f.now() + MAIL_UNDO_SEND_MS;
    await f.decide(prepared.proposal_id);
    expect(await f.handlers['preapproval.get'](locator, f.client)).toMatchObject({
      execution_status: 'active', mail_undo_send: { send_at: sendAt },
    });
    f.time(sendAt - 1);
    await f.tick();
    expect(f.attempts).toHaveLength(0);

    await f.drafts.update({ draft_id: draft.draft_id, expected_revision: draft.revision,
      content: { ...message, body: 'A newer unsent edit' } }, f.principal);
    const undo = () => f.handlers['preapproval.undo_mail'](locator, f.client);
    const [restored, replay] = await Promise.all([undo(), undo()]);
    expect(restored).toEqual(replay);
    expect(restored.draft_id).not.toBe(draft.draft_id);
    const saved = await f.drafts.get(restored, f.principal);
    expect(saved.content).toEqual(draft.content);
    expect((await f.drafts.get({ draft_id: draft.draft_id }, f.principal)).content.body).toBe('A newer unsent edit');
    expect(await f.handlers['preapproval.get'](locator, f.client)).toMatchObject({
      execution_status: 'cancelled', mail_undo_send: restored,
    });
    expect((await f.drafts.list({}, f.principal)).drafts).toHaveLength(2);
    f.time(sendAt + 1);
    await f.tick();
    expect(f.attempts).toHaveLength(0);
    expect(f.deliveries).toHaveLength(0);
    expect(f.sendStore.activeIds()).toHaveLength(0);
  });

  it('marks the saved draft once its email has gone out, whether after the hold or at a chosen time, and also when it was edited meanwhile', async () => {
    const f = await fixture();
    const { follow_up: _watch, ...message } = content();
    const held = await prepareUndoSend(f, message), later = await f.prepare({ ...message, subject: 'At nine tomorrow' }, f.now() + 86_400_000);
    const sent = async (draft_id: string) => (await f.drafts.get({ draft_id }, f.principal)).sent;
    await f.decide(held.prepared.proposal_id);
    await f.decide(later.prepared.proposal_id);
    await f.drafts.update({ draft_id: later.draft.draft_id, expected_revision: 1, content: { ...message, subject: 'At nine tomorrow', body: 'A newer text' } }, f.principal);
    expect(await sent(held.draft.draft_id), 'it can still be undone').toBeNull();
    f.time(f.now() + MAIL_UNDO_SEND_MS);
    await f.tick();
    expect(f.deliveries).toHaveLength(1);
    expect(await sent(held.draft.draft_id)).toEqual({ at: new Date(f.deliveries[0]!.result.sent_at).toISOString(), revision: 1 });
    expect(await sent(later.draft.draft_id), 'its time has not come').toBeNull();
    f.time(f.now() + 86_400_000);
    await f.tick();
    expect(f.deliveries).toHaveLength(2);
    expect(await f.drafts.get({ draft_id: later.draft.draft_id }, f.principal))
      .toMatchObject({ revision: 2, sent: { at: new Date(f.deliveries[1]!.result.sent_at).toISOString(), revision: 1 } });
  });

  it('keeps the tick in the saved draft: it is there again after Undo, and the email it sends is the same without it', async () => {
    const f = await fixture();
    expect((await f.handlers['preapproval.capabilities'](undefined, f.client)).draft_undo_send).toBe(true);
    const { follow_up: _watch, ...message } = content();
    const plain = await prepareUndoSend(f, message), ticked = await prepareUndoSend(f, { ...message, undo_send: true });
    expect(ticked.draft.content).toEqual({ ...message, undo_send: true });
    const reviewed = async (proposal_id: string) => (await f.handlers['preapproval.review']({ proposal_id }, f.client)).members.map(({ label, detail, arguments: sent }) => ({ label, detail, sent }));
    const seen = await reviewed(ticked.prepared.proposal_id);
    expect(seen).toMatchObject([{ sent: { subject: message.subject } }]);
    expect(seen).toEqual(await reviewed(plain.prepared.proposal_id));
    await f.decide(ticked.prepared.proposal_id);
    const undone = await f.handlers['preapproval.undo_mail']({ proposal_id: ticked.prepared.proposal_id }, f.client);
    expect((await f.drafts.get(undone, f.principal)).content.undo_send).toBe(true);
  });

  it('wakes the scheduler at the hold deadline and sends once when dispatch wins against Undo', async () => {
    const f = await fixture();
    const waitingFor = { address: 'alex@example.test', recipients: ['alex@example.test', 'copy@example.test'] };
    const { prepared } = await prepareUndoSend(f, { ...content(), follow_up: { after_ms: 3600000, waiting_for: waitingFor } });
    const locator = { proposal_id: prepared.proposal_id };
    const review = await f.handlers['preapproval.review'](locator, f.client);
    const sendAt = f.now() + MAIL_UNDO_SEND_MS;
    const scheduler = createScheduler({ store: createScheduleStore(f.db), executeDeps: f.execution, now: f.now });
    f.execution.refreshReviewedScheduleWake = scheduler.refreshReviewedWake;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    try {
      scheduler.start();
      await scheduler.settled?.();
      await f.handlers['preapproval.decide']({ ...locator, expected_revision: review.revision, review_digest: review.review_digest,
        challenge: review.challenge, decision: 'approve', request_id: randomUUID() }, f.client);

      let undo: Promise<unknown> | undefined;
      f.beforeProvider(() => {
        undo = f.handlers['preapproval.undo_mail'](locator, f.client).catch(error => error);
      });
      f.time(sendAt - 1);
      await vi.advanceTimersByTimeAsync(MAIL_UNDO_SEND_MS - 1);
      expect(f.attempts).toHaveLength(0);
      f.time(sendAt);
      await vi.advanceTimersByTimeAsync(1);
      await scheduler.settled?.();

      expect(undo).toBeDefined();
      expect(await undo).toMatchObject({ code: 'preapproval_already_claimed' });
      await scheduler.tick();
      expect(f.deliveries).toHaveLength(1);
      expect(f.deliveries[0]!.message.subject).toBe(content().subject);
      expect(await f.handlers['preapproval.get'](locator, f.client)).toMatchObject({ execution_status: 'succeeded' });
      expect((await f.drafts.list({}, f.principal)).drafts).toHaveLength(1);
      const [watchId] = f.sendStore.activeIds();
      expect(await f.send().get(watchId!)).toMatchObject({ state: 'awaiting_sync', waiting_for: waitingFor });
    } finally {
      await scheduler.stop();
      vi.useRealTimers();
    }
  });
});

describe('reply watches from reviewed scheduled email', () => {
  it('skips an approved message if a blind recipient is paused during the delivery check', async () => {
    const f = await fixture(), plannedAt = f.now() + 86400000;
    const pauses = createContactMailAutomationStore(f.db);
    const address = 'private@example.test';
    const { prepared } = await f.prepare({ ...content(), bcc: ['Private recipient <PRIVATE@example.test>'] }, plannedAt);
    await f.decide(prepared.proposal_id);
    f.beforeProvider(() => { pauses.change(address, true, 0); });
    f.time(plannedAt);
    await f.tick();
    expect(f.attempts).toHaveLength(1);
    expect(f.deliveries).toEqual([]);
    const inspection = await f.storage.repository.inspect(prepared.proposal_id);
    expect(inspection.members).toEqual(expect.arrayContaining([expect.objectContaining({
      op_id: 'core.mail.send', mail_follow_up_stop: { kind: 'recipient_paused' },
      status_message: expect.stringContaining(address),
    })]));
    const activities = await f.execution.auditLog!.listActivities();
    expect(activities.filter(activity => activity.action === 'mail_send').map(activity => JSON.parse(activity.detail!)))
      .toContainEqual(expect.objectContaining({ success: false, error: {
        code: 'MAIL_AUTOMATION_PAUSED', message: expect.stringContaining(address),
      } }));
    const [intentId] = f.sendStore.activeIds();
    expect(await f.send().get(intentId)).toMatchObject({ state: 'not_sent', detail: expect.stringContaining(address) });
    expect((await f.service.list()).watches).toEqual([]);
    expect(createScheduleStore(f.db).list()).toEqual(expect.arrayContaining([expect.objectContaining({
      enabled: false, next_run_at: null, last_status: 'skipped',
      last_error: expect.stringContaining('paused for a recipient in Contacts'),
    })]));
    pauses.change(address, false, 1);
    await f.tick();
    expect(f.deliveries).toEqual([]);
  });

  it('reviews the interval, keeps the accepted copy after draft edits/deletion, and measures from a delayed actual send across restart', async () => {
    const f = await fixture(), plannedAt = f.now() + 86400000;
    const { draft, prepared } = await f.prepare(content(), plannedAt);
    const review = await f.storage.repository.review(prepared.proposal_id, { channel: 'webclient', key: f.token.token_id });
    expect(review.interaction_notes.join(' ')).toContain('If nobody has replied 48 hours after this email was sent');
    expect(review.interaction_notes.join(' ')).toContain('You are told when somebody replies.');
    expect(f.deliveries).toEqual([]); expect(f.sendStore.activeIds()).toEqual([]);
    await f.decide(prepared.proposal_id);
    const updated = await f.drafts.update({ draft_id: draft.draft_id, expected_revision: draft.revision,
      content: { ...content(), body: 'New unapproved body', follow_up: { after_ms: 3600000 } } }, f.principal);
    f.drafts.delete({ draft_id: updated.draft_id, expected_revision: updated.revision }, f.principal);
    f.time(plannedAt - 1); expect(await f.tick()).toEqual([]);
    f.time(plannedAt + 5 * 60000); await f.tick();
    expect(f.deliveries).toHaveLength(1); expect(f.deliveries[0]!.message.body_text).toBe(content().body);
    const [id] = f.sendStore.activeIds(); expect(id).toBeDefined();
    expect(await f.send().get(id)).toMatchObject({ state: 'awaiting_sync', future_execution_ref: prepared.future_execution_ref, scheduled_for: plannedAt, after_ms: 2 * 86400000 });
    expect((await f.service.list()).watches).toEqual([]);
    f.restartSend(); f.syncSent(); await f.send().sweep(); await f.send().sweep(); await f.tick();
    const watches = (await f.service.list()).watches; expect(watches).toHaveLength(1);
    expect(watches[0]).toMatchObject({ id, check_at: f.deliveries[0]!.result.sent_at + 2 * 86400000, notify_on_reply: true });
    expect(watches[0]!.check_at).not.toBe(plannedAt + 2 * 86400000);
    const replay = f.attempts[0]!; expect((await f.send().beforeSend(replay.input, replay.scheduled))?.cached?.source_id).toBe(f.deliveries[0]!.result.source_id);
    expect(f.deliveries).toHaveLength(1);
  });

  it.each(['deny', 'cancel', 'expire'] as const)('leaves no watch or send when a scheduled execution is %s', async action => {
    const f = await fixture(), plannedAt = f.now() + 86400000, { prepared } = await f.prepare(content(), plannedAt);
    await f.decide(prepared.proposal_id, action === 'expire' ? 'approve' : action);
    f.time(action === 'expire' ? plannedAt + 900001 : plannedAt); await f.tick();
    expect(f.deliveries).toEqual([]); expect(f.attempts).toEqual([]); expect(f.sendStore.activeIds()).toEqual([]);
    expect((await f.service.list()).watches).toEqual([]);
  });

  it.each(['fail', 'uncertain'] as const)('keeps an unconfirmed provider outcome from activating or dispatching again: %s', async outcome => {
    const f = await fixture(), plannedAt = f.now() + 86400000, { prepared } = await f.prepare(content(), plannedAt);
    await f.decide(prepared.proposal_id); f.behavior[outcome] = true; f.time(plannedAt); await f.tick();
    const [id] = f.sendStore.activeIds(); expect(id).toBeDefined();
    if (outcome === 'uncertain') f.syncSent();
    f.restartSend(); await f.send().sweep(); await f.tick();
    expect((await f.send().get(id))!.state).toBe('needs_attention'); expect((await f.service.list()).watches).toEqual([]);
    expect(f.deliveries).toHaveLength(outcome === 'uncertain' ? 1 : 0);
    const replay = f.attempts[0]!; await expect(f.send().beforeSend(replay.input, replay.scheduled)).rejects.toMatchObject({ code: 'ACTION_DELIVERY_UNCERTAIN' });
  });

  it('invalidates a pending review when only its follow-up preference changes', async () => {
    const f = await fixture(), { prepared, draft } = await f.prepare(content());
    await f.drafts.update({ draft_id: draft.draft_id, expected_revision: draft.revision, content: { ...content(), follow_up: { after_ms: 3600000 } } }, f.principal);
    await expect(f.decide(prepared.proposal_id)).rejects.toMatchObject({ code: 'preapproval_stale' });
    expect(f.sendStore.activeIds()).toEqual([]); expect(f.deliveries).toEqual([]);
  });

  it('rechecks a scheduled approval revoked while encrypting its watch request before calling the provider', async () => {
    const f = await fixture(), plannedAt = f.now() + 86400000, { prepared } = await f.prepare(content(), plannedAt);
    await f.decide(prepared.proposal_id);
    const grant = (await f.storage.repository.inspect(prepared.proposal_id)).grant!;
    f.beforeIntent(async () => { await f.storage.repository.revoke({ grant_id: grant.grant_id, expected_revision: grant.revision, request_id: 'revoke-during-watch-save' }, { channel: 'webclient', key: f.token.token_id }); });
    f.time(plannedAt); await f.tick();
    expect(f.attempts).toHaveLength(1); expect(f.deliveries).toEqual([]); expect((await f.service.list()).watches).toEqual([]);
    expect((await f.storage.repository.inspect(prepared.proposal_id)).grant?.status).toBe('revoked');
  });

  it('keeps cancellation when an interrupted pre-dispatch save follows a replacement run after restart', async () => {
    const f = await fixture(), plannedAt = f.now() + 86400000, { prepared } = await f.prepare(content(), plannedAt);
    await f.decide(prepared.proposal_id);
    f.beforeIntent(async () => { f.beforeIntent(async () => { throw new Error('Interrupted before recording dispatch'); }); });
    f.time(plannedAt); await f.tick(); expect(f.deliveries).toEqual([]);
    const [id] = f.sendStore.activeIds(), current = (await f.send().get(id))!;
    await f.send().cancel({ id, expected_revision: current.revision }, () => {}); f.restartSend();
    const attempt = f.attempts[0]!, input = { ...(attempt.input as object), run_id: 'replacement-reviewed-run' };
    expect(await f.send().beforeSend(input, attempt.scheduled)).toEqual({ id });
    expect(await f.sendStore.byRun('replacement-reviewed-run')).toMatchObject({ intent: { id, state: 'cancelled' }, dispatch_started: true });
    expect((await f.service.list()).watches).toEqual([]);
    await expect(f.send().beforeSend(input, attempt.scheduled)).rejects.toMatchObject({ code: 'ACTION_DELIVERY_UNCERTAIN' });
  });

  it('rejects unavailable scheduled watch support and oversized recipient sets before storing a proposal', async () => {
    const f = await fixture(), send = f.execution.mailFollowUpSend; f.execution.mailFollowUpSend = undefined;
    await expect(f.prepare(content())).rejects.toMatchObject({ code: 'preapproval_unsupported' }); f.execution.mailFollowUpSend = send;
    await expect(f.prepare({ ...content(), to: Array.from({ length: 21 }, (_, n) => `person${n}@example.test`) })).rejects.toMatchObject({ code: 'bad_request' });
    expect(f.db.prepare('SELECT count(*) AS n FROM preapproval_proposals').get()).toEqual({ n: 0 }); expect(f.deliveries).toEqual([]);
  });
});

describe('scheduled follow-up task continuation', () => {
  const linked = async () => {
    const f = await fixture(true), { watch, draft: saved } = await prepareLinkedFollowUpDraft(f);
    const { selection } = await f.service.taskContext({ watch_id: watch.id, draft_id: saved.draft_id });
    if (!selection || !f.taskFixture) throw new Error('Missing ordinary follow-up task consent.');
    const draft = await f.drafts.update({
      draft_id: saved.draft_id, expected_revision: saved.revision,
      content: { ...saved.content, follow_up: parsePreapprovalJson({ after_ms: 3600000, continue_task: selection }) },
    }, f.principal);
    const plannedAt = f.now() + 86400000;
    const prepare = (next = draft) => f.composed.service.prepare(f.request(next, plannedAt), f.origin);
    return { ...f, watch, draft, plannedAt, prepareLinked: prepare, taskFixture: f.taskFixture };
  };

  it('rejects task consent copied into another draft or carrying a changed reply target before review', async () => {
    const f = await linked();
    const copy = await f.drafts.create({ idempotency_key: randomUUID(), content: f.draft.content }, f.principal);
    await expect(f.prepareLinked(copy)).rejects.toMatchObject({ code: 'resource_changed' });
    const changed = await f.drafts.update({
      draft_id: f.draft.draft_id, expected_revision: f.draft.revision,
      content: { ...f.draft.content, in_reply_to: '<other@example.test>' },
    }, f.principal);
    await expect(f.prepareLinked(changed)).rejects.toMatchObject({ code: 'resource_changed' });
    expect(f.db.prepare('SELECT count(*) AS n FROM preapproval_proposals').get()).toEqual({ n: 0 });
    expect((await f.service.getTask({ id: f.watch.id })).watch.task_ref).toEqual(f.watch.task_ref);
  });

  it('holds changed task consent for review after the independently approved follow-up sends', async () => {
    const f = await linked(), { proposal_id } = await f.prepareLinked();
    await f.decide(proposal_id);
    const task = f.taskFixture.currentTask()!;
    f.taskFixture.taskStore.writeTask({ ...task, title: 'Revised task after scheduling' }, f.now());

    f.time(f.plannedAt);
    await f.tick();
    expect(f.deliveries).toHaveLength(1);
    const [id] = f.sendStore.activeIds();
    f.syncSent(0, String(f.seed.hot_fields.thread_id));
    expect(await f.send().get(id)).toMatchObject({
      state: 'needs_attention', detail: expect.stringContaining('task tracking changed'),
    });
    expect((await f.service.getTask({ id: f.watch.id })).watch.task_ref).toEqual(f.watch.task_ref);
    expect((await f.sendStore.get(id))?.task_continuation_blocked).toBe(true);

    f.taskFixture.taskStore.writeTask(task, f.now());
    f.restartSend();
    await f.send().sweep();
    expect((await f.send().get(id))?.state).toBe('needs_attention');
    expect((await f.service.list()).watches).toMatchObject([{ id: f.watch.id, task_ref: f.watch.task_ref }]);
    expect(f.deliveries).toHaveLength(1);
  });

  it('keeps the original task linked if its pending watch is cancelled before Sent sync', async () => {
    const f = await linked(), { proposal_id } = await f.prepareLinked();
    await f.decide(proposal_id);
    f.time(f.plannedAt);
    await f.tick();
    const [id] = f.sendStore.activeIds();
    const pending = (await f.send().get(id))!;
    expect(pending.state).toBe('awaiting_sync');
    await f.send().cancel({ id, expected_revision: pending.revision }, f.principal.validate);
    f.syncSent(0, String(f.seed.hot_fields.thread_id));
    f.restartSend();
    await f.send().sweep();
    expect((await f.send().get(id))?.state).toBe('cancelled');
    expect((await f.service.list()).watches).toMatchObject([{ id: f.watch.id, task_ref: f.watch.task_ref }]);
    expect(f.deliveries).toHaveLength(1);
  });
});

/** 2026-12-31: as of any run approved in advance (`d-261-service.test.ts`). A message that leaves Recued names neither who an email is for nor its
 *  subject (D-336), and no answer of a mail server, which may. */
describe('what the owner hears of a planned email that did not go out', () => {
  const heard = (f: Awaited<ReturnType<typeof fixture>>) => {
    const notify = vi.spyOn(f.notifications, 'notify');
    return () => notify.mock.calls.map(([message]) => message);
  };
  const { follow_up: _watch, ...message } = content();

  it.each([
    ['its recipient is paused', 'Your scheduled email was not sent', 'Automated email is paused for a recipient in Contacts.'],
    ['its time passed', 'Your scheduled email was not sent', 'Recued could not start it in time, for example because the computer was asleep.'],
    ['the mail server refused it', 'Your scheduled email was not sent', 'Open it to see why.'],
    ['no answer came', 'Your scheduled email needs checking', 'Recued cannot tell whether it was sent.'],
  ] as const)('tells them: %s', async (what, title, text) => {
    const f = await fixture(), told = heard(f), at = f.now() + 86_400_000, { prepared } = await f.prepare(message, at);
    await f.decide(prepared.proposal_id);
    if (what === 'its recipient is paused') f.beforeProvider(() => { createContactMailAutomationStore(f.db).change('alex@example.test', true, 0); });
    if (what === 'the mail server refused it') f.behavior.refuse = true;
    if (what === 'no answer came') f.behavior.uncertain = true;
    f.time(what === 'its time passed' ? at + 900_001 : at); await f.tick(); await f.tick();
    expect(told()).toEqual([{ title, text, link_url: `#approvals/preapproval/${prepared.proposal_id}` }]);
    for (const row of createScheduleStore(f.db).list()) expect(row.last_error ?? '').not.toContain('example.test');
  });

  it('tells them of one they sent themself, in the words of that, and says nothing of one they undid or that went out', async () => {
    const f = await fixture(), told = heard(f);
    const send = async () => {
      const draft = await f.handlers['mail.drafts.create']({ idempotency_key: randomUUID(), content: message }, f.client);
      const { proposal_id } = await f.handlers['preapproval.prepare']({ ...f.request(draft), activation: { kind: 'mail_undo_send' } }, f.client);
      await f.decide(proposal_id);
      return proposal_id;
    };
    await send(); f.time(f.now() + MAIL_UNDO_SEND_MS); await f.tick();
    expect(f.deliveries).toHaveLength(1);
    await f.handlers['preapproval.undo_mail']({ proposal_id: await send() }, f.client); await f.tick();
    expect(told()).toEqual([]);
    f.behavior.refuse = true;
    const refused = await send(); f.time(f.now() + MAIL_UNDO_SEND_MS); await f.tick();
    expect(told()).toEqual([{ title: 'Your email was not sent', text: 'Open it to see why.', link_url: `#approvals/preapproval/${refused}` }]);
  });

  it('says nothing of one that had gone out when Recued crashed', async () => {
    const f = await fixture(), told = heard(f), at = f.now() + 86_400_000, { prepared } = await f.prepare(message, at);
    await f.decide(prepared.proposal_id);
    f.time(at);
    const { target } = await f.storage.repository.loadExecution(prepared.future_execution_ref);
    await f.composed.runtime.claim({ future_execution_ref: prepared.future_execution_ref, occurrence_key: `due:${at}`, occurrence_sequence: target.qualifying_sequence + 1 });
    f.db.prepare("UPDATE preapproval_members SET state='succeeded'").run();
    vi.spyOn(f.storage.workers, 'status').mockReturnValue('gone');
    await f.storage.repository.recoverInterruptedRuns(f.storage.workers.worker_id);
    await f.tick();
    expect((await f.storage.repository.inspect(prepared.proposal_id)).execution_status, 'not finished by the book').toBe('partial');
    expect(told()).toEqual([]);
  });
});
