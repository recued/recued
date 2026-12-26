/** The check's word on a reference that names a record no recipe reads by name (`validate/named-records.ts`).
 *
 *  That what it says holds on a server — what is warned of reads nothing, what is not warned of reads its record, and the
 *  step it names reads the record it is for — is `backend/server/src/__tests__/named-records-read-something.test.ts`. */

import { describe, expect, it } from 'vitest';
import type { RecipeDefinition } from '@recued/contracts';

import { validateRecipe } from '../validate.js';

const recipe = (value: unknown, over: Record<string, unknown> = {}): RecipeDefinition => ({
  recipe_id: 'names-a-record',
  version: 1,
  ttl: 0,
  requires: ['read_memory', 'read_audit'],
  metadata: { name: 'Names a record', description: 'Names a record in its text.', author: 'local', supported_platforms: [] },
  variables: {},
  prefetch_steps: [],
  steps: [{ id: 'said', transform: 'coalesce', values: [value, 'nothing'] }],
  output: { render: [{ type: 'text', source: 'step.said' }], sidebar: [] },
  ...over,
} as unknown as RecipeDefinition);

const warned = (value: unknown, over?: Record<string, unknown>) =>
  validateRecipe(recipe(value, over)).issues.filter((issue) => issue.code === 'reference_reads_nothing');

describe('a reference that names a record no recipe reads', () => {
  it.each([
    ['{{data.contact.ada@example.com.name}}', 'core.contact.resolve'],
    ['{{data.contact.ada@example.com}}', 'core.contact.resolve'],
    ['{{data.mail.INBOX:42.subject}}', 'core.mail.get'],
    ['{{data.calendar.evt-7.summary}}', 'core.data.calendar.get'],
    ['{{data.file.f_1.filename}}', 'core.storage.file.get'],
    ['{{data.task.t1.title}}', 'core.work-entity.get with kind "task"'],
    ['{{data.note.n1.body}}', 'core.work-entity.get with kind "note"'],
    ['{{data.commitment.c1.due_at}}', 'core.work-entity.get with kind "commitment"'],
    ['{{data.project.p1.title}}', 'core.work-entity.get with kind "project"'],
    ['{{data.webhook.w1.body}}', 'core.webhook.event.get'],
    ['{{data.enrichment.contact.ada@example.com.contact_timeline_rollup.interaction_count}}', 'core.data.enrichment.list'],
    ['{{data.hubspot.deal.47291.enrichments.deal_health_score.score}}', 'core.data.enrichment.list'],
    ['{{data.crm.deal.hubspot_deal_47291.enrichments.deal_health_score.score}}', 'core.data.enrichment.list'],
    ['{{data.audit.run-1.summary}}', 'no recipe reads the run history'],
    ['{{shared.price.eur}}', 'use {{data.shared.price.eur}}'],
    ['{{shared.price.eur:currency}}', 'use {{data.shared.price.eur}}'],
    ['{{shared.memory.m1}}', 'use {{data.shared.memory.m1}}'],
    ['{{data.shared.__proto__.x}}', 'Read anything else in a step'],
    ['{{data.shared}}', '{{data.shared.<key>}}'],
    ['{{data.memory}}', '{{data.memory.<key>}}'],
    ['{{data.mail.m1.rollups.invoice-book.outstanding}}', 'only a contact has rollups'],
    ['{{data.hubspot.deal.47291}}', 'Read anything else in a step'],
    ['{{data.deals.7.amount}}', 'Read anything else in a step'],
    ['{{data}}', 'Read anything else in a step'],
    ['{{connection.api.acme-crm.base_url}}', '{{context.connections.<name>}}'],
  ])('%s is always empty, and the warning says what reads it', (ref, reads) => {
    const issues = warned(ref);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'warn', path: 'steps[0].values[0]' });
    expect(issues[0]!.message).toContain(`${ref} is always empty: `);
    expect(issues[0]!.message).toContain(reads);
  });

  it.each([
    '{{data.shared.deal.7.stage}}',
    '{{data.shared.price:currency}}',
    '{{data.memory.m1.summary}}',
    '{{data.contact.ada@example.com.annotations.summary}}',
    '{{data.contact.ada@example.com.rollups.invoice-book.outstanding}}',
    '{{data.mail.INBOX:42.links.attachment}}',
    '{{data.task.t1.inbound_links.about}}',
    '{{step.other.contact.name}}',
    '{{config.shared}}',
    '{{context.data}}',
    'data.contact.ada@example.com.name',
  ])('%s is not warned of', (ref) => {
    expect(warned(ref)).toEqual([]);
  });

  it.each([
    ['{{step.get-mail.text}}', 'no step is called "get-mail"'],
    ['{{step.sa-id.text}}', 'no step is called "sa-id", but one is called "sa_id"'],
    ['{{config.api-base}}', 'no setting is called "api-base"'],
    ['{{step.sa_id[0].text}}', 'Write {{step.sa_id.0.text}}'],
    ['{{step.sa_id["Last Name"]}}', 'Write {{step.sa_id.Last Name}}'],
    ['{{step.sa_id.[item.state]}}', 'no name is looked up inside another'],
    ["{{step.sa_id.names | join(', ')}}", 'nothing is worked out after a "|" here'],
    ['{{data.records.rental-book.unit.1}}', 'Read anything else in a step'],
    ['{{steps.get-mail.text}}', 'is never filled in: no name begins with "steps"'],
    ['{{account.slack-1.token}}', 'is never filled in: no name begins with "account"'],
  ])('%s has a mistake in it, which is told', (ref, why) => {
    const over = { steps: [{ id: 'sa_id', transform: 'pick', source: {} }, { id: 'said', transform: 'coalesce', values: [ref, 'nothing'] }] };
    expect(warned(ref, over).map(({ message }) => message)).toEqual([expect.stringContaining(why)]);
    expect(validateRecipe(recipe(ref, over)).valid).toBe(true);
  });

  it.each([
    '{{step.sa_id.headers.content-type}}', '{{step.sa_id.Last Name}}', '{{step.sa_id.@type}}', '{{step.sa_id.contact[email]}}',
    '{{config.headers.content-type}}', '{{context.connections.azure-devops}}', '{{item.total-results}}', '{{item["Last Name"]}}', '{{item.parts[0]}}',
    'No name at all: {{ref}}, {{first-name}} and {{if item.ready then 1 else 0}}',
  ])('%s has none', (ref) => {
    const over = { variables: { headers: { 'content-type': 'text' } },
      steps: [{ id: 'sa_id', transform: 'pick', source: {} }, { id: 'said', transform: 'coalesce', values: [ref, 'nothing'] }] };
    expect(warned(ref, over)).toEqual([]);
  });

  it.each([
    ['{{step.sa_id.due:datetime}}', 'reads a field called "due:datetime": Recued has no format "datetime". It has currency, number, date, relative, percent.'],
    ['{{step.sa_id.net-total:money}}', 'reads a field called "net-total:money"'],
    ['{{item.due:time}}', 'reads a field called "due:time"'],
    ['{{data.shared.price.eur:euro}}', 'reads a field called "eur:euro"'],
  ])('%s has a format Recued does not know, which is told', (ref, why) => {
    const over = { steps: [{ id: 'sa_id', transform: 'pick', source: {} }, { id: 'said', transform: 'coalesce', values: [`Due ${ref}`, 'nothing'] }] };
    expect(warned(ref, over).map(({ message }) => message)).toEqual([expect.stringContaining(`${ref} ${why}`)]);
    for (const format of ['date', 'relative', 'currency', 'number', 'percent']) {
      const known = ref.replace(/:\w+\}\}$/, `:${format}}}`);
      expect(warned(ref, { steps: [over.steps[0], { ...over.steps[1], values: [`Due ${known}`, 'nothing'] }] }), known).toEqual([]);
    }
  });

  it('a setting read by a name in it is used', () => {
    const codes = (value: string) => validateRecipe(recipe(value, { variables: { headers: {} } })).issues.map(({ code }) => code);
    expect(codes('{{config.headers.content-type}}')).not.toContain('unused_variable');
    expect(codes('{{config.head-ers.x}}')).toContain('unused_variable');
  });

  it('the same mistake in a plain name is refused, as it always was', () => {
    for (const [ref, code] of [['{{step.get_mail.text}}', 'undeclared_step_ref'], ['{{config.api_base}}', 'undeclared_variable_ref'],
      ['{{steps.get_mail.text}}', 'unknown_namespace']] as const) {
      expect(validateRecipe(recipe(ref)).issues.filter(({ severity }) => severity === 'error').map((issue) => issue.code)).toEqual([code]);
    }
  });

  it('a later step, by a name it could not read, is told, and by a plain one refused', () => {
    const steps = (ref: string) => ({ steps: [{ id: 'said', transform: 'coalesce', values: [ref, 'nothing'] }, { id: 'later', transform: 'pick', source: {} }] });
    const told = warned('', steps('{{step.later.next-page}}'));
    expect(told.map(({ message, path }) => [message, path])).toEqual([[expect.stringContaining("{{step.later.next-page}} is always empty: step 'said' references step 'later' declared later"), 'steps[0].values[0]']]);
    expect(validateRecipe(recipe('', steps('{{step.later.next-page}} {{step.later.next_page}}'))).issues.map(({ code }) => code)).toContain('forward_step_ref');
  });

  it('what an automatic recipe would remember from its last run is told as well', () => {
    const over = { auto_run: { interval_seconds: 300 } }, ref = '{{context.recipe.said.next-page}}';
    expect(warned(ref, over).map(({ message }) => message)).toEqual([`${ref} is always empty: nothing is kept between the runs of an auto_run recipe.`]);
    expect(warned(ref)).toEqual([]);
  });

  it('⛔ a memory by its real id, which has hyphens, needs the permission', () => {
    const ref = '{{data.memory.umem_413dbd3d-c9b5-4efe-87bb-4cbaee1df1bf.summary}}', missing = 'memory_read_permission_missing';
    const codes = (over: Record<string, unknown>) => validateRecipe(recipe(ref, over)).issues.map(({ code }) => code);
    expect(codes({ requires: [] })).toContain(missing);
    expect(codes({ requires: ['read_memory'] })).not.toContain(missing);
  });

  it('leaves the recipe valid: it ran before and still does', () => {
    expect(validateRecipe(recipe('{{data.contact.ada@example.com.name}}')).valid).toBe(true);
  });

  it('is said at each place, wherever in the recipe it stands', () => {
    const issues = warned('Dear {{ data.contact.ada@example.com.name }}, {{data.shared.greeting}} {{shared.sign_off}}', {
      prefetch_steps: [{ id: 'early', transform: 'coalesce', values: ['{{data.file.f_1.filename}}', null] }],
      output: { render: [{ type: 'text', source: 'step.said', label: '{{shared.title}}' }], sidebar: [] },
    });
    expect(issues.map((issue) => issue.path).sort())
      .toEqual(['output.render[0].label', 'prefetch_steps[0].values[0]', 'steps[0].values[0]', 'steps[0].values[0]']);
  });

  it('leaves an example in the readme alone, and what an error of its own refuses', () => {
    expect(warned('x', { metadata: { name: 'Names a record', description: 'x', author: 'local', supported_platforms: [],
      readme: 'Write {{data.contact.ada@example.com.name}} here.' } })).toEqual([]);
    expect(warned('{{data.records.acme.pack.job.1}}')).toEqual([]);
    expect(warned('{{connection.api.acme.base_url}}')).toEqual([]);
    expect(validateRecipe(recipe('{{connection.api.acme.base_url}}')).valid).toBe(false);
  });
});
