/** The approval ask says WHERE a held write lands.
 *
 *  ⛔ Every write ask said *"Write actions change data outside Recued"* — on a
 *  live drive (2026-10-07) that was a booking, a commitment and an event on
 *  the local calendar, none of which leave the server. The sentence is line 2
 *  of the body, and the approval card repeats it, so a wrong one is wrong on
 *  every surface at once.
 *
 *  The proof is `kernelWriteStaysInRecued` (contracts); these pin that the
 *  composer feeds it the RIGHT calls — the gated step's input for a single
 *  hold, every member for a batch, every item for a foreach cover — and keeps
 *  the outside wording whenever any of them is unknown. */

import { describe, expect, it } from 'vitest';
import type { BatchedApprovalItem, Checkpoint } from '@recued/contracts';
import {
  buildPreflightAsk,
  type PreflightAskContext,
} from '../preflight-reconciliation.js';

const LOCAL = 'Write actions change your data in Recued, so Recued held it for you.';
const OUTSIDE = 'Write actions change data outside Recued, so Recued held it for you.';

const checkpoint = (input?: Record<string, unknown>): Checkpoint => ({
  checkpoint_id: 'checkpoint-1',
  run_id: 'run-1',
  recipe_id: 'add-invite-to-calendar',
  gated_step_id: 'created',
  step_state: input === undefined ? {} : { created: { input } },
  created_at: 0,
});

const context = (tool_slug: string, extra: Partial<PreflightAskContext> = {}): PreflightAskContext => ({
  recipe_id: 'add-invite-to-calendar',
  gated_step_id: 'created',
  tool_slug,
  risk_tier: 'write',
  ...extra,
});

const secondLine = (cp: Checkpoint, ctx: PreflightAskContext): string =>
  buildPreflightAsk({ checkpoint: cp, context: ctx }).message.text.split('\n')[1]!;

const item = (args_preview: Record<string, unknown>): BatchedApprovalItem => ({
  member_id: 'm', canonical_payload_hash: 'h', summary: 's', args_preview,
});

describe('the write ask says whether the write stays in Recued', () => {
  it('a booking stays in Recued', () => {
    expect(secondLine(checkpoint({ title: 'Dental' }), context('booking-create'))).toBe(LOCAL);
  });

  it('an event on the local calendar stays in Recued; one on Google does not', () => {
    expect(secondLine(checkpoint({ slug: 'local', event: {} }), context('calendar-create')))
      .toBe(LOCAL);
    expect(secondLine(checkpoint({ slug: 'work-google', event: {} }), context('calendar-create')))
      .toBe(OUTSIDE);
  });

  it('an unrecorded step input proves nothing for an arg-dependent write', () => {
    expect(secondLine(checkpoint(), context('calendar-create'))).toBe(OUTSIDE);
  });

  it('a batch is local only when EVERY member is', () => {
    const batch = (items: BatchedApprovalItem[]): Partial<PreflightAskContext> => ({
      batch: {
        batch_id: 'b', payload_version: 1, items, unit: { kind: 'fire', id: 'run-1' },
      },
    });
    // The checkpoint's own input says local; the members decide.
    const cp = checkpoint({ slug: 'local' });
    const body = (items: BatchedApprovalItem[]): string =>
      buildPreflightAsk({ checkpoint: cp, context: context('calendar-create', batch(items)) })
        .message.text;
    expect(body([item({ slug: 'local' }), item({ slug: 'local' })]))
      .toContain('Write actions change your data in Recued, so Recued held them for you.');
    expect(body([item({ slug: 'local' }), item({ slug: 'work-google' })]))
      .toContain('Write actions change data outside Recued, so Recued held them for you.');
    // A member whose args are unknown is not proven local by the others.
    const unread: BatchedApprovalItem = { member_id: 'm2', canonical_payload_hash: 'h2', summary: 's' };
    expect(body([item({ slug: 'local' }), unread]))
      .toContain('Write actions change data outside Recued, so Recued held them for you.');
  });

  it('a foreach cover with unlisted items keeps the outside wording', () => {
    expect(secondLine(
      checkpoint({ slug: 'local' }),
      context('calendar-create', { foreach_cover: { total: 3 } }),
    )).toBe('Write actions change data outside Recued, so Recued held them for you.');
  });

  it('a write to a pack\'s own records stays in Recued, by what its host read when it held it', () => {
    const held = (stays_in_recued?: true): Checkpoint => ({ ...checkpoint({ amount: 150 }), preflight_context: stays_in_recued ? { stays_in_recued } : {} });
    expect(secondLine(held(true), context('create_payment'))).toBe(LOCAL);
    expect(secondLine(held(), context('create_payment'))).toBe(OUTSIDE);
    // It says where a write lands, never that a removal is one.
    expect(secondLine(held(true), context('delete_payment', { risk_tier: 'destructive' })))
      .toBe('Destructive actions permanently remove data and cannot be undone, so Recued held it for you.');
  });

  // 2026-12-25 — it read "Approve: Correct a recorded payment — cannot be undone" and "This permanently removes data", above
  // its own "What was recorded before stays in the history".
  it('a correction of recorded money says what it changes, and not that it removes something or cannot be undone', () => {
    const summary = 'Correct a payment on invoice INV-41.\nWhat was recorded before stays in the history.';
    const cp: Checkpoint = { ...checkpoint({ correction_id: 'c-1', summary }), preflight_context: { recipe_title: 'Correct a recorded payment' } };
    for (const slug of ['customer-payment-correct', 'core.work-entity.customer-refund.apply']) {
      const { message } = buildPreflightAsk({ checkpoint: cp, context: context(slug, { risk_tier: 'destructive' }) });
      expect(message.text.split('\n')[1]).toBe(LOCAL);
      expect([message.title, message.plain?.title]).toEqual(['Approve: Correct a recorded payment', 'Approve: Correct a recorded payment']);
      expect(message.plain?.text).toContain('This changes your data in Recued, so it waits for your yes.');
      expect(JSON.stringify(message)).not.toMatch(/cannot be undone|permanently/u);
    }
    // What does remove something still says so, in the title too.
    const { message } = buildPreflightAsk({ checkpoint: cp, context: context('booking-delete', { risk_tier: 'destructive' }) });
    expect(message.title).toBe('Approve: Correct a recorded payment — cannot be undone');
    expect(message.plain?.text).toContain('This permanently removes data and cannot be undone, so it waits for your yes.');
  });

  // 2026-12-30 — a stop, a pause, a cancel, a payment: on the strictest level too, and each question said that it removes data.
  it.each([
    ['recued-core/acme-hosting.pod.stop', 'Stop pod · Acme Hosting'],
    ['recued-core/acme-mail.campaign_pause', 'Pause campaign · Acme Mail'],
    ['recued-core/acme-pay.mandate.cancel_mandate', 'Cancel mandate · Acme Pay'],
    ['recued-core/acme-hosting.deploys.update_auto_delete_branch', 'Update auto delete branch (deploys) · Acme Hosting'],
    ['dom-click', 'Click on a web page'],
    ['restart_worker', 'restart_worker'],
  ])('what is not called a removal says only that it can’t always be undone: %s', (slug, name) => {
    const { message } = buildPreflightAsk({ checkpoint: checkpoint({ id: 'x' }), context: context(slug, { risk_tier: 'destructive' }) });
    expect(message.text.split('\n')[1]).toBe('Destructive actions can’t always be undone, so Recued held it for you.');
    expect(message.title).toBe(`Approve: ${name} — can’t always be undone`);
    expect(message.plain?.text).toContain('This can’t always be undone, so it waits for your yes.');
    expect(JSON.stringify(message)).not.toMatch(/cannot be undone|permanently/u);
  });

  it.each(['recued-core/acme-crm.contact.delete', 'recued-core/acme-hosting.volumes.destroy_volume', 'calendar-delete', 'delete_page'])(
    'what is called a removal says that data is gone: %s', (slug) => {
      const { message } = buildPreflightAsk({ checkpoint: checkpoint({ id: 'x' }), context: context(slug, { risk_tier: 'destructive' }) });
      expect(message.title).toMatch(/^Approve: Delete .+ — cannot be undone$|^Approve: delete_page — cannot be undone$/u);
      expect(message.plain?.text).toContain('This permanently removes data and cannot be undone, so it waits for your yes.');
    });

  it('a send keeps the outside wording, and other tiers keep theirs', () => {
    expect(secondLine(checkpoint({ to: 'a@b.test' }), context('mail-send'))).toBe(OUTSIDE);
    expect(secondLine(checkpoint({ id: 'x' }), context('booking-delete', { risk_tier: 'destructive' })))
      .toBe('Destructive actions permanently remove data and cannot be undone, so Recued held it for you.');
  });
});
