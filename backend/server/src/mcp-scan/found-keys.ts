/** D-418 slice 0 — which of a server's settings hold a key, and which only point at one.
 *
 *  ⛔ A `FoundKey` carries the key itself, to tell two accounts of one service apart. `scan.ts` keeps the setting's name
 *  and drops the rest, so a name must never be able to BE a key (`namedArguments`, and `$NAME` in `app-settings.ts`). */

import type { McpServerEntry } from './app-settings.js';
import { PROGRAM_ARGUMENT } from './known-services.js';

/** The name a key gets when it is part of a hosted server's address. */
export const SERVER_ADDRESS = 'its address';

export interface FoundKey {
  /** The setting it is written in, as the file names it. */
  readonly setting: string;
  /** What the server receives it as: the same name, unless a header takes it from another setting. */
  readonly sent_as: string;
  readonly value: string;
}

export interface ServerKeys {
  readonly held: readonly FoundKey[];
  /** The variables the settings take a key from. The key is then not in the file. */
  readonly from_variables: readonly string[];
}

/** What the name of a setting that holds a key ends in. `PGPASSWORD` and `authtoken` run their words together. */
const KEY_NAME = /(?:^| )(?:key|pat|pwd|pass|jwt|bearer|cookie|authorization|credentials?)$|(?:apikey|token|secret|password|passwd|passphrase)$/;
/** Keys that are no secret: a project's short name, and the half of a pair that is published. */
const OPEN_KEY = /(?:^| )(?:project|public|publishable) key$/;

export const wordsOf = (name: string): string[] =>
  name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(word => word !== '');

const namesAKey = (name: string): boolean => {
  const words = wordsOf(name).join(' ');
  return KEY_NAME.test(words) && !OPEN_KEY.test(words);
};

/** How well-known services write their keys, for one under a name that does not say so, or under none. */
const KEY_SHAPE = new RegExp('^(?:gh[opsu]_|github_pat_|glpat-|sk-|[rs]k_(?:live|test)_|xox[abprs]-|xapp-|ntn_|lin_(?:api|oauth)_'
  + '|figd_|sbp_|sntry[su]_|napi_|fc-|tvly-|pplx-|AIza|ya29\\.|eyJ|hf_|npm_|recued_)[\\w.=/+-]{16,}$');
/** A long random part of an address, which is all that keeps some hosted servers private. */
const RANDOM_PART = /^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])[\w=-]{32,}$/;

/** `${NAME}`, `${NAME:-default}`, `${env:NAME}` or `${input:name}`, anywhere in a value. */
const REFERENCES = /\$\{(?:env:|input:)?([\w.-]+)(?::-([^}]*))?\}/g;

/** `text` with each reference in it replaced by what `valueOf` gives for its name and the default written with it. */
export const fillReferences = (text: string, valueOf: (name: string, fallback: string | undefined) => string): string =>
  text.replace(REFERENCES, (_whole, name: string, fallback: string | undefined) => valueOf(name, fallback));
/** The word before a key in an `Authorization` header. It marks what follows as a key, whatever the setting's name. */
const SCHEME = /^(?:bearer|basic|token|sentry-bearer) +(?=\S{8,}$)/i;
/** What a guide writes where the owner's key goes: `<YOUR_KEY>`, `your-bot-token`, `sk-xxxxxxxx`, `...`. */
const PLACEHOLDER = /^<.*>$|^\[.*\]$|\.{3}|…|x{4,}|\*{3,}|(?:^|[\W_])your|(?:^|[\W_])(?:insert|enter|replace|paste|change)[\W_]|[\W_]here$|^(?:changeme|todo)$/i;
const PLAIN_VALUE = /^(?:true|false|yes|no|on|off|none|null|bearer|basic|token|\d{1,9})$/i;
const FILE_PATH = /^(?:~|\.{1,2})?[\\/](?:[^\\/]+[\\/])+[^\\/]*$|^[A-Za-z]:[\\/]/;

type Reading = { readonly value: string } | { readonly variables: readonly string[] } | null;

/** Some settings hold several in one, as JSON: Notion's `OPENAPI_MCP_HEADERS` is `{"Authorization": "Bearer …"}`. */
const readJsonSetting = (raw: string): Reading => {
  try {
    for (const [name, value] of Object.entries(JSON.parse(raw) as Record<string, unknown>)) {
      const reading = typeof value === 'string' ? readSetting(name, value) : null;
      if (reading !== null) return reading;
    }
  } catch { /* not JSON after all, so not a list of settings */ }
  return null;
};

/** What `raw`, written under `name`, is: a key, a pointer to one, or neither. */
const readSetting = (name: string | null, raw: string): Reading => {
  const written = raw.trim();
  if (written.startsWith('{')) return readJsonSetting(written);
  const named = name !== null && namesAKey(name);
  const pointers = [...written.matchAll(REFERENCES)].map(([, variable]) => variable);
  if (pointers.length > 0) {
    const variables = named ? pointers : pointers.filter(namesAKey);
    return variables.length > 0 ? { variables } : null;
  }
  const value = written.replace(SCHEME, '');
  if (value === '' || PLACEHOLDER.test(value) || PLAIN_VALUE.test(value) || FILE_PATH.test(value)) return null;
  return named || value !== written || KEY_SHAPE.test(value) ? { value } : null;
};

/** `--option=value` or `NAME=value`. ⛔ A bare key can end in `==`, and what stands before it would then be printed as a
 *  setting's name: so a name is in one case, and something other than `=` follows its `=`. */
const ASSIGNED = /^(--?[A-Za-z][\w-]*|[A-Z_][A-Z0-9_]*|[a-z_][a-z0-9_]*)=(?!=)(.*)$/s;

/** A program's options and `NAME=value` arguments, by the name each is written with; a bare argument has none. */
export const namedArguments = (args: readonly string[]): [name: string | null, value: string][] => {
  const named: [string | null, string][] = [];
  for (let i = 0; i < args.length; i++) {
    const pair = ASSIGNED.exec(args[i]);
    const next = args[i + 1];
    if (pair !== null) named.push([pair[1], pair[2]]);
    // An option followed by `NAME=value` is `docker run -e NAME=value`: the pair is read on its own turn.
    else if (/^--?[A-Za-z][\w-]*$/.test(args[i]) && next !== undefined && !next.startsWith('-') && !ASSIGNED.test(next)) {
      named.push([args[i], next]);
      i++;
    } else named.push([null, args[i]]);
  }
  return named;
};

/** Headers a program is given as arguments: `--header "Name: value"`. */
export const headerArguments = (args: readonly string[]): [name: string, value: string][] =>
  namedArguments(args)
    .map(([option, given]) => (option === '--header' || option === '-H' ? /^([\w-]+)\s*:\s*(.*)$/s.exec(given) : null))
    .filter(header => header !== null)
    .map(([, name, value]) => [name, value]);

/** A password inside an address: `postgres://user:password@host`. */
const addressPassword = (raw: string): string | null => {
  const password = /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*?:([^/@\s]+)@/i.exec(raw)?.[1];
  return password !== undefined && !password.includes('${') && !PLACEHOLDER.test(password) ? password : null;
};

interface Written {
  readonly setting: string;
  readonly name: string | null;
  readonly raw: string;
}

const inAddress = (url: string | undefined): Written[] =>
  url === undefined || !URL.canParse(url) ? [] : [
    { setting: SERVER_ADDRESS, name: null, raw: url },
    ...[...new URL(url).searchParams].map(([name, raw]) => ({ setting: name, name, raw })),
  ];

const secretPart = (url: string | undefined): string | undefined =>
  url === undefined || !URL.canParse(url) ? undefined
    : new URL(url).pathname.split('/').find(part => KEY_SHAPE.test(part) || RANDOM_PART.test(part));

/** Every place a server's settings can hold a key. Its environment comes last: a header may already have used it. */
const writtenIn = ({ env, headers, args, url }: McpServerEntry): Written[] => [
  ...[...Object.entries(headers), ...headerArguments(args)].map(([name, raw]) => ({ setting: name, name, raw })),
  ...inAddress(url),
  ...namedArguments(args).map(([name, raw]) => ({ setting: name ?? PROGRAM_ARGUMENT, name, raw })),
  ...Object.entries(env).map(([name, raw]) => ({ setting: name, name, raw })),
];

export const keysOf = (entry: McpServerEntry): ServerKeys => {
  const { env, url } = entry;
  const held: FoundKey[] = [];
  const from = new Set<string>();
  const inPath = secretPart(url);
  if (inPath !== undefined) held.push({ setting: SERVER_ADDRESS, sent_as: SERVER_ADDRESS, value: inPath });
  for (const { setting, name, raw } of writtenIn(entry)) {
    if (held.some(key => key.setting === setting)) continue;
    const reading = readSetting(name, raw);
    const value = reading === null ? addressPassword(raw) : 'value' in reading ? reading.value : null;
    if (value !== null) held.push({ setting, sent_as: setting, value });
    for (const variable of reading !== null && 'variables' in reading ? reading.variables : []) {
      // The variable may be set in the same server's settings: then the key is in the file after all.
      const beside = Object.hasOwn(env, variable) ? readSetting(name, env[variable]) ?? readSetting(variable, env[variable]) : null;
      if (beside !== null && 'value' in beside) held.push({ setting: variable, sent_as: setting, value: beside.value });
      else from.add(variable);
    }
  }
  return { held, from_variables: [...from] };
};
