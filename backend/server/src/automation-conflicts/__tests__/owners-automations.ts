/** D-432 — an owner's automations written out for a test: a recipe each, what starts it, and a made-up CRM they sign in to. */
import { getKernelOp, newDishAiAutomation, type Dish, type EventTrigger, type IngredientManifest, type RecipeDefinition } from '@recued/contracts';

import { KERNEL_MANIFESTS } from '../../kernel-manifests.js';
import type { TriggerPreapprovalOpDeps } from '../../trigger-preapproval-ops.js';
import { createAutomationConflicts, type AutomationConflictsDeps, type AutomationsWorld } from '../conflicts.js';

const ACME = {
  slug: 'acme-crm-catalog', publisher: 'acme', kind: 'connection', risk_tier: 'read',
  operations: {
    'deal.update': { risk_tier: 'write', editable_args: [{ key: 'body.properties.dealstage', type: 'string', label: 'Deal stage' }] },
    'deal.read': { risk_tier: 'read' }, 'deal.search': { risk_tier: 'read' },
    'deal.create': { risk_tier: 'write', editable_args: [{ key: 'body.properties.dealname', type: 'string', label: 'Deal name' }] },
    'ticket.close': { risk_tier: 'write' }, 'ticket.update': { risk_tier: 'write' }, 'ticket.add_comment': { risk_tier: 'write' },
  },
  surfaces: { api: { executes: {
    'deal.update': { kind: 'rest', path_template: '/deals/{{deal_id}}' }, 'deal.read': { kind: 'rest', path_template: '/deals/{{deal_id}}' },
    'ticket.close': { kind: 'rest', path_template: '/tickets/{{ticket_id}}/close' }, 'ticket.update': { kind: 'rest', path_template: '/tickets/{{ticket_id}}' },
    'ticket.add_comment': { kind: 'rest', path_template: '/tickets/{{ticket_id}}/comments' },
  } } },
} as unknown as IngredientManifest;
const MANIFESTS = new Map<string, IngredientManifest>([...KERNEL_MANIFESTS.map((each) => [each.slug, each] as const), [ACME.slug, ACME]]);
export const OPS: TriggerPreapprovalOpDeps = {
  manifestOf: (slug) => MANIFESTS.get(slug) ?? null,
  packs: new Map([['acme.crm', { catalog_slug: ACME.slug, operations: new Set(Object.keys((ACME as unknown as { operations: object }).operations)) }]]) as never,
};

export const NEW_MAIL = 'data.mail.**.created';
export const DEAL_CHANGED = 'data.connection.api.acme.deal.**.updated';
/** The email that started the run, read and named. */
export const MAIL = { slug: '{{context.event.payload.slug}}', record_id: '{{context.event.payload.record_id}}' };
export const DEAL = '{{context.event.payload.record_id}}';

export type Step = Record<string, unknown> & { id: string };
/** ⛔ An action or an argument that Recued does not have would make a test say nothing: this refuses it. */
export const step = (id: string, op: string, args: Record<string, unknown>, more: Record<string, unknown> = {}): Step => {
  if (/^core\.(?!crm\.|acct\.)/u.test(op)) {
    const manifest = MANIFESTS.get(getKernelOp(op)?.backing_slug ?? '');
    if (manifest === undefined) throw new Error(`No action ${op}`);
    const unknown = Object.keys(args).filter((name) => !Object.hasOwn(manifest.input ?? {}, name));
    if (unknown.length > 0) throw new Error(`${op} takes no ${unknown.join(', ')}: ${Object.keys(manifest.input ?? {}).join(', ')}`);
  }
  return { id, op, args, ...more };
};

export interface Automation {
  /** Its recipe is `r-<id>`, unless it is a copy of another's. */
  readonly id: string;
  readonly steps: readonly Step[];
  readonly on?: readonly string[];
  readonly clock?: boolean;
  readonly off?: boolean;
  readonly name?: string;
  readonly copyOf?: string;
  readonly variables?: Record<string, unknown>;
  readonly settings?: Record<string, unknown>;
  readonly dish?: Partial<Dish>;
  readonly filter?: Record<string, string>;
  /** The setting its starts fill in with the file that arrived. */
  readonly fills?: string;
}

export const recipeOf = ({ id, steps, on, variables, clock }: Automation): RecipeDefinition => ({
  recipe_id: `r-${id}`, version: 1, metadata: { name: `Recipe ${id}`, author: 'owner', description: '' }, variables: variables ?? {},
  ...(on !== undefined ? { event_triggers: on.map((event) => ({ event })) } : {}), ...(clock === true ? { auto_run: { interval: 60 } } : {}),
  prefetch_steps: [], steps, output: { sections: [] },
} as unknown as RecipeDefinition);

export const FILE_ARRIVED = 'data.file.bank.file.created';
/** Makes a task named after the file its setting holds. */
export const taskOfFile = (id: string, more: Partial<Automation> = {}, file = '{{config.file}}'): Automation => ({
  id, on: [FILE_ARRIVED], variables: { file: { type: 'file_ref' } }, settings: { file: 'file-picked' },
  steps: [step('open', 'core.storage.file.get', { record_id: file }), step(`make_${id}`, 'core.work-entity.task.create', { title: '{{step.open.filename}}' })], ...more,
});

/** One that hands each new email to Recued's AI. */
export const aiOn = (id: string, on: readonly string[], more: Partial<Automation> = {}): Automation => ({
  id, on, steps: [step('hand', 'core.mail.hand-to-ai-automation', MAIL)], ...more,
  dish: { ai_automation: { ...newDishAiAutomation(), model_source_id: 'slot_1' }, ...more.dish },
});

export const worldOf = (automations: readonly Automation[]): AutomationsWorld => ({
  dishes: automations.map((each, at) => ({
    dish_id: each.id, recipe_id: `r-${each.copyOf ?? each.id}`, publisher_id: 'owner', name: each.name ?? `Auto ${each.id}`, is_default: each.copyOf === undefined,
    config_overlay: each.settings ?? {}, enabled: each.off !== true, created_at: at, ...each.dish,
  }) as Dish),
  triggers: automations.flatMap((each, at) => (each.on ?? []).map((pattern, nth) => ({
    trigger_id: `t-${each.id}-${nth}`, recipe_id: `r-${each.copyOf ?? each.id}`, publisher_id: 'owner', dish_id: each.id, pattern, enabled: each.off !== true,
    created_at: at, last_fired_at: null, last_error: null, origin: 'user', ...(each.filter !== undefined ? { filter: each.filter } : {}), ...(each.fills !== undefined ? { fills: each.fills } : {}),
  }) as unknown as EventTrigger)),
  clocks: automations.filter((each) => each.clock === true).map((each) => ({ id: each.id, dish_id: each.id, enabled: each.off !== true })),
});

/** Where these get in each other's way, as the server reads it. `installed`: recipes with no automation yet. */
export const conflictsOf = (automations: readonly Automation[], over: Partial<AutomationConflictsDeps> = {}, installed: readonly Automation[] = []) => {
  const world = worldOf(automations);
  const recipes = new Map<string, RecipeDefinition>([...automations.filter((each) => each.copyOf === undefined), ...installed].map((each) => [`r-${each.id}`, recipeOf(each)] as const));
  const isAi = (recipe_id: string): boolean => JSON.stringify(recipes.get(recipe_id)?.steps ?? []).includes('hand-to-ai-automation');
  const simulation: AutomationConflictsDeps['simulation'] = {
    installed: (id) => recipes.has(id), vendorEntities: () => [], groupOverlay: () => undefined, recipeAiAutomation: isAi, shorthand: () => null, now: () => 100,
    stored: () => [...recipes].map(([recipe_id, recipe]) => ({ recipe_id, publisher_id: 'owner', recipe_json: JSON.stringify(recipe) })),
  };
  return { world, simulation, reader: createAutomationConflicts({
    world: () => world, recipe: (id) => recipes.get(id) ?? null, ops: () => OPS, addressOf: (mailbox) => `${mailbox}@example.com`, simulation, ...over,
  }) };
};

/** Each line on an automation's page: the step it stands on (`start` for what starts it), and its words. */
export const linesOf = (automations: readonly Automation[], id: string, over: Partial<AutomationConflictsDeps> = {}): string[] =>
  conflictsOf(automations, over).reader.of(id)!.conflicts.map((conflict) => `${conflict.step_id ?? 'start'}: ${conflict.text}`);
