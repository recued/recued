/** D-419 §5.11 — what a step would reach: the people it writes to and the records it changes. A goal does not do what an
 *  approval already holds, or what its owner just refused, another way; this is how the server tells, whatever a model
 *  says of it.
 *
 *  Read from what the step was held with, so it can name more than the step reaches (an address in an email's text). Then
 *  the goal leaves one thing more to its owner, never one less. */

import { FREE_MAIL_DOMAINS } from '../housekeeping/producers/_free-mail-domains.js';

const ADDRESS = /[^\s<>"'()[\]{},;:|\\/]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/giu;
const TARGETS_MAX = 60;
const PERSON = 'to:';
const RECORD = 'id:';
const NAME = 'name:';

/** One address as a target. */
export const goalAddressTarget = (address: string): string => `${PERSON}${address.trim().toLowerCase()}`;
/** One name in a question for the web as a target: a no to it is one to the same name in other words. */
export const goalNameTarget = (name: string): string => `${NAME}${name.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase()}`;
/** The names among them. */
export const goalTargetNames = (targets: readonly string[]): string[] => targets.flatMap((one) => (one.startsWith(NAME) ? [one.slice(NAME.length)] : []));
/** The address among what a step works on. */
export const goalTargetAddress = (targets: readonly string[]): string | undefined => targets.find((one) => one.startsWith(PERSON))?.slice(PERSON.length);

const PACK = 'adds:';
/** The pack that a task asks its owner to add (§5.14). ⛔ Never one that is there: a task may open that one's page for something
 *  else to do in it. */
export const goalPackTarget = (slug: string): string => `${PACK}${slug}`;
export const goalTargetPack = (targets: readonly string[]): string | undefined => targets.find((one) => one.startsWith(PACK))?.slice(PACK.length);

/** Where things are kept. The id of one of these says where a step works, not on what, unless the step is about the place
 *  itself. A word that is missing here is taken for the thing: then the goal asks for less, never for more. */
const PLACES = new Set(['app', 'application', 'base', 'board', 'calendar', 'cluster', 'collection', 'column', 'database', 'dataset', 'db', 'drive', 'environment',
  'folder', 'form', 'group', 'index', 'list', 'location', 'org', 'organisation', 'organization', 'pipeline', 'project', 'repo', 'repository', 'section', 'server',
  'sheet', 'shop', 'site', 'space', 'spreadsheet', 'stage', 'store', 'table', 'team', 'tenant', 'view', 'workspace']);
const CREATES = /(?:^|[._-])(?:add|append|create|import|insert|new)(?:$|[._-])/u;
const ID = /[._-]?(?:id|gid|sid|uid|guid|uuid)(?:_or_[a-z]+)?$/iu;

const singular = (word: string): string => word.toLowerCase().replace(/[^a-z]/gu, '').replace(/ies$/u, 'y').replace(/s$/u, '');
/** What an argument is the id of, as one word: "deal" of `deal_id`, `dealId` and `idDeal`, "" of a bare `id`. Undefined when
 *  its name does not say it is one. */
const idOf = (argument: string): string | undefined => {
  const name = argument.split('.').at(-1)!;
  if (/^id[A-Z]/u.test(name)) return singular(name.slice(2));
  return /(?:^|[_-])(?:id|gid|sid|uid|guid|uuid)$/iu.test(name) || /[a-z0-9]I[dD]$/u.test(name) ? singular(name.replace(ID, '')) : undefined;
};

/** Where an app's action finds what it works on, as its own path says ("/bases/{{base_id}}/{{table}}/{{record_id}}"): the
 *  argument that names the record, and those that only say where it is kept. */
export interface GoalActionPath { readonly record?: string; readonly places: readonly string[] }

export const goalActionPath = (operation: string, path: string): GoalActionPath => {
  const params = [...path.matchAll(/\{\{\s*([^{}|\s]+)[^{}]*\}\}/gu)];
  const last = params.pop();
  const places = params.map(([, name]) => name!);
  if (last === undefined) return { places };
  const name = last[1]!;
  // "/boards/{{id}}/cards" names a board by the word before it.
  const thing = singular(name.replace(ID, '')) || singular(path.slice(0, last.index).match(/([a-z][\w-]*)\/$/iu)?.[1] ?? '');
  // Something new in a place is not the place: two rows added to one table are two things.
  return CREATES.test(operation) && PLACES.has(thing) ? { places: [...places, name] } : { record: name, places };
};

/** Every address in a held step, and every record it names by an id. */
export const goalTargetsOf = (held: unknown, path?: GoalActionPath): string[] => {
  const out = new Set<string>();
  const isRecord = (name: string): boolean => {
    if (name === path?.record) return true;
    const thing = path?.places.includes(name) === true ? undefined : idOf(name);
    return thing !== undefined && !PLACES.has(thing);
  };
  const walk = (value: unknown, name: string, depth: number): void => {
    if (out.size >= TARGETS_MAX || depth > 12) return;
    if (typeof value === 'string') {
      for (const [address] of value.matchAll(ADDRESS)) out.add(goalAddressTarget(address.replace(/\.+$/u, '')));
      if (value.trim() !== '' && isRecord(name)) out.add(`${RECORD}${value.trim()}`);
    } else if (typeof value === 'number') {
      if (isRecord(name)) out.add(`${RECORD}${String(value)}`);
    } else if (Array.isArray(value)) for (const each of value) walk(each, name.replace(/s$/u, ''), depth + 1);
    else if (value !== null && typeof value === 'object') for (const [key, each] of Object.entries(value)) walk(each, key, depth + 1);
  };
  walk(held, '', 0);
  return [...out];
};

const domainOf = (address: string): string => address.slice(address.lastIndexOf('@') + 1);

/** Whether two steps reach the same person, the same company or the same record. Two people at one company are the same
 *  client: with a reminder to Acme's accounts waiting, a goal does not write to Acme's director instead. `mine`, the
 *  owner's own addresses, are in every email they send, so neither they nor their colleagues' domain say anything. */
export const goalTargetsMeet = (a: readonly string[], b: readonly string[], mine: readonly string[] = []): boolean => {
  const own = new Set(mine.map(goalAddressTarget)); const home = new Set(mine.map((address) => domainOf(address.toLowerCase())));
  const company = (target: string): string | undefined => {
    if (!target.startsWith(PERSON)) return undefined;
    const domain = domainOf(target);
    return FREE_MAIL_DOMAINS.has(domain) || home.has(domain) ? undefined : domain;
  };
  const held = new Set(b.filter((target) => !own.has(target)));
  const companies = new Set([...held].flatMap((target) => company(target) ?? []));
  return a.some((target) => held.has(target) || companies.has(company(target) ?? ''));
};
