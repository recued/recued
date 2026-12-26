/** Which of the author's own calls a lowered one stands for. The decomposer adds a pack's plain list of fields to a copy of the
 *  call, and a finding about a call is shown where its author wrote it only when the two are known to be one. */
const authored = new WeakMap<object, object>();

/** `lowered`, kept as made from `own`. */
export const loweredFrom = <T extends object>(own: T, lowered: T): T => {
  authored.set(lowered, own);
  return lowered;
};

/** Whether `lowered` is this very call of the author's, as it is or with its fields added. A copy of either is not. */
export const isLoweredFrom = (lowered: unknown, own: object): boolean =>
  lowered === own || (typeof lowered === 'object' && lowered !== null && authored.get(lowered) === own);
