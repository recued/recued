import { describe, expect, it } from 'vitest';
import { validateRecipe } from '../validate.js';
import { parseCsvInspectInput, parseCsvTransformInput } from '@recued/contracts';
const recipe = (step: Record<string, unknown>) => ({ recipe_id: 'typed-kernel', version: 1, ttl: 0,
  metadata: { name: 'Typed kernel', author: 'local', supported_platforms: [] }, variables: { source: 'file:example', operation: 'filter', key: 'source' },
  steps: [{ id: 'result', ...step }] as Record<string, unknown>[], prefetch_steps: [], output: { render: [{ type: 'json', source: 'step.result' }] } });
const findings = (body: unknown) => validateRecipe(body).issues.filter(issue => issue.code.startsWith('kernel_argument_'));
describe('explicit kernel argument admission', () => {
  it('D-438 checks campaign inputs and leaves authority to the engine', () => {
    const review = 'core.work-entity.campaign.review';
    const op = 'core.work-entity.campaign.decide';
    const args = { campaign: '{{config.campaign}}', revision: 1, id: '{{config.id}}', decision: 'keep' };
    expect(findings(recipe({ op: review, args: { campaign: 'list' } }))).toEqual([]);
    expect(findings(recipe({ op, args }))).toEqual([]);
    expect(findings(recipe({ op: review, args: { contract_id: 'other' } })).map(i => i.code))
      .toEqual(['kernel_argument_required', 'kernel_argument_unknown']);
    expect(findings(recipe({ op, args: { campaign: 1, revision: 0, decision: 'delete', recipe_id: 'other' } }))
      .map(i => [i.code, i.path])).toEqual([
      ['kernel_argument_required', 'steps[0].args.id'], ['kernel_argument_type', 'steps[0].args.campaign'],
      ['kernel_argument_range', 'steps[0].args.revision'], ['kernel_argument_enum', 'steps[0].args.decision'],
      ['kernel_argument_unknown', 'steps[0].args.recipe_id'],
    ]);
  });

  it('D-434 asks for two strings and keeps event data and run identity out of the authored operation', () => {
    const op = 'core.webhook.conversation.track';
    const args = { event_ref: '{{context.webhook.event_ref}}', project: '{{config.project}}' };
    expect(findings(recipe({ op, args }))).toEqual([]);
    const issues = validateRecipe(recipe({ op, args: { event_ref: 42, payload: {}, recipe_id: 'r', run_id: 'id' } })).issues;
    expect(issues.filter(i => i.code.startsWith('kernel_')).map(i => [i.code, i.path])).toEqual([
      ['kernel_argument_required', 'steps[0].args.project'],
      ['kernel_argument_type', 'steps[0].args.event_ref'],
      ['kernel_argument_unknown', 'steps[0].args.payload'],
      ['kernel_argument_unknown', 'steps[0].args.recipe_id'],
      ['kernel_argument_unknown', 'steps[0].args.run_id'],
    ]);
  });

  it('checks literal work fields in op and ingredient steps without closing nested data or dynamic keys', () => {
    const body = recipe({ op: 'core.work-entity.booking.update', args: {
      id: 'booking', status: 'confirmed', source_extension_blob: { status: 'local' }, '{{config.key}}': 'later',
    } });
    Object.assign(body, {
      prefetch_steps: [{ id: 'edit', ingredient: 'core-note-update', input: { id: 'note', titl: 'New' } }],
      trigger_steps: [{ id: 'offer', op: 'core.work-entity.commitment.propose', args: { title: 'Call back' } }],
    });
    expect(findings(body)).toMatchObject([
      { code: 'kernel_argument_unknown', path: 'steps[0].args.status', message: expect.stringMatching(/status.*lifecycle_state/) },
      { path: 'prefetch_steps[0].input.titl', message: expect.stringMatching(/titl.*title/) },
      { path: 'trigger_steps[0].args.title', message: expect.stringMatching(/title.*statement/) },
    ]);
    expect(findings(recipe({ ingredient: 'project-update', input: { id: 'project', clear_parent_project: true } }))).toEqual([]);
    expect(findings(recipe({ op: 'core.work-entity.asset.update', args: { id: 'asset', status: 'active' } }))).toEqual([]);
  });
  it('rejects missing required arguments and wrong literal types in every step phase', () => {
    for (const group of ['steps', 'prefetch_steps', 'trigger_steps']) for (const args of [{}, { source: 42 }, null]) {
      const body = recipe({ op: 'core.storage.csv.inspect', args }); Object.assign(body, { steps: [], [group]: [{ id: 'result', op: 'core.storage.csv.inspect', args }] });
      expect(findings(body).map(issue => [issue.code, issue.path])).toEqual([[args === null || 'source' in args ? 'kernel_argument_type' : 'kernel_argument_required', args === null ? `${group}[0].args` : `${group}[0].args.source`]]);
    }
  });
  it('checks literal enum choices, nested types, ranges and declared array bounds', () => {
    const body = recipe({ op: 'core.storage.csv.transform', args: { source: 'file:example', operation: 'sort', by: [{ column: 'amount', direction: 'sideways' }], offset: -1, limit: 'many' } });
    expect(findings(body).map(issue => [issue.code, issue.path])).toEqual([
      ['kernel_argument_enum', 'steps[0].args.by[0].direction'], ['kernel_argument_range', 'steps[0].args.offset'], ['kernel_argument_type', 'steps[0].args.limit'],
    ]);
    body.steps[0] = { id: 'result', op: 'core.storage.csv.transform', args: { source: 'file:example', operation: 'filter', conditions: [] } };
    expect(findings(body).map(issue => issue.code)).toEqual(['kernel_argument_items']);
  });
  it('defers reference values and dynamic variant keys while still checking known literal fields', () => {
    const dynamic = recipe({ op: 'core.storage.csv.transform', args: { source: '{{config.source}}', operation: '{{config.operation}}', conditions: '{{config.conditions}}' } });
    expect(findings(dynamic)).toEqual([]);
    dynamic.steps[0] = { id: 'result', op: 'core.storage.csv.inspect', args: { '{{config.key}}': 'file:example' } }; expect(findings(dynamic)).toEqual([]);
    dynamic.steps[0] = { id: 'result', op: 'core.storage.csv.inspect', args: { source: '{{config.source}}', preview_rows: false } };
    expect(findings(dynamic).map(issue => issue.path)).toEqual(['steps[0].args.preview_rows']);
  });
  it('closes only explicit argument objects and preserves legacy hint-only declarations and opaque payloads', () => {
    expect(findings(recipe({ op: 'core.storage.csv.inspect', args: { source: 'file:example', surce: 'other' } })).map(issue => issue.code)).toEqual(['kernel_argument_unknown']);
    expect(findings(recipe({ op: 'core.ai.classify', args: { 'llm.id_field': 42 } }))).toEqual([]);
    expect(findings(recipe({ transform: 'template', template: 'ready', payload: { op: 'core.storage.csv.inspect', args: { source: 42 } } }))).toEqual([]);
  });
  it('accepts representative literal inputs that the runtime CSV parsers also admit', () => {
    const inspect = { source: 'file:example', preview_rows: 0 };
    const transform = { source: 'file:example', operation: 'filter', conditions: [{ column: 'status', operator: 'eq', value: 'open' }] };
    expect(() => parseCsvInspectInput(inspect)).not.toThrow(); expect(() => parseCsvTransformInput(transform)).not.toThrow();
    expect(findings(recipe({ op: 'core.storage.csv.inspect', args: inspect }))).toEqual([]);
    expect(findings(recipe({ op: 'core.storage.csv.transform', args: transform }))).toEqual([]);
  });
});
