/** D-419 §5.14 — the right pack for what somebody wants, when the search by names and tags (`match.ts`) found none.
 *
 *  That search needs the rarest word of a request among a pack's own. "Warn me before our supplier contracts renew by themselves"
 *  has none of Agreement Watch's, and a request in Spanish has none at all. So the turn's own model reads a list with one line for
 *  each pack that brings automations, beside all that is wanted, and names the packs that do it, or none.
 *
 *  ⛔ None is a full answer. In a trial with the list always before it, a model named a pack nobody needs for 7 or 8 of 17 goals.
 *  ⛔ The list is in this call alone, never in a turn's own prompt: there a goal took 31,000 to 40,000 tokens, without it 5,000 to
 *  6,300. ⛔ And no plain search shortens it first: the right pack is among the first 20 for 13 of 19 jobs. */

import type { InstallOffer } from '@recued/contracts';

import { emittedFields } from '../chat-recorded-day.js';
import type { MarketplaceCatalogueSnapshot } from './catalogue.js';
import { matchInstallOffers, offerOfPack, type InstalledState } from './match.js';
import PACKS from './pack-list.generated.json';

export interface PackLine { readonly slug: string; readonly name: string; readonly does: string }
export const PACK_LIST: readonly PackLine[] = (PACKS as readonly (readonly string[])[]).map(([slug, name, does]) => ({ slug: slug!, name: name!, does: does! }));
/** What a pack does, in its line. None for one that only connects an app, or that came out after this server. */
export const packDoes = (slug: string): string | undefined => PACK_LIST.find((one) => one.slug === slug)?.does;

/** The most packs one search is told of, and the most searches of a turn that read the list: a model that found none looks
 *  again in other words. */
const PACKS_MAX = 2;
const READS_MAX = 2;
/** How much of what they have goes along: enough to see that it does the work already. ⛔ At 400 characters one that reminds
 *  clients was cut inside "on its due date, 7 days after and 14 after", and a model was not sure that it does. */
const HAS_MAX = 12;
const HAS_LINE = 800;

const INSTRUCTION = `Recued is a program on somebody's own computer that runs automations for them. Automations come in packs. You are told what they want, the words of a search that just found no pack for it, and what they have already. Say which packs of the list below do a part of what they want that nothing they have does yet.

- What they have already comes first. When one of those does the work that was looked for, the answer is none, even if a pack would do it too.
- Otherwise go by what they want: the words of the search only show which part of it was looked at, and they can be off.
- Name a pack only when its automations do such a part again and again, so that nobody has to. Many packs keep a book of something and say what is still open or due in it: that is a part too. Give its name exactly as the list has it, the best one first, and at most ${String(PACKS_MAX)}.
- None is a full answer: also when it has to be done only once, or when no line of the list comes near it. Never stretch a pack to work its line does not speak of.
- Packs that only connect an app are not in the list. When the work needs what is in an app that they named, and no line does that part, give the app's own name in place of a pack's.
- Recued itself reads their mail and calendar, writes single emails that they approve and leaves them tasks. What needs only that needs no pack.
- A pack for an app they have not spoken of is no help to them.

The list:
${PACK_LIST.map(({ name, does }) => `- ${name}: ${does}`).join('\n')}

Answer with JSON alone: {"packs": ["a name from the list"]}, or {"packs": []} for none.`;

/** One question to the model of the turn that runs. `words` are the owner's side: private names are hidden in them, as in the
 *  turn's own calls. */
export type AskTurnModel = (instruction: string, words: string) => Promise<unknown>;

/** A pack of the list, or an app they named whose pack only connects it: that one has no line. */
export type PackNamed = PackLine | { readonly app: string };

interface Reader { readonly ask: AskTurnModel; readonly said: string; readonly read: Map<string, Promise<readonly PackNamed[] | undefined>> }
const TURN_STATE_KEY = 'd419.pack_list_reader';
/** The search goes on without the list when no answer came by then, in all. Somebody waits for an answer of Chat, nobody for a goal's
 *  turn: a model that thinks first took up to 86 seconds (2027-01-01). */
export const PACK_LIST_WAIT_MS = { chat: 60_000, goal: 180_000 } as const;

/** Lets the searches of this turn read the list. `said`: what its owner wrote, for a search of their own Chat. */
export const letSearchesReadPacks = (turn_state: Map<string, unknown>, ask: AskTurnModel, said: string): void => {
  turn_state.set(TURN_STATE_KEY, { ask, said, read: new Map() } satisfies Reader);
};

const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max).replace(/\s+\S*$/u, '')}…`);
const plain = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();

/** A text as a row of words, whatever stands between them. */
const spoken = (text: string): string => ` ${plain(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** The packs its answer names, by the list. A model puts an automation's name behind the pack's now and then. ⛔ Any other name
 *  counts as an app's only when it stands in what they said or in the search: a model knows more apps than they use. `undefined`
 *  for an answer that is none. */
const named = (body: unknown, words: string): readonly PackNamed[] | undefined => {
  const packs = emittedFields(body, 'packs')?.['packs'];
  if (!Array.isArray(packs)) return undefined;
  const found = packs.flatMap((one): PackNamed[] => {
    const said = typeof one === 'string' ? plain(one) : '';
    const [best] = PACK_LIST.filter(({ name }) => said === plain(name) || said.startsWith(`${plain(name)}:`) || said.startsWith(`${plain(name)} `))
      .sort((a, b) => b.name.length - a.name.length);
    return best !== undefined ? [best] : spoken(words).includes(spoken(said)) ? [{ app: (one as string).trim() }] : [];
  });
  return [...new Set(found)].slice(0, PACKS_MAX);
};

export interface PackWish {
  /** All of what is wanted. Absent: what the owner wrote in this turn. */
  readonly wants?: string;
  readonly about: string;
  /** What they have already that could be it. */
  readonly has: ReadonlyArray<{ readonly name: string; readonly does?: string }>;
}

/** The packs that do what a search found no pack for, from the list: none when none does, and `undefined` when nobody can say,
 *  outside a turn or once it was read often enough. The same search is not asked twice. */
export const packsThatDo = async (turn_state: Map<string, unknown> | undefined, { wants, about, has }: PackWish): Promise<readonly PackNamed[] | undefined> => {
  const reader = turn_state?.get(TURN_STATE_KEY) as Reader | undefined;
  if (reader === undefined) return undefined;
  const key = plain(about); const before = reader.read.get(key);
  if (before !== undefined) return before;
  if (reader.read.size >= READS_MAX) return undefined;
  const wanted = wants ?? reader.said;
  const words = [`What they want: ${wanted}`, `What was looked for: ${about}`,
    ...(has.length === 0 ? ['They have nothing yet that could be it.'] : ['What they have already:',
      ...has.slice(0, HAS_MAX).map(({ name, does }) => `- ${cut(`${name}${does === undefined || does === '' ? '' : `: ${does}`}`.replace(/\s+/gu, ' ').trim(), HAS_LINE)}`)])].join('\n');
  const from = `${wanted}\n${about}`;
  const answer = reader.ask(INSTRUCTION, words).then((body) => named(body, from) ?? named(emittedFields(body, 'response')?.['response'], from), () => undefined);
  reader.read.set(key, answer);
  return answer;
};

/** Those of them to add, as the marketplace has them now: the list is as old as this server. An app's pack is the first that a
 *  search for its name alone finds. ⛔ One that is here is none to add, and nor is the next that has the name. */
export const offersNamed = (catalogue: MarketplaceCatalogueSnapshot, packs: readonly PackNamed[], installed: InstalledState): readonly { readonly offer: InstallOffer; readonly does: string }[] => {
  const found = packs.flatMap((one) => {
    const slug = 'slug' in one ? one.slug : matchInstallOffers(catalogue, one.app, { packSlugs: new Set(), hasRecipe: () => false }).find(({ kind }) => kind === 'pack')?.slug;
    const offer = slug === undefined ? undefined : offerOfPack(catalogue, slug, installed);
    return offer === undefined ? [] : [{ offer, does: 'slug' in one ? one.does : `connects ${one.app}` }];
  });
  return found.filter(({ offer }, at) => found.findIndex((other) => other.offer.slug === offer.slug) === at);
};
