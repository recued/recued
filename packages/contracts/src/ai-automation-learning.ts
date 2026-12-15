/** D-410 slice 7 — an AI automation learns its own rules (§4; ruling 24).
 *
 *  "Ask until learned" asks, and learns after three approvals: an action of one kind, in one automation, at one pair
 *  of ranks, that the owner approved three times within 30 days goes on its own the next time, where its cell is Ask
 *  until learned and Auto is on. A call that reaches someone is learned per address, every recipient on its own
 *  (D-409 ruling 4); a create inside Recued pins nothing, so it is learned as the call (D-348 Q3).
 *
 *  - **Its own rules.** A key names the automation's dish, the action's rank and term, the case's incident rank and
 *    the call (§4, §15.2): the owner's chats neither teach it nor are taught by it, and no other learner stands in
 *    inside it.
 *  - **What teaches:** an ask whose cell is Ask until learned that the owner approved as it was, in rehearsal too
 *    (ruling 24). Approving every ask of one kind at once counts once per key (ruling 14). A reply the owner edited
 *    teaches nothing and resets nothing (ruling 15); nor does an ask that expired or was withdrawn (D-348 Q4).
 *  - **What resets:** the owner's Deny, and a call that failed once approved (D-348 Q4): its keys count again from
 *    then, and a rule one of them had ends.
 *  - **How long:** 30 days from when it was learned, with no count of uses (ruling 24): the automation's own limits
 *    bound how much it does (§4, slice 10). Three approvals after it was learned renew it.
 *  - **Said, never silent** (ruling 24): the ask that teaches says so, and each action a rule lets go names it.
 *  - **Shown, and ended by the owner** (part 3; §17.1): each live rule is listed on its automation's page and on
 *    Contracts, with what it lets go, where it holds, when it lapses and the asks that taught it; End rule ends it, and
 *    its approvals count again from then.
 *
 *  Everything here is pure: no I/O, no clock. Spec: D-410 §4, §12 (slice 7), §15.2; ruling 24. */
import { canonicalJSONStringify } from '@recued/crypto/canonical-json';
import { sha256Hex } from '@recued/crypto/hash';

import {
  AI_AUTOMATION_PAYMENT_REMIND, AI_AUTOMATION_REPLY_TOOL, AI_AUTOMATION_TENANT_VISIT, aiAutomationAddressOf,
} from './ai-automation.js';
// The decision's side (what a key's learning does to a cell, and its words) is the grid's, which imports nothing of
// this file's at run time: the grid is imported by `ai-automation.ts`, which this file imports. Part 3's words read the
// grid's and the What it does' only inside their functions, never as this file loads.
import { incidentRankWords, isIncidentRank, type ActionRank, type IncidentRank } from './ai-automation-grid.js';
import type { AiAutomationLogEntry } from './ai-automation-playbook.js';
import { SENDER_LOOKUPS } from './ai-automation-reach.js';
import { AI_AUTOMATION_LOOKUP_OWNER_WORDS } from './ai-automation-what-it-does.js';
import { OP_TERMS, type OpTermId } from './op-terms.js';
import { readTriggerPreapprovalTier1Op, triggerPreapprovalTier1Op } from './trigger-preapproval.js';

/** The window a key's approvals count in (D-409 §4: three within 30 days). */
export const AI_AUTOMATION_LEARN_WINDOW_MS = 30 * 86_400_000;

/** One thing a call is learned as: its op, and the address it reaches, for a call that reaches someone; or, for a
 *  reply's answer, what its turn read. */
export interface AiAutomationLearnAtom {
  /** The automation's own tool (`case.reply`), or a Tier-1 write by the kind its "Allow in this chat" names
   *  (`tier1:work.create:task`). */
  readonly op: string;
  /** The address it reaches, lower-cased. */
  readonly recipient?: string;
  /** D-410 slice 7, part 2 — a reply's answer (ruling 26): the owner's notes its turn read and the sender's records
   *  it looked up, by their ids and lookup names, sorted; never what they hold. */
  readonly answer?: AiAutomationAnswerReads;
  /** D-410 slice 7, part 4 — a paid document's send, learned per template (§7.6): the template it is made from. */
  readonly template?: AiAutomationTemplateAtom;
}

/** D-410 slice 7, part 4 — the template a paid document is made from, as its dish makes it (§7.6): the template's
 *  content by its SHA-256 and the mode it is made in (filled in, or with its AI's draft), which key it, so an edited
 *  template or a change of mode learns again; and the template's file name when it was first seen, which only names
 *  the rule. */
export interface AiAutomationTemplateAtom {
  readonly sha256: string;
  readonly mode: 'static' | 'ai';
  readonly name?: string;
}

/** D-410 slice 7, part 2 — what a case's turn read, as the gate kept it (ruling 26): the owner's notes by their ids,
 *  and the sender's records by the lookups that read them. */
export interface AiAutomationAnswerReads {
  readonly notes: readonly string[];
  readonly lookups: readonly string[];
}

/** D-410 slice 7, part 2 — a reply's answer, learned apart from whom it goes to (§4; ruling 9, Q6; ruling 26): what its
 *  turn read, sorted, each once. Undefined when it read nothing, so a reply drawn from nothing is learned per address
 *  only, never as an answer to anyone. */
export const aiAutomationAnswerAtom = (reads: AiAutomationAnswerReads): AiAutomationLearnAtom | undefined => {
  const notes = [...new Set(reads.notes)].sort();
  const lookups = [...new Set(reads.lookups)].sort();
  return notes.length === 0 && lookups.length === 0 ? undefined : { op: `${AI_AUTOMATION_REPLY_TOOL}#answer`, answer: { notes, lookups } };
};

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/u;

/** What a call of an automation's turn is learned as, or undefined for one that is not learned. A case's reply is
 *  learned per address: its recipient, which the case fixed before the gate (`prepareCall`), never what it answers
 *  or says. A task for the owner is a create inside Recued, learned as its kind. ⛔ A call this cannot name is learned
 *  as nothing, never as something looser: it asks. */
export const aiAutomationLearnAtoms = (tool_name: string, args: unknown): AiAutomationLearnAtom[] | undefined => {
  const fields = args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : undefined;
  if (tool_name === AI_AUTOMATION_REPLY_TOOL) {
    if (typeof fields?.to !== 'string') return undefined;
    const recipient = aiAutomationAddressOf(fields.to);
    return ADDRESS.test(recipient) ? [{ op: tool_name, recipient }] : undefined;
  }
  if (tool_name === 'work.create') {
    const kind = triggerPreapprovalTier1Op(tool_name, args);
    return kind === undefined ? undefined : [{ op: `tier1:${kind}` }];
  }
  return undefined;
};

/** One key: an atom, in one automation, at one pair of ranks and one term. */
export interface AiAutomationLearnKey {
  readonly automation_id: string;
  readonly action_rank: ActionRank;
  readonly incident_rank: IncidentRank;
  readonly term: OpTermId | null;
  readonly atom: AiAutomationLearnAtom;
}

/** The key an atom is learned under. Never equal to a chain's (`d348.call`, `d409.recipe`): no other learner's rule
 *  is one of these. */
export const aiAutomationLearnKeyHash = (key: AiAutomationLearnKey): string =>
  sha256Hex(canonicalJSONStringify({
    kind: 'd410.learn',
    automation_id: key.automation_id,
    action_rank: key.action_rank,
    incident_rank: key.incident_rank,
    term: key.term,
    op: key.atom.op,
    recipient: key.atom.recipient ?? null,
    // Only on an answer's key, so a key of part 1's is the same as it was.
    ...(key.atom.answer !== undefined
      ? { answer: { notes: [...key.atom.answer.notes].sort(), lookups: [...key.atom.answer.lookups].sort() } } : {}),
    // Part 4 — only on a template's key, by its content and its mode: its name names the rule and keys nothing.
    ...(key.atom.template !== undefined ? { template: { sha256: key.atom.template.sha256, mode: key.atom.template.mode } } : {}),
  }));

// ────────────────────────────────────────────────────────────────
// D-410 slice 7, part 3 — its rules, on its own page and on Contracts (§17.1; ruling 24)
// ────────────────────────────────────────────────────────────────

/** Why a rule ended before it lapsed: the owner's Deny, a call that failed once approved (D-348 Q4), or the owner's End
 *  rule. */
/** D-410 slice 10, part 4 — `auto_off`: Turn off Auto, or switching back to today's rules, ended it (ruling 24). */
export type AiAutomationLearnEndReason = 'denied' | 'failed' | 'ended' | 'auto_off' | 'wrong_call';

/** D-410 slice 7, part 3 — one live rule an automation learned, as its page and Contracts list it (§17.1; ruling 24):
 *  what it lets go and where it holds, in the owner's words, when it was learned and when it lapses, and the asks that
 *  taught it, each as the automation's log lists it, linking to its case. */
export interface AiAutomationLearnedRule {
  readonly automation_id: string;
  /** The automation as its owner named it. Absent: no name could be read. */
  readonly automation_name?: string;
  /** The rule, as End rule names it. */
  readonly key_hash: string;
  /** What it lets go without asking: "Replies to ana@example.com". */
  readonly what: string;
  /** Where it holds, as an ask's kind says it: "Reply, in Routine cases". */
  readonly where: string;
  readonly learned_at: number;
  readonly lapses_at: number;
  /** Its automation is in rehearsal: what the rule covers still asks, its ask saying it would go once Auto is on. */
  readonly rehearsal?: true;
  /** The asks that taught it, oldest first. A case deleted since took its asks with it. */
  readonly taught_by: readonly AiAutomationLogEntry[];
}

/** `ai_automation.learned.list` — an automation's live rules (`automation_id`), or every automation's (none named: for
 *  Contracts), the newest learned first. */
export interface AiAutomationLearnedRequest {
  readonly automation_id?: string;
}
export interface AiAutomationLearnedList {
  readonly rules: readonly AiAutomationLearnedRule[];
}

/** `ai_automation.learned.end` — End rule: the owner ends one of an automation's rules before it lapses. What it covers
 *  asks again, and its approvals count from now, so three more within 30 days teach it again. */
export interface AiAutomationLearnedEndRequest {
  readonly automation_id: string;
  readonly key_hash: string;
}
/** `ended`: false when there was no live rule to end (it ended or lapsed already, or never was): nothing changed. */
export interface AiAutomationLearnedEnd {
  readonly ended: boolean;
}

/** What a rule's notes are called as the server reads them now: a note's title by its id (undefined: removed since, or
 *  untitled). Its lookups are named by Recued's own words for them (`aiAutomationLookupWords`). */
export interface AiAutomationLearnedNames {
  readonly note: (memory_id: string) => string | undefined;
}

/** Recued's words for a lookup of the sender's records, by the name a turn's read keeps (`SENDER_LOOKUPS`): what it
 *  finds ("their Shopify orders"). Undefined for a name this server does not declare. */
export const aiAutomationLookupWords = (name: string): string | undefined => {
  const found = Object.entries(SENDER_LOOKUPS).find(([, lookup]) => lookup.name === name);
  return found === undefined ? undefined : AI_AUTOMATION_LOOKUP_OWNER_WORDS[found[0]]?.finds;
};

/** "A", "A and B", "A, B and C". */
const listed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}`;

/** The words for a call no rule can be shown as: never guessed. */
export const AI_AUTOMATION_LEARNED_UNSHOWN = 'An action Recued cannot show now';

/** What a rule lets go without asking, in the owner's words, from the call it was learned as: replies to one address,
 *  replies drawn from the same notes and records, or tasks for the owner. `null`: its call could not be opened (the vault
 *  locked, or locked when the key was first seen), and is said so rather than guessed. */
export const aiAutomationLearnedWhat = (atom: AiAutomationLearnAtom | null, names: AiAutomationLearnedNames): string => {
  if (atom === null) return AI_AUTOMATION_LEARNED_UNSHOWN;
  if (atom.op === AI_AUTOMATION_REPLY_TOOL && atom.recipient !== undefined) return `Replies to ${atom.recipient}`;
  if (atom.op === `${AI_AUTOMATION_REPLY_TOOL}#answer` && atom.answer !== undefined) {
    const titles = atom.answer.notes.map((id) => names.note(id)?.trim() ?? '');
    const named = titles.filter((title) => title !== '').map((title) => `“${title}”`);
    const gone = titles.length - named.length;
    const groups = [
      ...(named.length > 0 ? [`your ${named.length === 1 ? 'note' : 'notes'} ${listed(named)}`] : []),
      ...(gone > 0 ? [gone === 1 ? 'a note since removed' : `${String(gone)} notes since removed`] : []),
      ...atom.answer.lookups.map((name) => aiAutomationLookupWords(name) ?? 'a lookup of their records Recued cannot name now'),
    ];
    if (groups.length === 0) return AI_AUTOMATION_LEARNED_UNSHOWN;
    return `Replies drawn from ${groups.length === 1 ? groups[0]! : `${groups.slice(0, -1).join(', ')}, and ${groups.at(-1)!}`}`;
  }
  // Part 4 — a paid document's send, per template (§7.6).
  if (atom.template !== undefined) {
    const from = atom.template.name !== undefined && atom.template.name.trim() !== ''
      ? `“${atom.template.name.trim()}”` : 'one of your templates';
    return `Paid documents made from ${from}${atom.template.mode === 'ai' ? ' with its AI\'s draft' : ''}, sent to each order's customer`;
  }
  // D-410 slice 12b — an invoice reminder, Recued's own text, learned as the reminder (`AI_AUTOMATION_PAYMENT_REMINDER_ATOM`).
  if (atom.op === AI_AUTOMATION_PAYMENT_REMIND && atom.recipient === undefined) return 'Payment reminders for your unpaid invoices';
  // D-410 slice 12e, its third part — a visit's notice, Recued's own text, learned as the notice
  // (`AI_AUTOMATION_TENANT_VISIT_ATOM`).
  if (atom.op === AI_AUTOMATION_TENANT_VISIT && atom.recipient === undefined) return 'Telling your tenants the day a contractor comes';
  if (atom.op.startsWith('tier1:')) {
    const call = readTriggerPreapprovalTier1Op(atom.op.slice('tier1:'.length));
    if (call?.tool === 'work.create' && call.scope !== '') {
      const [kind, type] = call.scope.split(':');
      const of = type !== undefined && type !== '' ? ` (${type})` : '';
      return kind === 'task' ? `Tasks it makes for you${of}` : `New ${kind!}s it makes for you${of}`;
    }
  }
  return AI_AUTOMATION_LEARNED_UNSHOWN;
};

/** Where a rule holds, as an ask's kind says it (`aiAutomationAskKind`): the action's term, or its rank, and the case's
 *  incident rank. */
export const aiAutomationLearnedWhere = (key: {
  readonly action_rank: number; readonly incident_rank: string; readonly term: string | null;
}): string => {
  const term = key.term !== null && Object.hasOwn(OP_TERMS, key.term)
    ? OP_TERMS[key.term as OpTermId].words : `Rank ${String(key.action_rank)} of 5`;
  return isIncidentRank(key.incident_rank) ? `${term}, in ${incidentRankWords(key.incident_rank)} cases` : term;
};
