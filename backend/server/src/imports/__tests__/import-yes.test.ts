/** D-437 §5 — the yes to an import as a call of the pack's batch: which call is one, how a refusal reads to whoever called, and
 *  the two places that look at a pack's change before it is made. Over the server's own doors: `d-437-import-handed-in-composed`. */
import { RecordsContractError, RpcError } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createPreapprovalResources } from '../../preapproval-resources.js';
import { createResourceReviewHooks } from '../../resource-review.js';
import { heldImportLabels, importYesOf, saveImport } from '../import-yes.js';
import { appNamed, BATCH } from './import-world.js';

const source = appNamed('Front counter').execution_source;
const YES = { import_id: 'i1', review_id: 'r1' };
const ops = [{ entity: 'person', action: 'create', args: { id: '1' } }];
const refused = (run: () => unknown): unknown => { try { return run(); } catch (error) { return error instanceof RecordsContractError ? [error.code, error.message] : error; } };
const HOW = 'A batch takes ops, or the import_id and review_id of an import that waits for a yes, with on_changed "keep" or "take".';

describe('a batch that names an import in place of its records', () => {
  it('leaves what has other values here, unless it says to take the new ones', () => {
    expect(importYesOf(BATCH, YES)).toEqual({ ...YES, on_changed: 'keep' });
    expect(importYesOf(BATCH, { ...YES, on_changed: 'take', ops: null })).toEqual({ ...YES, on_changed: 'take' });
  });

  it('is no other call', () => {
    expect(importYesOf(BATCH, { ops })).toBeUndefined();
    expect(importYesOf(BATCH, { ops, import_id: null })).toBeUndefined();
    // Another action may have a field of that name.
    expect(importYesOf({ action: 'create' }, YES)).toBeUndefined();
    expect(saveImport({}, { binding: BATCH, args: { ops }, principal: 'owner' } as never, source)).toBeUndefined();
  });

  it.each([[{ ...YES, ops }], [{ import_id: 'i1' }], [{ ...YES, import_id: 5 }], [{ ...YES, on_changed: 'replace' }], [{ ...YES, csv_ref: 'x' }]])('⛔ is refused when it is neither one nor the other: %j', (args) => {
    expect(refused(() => importYesOf(BATCH, args))).toEqual(['records_invalid', HOW]);
  });

  it('is refused in the words of a refused batch, and says so while the server is not ready', () => {
    const say = (imports: object | undefined, from: typeof source | null = source) => refused(() => saveImport(imports as never, { binding: BATCH, args: YES, principal: 'owner' } as never, from ?? undefined));
    const throws = (error: Error) => ({ yes: () => { throw error; } });
    expect(say(throws(new RpcError('not_found', 'There is no such import.', 404)))).toEqual(['records_not_found', 'There is no such import.']);
    expect(say(throws(new RpcError('conflict', 'Look at it again.', 409)))).toEqual(['records_conflict', 'Look at it again.']);
    const broken = new Error('disk');
    expect(say(throws(broken))).toBe(broken);
    expect([say(undefined), say({}), say({ yes: vi.fn() }, null)].map((one) => (one as string[])[0])).toEqual(['records_not_ready', 'records_not_ready', 'records_not_ready']);
    expect(say({ yes: (said: object) => ({ import_id: 'i1', phase: 'saving', to_save: 4, read: 9, said }) })).toEqual({ import_id: 'i1', phase: 'saving', to_save: 4 });
  });
});

describe('what looks at a pack\'s change before it is made', () => {
  const manifest = { name: 'People', surfaces: { records: { executes: { 'person.batch': BATCH } } }, operations: { 'person.batch': { operation_id: 'd437.desk.person.batch' } } };
  const reviewMutation = vi.fn(() => { throw new Error('looked at'); });
  const hooks = createResourceReviewHooks({ manifest: () => manifest as never, records: { reviewMutation } as never });

  it('has nothing to look at in a yes: the import says itself whether it is still for the last review', () => {
    expect(hooks.capture('desk', { operation: 'person.batch', args: YES })).toBeUndefined();
    expect(reviewMutation).not.toHaveBeenCalled();
    expect(() => hooks.capture('desk', { operation: 'person.batch', args: { ops } })).toThrow('looked at');
  });

  it('is not approved ahead with the changes of a plan, so it asks where it comes', () => {
    const resources = createPreapprovalResources({ resourceReview: hooks });
    const call = (args: object) => () => resources({ slug: 'desk', catalog: true, manifest, input: { operation: 'person.batch', args }, path: [] } as never, { stage: 'prepare' } as never);
    expect(call(YES)()).toBeNull();
    expect(call({ ...YES, ops })).toThrow(HOW);
  });
});

describe('the question whether it may be saved', () => {
  const one = (over: object = {}) => ({ one: (id: string) => (id === 'i1' ? { import_id: 'i1', recipe_name: 'Hand in customers', review: { new: 4, changed: 1, same: 0, refused: 2 }, ...over } : undefined) }) as never;
  const named = (imports: never, calls: unknown[], from: typeof source | null = source) => heldImportLabels(imports, calls, from ?? undefined)?.import_id;
  it('names the import and its numbers, wherever the held call has its arguments', () => {
    expect(named(one(), [undefined, { operation: 'person.batch', args: YES }])).toEqual({ i1: 'Hand in customers: 4 new, 1 with other values than here, 2 that cannot be saved' });
    expect(named(one({ review: undefined }), [YES])).toEqual({ i1: 'Hand in customers' });
    expect(heldImportLabels(one(), [YES], source)?.on_changed).toEqual({ keep: 'Stay as they are', take: 'Get the new values' });
  });
  it('names nothing in any other call, nor of an import that is not theirs', () => {
    expect([named(one(), [{ ops }]), named(one(), [{ ...YES, import_id: 'i2' }]), named(one(), [YES], null), heldImportLabels(undefined, [YES], source)]).toEqual([undefined, undefined, undefined, undefined]);
  });
});
