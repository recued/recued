/** D-410 ruling 22 — whose answer continued a held call of the owner's own conversation, when it was a colleague's
 *  (one of the owner's checks asked them): on the call's settled result as `colleague` (`colleagueSettledResult`), so
 *  the conversation says whose answer it was and never reads it as the owner's. */
export interface HeldCallColleague {
  /** The check's name ("Finance's approval"). */
  readonly name: string;
  /** `withdrawn`: the owner stopped waiting. */
  readonly answer: 'yes' | 'no' | 'expired' | 'withdrawn';
  /** The address that answered. */
  readonly by?: string;
}

/** A settled result's colleague; anything else is none. */
export const heldCallColleagueOf = (result: unknown): HeldCallColleague | undefined => {
  if (result === null || typeof result !== 'object') return undefined;
  const colleague = (result as { colleague?: unknown }).colleague;
  if (colleague === null || typeof colleague !== 'object') return undefined;
  const { name, answer, by } = colleague as Record<string, unknown>;
  if (typeof name !== 'string' || name.trim() === '') return undefined;
  if (answer !== 'yes' && answer !== 'no' && answer !== 'expired' && answer !== 'withdrawn') return undefined;
  return { name, answer, ...(typeof by === 'string' && by !== '' ? { by } : {}) };
};

/** D-410 slice 10 — whether a settled result is a call's that went because nobody stopped it in its time (Notify first,
 *  `goUnstopped`, `unstopped` on its result): no one's answer ended its wait, so its card, its conversation and its
 *  automation never read it as the owner's approval. */
export const heldCallUnstopped = (result: unknown): boolean =>
  result !== null && typeof result === 'object' && (result as { unstopped?: unknown }).unstopped === true;
