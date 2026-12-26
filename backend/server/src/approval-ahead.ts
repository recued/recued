/** D-420 §10 (Q2), amending D-402 §7.6 — "Always, for this recipe", asked before anyone has run it.
 *
 *  A key's first run of every recipe that changes something is held for the owner's answer (D-402 §7.4), and any change
 *  to the recipe asks again. For a shop's five people that is forty questions, then forty more after an update. The same
 *  question is asked here without a run, by the rule a run is held by (`planRunQuestion`), in two places:
 *
 *  1. **A contract's page** (`list`, `allow`): the recipes turned on for it that would ask before their first run. The
 *     owner allows the ones they choose, together.
 *  2. **One ask after an update** (`before`, `after`): everyone who ran a recipe of it without asking, and what it does
 *     now, with what is new. "Keep letting them run" gives each the same permission for the new version; "Ask me again"
 *     ends the old one. Until it is answered nothing is allowed: each run of a changed recipe is held as before.
 *
 *  Only a caller with a contract: an app or a person by their key. The owner's own chats ask in the conversation, where
 *  the owner is.
 *
 *  ⛔ Nothing here widens what "Always" covers. It writes the row the question's own answer writes, for the recipe
 *  version, the recipes it runs and the browsers that were read (`review_id`), and never one that changed since. */
import { createHash } from 'node:crypto';

import {
  isContractActive,
  isKeyAuthorityContract,
  isRecipeGrantEntry,
  keyToolNameForGrantEntry,
  OWNER_CONTRACT_ID,
  RpcError,
  RUN_QUESTION_ALWAYS,
  RUN_QUESTION_ASK_KIND,
  runQuestionLine,
  samePreapprovalBrowsers,
  samePreapprovalCaller,
  samePreapprovalNested,
  UPDATE_APPROVALS_ASK_AGAIN,
  UPDATE_APPROVALS_ASK_KIND,
  UPDATE_APPROVALS_KEEP,
  updateApprovalsOptions,
  updateApprovalsText,
  updateApprovalsTitle,
  type ApprovalsAhead,
  type CallerPreapprovalRow,
  type ExecutionSource,
  type McpInboundTokenRecord,
  type PreapprovalCaller,
  type RecipeDefinition,
  type RunQuestionHold,
  type UpdatedApproval,
} from '@recued/contracts';
import { ASK_MESSAGE_ROOM } from '@recued/gateway';
import type { NotificationBlock } from '@recued/notification';
import type { AuditLogStore, CheckpointStore } from '@recued/storage';

import { questionBrowsers } from './browser-step-check.js';
import { RECIPE_STILL_ASKS_SAID } from './recipe-asks-owner.js';
import { recipeGrantKeyFor } from './recipe-grant-identity.js';
import type { RecipeStore } from './recipe-store.js';
import { nestedRunRefusal, planRunQuestion, type RunQuestionPlanInput } from './run-question.js';
import type { StopAllowingBy } from './stop-allowing.js';
import type { ContractDefinitionStore } from './storage/contract-definition-store.js';
import type { ContractGrantEntryStore } from './storage/contract-grant-entry-store.js';
import type { TriggerPreapprovalStore } from './storage/trigger-preapproval-store.js';
import { triggerPreapprovalRecipeSha256 } from './trigger-preapproval-rpc.js';

export interface ApprovalAheadDeps {
  readonly recipes: Pick<RecipeStore, 'get' | 'getStored'>;
  readonly store: Pick<TriggerPreapprovalStore, 'listCallers' | 'grantCaller' | 'onChange'>;
  readonly definitions: Pick<ContractDefinitionStore, 'get'>;
  readonly grants: Pick<ContractGrantEntryStore, 'get' | 'listForContract'>;
  /** Every key there is: whose name a caller has, and what it may call now. */
  readonly keys: () => ReadonlyArray<McpInboundTokenRecord>;
  /** What a run reads a recipe's steps against. */
  readonly reading: () => Pick<RunQuestionPlanInput, 'lookups' | 'opDeps'>;
  /** The owner's data a recipe's steps need and this caller's contract leaves off (D-402 ruling 20). */
  readonly switchesOff: (recipe: RecipeDefinition, source: ExecutionSource) => readonly string[];
  /** The settings a caller's run of a recipe takes: its main dish's (D-319). */
  readonly settingsOf: (recipe_id: string) => Readonly<Record<string, unknown>>;
  readonly listBrowsers: () => ReadonlyArray<{ readonly browser_id: string; readonly name: string }>;
  readonly block: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'listOpenAsks' | 'submitAnswer' | 'registerAskHandler'>;
  readonly checkpoints: Pick<CheckpointStore, 'get'>;
  /** "Stop allowing", which "Ask me again" and turning a recipe off end a permission with (`stop-allowing.ts`). */
  readonly stop: (input: { readonly caller: PreapprovalCaller; readonly recipe_id: string; readonly by: StopAllowingBy }) => unknown;
  readonly auditLog?: Pick<AuditLogStore, 'logActivity'>;
  /** The owner's pause (D-188): no waiting run is let go while it holds. */
  readonly isPaused?: () => boolean;
  readonly now?: () => number;
}

/** A standing "Always" that covers the recipe as it is now, with the recipe it was given for. Read before an update. */
export interface StandingApproval {
  readonly row: CallerPreapprovalRow;
  readonly recipe: RecipeDefinition;
  readonly nested: Readonly<Record<string, RecipeDefinition>>;
}

/** Every standing "Always" of an app or a person that covers its recipe now. Pure reads, so a start can take it before the
 *  packs Recued brings are updated, when nothing else is composed. */
export const standingApprovals = (
  store: Pick<TriggerPreapprovalStore, 'listCallers'>, recipeOf: (recipe_id: string) => RecipeDefinition | null | undefined,
): StandingApproval[] => store.listCallers().flatMap((row) => {
  if (row.caller.kind !== 'ai_app' || row.run_id !== undefined || row.revoked_at !== undefined) return [];
  const at = (recipe_id: string, sha256: string): RecipeDefinition | undefined => {
    const recipe = recipeOf(recipe_id) ?? undefined;
    return recipe !== undefined && triggerPreapprovalRecipeSha256(recipe) === sha256 ? recipe : undefined;
  };
  const recipe = at(row.recipe_id, row.recipe_sha256);
  const nested = Object.entries(row.nested ?? {}).map(([recipe_id, sha256]) => [recipe_id, at(recipe_id, sha256)] as const);
  return recipe === undefined || nested.some(([, inner]) => inner === undefined) ? []
    : [{ row, recipe, nested: Object.fromEntries(nested) as Record<string, RecipeDefinition> }];
});

/** One permission an update ended, as the ask keeps it. */
interface Lapsed {
  readonly row_id: string;
  readonly contract_id: string;
  readonly recipe_id: string;
  readonly review_id: string;
}
interface UpdateAsk {
  readonly updated: readonly string[];
  readonly lapsed: readonly Lapsed[];
  /** What each recipe did in the version the owner allowed, by its lines. None for one that could not be read in full:
   *  then nothing is said to be new. */
  readonly did: Readonly<Record<string, readonly string[]>>;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
/** An ask's payload read back; what it cannot read, nobody is asked about. */
const readUpdateAsk = (payload: Record<string, unknown>): UpdateAsk => ({
  updated: Array.isArray(payload.updated) ? payload.updated.filter(isText) : [],
  lapsed: (Array.isArray(payload.lapsed) ? payload.lapsed : []).flatMap((entry: Partial<Lapsed> | null) =>
    (isText(entry?.row_id) && isText(entry.contract_id) && isText(entry.recipe_id) && isText(entry.review_id)
      ? [{ row_id: entry.row_id, contract_id: entry.contract_id, recipe_id: entry.recipe_id, review_id: entry.review_id }] : [])),
  did: Object.fromEntries(Object.entries((payload.did ?? {}) as Record<string, unknown>)
    .map(([recipe_id, lines]) => [recipe_id, Array.isArray(lines) ? lines.filter(isText) : []])),
});

/** What exactly the owner reads: the versions, the browsers, and what the question says, but not who asks. */
const reviewOf = (hold: RunQuestionHold): string => {
  const { asked_by: _who, ...said } = hold.question;
  return createHash('sha256').update(JSON.stringify([hold.recipe_sha256, hold.nested ?? null, hold.browsers ?? null, said])).digest('hex');
};

const contractOf = (row: CallerPreapprovalRow): string => (row.caller.kind === 'ai_app' ? row.caller.contract_id : '');

export const createApprovalAhead = (deps: ApprovalAheadDeps) => {
  const now = (): number => deps.now?.() ?? Date.now();
  /** As the MCP door sources a key's run (`buildMcpExecutionSource`): any key but the owner's own reads the same. */
  const sourceOf = (contract_id: string): ExecutionSource =>
    ({ channel: 'mcp', actor: 'contracted_user', agent_id: 'ahead', tool_call_id: 'ahead', mcp_token_id: 'ahead', contract_id });
  const isLive = (contract_id: string): boolean => {
    const definition = deps.definitions.get(contract_id);
    return definition !== null && isContractActive(definition, now());
  };

  /** One reading of the stores, which every question of a list is planned against. */
  const read = () => {
    const rows = deps.store.listCallers(), keys = deps.keys().filter((key) => key.revoked_at === null);
    const { lookups, opDeps } = deps.reading();
    const keyOf = (contract_id: string): McpInboundTokenRecord | undefined => keys.find((key) => key.contract_id === contract_id);
    const nameOf = (contract_id: string): string =>
      keyOf(contract_id)?.label.trim() || deps.definitions.get(contract_id)?.display_name?.trim() || 'this app';
    /** The question a contract's first run of a recipe would be held on, or undefined: it would not ask. `was`: as it was
     *  before an update, with the recipes it ran then, whatever stands for it. */
    const holdOf = (contract_id: string, recipe: RecipeDefinition, was?: StandingApproval): RunQuestionHold | undefined => {
      const input: RunQuestionPlanInput = {
        recipe, recipe_sha256: triggerPreapprovalRecipeSha256(recipe), caller: { kind: 'ai_app', contract_id },
        ...questionBrowsers(recipe, deps.settingsOf(recipe.recipe_id), deps.listBrowsers),
        installed: true, pack_slug: deps.recipes.getStored(recipe.recipe_id)?.pack_slug ?? null, not_fresh: false,
        source: sourceOf(contract_id),
        lookups: was === undefined ? lookups : { ...lookups, recipeOf: (id) => was.nested[id] ?? lookups.recipeOf?.(id) },
        opDeps, store: { listCallers: () => (was === undefined ? rows : []) },
        browserSwitchOn: false, appName: nameOf(contract_id),
      };
      return nestedRunRefusal(input) === undefined ? planRunQuestion(input) : undefined;
    };
    /** What is left to ask of a permission an update ended. Nothing once it was stopped, its key is off or may no longer run
     *  the recipe, the recipe is gone or asks nothing, or the owner has allowed this version since. */
    const leftToAsk = ({ row_id, contract_id, recipe_id }: Pick<Lapsed, 'row_id' | 'contract_id' | 'recipe_id'>): RunQuestionHold | undefined => {
      const row = rows.find((one) => one.id === row_id), recipe = deps.recipes.get(recipe_id);
      if (row === undefined || row.revoked_at !== undefined || recipe === null || !isLive(contract_id)) return undefined;
      const entry = recipeGrantKeyFor(deps.recipes, recipe_id, recipe), tool = entry === undefined ? undefined : keyToolNameForGrantEntry(entry);
      return tool !== undefined && keys.some((key) => key.contract_id === contract_id && key.grants[tool] === true)
        ? holdOf(contract_id, recipe) : undefined;
    };
    /** What a recipe did as the owner allowed it, by its lines; undefined when a step of it cannot be read. */
    const didOf = (was: StandingApproval): readonly string[] | undefined => {
      const question = holdOf(contractOf(was.row), was.recipe, was)?.question;
      return question === undefined || question.still.some(({ reason }) => reason === RECIPE_STILL_ASKS_SAID.unread) ? undefined
        : question.covers.map(runQuestionLine);
    };
    return { nameOf, holdOf, leftToAsk, didOf };
  };

  type Given = ReadonlyArray<{ readonly contract_id: string; readonly recipe_id: string; readonly hold: RunQuestionHold }>;
  /** A run already held on a question the owner has now answered goes on, answered the same. While paused no run starts, so
   *  its question stays open for after Resume. */
  const letWaitingRunsGo = async (given: Given): Promise<void> => {
    if (deps.isPaused?.() === true) return;
    for (const ask of await deps.block.listOpenAsks()) {
      if (ask.handler_kind !== RUN_QUESTION_ASK_KIND || !isText(ask.handler_payload.checkpoint_id)) continue;
      // One ask gathers runs of one recipe version for one caller, so its first speaks for them all.
      const checkpoint = await deps.checkpoints.get(ask.handler_payload.checkpoint_id), held = checkpoint?.run_question;
      if (held !== undefined && given.some(({ recipe_id, hold }) => recipe_id === checkpoint!.recipe_id
        && hold.recipe_sha256 === held.recipe_sha256 && samePreapprovalCaller(hold.caller, held.caller)
        && samePreapprovalBrowsers(hold.browsers, held.browsers) && samePreapprovalNested(hold.nested, held.nested))) {
        await deps.block.submitAnswer({ ask_id: ask.ask_id, option: RUN_QUESTION_ALWAYS, via: 'ui' });
      }
    }
  };
  /** Gives each the standing permission the question's own answer gives, then lets the runs waiting for it go on. */
  const give = (given: Given, by: 'contract_page' | 'after_update', target: string): void => {
    if (given.length === 0) return;
    const at = now();
    for (const { recipe_id, hold } of given) {
      deps.store.grantCaller({ caller: hold.caller, recipe_id, recipe_sha256: hold.recipe_sha256, now: at,
        ...(hold.browsers !== undefined ? { browsers: hold.browsers } : {}), ...(hold.nested !== undefined ? { nested: hold.nested } : {}) });
    }
    void deps.auditLog?.logActivity({ activity_id: `allowed_ahead_${String(at)}_${Math.random().toString(36).slice(2, 8)}`, timestamp: at,
      action: 'allowed_ahead', target, detail: JSON.stringify({ by, recipes: given.map(({ contract_id, recipe_id, hold }) =>
        ({ contract_id, recipe_id, recipe_sha256: hold.recipe_sha256 })) }) }).catch(() => undefined);
    void letWaitingRunsGo(given).catch((error: unknown) => { console.warn('[approval-ahead] a waiting run could not be let go', error); });
  };

  // ── a contract's page ─────────────────────────────────────────────────
  /** The recipes turned on for a contract whose key takes its tools from it (D-327). */
  const turnedOn = (contract_id: string): RecipeDefinition[] => {
    if (!isLive(contract_id)) throw new RpcError('not_found', 'This contract is not there any more, or it has ended.', 404);
    if (!isKeyAuthorityContract(deps.definitions.get(contract_id))) return [];
    return deps.grants.listForContract(contract_id).flatMap(({ entry_key, granted }) => {
      if (!granted || !isRecipeGrantEntry(entry_key)) return [];
      const recipe = deps.recipes.get(entry_key.slice(entry_key.indexOf('/') + 1));
      return recipe !== null && recipeGrantKeyFor(deps.recipes, recipe.recipe_id, recipe) === entry_key ? [recipe] : [];
    });
  };

  const list = (contract_id: string): ApprovalsAhead => {
    const recipes = turnedOn(contract_id), { nameOf, holdOf } = read();
    return { name: nameOf(contract_id), recipes: recipes.flatMap((recipe) => {
      const hold = holdOf(contract_id, recipe);
      if (hold === undefined) return [];
      // A yes turns no switch on, so what is off is said beside the question and is no part of what was read.
      const off = deps.switchesOff(recipe, sourceOf(contract_id));
      return [{ recipe_id: recipe.recipe_id, question: { ...hold.question, ...(off.length > 0 ? { switches_off: off } : {}) }, review_id: reviewOf(hold) }];
    }).sort((a, b) => a.question.recipe_name.localeCompare(b.question.recipe_name)) };
  };

  const allow = (contract_id: string, chosen: ReadonlyArray<{ readonly recipe_id: string; readonly review_id: string }>): string[] => {
    const on = new Map(turnedOn(contract_id).map((recipe) => [recipe.recipe_id, recipe] as const)), { holdOf } = read();
    const changed = (what: string): RpcError => new RpcError('review_stale', `${what} Look at the list again.`, 409);
    // Every one is checked before the first is given.
    const given = chosen.flatMap(({ recipe_id, review_id }) => {
      const recipe = on.get(recipe_id);
      if (recipe === undefined) throw changed('One of these recipes is not turned on for this contract any more.');
      const hold = holdOf(contract_id, recipe);
      if (hold !== undefined && reviewOf(hold) !== review_id) throw changed(`“${hold.question.recipe_name}” has changed since you read it.`);
      return hold === undefined ? [] : [{ contract_id, recipe_id, hold }];
    });
    give(given, 'contract_page', contract_id);
    return given.map(({ recipe_id }) => recipe_id);
  };

  // ── after an update ───────────────────────────────────────────────────
  // An update and a change on a page each read the open ask, then act on it: one at a time. ⛔ Never the answer, which runs
  // under the ask's own lock: waiting here for a turn that is withdrawing that ask would stop both.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = (work: () => Promise<void>): Promise<void> => {
    const done = turn.then(work);
    turn = done.catch(() => undefined);
    return done;
  };
  const openAsk = async (): Promise<(UpdateAsk & { readonly ask_id: string }) | undefined> => {
    const ask = (await deps.block.listOpenAsks()).find((one) => one.handler_kind === UPDATE_APPROVALS_ASK_KIND);
    return ask === undefined ? undefined : { ask_id: ask.ask_id, ...readUpdateAsk(ask.handler_payload) };
  };

  const raise = async (about: UpdateAsk): Promise<void> => {
    const { nameOf, leftToAsk } = read();
    const recipes = new Map<string, { question: RunQuestionHold['question']; who: string[]; added: string[] }>();
    const lapsed = about.lapsed.flatMap((entry) => {
      const hold = leftToAsk(entry);
      if (hold === undefined) return [];
      const did = about.did[entry.recipe_id];
      const recipe = recipes.get(entry.recipe_id) ?? { question: hold.question, who: [],
        added: did === undefined ? [] : hold.question.covers.map(runQuestionLine).filter((line) => !did.includes(line)) };
      recipe.who.push(nameOf(entry.contract_id));
      recipes.set(entry.recipe_id, recipe);
      return [{ ...entry, review_id: reviewOf(hold) }];
    });
    if (lapsed.length === 0) return;
    const said: UpdatedApproval[] = [...recipes.values()].map((recipe) => ({ ...recipe, who: recipe.who.sort((a, b) => a.localeCompare(b)) }))
      .sort((a, b) => a.question.recipe_name.localeCompare(b.question.recipe_name));
    const title = updateApprovalsTitle(about.updated, said);
    await deps.block.ask(
      { title, text: updateApprovalsText(about.updated, said),
        plain: { title, text: updateApprovalsText(about.updated, said, ASK_MESSAGE_ROOM - title.length - 2) } },
      updateApprovalsOptions(said.length),
      { kind: UPDATE_APPROVALS_ASK_KIND, payload: { updated: about.updated, lapsed,
        did: Object.fromEntries(Object.entries(about.did).filter(([recipe_id]) => recipes.has(recipe_id))) } },
    );
  };

  /** The question goes once nothing it asks is left: the owner answered it on a contract's page or run by run, or went back to
   *  the version they had allowed. */
  const withdrawIfSettled = async ({ leftToAsk }: ReturnType<typeof read>, open: Awaited<ReturnType<typeof openAsk>>): Promise<void> => {
    if (open !== undefined && open.lapsed.every((entry) => leftToAsk(entry) === undefined)) await deps.block.cancelAsk(open.ask_id);
  };

  const standNow = (): StandingApproval[] => standingApprovals(deps.store, (id) => deps.recipes.get(id));
  const didBefore = (before: readonly StandingApproval[], { didOf }: ReturnType<typeof read>): Record<string, readonly string[]> => {
    const did: Record<string, readonly string[]> = {}, seen = new Set<string>();
    for (const was of before) {
      if (seen.has(was.row.recipe_id)) continue;
      seen.add(was.row.recipe_id);
      const lines = didOf(was);
      if (lines !== undefined) did[was.row.recipe_id] = lines;
    }
    return did;
  };
  /** Asks once about every permission of `before` that an update ended, together with what a question still open asks.
   *  `did`: what each recipe did before it, read before it when that could be done. */
  const after = (before: readonly StandingApproval[], updated: string, did?: ReturnType<typeof didBefore>): Promise<void> => inTurn(async () => {
    const seen = read(), open = await openAsk();
    // Ended by the update: the recipe is not what it was given for any more. A person holds one per browser setting, and is
    // asked about once.
    const standing = new Set(standNow().map(({ row }) => row.id)), key = (one: Pick<Lapsed, 'contract_id' | 'recipe_id'>) => `${one.contract_id}|${one.recipe_id}`;
    const lapsed = before.filter(({ row }) => !standing.has(row.id));
    const ended = [...new Map(lapsed.map(({ row }) => ({ row_id: row.id, contract_id: contractOf(row), recipe_id: row.recipe_id, review_id: '' }))
      .filter((entry) => seen.leftToAsk(entry) !== undefined).map((entry) => [key(entry), entry] as const)).values()];
    const again = new Set(ended.map(key)), waiting = (open?.lapsed ?? []).filter((entry) => !again.has(key(entry)));
    const asksOther = waiting.some((entry) => { const hold = seen.leftToAsk(entry); return hold !== undefined && reviewOf(hold) !== entry.review_id; });
    if (ended.length === 0 && !asksOther) return withdrawIfSettled(seen, open);
    if (open !== undefined) await deps.block.cancelAsk(open.ask_id);
    // For a recipe the open question is about, "new" stays measured from the version it was first asked about.
    const asked = new Set(open?.lapsed.map(({ recipe_id }) => recipe_id));
    await raise({ updated: [...new Set([...(open?.updated ?? []), updated])], lapsed: [...waiting, ...ended],
      did: { ...Object.fromEntries(Object.entries(did ?? didBefore(lapsed, seen)).filter(([recipe_id]) => !asked.has(recipe_id))), ...open?.did } });
  });

  // A page allowing ten recipes changes ten rows: looked at once.
  let settling = false;
  const settle = async (): Promise<void> => {
    if (settling) return;
    settling = true;
    await inTurn(async () => {
      settling = false;
      const open = await openAsk();
      if (open !== undefined) await withdrawIfSettled(read(), open);
    });
  };

  const answered = (payload: Record<string, unknown>, option: string): void => {
    const { lapsed, updated } = readUpdateAsk(payload), { leftToAsk } = read();
    const asked = lapsed.flatMap((entry) => { const hold = leftToAsk(entry); return hold === undefined ? [] : [{ ...entry, hold }]; });
    if (option === UPDATE_APPROVALS_KEEP) {
      // One that changed since it was asked about is not what the owner read: it asks at its next run.
      give(asked.filter(({ hold, review_id }) => reviewOf(hold) === review_id), 'after_update', updated.join(', '));
    } else if (option === UPDATE_APPROVALS_ASK_AGAIN) {
      for (const { contract_id, recipe_id } of asked) deps.stop({ caller: { kind: 'ai_app', contract_id }, recipe_id, by: 'after_update' });
    }
  };

  /** A recipe turned off for a contract keeps no permission to come back to: turned on again, it asks first. Cleared
   *  (`null`) is off only where the contract's rows are all its key has (D-327). The owner's own contract is their chats'. */
  const turnedOff = (contract_id: string, entry_key: string, granted: boolean | null): void => {
    if (granted === true || !isRecipeGrantEntry(entry_key) || (granted === null && !isKeyAuthorityContract(deps.definitions.get(contract_id)))) return;
    const recipe_id = entry_key.slice(entry_key.indexOf('/') + 1);
    const caller: PreapprovalCaller = contract_id === OWNER_CONTRACT_ID ? { kind: 'owner_chat' } : { kind: 'ai_app', contract_id };
    if (deps.store.listCallers().some((row) => row.revoked_at === undefined && row.recipe_id === recipe_id && samePreapprovalCaller(row.caller, caller))) {
      deps.stop({ caller, recipe_id, by: 'recipe_off' });
    }
  };
  /** The switches these permissions rest on, where they are on. An update can turn one off: its pack is shared with fewer. */
  const switchesOn = (standing: readonly StandingApproval[]) => standing.flatMap(({ row, recipe }) => {
    const contract_id = contractOf(row), entry_key = recipeGrantKeyFor(deps.recipes, row.recipe_id, recipe);
    return entry_key !== undefined && deps.grants.get(contract_id, entry_key) === true ? [{ contract_id, entry_key }] : [];
  });

  const cannotAsk = (error: unknown): void => { console.warn('[approval-ahead] the question after an update could not be asked; each changed recipe asks at its next run', error); };
  return {
    list,
    allow,
    after,
    /** Makes an update, then asks about the permissions it ended. ⛔ The question is never the update's problem. */
    around: async <T>(update: () => Promise<T>, updated: () => string): Promise<T> => {
      let before: StandingApproval[] = [], on: ReturnType<typeof switchesOn> = [], did: ReturnType<typeof didBefore> | undefined;
      // Read before it: an update may change the pack actions the old version called, and it could not be read after.
      try { before = standNow(); on = switchesOn(before); did = before.length === 0 ? {} : didBefore(before, read()); } catch (error) { cannotAsk(error); }
      try { return await update(); } finally {
        try {
          for (const { contract_id, entry_key } of on) if (deps.grants.get(contract_id, entry_key) !== true) turnedOff(contract_id, entry_key, null);
        } catch (error) { cannotAsk(error); }
        void after(before, updated(), did).catch(cannotAsk);
      }
    },
    turnedOff,
    /** Once at boot, before the answers a stop left behind are taken up again. */
    register: (): void => {
      deps.block.registerAskHandler(UPDATE_APPROVALS_ASK_KIND, async (payload, answer) => { answered(payload, answer.option); });
      deps.store.onChange(({ change, holder }) => { if (holder === 'caller' && change !== 'used') void settle().catch(cannotAsk); });
    },
  };
};
export type ApprovalAhead = ReturnType<typeof createApprovalAhead>;
