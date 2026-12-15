/** Observe an earlier mail attempt in its own process and stop on either side of the evidence commit. */
import { writeFileSync } from 'node:fs';
import type { PreapprovalReconcileRequest } from '@recued/contracts';
import type { MailProvider } from '../collections/mail/provider.js';
import { crashWriterMain, resourceFixture } from './preapproval-resources-fixture.js';

export interface ReconciliationCrash {
  previous: NonNullable<Parameters<typeof resourceFixture>[0]>;
  request: PreapprovalReconcileRequest;
  point: 'before-evidence' | 'after-evidence';
  output: string;
}

await crashWriterMain<ReconciliationCrash>(import.meta.url, async ({ previous, request, point, output }) => {
  const provider: MailProvider = {
    kind: 'imap', slug: 'work', sendCapable: true, mutationCapable: false, accountEmail: 'sender@example.com',
    connect: async () => {}, initialScan: async () => {}, startSync: async () => async () => {}, close: async () => {},
    health: () => ({ last_successful_sync_at: 0, error_count_24h: 0, pending_queue_size: 0 }),
    send: async () => { throw new Error('A verification must not send'); },
    lookupSentByReconciliationId: async query => ({
      status: 'matched', scanned_candidates: 1,
      match: { proof_kind: 'envelope', source_id: 'record', provider_message_id: '<crash@provider>', sent_at: query.sent_after },
    }),
  };
  const f = await resourceFixture(previous, { mailProvider: provider });
  const crash = (reached: ReconciliationCrash['point']): never => {
    writeFileSync(output, reached);
    process.kill(process.pid, 'SIGKILL');
    throw new Error('The writer survived SIGKILL');
  };
  if (point === 'before-evidence') f.storage.repository.recordReconciliation = async () => crash('before-evidence');
  const result = await f.composed.handlers.reconcile!(request, f.responder);
  if (result.status !== 'verified') throw new Error(result.message);
  crash('after-evidence');
});
