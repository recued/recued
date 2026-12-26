import { randomUUID } from 'node:crypto';
import {
  RpcError, recipeModelComparisonStepIds, regressionBytes, regressionJson, regressionObject, regressionText,
  type HandlerSlice, type RecipeComparisonModel, type RecipeModelComparisonRequest,
  type RecipeModelComparisonSide, type ServerRpcRegistry,
} from '@recued/contracts';
import { checkRecipeRegressionAssertion, simulateRecipe } from '@recued/engine';
import { cloneLedger, createPiiLedgerStore } from '@recued/transforms';
import {
  LLMError, buildContractedPrompt, demoteSystemMessages, estimateConservativeMessagesTokens, executeLLM, prepareLLMInput, tellOfStandIns,
  type LLMConfig, type LLMExecutorDeps, type TokenUsage,
} from '@recued/llm';
import { applyAutoPiiProtection } from '@recued/recipes';
import { isAutoPiiDisabled, piiShieldFor } from './auto-pii-apply.js';
import { KERNEL_MANIFESTS } from './kernel-manifests.js';
import { createCanonicalPiiSourceClassifier } from './pii-trace-classifier.js';
import { resourceReviewHash } from './resource-review.js';
import type { RecipeRegressionStore } from './storage/recipe-regression-store.js';
import type { WsClient } from './ws-server.js';

type Methods = 'recipe.modelComparison.catalog' | 'recipe.modelComparison.preview' | 'recipe.modelComparison.run';
type LlmPorts = Pick<LLMExecutorDeps, 'adapters' | 'quota' | 'tabProbe' | 'piiKnownValues'>;
export interface RecipeModelComparisonDeps extends LlmPorts {
  config(): LLMConfig;
  recipeTitle(id: string): string | undefined;
  isPaused(): boolean;
  isOverBudget(tokens: number): boolean;
  reportUsage(usage: TokenUsage): void;
}

const manifest = KERNEL_MANIFESTS.find(item => item.slug === 'core-ai-extract')!;
const classifier = createCanonicalPiiSourceClassifier();
const REVIEW_TTL_MS = 5 * 60_000;
const MODEL_TIMEOUT_MS = 45_000;
const MAX_PROMPT_BYTES = 64_000;
const MAX_OUTPUT_BYTES = 32_000;

const invalid = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const changed = (): never => { throw new RpcError('resource_changed', 'The saved case or model configuration changed. Review it again.', 409); };

const readRequest = (raw: unknown): RecipeModelComparisonRequest => {
  const value = regressionObject(raw, ['recipe_id', 'revision', 'case_id', 'step_id', 'models']);
  if (typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 1) {
    return invalid('Load a saved recipe test version.');
  }
  if (!Array.isArray(value.models) || value.models.length !== 2) return invalid('Choose two models.');
  const models = [regressionText(value.models[0], 'the first model'), regressionText(value.models[1], 'the second model')] as const;
  if (models[0] === models[1]) return invalid('Choose two distinct model sources.');
  return {
    recipe_id: regressionText(value.recipe_id, 'a recipe'), revision: value.revision,
    case_id: regressionText(value.case_id, 'a test case'), step_id: regressionText(value.step_id, 'an extraction step'),
    models: [...models],
  };
};

const modelSources = (config: LLMConfig) => {
  const sources = new Map<string, { summary: RecipeComparisonModel; config: LLMConfig }>();
  for (const [id, label] of [['slot_1', 'Slot 1'], ['slot_2', 'Slot 2']] as const) {
    const slot = config[id];
    if ((slot?.api_key || slot?.ai_connection_id) && !slot.ai_connection_status && slot.model) sources.set(id, {
      summary: { id, label, model: slot.model, provider: slot.provider_name || slot.provider },
      config: { [id]: slot },
    });
  }
  for (const entry of config.free_pool ?? []) {
    if (entry.type !== 'api' || !entry.enabled || entry.ai_connection_status || (!entry.api_key && !entry.ai_connection_id) || !entry.model) continue;
    const id = `pool:${entry.id}`;
    sources.set(id, {
      summary: { id, label: `${entry.ai_connection_id ? 'Pool' : 'Free pool'} · ${entry.id}`, model: entry.model, provider: entry.provider },
      config: { free_pool: [entry] },
    });
  }
  return sources;
};

const providerFailure = (cause: unknown): string => {
  if (cause instanceof RpcError) return cause.message;
  if (cause instanceof LLMError) {
    switch (cause.code) {
      case 'AI_OUTPUT_INVALID':
      case 'AI_RESPONSE_VALIDATION_FAILED': return 'The model returned an invalid extraction result.';
      case 'AI_MODEL_REFUSED': return 'The model declined this request.';
      case 'AI_TIMEOUT': return 'The model request timed out.';
      case 'AI_LLM_UNAVAILABLE': return 'This model source is unavailable or has reached its limit.';
    }
  }
  return 'The model provider could not complete the extraction.';
};

const fileReference = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(fileReference);
  if (value === null || typeof value !== 'object') return false;
  return Object.hasOwn(value, 'file_ref') || Object.values(value).some(fileReference);
};

export const makeRecipeModelComparisonHandlers = (
  requireStore: (client: WsClient) => RecipeRegressionStore, deps?: RecipeModelComparisonDeps, ownerTimeZone?: () => string | undefined,
): HandlerSlice<ServerRpcRegistry, Methods, WsClient> => {
  const enabled = () => {
    if (!deps) throw new RpcError('not_configured', 'Model comparison is unavailable on this server.', 503);
    return deps;
  };
  const prepare = async (request: RecipeModelComparisonRequest, store: RecipeRegressionStore, check: () => void, signal?: AbortSignal) => {
    const settings = enabled();
    const { version } = await store.read(request.recipe_id, request.revision, check);
    if (!version || store.history(request.recipe_id).head_revision !== request.revision) return changed();
    const test = version.suite.cases.find(item => item.id === request.case_id);
    if (!test || !recipeModelComparisonStepIds(version.suite, test).includes(request.step_id)) {
      return invalid('Choose a sequential extraction step with saved output checks.');
    }
    const stepId = request.step_id;
    const assertions = test.assertions.flatMap(assertion =>
      (assertion.kind === 'value' || assertion.kind === 'exists')
        && assertion.phase === 'sequential' && assertion.step_id === stepId && assertion.field === 'output' ? [assertion] : []);

    const autoPii = isAutoPiiDisabled() ? undefined : applyAutoPiiProtection(version.suite.baseline, classifier);
    const recipe = autoPii?.recipe ?? version.suite.baseline;
    const bracket = autoPii?.brackets.find(item => item.step_id === stepId);
    const at = recipe.steps.findIndex(step => step.id === stepId);
    const { fail_on: _fail, stop_when: _stop, ...step } = recipe.steps[at]!;
    const before = { ...recipe, steps: [...recipe.steps.slice(0, at), step] };
    const mock = (result: unknown) => ({ ...test.sample, mocks: { ...test.sample.mocks, [stepId]: { result } } });
    // The stand-ins the sample's own steps gave, for the call to go on with, as in a run.
    const ledgers = createPiiLedgerStore();
    const trace = await simulateRecipe(before, mock({}), signal, ownerTimeZone?.(), ledgers);
    const given = ledgers.fork();
    ledgers.dispose();
    const piiShield = piiShieldFor({ ledger: () => cloneLedger(given) });
    check();
    const target = trace.steps.find(item => item.phase === 'sequential' && item.id === stepId);
    if (target?.status !== 'passed' || !target.input || typeof target.input !== 'object' || Array.isArray(target.input)) {
      return invalid('This sample does not reach the extraction step. Check the saved inputs and preceding step results.');
    }
    const raw = regressionObject(target.input);
    const data = raw['llm.data'];
    if (data === undefined || data === null || data === '' || fileReference(data)
      || (Array.isArray(data) && raw['llm.id_field'])
      || (raw['llm.content_parts'] !== undefined && raw['llm.content_parts'] !== null
        && (!Array.isArray(raw['llm.content_parts']) || raw['llm.content_parts'].length > 0))) {
      return invalid('Choose a single text extraction sample with its text included in the saved case.');
    }
    const definitions = raw['llm.fields'];
    if (!Array.isArray(definitions) || !definitions.length) return invalid('The extraction step needs named output fields.');
    const fields = definitions.flatMap(field => {
      const name = typeof field === 'string' ? field : field?.name;
      return typeof name === 'string' && name.trim() ? [name] : [];
    });
    if (fields.length !== definitions.length || new Set(fields).size !== fields.length) {
      return invalid('The extraction step needs named, distinct output fields.');
    }
    // Resolution stays inside the fixture simulator. Only the selected extractor
    // receives these five inputs, using the explicitly reviewed model sources.
    const input = Object.fromEntries(['llm.data', 'llm.fields', 'llm.context', 'llm.pii_fields', 'llm.model_hint']
      .filter(key => raw[key] !== undefined).map(key => [key, raw[key]]));
    // The sample may be of another day, so its AI is not told today's; its times are written out as in a run.
    const time_zone = ownerTimeZone?.();
    const ownerClock = time_zone === undefined ? undefined : { time_zone };
    let messages;
    try {
      const prepared = prepareLLMInput(manifest, input, settings.piiKnownValues, piiShield, ownerClock);
      messages = tellOfStandIns(buildContractedPrompt(manifest.slug, prepared.input), prepared.shows);
    } catch (error) {
      if (error instanceof LLMError) return invalid('The saved inputs could not be prepared for text extraction. Check the field and privacy settings.');
      throw error;
    }
    if (regressionBytes(messages) > MAX_PROMPT_BYTES) return invalid('Use a shorter extraction sample under 64 KB.');
    const sources = modelSources(settings.config());
    const first = sources.get(request.models[0]), second = sources.get(request.models[1]);
    if (!first || !second) return invalid('Both selected models must be configured and enabled.');
    const models = [first, second] as const;
    const fingerprint = resourceReviewHash({ suite: version.digest, input, messages, sources: models.map(item => item.config) });

    const restore = async (output: unknown) => {
      if (!bracket) return output;
      const steps = [...before.steps, ...recipe.steps.filter(item => item.id === bracket.restore_step_id)];
      const restored = await simulateRecipe({ ...before, steps }, mock(output), signal, ownerTimeZone?.());
      const last = restored.steps.find(item => item.id === bracket.restore_step_id);
      if (last?.status !== 'passed') throw new RpcError('unavailable', 'The extracted values could not be restored from the reviewed sample.', 503);
      return regressionObject(last.output).restored;
    };
    return { fingerprint, fields, messages, models, input, piiShield, ownerClock, assertions, restore };
  };

  const reviews = new WeakMap<WsClient['ws'], { id: string; request: RecipeModelComparisonRequest; fingerprint: string; expires: number }>();
  const running = new Set<string>();
  return {
    methods: ['recipe.modelComparison.catalog', 'recipe.modelComparison.preview', 'recipe.modelComparison.run'],
    handlers: {
      'recipe.modelComparison.catalog': async (_input, client) => {
        const store = requireStore(client), settings = enabled();
        store.codec.assertUnlocked();
        return {
          recipes: store.listActiveRecipeIds().map(recipe_id => ({ recipe_id, title: settings.recipeTitle(recipe_id) ?? recipe_id })),
          models: [...modelSources(settings.config()).values()].map(item => item.summary),
        };
      },
      'recipe.modelComparison.preview': async (raw, client) => {
        const store = requireStore(client);
        reviews.delete(client.ws);
        const request = readRequest(raw);
        const check = () => { requireStore(client); store.codec.assertUnlocked(); };
        const plan = await prepare(request, store, check);
        const id = randomUUID();
        reviews.set(client.ws, { id, request, fingerprint: plan.fingerprint, expires: Date.now() + REVIEW_TTL_MS });
        return {
          review_id: id, models: [plan.models[0].summary, plan.models[1].summary],
          instructions: plan.messages[0]!.content, sample: plan.messages[1]!.content,
          checks: plan.assertions.map(({ kind, path, expected }) => ({ kind, path, expected })),
        };
      },
      'recipe.modelComparison.run': async (raw, client) => {
        const store = requireStore(client), settings = enabled();
        const id = regressionText(regressionObject(raw, ['review_id']).review_id, 'a reviewed comparison');
        const review = reviews.get(client.ws);
        if (!review || review.id !== id || review.expires <= Date.now()) {
          throw new RpcError('resource_changed', 'Review the sample before running a comparison.', 409);
        }
        const owner = client.client_token_id!;
        if (running.size >= 2 || running.has(owner)) throw new RpcError('conflict', 'Wait for the running comparison to finish.', 409);
        reviews.delete(client.ws);
        running.add(owner);
        const abort = new AbortController();
        const check = () => { requireStore(client); store.codec.assertUnlocked(); abort.signal.throwIfAborted(); };
        const allowEgress = () => {
          check();
          if (settings.isPaused()) throw new RpcError('server_paused', 'Resume the server to compare models.', 409);
        };
        const disconnected = () => abort.abort(new RpcError('cancelled', 'Model comparison disconnected.', 499));
        client.ws.once('close', disconnected);
        const timeout = setTimeout(() => abort.abort(new RpcError('timeout', 'Model comparison timed out.', 408)), 110_000);
        timeout.unref();
        const watch = setInterval(() => { try { allowEgress(); } catch (error) { abort.abort(error); } }, 250);
        watch.unref();
        try {
          allowEgress();
          const plan = await prepare(review.request, store, allowEgress, abort.signal);
          if (review.fingerprint !== plan.fingerprint) return changed();
          const autoPiiOff = isAutoPiiDisabled();
          const allowedPrompts = new Set([resourceReviewHash(plan.messages), resourceReviewHash(demoteSystemMessages(plan.messages))]);
          const side = async (candidate: typeof plan.models[number]): Promise<RecipeModelComparisonSide> => {
            const { summary: source, config } = candidate;
            const started = performance.now();
            let usage: RecipeModelComparisonSide['usage'], answered: string | undefined;
            let expectedTokens = 0;
            const report = () => ({
              source, elapsed_ms: Math.round(performance.now() - started),
              ...(usage ? { usage } : {}), ...(answered ? { answered_model: answered } : {}),
            });
            try {
              const output = await executeLLM(manifest, plan.input, {
                config, adapters: settings.adapters, quota: settings.quota, tabProbe: settings.tabProbe,
                piiKnownValues: settings.piiKnownValues, piiShield: plan.piiShield, ownerClock: plan.ownerClock, timeout_ms: MODEL_TIMEOUT_MS, signal: abort.signal,
                matchContext: () => ({ allowUpgrade: true }),
                beforeComplete: async ({ messages, options }) => {
                  if (!allowedPrompts.has(resourceReviewHash(messages))) changed();
                  expectedTokens = estimateConservativeMessagesTokens(messages) + options.max_tokens;
                },
                beforeDispatch: () => {
                  allowEgress();
                  if (settings.isOverBudget(expectedTokens)) {
                    throw new RpcError('budget_exceeded', 'This request would exceed the daily AI budget.', 429);
                  }
                  const live = modelSources(settings.config()).get(source.id);
                  if (!live || resourceReviewHash(live.config) !== resourceReviewHash(config)
                    || isAutoPiiDisabled() !== autoPiiOff
                    || store.history(review.request.recipe_id).head_revision !== review.request.revision) changed();
                },
                onTokenUsage: (meter) => {
                  settings.reportUsage(meter);
                  usage = {
                    input_tokens: (usage?.input_tokens ?? 0) + meter.input_tokens,
                    output_tokens: (usage?.output_tokens ?? 0) + meter.output_tokens,
                    total_tokens: (usage?.total_tokens ?? 0) + meter.total_tokens,
                  };
                  answered = meter.answered_model ?? answered;
                },
              });
              const details = report();
              const result = regressionObject(await plan.restore(output));
              if (regressionBytes(result) > MAX_OUTPUT_BYTES) return { ...details, error: 'The model output exceeded 32 KB.' };
              const validation_errors = [
                ...plan.fields.filter(field => !Object.hasOwn(result, field)).map(field => `Missing field ${field}`),
                ...Object.keys(result).filter(field => !plan.fields.includes(field)).map(field => `Unexpected field ${field}`),
              ];
              const simulation = { status: 'passed' as const, steps: [{
                id: review.request.step_id, phase: 'sequential' as const, status: 'passed' as const,
                mocked: false, operation: manifest.slug, input: plan.input, output: result,
              }] };
              const checks = plan.assertions.map((assertion, index) =>
                checkRecipeRegressionAssertion(assertion, simulation, index, () => {}).passed);
              return { ...details, output: regressionJson(result), checks, validation_errors };
            } catch (error) {
              check();
              return { ...report(), error: providerFailure(error) };
            }
          };
          const first = await side(plan.models[0]);
          allowEgress();
          const second = await side(plan.models[1]);
          check();
          return { sides: [first, second] };
        } finally {
          clearTimeout(timeout);
          clearInterval(watch);
          client.ws.off('close', disconnected);
          running.delete(owner);
        }
      },
    },
  };
};
