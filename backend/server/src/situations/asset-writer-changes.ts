import { RpcError, type Asset, type YoursCommand, type YoursCommandResult, type YoursSnapshot } from '@recued/contracts';
import { learningDigest } from './learning.js';
import type { YoursServiceDeps } from './yours-service.js';

type Decision = Extract<YoursCommand, { action: 'binding.save' | 'binding.disable' | 'binding.resolve' }>;
type Recipes = NonNullable<YoursSnapshot['observation_recipes']>;
type Bindings = NonNullable<YoursSnapshot['observation_bindings']>;
type Outcome = NonNullable<YoursCommandResult['writer_resolution']>;
const changed = (message: string) => new RpcError('resource_changed', message, 409);

export function createAssetWriterChanges({ db, work }: YoursServiceDeps, source: (id: string) => Recipes[number] | undefined,
  enroll: (asset: string, recipe: string, fields: string[], hash?: string) => { id: string }) {
  // Only the owner-scoped request digest, its intent and outcome survive a lost reply.
  db.exec(`CREATE TABLE IF NOT EXISTS yours_writer_requests (
    operation TEXT PRIMARY KEY, subject TEXT NOT NULL, intent TEXT, outcome TEXT NOT NULL, binding_id TEXT
  )`);

  const reviews = (asset: Asset, recipes: Recipes, bindings: Bindings) => {
    const installed = new Map(recipes.map(recipe => [recipe.id, recipe]));
    const ids = new Set(installed.keys());
    const versions = new Map((db.prepare('SELECT id,revision FROM asset_observation_binding WHERE asset_id=?')
      .all(asset.id) as { id: string; revision: number }[]).map(row => [row.id, row.revision]));
    const grants = new Map<string, unknown[]>();
    for (const binding of bindings) {
      if (binding.asset_id !== asset.id) continue;
      const id = binding.actor_ref.slice('recipe:'.length);
      ids.add(id);
      const rows = grants.get(id) ?? [];
      rows.push([binding.id, binding.source_ref, binding.recipe_hash, binding.fields, binding.enabled, versions.get(binding.id)]);
      grants.set(id, rows);
    }
    // New observations should not invalidate a draft. A different asset, manual priority,
    // set of available fields or permission change (even disable then re-enable) must.
    const identity = learningDigest([asset.id, asset.created_at, asset.name, asset.serial_number, asset.class_id, asset.status, asset.sync_state,
      ...(['readings', 'observations'] as const).map(group => Object.keys(asset[group]).sort().map(key => {
        const path = `${group}.${key}`;
        return [path, asset.field_sources[path]?.kind === 'owner', asset.automatic_updates?.[path]];
      }))]);
    return [...ids].map(recipe_id => ({ recipe_id, revision: learningDigest([identity, recipe_id, installed.get(recipe_id), grants.get(recipe_id)]) }));
  };

  const apply = db.transaction((input: Decision, user: string, paired: boolean): YoursCommandResult => {
    const asset = work.readAsset(input.asset_id);
    if (!asset || asset.deleted_at != null) throw changed('Reopen this asset to review writer access.');
    const reviewed = paired || input.request_id !== undefined || ('expected_revision' in input && input.expected_revision !== undefined);
    const key = learningDigest([user, input.request_id]);
    const subject = learningDigest([asset.id, asset.created_at]);
    const intent = learningDigest(input);
    const record = (outcome: Outcome, id?: string) => {
      if (reviewed || input.action === 'binding.resolve') db.prepare('INSERT INTO yours_writer_requests VALUES(?,?,?,?,?)')
        .run(key, subject, outcome === 'stopped' ? null : intent, outcome, id ?? null);
    };
    if (reviewed || input.action === 'binding.resolve') {
      if (asset.created_at !== input.asset_created_at || typeof input.request_id !== 'string' || !/^writer:[a-z0-9-]{16,80}$/iu.test(input.request_id))
        throw changed('Reload the webclient to review this asset and its writer access.');
      const prior = db.prepare('SELECT * FROM yours_writer_requests WHERE operation=?').get(key) as
        { subject: string; intent: string | null; outcome: Outcome; binding_id: string | null } | undefined;
      if (prior && prior.subject !== subject) throw changed('That request belongs to a different asset.');
      if (input.action === 'binding.resolve' || prior) {
        if (input.action !== 'binding.resolve' && prior?.intent !== intent) throw changed(prior?.outcome === 'stopped'
          ? 'That request was stopped. Review the current access again.' : 'This request belongs to a different writer decision.');
        if (!prior) record('stopped');
        const outcome = prior?.outcome ?? 'stopped';
        return { id: prior?.binding_id ?? asset.id, writer_resolution: outcome, message: outcome === 'stopped'
          ? 'The pending change was stopped. No access changed from that request.'
          : 'The earlier change was saved. Check current access below for any later changes.' };
      }
    }
    const bindings = work.listAssetObservationBindings(asset.id);
    const target = input.action === 'binding.disable' ? bindings.find(row => row.id === input.id) : undefined;
    const recipeId = input.action === 'binding.save' ? input.recipe_id : target?.actor_ref.slice('recipe:'.length);
    if (!recipeId) throw changed('The writer is no longer here. Review current access.');
    if (reviewed) {
      const recipe = source(recipeId);
      if (input.action === 'binding.save' && (!recipe || recipe.hash !== input.expected_recipe_hash))
        throw changed('The installed recipe changed. Review its current version.');
      const current = reviews(asset, recipe ? [recipe] : [], bindings).find(item => item.recipe_id === recipeId);
      if (!current || input.expected_revision !== current.revision)
        throw changed('The asset or writer access changed. Review current access before saving.');
    }
    if (input.action === 'binding.disable') {
      if (!target?.enabled) throw changed('This writer is already disabled.');
      work.bindAssetObservations({ ...target, enabled: false });
      record('disabled', target.id);
      return { id: target.id, message: 'Observation writer disabled.', writer_resolution: 'disabled' };
    }
    if (!Array.isArray(input.fields) || input.fields.some(field => typeof field !== 'string') || new Set(input.fields).size !== input.fields.length)
      throw new Error('Choose the fields this recipe may update.');
    const { id } = enroll(asset.id, input.recipe_id, input.fields, input.expected_recipe_hash);
    record('saved', id);
    return { id, writer_resolution: 'saved', message: 'Writer access saved for this recipe version. Find the binding ID in Writer details.' };
  });
  return { reviews, apply: (input: Decision, user: string, paired: boolean) => apply(input, user, paired) };
}
