/** D-348 §8 slice 2 — which of a recipe's settings take the email a mail fact starts it on.
 *
 *  Path 1 offers a recipe only when its run can take the email from the fact (slice 1's first step) and its other
 *  settings are fixed. The shipped recipes' step is covered by the composed drive
 *  (`backend/server/src/__tests__/d-348-arrival-offers-live.test.ts`); here, the shapes that are not that step. */

import { describe, expect, it } from 'vitest';

import {
  ARRIVAL_OFFER_WHAT, MAIL_FACT_EVENT_EMAIL_PATH, arrivalOfferFilesText, fileEventSettingOf, mailFactEmailSettingsOf,
} from '../arrival-offer.js';
import { isReservedLocalRpc } from '../mcp-tool-catalog.js';
import { SERVER_RPC_METHODS } from '../rpc/server-registry.js';

const field = (part: 'slug' | 'record_id', setting: string) =>
  ({ value: `{{${MAIL_FACT_EVENT_EMAIL_PATH}.${part}}}`, fallback: `{{config.${setting}}}` });

const recipe = (fields: Record<string, unknown>, variables: Record<string, unknown> = { slug: {}, record_id: {} }, transform = 'defaults') =>
  ({ variables, steps: [{ id: 'email', transform, fields }] }) as never;

describe('D-348 slice 2 — mailFactEmailSettingsOf', () => {
  it('names the two settings the fact\'s email fills, as slice 1\'s recipes declare them', () => {
    expect(mailFactEmailSettingsOf(recipe({ mail_slug: field('slug', 'slug'), mail_record_id: field('record_id', 'record_id') })))
      .toEqual({ slug: 'slug', record_id: 'record_id' });
    // Whatever the recipe calls them.
    expect(mailFactEmailSettingsOf(recipe({ a: field('slug', 'mailbox'), b: field('record_id', 'message') },
      { mailbox: {}, message: {} }))).toEqual({ slug: 'mailbox', record_id: 'message' });
  });

  it('names none when the recipe cannot take the email from a fact', () => {
    const both = { mail_slug: field('slug', 'slug'), mail_record_id: field('record_id', 'record_id') };
    // Not the `defaults` step.
    expect(mailFactEmailSettingsOf(recipe(both, undefined, 'map'))).toBeNull();
    // Only the mailbox.
    expect(mailFactEmailSettingsOf(recipe({ mail_slug: field('slug', 'slug') }))).toBeNull();
    // A fallback to a setting the recipe does not declare.
    expect(mailFactEmailSettingsOf(recipe(both, { slug: {} }))).toBeNull();
    // One setting for both.
    expect(mailFactEmailSettingsOf(recipe({ a: field('slug', 'slug'), b: field('record_id', 'slug') }))).toBeNull();
    // Another path of the event, or a fallback that is more than the setting.
    expect(mailFactEmailSettingsOf(recipe({ ...both,
      mail_slug: { value: '{{context.event.payload.record.email.slug}}', fallback: '{{config.slug}}' } }))).toBeNull();
    expect(mailFactEmailSettingsOf(recipe({ ...both,
      mail_record_id: { value: field('record_id', 'record_id').value, fallback: '{{config.record_id}} ' } }))).toBeNull();
    expect(mailFactEmailSettingsOf({ variables: { slug: {}, record_id: {} }, steps: [] } as never)).toBeNull();
  });

  it('is answered only in the owner\'s app: its methods are never an AI\'s tools over MCP', () => {
    for (const method of ['automation.arrival_offers.list', 'automation.arrival_offers.never', 'automation.arrival_offers.arm']) {
      expect(SERVER_RPC_METHODS).toContain(method);
      expect(isReservedLocalRpc(method)).toBe(true);
    }
  });

  it('words every built-in type but the owner\'s own requests, which are never offered (A1)', () => {
    expect(ARRIVAL_OFFER_WHAT.bill?.('Acme Power')).toBe('bills from Acme Power');
    expect(ARRIVAL_OFFER_WHAT.subscription?.('Streamly')).toBe('emails about your Streamly subscription');
    expect(ARRIVAL_OFFER_WHAT.owner_request).toBeNull();
  });
});

/** D-417 slice 3 — the same for a file: slice 2's three recipes take theirs so (`d-417-arrival-file-offers.test.ts`
 *  reads the shipped ones). */
describe('D-417 slice 3 — fileEventSettingOf', () => {
  const started = { id: 'started_by_file', transform: 'compare', left: '{{context.event.payload.platform}}', operator: 'equal', right: 'file' };
  const file = { id: 'file', transform: 'ternary', if: '{{step.started_by_file}}', then: '{{context.event.payload.record_id}}',
    else: '{{config.file_id}}' };
  const of = (steps: unknown[], variables: Record<string, unknown> = { file_id: {} }) => fileEventSettingOf({ variables, steps } as never);

  it('names the setting a file\'s arrival fills', () => {
    expect(of([started, file])).toBe('file_id');
    expect(of([started, { ...file, else: '{{config.document}}' }], { document: {} })).toBe('document');
  });

  it('names none when the recipe cannot take the file from its arrival', () => {
    // Nothing says a file started it: any record's id would be taken for a file's.
    expect(of([file])).toBeNull();
    expect(of([{ ...started, right: 'mail' }, file])).toBeNull();
    expect(of([{ ...started, operator: 'not_equal' }, file])).toBeNull();
    expect(of([{ ...started, left: '{{context.event.payload.slug}}' }, file])).toBeNull();
    // Read before it is known.
    expect(of([file, started])).toBeNull();
    // Another value of the event, something other than one setting, or a setting it does not declare.
    expect(of([started, { ...file, then: '{{context.event.payload.record.filename}}' }])).toBeNull();
    expect(of([started, { ...file, else: '{{config.file_id}} ' }])).toBeNull();
    expect(of([started, { ...file, else: null }])).toBeNull();
    expect(of([started, file], {})).toBeNull();
    expect(fileEventSettingOf({} as never)).toBeNull();
  });
});

describe('D-417 slice 3 — an offer\'s words for files', () => {
  it('names the newest, and where it is or how it came', () => {
    expect(arrivalOfferFilesText('Statement 2026-12.pdf', { folder: 'documents/Bills' }))
      .toBe('files named like “Statement 2026-12.pdf” in documents/Bills');
    expect(arrivalOfferFilesText('invoice.pdf', { origin: 'mail_attachment' })).toBe('files named like “invoice.pdf” that came by email');
    expect(arrivalOfferFilesText('IMG_1.jpg', { origin: 'messenger_media' })).toBe('files named like “IMG_1.jpg” that came in a messenger');
  });

  it('cuts a name or a folder nobody bounds', () => {
    const text = arrivalOfferFilesText(`${'n'.repeat(300)}.pdf`, { folder: 'f'.repeat(300) });
    expect(text).toBe(`files named like “${'n'.repeat(79)}…” in ${'f'.repeat(79)}…`);
  });
});
