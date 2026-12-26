/** Which text of a stored record says which record it is: the order that the pickers, "Recently deleted", links and
 *  batches share. The field lists are those of shipped packs. */
import { describe, expect, it } from 'vitest';
import { recordNameFields } from '../records.js';

const first = (...keys: string[]): string | undefined => { const { naming, rest } = recordNameFields(keys); return [...naming, ...rest][0]; };

describe('recordNameFields', () => {
  it('takes a name of its own, then a name in it, then who or what it is about', () => {
    expect(first('contact_name', 'status', 'title')).toBe('title');
    expect(first('endpoint_ref', 'client_name', 'client_email', 'matter')).toBe('client_name');
    expect(first('assignee_ref', 'state', 'money_state', 'payout_reason', 'customer', 'address')).toBe('customer');
    expect(first('source_ref', 'filename', 'merchant', 'period')).toBe('merchant');
    expect(first('queue_ref', 'session_key', 'status', 'code', 'note')).toBe('code');
  });

  it('calls a record by the word for its state only when nothing else is said', () => {
    expect(first('source_id', 'status', 'direction', 'node_label')).toBe('node_label');
    expect(recordNameFields(['status', 'currency', 'remark'])).toEqual({ naming: [], rest: ['remark', 'status', 'currency'] });
    expect(recordNameFields(['status', 'currency'])).toEqual({ naming: [], rest: ['status', 'currency'] });
  });
});
