/** D-261 § 1.5 — a saved draft whose email has gone out says so. The real send handler, approval step, owner's answer and
 *  encrypted drafts; only the provider is a stand-in. */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { mailDraftRecipeConfig, type MailDraft, type MailDraftContent } from '@recued/contracts';
import { createMailDraftSends } from '../mail-draft-sends.js';
import type { WsClient } from '../ws-server.js';
import { createMailComposeFollowUpFixture } from './fixtures/mail-compose-follow-up-fixture.js';

const fixtures: ReturnType<typeof createMailComposeFollowUpFixture>[] = [];
afterEach(() => { for (const f of fixtures.splice(0)) f.dispose(); });

const content: MailDraftContent = { sender_mail_instance: 'work', to: ['Tom <tom@example.test>'], cc: ['copy@example.test'],
  subject: 'The sign for your shop', body: 'It is ready. When may we put it up?', body_format: 'text' };
const setup = async (saved: MailDraftContent = content, asks = true) => {
  const f = createMailComposeFollowUpFixture(undefined, asks); fixtures.push(f);
  const draft = await f.drafts.create({ idempotency_key: randomUUID(), content: saved }, f.principal);
  f.time(f.now() + 60_000);
  /** Send in the composer, with the draft open in it and what the owner changed there without saving it. */
  const send = (changed: Partial<MailDraftContent> = {}, extra: Record<string, unknown> = {}, client?: WsClient) => f.execute({
    recipe_id: 'send-composed-mail', trigger_source: 'manual', config: mailDraftRecipeConfig({ ...saved, ...changed } as MailDraftContent),
    mail_draft: { draft_id: draft.draft_id, revision: draft.revision }, ...extra }, client);
  const now = (): Promise<MailDraft> => f.drafts.get({ draft_id: draft.draft_id }, f.principal);
  return { f, draft, send, now };
};
const iso = (ms: number): string => new Date(ms).toISOString();

describe('a saved draft whose email went out', () => {
  it('is marked when the owner has approved the send, not while it waits, and is otherwise the same draft', async () => {
    const { f, draft, send, now } = await setup();
    expect(draft.sent).toBeNull();
    const response = await send();
    expect(response.awaiting_approval, JSON.stringify(response)).toBe(true);
    expect((await now()).sent, 'nothing has gone out yet').toBeNull();
    f.time(f.now() + 3 * 3600_000);
    await f.answer('approve');
    expect(f.delivered).toHaveLength(1);
    expect(await now()).toEqual({ ...draft, sent: { at: iso(f.now()), revision: 1 } });
    expect((await f.drafts.list({}, f.principal)).drafts).toMatchObject([{ sent: { at: iso(f.now()), revision: 1 } }]);
  });

  it('is marked when its text was changed in the composer and never saved, and when somebody was added', async () => {
    const { f, send, now } = await setup();
    await send({ body: 'It is ready. May we put it up on Friday?', to: ['tom@example.test', 'dana@example.test'] });
    await f.answer('approve');
    expect(f.delivered[0]!.input.body_text).toContain('Friday');
    expect(await now()).toMatchObject({ content: { body: content.body }, sent: { revision: 1 } });
  });

  it('stays unsent when the email went to somebody else, or not to everyone it is addressed to', async () => {
    const other = await setup();
    await other.send({ to: ['dana@example.test'] });
    await other.f.answer('approve');
    expect(other.f.delivered).toHaveLength(1);
    expect((await other.now()).sent).toBeNull();

    const both = await setup({ ...content, to: ['tom@example.test', 'dana@example.test'] });
    await both.send({ to: ['tom@example.test'] });
    await both.f.answer('approve');
    expect(both.f.delivered).toHaveLength(1);
    expect((await both.now()).sent).toBeNull();
  });

  it('stays unsent when the owner says no, and when the provider refuses the email', async () => {
    const denied = await setup();
    await denied.send();
    await denied.f.answer('deny');
    expect(denied.f.delivered).toEqual([]);
    expect((await denied.now()).sent).toBeNull();

    const refused = await setup(content, false);
    refused.f.provider.fails = true;
    expect((await refused.send()).success).toBe(false);
    expect((await refused.now()).sent).toBeNull();
  });

  it('is marked beside the reply watch of the same send', async () => {
    const { f, send, now } = await setup();
    const response = await send({ body: 'It is ready. Friday?' }, { mail_follow_up: { request_id: randomUUID(), after_ms: 3600_000 } });
    await f.answer('approve');
    expect((await f.send().get(response.mail_follow_up!.id))!.state).toBe('awaiting_sync');
    expect((await now()).sent).toEqual({ at: iso(f.now()), revision: 1 });
  });

  it('names the version that went out when the owner changed the draft while the send waited for them', async () => {
    const { f, draft, send, now } = await setup();
    await send();
    await f.drafts.update({ draft_id: draft.draft_id, expected_revision: 1, content: { ...content, body: 'A newer text.' } }, f.principal);
    await f.answer('approve');
    expect(f.delivered).toHaveLength(1);
    expect(await now()).toMatchObject({ revision: 2, content: { body: 'A newer text.' }, sent: { at: iso(f.now()), revision: 1 } });
  });

  it('says that it was changed since when the owner saves it again, and is marked anew by the next send', async () => {
    const { f, draft, send, now } = await setup(content, false);
    await send();
    const first = f.now();
    f.time(first + 86_400_000);
    const changed = await f.drafts.update({ draft_id: draft.draft_id, expected_revision: 1, content: { ...content, body: 'Monthly note.' } }, f.principal);
    expect(changed).toMatchObject({ revision: 2, sent: { at: iso(first), revision: 1 } });
    await send({ body: 'Monthly note.' }, { mail_draft: { draft_id: draft.draft_id, revision: 2 } });
    expect((await now()).sent).toEqual({ at: iso(f.now()), revision: 2 });
  });

  it('is marked when everyone it is addressed to got the email, also as a copy', async () => {
    const { f, send, now } = await setup();
    await send({ to: ['dana@example.test'], cc: ['tom@example.test'] });
    await f.answer('approve');
    expect((await now()).sent).toEqual({ at: iso(f.now()), revision: 1 });
  });

  it.each([{}, { body: '<p>It is <b>ready</b>.</p>', body_format: 'html' as const }])('is marked by an email with exactly its content that names no draft: an older app, or a Chat that sent it %#', async (format) => {
    const { f, send, now } = await setup({ ...content, ...format }, false);
    await send({ body: 'Another email to the same people.' }, { mail_draft: undefined });
    expect((await now()).sent).toBeNull();
    await send({}, { mail_draft: undefined });
    expect(f.delivered).toHaveLength(2);
    expect((await now()).sent).toEqual({ at: iso(f.now()), revision: 1 });
  });

  it('never holds up the email: with no way to mark the draft, the email goes and the log says so', async () => {
    const { f, send, now } = await setup(content, false);
    const warned: string[] = [];
    const broken = (): never => { throw new Error('The database is locked.'); };
    f.deps.mailDraftSends = createMailDraftSends({ ownerId: 'test-realm', warn: message => warned.push(message),
      store: { bindSend: broken, markSent: async () => broken() } });
    expect((await send()).success, 'it has gone out, and must not look as if it had not').toBe(true);
    expect(f.delivered).toHaveLength(1);
    expect((await now()).sent).toBeNull();
    expect(warned).toEqual(Array(2).fill('[mail] a saved draft could not be marked as sent: The database is locked.'));
  });

  it('is named only by the composer of the paired app, for the email it sends', async () => {
    const { f, draft, send } = await setup(content, false);
    const refused = 'Only an email from the composer can name its saved draft.';
    await expect(send({}, {}, { ...f.browser, client_kind: 'bridge' } as WsClient)).rejects.toThrow(refused);
    await expect(send({}, { recipe_id: 'another-automation' })).rejects.toThrow(refused);
    await expect(send({}, { mail_draft: { draft_id: draft.draft_id } })).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(f.delivered).toEqual([]);
  });
});
