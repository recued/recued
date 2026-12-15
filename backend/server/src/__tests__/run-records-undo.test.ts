import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import type { LocalChangeSetInspection, RecipeDefinition } from '@recued/contracts';
import { createPreflightResumer } from '../preflight-resumer.js';
import { ordinaryLocalFixture } from './ordinary-local-mutations-fixture.js';
import { calendarStep, recordStep, recordsManifest, resourceFixtureDisposers } from './preapproval-resources-fixture.js';

afterEach(async () => { for (const dispose of resourceFixtureDisposers.splice(0).reverse()) await dispose(); });

type Fixture = Awaited<ReturnType<typeof ordinaryLocalFixture>>;
const localChanges = (fixture: Fixture) => fixture.composed.handlers.localChanges!;
const approve = (review: LocalChangeSetInspection) => ({
  change_set_id: review.change_set_id, review_hash: review.review!.review_hash, decision: 'approve' as const,
});
const runUpdates = async (fixture: Fixture, steps: RecipeDefinition['steps'] = [recordStep('a'), recordStep('b')]) => {
  const held = await fixture.hold(steps);
  const run_id = held.action.run_id;
  expect(localChanges(fixture).runUndoStatus(run_id, fixture.origin)).toBeNull();
  const execute = fixture.execution;
  const resumer = createPreflightResumer({
    getExecuteDeps: () => execute, auditLog: execute.auditLog!, gatedActionStore: execute.gatedActionStore,
  });
  for (const _step of steps) {
    const anchor = await execute.auditLog!.get(run_id);
    if (anchor?.commit_status !== 'awaiting_approval') break;
    const checkpoint = (await execute.checkpointStore!.get(anchor.checkpoint_id!))!;
    await resumer.resumeRun(checkpoint, { recipe_id: checkpoint.recipe_id, gated_step_id: checkpoint.gated_step_id });
  }
  expect(await execute.auditLog!.get(run_id)).toMatchObject({ commit_status: 'succeeded' });
  return { run_id, request_id: randomUUID() };
};

it('reverses the confirmed Records writes of one ordinary run with one decision and recovers the result', async () => {
  const fixture = await ordinaryLocalFixture();
  const request = await runUpdates(fixture);
  const undo = localChanges(fixture);
  expect(undo.runUndoStatus(request.run_id, fixture.origin)).toEqual({ available: true });
  const [review, reopened] = await Promise.all([
    undo.prepareRunUndo(request, fixture.origin),
    undo.prepareRunUndo({ ...request, request_id: randomUUID() }, fixture.origin),
  ]);
  expect(reopened).toEqual(review);
  expect(review).toMatchObject({ source_run_id: request.run_id, status: 'pending', receipts: [] });
  expect(review.review?.changes.map(change => change.resource_review.resources[0]?.after)).toEqual(
    expect.arrayContaining([expect.objectContaining({ title: 'a' }), expect.objectContaining({ title: 'b' })]),
  );
  expect(fixture.row('a')!.title).toBe('Reviewed a');
  expect(fixture.row('b')!.title).toBe('Reviewed b');
  expect(undo.runUndoStatus(request.run_id, fixture.origin)).toEqual({ change_set_id: review.change_set_id });

  const decision = approve(review);
  const result = await undo.decide(decision, fixture.origin);
  expect(result).toMatchObject({ source_run_id: request.run_id, status: 'completed', receipts: [{}, {}], undo_available: false });
  expect(fixture.row('a')).toMatchObject({ title: 'a', _record: { revision: 2 } });
  expect(fixture.row('b')).toMatchObject({ title: 'b', _record: { revision: 2 } });
  expect(fixture.db.prepare('SELECT count(*) FROM local_update_undo_links').pluck().get()).toBe(2);

  const second = await fixture.reopenOrdinary();
  expect(localChanges(second).runUndoStatus(request.run_id, second.origin)).toEqual({ change_set_id: result.change_set_id });
  expect(await localChanges(second).get(result.change_set_id, second.origin)).toEqual(result);
  expect(await localChanges(second).decide(decision, second.origin)).toEqual(result);
  expect(second.row('b')!._record.revision).toBe(2);
  expect(second.changed).not.toHaveBeenCalled();

  second.db.prepare('DELETE FROM local_update_undo_links WHERE undo_receipt_id=?').run(result.receipts[0]!.local_receipt.receipt_id);
  expect(await localChanges(second).get(result.change_set_id, second.origin)).toMatchObject({ status: 'unknown', receipts: [] });
  expect(await localChanges(second).decide(decision, second.origin)).toMatchObject({ status: 'unknown', receipts: [] });
  expect(second.row('b')!._record.revision).toBe(2);
});

it('names the row edited after review and does not apply either reversal', async () => {
  const fixture = await ordinaryLocalFixture();
  const request = await runUpdates(fixture);
  const undo = localChanges(fixture);
  const review = await undo.prepareRunUndo(request, fixture.origin);
  fixture.records.execute({ binding: fixture.bindings.update, principal: 'owner',
    args: { id: 'b', expected_version: 1, expected_revision: 1, set: { title: 'Owner edit' } } });
  await expect(undo.decide(approve(review), fixture.origin)).rejects.toThrow('note b changed after the run');
  expect(fixture.row('a')).toMatchObject({ title: 'Reviewed a', _record: { revision: 1 } });
  expect(fixture.row('b')).toMatchObject({ title: 'Owner edit', _record: { revision: 2 } });
  expect(fixture.db.prepare('SELECT count(*) FROM local_update_undo_links').pluck().get()).toBe(0);
});

it('requires the complete original set of confirmed Records commits at approval', async () => {
  const fixture = await ordinaryLocalFixture();
  const request = await runUpdates(fixture);
  const undo = localChanges(fixture);
  const review = await undo.prepareRunUndo(request, fixture.origin);
  const actions = await fixture.execution.commitStore!.listByRun(request.run_id);
  fixture.db.prepare('DELETE FROM commits WHERE key=?').run(actions[0]!.commit_id);
  await expect(undo.decide(approve(review), fixture.origin)).rejects.toThrow('confirmed Records changes are no longer available');
  expect(fixture.row('a')!.title).toBe('Reviewed a');
  expect(fixture.row('b')!.title).toBe('Reviewed b');
  expect(fixture.db.prepare('SELECT count(*) FROM local_update_undo_links').pluck().get()).toBe(0);
});

it('does not offer a grouped review for a completed run that also wrote to Calendar', async () => {
  const fixture = await ordinaryLocalFixture();
  const request = await runUpdates(fixture, [recordStep('a'), calendarStep(), recordStep('b')]);
  const undo = localChanges(fixture);
  expect(undo.runUndoStatus(request.run_id, fixture.origin)).toBeNull();
  await expect(undo.prepareRunUndo(request, fixture.origin)).rejects.toThrow('Choose a completed run with confirmed Records updates');
  expect(fixture.row('a')!.title).toBe('Reviewed a');
  expect(fixture.row('b')!.title).toBe('Reviewed b');
});

it('identifies a row updated twice in the same run before giving an undo review', async () => {
  const fixture = await ordinaryLocalFixture();
  const again = { id: 'update_a_again', ingredient: recordsManifest.slug,
    input: { operation: 'update', args: { id: 'a', expected_version: 1, expected_revision: 1, set: { title: 'Second update' } } } };
  const request = await runUpdates(fixture, [recordStep('a'), again]);
  await expect(localChanges(fixture).prepareRunUndo(request, fixture.origin)).rejects.toThrow('note a was updated more than once');
  expect(fixture.row('a')).toMatchObject({ title: 'Second update', _record: { revision: 2 } });
});
