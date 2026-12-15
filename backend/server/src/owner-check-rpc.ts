/** D-410 ruling 16 — the owner writes their own checks for an op (spec §3.8).
 *
 *  `collection.operation.upsertOwnerCheck`: one check, as the owner wrote it, for an op of an installed pack that
 *  declares a term: a source (one of an installed pack's reads) and its matches, or none, which turns the Recued checks
 *  it names off. Refused, saying what is wrong, when it would vouch for any call, names no id to vouch with once, reads
 *  with an op that is not a read, or stands in for a check the op does not make. One that puts the owner's own in place
 *  of Recued's, or turns Recued's off, is written only past its warning, in the server's words, which the row keeps
 *  (`owner_check_confirm`); written again as it was, it asks nothing. Each row is stamped with the op's terms, and what
 *  it replaces holds only while they are the same.
 *
 *  `collection.operation.listOwnerChecks`: an ingredient's checks, each saying whether a pack update has set what it
 *  replaces aside, and the rows that cannot be read. `collection.operation.deleteOwnerCheck`: removes one.
 *
 *  `collection.operation.countOwnerSettings` (D-410 slice 10): how many of the owner's own settings stand apart from
 *  Recued's proposals, counted as the digest counts them (`countOwnerSettings`), for the Packs page.
 *
 *  The owner's alone, from a paired webclient, and reserved out of the MCP catalog with the rest of
 *  `collection.operation.*`. Local: allowed while the server is paused. */
import {
  OWNER_CHECK_SCOPE, RpcError, argAtPath, isOneOfAddresses, mailFactTypeVariables, opLiftTermsHash, operationTermsOf,
  ownerCheckCompares,
  ownerCheckChainProblems, ownerCheckDefinitionHash, ownerCheckOfRow, ownerCheckProblems, ownerCheckReadName, ownerCheckTestStands,
  ownerCheckWarning,
  testOwnerCheck, valueAtPath,
  type HandlerSlice, type IngredientManifest, type MailFactTypeSpec, type OwnerCheck, type OwnerCheckExample,
  type OwnerCheckInput, type OwnerCheckPersonRemindOutcome, type OwnerCheckPersonWait, type OwnerCheckRecipeOption,
  type OwnerCheckSourceReader,
  type OwnerCheckTestResult, type OwnerSettingsCount, type ServerRpcRegistry, type StoredOwnerCheckTest,
} from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import type { OpProofRpcDeps } from './op-proof-rpc.js';
import { listOwnerCheckRecipes, proveOwnerCheckRecipe, type OwnerCheckRecipeDeps } from './owner-check-recipe.js';
import { countOwnerSettings } from './owner-settings-count.js';
import type { ContractRow, ContractStore } from './storage/contract-store.js';
import { isChatCallPersonAsk } from './owner-check-person-chat-call.js';
import { personWaitOf, type OwnerCheckPersonAsk, type OwnerCheckPersonAskStore } from './storage/owner-check-person-store.js';
import type { OwnerCheckTestStore } from './storage/owner-check-test-store.js';
import type { WsClient } from './ws-server.js';

type Methods = 'collection.operation.upsertOwnerCheck' | 'collection.operation.deleteOwnerCheck' | 'collection.operation.listOwnerChecks'
  | 'collection.operation.testOwnerCheck' | 'collection.operation.ownerCheckRecipes'
  | 'collection.operation.listPersonWaits' | 'collection.operation.cancelPersonWait' | 'collection.operation.remindPersonWait'
  | 'collection.operation.countOwnerSettings';

/** One of the owner's checks as the pack's page shows it. */
export type OwnerCheckView = OwnerCheck & {
  /** The op's terms changed since it was written, so what it replaces is set aside until the owner writes it again. */
  readonly stale?: true;
  /** D-410 ruling 16, part 3 — its latest test, and whether it stands for the check as it is now, so it vouches. */
  readonly test?: StoredOwnerCheckTest;
  readonly tested?: true;
};

export interface OwnerCheckRpcDeps {
  readonly store?: Pick<ContractStore, 'get' | 'put' | 'delete' | 'scan'>;
  readonly getManifest: (slug: string) => IngredientManifest | null | undefined;
  readonly auditLog?: Pick<AuditLogStore, 'logActivity'>;
  readonly now?: () => number;
  /** D-410 ruling 16, part 2 — a mail fact type, built in or the owner's own; absent on a server that keeps no mail
   *  facts, where a check cannot read one. */
  readonly mailFactType?: (type: string) => MailFactTypeSpec | undefined;
  /** D-410 ruling 16, part 3 — each check's test, and how a test reads its evidence: a pack's read, as the owner's own
   *  call (`createOpProofRecordReader`), or the server's reader of mail facts. */
  readonly tests?: OwnerCheckTestStore;
  readonly readRecord?: OpProofRpcDeps['readRecord'];
  readonly readOwnerCheckSource?: OwnerCheckSourceReader;
  /** D-410 ruling 16, part 5 — what proves a recipe may be a check's evidence, when the check is written. Absent: no
   *  check takes a recipe. */
  readonly recipeCheck?: OwnerCheckRecipeDeps;
  /** D-410 ruling 16, part 5c-2 — the owner's own addresses (their mailboxes, their notification recipient): none is
   *  written as a colleague who may approve, since the owner cannot answer in a colleague's place. */
  readonly ownerAddresses?: () => readonly string[];
  /** D-410 ruling 16, part 5c-3 — a colleague's yes, tested by a test ask to each of them (`owner-check-person-tests.ts`).
   *  Absent: such a check cannot be tested here. */
  readonly personTests?: Pick<import('./owner-check-person-tests.js').OwnerCheckPersonTests, 'start'>;
  /** D-410 ruling 16, part 5c-3 — the runs waiting for a colleague's yes, and stopping one: the ask withdrawn and its
   *  run continued to the gate's refusal (`OwnerCheckPersonAnswers.cancel`). Absent: none is listed, none stopped. */
  readonly personWaits?: {
    readonly store: Pick<OwnerCheckPersonAskStore, 'waiting' | 'get'>;
    readonly cancel: (ask_id: string) => Promise<{ readonly cancelled: boolean }>;
    /** D-410 ruling 22, slice 1c — the owner's reminder by email (`OwnerCheckPersonMailer.remind`). Absent: refused. */
    readonly remind?: (ask_id: string) => Promise<OwnerCheckPersonRemindOutcome>;
    /** D-410 ruling 22 — the conversation a call of the owner's own conversations was asked from (its held call's
     *  source), by its chat session when the app opens one. Absent: a chat call's wait names no conversation. */
    readonly conversationOf?: (ask: OwnerCheckPersonAsk) => Promise<{ readonly session_id?: string } | undefined>;
  };
}

/** The owner's example as the wire carries it: a call (its arguments), and what the evidence approves for each amount
 *  compared at most, in whole units. */
const exampleOf = (method: string, value: unknown): OwnerCheckExample => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new RpcError('bad_request', `${method}: example must be { args, approved? }`);
  }
  const example = value as Record<string, unknown>;
  const args = example.args;
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new RpcError('bad_request', `${method}: example.args must be the call's arguments`);
  }
  const approved = example.approved;
  if (approved !== undefined && (approved === null || typeof approved !== 'object' || Array.isArray(approved)
    || !Object.values(approved).every((amount) => typeof amount === 'string' && /^\d+(\.\d+)?$/.test(amount)))) {
    throw new RpcError('bad_request', `${method}: example.approved holds amounts, like 125.00`);
  }
  return { args: args as Record<string, unknown>, ...(approved !== undefined ? { approved: approved as Record<string, string> } : {}) };
};

const text = (method: string, field: string, value: unknown, max = 200): string => {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
    throw new RpcError('bad_request', `${method}: ${field} must be a non-empty string of at most ${max} characters`);
  }
  return value.trim();
};

/** The op's key in its manifest, and its terms as the gate reads them. */
const declaredOp = (method: string, manifest: IngredientManifest, operation_id: string) => {
  const operationKey = Object.keys(manifest.operations ?? {})
    .find((key) => manifest.operations?.[key]?.operation_id === operation_id);
  if (operationKey === undefined) {
    throw new RpcError('not_found', `${method}: '${manifest.slug}' declares no operation '${operation_id}'`, 404, method);
  }
  return { operationKey, spec: manifest.operations![operationKey]!, terms: operationTermsOf(manifest, operationKey) };
};

/** A contract row as the shared readers take it. */
const asRowLike = (row: ContractRow) => ({ segments: row.segments, value: (row.value ?? {}) as Record<string, unknown> });

const isRecordsRead = (manifest: IngredientManifest, operationKey: string): boolean =>
  (manifest.surfaces as { records?: { executes?: Record<string, unknown> } } | undefined)?.records?.executes?.[operationKey] !== undefined;

/** The row's value: what the owner wrote, and the server's stamps. */
const rowValue = (check: OwnerCheckInput, terms_hash: string, words: string | undefined): Record<string, unknown> => ({
  name: check.name.trim(),
  ...(check.replaces !== undefined && check.replaces.length > 0 ? { replaces: [...check.replaces] } : {}),
  ...(check.source !== undefined ? { source: check.source } : {}),
  ...(check.matches !== undefined ? { matches: check.matches } : {}),
  ...(check.evidence_id !== undefined ? { evidence_id: check.evidence_id } : {}),
  ...(check.each_read === true ? { each_read: true } : {}),
  // D-410 ruling 18 — the AI's second confirmation, with what it watches for in the owner's words.
  ...(check.ai_confirm !== undefined
    ? { ai_confirm: check.ai_confirm.watch_for !== undefined ? { watch_for: check.ai_confirm.watch_for.trim() } : {} } : {}),
  // D-410 ruling 21 — the check to try when this one finds nothing.
  ...(check.fallback !== undefined ? { fallback: check.fallback } : {}),
  terms_hash,
  ...(words !== undefined ? { words } : {}),
});

export const makeOwnerCheckRpcHandlers = (
  deps: OwnerCheckRpcDeps | undefined,
): HandlerSlice<ServerRpcRegistry, Methods, WsClient> | undefined => {
  if (deps === undefined) return undefined;
  const now = deps.now ?? Date.now;
  const configured = (method: string): Required<Pick<OwnerCheckRpcDeps, 'store'>> => {
    if (deps.store === undefined) throw new RpcError('not_configured', `${method}: the owner's checks are not wired`, 501);
    return { store: deps.store };
  };
  // The owner's alone: a paired webclient, never the Bridge (and `collection.operation.` is reserved out of MCP).
  const owner = (method: string, client: WsClient): void => {
    if (!client.instance_id || client.client_kind !== 'webclient') {
      throw new RpcError('unauthorized', `${method}: the owner's checks are written from a paired webclient.`, 401);
    }
  };
  const manifestOf = (method: string, ingredient_id: string): IngredientManifest => {
    const manifest = deps.getManifest(ingredient_id);
    if (manifest === null || manifest === undefined) {
      throw new RpcError('not_found', `${method}: '${ingredient_id}' is not loaded`, 404, method);
    }
    return manifest;
  };
  const audit = (action: 'owner_check_written' | 'owner_check_deleted' | 'owner_check_tested' | 'owner_check_wait_cancelled'
    | 'owner_check_wait_reminded',
    target: string,
    detail: Record<string, unknown>): void => {
    if (deps.auditLog === undefined) return;
    void deps.auditLog.logActivity({ activity_id: '', timestamp: now(), action, target, detail: JSON.stringify(detail) })
      .catch(() => undefined);
  };
  return {
    methods: ['collection.operation.upsertOwnerCheck', 'collection.operation.deleteOwnerCheck', 'collection.operation.listOwnerChecks',
      'collection.operation.testOwnerCheck', 'collection.operation.ownerCheckRecipes', 'collection.operation.listPersonWaits',
      'collection.operation.cancelPersonWait', 'collection.operation.remindPersonWait', 'collection.operation.countOwnerSettings'],
    handlers: {
      'collection.operation.upsertOwnerCheck': async (args, client): Promise<{ check: OwnerCheckView }> => {
        const method = 'collection.operation.upsertOwnerCheck';
        owner(method, client);
        const { store } = configured(method);
        const a = (args ?? {}) as Record<string, unknown>;
        const ingredient_id = text(method, 'ingredient_id', a.ingredient_id);
        const operation_id = text(method, 'operation_id', a.operation_id);
        const manifest = manifestOf(method, ingredient_id);
        const { spec, terms } = declaredOp(method, manifest, operation_id);
        let check = a.check as OwnerCheckInput;
        const problems = ownerCheckProblems(check, terms);
        // D-410 ruling 21 — the op's checks as they would stand, read as fallback chains.
        if (problems.length === 0) {
          const others = [...store.scan(OWNER_CHECK_SCOPE, [ingredient_id, operation_id])]
            .map((row) => ownerCheckOfRow(asRowLike(row)))
            .filter((other): other is OwnerCheck => other !== undefined && other.check_id !== check.check_id);
          problems.push(...ownerCheckChainProblems([...others, check]));
        }
        if (spec.risk_tier === 'read') problems.push('A check guards what an op does, and this op only reads.');
        // D-410 ruling 16, part 2 — a mail fact's type, and the identity that finds the call's thing among its facts.
        if (problems.length === 0 && check.source?.kind === 'mail_fact') {
          const spec = deps.mailFactType?.(check.source.type);
          if (deps.mailFactType === undefined) problems.push('This server keeps no mail facts.');
          else if (spec === undefined) problems.push(`There is no kind of mail fact called ${check.source.type}.`);
          else {
            const variables = new Set(mailFactTypeVariables(spec).map((variable) => variable.name));
            const named = Object.keys(check.source.identity);
            const unknown = named.filter((variable) => !variables.has(variable));
            if (unknown.length > 0) problems.push(`${spec.name} has no ${unknown.join(' or ')}.`);
            else if (!spec.identity.some((alternative) => alternative.every((variable) => named.includes(variable)))) {
              problems.push(`It names the thing by all of one of ${spec.name}'s identities: `
                + `${spec.identity.map((alternative) => alternative.join(' and ')).join(', or ')}.`);
            }
            // A value it compares must be one of the type's own.
            const compared = (check.matches ?? []).map((match) => match.source.split('.')[0]!);
            const stray = compared.filter((variable) => !variables.has(variable));
            if (stray.length > 0) problems.push(`${spec.name} has no ${[...new Set(stray)].join(' or ')} to compare.`);
          }
        }
        // D-410 ruling 16, part 5c-2 — a colleague is someone else: none of the owner's own addresses may approve.
        if (problems.length === 0 && check.source?.kind === 'person' && deps.ownerAddresses !== undefined) {
          const own = deps.ownerAddresses();
          const mine = check.source.from.filter((address) => isOneOfAddresses(address, own));
          if (mine.length > 0) {
            problems.push(`It names your own address (${mine.join(', ')}): a colleague's yes comes from someone else.`);
          }
        }
        // Its source: an installed pack's read, and the connection it reads on when it is not the call's own.
        if (problems.length === 0 && check.source?.kind === 'op') {
          const sourceManifest = deps.getManifest(check.source.ingredient_id);
          const sourceSpec = sourceManifest?.operations?.[check.source.operation];
          if (sourceManifest === null || sourceManifest === undefined) {
            problems.push(`Its source, ${check.source.ingredient_id}, is not installed.`);
          } else if (sourceSpec === undefined) {
            problems.push(`${check.source.ingredient_id} has no read named ${check.source.operation}.`);
          } else if (sourceSpec.risk_tier !== 'read') {
            problems.push(`${check.source.operation} is not a read, and a check moves nothing.`);
          } else if (check.source.ingredient_id !== ingredient_id && check.source.connection === undefined
            && !isRecordsRead(sourceManifest, check.source.operation)) {
            problems.push('It names the connection its source reads on, as Connections names it.');
          }
        }
        // D-410 ruling 16, part 5 — a recipe Recued proves only reads, asks no AI and reads none of Recued's own stores;
        // the output the check names and the settings it fills are the recipe's own. The check keeps the recipe's hash,
        // stamped here whatever was sent, so a recipe changed since vouches for nothing until it is written again.
        if (problems.length === 0 && check.source?.kind === 'recipe') {
          const source = check.source;
          if (deps.recipeCheck === undefined) problems.push('This server runs no recipe for a check.');
          else {
            const proved = await proveOwnerCheckRecipe(deps.recipeCheck, source.recipe_id);
            if ('problems' in proved) problems.push(...proved.problems.map((problem) => `Its recipe: ${problem}`));
            else {
              const named = proved.proof.sections.filter((label) => label === source.section).length;
              const ai = proved.proof.ai_sections?.[source.section];
              if (named === 0) problems.push(`Its recipe shows no output named ${source.section}.`);
              else if (named > 1) problems.push(`Its recipe shows ${named} outputs named ${source.section}: give them their own labels.`);
              // Ruling 18 — an AI step's reading in what the output says vouches for nothing; one that only chose the
              // record vouches once a value of it is the call's own, so a model steered to another record fails the
              // check. An amount alone ties nothing: a steered model could pick any record approved for more.
              else if (ai === 'decided') {
                problems.push(`An AI step in its recipe decides what its output ${source.section} says: only values read by rule vouch.`);
              } else if (ai === 'selected' && !(check.matches ?? []).some((match) => match.kind === 'same')) {
                problems.push(`An AI step in its recipe chose which record its output ${source.section} shows: compare one of `
                  + 'its values with the same value of the call (its payee, its order), so the record stays tied to the call.');
              }
              const unknown = Object.keys(source.config).filter((setting) => !proved.proof.settings.includes(setting));
              if (unknown.length > 0) problems.push(`Its recipe has no setting ${unknown.join(' or ')}.`);
              check = { ...check, source: { ...source, recipe_hash: proved.proof.recipe_hash } };
            }
          }
        }
        if (problems.length > 0) {
          throw new RpcError('owner_check_invalid', `${method}: ${problems.join(' ')}`, 400, method, { problems });
        }
        const segments = [ingredient_id, operation_id, check.check_id];
        const terms_hash = opLiftTermsHash(terms);
        const words = ownerCheckWarning({ check, terms });
        // Past the warning, once: a check written again as it was, for the same terms, asks nothing more.
        const prior = store.get(OWNER_CHECK_SCOPE, segments);
        const priorValue = (prior?.value ?? {}) as Record<string, unknown>;
        const told = words !== undefined && (prior === null || priorValue.terms_hash !== terms_hash || priorValue.words !== words);
        if (told && a.confirm !== true) {
          throw new RpcError('owner_check_confirm',
            `${method}: '${check.check_id}' takes the place of Recued's checks for '${operation_id}'; pass confirm: true to acknowledge`,
            undefined, method, { words });
        }
        try {
          store.put(OWNER_CHECK_SCOPE, segments, rowValue(check, terms_hash, words));
        } catch (error) {
          throw new RpcError('bad_request', `${method}: ${error instanceof Error ? error.message : String(error)}`, 400, method);
        }
        const row = store.get(OWNER_CHECK_SCOPE, segments);
        const written = row === null ? undefined : ownerCheckOfRow(asRowLike(row));
        if (written === undefined) throw new RpcError('internal', `${method}: the check could not be read back`);
        audit('owner_check_written', operation_id, {
          ingredient_id, operation_id, check_id: check.check_id, replaces: check.replaces ?? [],
          source: check.source === undefined ? null : ownerCheckReadName({ source: check.source, ingredient_id, operation_id }),
          prior: prior?.value ?? null,
          // The log keeps what the owner was told, and when (§8).
          ...(told ? { told: words } : {}),
        });
        // D-410 ruling 22, step 2 — A COLLEAGUE'S CHECK IS SET UP BY ITS PRACTICE, SENT NOW: written, or whom it asks or how
        // long it waits changed. Renamed, it is the same check: its practice stands, or still waits, as it was. One that
        // cannot be emailed from here waits to be set up (the page says so); the write stands either way.
        const priorCheck = prior === null ? undefined : ownerCheckOfRow(asRowLike(prior));
        const definition = ownerCheckDefinitionHash(written);
        if (written.source?.kind === 'person' && deps.personTests !== undefined
          && (priorCheck === undefined || ownerCheckDefinitionHash(priorCheck) !== definition)) {
          try {
            const practice = await deps.personTests.start(written);
            audit('owner_check_tested', operation_id, { ingredient_id, operation_id, check_id: check.check_id, practice: true,
              proven: practice.proven,
              ...(practice.result.waits_until !== undefined ? { waits_until: practice.result.waits_until } : {}) });
          } catch {
            // Its emails are kept on its asks, and the sweep sends them again: the page reads where it stands.
          }
        }
        return { check: { ...written, written_at: row!.written_at } };
      },
      'collection.operation.deleteOwnerCheck': async (args, client): Promise<{ deleted: boolean }> => {
        const method = 'collection.operation.deleteOwnerCheck';
        owner(method, client);
        const { store } = configured(method);
        const a = (args ?? {}) as Record<string, unknown>;
        const segments = [text(method, 'ingredient_id', a.ingredient_id), text(method, 'operation_id', a.operation_id),
          text(method, 'check_id', a.check_id, 64)];
        const prior = store.get(OWNER_CHECK_SCOPE, segments);
        // D-410 ruling 21 — never the fallback of another check: that check's chain would end at nothing.
        const before = [...store.scan(OWNER_CHECK_SCOPE, [segments[0]!, segments[1]!])]
          .map((row) => ownerCheckOfRow(asRowLike(row)))
          .find((other) => other !== undefined && other.fallback === segments[2]);
        if (before !== undefined) {
          throw new RpcError('owner_check_invalid', `${method}: "${before.name}" falls back to it: change that check first.`, 400, method,
            { problems: [`"${before.name}" falls back to it: change that check first.`] });
        }
        const deleted = store.delete(OWNER_CHECK_SCOPE, segments);
        // D-410 ruling 16, part 3 — its test goes with it.
        try { deps.tests?.forget(segments[0]!, segments[1]!, segments[2]!); } catch { /* a test with no check vouches for nothing */ }
        if (deleted) {
          audit('owner_check_deleted', segments[1]!, { ingredient_id: segments[0], operation_id: segments[1], check_id: segments[2],
            prior: prior?.value ?? null });
        }
        return { deleted };
      },
      'collection.operation.testOwnerCheck': async (args, client): Promise<{ test: StoredOwnerCheckTest }> => {
        const method = 'collection.operation.testOwnerCheck';
        owner(method, client);
        const { store } = configured(method);
        if (deps.tests === undefined) throw new RpcError('not_configured', `${method}: tests are not wired`, 501);
        const a = (args ?? {}) as Record<string, unknown>;
        const ingredient_id = text(method, 'ingredient_id', a.ingredient_id);
        const operation_id = text(method, 'operation_id', a.operation_id);
        const check_id = text(method, 'check_id', a.check_id, 64);
        const row = store.get(OWNER_CHECK_SCOPE, [ingredient_id, operation_id, check_id]);
        const check = row === null ? undefined : ownerCheckOfRow(asRowLike(row));
        if (check === undefined) {
          throw new RpcError('not_found', `${method}: there is no check '${check_id}' for '${operation_id}' to test`, 404, method);
        }
        if (check.source === undefined) {
          throw new RpcError('owner_check_untestable',
            `${method}: '${check_id}' turns Recued's checks off and compares nothing, so there is nothing to test`, 400, method);
        }
        // D-410 ruling 16, part 5c-3 — a colleague's yes is proven by a test ask to each of them, not by trying wrong calls
        // on an example: they see each action whole, so there is nothing of the call for Recued to vary. The test waits
        // for their answers, and passes once each answered Approve from their own address.
        if (check.source.kind === 'person') {
          if (deps.personTests === undefined) {
            throw new RpcError('owner_check_untestable',
              `${method}: '${check_id}' waits for a colleague's yes, which is tested by a test ask to them, and this server cannot email one`,
              400, method);
          }
          // D-410 ruling 22, step 2 — its practice is sent again only once it ended with no Approve: one that set the check
          // up, or still waits, is left as it is (a change of whom it asks, or how long it waits, sends a new one).
          const current = deps.tests?.get(ingredient_id, operation_id, check_id);
          if (ownerCheckTestStands(current, ownerCheckDefinitionHash(check))) {
            throw new RpcError('owner_check_set_up', `${method}: '${check_id}' is set up: a colleague approved its practice. `
              + 'Change whom it asks, or how long it waits, to set it up again.', 409, method);
          }
          if (current !== undefined && current.withdrawn_at === undefined && !current.proven
            && current.definition_hash === ownerCheckDefinitionHash(check) && current.result.waits_until !== undefined
            && current.result.waits_until > now()) {
            throw new RpcError('owner_check_practice_waits', `${method}: '${check_id}''s practice still waits for an answer.`,
              409, method);
          }
          const test = await deps.personTests.start(check);
          // Kept as an example's test is, saying it waits: their answers, proven theirs, decide it later.
          audit('owner_check_tested', operation_id, { ingredient_id, operation_id, check_id, proven: test.proven,
            ...(test.result.waits_until !== undefined ? { waits_until: test.result.waits_until } : {}) });
          return { test };
        }
        const example = exampleOf(method, a.example);
        // The evidence for the example, read as the gate reads it: a pack's read as the owner's own call, or the mail.
        let record: unknown;
        let evidence_id: string | undefined;
        let unread: string | undefined;
        if (check.source.kind === 'op') {
          if (deps.readRecord === undefined) throw new RpcError('not_configured', `${method}: reading a record is not wired`, 501);
          const sourceManifest = deps.getManifest(check.source.ingredient_id);
          const named = typeof a.connection === 'string' && a.connection.trim() !== '' ? a.connection.trim() : undefined;
          const connection = check.source.connection ?? named;
          if (connection === undefined && !(sourceManifest !== null && sourceManifest !== undefined
            && isRecordsRead(sourceManifest, check.source.operation))) {
            throw new RpcError('bad_request', `${method}: name the connection its source reads on`, 400, method);
          }
          const readArgs = Object.fromEntries(Object.entries(check.source.args).flatMap(([readArg, callPath]) => {
            const value = argAtPath(example.args, callPath);
            return value === undefined ? [] : [[readArg, value]];
          }));
          try {
            record = await deps.readRecord({ ingredient_id: check.source.ingredient_id, operation_key: check.source.operation,
              connection: connection ?? '', args: readArgs,
              source: { channel: 'user', actor: 'user_self', user_id: 'local', client_token_id: client.instance_id ?? 'webclient' } });
            if (record === undefined || record === null) unread = 'its source holds nothing for the example';
          } catch (error) {
            unread = `its source could not be read: ${error instanceof Error ? error.message : String(error)}`;
          }
        } else {
          if (deps.readOwnerCheckSource === undefined) {
            throw new RpcError('not_configured', `${method}: reading this kind of evidence is not wired`, 501);
          }
          const email = check.source.kind === 'mail_fact';
          const read = await deps.readOwnerCheckSource({ source: check.source, args: example.args, counterparty: [],
            compares: ownerCheckCompares(check) });
          if ('unreadable' in read) unread = `its source could not be read: ${read.unreadable}`;
          else {
            const piece = read.pieces.find((candidate) => candidate.cannot === undefined);
            if (piece === undefined) {
              unread = !email ? 'its recipe showed nothing for the example'
                : read.pieces.length > 0 ? `no email about the example can vouch: ${read.pieces[0]!.cannot}`
                  : 'no email from the people it names is about the example';
            } else { record = piece.record; evidence_id = piece.evidence_id; }
          }
        }
        // A pack's read and a recipe's output are named by the check's path into the record; an email by its fact.
        if (unread === undefined && evidence_id === undefined && check.evidence_id !== undefined
          && (check.source.kind === 'op' || check.source.kind === 'recipe')) {
          const inner = check.source.record_at === undefined ? record : valueAtPath(record, check.source.record_at);
          const id = valueAtPath(inner, check.evidence_id);
          if (typeof id === 'string' || typeof id === 'number') evidence_id = String(id);
        }
        const result: OwnerCheckTestResult = unread !== undefined ? { proven: false, tried: [], cannot: [unread] }
          : testOwnerCheck({ check, example, record, ...(check.source.kind === 'mail_fact' && evidence_id !== undefined
            ? { evidence_id } : {}), now: now() });
        const test = deps.tests.keep({
          ingredient_id, operation_id, check_id, definition_hash: ownerCheckDefinitionHash(check), proven: result.proven,
          at: now(), ...(evidence_id !== undefined ? { evidence_id } : {}), result,
        });
        audit('owner_check_tested', operation_id, { ingredient_id, operation_id, check_id, proven: test.proven,
          ...(evidence_id !== undefined ? { evidence_id } : {}) });
        return { test };
      },
      // D-410 ruling 16, part 5c-3 — the runs waiting for a colleague's yes, oldest first, as Approvals lists them.
      'collection.operation.listPersonWaits': async (_args, client): Promise<{ waits: OwnerCheckPersonWait[] }> => {
        owner('collection.operation.listPersonWaits', client);
        // D-410 ruling 22 — a chat call's wait names its conversation, not a run (it has none to show).
        return { waits: await Promise.all((deps.personWaits?.store.waiting() ?? []).map(async (ask) => {
          if (!isChatCallPersonAsk(ask)) return personWaitOf(ask);
          let conversation: { readonly session_id?: string } | undefined;
          try { conversation = await deps.personWaits?.conversationOf?.(ask); } catch { conversation = undefined; }
          return { ...personWaitOf(ask), conversation: conversation ?? {} };
        })) };
      },
      // Stopping one: never an answer in the colleague's place, only the gate's refusal, saying the owner stopped waiting.
      'collection.operation.cancelPersonWait': async (args, client): Promise<{ cancelled: boolean }> => {
        const method = 'collection.operation.cancelPersonWait';
        owner(method, client);
        if (deps.personWaits === undefined) throw new RpcError('not_configured', `${method}: colleagues' waits are not wired`, 501);
        const ask_id = text(method, 'ask_id', ((args ?? {}) as Record<string, unknown>).ask_id);
        const ask = deps.personWaits.store.get(ask_id);
        const { cancelled } = await deps.personWaits.cancel(ask_id);
        if (cancelled && ask !== undefined) {
          audit('owner_check_wait_cancelled', ask.operation_id, { ask_id, run_id: ask.run_id, ingredient_id: ask.ingredient_id,
            operation_id: ask.operation_id, check_id: ask.check_id });
        }
        return { cancelled };
      },
      // D-410 ruling 22, slice 1c — reminding a colleague, by email, at most once an hour: never an answer of theirs.
      'collection.operation.remindPersonWait': async (args, client): Promise<OwnerCheckPersonRemindOutcome> => {
        const method = 'collection.operation.remindPersonWait';
        owner(method, client);
        if (deps.personWaits?.remind === undefined) {
          throw new RpcError('not_configured', `${method}: reminders are not wired (no mailbox to send them from)`, 501);
        }
        const ask_id = text(method, 'ask_id', ((args ?? {}) as Record<string, unknown>).ask_id);
        const ask = deps.personWaits.store.get(ask_id);
        const outcome = await deps.personWaits.remind(ask_id);
        if (outcome.reminded && ask !== undefined) {
          audit('owner_check_wait_reminded', ask.operation_id, { ask_id, run_id: ask.run_id, ingredient_id: ask.ingredient_id,
            operation_id: ask.operation_id, check_id: ask.check_id, sent: outcome.sent });
        }
        return outcome;
      },
      // D-410 ruling 16, part 5b — the owner's own recipes a check may take its evidence from, as the page offers them.
      'collection.operation.ownerCheckRecipes': async (_args, client): Promise<{ recipes: OwnerCheckRecipeOption[] }> => {
        owner('collection.operation.ownerCheckRecipes', client);
        return { recipes: deps.recipeCheck === undefined ? [] : await listOwnerCheckRecipes(deps.recipeCheck) };
      },
      'collection.operation.listOwnerChecks': async (args, client): Promise<{ checks: OwnerCheckView[]; unreadable: string[] }> => {
        const method = 'collection.operation.listOwnerChecks';
        owner(method, client);
        const { store } = configured(method);
        const ingredient_id = text(method, 'ingredient_id', ((args ?? {}) as Record<string, unknown>).ingredient_id);
        const manifest = deps.getManifest(ingredient_id) ?? undefined;
        const checks: OwnerCheckView[] = [];
        const unreadable: string[] = [];
        for (const row of store.scan(OWNER_CHECK_SCOPE, [ingredient_id])) {
          const check = ownerCheckOfRow(asRowLike(row));
          if (check === undefined) { unreadable.push(row.segments.slice(1).join('/')); continue; }
          const key = Object.keys(manifest?.operations ?? {}).find((name) => manifest?.operations?.[name]?.operation_id === check.operation_id);
          const current = key === undefined ? undefined : opLiftTermsHash(operationTermsOf(manifest, key));
          const test = deps.tests?.get(ingredient_id, check.operation_id, check.check_id);
          checks.push({ ...check, written_at: row.written_at, ...(current !== check.terms_hash ? { stale: true as const } : {}),
            ...(test !== undefined ? { test } : {}),
            ...(ownerCheckTestStands(test, ownerCheckDefinitionHash(check)) ? { tested: true as const } : {}) });
        }
        return { checks, unreadable };
      },
      // D-410 slice 10 — how many of the owner's own settings stand apart from Recued's proposals, as the digest says
      // them. A pack that cannot be read throws, so the page says the count was not read, never a smaller one.
      'collection.operation.countOwnerSettings': async (_args, client): Promise<OwnerSettingsCount> => {
        const method = 'collection.operation.countOwnerSettings';
        owner(method, client);
        const { store } = configured(method);
        return countOwnerSettings({ store, getManifest: deps.getManifest });
      },
    },
  };
};
