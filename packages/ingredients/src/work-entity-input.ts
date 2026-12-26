import { workWriteFieldIssue, type WorkWriteOperation } from '@recued/contracts';
import { IngredientError, type ResolvedCall } from './types.js';

export const checkWorkWriteFields = (operation: WorkWriteOperation, call: ResolvedCall): void => {
  for (const field of Object.keys(call.input)) {
    const message = workWriteFieldIssue(operation, field);
    if (message) throw new IngredientError('BAD_INPUT', message, { slug: call.slug });
  }
};
