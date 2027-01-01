/** 2026-12-23 — the fields of a pack's direct action: what it lists, what an AI is told of them, and which of a call's would be
 *  lost.
 *
 *  ⛔ The API adapter takes a call's fields by their place (`query.limit`, `body.name`), and a GraphQL server by its query's own
 *  variables. Any other was dropped with nothing said: a change to a ClickUp task was approved with a due date, and only its
 *  name was sent. So an AI reads what its action lists, or how a field is named where it lists none, and a call with a field
 *  that has no place is refused before anyone is asked about it. A recipe's step does not come this way.
 *
 *  ⚠ Model-facing: internal design notes. */

import { createHash } from 'node:crypto';
import { argsByListedNames, isClosedRequestSchema, type ApiExecutionBinding, type IngredientManifest, type RestExecutionBinding } from '@recued/contracts';

type Args = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const callOf = (manifest: IngredientManifest, operation: string): ApiExecutionBinding | undefined =>
  manifest.surfaces?.api?.executes?.[operation];

const namesIn = (schema: unknown): string[] => (isRecord(schema) && isRecord(schema.properties) ? Object.keys(schema.properties) : []);

/** What an action lists of its fields: its own schema, else the list its call carries, from a pack's plain `args` (the
 *  decomposer's `listedArgs`) or an MCP server's own. */
export const listedFields = (manifest: IngredientManifest, operation: string): unknown => {
  const own = manifest.operations?.[operation]?.request_schema;
  if (own !== undefined) return own;
  const call = callOf(manifest, operation);
  switch (call?.kind) {
    case 'rest': return call.request_schema;
    case 'graphql': return call.variables_schema;
    case 'mcp': return call.arguments_schema;
    default: return undefined;
  }
};

/** What an AI is told of an API action that lists no field: the call it makes, and how a field is named. */
const unlistedNote = ({ method, path_template }: RestExecutionBinding): string => {
  const path = path_template.replaceAll(/\{\{\s*([^{}]+?)\s*\}\}/gu, '{$1}');
  return `It calls ${method} ${path} of the app's API, and its fields are not listed here: give each by the API's own name, with "query." before one in the address`
    + ` and "body." before one in the body${path.includes('{') ? ', and one in the path by its name alone' : ''}.`;
};

/** {@link unlistedNote} of an action that needs it; undefined for one that lists its fields. */
export const noteOnFields = (manifest: IngredientManifest, operation: string): string | undefined => {
  const call = callOf(manifest, operation);
  return call?.kind === 'rest' && listedFields(manifest, operation) === undefined ? unlistedNote(call) : undefined;
};

/** A field's name every AI app takes. ⛔ Claude Code leaves a whole action out when one name of it is longer or has another sign,
 *  and tells only its model: 1,132 of the packs' actions had one (`query.filter[name]`, `query.$top`). Measured on 2.1.357. */
const APP_FIELD_NAME = /^[\w.-]{1,64}$/;

/** The names an app is given for the fields whose own it could not take, by the listed one: `query.filter.name` for
 *  `query.filter[name]`. Twilio's `DateSent<` and `DateSent>` stay apart, and two that would read the same get a code each. */
export const appFieldNames = (names: readonly string[]): ReadonlyMap<string, string> => {
  const words = names.map((name) => (APP_FIELD_NAME.test(name) ? name : name
    .replace(/<$/u, '.lt').replace(/>$/u, '.gt').replace(/[^\w.-]+/gu, '.').replace(/\.{2,}/gu, '.').replace(/\.$/u, '')));
  const uses = new Map<string, number>();
  for (const word of words) uses.set(word, (uses.get(word) ?? 0) + 1);
  return new Map(names.flatMap((name, at): [string, string][] => {
    if (APP_FIELD_NAME.test(name)) return [];
    const word = words[at]!;
    return [[name, APP_FIELD_NAME.test(word) && uses.get(word) === 1 ? word
      : `${word.slice(0, 55)}_${createHash('sha256').update(name).digest('hex').slice(0, 8)}`]];
  }));
};

/** A list that says of each array that it holds something. Gemini refuses a whole request over one that does not. */
const arraysHold = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(arraysHold);
  if (!isRecord(node)) return node;
  const out = Object.fromEntries(Object.entries(node).map(([key, value]) => [key, arraysHold(value)]));
  const array = node.type === 'array' || (Array.isArray(node.type) && node.type.includes('array'));
  return array && node.items === undefined ? { ...out, items: {} } : out;
};

/** An action's list as an AI app is given it: every name one it can take, with the API's own beside it. */
export const fieldsForApp = (schema: Readonly<Record<string, unknown>>): Record<string, unknown> => {
  const held = arraysHold(schema) as Record<string, unknown>;
  const names = appFieldNames(namesIn(held));
  if (names.size === 0) return held;
  return {
    ...held,
    properties: Object.fromEntries(Object.entries(held.properties as Record<string, unknown>).map(([name, field]) => {
      const given = names.get(name);
      if (given === undefined) return [name, field];
      const { description, ...rest } = isRecord(field) ? field : {};
      return [given, { ...rest, description: `"${name}" in the API.${typeof description === 'string' ? ` ${description}` : ''}` }];
    })),
    ...(Array.isArray(held.required) ? { required: held.required.map((name) => names.get(name as string) ?? name) } : {}),
  };
};

/** The arguments an action puts in its address (`/crawl/{{id}}`). */
const namesInPath = (call: ApiExecutionBinding | undefined): string[] =>
  call?.kind === 'rest' ? [...call.path_template.matchAll(/\{\{\s*([\w.-]+)/gu)].map(([, name]) => name!) : [];

/** A call's fields by the names its action lists, whichever way the AI wrote them. `own`: names that are the call's though no
 *  action lists them. A field given twice stays as it was written: neither is chosen for the caller. */
export const fieldsAsListed = (manifest: IngredientManifest, operation: string, args: Args, own: readonly string[]): Record<string, unknown> => {
  const listed = listedFields(manifest, operation);
  const shown = new Map([...appFieldNames(namesIn(listed))].map(([name, given]) => [given, name]));
  const named = Object.entries(args).map(([name, value]): [string, unknown] => [shown.get(name) ?? name, value]);
  const once = new Set(named.map(([name]) => name)).size === named.length;
  return argsByListedNames(listed, once ? Object.fromEntries(named) : args, [...own, ...namesInPath(callOf(manifest, operation))]);
};

/** What the API adapter reads of a call besides `query.…`, `header.…`, `body.…` and `body_file.…`. */
const READ_WHOLE = ['body', 'body_raw', 'body_binary', 'timeout_ms'];

/** The fields of a call that would never reach the app. ⛔ Only what is known to be lost: a name the action lists passes even
 *  where it has no place, since its AI did as it was told; an MCP server is given every field and answers for them itself; and
 *  the gateway refuses what a closed list leaves out. */
export const fieldsWithNoPlace = (manifest: IngredientManifest, operation: string, args: Args): string[] => {
  const spec = manifest.operations?.[operation];
  const call = callOf(manifest, operation);
  if (isClosedRequestSchema(spec?.request_schema)) return [];
  const given = Object.keys(args).filter((name) => args[name] !== undefined && args[name] !== null);
  if (call?.kind === 'graphql') {
    const variables = new Set(graphqlVariablesOf(call.query));
    return given.filter((name) => !variables.has(name));
  }
  // A chunked upload is a walk of several calls, each with fields of its own.
  if (call?.kind !== 'rest' || call.upload?.kind === 'chunked') return [];
  const filename = call.response_capture?.filename_source;
  const known = new Set([
    ...READ_WHOLE, ...namesInPath(call), ...namesIn(listedFields(manifest, operation)),
    call.upload?.arg, ...Object.values(call.upload?.tus?.metadata ?? {}), spec?.record_id_arg, ...(filename?.kind === 'arg' ? [filename.arg] : []),
  ]);
  return given.filter((name) => !known.has(name) && !/^(?:query|header|body|body_file)\../u.test(name));
};

/** The variables a GraphQL query declares (`query ($first: Int)`). */
export const graphqlVariablesOf = (query: string): string[] => [...query.matchAll(/\$(\w+)\s*:/gu)].map(([, name]) => name!);

/** How many of an action's fields a refusal names: those that end as a refused one does come first. */
const NAMED_MAX = 40;

/** What the AI reads when {@link fieldsWithNoPlace} finds some: that nothing was sent, and how each is named. `forApp`: it
 *  knows them by {@link appFieldNames}. */
export const noPlaceRefusal = (manifest: IngredientManifest, operation: string, lost: readonly string[], forApp: boolean): string => {
  const call = callOf(manifest, operation);
  const one = lost.length === 1;
  const refused = `Nothing was sent: ${lost.map((name) => `"${name}"`).join(', ')} ${one ? 'has' : 'have'} no place in this call, so the app would not get ${one ? 'it' : 'them'}.`;
  const names = call?.kind === 'graphql' ? graphqlVariablesOf(call.query) : namesIn(listedFields(manifest, operation));
  if (names.length === 0) return `${refused} ${call?.kind === 'rest' ? unlistedNote(call) : 'It takes no fields.'}`;
  const ends = (name: string): boolean => lost.some((field) => name.split('.').at(-1) === field);
  const given = forApp ? appFieldNames(names) : new Map<string, string>();
  const near = [...names.filter(ends), ...names.filter((name) => !ends(name))].map((name) => given.get(name) ?? name);
  const listed = `${near.slice(0, NAMED_MAX).join(', ')}${near.length > NAMED_MAX ? `, and ${String(near.length - NAMED_MAX)} more` : ''}`;
  return call?.kind === 'graphql'
    ? `${refused} It takes: ${listed}.`
    : `${refused} Its listed fields: ${listed}. Give one the list leaves out by the API's own name, with "query." before one in the address and "body." before one in the body.`;
};
