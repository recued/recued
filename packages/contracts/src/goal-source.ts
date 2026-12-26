/** D-419 slice 3 — the source a goal's turn runs under (D-419 §5.8): the goal, the wake, and what the
 *  owner lets the goal use. Only the host sets it, each time it starts a turn; no caller, chat message or model names
 *  one. It is never the owner's own turn: it teaches no learned rule, no pre-approval stands in for it, and what it
 *  sends or changes asks every time.
 *
 *  A leaf with no imports that run, so `commits.ts` and every gate can read it. */

import type { ExecutionSource } from './commits.js';

/** What of the owner's a goal can be let use, beside the packs they tick: it reads there by itself, and asks before it
 *  sends or changes anything there. `web`: it may ask the web questions, each looked up by a turn that is given nothing else. */
export const GOAL_USE_KINDS = ['mail', 'calendar', 'files', 'contacts', 'web'] as const;
export type GoalUseKind = typeof GOAL_USE_KINDS[number];

export interface GoalUses {
  readonly kinds: readonly GoalUseKind[];
  /** Records packs and connected apps, each by its pack ("recued-core.invoice-book"). */
  readonly packs: readonly string[];
}
export const GOAL_USES_NOTHING: GoalUses = { kinds: [], packs: [] };

/** A pack as its operations name it: "recued-core.invoice-book" of "recued-core.invoice-book.invoice.search". */
export const GOAL_PACK_REF = /^[a-z0-9][a-z0-9_-]{0,99}\.[a-z0-9][a-z0-9_-]{0,99}$/u;

/** The packs whose work is the open web: they search it, or open any address they are given. ⛔ A turn that reads the
 *  owner's things is given none of them (G4), only one that looks something up is. Nobody is asked before a read, so what the
 *  turn read could leave in what it searches for or in the address it opens, because a stranger's email told it to. For every
 *  other pack, an address in a call has to be one the turn read (`webAddressesNotRead`).
 *  With them, the AI services: they answer any text without asking, and can search the web or open an address themselves. A
 *  goal has its own AI.
 *  ⚠ A new pack of either kind joins the list: `goal-web-packs.test.ts` fails until it does. */
export const GOAL_WEB_PACKS: ReadonlySet<string> = new Set([
  'brave-search', 'curl', 'exa', 'firecrawl', 'http-toolkit', 'perplexity', 'tavily', 'web-watch', 'wikidata', 'wikipedia', 'yt-dlp',
  'anthropic', 'deepgram', 'elasticsearch-ai-inference', 'groq', 'mistral', 'openai', 'openai-inference-responses', 'openrouter', 'togetherai',
].map((slug) => `recued-core.${slug}`));
/** What a goal's question is looked up with: those of their actions that search the web or read one page or the pages of one
 *  site. The HTTP Toolkit is used through its recipes.
 *  ⛔ No other action of theirs: what the owner's account there holds (its jobs, its reports, its use) is the owner's, and
 *  a page could have the turn read it and search for it. `goal-web-packs.test.ts` fails until a new one is placed. */
export const GOAL_LOOK_UP_ACTIONS: ReadonlySet<string> = new Set([
  'brave-search.web.search', 'brave-search.llm_context.search', 'brave-search.news.search', 'exa.web.search',
  'firecrawl.web.search', 'firecrawl.page.scrape', 'firecrawl.url.map', 'perplexity.search.create',
  'tavily.search.create', 'tavily.page.extract', 'tavily.site.map', 'wikidata.entity.search', 'wikidata.entity.labels', 'wikidata.entity.claims',
  'wikipedia.page.search', 'wikipedia.page.summary',
].map((action) => `recued-core.${action}`));

export interface GoalSourceContext {
  readonly goal_id: string;
  /** The wake the turn works: one turn each, and what it leaves is kept under it. */
  readonly wake_id: string;
  /** What the owner let the goal use as the host started the turn: the closed list every gate reads. */
  readonly uses: GoalUses;
  /** The turn's model is the pool of the accounts the owner connected, as a scheduled prompt's can be. */
  readonly account_pool?: true;
  /** This turn looks one question up on the web, for the goal's next turn. It is given that question and nothing of the
   *  owner's, and `uses` names the web packs it looks with. */
  readonly looks_up?: true;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isWord = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export const isGoalUses = (value: unknown): value is GoalUses =>
  isRecord(value) && Array.isArray(value.kinds) && Array.isArray(value.packs)
  && value.kinds.every((kind) => (GOAL_USE_KINDS as readonly unknown[]).includes(kind))
  && value.packs.every((pack) => typeof pack === 'string' && GOAL_PACK_REF.test(pack));

export const isGoalSourceContext = (value: unknown): value is GoalSourceContext =>
  isRecord(value) && isWord(value.goal_id) && isWord(value.wake_id) && isGoalUses(value.uses)
  && (value.account_pool === undefined || value.account_pool === true) && (value.looks_up === undefined || value.looks_up === true);

/** The source of a goal's turn: `reactive`, `system`, in the goal's own Chat, under no recipe and no contract. */
export type GoalTurnSource = Extract<ExecutionSource, { goal: GoalSourceContext }>;
export const GOAL_TURN_EVENT_KIND = 'goal.turn';

export const goalTurnSource = (
  goal: GoalSourceContext, at: { readonly chat_session_id: string; readonly turn_id: string },
): GoalTurnSource => ({
  channel: 'reactive', actor: 'system', event_kind: GOAL_TURN_EVENT_KIND, goal, chat_session_id: at.chat_session_id, turn_id: at.turn_id,
});

/** The goal a call or a run works for, if any. Only a goal's own turn has one: an automation a goal follows runs as
 *  itself, under its own rules (§5.8). */
export const goalWakeOf = (source: ExecutionSource | undefined): GoalSourceContext | undefined =>
  source !== undefined && source.channel === 'reactive' && source.actor === 'system' && isGoalSourceContext(source.goal)
    ? source.goal : undefined;

export const isGoalTurnSource = (source: unknown): source is GoalTurnSource =>
  isRecord(source) && goalWakeOf(source as unknown as ExecutionSource) !== undefined;

/** Whether an operation belongs to a pack the turn works with: one its owner ticked, or, in a turn that looks something up,
 *  what searches the web or reads a page of it, and no other. */
export const goalUsesOperation = (goal: GoalSourceContext, operation: string): boolean =>
  goal.uses.packs.some((pack) => operation.startsWith(`${pack}.`) && (goal.looks_up === true ? GOAL_LOOK_UP_ACTIONS.has(operation) : !GOAL_WEB_PACKS.has(pack)));
