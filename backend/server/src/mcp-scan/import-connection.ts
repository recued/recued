/** D-418 slice 1 — what Recued saves to run a server the way its app does. It reads nothing and starts nothing.
 *
 *  ⛔ Every value the settings give a server goes into the encrypted half of the connection (`auth`), key or not, so
 *  nothing here has to judge which ones are secret. The half that is shown holds a hosted server's address, and a local
 *  program's command and arguments, with `${NAME}` where an argument held a key. */

import { resolve } from 'node:path';
import type { ConnectionAuth, ConnectionRequirement } from '@recued/contracts';
import { stdioSecretReference } from '@recued/ingredients';

import { SERVER_ADDRESS, fillReferences, wordsOf } from './found-keys.js';
import { PROGRAM_ARGUMENT } from './known-services.js';
import type { FoundServer } from './scan.js';

export interface ServerConnection {
  readonly subtype: 'sse' | 'stdio';
  readonly config: Readonly<Record<string, unknown>>;
  readonly auth: ConnectionAuth;
  /** The variables its settings take a value from that is set nowhere in them. The owner gives these. */
  readonly ask_for: readonly string[];
  readonly key_in_address: boolean;
}

type ValueOf = (name: string, fallback: string | undefined) => string;

const hostedConnection = ({ entry, keys }: FoundServer, address: string, valueOf: ValueOf): Omit<ServerConnection, 'ask_for'> => {
  const headers = Object.entries(entry.headers)
    .map(([header_name, raw]) => ({ header_name, value: fillReferences(raw, valueOf) }))
    .filter(({ value }) => value !== '');
  const written = fillReferences(address, valueOf);
  if (!URL.canParse(written)) return { subtype: 'sse', config: { transport: 'sse', endpoint: written }, auth: { type: 'none' }, key_in_address: false };
  const endpoint = new URL(written);
  const parameters = URL.canParse(address) ? new URL(address).searchParams : new URLSearchParams();
  const secret = [...new Set(parameters.keys())]
    .filter(name => keys.held.some(({ setting }) => setting === name) || parameters.get(name)!.includes('${'));
  // A connection signs in one way, so a single key in the address can be kept apart from it only when no header does.
  const [param_name] = secret;
  const apart = headers.length === 0 && secret.length === 1;
  const auth: ConnectionAuth = apart ? { type: 'query', param_name, value: endpoint.searchParams.get(param_name) ?? '' }
    : headers.length > 0 ? { type: 'header', headers } : { type: 'none' };
  if (apart) endpoint.searchParams.delete(param_name);
  return {
    subtype: 'sse', config: { transport: 'sse', endpoint: endpoint.href }, auth,
    key_in_address: (secret.length > 0 && !apart) || keys.held.some(({ setting }) => setting === SERVER_ADDRESS),
  };
};

/** The name a key from the program's arguments gets: `--api-key` is `API_KEY`. */
const variableNameFor = (setting: string, taken: ReadonlyMap<string, string>): string => {
  const name = setting === PROGRAM_ARGUMENT ? 'ARGUMENT_KEY' : wordsOf(setting).join('_').toUpperCase();
  let free = name;
  for (let n = 2; taken.has(free); n++) free = `${name}_${n}`;
  return free;
};

const programConnection = ({ entry, keys }: FoundServer, program: string, valueOf: ValueOf): Omit<ServerConnection, 'ask_for'> => {
  // An app starts a project's own server in the project's folder. Recued starts it elsewhere, where `.` is another folder.
  const inProject = (text: string): string =>
    entry.project !== undefined && /^\.{1,2}(?:[\\/]|$)/.test(text) ? resolve(entry.project, text) : text;
  const variables = new Map(Object.entries(entry.env)
    .map(([name, raw]) => [name, fillReferences(raw, valueOf)] as const).filter(([, value]) => value !== ''));

  const inArguments = keys.held.filter(({ value }) => entry.args.some(arg => arg.includes(value)));
  for (const { setting, value } of inArguments) {
    // One name for each key, so the owner replaces it in one place.
    if (![...variables.values()].includes(value)) variables.set(variableNameFor(setting, variables), value);
  }
  const nameOf = new Map([...variables].map(([name, value]) => [value, name]));
  /** Longest first: one key can be part of another. */
  const held = inArguments.map(({ value }) => value).sort((a, b) => b.length - a.length);
  const withoutKeys = (text: string): string => {
    const [value, at] = held.map(key => [key, text.indexOf(key)] as const).find(([, index]) => index !== -1) ?? [];
    if (value === undefined || at === undefined) return fillReferences(text, (name, fallback) => {
      const given = valueOf(name, fallback);
      if (given === fallback) return given;
      variables.set(name, given);
      return stdioSecretReference(name);
    });
    return withoutKeys(text.slice(0, at)) + stdioSecretReference(nameOf.get(value)!) + withoutKeys(text.slice(at + value.length));
  };
  const args = entry.args.map(arg => withoutKeys(inProject(arg)));
  return {
    subtype: 'stdio',
    config: { transport: 'stdio', command: inProject(fillReferences(program, valueOf)), args },
    auth: variables.size === 0 ? { type: 'none' }
      : { type: 'env', variables: [...variables].map(([env_name, value]) => ({ env_name, value })) },
    key_in_address: false,
  };
};

/** The server itself as a connection, for one that has no pack in Recued. `given` holds what the owner entered. */
export const serverConnection = (found: FoundServer, given: ReadonlyMap<string, string> = new Map()): ServerConnection => {
  const { env, url, command } = found.entry;
  const missing = new Set<string>();
  const valueOf: ValueOf = (name, fallback) => {
    const beside = Object.hasOwn(env, name) && !env[name].includes('${') ? env[name] : undefined;
    const value = given.get(name) ?? beside ?? fallback;
    if (value === undefined) missing.add(name);
    return value ?? `\${${name}}`;
  };
  const connection = url !== undefined ? hostedConnection(found, url, valueOf) : programConnection(found, command ?? '', valueOf);
  return { ...connection, ask_for: [...missing] };
};

/** How a pack's service takes the key found in the app's settings. Null when its pack signs in another way. */
export const packAuth = ({ auth, vendor }: ConnectionRequirement, key: string): ConnectionAuth | null => {
  if (auth.type === 'bearer') return { type: 'bearer', token: key };
  // Stripe takes its key as the user name and reads no password. A connection has to have one.
  if (auth.type === 'basic' && vendor === 'stripe') return { type: 'basic', username: key, password: 'unused' };
  if (auth.type !== 'header') return null;
  const [header_name] = auth.header_names;
  // Linear takes its personal keys bare, and refuses them after `Bearer`. Its other tokens need the word.
  const value = header_name === 'Authorization' && !key.startsWith('lin_api_') ? `Bearer ${key}` : key;
  return { type: 'header', headers: [{ header_name, value }] };
};
