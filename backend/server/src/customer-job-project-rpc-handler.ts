import { RpcError, type CustomerJobProjectStartRequest } from '@recued/contracts';
import type { ReceptionRpcDeps } from './reception-rpc-handler.js';
import { QuoteSignoffError } from './quote-signoff-service.js';
import { WorkEntityValidationError } from './storage/work-entity-store.js';
import { createCustomerJobProject } from './work-entity-project-copy.js';

export const handleCustomerJobProjectStart = (
  deps: ReceptionRpcDeps, input: CustomerJobProjectStartRequest, caller?: { instance_id?: string | null },
) => {
  if (!caller?.instance_id) throw new RpcError('unauthorized', 'Starting a job project requires a paired owner client.', 401);
  const projects = deps.jobProjects;
  if (!deps.getQuoteSignoffService || !projects) {
    throw new RpcError('not_configured', 'Job projects are unavailable on this server.', 503);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['job_id', 'expected_revision', 'request_id', 'title', 'target_date', 'template'].includes(key))) {
    throw new RpcError('bad_request', 'Invalid job project request.', 400);
  }
  const signoffs = deps.getQuoteSignoffService();
  try {
    return createCustomerJobProject(projects, input, () => {
      // Re-read the original task within the same transaction that creates
      // the project. A different request cannot create a second project.
      const current = signoffs.customerJobProjectTarget(input.job_id, projects.store);
      if (current?.project.state !== 'ready' || current.project.revision !== input.expected_revision) {
        throw new RpcError('customer_job_project_changed', 'This job or its task changed. Refresh the job to review its current project.', 409);
      }
      return current.task;
    });
  } catch (error) {
    if (error instanceof QuoteSignoffError && error.code === 'quote_signoff_not_found') {
      throw new RpcError('customer_job_project_changed', 'This customer job is gone. Refresh the job before continuing.', 409);
    }
    if (error instanceof QuoteSignoffError) throw new RpcError(error.code, error.message, error.status);
    if (error instanceof WorkEntityValidationError) throw new RpcError('bad_request', error.message, 400);
    throw error;
  }
};
