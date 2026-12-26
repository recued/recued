/** D-418 slice 2 — takes one MCP server out of the text of an app's settings, and puts it back (D-418 §6).
 *
 *  Only the server's own text goes or comes: its neighbours, their layout and their comments stay as they are.
 *
 *  ⛔ EVERY EDIT IS READ BACK BEFORE IT IS USED. The result has to hold exactly what the settings held, with that one
 *  server gone or back. A file written in a way this does not follow is refused, not guessed at. */

import { isDeepStrictEqual } from 'node:util';
import toml from '@iarna/toml';

/** Where an app's settings have a server. */
export interface ServerPlace {
  readonly format: 'json' | 'toml';
  /** The way to the object that holds the servers. */
  readonly servers: readonly string[];
  readonly name: string;
}

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

/** An app's settings can be an empty file, which JSON has no reading for. */
const readable = (text: string, format: ServerPlace['format']): string => (format === 'json' && text.trim() === '' ? '{}' : text);

const read = (text: string, format: ServerPlace['format']): unknown =>
  (format === 'json' ? JSON.parse(readable(text, format)) : toml.parse(text));

/** The settings in `text` after `change` was made to its servers; null when something else is in their place. */
const changed = (text: string, { format, servers }: ServerPlace, change: (all: Fields) => void): Fields | null => {
  const settings = read(text, format);
  let at = settings;
  for (const step of servers) {
    if (!isFields(at)) return null;
    at = at[step] ??= {};
  }
  if (!isFields(at) || !isFields(settings)) return null;
  change(at);
  return settings;
};

/** In TOML the last server's table takes the empty `mcp_servers` with it. */
const withoutEmpty = (settings: unknown, { format, servers: [first] }: ServerPlace): unknown => {
  if (format !== 'toml' || !isFields(settings) || !isDeepStrictEqual({ ...settings[first] as object }, {})) return settings;
  const { [first]: _, ...rest } = settings;
  return rest;
};

const holdsJust = (text: string, wanted: unknown, place: ServerPlace): boolean =>
  isDeepStrictEqual(withoutEmpty(read(text, place.format), place), withoutEmpty(wanted, place));

// ── JSON ─────────────────────────────────────────────────────────────────────────────────────────

/** One `"name": value`: where it starts and ends in the text, and the token its value starts with. */
interface Member { readonly name: string; readonly start: number; readonly end: number; readonly value: number }

/** An object: its text between the braces, and its members. */
interface Members { readonly open: number; readonly close: number; readonly all: readonly Member[] }

const TOKEN = /"(?:[^"\\]|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g;

/** The token after the value that starts at `at`. */
const after = (tokens: readonly RegExpExecArray[], at: number): number => {
  let next = at;
  let depth = 0;
  do {
    const [token] = tokens[next++];
    if (token === '{' || token === '[') depth++;
    if (token === '}' || token === ']') depth--;
  } while (depth > 0);
  return next;
};

/** The object at `path` from the value that starts at `at`. The text is one that JSON.parse takes. */
const membersAt = (tokens: readonly RegExpExecArray[], at: number, [step, ...further]: readonly string[]): Members | null => {
  if (tokens[at][0] !== '{') return null;
  const all: Member[] = [];
  let next = at + 1;
  while (tokens[next][0] !== '}') {
    if (tokens[next][0] === ',') next++;
    const [name, value] = [tokens[next], next + 2];
    next = after(tokens, value);
    all.push({ name: JSON.parse(name[0]) as string, start: name.index, end: tokens[next - 1].index + tokens[next - 1][0].length, value });
  }
  if (step === undefined) return { open: tokens[at].index + 1, close: tokens[next].index, all };
  const inside = all.findLast(({ name }) => name === step);
  return inside === undefined ? null : membersAt(tokens, inside.value, further);
};

const jsonMembers = (text: string, path: readonly string[]): Members | null => membersAt([...text.matchAll(TOKEN)], 0, path);

/** What to cut so that the member goes with its comma: the one before it, or the one after it when it is the first. */
const cutOf = ({ open, close, all }: Members, at: number): readonly [number, number] => {
  if (at > 0) return [all[at - 1].end, all[at].end];
  return all.length > 1 ? [all[0].start, all[1].start] : [open, close];
};

const jsonWithout = (text: string, { servers, name }: ServerPlace): { rest: string; kept: string } | null => {
  const members = jsonMembers(text, servers);
  const at = members?.all.findIndex(member => member.name === name) ?? -1;
  if (members === null || at === -1) return null;
  const [from, to] = cutOf(members, at);
  return { rest: text.slice(0, from) + text.slice(to), kept: text.slice(members.all[at].start, members.all[at].end) };
};

/** Adds a member at the end of the object at `path`, laid out as the ones before it. */
const jsonWith = (text: string, path: readonly string[], member: string): string => {
  const members = jsonMembers(text, path);
  if (members === null) return jsonWith(jsonWith(text, path.slice(0, -1), `${JSON.stringify(path.at(-1))}: {}`), path, member);
  const { open, close, all } = members;
  const [last, before] = [all.at(-1), all.at(-2)];
  if (last !== undefined) {
    const gap = before === undefined ? `,${text.slice(open, last.start)}` : text.slice(before.end, last.start);
    return text.slice(0, last.end) + gap + member + text.slice(last.end);
  }
  const [indent] = /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', open - 1) + 1, open)) ?? [''];
  return `${text.slice(0, open)}\n${indent}  ${member}\n${indent}${text.slice(close)}`;
};

// ── TOML ─────────────────────────────────────────────────────────────────────────────────────────

/** The table a line opens, `[a."b c"]` as `['a', 'b c']`; null for any other line. */
const tableOf = (line: string): string[] | null => {
  if (!/^\s*\[/.test(line)) return null;
  const names: string[] = [];
  try {
    let at: unknown = toml.parse(line.trim());
    for (;;) {
      if (Array.isArray(at)) [at] = at;
      const [name] = Object.keys(at as Fields);
      if (name === undefined) return names;
      names.push(name);
      at = (at as Fields)[name];
    }
  } catch {
    return null;
  }
};

/** A server is its table and the tables under it, wherever they are. What follows the last of its lines, an empty line or
 *  a comment, belongs to the table after it. */
const tomlWithout = (text: string, { servers, name }: ServerPlace): { rest: string; kept: string } | null => {
  const path = [...servers, name];
  const [rest, kept, undecided]: string[][] = [[], [], []];
  let own = false;
  for (const line of text.split('\n')) {
    const table = tableOf(line);
    if (table !== null) own = path.every((step, at) => table[at] === step);
    if (own && /^\s*(#|$)/.test(line)) undecided.push(line);
    else (own ? kept : rest).push(...undecided.splice(0), line);
  }
  return kept.length === 0 ? null : { rest: [...rest, ...undecided].join('\n'), kept: kept.join('\n') };
};

const tomlWith = (text: string, tables: string): string => `${[text.trimEnd(), tables].filter(part => part !== '').join('\n\n')}\n`;

// ── The two edits ────────────────────────────────────────────────────────────────────────────────

/** The server in the text that was kept of it, as the app reads it. */
const serverIn = (kept: string, { format, servers, name }: ServerPlace): unknown => {
  if (format === 'json') return (JSON.parse(`{${kept}}`) as Fields)[name];
  return [...servers, name].reduce<unknown>((at, step) => (at as Fields)[step], toml.parse(kept));
};

/** Whether the settings have a server of that name there. */
export const hasServer = (text: string, place: ServerPlace): boolean => {
  let there = false;
  changed(text, place, (all) => { there = Object.hasOwn(all, place.name); });
  return there;
};

/** Whether the server the settings have there is the one that was kept, whatever its layout is now. */
export const hasKept = (text: string, place: ServerPlace, kept: string): boolean => {
  let same = false;
  changed(text, place, (all) => { same = isDeepStrictEqual(all[place.name], serverIn(kept, place)); });
  return same;
};

/** The settings without the server, and the server's own text. Null when only it cannot be taken out. */
export const takeServerOut = (text: string, place: ServerPlace): { readonly rest: string; readonly kept: string } | null => {
  if (!hasServer(text, place)) return null;
  const edit = place.format === 'json' ? jsonWithout(text, place) : tomlWithout(text, place);
  const wanted = changed(text, place, (all) => { delete all[place.name]; });
  return edit !== null && holdsJust(edit.rest, wanted, place) ? edit : null;
};

/** The settings with the server back. Null when they already have one of that name, or it cannot be put there. */
export const putServerBack = (text: string, place: ServerPlace, kept: string): string | null => {
  if (hasServer(text, place)) return null;
  const wanted = changed(text, place, (all) => { all[place.name] = serverIn(kept, place); });
  if (wanted === null) return null;
  const back = place.format === 'json' ? jsonWith(readable(text, place.format), place.servers, kept) : tomlWith(text, kept);
  return holdsJust(back, wanted, place) ? back : null;
};
