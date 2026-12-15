/** D-410 part 5c, step 4a — one of a booking app's reads, run as the owner's own call, for the automation's page: what
 *  the app can book, which the owner chooses among for where its bookings go (§7.5). The app's connection is the one
 *  D-320's rule gives a run that names none (as the case's own reads find theirs); the read goes through the same
 *  dispatch the owner's chat uses for a pack's op, so it reaches the app through the catalog gate, its access check and
 *  its audit (`createOpProofRecordReader`). A read that would ask first is not asked. */
import { AI_AUTOMATION_BOOKING_APPS, type BookingFreeTimeReader, type ExecutionSource } from '@recued/contracts';

import type { OpProofRpcDeps } from '../op-proof-rpc.js';
import { caseLookupConnection, type CaseLookupDeps } from './case-lookup.js';

/** Who reads: the owner, from their app, on the automation's page. */
export const AI_AUTOMATION_BOOKING_READ_SOURCE: ExecutionSource = {
  channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'ai-automation-booking',
};

export interface BookingAppReadDeps extends Pick<CaseLookupDeps, 'manifestOf' | 'contractScan' | 'enrolled'> {
  readonly readRecord: NonNullable<OpProofRpcDeps['readRecord']>;
}

export const createBookingAppRead = (deps: BookingAppReadDeps) => async (
  app: BookingFreeTimeReader, operation_key: string, args: Readonly<Record<string, unknown>>,
): Promise<{ readonly result: unknown } | { readonly unavailable: 'not_installed' | 'no_account' }> => {
  const { catalog_slug } = AI_AUTOMATION_BOOKING_APPS[app];
  if (deps.manifestOf(catalog_slug)?.operations?.[operation_key] === undefined) return { unavailable: 'not_installed' };
  const connection = caseLookupConnection(deps, catalog_slug);
  if (connection === undefined) return { unavailable: 'no_account' };
  return { result: await deps.readRecord({ ingredient_id: catalog_slug, operation_key, connection, args: { ...args }, source: AI_AUTOMATION_BOOKING_READ_SOURCE }) };
};
