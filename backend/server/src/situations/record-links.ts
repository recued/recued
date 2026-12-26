/** 2026-11-30 (the owner: "we can linked it internally … episode.record -> this_earlier_day -> agenda has it on this
 *  date -> link it?", then "go ahead and do all three") — what a record of a day that cites nothing is about, when its
 *  own words say so: one of the owner's pursuits it names ("30 minutes of piano" → Learn piano), or an event on that
 *  day's calendar it names ("Spanish conversation group" → that evening's 19:30 Spanish conversation group).
 *
 *  Measured before it (the anytime replay, 30 runs, the release's Qwen): a pursuit named in the message was linked 9 of
 *  9 times from the app's chat, which looks matching items up for the model, and 4 of 9 from Telegram, which did not.
 *  The server knows the owner's pursuits and every day's agenda, so it links what the words name, the same from every
 *  door. Only a clear match: one candidate, by a word of its own name. A word shared by two is no link. What the words
 *  do not name ("Went for a 5k" for a half marathon) stays the model's to see. */

/** Words a name shares with too much to tell anything by. */
const COMMON: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'my', 'our', 'your', 'to', 'of', 'for', 'and', 'or', 'with', 'in', 'on', 'at', 'by', 'up', 'out', 'off', 'from',
  'do', 'did', 'done', 'get', 'got', 'go', 'went', 'make', 'made', 'take', 'took', 'have', 'had', 'be', 'been', 'was', 'were',
  'learn', 'learning', 'learned', 'learnt', 'practise', 'practice', 'practised', 'practiced', 'practising', 'practicing',
  'improve', 'become', 'keep', 'start', 'started', 'finish', 'finished', 'try', 'tried', 'more', 'better', 'some', 'every',
  'daily', 'weekly', 'monthly', 'day', 'days', 'today', 'yesterday', 'morning', 'evening', 'night', 'week', 'weeks', 'month',
  'year', 'minute', 'minutes', 'min', 'mins', 'hour', 'hours', 'time', 'times', 'session', 'lesson', 'lessons', 'class',
  'just', 'again', 'skipped', 'skip', 'no', 'not', 'too', 'tired', 'this', 'that', 'it', 'all', 'one', 'two', 'three',
  // 2026-12-12 (the owner: "build", of D-342 §57's watch-out) — "into" and "back" named Get back into climbing in lines
  //   about other things. The step check before §57 read two replayed lines as its step ("consider turning the 15:00
  //   strength session into light mobility", "… to get back into it"). On lines no saved season had, a record "Back pain,
  //   skipped the gym" was linked to it, and its milestone idea came from "Look into booking the dentist" when that line
  //   came first (every such line says "into"). A pursuit about one's back is named by its other words ("Fix my back" by
  //   "fix"); a record naming it only by "back" stays the model's to link, as it did 484 of the 497 saved records.
  'into', 'onto', 'back',
]);

/** A word as both sides are compared: lower case, and one common ending taken off ("meditated", "meditating" and
 *  "meditate" all "meditat"; "running" "run"). */
const stem = (word: string): string => {
  let w = word;
  for (const ending of ['ing', 'ed', 'es', 's', 'e']) {
    if (w.length - ending.length >= 3 && w.endsWith(ending)) { w = w.slice(0, -ending.length); break; }
  }
  // "runn" from "running": a doubled last letter is one.
  return w.length >= 4 && w.at(-1) === w.at(-2) ? w.slice(0, -1) : w;
};
/** The words of a text that can tell one thing from another, as stems. */
export const telling = (text: string): Set<string> => new Set((text.toLocaleLowerCase('en').match(/[\p{L}\p{N}]+/gu) ?? [])
  .filter((word) => word.length >= 3 && !COMMON.has(word) && !/^\d+$/u.test(word)).map(stem));

/** The one candidate whose name the words name, if exactly one does: a pursuit by any word of its name, an event by
 *  every word of its title (`all`). Two candidates named, or none: none. */
export const namedIn = <T extends { readonly name: string }>(words: string, candidates: readonly T[], all = false): T | undefined => {
  const said = telling(words);
  if (said.size === 0) return undefined;
  const named = candidates.filter((candidate) => {
    const own = [...telling(candidate.name)];
    return own.length > 0 && (all ? own.every((word) => said.has(word)) : own.some((word) => said.has(word)));
  });
  return named.length === 1 ? named[0] : undefined;
};

/** 2026-12-24 (D-343 §10.62; the owner: "look into those two still go wrong now and then") — the one thing a record's words
 *  name in place of the one it would close (`cited`): "Service boiler" filed under the passport's reminder left the boiler
 *  open, and the chat spoke of the passport alone (live, Agnes). They say all they say of the cited one's name and more:
 *  "Paid the water bill" under "Pay Acme Power bill" says "bill" of both, and "water" of one.
 *  ⛔ One word they share is not enough, unless it is the whole name: "Returned the library books" says "book" of "Book the
 *  dentist". On 40 everyday lists (1,440 ways to say a thing is done), a single word sent 4 records filed right to another
 *  thing; two words sent none, and still caught 99 in 100 filed wrong in words close to the thing's own. */
export const namesAnother = <T extends { readonly name: string }>(words: string, cited: string, others: readonly T[]): T | undefined => {
  const said = telling(words);
  const sharedWith = (name: string): string[] => [...telling(name)].filter((word) => said.has(word));
  const own = sharedWith(cited);
  const named = others.flatMap((other) => {
    const shared = sharedWith(other.name); const size = telling(other.name).size;
    return shared.length > own.length && own.every((word) => shared.includes(word))
      && (shared.length === size || (shared.length >= 2 && shared.length * 2 >= size)) ? [{ other, count: shared.length }] : [];
  });
  const most = named.filter((one) => named.every((another) => another.count <= one.count));
  return most.length === 1 ? most[0]!.other : undefined;
};
