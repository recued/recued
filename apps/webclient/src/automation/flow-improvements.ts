import { counted } from '@recued/ui-shared';
import {
  AI_AUTOMATION_GRID_COLUMN_WORDS, aiAutomationAutoOn, gridCells, incidentRankWords,
  isActionRank, isIncidentRank, type DishAiAutomation, type LiveReview, type RuleImpact,
} from '@recued/contracts';
import { type FlowSource } from './flow-model.js';
import { editableGrid, gridDiff, gridEdit } from './flow-preview.js';

export interface Improvement {
  id: string;
  title: string;
  reason: string;
  lines: string[];
  examples: string[];
  patch?: Partial<DishAiAutomation>;
  suggested: boolean;
}

export const alternativesRule = (settings: DishAiAutomation, review: LiveReview): Improvement | undefined => {
  if (!settings.booking || settings.booking.prepare_alternatives) return;
  const { eligible, insufficient, unknown, manual, examples } = review.conflicts;
  return {
    id:'alternatives', title:'Prepare other times when a slot is taken',
    reason: manual > 1 ? `You saved ${manual} drafts offering other times. Recued could prepare the next one for you.`
      : 'If the calendar rules out the requested time, draft two other openings on that day for review.',
    suggested: manual > 1 || eligible > 1,
    lines:[
      `${eligible} availability ${eligible===1 ? 'check had' : 'checks had'} two alternatives. A draft could have been ready for review.`,
      `Checks with fewer than two openings · ${insufficient}. These would still need you.`,
      `There is no saved conflict check for ${unknown} other booking ${unknown===1 ? 'case' : 'cases'}. The effect is unknown.`,
      'Only future booking requests on this automation change. No message is sent and no time is reserved. Check the calendar again before using the draft.',
    ], examples,
    patch:{ booking:{ ...settings.booking, prepare_alternatives:true } },
  };
};

/** Reclassify past permissions only where both ranks and the original decision were retained.
 * Never estimate whether the owner or the customer would have accepted a different action. */
export const gridImprovements = (source: FlowSource, review: LiveReview): Improvement[] => {
  const settings = editableGrid(source);
  if (!settings) return [];
  const choices = new Map<string, Improvement>();
  const known = review.actions.filter(a => isIncidentRank(a.incident) && isActionRank(a.rank));
  for (const row of known) {
    const { incident, rank } = row;
    if (!incident || !rank || rank < 2) continue;
    const id = `grid-${incident}-${rank}`;
    if (choices.has(id)) continue;
    const same = known.filter(a => a.incident === incident && a.rank === rank);
    const corrections = same.filter(a => a.corrected);
    const cell = gridCells(settings.grid)[incident][rank-1];
    if (!cell || cell === 'not_allowed' || cell === 'ask_every_time') continue;
    const grid = gridEdit(settings.grid,'custom',incident,rank,'ask_every_time');
    const independent = same.filter(a => a.ran);
    const affected = new Set(independent.map(a => a.case_id));
    const unknownCases=new Set(review.actions.filter(a=>!known.includes(a) && !affected.has(a.case_id)).map(a=>a.case_id));
    const unchanged=new Set(known.filter(a=>!affected.has(a.case_id) && !unknownCases.has(a.case_id)).map(a=>a.case_id));
    const examples = [...new Set([...independent,...corrections,...same].map(a => a.case_id))].slice(0,5);
    choices.set(id,{
      id, title: `Always ask · ${incidentRankWords(incident)} · ${AI_AUTOMATION_GRID_COLUMN_WORDS[rank]}`,
      reason: corrections.length
        ? `You edited, declined or corrected ${corrections.length} of ${counted(same.length, 'matching decision')}.`
        : `This rule matches ${counted(same.length, 'recorded decision')}.`,
      lines:[
        ...gridDiff(settings.grid,grid),
        `New approvals required · ${independent.length}. Cases affected · ${affected.size}.`,
        `Cases unaffected · ${unchanged.size}. Cases with missing evidence · ${unknownCases.size}.`,
        `Same approval requirement · ${known.length-independent.length}. Missing evidence · ${review.actions.length-known.length}.`,
        'This changes one permission for all matching cases, including those already open. It cannot undo an earlier action.',
        aiAutomationAutoOn(settings) ? 'Auto stays on for the rest of the grid.' : 'Auto stays off. This rule also applies if you turn it on later.',
      ],
      examples, suggested:corrections.length >= 2,
      patch:{grid},
    });
  }
  return [...choices.values()].sort((a,b)=> Number(b.suggested)-Number(a.suggested));
};

export const improvements = (source: FlowSource, review: LiveReview) => {
  const ai = source.dish?.ai_automation;
  if (!ai) return [];
  const booking = alternativesRule(ai, review);
  const choices:Improvement[]=[];
  const describe=(impact:RuleImpact)=>`Cases affected · ${impact.affected}. Unaffected · ${impact.unchanged}. Unknown · ${impact.unknown}.`;
  if (review.afternoons && ai.booking && !ai.booking.afternoons_only) {
    const impact=review.afternoons;
    choices.push({id:'afternoons',title:'Only offer afternoons',reason:'Start appointments from noon to before 5 pm in your time zone.',
      lines:[describe(impact),'Compares the latest requested time and saved alternatives for each booking case. Missing times stay unknown.',
        'Applies to future offers, bookings and moves on this automation, including open cases. Earlier appointments stay as booked.'],
      examples:impact.examples,suggested:impact.corrected,patch:{booking:{...ai.booking,afternoons_only:true}}});
  }
  const existing=ai.case_alerts?.find(a=>a.on==='no_reply');
  if (review.reminders && existing) for (const minutes of [1440,2880] as const) {
    if (minutes===existing.minutes) continue;
    const id=minutes===1440?'day':'two_days';
    const impact=review.reminders[id];
    choices.push({id,title:`Remind me after ${minutes/60} hours`,reason:'If someone hasn’t replied, notify only me.',
      lines:[describe(impact),`Change the reminder from ${(existing.minutes??0)/60} to ${minutes/60} hours after sending.`,
        'Compares the latest recorded reply in each case. A missing send or an unfinished wait can leave the result unknown.',
        'Future sends use the new time. Pending reminders at the old time retire. Reminders you moved by hand keep their time. No customer gets a message.'],
      examples:impact.examples,suggested:impact.corrected,
      patch:{case_alerts:ai.case_alerts!.map(a=>a.on==='no_reply'?{...a,minutes}:a)}});
  }
  return [...(booking ? [booking] : []), ...choices,...gridImprovements(source,review)];
};
