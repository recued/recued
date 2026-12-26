/** D-428 § 5.3 — how an app that takes GraphQL says no to a change: inside a normal answer, with HTTP 200 and `data` in
 *  place, so no status shows it. One reader for the two who need it: the connection adapter takes the connection's keys
 *  out of these words, and the catalog gateway fails the step with them. */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A field's answer that says no: the errors it lists (none when it gives no reason), or undefined when it does not.
 *
 *  Four forms, each one that a shipped pack asks for:
 *  - Shopify lists what is wrong beside the object: `userErrors` (`mediaUserErrors` and the like in other changes of its);
 *  - Wave says `didSucceed: false`, with `inputErrors`;
 *  - Linear says `success: false`;
 *  - Buffer puts an error type in the object's place: `... on MutationError { message }`.
 *  The app's own flag decides where it has one.
 *
 *  ⛔ Ask it about a change only. In a read, `success: false` is data. */
const refusalIn = (answer: unknown, query: string, alone: boolean): Array<Record<string, unknown>> | undefined => {
  if (!isRecord(answer)) return undefined;
  const listed = Object.entries(answer).flatMap(([key, value]) =>
    /^(?:\w*U|u)serErrors$|^inputErrors$/u.test(key) && Array.isArray(value) ? value.filter(isRecord) : []);
  const done = answer.didSucceed ?? answer.success;
  if (typeof done === 'boolean') return done ? undefined : listed;
  if (listed.length > 0) return listed;
  const type = answer.__typename;
  if (typeof type === 'string') return type.endsWith('Error') && /\bon\s+\w*Error\b/u.test(query) ? [answer] : undefined;
  // Without its name, a type is known by the fields it was asked for: here an error's, and those of nothing else. Which
  // of two changes asked for them is not known.
  if (!alone) return undefined;
  const held = Object.keys(answer).sort().join();
  const types = [...query.matchAll(/\bon\s+(\w+)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/gu)]
    .filter(([, , fields]) => fields!.replace(/\{[^{}]*\}/gu, '').match(/\w+/gu)?.sort().join() === held);
  return types.length > 0 && types.every(([, name]) => name!.endsWith('Error')) ? [answer] : undefined;
};

/** What the app says against the change in an answer's `data`, or undefined when no field of it says no. The errors are
 *  the answer's own objects, so taking a key out of one takes it out of the answer. */
export const graphqlRefusal = (body: unknown, query: string): Array<Record<string, unknown>> | undefined => {
  if (!isRecord(body) || !isRecord(body.data)) return undefined;
  const answers = Object.values(body.data);
  const said = answers.map(answer => refusalIn(answer, query, answers.length === 1)).filter(errors => errors !== undefined);
  return said.length > 0 ? said.flat() : undefined;
};

/** One error as a person can use it. Wave's "This field is required." means nothing without its field, so that goes in
 *  front, unless it is a single one that the message names itself (Shopify: "Title can't be blank"). */
export const graphqlRefusalLine = ({ message, field, path }: Record<string, unknown>): string | undefined => {
  if (typeof message !== 'string' || message.trim() === '') return undefined;
  const at = [field ?? path ?? []].flat().filter(part => typeof part === 'string' || typeof part === 'number').map(String);
  if (at[0] === 'input') at.shift();
  return at.length === 0 || (at.length === 1 && message.toLowerCase().includes(at[0]!.toLowerCase()))
    ? message : `${at.join('.')}: ${message}`;
};
