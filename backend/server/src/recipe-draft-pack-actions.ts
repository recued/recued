/** D-428 §5.3 (2026-12-25) — the packs' actions the AI that writes a recipe is told of, beside Recued's own.
 *
 *  It was told of none, so a job done with a pack's own actions (an office file, a CRM record) could only become a recipe
 *  that did without them. ⛔ Not every installed pack's: a pack has up to 100 actions. The ones this work used, by a direct
 *  call, a recipe it ran or the draft being revised, and those of a pack the owner names in their instruction.
 *
 *  ⚠ Model-facing: internal design notes. */

import {
  ACCT_ALIAS_VALUES,
  CANONICAL_OP_TOOL_PREFIX,
  RAW_OP_TOOL_PREFIX,
  parseOpId,
  type IngredientManifest,
  type RecipeDefinition,
} from '@recued/contracts';
import {
  lowerOpStepRecipe,
  parseRecipe,
  slotSettingName,
  type PackOpResolution,
  type ValidationIssue,
} from '@recued/recipes';

import type { CanonicalOpToolDescriptor } from './canonical-op-tool-catalog.js';
import type { RecipeDraftDeps } from './execution-case-recipe-draft.js';
import { checkInlineOpSteps } from './op-step-save-check.js';
import { buildPackOpResolution, type InstalledPackScan } from './pack-inventory.js';
import { listedFields, noteOnFields } from './raw-op-fields.js';
import { recipeOpReader } from './raw-op-tool-catalog.js';

/** How much of a draft's prompt the packs may take, in characters. Of the shipped packs, a whole list is 3,700 at the
 *  median and 32,000 at most; the fields of one action 250 and 18,400. */
export const DRAFT_PACK_LINES_MAX = 24_000;
export const DRAFT_PACK_FIELDS_MAX = 12_000;
/** The names of one action's fields on its line. */
const LINE_FIELDS_MAX = 300;

const ACCOUNTING: ReadonlySet<string> = new Set(ACCT_ALIAS_VALUES);

/** The op a recipe's step names for a pack's action that was called directly; undefined for any other tool. */
export const packActionOp = (tool: string): string | undefined => {
  if (tool.startsWith(RAW_OP_TOOL_PREFIX)) return tool.slice(RAW_OP_TOOL_PREFIX.length);
  if (!tool.startsWith(CANONICAL_OP_TOOL_PREFIX)) return undefined;
  const op = tool.slice(CANONICAL_OP_TOOL_PREFIX.length);
  return `core.${ACCOUNTING.has(op.split('.')[0]!) ? 'acct' : 'crm'}.${op}`;
};

export interface DraftPackSources {
  scanInstalledPacks: InstalledPackScan;
  getManifest: (slug: string) => IngredientManifest | null;
  /** The vendor-neutral actions a connection serves now. */
  canonicalTools?: () => readonly CanonicalOpToolDescriptor[];
}

type StepsOf = { readonly steps?: readonly unknown[] } | null | undefined;

export interface DraftPackWork {
  /** The tools the job called, by their names in Chat. */
  tools: readonly string[];
  /** The recipes it ran, and the draft being revised. */
  recipes: readonly StepsOf[];
  /** What the owner asks for: a pack it names is listed too. */
  instruction: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const propertiesOf = (schema: unknown): string[] =>
  (isRecord(schema) && isRecord(schema.properties) ? Object.keys(schema.properties) : []);

const cut = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** A line as Recued's own ops have it. ⛔ With what a step answers with on it: said only above the list, 2 of 6 drafts read
 *  `.text` of an app's reply (2026-12-25). */
const lineOf = (op: string, risk: string, fields: readonly string[], answer: string, what: string): string =>
  `- ${op} (${risk})${fields.length > 0 ? ` args: ${cut(fields.join(', '), LINE_FIELDS_MAX)}` : ''} → ${answer} — ${what}`;

/** What a step with a pack's action answers with: a records pack's, a local program's, an app's. */
const answerOf = (manifest: IngredientManifest): string => {
  if (manifest.surfaces?.records !== undefined) return 'record, or records for a list';
  return manifest.surfaces?.api === undefined ? 'stdout, file_ref' : 'result';
};

/** A pack's name as its owner has it: what it signs in to says it ("HubSpot"), else its id in words ("home assistant"). A
 *  catalog's own name is made from the id ("Hubspot Catalog"). */
const packNames = (scanInstalledPacks: InstalledPackScan): ((pack_ref: string) => string) => {
  const names = new Map(scanInstalledPacks().flatMap(({ segments: [pack], value }): [string, string][] => {
    const signIn = isRecord(value) ? value.sign_in : undefined;
    return pack !== undefined && isRecord(signIn) && typeof signIn.name === 'string' ? [[pack, signIn.name]] : [];
  }));
  return (pack_ref) => {
    const pack = pack_ref.slice(pack_ref.indexOf('.') + 1);
    return names.get(pack) ?? pack.replaceAll('-', ' ');
  };
};

/** Whether a text has a name in it, as words of their own. */
const says = (text: string, name: string): boolean => {
  const words = (value: string): string => ` ${value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')} `;
  return words(name).trim() !== '' && words(text).includes(words(name));
};

/** The packs' part of the prompt: '' when this work touched none. `firstSentence` is the one Recued's own ops are cut with. */
export const packActionsForDraft = (
  sources: DraftPackSources, work: DraftPackWork, firstSentence: (text: string) => string,
): string => {
  const resolution = buildPackOpResolution(sources.scanInstalledPacks, sources.getManifest);
  const opsOf = recipeOpReader(resolution);
  const used = new Set([
    ...work.tools.flatMap((tool) => packActionOp(tool) ?? []),
    ...work.recipes.flatMap((recipe) => opsOf(recipe)),
  ]);
  const refs = new Set([...used].flatMap((op) => {
    const parsed = parseOpId(op);
    return parsed?.tier === 'pack' && resolution.has(parsed.pack_ref) ? [parsed.pack_ref] : [];
  }));
  const usedRefs = refs.size;
  const nameOf = packNames(sources.scanInstalledPacks);
  for (const ref of resolution.keys()) if (says(work.instruction, nameOf(ref))) refs.add(ref);

  const out: string[] = [];
  const fields: string[] = [];
  let left = DRAFT_PACK_LINES_MAX;
  let fieldsLeft = DRAFT_PACK_FIELDS_MAX;
  const listed = new Set<string>();
  for (const [at, ref] of [...refs].entries()) {
    const { catalog_slug } = resolution.get(ref)!;
    // One app under two ids (a records pack's own and its generated one), of which the work used at most one.
    if (at >= usedRefs && listed.has(catalog_slug)) continue;
    const manifest = sources.getManifest(catalog_slug)!;
    const operations = Object.entries(manifest.operations ?? {});
    const isUsed = (operation: string): boolean => used.has(`${ref}.${operation}`);
    const lines: string[] = [];
    // The used ones first, so that they are never the ones cut.
    for (const [operation, spec] of [...operations].sort(([a], [b]) => Number(isUsed(b)) - Number(isUsed(a)))) {
      const op = `${ref}.${operation}`;
      const schema = listedFields(manifest, operation);
      const line = lineOf(op, spec.risk_tier, propertiesOf(schema), answerOf(manifest), firstSentence(spec.description ?? ''));
      if (line.length > left) break;
      left -= line.length;
      lines.push(line);
      const told = schema === undefined ? noteOnFields(manifest, operation) : JSON.stringify(schema);
      if (!isUsed(operation) || told === undefined || told.length > fieldsLeft) continue;
      fieldsLeft -= told.length;
      fields.push(`- ${op}: ${told}`);
    }
    if (lines.length === 0) break;
    listed.add(catalog_slug);
    out.push(`${nameOf(ref)}:`, ...lines,
      ...(lines.length < operations.length ? [`  (${operations.length - lines.length} more are not listed)`] : []));
  }

  const kinds = new Set([...used].flatMap((op) => /^core\.(?:crm|acct)\.([^.]+)\./u.exec(op)?.[1] ?? []));
  const neutral = kinds.size === 0 ? [] : (sources.canonicalTools?.() ?? []).filter((one) => kinds.has(one.alias));
  if (neutral.length > 0) {
    out.push('Records in a connected CRM or accounting app:',
      ...neutral.map((one) => {
        const args = isRecord(one.inputSchema) && isRecord(one.inputSchema.properties) ? one.inputSchema.properties.args : undefined;
        return lineOf(packActionOp(one.wireName)!, one.classification, propertiesOf(args),
          `the ${one.verb === 'search' ? 'list' : 'record'} itself, "{{step.<id>}}"`, `${one.title}.`);
      }));
  }
  if (out.length === 0) return '';
  return [
    'Also available: actions of packs the owner has installed. Use one as a step by its id, like any other op.',
    '- "result" is the app\'s whole reply, an object, and what is in it is not listed here. Never put that object into a cell,'
    + ' a field or a text. Read a field inside it only when you are sure of that app\'s own format; otherwise pass the whole'
    + ' "{{step.<id>.result}}" to core.ai.extract and use the fields that step returns.',
    '- Give it no connection and no account: Recued uses the one the owner chose.',
    ...out,
    ...(fields.length > 0 ? ['The fields of the ones this work used, as JSON Schema or as their app names them:', ...fields] : []),
  ].join('\n');
};

/** A setting a step reads its connection from. */
const SETTING = /^\{\{\s*config\.(\w+)\s*\}\}$/u;

/** Gives each step that uses an MCP server's pack the connection setting it needs. ⛔ Only a pack that signs in to an API
 *  goes without one (D-320 ruling 4): such a step was refused at every run, in all 30 drafts for an office job, until later
 *  on 2026-12-25. Written here, not asked of the AI, which cannot tell one kind of pack from the other. Left empty, a run
 *  takes the connection the owner chose for the pack. */
export const withPackConnections = (
  recipe: RecipeDefinition, resolution: PackOpResolution, sources: DraftPackSources,
): RecipeDefinition => {
  const variables = { ...recipe.variables } as Record<string, unknown>;
  const isConnection = (name: string | undefined): name is string => {
    const setting = name === undefined ? undefined : variables[name];
    return isRecord(setting) && setting.type === 'connection' && setting.connection_kind === 'mcp';
  };
  const nameOf = packNames(sources.scanInstalledPacks);
  const connected = <T extends object>(step: T): T => {
    const { op, connection } = step as { op?: unknown; connection?: unknown };
    const parsed = typeof op === 'string' ? parseOpId(op) : null;
    if (parsed?.tier !== 'pack') return step;
    const catalog = resolution.get(parsed.pack_ref)?.catalog_slug;
    if (catalog === undefined || sources.getManifest(catalog)?.surfaces?.api?.transport !== 'mcp') return step;
    // A draft being revised has it already.
    if (typeof connection === 'string' && isConnection(SETTING.exec(connection)?.[1])) return step;
    const own = slotSettingName(parsed.pack_ref.slice(parsed.pack_ref.indexOf('.') + 1));
    let name = own;
    for (let n = 1; name in variables && !isConnection(name); n += 1) name = `${own}_connection${n === 1 ? '' : `_${n}`}`;
    variables[name] ??= { label: `${nameOf(parsed.pack_ref)} connection`, type: 'connection', connection_kind: 'mcp', default: '' };
    return { ...step, connection: `{{config.${name}}}` };
  };
  const steps = recipe.steps.map(connected);
  const prefetch_steps = recipe.prefetch_steps?.map(connected);
  return { ...recipe, variables: variables as RecipeDefinition['variables'], steps, ...(prefetch_steps ? { prefetch_steps } : {}) };
};

/** The steps of a draft that cannot run on this server: in the words of the check a save makes; an action no installed pack
 *  has, which a save lets through, since the pack may come later (a draft names one only where its AI made it up); and what
 *  a run finds. ⛔ A run checks each step as the ingredient it becomes, and refuses what a save only warns of: 5 of 101
 *  drafts were saved with such a fault and never ran (2026-12-25). */
export const draftStepsThatCannotRun = (recipe: RecipeDefinition, resolution: PackOpResolution): string[] => {
  const faults = [
    ...checkInlineOpSteps(recipe).errors,
    ...recipeOpReader()(recipe).flatMap((op) => {
      const parsed = parseOpId(op);
      return parsed?.tier !== 'pack' || resolution.get(parsed.pack_ref)?.operations.has(parsed.operation) ? []
        : [`step op "${op}" is not an action of an installed pack`];
    }),
  ];
  if (faults.length > 0) return faults;
  const run = parseRecipe(lowerOpStepRecipe(recipe, resolution));
  if (run.ok) return [];
  // Said of the step as it is written, where the save's check has the same fault.
  const at = ({ code, path }: ValidationIssue): string => `${code} ${path.replace(/^(\w+\[\d+\])\.input\b/u, '$1.args')}`;
  const written = new Map(parseRecipe(recipe).issues.map((issue) => [at(issue), issue]));
  return run.issues.filter((issue) => issue.severity === 'error').map((issue) => {
    const { path, message } = written.get(at(issue)) ?? issue;
    return `${path}: ${message}`;
  });
};

/** A draft as it comes back from its AI: given what its packs' steps need, and checked as a save and a run will check it. */
export const parsePackDraft = (value: unknown, sources: DraftPackSources): ReturnType<RecipeDraftDeps['parse']> => {
  const parsed = parseRecipe(value);
  if (!parsed.ok) return { ok: false, issues: parsed.issues };
  const resolution = buildPackOpResolution(sources.scanInstalledPacks, sources.getManifest);
  const recipe = withPackConnections(parsed.recipe, resolution, sources);
  const faults = draftStepsThatCannotRun(recipe, resolution).map((message) => ({ message, severity: 'error' }));
  return { ok: faults.length === 0, recipe, issues: [...faults, ...parsed.issues] };
};
