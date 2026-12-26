/** D-182 §8 / D-225 § 9.5.1 — the RAW CATALOG-OP tool projection.
 *
 *  Installed pack operations, projected as `recued_op_<opId>` tools with their
 *  classification derived from the pack's AUTHORED `risk_tier`. No annotation
 *  store is involved anywhere: the tier comes from the pack, and the human
 *  decision is the contract GRANT.
 *
 *  🔑 Extracted from `mcp-server.ts` so a SECOND catalog can consume it. It was
 *  bound to the inbound door alone, which is the only reason chat could not see
 *  declared pack ops (D-225 § 9.5.1) — chat has its own catalog and simply never
 *  received this source. Nothing about the projection was door-specific.
 *
 *  ⚠ Behaviour is unchanged by the move. The door imports from here; its
 *  existing suites (`d-182-raw-op-catalog` / `-dispatch` / `-grant-store`,
 *  `mcp-server`) are the proof. */

import { createHash } from 'node:crypto';
import {
  derivePerOpDependencyReads,
  isExternallyExposableIngredient,
  isClosedRequestSchema,
  madePackTool,
  MCP_INGREDIENT_TOOL_PREFIX,
  TIER1_TOOL_NAMES,
  projectClosedRequestSchemaForJsonSchema,
  projectDescriptiveRequestSchemaForJsonSchema,
  type DependencyReadAdmission,
  type IngredientManifest,
  parseOpId,
  type RiskTier,
} from '@recued/contracts';

import type { PackConnectionChoice, PackConnectionChoices } from './pack-connection-choices.js';
import { buildPackOpResolution, type InstalledPackScan } from './pack-inventory.js';
import { fieldsForApp, listedFields, noteOnFields } from './raw-op-fields.js';
import type { RecipeStore } from './recipe-store.js';

/** The wire-name prefix a raw catalog-op tool carries. */
export const OP_TOOL_PREFIX = 'recued_op_';

/** D-418 — the longest name every app keeps whole: VS Code cuts a tool's at 64, its own `mcp_recued_` included, and Claude
 *  Code adds 13. */
const APP_TOOL_NAME_MAX = 50;

const wordsOf = (text: string): string[] => text.split(/[^A-Za-z0-9]+/).filter(Boolean);

/** D-418 — a short name's words, in their own order. First whose action it is, then the words of what it does that fit, its
 *  two ends before its middle: a verb is at one of them ("deel_create_invoice_review" for `create_invoice_adjustment_review`).
 *  Then where the action sits, and more of its pack's name. */
const shortLabel = (
  [owner = '', ...more]: readonly string[], place: readonly string[], action: readonly string[], max: number,
): string => {
  const words = [owner, ...more, ...place, ...action.map((word) => word.slice(0, max - owner.length - 1))];
  const first = words.length - action.length;
  const kept = new Set([0]);
  const keep = (index: number): boolean => {
    const fits = [...kept, index].reduce((length, at) => length + words[at]!.length + 1, -1) <= max;
    if (fits) kept.add(index);
    return fits;
  };
  action.forEach((_, i) => keep(i % 2 === 0 ? first + i / 2 : words.length - (i + 1) / 2));
  for (let i = first - 1; i > more.length; i -= 1) if (![...kept].some((at) => words[at] === words[i])) keep(i);
  more.every((_, i) => keep(i + 1));
  return words.filter((word, index) => word !== '' && kept.has(index)).join('_');
};

/** D-418, R8 — a name in the signs every AI service takes. Claude, OpenAI and DeepSeek refuse a whole request, whichever tool
 *  it is about, when one tool's name has a dot or a slash in it. Claude Code and Codex change those signs to `_` themselves;
 *  n8n, and whoever builds on a plain MCP library, sends a name on as it came. */
export const plainToolName = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, '_');

/** What a shortened name ends with, by which its tool is found again: the start of its whole id's hash. */
export const toolNameCode = (id: string): string => createHash('sha256').update(id).digest('hex').slice(0, 8);
/** The code at the end of a name, if it has one. */
export const codeOfToolName = (name: string): string | undefined => /_([0-9a-f]{8})$/.exec(name)?.[1];

const BUILT_IN_TOOL_NAMES: ReadonlySet<string> = new Set(TIER1_TOOL_NAMES.map(plainToolName));

/** D-418 — the name an AI app is given for a tool, in the signs every AI service takes (R8, `plainToolName`). Where the full
 *  one is longer than every app keeps, two of a pack's actions can come out the same, and VS Code then drops one and every
 *  later tool of Recued's; OpenAI refuses one over 64. So the app is given the words that fit and a hash of the whole id. A
 *  made pack's full name is a code, so its always is: with its `server`'s name, which tells two servers' tools apart (R5).
 *  The full name works too. */
export const appToolName = (wireName: string, server = ''): string => {
  const plain = plainToolName(wireName);
  const fits = wireName.length <= APP_TOOL_NAME_MAX;
  const shortened = (prefix: string, id: string, owner: readonly string[], place: readonly string[], action: readonly string[]): string =>
    `${prefix}${shortLabel(owner, place, action, APP_TOOL_NAME_MAX - prefix.length - 9)}_${toolNameCode(id)}`;

  if (wireName.startsWith(OP_TOOL_PREFIX)) {
    const id = wireName.slice(OP_TOOL_PREFIX.length);
    const made = madePackTool(id);
    if (made !== undefined) return shortened(OP_TOOL_PREFIX, id, [plainToolName(server).slice(0, 15)], [], wordsOf(made));
    const [, pack = '', ...key] = id.split('.');
    return fits ? plain : shortened(OP_TOOL_PREFIX, id, wordsOf(pack), key.slice(0, -1).flatMap(wordsOf), wordsOf(key.at(-1) ?? ''));
  }
  if (wireName.startsWith(MCP_INGREDIENT_TOOL_PREFIX)) {
    const slug = wireName.slice(MCP_INGREDIENT_TOOL_PREFIX.length);
    return fits ? plain : shortened(MCP_INGREDIENT_TOOL_PREFIX, slug, wordsOf(slug), [], []);
  }
  const slash = wireName.indexOf('/');
  if (slash === -1) return plain;
  // A recipe, `<publisher>/<recipe id>`. `mail/read` would read as the built-in `mail.read`, and `desk/open` as `desk_open`.
  const id = wireName.slice(slash + 1);
  return fits && plainToolName(id) === id && !BUILT_IN_TOOL_NAMES.has(plain)
    ? plain
    : shortened('', id, [plainToolName(wireName.slice(0, slash)).slice(0, 15)], [], wordsOf(id));
};

const RAW_OP_CONNECTION_ARG_NAME = 'connection';

const RAW_OP_CONNECTION_PROPERTY = {
  type: 'string',
  description:
    'Name of the enrolled connection to run this operation against (omit for ops that need none).',
} as const;

/** D-418 — the same argument for an AI app. An app is not shown connection names (D-320, ruling 12), so it may leave
 *  this out, and `dispatchRawOp` uses the pack's own. */
const RAW_OP_APP_CONNECTION_PROPERTY = {
  type: 'string',
  description: 'The connection to use, only if the user named one. Without it, the call uses the one set up for this pack.',
} as const;

/** D-428 § 5.3 (7) — and for the owner's own chat, which is shown the names (the same ruling): offered only where the pack
 *  has several connections, in the words of the recipe tools' `connections`. With one there is nothing to choose, and with a
 *  bare "name of the enrolled connection" the AI had to make one up. ⚠ Model-facing: internal design notes. */
const ownerConnectionProperty = (choices: readonly PackConnectionChoice[]): Readonly<Record<string, unknown>> | null =>
  choices.length < 2 ? null : {
    type: 'string',
    enum: choices.map((one) => one.connection_name),
    description: `Which of the user's connections this call uses. ${choices.some((one) => one.is_default)
      ? 'Leave it out to use the default; set it when the user names another connection (they may call it an account).'
      : 'None of them is the default: ask the user which one, unless they named it.'} `
      + choices.map((one) => `${one.connection_name}: ${one.display_name}${one.is_default ? ' (default)' : ''}`).join('; '),
  };

export const RAW_OP_TOOL_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    connection: RAW_OP_CONNECTION_PROPERTY,
  },
  additionalProperties: true,
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** How an entry asks for the connection's name, on a list that knows none to show: the one another Recued server reads. */
const NAMES_CONNECTION = '; pass "connection" to bind an enrolled connection';

/** An action's list with what its reader is told of the fields. It stands in the list and not in the description, whose words
 *  `tools.search` finds an action by: "address" and "name" would find every action that lists none. */
const withNote = (schema: unknown, note: string | undefined): unknown =>
  note === undefined ? schema : { ...(schema as Record<string, unknown>), description: note };

/** D-419 slice 3 — the same action for a goal's own turn. It is told no connection's name either, so it may leave it out and
 *  `dispatchRawOp` uses the pack's own; and it is given an MCP server's own arguments with it, since a turn whose list is
 *  whole has no lookup to find them with. ⚠ Model-facing: internal design notes. */
export const rawOpEntryForGoal = <T extends { readonly name: string; readonly description: string; readonly arg_schema: unknown }>(entry: T & Pick<RawOpToolEntry, 'mcpBinding'>): T => {
  const whole = entry.name.startsWith(OP_TOOL_PREFIX) ? rawOpLookupInputSchema(entry) : undefined;
  if (!isRecord(whole) || !isRecord(whole.properties)) return entry;
  const { required, ...schema } = whole;
  const still = Array.isArray(required) ? required.filter((name) => name !== RAW_OP_CONNECTION_ARG_NAME) : [];
  return {
    ...entry, description: entry.description.replace(NAMES_CONNECTION, ''),
    arg_schema: { ...schema, properties: { ...whole.properties, [RAW_OP_CONNECTION_ARG_NAME]: RAW_OP_APP_CONNECTION_PROPERTY }, ...(still.length > 0 ? { required: still } : {}) },
  };
};

/** An operation's request schema is the best available AI contract for a raw op.
 * Merge the framework-owned connection selector into it instead of advertising
 * only `connection` and hiding every real argument behind
 * `additionalProperties: true`.
 *
 * ⛔⛔ A DESCRIPTIVE SCHEMA COUNTS TOO, AND USED NOT TO. This function once
 * required `isClosedRequestSchema` and fell back to the permissive descriptor
 * otherwise — so 3,539 operations whose parameters are fully documented in their
 * pack advertised `{ connection, additionalProperties: true }` and nothing else.
 * The model was told none of their arguments and had to guess names that were
 * sitting right there in the manifest.
 *
 * 🔑 THE OPT-IN IT WAS KEYED ON ANSWERS A DIFFERENT QUESTION. `additionalProperties:
 * false` means "the gateway will REFUSE an undeclared argument", and earning it
 * requires every VALUE bounded — `maxLength` on each string, `maxItems` plus an
 * `items` schema on each array, closure on each nested object. Vendor OpenAPI
 * specs mostly do not state those bounds, and 1,746 operations accept a genuinely
 * free-form object because the vendor means "arbitrary keys". None of that has
 * anything to do with whether the argument NAMES are worth telling a model.
 * Two separable purposes — say what the arguments are, and refuse the ones you
 * did not say — were collapsed into one flag, and the documentation was the half
 * that got dropped.
 *
 * ⚠ THE DESCRIPTIVE PATH ADVERTISES NO GUARANTEE. Its projection forces
 * `additionalProperties: true`, which is not a concession but the literally
 * accurate statement of what the dispatcher does: it admits anything. The door
 * now describes the arguments it knows and admits the ones it does not — exactly
 * the runtime's behaviour, which is the only thing a door may claim. A closed
 * schema still projects as before and still carries its enforcement.
 *
 * The raw-op dispatcher reserves and strips `connection` before the catalog
 * gateway validates the operation args. A schema that itself declares
 * `connection` cannot coexist with that reservation, so retain the legacy
 * permissive descriptor for that malformed/unrepresentable edge rather than
 * silently overwriting the operation's declaration. */
const rawOpInputSchema = (
  needsConnection: boolean,
  requestSchema: unknown,
  descriptiveOnly = false,
  /** `null`: no such argument (the owner has no choice to make). */
  connection: Readonly<Record<string, unknown>> | null = RAW_OP_CONNECTION_PROPERTY,
): Record<string, unknown> => {
  const own = connection === null ? {} : { connection };
  if (!isRecord(requestSchema)
    || !isRecord(requestSchema.properties)
    || Object.prototype.hasOwnProperty.call(requestSchema.properties, 'connection')) {
    return { ...RAW_OP_TOOL_INPUT_SCHEMA, properties: own };
  }
  const closed = !descriptiveOnly && isClosedRequestSchema(requestSchema);
  const declaredRequired = Array.isArray(requestSchema.required)
    ? requestSchema.required.filter((value): value is string => typeof value === 'string')
    : [];
  const required = [
    ...(needsConnection ? ['connection'] : []),
    ...declaredRequired,
  ].filter((value, index, all) => all.indexOf(value) === index);
  // ⛔ PROJECT BEFORE SPREADING. The closed subset's `file_ref` / `file_ref[]`
  // types are NOT JSON Schema, and this object becomes a tool's `inputSchema`
  // verbatim — an unprojected one reaches a model as a type no validator knows.
  // Cli ops are fenced off this door, but `tool_function` packs carry file_ref
  // args too, so this is load-bearing rather than defensive.
  const projected = (closed
    ? projectClosedRequestSchemaForJsonSchema(requestSchema)
    : projectDescriptiveRequestSchemaForJsonSchema(requestSchema)) as Record<string, unknown>;
  return {
    ...projected,
    properties: {
      ...own,
      ...(projected.properties as Record<string, unknown>),
    },
    ...(required.length > 0 ? { required } : {}),
  };
};

/** A raw catalog-op tool descriptor — the shape BOTH door surfaces (the grant
 *  catalog + `tools/list`) map into their own entry shape. */
export interface RawOpToolDescriptor {
  /** wire name `recued_op_<publisher>.<pack>.<operation>`. */
  wireName: string;
  /** D-418 — the name an app is given for it ({@link appToolName}). Only on a list made for an app. */
  appName?: string;
  /** the Tier-P op id `<publisher>.<pack>.<operation>`. */
  opId: string;
  /** The id its switch in a contract is kept under ({@link declaredOpId}). ⛔ Ask a gate about this one, never `opId`. */
  grantId: string;
  description: string;
  /** 2026-12-01 — its title (MCP `annotations.title`, the Claude directory's 5.E): {@link rawOpToolTitle}. */
  title: string;
  inputSchema: unknown;
  classification: 'read' | 'write' | 'unknown';
  /** The installed operation's upstream MCP identity, used by Chat search. */
  mcpBinding?: { tool: string; catalogSlug: string; upstreamInputSchema?: unknown };
  /** What an AI is told of its fields where its pack lists none (`noteOnFields`). An app's `inputSchema` has it. */
  fieldsNote?: string;
  /** D-192 Slice 7 — the container reads granting THIS op transitively admits. */
  also_reads?: ReadonlyArray<DependencyReadAdmission>;
}

/** A title longer than this is cut, with "…": a title names the tool; its description says the rest. */
export const RAW_OP_TOOL_TITLE_MAX = 80;

/** 2026-12-01 — a raw op's title: its app's name and the first sentence of what the op does
 *  ("Qdrant: Search points"). An op with no description has its key in its place. */
export const rawOpToolTitle = (appName: string, description: string | undefined, operation: string): string => {
  const first = (description ?? '').trim().split(/(?<=\.)\s|\n/u)[0]?.trim().replace(/\.$/u, '') ?? '';
  const what = first !== '' ? first : operation;
  const app = appName.trim();
  const title = app !== '' ? `${app}: ${what}` : what;
  return title.length > RAW_OP_TOOL_TITLE_MAX ? `${title.slice(0, RAW_OP_TOOL_TITLE_MAX - 1).trimEnd()}…` : title;
};

export const ingredientRiskToGrantClassification = (
  risk: RiskTier,
): 'read' | 'write' | 'unknown' => {
  if (risk === 'read') return 'read';
  return 'write';
};

/** The id a pack's own catalog declares for an action, which is what the Contracts and Packs pages keep its switch under,
 *  and a check of a call, a recipe's step or a resume asks about.
 *
 *  ⛔ It is NOT the action's tool name, and cannot be worked out from it. `recued_op_recued-core.clickup.task.update`
 *  declares `recued-core/clickup.task.update`, and `recued-core.accounting-quickbooks.bill.search` declares
 *  `recued-core/quickbooks-accounting.bill.search` (493 shipped actions differ in the pack as well). Until 2026-12-23 an
 *  app's list asked about the tool's id, so a switch the owner turned on was never found. */
export const declaredOpId = (manifest: Pick<IngredientManifest, 'operations'>, operation: string): string =>
  manifest.operations?.[operation]?.operation_id ?? operation;

/** The installed packs' actions as tools, by the id each one's switch is kept under. */
export type PackToolNames = () => ReadonlyMap<string, readonly string[]>;

/** Each installed pack action's tool names, by the id it declares: two packs can share a catalog, and so one switch. */
export const toolNamesByDeclaredOp = (
  scanInstalledPacks: InstalledPackScan,
  getManifest: (slug: string) => IngredientManifest | null,
): Map<string, string[]> => {
  const names = new Map<string, string[]>();
  for (const [packRef, binding] of buildPackOpResolution(scanInstalledPacks, getManifest)) {
    const manifest = getManifest(binding.catalog_slug);
    if (manifest === null) continue;
    for (const operation of binding.operations) {
      const id = declaredOpId(manifest, operation);
      names.set(id, [...(names.get(id) ?? []), `${OP_TOOL_PREFIX}${packRef}.${operation}`]);
    }
  }
  return names;
};

/** D-182 §8 — the set of Tier-P op ids an installed recipe already covers. The
 *  recipe-preferred catalog filter uses it to suppress a raw WRITE op a recipe
 *  provides (the recipe is the guardrailed headline tool; the raw primitive would
 *  let the AI sidestep its preview/normalization/confidence gates). For the owner's
 *  own chat and client: an app or a customer is shown what its contract has on.
 *
 *  ⛔ NOT A RECIPE THE OWNER MADE OR CHANGED (D-428 §5.3, 2026-12-25). A pack's recipe is how its author means the write
 *  to be made; the owner's own is one job of theirs. Counted, the first office job saved as a recipe took "change a
 *  document" away from every other job in Chat (tried: 23 of OfficeRoutines' actions offered, then 20).
 *
 *  A recipe covers a write via EITHER authored form, and BOTH are detected:
 *    - an `op:` step names the Tier-P / Tier-K op id directly (op-authored,
 *      post-D-182-step-4);
 *    - an `ingredient:` step (legacy / third-party / a lowered op-step persisted
 *      in that form) names a catalog slug + `input.operation`, which
 *      `packResolution` maps back to the op id `<publisher>.<pack>.<operation>` —
 *      the SAME id `buildRawOpToolDescriptors` checks, so the suppression matches.
 *  When `packResolution` is omitted (dbless / pre-wire harness, or no inventory)
 *  the walk is op-step-only: an `ingredient:`-covered write simply stays visible
 *  (the safe direction — over-exposure, never hiding a write; the owner can still
 *  narrow it). Pass the SAME `(scanInstalledPacks, getManifest)`-derived
 *  resolution the descriptor builder uses so the op ids align. Pure; never throws. */
export const buildRecipeOpCoverage = (
  recipeStore: Pick<RecipeStore, 'ids' | 'get'> & Partial<Pick<RecipeStore, 'getStored'>>,
  packResolution?: ReturnType<typeof buildPackOpResolution>,
): Set<string> => {
  const covered = new Set<string>();
  const opsOf = recipeOpReader(packResolution);
  for (const id of recipeStore.ids()) {
    const adds = opsOf(recipeStore.get(id)).filter((op) => !covered.has(op));
    if (adds.length === 0 || recipeStore.getStored?.(id)?.source === 'inline') continue;
    for (const op of adds) covered.add(op);
  }
  return covered;
};

/** The op ids a recipe's steps call, in either authored form (above): an `op:` step's own, and, with the installed packs'
 *  resolution, the ones an `ingredient:` step maps back to. */
export const recipeOpReader = (
  packResolution?: ReturnType<typeof buildPackOpResolution>,
): ((recipe: { readonly steps?: readonly unknown[] } | null | undefined) => string[]) => {
  // Reverse the resolution (pack_ref → { catalog_slug, operations }) into
  // catalog_slug → [{ packRef, operations }] so an ingredient-step's catalog slug
  // maps to its covering op id(s). One entry per installed op-declaring pack; a
  // slug shared by >1 pack contributes each match (the descriptor builder emits
  // all of them too).
  const byCatalog = new Map<string, { packRef: string; operations: ReadonlySet<string> }[]>();
  if (packResolution) {
    for (const [packRef, binding] of packResolution) {
      const entry = { packRef, operations: binding.operations };
      const list = byCatalog.get(binding.catalog_slug);
      if (list) list.push(entry);
      else byCatalog.set(binding.catalog_slug, [entry]);
    }
  }
  return (recipe) => {
    const ops = new Set<string>();
    for (const step of recipe?.steps ?? []) {
      const s = step as { op?: unknown; ingredient?: unknown; input?: unknown };
      // op-step — names the op id directly.
      if (typeof s.op === 'string' && s.op.length > 0) {
        ops.add(s.op);
        continue;
      }
      // ingredient-step — `ingredient` is the catalog slug, `input.operation` the
      // op; map the pair back to the op id(s) it covers via the resolution.
      if (typeof s.ingredient === 'string' && s.ingredient.length > 0 && byCatalog.size > 0) {
        const input = s.input;
        const operation =
          input !== null && typeof input === 'object'
            ? (input as { operation?: unknown }).operation
            : undefined;
        if (typeof operation !== 'string' || operation.length === 0) continue;
        for (const { packRef, operations } of byCatalog.get(s.ingredient) ?? []) {
          if (operations.has(operation)) ops.add(`${packRef}.${operation}`);
        }
      }
    }
    return [...ops];
  };
};

export const buildRawOpToolDescriptors = (
  scanInstalledPacks: InstalledPackScan,
  getManifest: (slug: string) => IngredientManifest | null,
  recipeOpCoverage?: ReadonlySet<string>,
  /** D-418 — read by an AI app at the door, not by the owner's chat: the app is told it may name no connection, and is
   *  given an MCP server's own arguments, which the chat looks up (`rawOpLookupInputSchema`). It holds the MCP server each
   *  made pack comes from, by the pack's slug (`madePackServers`): the app is told which one a tool is from (R5). */
  forApp?: ReadonlyMap<string, { readonly name: string; readonly display_name: string }>,
  /** D-428 § 5.3 (7) — read by the owner's own chat: the connections of each pack, by which it is asked for one only where
   *  there is a choice. ⛔ Neither this nor `forApp`: the list as it always was. Another Recued server made its pack of that
   *  one, and refuses a tool whose inputs changed. */
  forOwner?: PackConnectionChoices,
): RawOpToolDescriptor[] => {
  const out: RawOpToolDescriptor[] = [];
  const resolution = buildPackOpResolution(scanInstalledPacks, getManifest);
  for (const [packRef, binding] of resolution) {
    const manifest = getManifest(binding.catalog_slug);
    // §8 KIND fence — cli/service catalogs never expose raw ops (combined fence).
    if (!manifest || !isExternallyExposableIngredient(manifest)) continue;
    // D-192 Slice 7 — op_key → the container reads granting it admits, computed
    // ONCE per manifest (the SAME admission the gate + #contracts grid apply).
    const operations = manifest.operations ?? {};
    const ownerConnection = forOwner === undefined ? undefined : ownerConnectionProperty(forOwner(manifest, binding.catalog_slug));
    const perOpReads = derivePerOpDependencyReads({
      sources: manifest.work_entity_sources,
      riskOfOp: (op) =>
        Object.prototype.hasOwnProperty.call(operations, op) ? operations[op]?.risk_tier : undefined,
    });
    for (const operation of binding.operations) {
      const opSpec = manifest.operations?.[operation];
      if (!opSpec) continue; // defensive — `operations` came from the same table
      const classification = ingredientRiskToGrantClassification(opSpec.risk_tier);
      const opId = `${packRef}.${operation}`;
      // §8 recipe-preferred suppression — a WRITE op a recipe already provides
      // is the recipe's to expose (guardrailed); drop the raw primitive. Reads
      // are unaffected (AI-open).
      if (classification === 'write' && recipeOpCoverage?.has(opId)) continue;
      const also_reads = perOpReads.get(operation);
      const apiBinding = manifest.surfaces?.api?.executes?.[operation];
      const upstream = apiBinding?.kind === 'mcp' && opSpec.request_schema === undefined ? apiBinding.arguments_schema : undefined;
      // An MCP server's own arguments are looked up in the chat (`rawOpLookupInputSchema`), not listed with every action.
      const listed = upstream === undefined ? listedFields(manifest, operation) : undefined;
      const note = noteOnFields(manifest, operation);
      const wireName = `${OP_TOOL_PREFIX}${opId}`;
      // A made pack's own names are codes: its slug is a hash, and its catalog is named after it.
      const made = madePackTool(opId) !== undefined;
      const server = made ? forApp?.get(packRef.slice(packRef.indexOf('.') + 1)) : undefined;
      out.push({
        wireName,
        ...(forApp !== undefined ? { appName: appToolName(wireName, server?.name) } : {}),
        opId,
        grantId: declaredOpId(manifest, operation),
        description: `[${opSpec.risk_tier}] ${opSpec.description ?? operation} `
          + (server !== undefined
            ? `(from the MCP server "${server.display_name}")`
            : `(pack ${packRef}) — raw catalog operation${forApp || forOwner ? '' : NAMES_CONNECTION}.`),
        title: rawOpToolTitle(
          server?.display_name ?? (typeof manifest.name === 'string' && !made ? manifest.name : ''), opSpec.description, operation),
        inputSchema: forApp
          ? withNote(fieldsForApp(rawOpInputSchema(false, listed ?? upstream, upstream !== undefined, RAW_OP_APP_CONNECTION_PROPERTY)), note)
          : ownerConnection !== undefined
            ? rawOpInputSchema(false, listed, false, ownerConnection)
            : rawOpInputSchema(manifest.kind === 'connection', listed),
        classification,
        ...(apiBinding?.kind === 'mcp' ? {
          mcpBinding: {
            tool: apiBinding.tool,
            catalogSlug: binding.catalog_slug,
            ...(upstream !== undefined ? { upstreamInputSchema: upstream } : {}),
          },
        } : {}),
        ...(note !== undefined ? { fieldsNote: note } : {}),
        ...(also_reads !== undefined ? { also_reads } : {}),
      });
    }
  }
  return out;
};

/** Project the raw-op descriptors into `ToolEntry` rows — the shape BOTH
 *  catalogs consume.
 *
 *  🔑 D-225 § 9.5.1 — factored out of `buildMcpGrantCatalogLegacyEntries` so the
 *  CHAT catalog gets the same callable definitions, with optional MCP binding
 *  metadata for exact lookup, and with it what an AI is told of an action's fields
 *  where its pack lists none. The owner's checklist shows neither.
 *
 *  `tier: 2` matches what the door stamps: a raw op is a pack operation, and
 *  `buildDefaultMcpInboundTokenGrants` keys its read-on / write-off default off
 *  the `recued_op_` prefix rather than the tier, so the two agree.
 *
 *  ⚠ Emitting an entry is VISIBILITY, not authority. The gate stays the
 *  contract's per-op grant (§ 9.7: grant is per-contract, risk/approval is
 *  global) — this only decides what a caller can SEE to ask for. */
/** Map already-resolved descriptors into entries — the half of
 *  `rawOpToolEntries` that runs AFTER a caller-facing filter (§ 9.8). */
export const rawOpToolEntriesFrom = (
  descriptors: readonly RawOpToolDescriptor[],
  { includeMcpBinding = false }: { includeMcpBinding?: boolean } = {},
): RawOpToolEntry[] =>
  descriptors.map((d) => ({
    name: d.wireName,
    tier: 2 as const,
    description: d.description,
    arg_schema: includeMcpBinding ? withNote(d.inputSchema, d.fieldsNote) : d.inputSchema,
    topic_tags: [],
    classification: d.classification,
    concurrency_safe: false,
    ...(includeMcpBinding && d.mcpBinding !== undefined ? { mcpBinding: d.mcpBinding } : {}),
    ...(d.also_reads !== undefined ? { also_reads: d.also_reads } : {}),
  }));

export const rawOpToolEntries = (
  scanInstalledPacks: InstalledPackScan,
  getManifest: (slug: string) => IngredientManifest | null,
  recipeOpCoverage?: ReadonlySet<string>,
): RawOpToolEntry[] =>
  rawOpToolEntriesFrom(
    buildRawOpToolDescriptors(scanInstalledPacks, getManifest, recipeOpCoverage),
  );

/** D-428 §5.3 — one installed pack action by the name Chat calls it (`recued_op_…`), for a reader of what a finished
 *  job did: whether it reads or changes. It asks no grant and hides nothing, since the action already ran. `null` when no
 *  installed pack has it. A single lookup, not the list: the list writes out every field of every action. */
export const installedPackAction = (
  scanInstalledPacks: InstalledPackScan,
  getManifest: (slug: string) => IngredientManifest | null,
  tool_name: string,
): RawOpToolEntry & { risk_tier: RiskTier; title: string } | null => {
  if (!tool_name.startsWith(OP_TOOL_PREFIX)) return null;
  const parsed = parseOpId(tool_name.slice(OP_TOOL_PREFIX.length));
  if (parsed?.tier !== 'pack') return null;
  const binding = buildPackOpResolution(scanInstalledPacks, getManifest).get(parsed.pack_ref);
  if (binding === undefined || !binding.operations.has(parsed.operation)) return null;
  const manifest = getManifest(binding.catalog_slug);
  const spec = manifest?.operations?.[parsed.operation];
  if (spec === undefined) return null;
  return {
    name: tool_name, tier: 2, description: spec.description ?? '', arg_schema: {}, topic_tags: [],
    // The owner reads it (the Learning page), who knows the pack and not its "Home Assistant Catalog".
    title: rawOpToolTitle(madePackTool(parsed.raw) === undefined ? (manifest?.name ?? '').replace(/ Catalog$/u, '') : '',
      spec.description, parsed.operation),
    classification: ingredientRiskToGrantClassification(spec.risk_tier), risk_tier: spec.risk_tier, concurrency_safe: false,
  };
};

/** The `ToolEntry`-compatible row `rawOpToolEntries` emits. Structural rather
 *  than an import of `ToolEntry` so this module stays free of the chat
 *  vocabulary it feeds. */
export interface RawOpToolEntry {
  name: string;
  tier: 2;
  description: string;
  arg_schema: unknown;
  topic_tags: readonly string[];
  classification: 'read' | 'write' | 'unknown';
  concurrency_safe: boolean;
  mcpBinding?: RawOpToolDescriptor['mcpBinding'];
  also_reads?: ReadonlyArray<DependencyReadAdmission>;
}

/** Generated MCP operations keep the upstream arguments on their binding. A
 * known-tool lookup can describe them without treating the upstream schema as
 * a closed Recued gateway contract. Authored request schemas already take
 * precedence in the projected entry. */
export const rawOpLookupInputSchema = (entry: Pick<RawOpToolEntry, 'arg_schema' | 'mcpBinding'>): unknown => {
  if (entry.mcpBinding?.upstreamInputSchema === undefined) return entry.arg_schema;
  // Its connection as the list has it: none or a choice for the owner's chat, else a name it must give.
  const properties = isRecord(entry.arg_schema) && isRecord(entry.arg_schema.properties) ? entry.arg_schema.properties : {};
  const listed = properties[RAW_OP_CONNECTION_ARG_NAME];
  const asked = isRecord(listed) && listed.enum === undefined;
  return rawOpInputSchema(asked, entry.mcpBinding.upstreamInputSchema, true, isRecord(listed) ? listed : null);
};

/** D-225 § 9.8 — the facilitated function: derive a CALLER-FACING catalog from
 *  the contract.
 *
 *  🔑 The principle: every door/consumer should get its ops from the contract,
 *  or from one shared function that reads the contract — so the contract is
 *  genuinely the heart of grant, and no surface has to grow its own visibility
 *  source. A surface without a universal one to reach for grows its own; that is
 *  how Tier 3 ended up deriving visibility from an annotation store (§ 2) and why
 *  declared pack ops had no chat presence until § 9.5.1.
 *
 *  ⚠ **`(universe, isGranted)`, not `(contract)`.** The author-default is
 *  PERMISSIVE for the owner and for a wildcard door, so for those callers the
 *  granted set is not enumerable from grant rows — it is *the universe minus
 *  explicit revokes minus the § 9.6 tightening*. Only explicit-only contracts
 *  (customer / reception / PUBLIC) carry a finite self-contained list. So the
 *  universe is an input, and `isGranted` is the caller's already-bound
 *  resolution (`gate.isOpGranted(source, grantId)`) — this composes what exists
 *  rather than re-deciding anything.
 *
 *  ⛔ **CALLER-FACING catalogs only. NOT the grant chooser.**
 *  `buildMcpGrantCatalogLegacyEntries` feeds the owner's per-tool grant
 *  checklist, and filtering THAT by grant is the chicken-and-egg: the owner
 *  could never grant an op because an ungranted op would not be shown. The two
 *  are different questions — *what may this caller invoke* vs *what may the
 *  owner grant* — and only the first is derived from the contract. */
export const visibleRawOps = (
  universe: readonly RawOpToolDescriptor[],
  isGranted: (grantId: string) => boolean,
): RawOpToolDescriptor[] => universe.filter((d) => isGranted(d.grantId));
