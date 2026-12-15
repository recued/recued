/** D-410 ruling 19 — the AI's advice on the owner's ask (ruling 18's third role, spec §3.8). For an action the owner
 *  switched it on for, Recued's AI reads a held call once, when its ask is raised, and says a few points and a lean. It
 *  changes nothing: the owner decides, and the lean is kept beside the decision, so a later ruling can see how often it
 *  agreed before trusting it with more.
 *
 *  The owner (2026-12-05) chose: only for the actions they switch it on for ("Ones you turn on"); it reads the action
 *  and the message the action answers, marked as the sender's ("Also the message"); it says points and a lean, never
 *  shown as a pass ("Points plus a lean").
 *
 *  ⚠ Model-facing: the prompt and this parser are logged in internal design notes. */

/** The lean: nothing stands out (`routine`), or something does (`closer`). */
export const OWNER_ASK_ADVICE_LEANS = ['routine', 'closer'] as const;
export type OwnerAskAdviceLean = typeof OWNER_ASK_ADVICE_LEANS[number];

/** At most this many points, each at most this long: advice is read at a glance, on a card. */
export const OWNER_ASK_ADVICE_POINTS_MAX = 4;
export const OWNER_ASK_ADVICE_POINT_MAX_CHARS = 200;

/** What the advice read besides the action itself: the message the action answers, and whose it is. */
export interface OwnerAskAdviceRead {
  readonly message?: { readonly from: string };
}

/** The advice on one ask, as its card shows it: still being read, read, or not read and why. */
export type OwnerAskAdviceView =
  | { readonly state: 'reading' }
  | {
      readonly state: 'ready';
      readonly lean: OwnerAskAdviceLean;
      readonly points: readonly string[];
      readonly read: OwnerAskAdviceRead;
    }
  | { readonly state: 'unread'; readonly reason: string };

const objectOf = (body: unknown): Record<string, unknown> | null => {
  let value = body;
  if (typeof value === 'string') {
    const text = value.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '');
    try { value = JSON.parse(text); } catch { return null; }
  }
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
};

/** A model's answer as advice: its points, each on one line and capped, at most four, and its lean. A lean that is not
 *  `routine` is `closer`, a missing one included: an AI may move a decision only toward caution (ruling 18). Null for an
 *  answer that holds no object at all. */
export const parseOwnerAskAdvice = (body: unknown): { lean: OwnerAskAdviceLean; points: string[] } | null => {
  const answer = objectOf(body);
  if (answer === null) return null;
  const lean: OwnerAskAdviceLean = answer.lean === 'routine' ? 'routine' : 'closer';
  const points = (Array.isArray(answer.points) ? answer.points : [])
    .filter((point): point is string => typeof point === 'string')
    .map((point) => point.replace(/\s+/gu, ' ').trim())
    .filter((point) => point.length > 0)
    .slice(0, OWNER_ASK_ADVICE_POINTS_MAX)
    .map((point) => point.length > OWNER_ASK_ADVICE_POINT_MAX_CHARS
      ? `${point.slice(0, OWNER_ASK_ADVICE_POINT_MAX_CHARS - 1)}…` : point);
  return { lean, points };
};
