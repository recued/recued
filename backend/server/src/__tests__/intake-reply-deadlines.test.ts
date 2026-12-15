import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isGuardedCustomerMailReference, normalizeMailSend } from '@recued/contracts';
import {
  createIntakeReplyFixture, REPLY_ADDRESS, REPLY_CALENDAR_ID, REPLY_DUE, REPLY_FORM_ID,
} from './helpers/intake-reply-fixture.js';

describe('Reception reply deadlines', () => {
  let f: ReturnType<typeof createIntakeReplyFixture>;
  beforeEach(() => { f = createIntakeReplyFixture(); });
  afterEach(() => { f.db.close(); });

  it('starts at submission, uses the saved working calendar and surfaces only accepted requests', async () => {
    expect(f.replies.settings(REPLY_FORM_ID)).toMatchObject({ can_enable: true, policy: { enabled: false, revision: 0 },
      calendars: [{ calendar_id: REPLY_CALENDAR_ID, name: 'Office closures' }] });
    await f.submit('before-enabling');
    f.accept('before-enabling');
    await f.setPolicy(true);
    await expect(f.setPolicy(true, 0)).rejects.toMatchObject({ code: 'resource_changed' });

    await f.submit('with-email');
    f.submissions.markProcessed({ submission_id: 'with-email', outcome: 'processed' });
    await f.submit('without-email', null);
    f.accept('without-email');
    await f.submit('spam', REPLY_ADDRESS, 'spam');
    expect(f.replies.list().replies).toEqual([]);

    await f.setPolicy(false);
    await f.submit('after-disabling');
    f.accept('after-disabling');
    f.accept('with-email');
    f.setNow(REPLY_DUE - 1);
    expect(f.replies.list().replies).toMatchObject([{
      submission_id: 'with-email', due_on: '2026-12-08', due_at: REPLY_DUE, time_zone: 'America/Los_Angeles',
      status: 'waiting', overdue: false,
    }]);
    expect(f.replies.list({ overdue_only: true }).replies).toEqual([]);
    f.setNow(REPLY_DUE);
    expect(f.replies.list({ overdue_only: true }).replies).toMatchObject([{ submission_id: 'with-email', overdue: true }]);
  });

  it('binds the mail proof to this request and fences a late send after a recorded response', async () => {
    await f.setPolicy(true);
    await f.submit('first');
    await f.submit('second');
    f.accept('first');
    f.accept('second');
    const prepare = async (submission_id: string) => {
      const { draft } = await f.replies.change({ action: 'prepare_reply', submission_id, sender: 'work' });
      expect(draft?.content.to).toEqual([REPLY_ADDRESS]);
      return normalizeMailSend(draft!.content);
    };
    const first = await prepare('first');
    const second = await prepare('second');
    expect(isGuardedCustomerMailReference(first.reconciliation_id)).toBe(true);
    expect(first.reconciliation_id).not.toBe(second.reconciliation_id);
    expect(f.replies.list().replies.map(reply => reply.status)).toEqual(['waiting', 'waiting']);
    await expect(f.replies.guardSend({ ...first, to: ['other@example.test'] })).rejects.toMatchObject({ code: 'bad_request' });
    await expect(f.replies.guardSend({ ...first, cc: ['other@example.test'] })).rejects.toMatchObject({ code: 'bad_request' });
    const guard = await f.replies.guardSend(first);
    guard();

    const id = first.reconciliation_id!;
    const claim = f.claims.claim({ reconciliation_id: id, sender_slug: first.instance, recipient: REPLY_ADDRESS,
      subject: first.subject, proof_kind: 'envelope', now: f.now() }).claim;
    const uncertain = f.claims.markUnknown({ reconciliation_id: id, expected_revision: claim.revision, now: f.now() });
    expect(f.replies.read('first').status).toBe('sending');
    await expect(f.replies.change({ action: 'record_elsewhere', submission_id: 'first' })).rejects.toMatchObject({ code: 'resource_changed' });
    f.claims.markSent({ reconciliation_id: id, expected_revision: uncertain.revision, provider_message_id: '<reply@mail>',
      sent_at: f.now(), now: f.now() });
    expect(f.replies.read('first')).toMatchObject({ status: 'replied', answered_at: f.now() });
    expect(f.replies.list().replies.map(reply => reply.submission_id)).toEqual(['second']);

    const late = await f.replies.guardSend(second);
    const record = { action: 'record_elsewhere', submission_id: 'second', note: 'Agreed by phone.' } as const;
    const answer = await f.replies.change(record);
    expect(answer.reply).toMatchObject({ status: 'handled_elsewhere', note: record.note });
    await expect(f.replies.change(record)).resolves.toEqual(answer);
    expect(late).toThrow(/status changed/u);
    expect(f.replies.list().replies).toEqual([]);
  });
});
