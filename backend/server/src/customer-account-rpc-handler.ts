import {
  RpcError, type CustomerAccountInput, type CustomerAccountSaveInput, type CustomerAccountsListInput,
  type CustomerAccountStatementDraftInput, type CustomerAccountWork, type CustomerAccountWorkJob, type CustomerJob,
} from '@recued/contracts';
import type { ReceptionRpcDeps } from './reception-rpc-handler.js';
import { QuoteSignoffError } from './quote-signoff-service.js';
import type { CustomerAccountStatementService } from './customer-account-statement-service.js';
import { captureCustomerJobs } from './customer-jobs-rpc-handler.js';

type Caller = { instance_id?: string | null } | undefined;
const run = async <T>(deps: ReceptionRpcDeps,input: unknown,caller: Caller,keys: string[],
  body: (service: CustomerAccountStatementService) => T | Promise<T>): Promise<T> => {
  if (!caller?.instance_id) throw new RpcError('unauthorized','Customer accounts require a paired owner client.',401);
  if (!deps.getCustomerAccountStatementService) throw new RpcError('not_configured','Customer accounts are unavailable on this server.',503);
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key))) {
    throw new RpcError('customer_account_invalid','Invalid customer account input.',400);
  }
  try { return await body(deps.getCustomerAccountStatementService()); }
  catch (error) { if (error instanceof QuoteSignoffError) throw new RpcError(error.code,error.message,error.status);throw error; }
};
export const handleCustomerAccountsList = (deps: ReceptionRpcDeps,input: CustomerAccountsListInput | void,caller: Caller) =>
  run(deps,input === undefined ? {} : input,caller,['limit','cursor'],service => service.list(input || {}));
export const handleCustomerAccountGet = (deps: ReceptionRpcDeps,input: CustomerAccountInput,caller: Caller) =>
  run(deps,input,caller,['account_id'],service => service.get(input));

const nextWork = (job: CustomerJob): Pick<CustomerAccountWorkJob, 'group' | 'next'> | undefined => {
  const offer = job.offer;
  const completion = job.completion_matches_agreement && job.completion?.availability === 'current' ? job.completion : undefined;
  if (job.needs_owner_review) {
    const next = completion?.review === 'waiting'
      ? { kind: 'review_completion' as const, target_id: completion.completion_id }
      : { kind: 'review_signoff' as const, target_id: offer.signoff_id };
    return { group: 'needs_action', next };
  }
  if (job.corrections) return { group: 'needs_action', next: { kind: 'review_corrections' } };
  if (job.waiting_customer) {
    if (completion?.state === 'waiting' && completion.response.decision === 'not_recorded' && completion.endpoint_id) {
      return { group: 'waiting_customer', next: { kind: 'view_completion', target_id: completion.endpoint_id } };
    }
    if (offer.state === 'waiting' && offer.availability === 'current' && job.offer_reply === 'not_recorded') {
      return { group: 'waiting_customer', next: { kind: 'view_signoff', target_id: offer.signoff_id } };
    }
    return undefined;
  }
  if (job.work === 'in_progress') return { group: 'in_progress', next: { kind: 'view_activity' } };
};

/** Quote and completion dates already carried by the job projection. */
const latestMilestone = (job: CustomerJob): CustomerAccountWorkJob['milestone'] => {
  const { offer, agreement, completion } = job;
  let milestone = { title: 'Quote prepared', recorded_at: job.created_at };
  const record = (title: string, at: number | null | undefined) => {
    if (typeof at === 'number' && Number.isSafeInteger(at) && at >= milestone.recorded_at) {
      milestone = { title, recorded_at: at };
    }
  };
  const request = offer.addition ? 'Scope change' : 'Quote';
  record(`${request} prepared`, offer.created_at);
  record(`${request} reply recorded`, offer.responded_at);
  record(agreement?.addition ? 'Scope change released' : 'Work released', agreement?.released_at);
  if (completion) {
    record('Completion request prepared', completion.created_at);
    const { decision, received_at, recorded_at } = completion.response;
    record(decision === 'accepted' ? 'Customer accepted completion'
      : decision === 'corrections_requested' ? 'Customer requested corrections' : 'Completion reply recorded', received_at ?? recorded_at);
    record(completion.owner_action?.action === 'close' ? 'Work closed after review' : 'Work reopened after review',
      completion.owner_action?.recorded_at);
  }
  return milestone;
};

export const handleCustomerAccountWork = (deps: ReceptionRpcDeps,input: CustomerAccountInput,caller: Caller) =>
  run(deps,input,caller,['account_id'],async (service): Promise<CustomerAccountWork> => {
    if (!deps.getQuoteSignoffService || !deps.getQuoteCompletionService || !deps.getApprovalIntentStore) {
      throw new RpcError('not_configured','Customer account work is unavailable on this server.',503);
    }
    const account = await service.get(input);
    const jobs: CustomerAccountWorkJob[] = [];
    let unavailable = 0;
    // The account store bounds this selection. Look up each exact root through the board's job index.
    for (const jobId of account.job_ids) {
      try {
        const snapshot = await captureCustomerJobs(deps,jobId);
        snapshot.assertCurrent();
        const job = snapshot.jobs[0];
        if (!job || job.job_id !== jobId) { unavailable++; continue; }
        if (job.archive?.archived_at != null) continue;
        const next = nextWork(job);
        if (next) jobs.push({ job_id: jobId, quote_label: job.quote_label,
          ...(job.quote_reference ? { quote_reference: job.quote_reference } : {}),
          ...next, milestone: latestMilestone(job) });
        else if (job.work === 'unavailable' || job.waiting_customer) unavailable++;
      } catch (error) {
        if (!(error instanceof QuoteSignoffError)) throw error;
        unavailable++;
      }
    }
    const current = await service.get(input);
    if (current.revision !== account.revision || current.created_at !== account.created_at
      || current.job_ids.length !== account.job_ids.length || current.job_ids.some((id,index) => id !== account.job_ids[index])) {
      throw new RpcError('resource_changed','The linked jobs changed. Refresh Open work.',409);
    }
    jobs.sort((a,b) => b.milestone.recorded_at - a.milestone.recorded_at || a.job_id.localeCompare(b.job_id));
    return { account_id: account.account_id, customer: account.customer, linked_job_count: account.job_ids.length,
      unavailable_job_count: unavailable, jobs };
  });

export const handleCustomerAccountSave = (deps: ReceptionRpcDeps,input: CustomerAccountSaveInput,caller: Caller) =>
  run(deps,input,caller,['account_id','expected_revision','customer','job_ids'],service => service.save(input));
export const handleCustomerAccountStatement = (deps: ReceptionRpcDeps,input: CustomerAccountInput,caller: Caller) =>
  run(deps,input,caller,['account_id'],service => service.statement(input));
export const handleCustomerAccountStatementDraft = (deps: ReceptionRpcDeps,input: CustomerAccountStatementDraftInput,caller: Caller) =>
  run(deps,input,caller,['account_id','expected_statement_hash','sender_mail_instance','recipient_email'],service => service.draft(input));
