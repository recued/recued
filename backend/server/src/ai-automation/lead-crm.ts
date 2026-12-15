/** D-410 part 5b, step 2 — a lead made in the owner's CRM, on the owner's answer (§7.3; §12, 5b).
 *
 *  The create runs as the owner's own action, as an approved create plan's run does (`work-entity-create-plan-wiring.ts`):
 *  a run of the owner's from the app, through the gate, its access check and its audit, on the connection the owner's
 *  runs of that pack use. Their answer was the ask, so an op the owner's own runs make without asking goes ahead; one
 *  set to ask every time, by its pack or by the owner, asks once more at the gate, and only the owner lowers it (§3.4, 7).
 *
 *  ⛔ NEVER TWICE. A CRM's create is not idempotent: each call makes a record. Each attempt has its own run id, and an
 *  attempt whose run exists already is never sent again: what its run left says how it stands, and a run whose outcome
 *  is not known is `unknown`, never sent again. ⛔ A write whose end was not seen (a server error after it was sent, a
 *  dropped connection, a timeout, an answer that cannot be read: `ACTION_DELIVERY_UNCERTAIN`) is `unknown` though its
 *  anchor says `failed`: the CRM may have made the record, and "not made" would have the owner make a second.
 *
 *  ⛔ A CUSTOMER'S WORDS ARE NEVER A TEMPLATE. A lead's name and description come from mail, so each argument rides in
 *  the run's settings and its step names it by a whole reference, which the step runner resolves to the value as it
 *  is: a `{{…}}` in an email stays text, and is sent as text. That holds only because a catalog op's args are values
 *  at dispatch too (`mergeManifestStepInput`, `packages/ingredients/src/dispatch.ts`): the executor resolved them a
 *  second time, against the run's own stores, until this step's test found it. */
import type { AiAutomationLeadCrmRead, ExecutionSource, RecipeDefinition, RunAnchorStatus } from '@recued/contracts';
import type { ExecuteRequest, ExecuteResponse, InternalExecuteOverrides } from '../types.js';

/** Who runs it: the owner, who answered the lead's ask, from the app; the token names the ask in the audit. */
export const AI_AUTOMATION_LEAD_SOURCE: ExecutionSource = {
  channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: 'ai-automation-lead',
};

/** Why a create or a read did not do what it was for: what the owner can act on, by the run's error code, else the
 *  run's own words. The CRM's connection never carries the CRM's own reason (its body is not kept), so a refusal is
 *  told only as one. */
export type AiAutomationLeadCrmWhy =
  /** The CRM's pack is not installed (`pack_not_installed`). */
  | { readonly kind: 'not_installed' }
  /** The CRM refused the connection's sign-in (`OAUTH_EXPIRED`: a 401 or 403). */
  | { readonly kind: 'sign_in' }
  /** The CRM asked Recued to slow down (`API_RATE_LIMITED`). */
  | { readonly kind: 'busy' }
  /** A create the CRM answered with an error (`NETWORK_ERROR`: on a write, only an answered error status is one;
   *  `API_NOT_FOUND`, its 404). */
  | { readonly kind: 'refused' }
  /** A read the CRM did not answer, or answered with an error (`NETWORK_ERROR`, `STEP_TIMEOUT`; `API_NOT_FOUND`, a 404
   *  its CRM does not answer for a record gone). */
  | { readonly kind: 'unreachable' }
  /** A read the CRM answered without saying whether the record is there (`AiAutomationLeadCrmRead.found`). */
  | { readonly kind: 'unclear' }
  /** A read the gate holds for the owner's yes. */
  | { readonly kind: 'held' }
  /** Anything else, in the run's own words, cut at a word. */
  | { readonly kind: 'other'; readonly said: string };

/** What a create came to. */
export type AiAutomationLeadCrmOutcome =
  /** Made: the record's id, when what the CRM returned holds one. */
  | { readonly kind: 'created'; readonly run_id: string; readonly id?: string }
  /** The gate holds it for the owner's yes. */
  | { readonly kind: 'held'; readonly run_id: string }
  /** Not made, and why. */
  | { readonly kind: 'failed'; readonly why: AiAutomationLeadCrmWhy }
  /** Sent, and whether it was made is not known: it is never sent again. */
  | { readonly kind: 'unknown'; readonly run_id: string };

/** What reading a lead back came to. */
export type AiAutomationLeadCrmReading =
  | { readonly kind: 'there' }
  | { readonly kind: 'gone' }
  | { readonly kind: 'failed'; readonly why: AiAutomationLeadCrmWhy };

/** Where a run sent before stands, from its anchor. */
export type AiAutomationLeadRunStatus = 'waiting' | 'done' | 'failed' | 'unknown' | 'none';

export interface AiAutomationLeadCrmRunner {
  /** Make a lead, once per `run_id`. */
  create(input: {
    readonly run_id: string;
    readonly op: string;
    /** The op's pack (`AiAutomationLeadCrm.pack`). */
    readonly pack: string;
    readonly args: Readonly<Record<string, unknown>>;
    readonly created_id: (value: unknown) => string | undefined;
  }): Promise<AiAutomationLeadCrmOutcome>;
  /** Read the lead with this id back, fresh, as its CRM declares its read. */
  read(input: {
    /** The read's pack (`AiAutomationLeadCrm.pack`). */
    readonly pack: string;
    readonly read: AiAutomationLeadCrmRead;
    readonly id: string;
  }): Promise<AiAutomationLeadCrmReading>;
  /** Where a run sent before stands. */
  status(run_id: string): Promise<AiAutomationLeadRunStatus>;
}

export interface AiAutomationLeadCrmRunnerDeps {
  /** A run, as `handleExecute` makes it, with the internal run id. */
  readonly execute: (request: ExecuteRequest, internal: InternalExecuteOverrides) => Promise<ExecuteResponse>;
  /** A run's anchor (`auditLog.get`): null when no run of that id began. Its errors say a write's end was not seen. */
  readonly anchor: (run_id: string) => Promise<{
    readonly commit_status: RunAnchorStatus | string;
    readonly errors?: readonly { readonly code?: unknown }[];
  } | null>;
  /** Waits this long, before a read its CRM may answer as gone while a new record settles is read again
   *  (`AiAutomationLeadCrmRead.gone_settles_ms`). A timer unless given. */
  readonly wait?: (ms: number) => Promise<void>;
}

const waitMs = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The step every one-op run is, and the step its output shows. */
const STEP = 'op';
/** A write sent whose end the run did not see: the record may be made. A step that timed out may have sent it too. */
const UNCERTAIN_CODES: ReadonlySet<string> = new Set(['ACTION_DELIVERY_UNCERTAIN', 'STEP_TIMEOUT']);
const REASON_MAX = 300;

/** A run of one pack op, each argument in a setting of its own and named by a whole reference. */
export const aiAutomationLeadOpRun = (input: {
  readonly name: string;
  readonly op: string;
  /** The op's pack: one not installed is refused as such (`pack_not_installed`), never as an op it could not resolve. */
  readonly pack?: string;
  readonly args: Readonly<Record<string, unknown>>;
  /** A read that decides a write reads fresh, never from a step's cache. */
  readonly fresh?: boolean;
}): { readonly recipe: RecipeDefinition; readonly config: Record<string, unknown> } => {
  const keys = Object.keys(input.args);
  return {
    recipe: {
      recipe_id: 'ai-automation-lead',
      version: 1,
      ttl: 0,
      metadata: {
        name: input.name,
        description: 'An AI automation\'s lead, in the owner\'s CRM, on the owner\'s answer — kernel, never installed.',
        author: 'recued',
        supported_platforms: [],
        tags: ['kernel', 'ai-automation'],
      },
      variables: Object.fromEntries(keys.map((_key, index) => [`a${String(index)}`, null])),
      ...(input.pack !== undefined ? { depends_on: [input.pack] } : {}),
      prefetch_steps: [],
      steps: [{
        id: STEP,
        op: input.op,
        args: Object.fromEntries(keys.map((key, index) => [key, `{{config.a${String(index)}}}`])),
        ...(input.fresh === true ? { cache: 'fresh' } : {}),
      }],
      output: { render: [{ type: 'summary', source: `step.${STEP}` }] },
    } as unknown as RecipeDefinition,
    config: Object.fromEntries(keys.map((key, index) => [`a${String(index)}`, input.args[key]])),
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The errors a run reported: its own, then its step's. */
const errorsOf = (response: ExecuteResponse): Array<Record<string, unknown>> => [
  ...response.errors.filter(isRecord),
  ...response.steps.filter((step) => step.id === STEP).map((step) => step.error).filter(isRecord),
];

/** A run's own words, cut at a word: what it said, or its first `REASON_MAX` characters and "…". */
export const aiAutomationLeadSaid = (said: string): string => {
  const text = said.trim().replace(/\s+/gu, ' ');
  if (text.length <= REASON_MAX) return text;
  const cut = text.slice(0, REASON_MAX);
  const space = cut.lastIndexOf(' ');
  return `${(space > REASON_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:(—-]+$/u, '')}…`;
};

/** Why, from the codes a run or its throw carried, and its words for anything else. */
const whyOf = (codes: readonly unknown[], said: string | undefined, side: 'create' | 'read'): AiAutomationLeadCrmWhy => {
  const has = (code: string): boolean => codes.includes(code);
  if (has('pack_not_installed')) return { kind: 'not_installed' };
  if (has('OAUTH_EXPIRED')) return { kind: 'sign_in' };
  if (has('API_RATE_LIMITED')) return { kind: 'busy' };
  // A 404 is an answer too, in the adapter's words: told as one, like any error the CRM answered with.
  if (side === 'create' && (has('NETWORK_ERROR') || has('API_NOT_FOUND'))) return { kind: 'refused' };
  if (side === 'read' && (has('NETWORK_ERROR') || has('STEP_TIMEOUT') || has('API_NOT_FOUND'))) return { kind: 'unreachable' };
  return { kind: 'other', said: aiAutomationLeadSaid(said !== undefined && said.trim() !== '' ? said : 'it did not finish') };
};

/** Why a run did not do what it was for. */
const whyOfResponse = (response: ExecuteResponse, side: 'create' | 'read'): AiAutomationLeadCrmWhy => {
  const errors = errorsOf(response);
  const said = errors.map((error) => error.message).find((message) => typeof message === 'string' && message.trim() !== '');
  return whyOf(errors.map((error) => error.code), typeof said === 'string' ? said : undefined, side);
};

/** Why a run that threw did not, from its error's code and words. */
const whyOfThrown = (error: unknown, side: 'create' | 'read'): AiAutomationLeadCrmWhy =>
  whyOf([isRecord(error) ? error.code : undefined], error instanceof Error ? error.message : undefined, side);

const statusOf = (status: string): AiAutomationLeadRunStatus => {
  switch (status) {
    case 'succeeded': return 'done';
    case 'failed': case 'cancelled': case 'killed': return 'failed';
    case 'in_doubt': return 'unknown';
    // Pending, running, or held for an approval: it may still go.
    default: return 'waiting';
  }
};

export const createAiAutomationLeadCrmRunner = (deps: AiAutomationLeadCrmRunnerDeps): AiAutomationLeadCrmRunner => {
  const status = async (run_id: string): Promise<AiAutomationLeadRunStatus> => {
    const anchor = await deps.anchor(run_id);
    if (anchor === null) return 'none';
    const now = statusOf(anchor.commit_status);
    // ⛔ Failed as far as the run could see: a write whose end it did not see may have made the record.
    return now === 'failed' && (anchor.errors ?? []).some((error) => typeof error.code === 'string' && UNCERTAIN_CODES.has(error.code))
      ? 'unknown' : now;
  };
  /** A run that was sent, as its anchor says it stands; `why` is why, when it did not finish. */
  const standing = (run_id: string, now: AiAutomationLeadRunStatus, why: AiAutomationLeadCrmWhy): AiAutomationLeadCrmOutcome => {
    switch (now) {
      case 'waiting': return { kind: 'held', run_id };
      case 'done': return { kind: 'created', run_id };
      case 'failed': case 'none': return { kind: 'failed', why };
      case 'unknown': return { kind: 'unknown', run_id };
    }
  };
  const settledStatus = (run_id: string): Promise<AiAutomationLeadRunStatus> =>
    status(run_id).catch(() => 'unknown' as const);
  const wait = deps.wait ?? waitMs;
  /** One read of the lead with this id, fresh: what the CRM's answer says. */
  const readOnce = async (pack: string, read: AiAutomationLeadCrmRead, id: string): Promise<AiAutomationLeadCrmReading> => {
    const { recipe, config } = aiAutomationLeadOpRun({
      name: 'AI automation: read the lead', op: read.op, pack, args: read.args(id), fresh: true,
    });
    let response: ExecuteResponse;
    try {
      response = await deps.execute(
        { recipe, config, trigger_source: 'manual', execution_source: AI_AUTOMATION_LEAD_SOURCE }, {},
      );
    } catch (error) {
      return { kind: 'failed', why: whyOfThrown(error, 'read') };
    }
    if (response.success) {
      // ⛔ A success is what the CRM's answer says it is: a 204 with no body is one, and holds no lead.
      const found = read.found(response.output.render[0]?.data, id);
      return found !== undefined ? { kind: found } : { kind: 'failed', why: { kind: 'unclear' } };
    }
    if (response.awaiting_approval === true) return { kind: 'failed', why: { kind: 'held' } };
    if (errorsOf(response).some((error) => typeof error.code === 'string' && read.gone_codes.includes(error.code))) {
      return { kind: 'gone' };
    }
    return { kind: 'failed', why: whyOfResponse(response, 'read') };
  };
  return {
    status,
    async create({ run_id, op, pack, args, created_id }) {
      // Sent before: never again. What it left is how it stands.
      const before = await status(run_id);
      if (before !== 'none') return standing(run_id, before, { kind: 'other', said: 'it did not finish' });
      const { recipe, config } = aiAutomationLeadOpRun({ name: 'AI automation: create the lead', op, pack, args });
      let response: ExecuteResponse;
      try {
        response = await deps.execute(
          { recipe, config, trigger_source: 'manual', execution_source: AI_AUTOMATION_LEAD_SOURCE }, { run_id },
        );
      } catch (error) {
        // Thrown: a run that never began sent nothing; one that began stands as its anchor says.
        return standing(run_id, await settledStatus(run_id), whyOfThrown(error, 'create'));
      }
      if (response.awaiting_approval === true) return { kind: 'held', run_id };
      if (!response.success) {
        // A call the gateway could not see the end of may have made it: its anchor says so, and so do its codes.
        const after = await settledStatus(run_id);
        const uncertain = errorsOf(response).some((error) => typeof error.code === 'string' && UNCERTAIN_CODES.has(error.code));
        return after === 'unknown' || uncertain ? { kind: 'unknown', run_id } : { kind: 'failed', why: whyOfResponse(response, 'create') };
      }
      const id = created_id(response.output.render[0]?.data);
      return { kind: 'created', run_id, ...(id !== undefined ? { id } : {}) };
    },
    async read({ pack, read, id }) {
      const first = await readOnce(pack, read, id);
      // A CRM that may answer a record made moments ago as gone says it is gone only when it says so twice.
      if (first.kind !== 'gone' || read.gone_settles_ms === undefined) return first;
      await wait(read.gone_settles_ms);
      return readOnce(pack, read, id);
    },
  };
};
