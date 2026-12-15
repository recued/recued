/** D-410 ruling 22, step 3b — WHO LET A RUN'S HELD ACTIONS THROUGH, in the owner's words, for a dish's History.
 *
 *  One line per run, from its decisions as the server keeps them (`RunDecision`, oldest first): "boss@acme.test said
 *  yes, you approved"; "Your check "Approval in Acme" vouched, your lift opened it". A colleague's check is said once,
 *  by the colleague's own answer, not again as the check that read it. A run that held several actions says each in
 *  turn, separated by ";". Never an id or a slug: a check whose name was not kept is "a check of yours". */
import type { RunDecision } from '@recued/contracts';

const checkWords = (decision: RunDecision): string =>
  decision.check?.name !== undefined && decision.check.name !== ''
    ? `your check "${decision.check.name}"`
    : 'a check of yours';

/** One decision in words; none for one that has nothing to tell the owner. */
const wordsOf = (decision: RunDecision): string | undefined => {
  switch (decision.by) {
    case 'owner':
      return decision.verdict === 'let_through' ? 'you approved'
        : decision.verdict === 'refused' ? 'you declined' : undefined;
    case 'colleague': {
      const colleague = decision.colleague;
      if (colleague === undefined) return undefined;
      const who = colleague.by ?? 'your colleague';
      switch (colleague.answer) {
        case 'yes': return `${who} said yes`;
        case 'no': return `${who} said no`;
        case 'expired': return `nobody answered "${colleague.name}" in time`;
        case 'withdrawn': return `you stopped waiting for "${colleague.name}"`;
      }
      return undefined;
    }
    case 'check':
      return decision.verdict === 'let_through' ? `${checkWords(decision)} vouched`
        : decision.verdict === 'refused' ? `${checkWords(decision)} refused it` : undefined;
    case 'lift':
      if (decision.verdict !== 'let_through') return undefined;
      return (decision.lift?.ai_confirmed ?? []).length > 0
        ? 'Recued\'s AI confirmed it, your lift opened it'
        : 'your lift opened it';
  }
  return undefined;
};

/** A colleague's check that the colleague's own answer already says. */
const saidByColleague = (decision: RunDecision, all: readonly RunDecision[]): boolean =>
  decision.by === 'check' && decision.check?.kind === 'person'
  && all.some((other) => other.by === 'colleague' && other.colleague !== undefined
    && (decision.check?.name === undefined || other.colleague.name === decision.check.name));

/** The run's line, or none when nothing decided anything the owner would read. */
export const runDecisionWords = (decisions: readonly RunDecision[]): string | undefined => {
  // One held action (the usual run) is one sentence; several are each their own, by the step that held them.
  const steps = new Set(decisions.flatMap((decision) => decision.step_id !== undefined ? [decision.step_id] : []));
  const groups = new Map<string, string[]>();
  for (const decision of decisions) {
    if (saidByColleague(decision, decisions)) continue;
    const words = wordsOf(decision);
    if (words === undefined) continue;
    const key = steps.size > 1 ? decision.step_id ?? '' : '';
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [words]);
    else if (!group.includes(words)) group.push(words);
  }
  if (groups.size === 0) return undefined;
  const line = [...groups.values()].map((group) => group.join(', ')).join('; ');
  // A sentence starts with a capital, but an address is written as it is.
  return /^\S*@/.test(line) ? line : line.charAt(0).toUpperCase() + line.slice(1);
};
