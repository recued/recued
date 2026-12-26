// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-12a-watch-given-shipped.test.ts so the other tests can ship.
/** D-410 slice 12a — a reply watch the owner gives their mailbox's AI automation to follow up (ruling 29; D-408): the
 *  choice kept with the watch and listed for the automation; while the automation holds it, no draft of its own at its
 *  check time, and the watch still sees the reply; one it does not hold keeps D-408's draft. */
import { afterEach, describe, expect, it } from 'vitest';
import type { MailFollowUp } from '@recued/contracts';

import { createMailFollowUpFixture, type MailFollowUpFixture } from './fixtures/mail-follow-up-fixture.js';
import { OWNER } from './helpers/mail-facts-live-server.js';
import { watchGivenOf } from '../serve/compose-ai-automation.js';

const fixtures: MailFollowUpFixture[] = [];
afterEach(() => { for (const f of fixtures.splice(0)) f.dispose(); });
const fixture = (opts: Parameters<typeof createMailFollowUpFixture>[2] | ((watch: MailFollowUp) => boolean) = {}) => {
  const f = createMailFollowUpFixture(undefined, undefined, typeof opts === 'function' ? { automationHolds: opts } : opts);
  fixtures.push(f);
  return f;
};
/** The watched email goes to Alex, and Copy on Cc: the automation follows up the one the watch waits for. */
const ALEX = { address: 'alex@example.test', recipients: ['alex@example.test', 'copy@example.test'] };
const COPY = { address: 'copy@example.test', recipients: ['alex@example.test', 'copy@example.test'] };

describe('D-410 slice 12a — a watch given to its automation', () => {
  it('keeps the choice, is listed for the automation, and a request without it keeps its hash', async () => {
    const f = fixture();
    const request = f.request();
    const given = await f.service.start({ ...request, automation_follows_up: true, waiting_for: ALEX }, 'paired-owner');
    expect(given.automation_follows_up).toBe(true);
    expect(f.store.automationIds()).toEqual([given.id]);
    expect((await f.store.get(given.id))?.watch.automation_follows_up).toBe(true);
    // The same request again is the same watch; the same creation without the choice is another request.
    expect(await f.service.start({ ...request, automation_follows_up: true, waiting_for: ALEX }, 'paired-owner')).toEqual(given);
    await expect(f.service.start(request, 'paired-owner')).rejects.toMatchObject({ code: 'conflict' });
    await expect(f.service.start({ ...request, automation_follows_up: 'yes' } as never, 'paired-owner'))
      .rejects.toMatchObject({ code: 'bad_request' });
    // A watch nobody gave the automation is not listed, and has no choice set.
    const other = fixture();
    const plain = await other.service.start(other.request(), 'paired-owner');
    expect(plain).not.toHaveProperty('automation_follows_up');
    expect(other.store.automationIds()).toEqual([]);
  });

  it('held by its automation, it makes no draft of its own at its check time; not held, it drafts as before', async () => {
    let held = true;
    const f = fixture(() => held);
    const request = { ...f.request(), automation_follows_up: true, waiting_for: ALEX };
    const watch = await f.service.start(request, 'paired-owner');
    f.due(request.check_at);
    expect(await f.service.check(watch.id)).toMatchObject({ state: 'waiting', detail: 'Its AI automation follows it up.' });
    expect(f.draftCount()).toBe(0);
    // The automation let it go (switched off, its follow-ups off, its case closed): the watch drafts as D-408 does.
    held = false;
    expect((await f.service.check(watch.id)).state).toBe('draft_ready');
    expect(f.draftCount()).toBe(1);
  });

  it('a watch nobody gave the automation drafts whatever the automation says', async () => {
    const f = fixture(() => true);
    const request = f.request();
    const watch = await f.service.start(request, 'paired-owner');
    f.due(request.check_at);
    expect((await f.service.check(watch.id)).state).toBe('draft_ready');
  });

  it('held by its automation, it still sees the reply', async () => {
    const f = fixture(() => true);
    const watch = await f.service.start({ ...f.request(), automation_follows_up: true, waiting_for: COPY }, 'paired-owner');
    f.add({ record_id: 'real-reply', hot_fields: { from: 'COPY@example.test' } });
    expect(await f.service.check(watch.id)).toMatchObject({ state: 'replied', reply_record_id: 'real-reply' });
    expect(f.store.automationIds()).toEqual([]);
  });
});

describe('D-410 slice 12a — the automation\'s own follow-up, and the owner\'s choice on a watch (ruling 29)', () => {
  /** An email the owner's mailbox sent in the thread; `claimed`, one Recued sent for the automation. */
  const outbound = (record_id: string, claimed: boolean) => ({ record_id, source_id: `provider-${record_id}`, hot_fields: {
    direction: 'outbound', folder: 'Sent', from: 'Owner <owner@example.test>', to: ['alex@example.test'],
    rfc_message_id: `<${record_id}@example.test>`, ...(claimed ? { reconciliation_id: 'claimed-follow-up' } : {}) } });
  const sent = (row: { hot_fields: Record<string, unknown> }) => row.hot_fields.reconciliation_id === 'claimed-follow-up';

  it('its automation\'s follow-up does not end a watch given to it, which still sees the reply; the owner writing again does', async () => {
    const f = fixture({ automationHolds: () => true, automationSent: sent });
    const watch = await f.service.start({ ...f.request(), automation_follows_up: true, waiting_for: ALEX }, 'paired-owner');
    f.add(outbound('follow-up-1', true));
    expect((await f.service.check(watch.id)).state).toBe('waiting');
    f.add({ record_id: 'alex-reply', source_id: 'provider-alex-reply', hot_fields: { from: 'Alex <alex@example.test>',
      rfc_message_id: '<alex-reply@example.test>' } });
    expect(await f.service.check(watch.id)).toMatchObject({ state: 'replied', reply_record_id: 'alex-reply' });

    const owner = fixture({ automationHolds: () => true, automationSent: sent });
    const theirs = await owner.service.start({ ...owner.request(), automation_follows_up: true, waiting_for: ALEX }, 'paired-owner');
    owner.add(outbound('owner-again', false));
    expect((await owner.service.check(theirs.id)).state).toBe('superseded');
  });

  it('a watch nobody gave the automation is ended by any email its mailbox sends, the automation\'s too', async () => {
    const f = fixture({ automationSent: sent });
    const watch = await f.service.start(f.request(), 'paired-owner');
    f.add(outbound('follow-up-1', true));
    expect((await f.service.check(watch.id)).state).toBe('superseded');
  });

  it('starting, it is given to the automation only with one person to wait for', async () => {
    const f = fixture();
    await expect(f.service.start({ ...f.request(), automation_follows_up: true }, 'paired-owner'))
      .rejects.toMatchObject({ code: 'bad_request', message: 'Its AI automation follows up one person: choose who this watch waits for.' });
    expect(await f.service.start({ ...f.request(), automation_follows_up: true, waiting_for: ALEX }, 'paired-owner'))
      .toMatchObject({ automation_follows_up: true, waiting_for: ALEX });
  });

  it('the owner gives a watch to the automation or takes it back, on the revision they saw, while it still waits', async () => {
    const f = fixture();
    const watch = await f.service.start({ ...f.request(), waiting_for: ALEX }, 'paired-owner');
    const given = await f.service.setAutomationFollowUp({ id: watch.id, expected_revision: watch.revision, enabled: true });
    expect(given).toMatchObject({ automation_follows_up: true, revision: watch.revision + 1 });
    expect(f.store.automationIds()).toEqual([watch.id]);
    // The same again changes nothing; a revision they did not see is refused.
    expect(await f.service.setAutomationFollowUp({ id: watch.id, expected_revision: given.revision, enabled: true })).toEqual(given);
    await expect(f.service.setAutomationFollowUp({ id: watch.id, expected_revision: watch.revision, enabled: false }))
      .rejects.toMatchObject({ code: 'conflict' });
    const back = await f.service.setAutomationFollowUp({ id: watch.id, expected_revision: given.revision, enabled: false });
    expect(back).not.toHaveProperty('automation_follows_up');
    expect(f.store.automationIds()).toEqual([]);
    // A watch that finished is not given, nor one with several recipients and nobody chosen.
    const cancelled = await f.service.cancel({ id: watch.id, expected_revision: back.revision });
    await expect(f.service.setAutomationFollowUp({ id: watch.id, expected_revision: cancelled.revision, enabled: true }))
      .rejects.toMatchObject({ code: 'conflict' });
    const other = fixture();
    const several = await other.service.start(other.request(), 'paired-owner');
    await expect(other.service.setAutomationFollowUp({ id: several.id, expected_revision: several.revision, enabled: true }))
      .rejects.toMatchObject({ code: 'bad_request' });
    await expect(other.service.setAutomationFollowUp({ id: several.id, expected_revision: several.revision, enabled: 'yes' } as never))
      .rejects.toMatchObject({ code: 'bad_request' });
  });

  it('asked before a watch starts, names the automation that would follow it up there, and none where none would', async () => {
    const f = fixture({ automationFor: (slug) => (slug === 'work' ? { name: 'Front desk' } : undefined) });
    expect(await f.service.get({ mail_ref: f.reference() })).toMatchObject({ eligible: true, automation: { name: 'Front desk' } });
    expect(await f.service.get({ mail_ref: f.reference('personal') })).not.toHaveProperty('automation');
    const broken = fixture({ automationFor: () => { throw new Error('the vault is locked'); } });
    expect(await broken.service.get({ mail_ref: broken.reference() })).toMatchObject({ eligible: true });
    expect(await broken.service.get({ mail_ref: broken.reference() })).not.toHaveProperty('automation');
  });
});

describe('D-410 slice 12a — where a watch stands for its automation\'s follow-up (ruling 29)', () => {
  const stored = (watch: Partial<MailFollowUp>, recipients = ['ana@shop.example']) => ({
    watch: { id: 'mfw_1', revision: 1, mail_ref: { slug: 'work', record_id: 'sent-1', source_id: 'src', received_at: 1_000, incarnation: 'inc' },
      subject: 'Your quote', check_at: 2_000, state: 'waiting', created_at: 1_000, updated_at: 1_000, automation_follows_up: true, ...watch },
    thread_key: 'tk', thread_id: 'th-quote', seed_hash: 'seed', creation_hash: 'c', mailbox_address: OWNER, recipients,
    draft_content: {} as never, owner_token_id: 'owner-token',
  }) as unknown as Parameters<typeof watchGivenOf>[0];

  it.each([
    ['waiting', 'waiting'], ['needs_attention', 'attention'], ['draft_ready', 'attention'], ['replied', 'replied'],
    ['superseded', 'ended'], ['cancelled', 'ended'], ['delivery_failed', 'ended'],
  ] as const)('a watch %s stands %s', (state, standing) => {
    expect(watchGivenOf(stored({ state }))).toMatchObject({ standing, recipient: 'ana@shop.example', sent_at: 1_000 });
  });

  it('one taken back has ended, whatever its state; one with several recipients waits for the one chosen, or nobody', () => {
    expect(watchGivenOf(stored({ automation_follows_up: undefined }))).toMatchObject({ standing: 'ended' });
    const several = ['ana@shop.example', 'bo@shop.example'];
    expect(watchGivenOf(stored({}, several))).not.toHaveProperty('recipient');
    expect(watchGivenOf(stored({ waiting_for: { address: 'bo@shop.example', recipients: several } }, several)))
      .toMatchObject({ recipient: 'bo@shop.example' });
    expect(watchGivenOf(null)).toBeNull();
  });
});
