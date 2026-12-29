/** 2026-12-26 — the id of an email, a file or a source, as a model writes it into an answer or a call. To it they are 24 or 32
 *  characters without a meaning, copied one by one, and now and then some are lost. Live, on a goal's page: 2 of 418 links,
 *  "your reply sent at 9:19" over an address that opened nothing, for five hours.
 *
 *  Each is part of a hash, so one that is up to three characters from one the model was given is that one: in that run no two of
 *  33,000 pairs were less than 22 apart. ⛔ Only these: a calendar's own ids may differ by a day and mean two events. */

import { levenshtein } from '@recued/contracts';

/** `mail:` in an id, `mail%3A` in an address. */
const ID = /(?<![\w%])(?<kind>mail:|mail%3A|file:|file%3A|src_)(?<hex>[0-9a-f]{21,35})(?![0-9a-f])/giu;
const LENGTH = { mail: 32, file: 32, src: 24 } as const;
const NEAR = 3;

type Kind = keyof typeof LENGTH;
const kindOf = (kind: string): Kind => (kind === 'src_' ? 'src' : kind.slice(0, 4).toLowerCase() as Kind);

/** The ids in what the model was given. `own`: as a record names itself. `linked`: in an address, which may be one that a model
 *  wrote wrong before, on a page it reads again. */
const idsGiven = (given: string): { readonly own: ReadonlySet<string>; readonly linked: ReadonlySet<string> } => {
  const own = new Set<string>(); const linked = new Set<string>();
  for (const { groups } of given.matchAll(ID)) {
    const kind = kindOf(groups!.kind!); const hex = groups!.hex!;
    if (hex.length === LENGTH[kind]) (groups!.kind!.includes('%') ? linked : own).add(`${kind} ${hex}`);
  }
  return { own, linked };
};

/** What a model wrote, with each id it copied wrong as it was given. The same object where there is none. */
export const withCopiedIds = <T>(written: T, given: string): T => {
  let ids: ReturnType<typeof idsGiven> | undefined;
  const right = (whole: string, kind: string, hex: string): string => {
    const id = `${kindOf(kind)} ${hex}`; ids ??= idsGiven(given);
    for (const known of [ids.own, ids.linked]) {
      if (known.has(id)) return whole;
      const near = [...known].filter((one) => levenshtein(one, id) <= NEAR);
      if (near.length === 1) return `${kind}${near[0]!.split(' ')[1]!}`;
    }
    return whole;
  };
  const read = (value: unknown): unknown => {
    if (typeof value === 'string') return value.replace(ID, right);
    if (Array.isArray(value)) { const next = value.map(read); return next.some((one, at) => one !== value[at]) ? next : value; }
    if (value === null || typeof value !== 'object') return value;
    const next = Object.entries(value).map(([key, one]) => [key, read(one)] as const);
    return next.some(([key, one]) => one !== (value as Record<string, unknown>)[key]) ? Object.fromEntries(next) : value;
  };
  return read(written) as T;
};
