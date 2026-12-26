import { e, type RunModal } from '@recued/ui-shared';
import type { GrowthDraft, RecipeDefinition } from '@recued/contracts';
import { wireRunModal } from '../shell/run-modal.js';
import { WEBCLIENT_RUN_RPC_TIMEOUT_MS } from '../realtime/rpc-conn.js';
import type { FlowCall } from './flow-model.js';

const recipe_id = 'create-post-draft-wordpress';

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
/** What a step does in WordPress. A file says it by the operation's name (`op`); the server hands an installed workflow over
 *  with the pack's `ingredient` and the operation in its input. Null for any other call. */
const wordPressCall = (step: object): { readonly operation: unknown; readonly args: Record<string, unknown> } | null => {
  const { op, args, ingredient, input } = step as Record<string, unknown>;
  const at = 'recued-core.wordpress.';
  if (typeof op === 'string' && ingredient === undefined) return op.startsWith(at) ? { operation: op.slice(at.length), args: isObject(args) ? args : {} } : null;
  return op === undefined && ingredient === 'wordpress' && isObject(input) ? { operation: input.operation, args: isObject(input.args) ? input.args : {} } : null;
};

/** Whether this recipe writes one post, in the status it is given, and nothing else. An owner's edit can keep the id and
 *  the version while it changes the operation or fixes the status to "publish".
 *  ⛔ Read from what its steps do, never from a fingerprint of the whole file: the one of 21 December 2026 refused every
 *  article from the first corrected help text on, and would have refused a pack not updated yet. */
export const writesOnePostAsTold = (recipe: RecipeDefinition): boolean => {
  const { trigger_steps = [], prefetch_steps = [], steps = [], output } = recipe;
  if (trigger_steps.length > 0 || prefetch_steps.length > 0 || output?.exchange !== undefined) return false;
  // A transform and a guard reach nothing outside the run.
  const calls = steps.filter(step => 'op' in step || 'ingredient' in step || !('transform' in step || 'guard' in step));
  if (calls.some(step => 'foreach' in step && step.foreach !== undefined)) return false;
  const made = calls.map(wordPressCall), writes = made.filter(call => call?.operation === 'post.create');
  return made.every(call => call?.operation === 'post.create' || call?.operation === 'post.search')
    && writes.length === 1 && writes[0]!.args['body.status'] === '{{config.status}}';
};

async function siteChoices(call: FlowCall) {
  const { slots } = await call('packs.connections.recipe',{recipe_id});
  const site = slots[0];
  if (!site || slots.length !== 1 || site.slot !== 'wordpress' || !site.connections.length
    || site.connections.some(c => !c.connection_revision))
    throw new Error('Check the account in WordPress connections or copy the article to your editor.');
  return site;
}

// Plain text in the growth editor. Escape markup and WordPress shortcodes.
const plain = (value:string) => e(value).replace(/\[/g,'&#91;').replace(/\]/g,'&#93;');

/** The private scheduler never has an execute handle. A paired owner can open
 * the regular one-off recipe review, with the destination and inputs visible. */
export async function openWordPressReview(dialog: HTMLDialogElement, call: FlowCall, draft: GrowthDraft,
  checkReview: () => Promise<void>, closed: () => void): Promise<RunModal.RunModalHandle | undefined> {
  const { recipe } = await call('recipe.get',{recipe_id});
  if (!dialog.open) return;
  if (!recipe || recipe.publisher_id !== 'recued-core' || recipe.pack_slug !== 'wordpress'
    || recipe.recipe_id !== recipe_id || !recipe.recipe_hash || draft.channel !== 'article' || !writesOnePostAsTold(recipe.recipe))
    throw new Error('Check the installed WordPress recipe or copy the article to your editor.');
  const site = await siteChoices(call);
  if (!dialog.open) return;
  const initial = site.connections.find(c=>c.is_default);
  const single = site.connections.length === 1 ? site.connections[0] : undefined;
  const target = single ? ' for WordPress · ' + (single.display_name || single.connection_name) + ' (' + single.connection_name + ')' : '';
  const content = draft.text.split(/\n\n+/).map(paragraph=>'<p>'+plain(paragraph).replace(/\n/g,'<br>')+'</p>').join('\n');
  const modal = wireRunModal({
    document: dialog.ownerDocument, initialTab: 'run',
    recipe: { ...recipe, recipe: { ...recipe.recipe, variables: { ...recipe.recipe.variables,
      status: { label:'Post status', type:'enum', options:['draft'], default:'draft' } } } },
    pagePrefill: {config:{title:plain(draft.title),content,status:'draft'},context:{},
      ...(initial && {connections:{wordpress:initial.connection_name}})},
    prefillSource: 'your reviewed article'+target, submitLabel: 'Create WordPress draft',
    connectionSlots: async () => ({slots:[site]}),
    execute: async args => {
      if (args.recipe_id !== recipe_id || args.dish_id || (args.config?.status ?? 'draft') !== 'draft'
        || Object.keys(args.config ?? {}).some(k=>!Object.hasOwn(recipe.recipe.variables!,k)))
        throw new Error('This review only creates a draft. Publish separately in WordPress.');
      const account = site.connections.find(c=>c.connection_name===args.connections?.wordpress);
      if (!account?.connection_revision) throw new Error('Choose the WordPress site for this draft.');
      const { connection_name, connection_revision } = account;
      const current = await siteChoices(call);
      if (!current.connections.some(c=>c.connection_name===connection_name && c.connection_revision===connection_revision))
        throw new Error('The WordPress account changed. Reopen the review and check the site.');
      await checkReview();
      if (!dialog.open) throw new Error('The review was closed.');
      return call('execute',{ recipe_id, trigger_source:'manual', expected_recipe_hash:recipe.recipe_hash,
        connections:{wordpress:connection_name},connection_revisions:{[connection_name]:connection_revision},
        config:{ ...args.config, status:'draft' } },{timeout:WEBCLIENT_RUN_RPC_TIMEOUT_MS,replay:false});
    },
    onClose: closed,
  });
  dialog.className='growth-recipe';
  dialog.appendChild(modal.element);
  return modal;
}
