/** D-410 §12f. Use the installed operation id, including for packs installed before these
 * declarations. A stage can archive an application and send a rejection. A transfer also
 * chooses a stage. The offer's approval and acceptance status are separate writes.
 * An application or offer id is a record, never evidence of who the person is. */
import type { OpTermDeclaration } from './op-terms.js';

const decision = (arg: string): OpTermDeclaration => ({ term: 'decide_about_person', record: { from: [{ arg }] } });
const offer = (arg: string): readonly OpTermDeclaration[] => [{ term: 'accept_or_sign', record: { from: [{ arg }] } }];

export const RECUED_HIRING_OP_DECLARATIONS: Readonly<Record<string, readonly OpTermDeclaration[]>> = {
  'recued-core/ashby-applications.application_change_stage': [decision('body.applicationId')],
  'recued-core/ashby-applications.application_transfer': [decision('body.applicationId')],
  'recued-core/ashby-applications.application_create': [
    { ...decision('body.candidateId'), when_any: [{ arg: 'body.interviewStageId' }, { arg: 'body.applicationHistory' }] },
  ],
  'recued-core/ashby-offers-surveys.offer_process_start': offer('body.applicationId'),
  'recued-core/ashby-offers-surveys.offer_start': offer('body.offerProcessId'),
  'recued-core/ashby-offers-surveys.offer_create': offer('body.offerProcessId'),
  'recued-core/ashby-offers-surveys.offer_update': offer('body.offerId'),
  'recued-core/ashby-offers-surveys.offer_start_approval_process': offer('body.offerVersionId'),
  'recued-core/ashby-offers-surveys.offer_approve': offer('body.offerVersionId'),
  'recued-core/ashby-offers-surveys.offer_reject': offer('body.offerVersionId'),
  'recued-core/ashby-offers-surveys.offer_set_status': offer('body.offerId'),
  'recued-core/ashby-offers-surveys.offer_set_decided_at': offer('body.offerId'),
};

export const recuedHiringOpDeclaration = (operationId: unknown): readonly OpTermDeclaration[] | undefined =>
  typeof operationId === 'string' && Object.hasOwn(RECUED_HIRING_OP_DECLARATIONS, operationId)
    ? RECUED_HIRING_OP_DECLARATIONS[operationId] : undefined;
