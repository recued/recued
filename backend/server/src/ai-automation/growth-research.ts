import {
  quoteLimit, researchLabels, researchLimit,
  type GrowthProfile, type GrowthQuotation, type GrowthResearchChange, type GrowthResearchView,
} from '@recued/contracts';
import type { GrowthBook } from './growth-checks.js';
import { dailyReview } from './growth-daily.js';
import { ideaMatches } from './growth-ideas.js';
import { invalid, text } from './growth-sources.js';
import { fields } from './resolve-request.js';

export function present(b: GrowthBook): GrowthResearchView {
  return b.desk?.research ?? [];
}

// Recheck the same public examples as the review at the time of the click.
// Never accept a client-supplied link, topic, title, author or model summary.
function example(b: GrowthBook, p: GrowthProfile, now: number, reads: boolean, id: string) {
  if (!reads) return;
  const daily = dailyReview(b, p, now, reads);
  const { problems } = ideaMatches(daily, p, b.cases, reads);
  if (problems.some(group => group.cases.includes(id)))
    return b.cases.find(c => c.id === id && c.source !== 'owner');
}

export function change(b: GrowthBook, p: GrowthProfile, now: number, reads: boolean, x: GrowthResearchChange) {
  fields(x, x?.kind === 'remove' ? ['kind', 'id'] : ['kind', 'id', 'category', 'quote', 'note']);
  const desk = b.desk!;
  const rows = present(b);
  const stored = rows.find(r => r.id === x.id);
  if (x.kind === 'remove') {
    if (!stored) return invalid('Choose saved wording to remove.');
    desk.research = rows.filter(r => r !== stored);
    return;
  }
  if (x.kind !== 'save' && x.kind !== 'correct') return invalid('Choose a research action.');
  if (typeof x.category !== 'string' || !Object.hasOwn(researchLabels, x.category))
    return invalid('Choose what these words describe.');
  const quote = text(x.quote, quoteLimit, 'exact words from the title or excerpt');
  const note = x.note === undefined ? undefined : text(x.note, 350, 'a private note');
  const reading = { quote, category: x.category, ...(note && { note }) };

  // Changes to a private note or label and removal must still work if the find
  // leaves the daily review. Only a currently eligible source can supply new words.
  if (x.kind === 'correct' && !stored) return invalid('Choose saved wording to correct.');
  if (x.kind === 'save' && stored) return invalid('Correct the saved wording for this question instead.');
  let evidence: Pick<GrowthQuotation, 'id'|'url'|'title'|'found'>;
  if (stored && stored.quote === quote) {
    const { id, url, title, found } = stored;
    evidence = { id, url, title, found };
  } else {
    const source = example(b, p, now, reads, x.id);
    if (!source || (!source.title.includes(quote) && !source.excerpt.includes(quote)))
      return invalid('Use exact words from a question in the current group.');
    evidence = { id: source.id, url: source.url, title: source.title, found: source.opened };
  }
  const row = { ...evidence, ...reading };
  if (stored) rows[rows.indexOf(stored)] = row;
  else {
    if (rows.length >= researchLimit) return invalid('Remove a saved example to make room.');
    desk.research = [row, ...rows];
  }
}
