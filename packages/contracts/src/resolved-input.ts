/** Host-only provenance for an input object obtained through a whole-value ref.
 * JSON cannot forge the symbol. It is omitted by enumeration and serialization,
 * and never grants authority or bypasses locked input filtering. */
const RESOLVED_FIELDS = Symbol('resolved-input-fields');
type MarkedInput = { [RESOLVED_FIELDS]?: ReadonlySet<string> };

export const markResolvedInput = (input: Record<string, unknown>): Record<string, unknown> => {
  const out = { ...input };
  Object.defineProperty(out, RESOLVED_FIELDS, { value: new Set(Object.keys(input)) });
  return out;
};

export const isResolvedInputField = (input: object, key: string): boolean =>
  (input as MarkedInput)[RESOLVED_FIELDS]?.has(key) === true;

/** Mark `keys` of `target` as values, beside any marks it holds already: what a host built from values it holds, which
 *  a ref pass leaves as they are. Used for a catalog gateway's dispatch (`mergeManifestStepInput`). */
export const markResolvedInputFields = (target: Record<string, unknown>, keys: readonly string[]): void => {
  if (keys.length === 0) return;
  const had = (target as MarkedInput)[RESOLVED_FIELDS];
  // The marks are defined once and cannot be redefined: an object that holds some takes the rest in its own set.
  if (had !== undefined) {
    for (const key of keys) (had as Set<string>).add(key);
    return;
  }
  Object.defineProperty(target, RESOLVED_FIELDS, { value: new Set(keys) });
};

/** Input filtering rebuilds the object, so copy only surviving field marks. */
export const copyResolvedInputFields = (input: object, target: Record<string, unknown>): void => {
  const fields = Object.keys(target).filter(key => isResolvedInputField(input, key));
  if (fields.length > 0) Object.defineProperty(target, RESOLVED_FIELDS, { value: new Set(fields) });
};
