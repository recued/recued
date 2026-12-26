/** 2026-12-22 — a call's fields, by the names its action lists.
 *
 *  A pack's action lists each field with its place in the request: `body.url`, `query.limit`. An AI that has read the list
 *  still writes them as one object for the place (`{ body: { url } }`), or without it (`{ url }`). A closed list refused both.
 *  An open one took the first, and dropped the second on its way to the app: it searched for nothing, and nobody was told.
 *
 *  ⛔ Only what can be read one way is renamed: a name listed in one place and nowhere else, and an object whose every field
 *  is listed. Anything else stays as it was written, and is refused or passed on as before. */

const PLACES: readonly string[] = ['body', 'query', 'header'];

type Fields = [name: string, value: unknown][];

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The fields in an object given for `place`, by their listed names; undefined when one of them has none. */
const fieldsIn = (place: string, value: unknown, listed: ReadonlySet<string>): Fields | undefined => {
  if (!isObject(value)) return undefined;
  const fields: Fields = [];
  for (const [key, field] of Object.entries(value)) {
    const name = `${place}.${key}`;
    const inside: Fields | undefined = listed.has(name) ? [[name, field]] : fieldsIn(name, field, listed);
    if (inside === undefined) return undefined;
    fields.push(...inside);
  }
  return fields.length > 0 ? fields : undefined;
};

/** `own` are names that are the action's though its schema may not list them: an id in the address, the connection. */
export const argsByListedNames = (
  schema: unknown,
  args: Readonly<Record<string, unknown>>,
  own: readonly string[] = [],
): Record<string, unknown> => {
  const listed = new Set(isObject(schema) && isObject(schema.properties) ? Object.keys(schema.properties) : []);
  const fields = Object.entries(args).flatMap(([key, value]): Fields => {
    if (listed.has(key) || own.includes(key)) return [[key, value]];
    const inside = PLACES.includes(key) ? fieldsIn(key, value, listed) : undefined;
    if (inside !== undefined) return inside;
    const [at, ...others] = PLACES.map((place) => `${place}.${key}`).filter((name) => listed.has(name));
    return [[at !== undefined && others.length === 0 ? at : key, value]];
  });
  // Given twice, neither is chosen for the caller.
  return new Set(fields.map(([name]) => name)).size === fields.length ? Object.fromEntries(fields) : { ...args };
};
