/** D-429 §3.2 — the words a recipient will read. Only a declared send or reply can make a message ask. */
import {
  aiAutomationAddressOf, aiAutomationOf, aiAutomationPlaceholdersIn, aiCarryingSteps, aiWrittenArgsOfStep,
  gatheredWarnings, goalWakeOf, refsIn, kernelOpNamed, kernelOpTerms, mailHtmlWords, MESSAGE_GAP_LIFT_REASON, messageGapDetail,
  reviewedEachTime, walkPath,
  type AdmissionDecision, type Checkpoint, type ExecutionSource, type NamespaceStores, type OpTermDeclaration, type RecipeDefinition,
} from '@recued/contracts';
import { recipeAiSteps, type TriggerPreapprovalOpDeps } from './trigger-preapproval-ops.js';

type Args = Record<string, unknown>;
type Gap = { arg: string; gap: string };
type Mailboxes = () => readonly string[];

const aiCaller = (source: ExecutionSource | undefined): boolean =>
  source?.channel === 'chat' || source?.channel === 'messenger' || source?.channel === 'mcp'
  || (source?.channel === 'schedule' && source.prompt_schedule !== undefined);

const contains = (value: unknown, gap: string): boolean => typeof value === 'string' ? value.includes(gap)
  : value !== null && typeof value === 'object' && Object.values(value).some((part) => contains(part, gap));

const destinations = (value: unknown): unknown[] => value == null || value === '' ? [] : Array.isArray(value) ? value : [value];
const onlyOwner = (args: Args, mailboxes?: Mailboxes): boolean => {
  const to = destinations(args.to);
  if (!to.length || !mailboxes) return false;
  let known: Set<string>;
  try { known = new Set(mailboxes().map(aiAutomationAddressOf).filter(Boolean)); }
  catch { return false; }
  return [...to, ...destinations(args.cc), ...destinations(args.bcc)].every((address) =>
    typeof address === 'string' && !/[,;]/u.test(address) && address.split('@').length === 2
    && known.has(aiAutomationAddressOf(address)));
};

const words = (args: Args, arg: string): string => {
  const text = Object.hasOwn(args, arg) ? args[arg] : walkPath(args, arg);
  if (typeof text !== 'string') return '';
  if (arg === 'subject' && typeof args.in_reply_to === 'string' && args.in_reply_to.trim()) return '';
  return arg === 'body' && args.body_format === 'html' ? mailHtmlWords(text) : text;
};

// A leading subject tag names the list or the topic. Only this gate makes that
// exception, and only for its first occurrence. The same tag in the message counts.
const placeholders = (args: Args, arg: string): string[] => {
  const text = words(args, arg);
  const gaps = aiAutomationPlaceholdersIn(text);
  const first = gaps[0];
  if (arg !== 'subject' || !first) return gaps;
  const subject = text.replace(/^\s*(?:(?:re|fwd?|aw|sv)\s*:\s*)*/iu, '');
  return subject.startsWith(first) && !words(args, 'body').includes(first) ? gaps.slice(1) : gaps;
};

const messageFields = (terms: readonly OpTermDeclaration[] | undefined): string[] =>
  (terms ?? []).flatMap((term) => term.term === 'send' || term.term === 'reply'
    ? (term.promises?.from ?? []).flatMap((ref) => 'arg' in ref ? [ref.arg] : []) : []);

const gapsIn = (args: Args, fields: readonly string[], intentional: (gap: string) => boolean): Gap[] =>
  fields.flatMap((arg) => [...new Set(placeholders(args, arg))]
    .filter((gap) => !intentional(gap)).map((gap) => ({ arg, gap })));

/** A recipe-less call has no recipe text, owner settings or steps to excuse a bracket. */
export const directMessageGaps = (source: ExecutionSource, terms: readonly OpTermDeclaration[] | undefined, args: Args): Gap[] =>
  !aiCaller(source) || aiAutomationOf(source) || goalWakeOf(source) ? [] : gapsIn(args, messageFields(terms), () => false);

/** Make the same reader for a dispatch, the steps known before a run, and every call an approval covers.
 *  Look up literal brackets only on a hit. An AI prompt is not the recipe author's intended message. */
export const recipeMessageReader = (
  recipe: RecipeDefinition, deps: TriggerPreapprovalOpDeps, source: ExecutionSource | undefined,
  stores: NamespaceStores, mailboxes?: Mailboxes,
) => {
  const fromAi = aiCaller(source);
  let ai: Set<string> | undefined;
  let carrying: Set<string> | undefined;
  const intentional = (gap: string): boolean => {
    const { steps, prefetch_steps, trigger_steps, ...rest } = recipe;
    if (contains(rest, gap) || (!fromAi && contains(stores.config, gap)) || contains(stores.context.event, gap)) return true;
    const all = [...steps, ...(prefetch_steps ?? []), ...(trigger_steps ?? [])];
    if (all.some((step) => !ai!.has(step.id) && contains(step, gap))) return true;
    // A transform of an AI caller's settings is not something the run independently read.
    carrying ??= aiCarryingSteps(recipe, new Set([...ai!, ...all.filter((step) => fromAi
      && refsIn(step).some((ref) => ref.ns === 'config')).map((step) => step.id)]));
    return Object.entries(stores.step).some(([id, value]) => !carrying!.has(id) && contains(value, gap));
  };
  return (slug: string | undefined, stepId?: string): ((args: Args) => Gap[]) | undefined => {
    if (!slug || aiAutomationOf(source) || goalWakeOf(source)) return undefined;
    const fields = messageFields(kernelOpTerms(slug));
    if (!fields.length) return undefined;
    ai ??= new Set(recipeAiSteps(recipe, deps));
    const written = fromAi ? { all: true, keys: [] } : aiWrittenArgsOfStep(recipe, ai, stepId ?? '');
    const read = fields.filter((arg) => written.all || written.keys.includes(arg.split('.')[0]!));
    if (!read.length) return undefined;
    const email = kernelOpNamed(slug)?.op.startsWith('core.mail.');
    return (args) => {
      const gaps = gapsIn(args, read, intentional);
      return gaps.length && email && onlyOwner(args, mailboxes) ? [] : gaps;
    };
  };
};

export const messageGapReason = 'The message still has something to fill in. Send it as it is?';
export const askOverMessageGap = (decision: AdmissionDecision): AdmissionDecision => {
  if (decision.verdict === 'deny' || reviewedEachTime(decision.authorization_provenance?.lift_reason)) return decision;
  return { risk_tier: 'write', ...decision, verdict: 'ask', detail: messageGapReason, authorization_provenance: {
    pre_lift_approval: decision.authorization_provenance?.pre_lift_approval ?? 'never', lift_reason: MESSAGE_GAP_LIFT_REASON,
  } };
};

const recipient = (args: Args): string => {
  for (const field of [args.to, args.cc, args.bcc]) {
    const addresses = destinations(field).filter((address) => typeof address === 'string').join(', ');
    if (addresses) return addresses;
  }
  return '';
};

/** A group approval takes no edits. Check the full messages as they pass and keep
 *  only the first five gaps and a count, even when there is no room to list the calls. */
export const mailingGaps = (read: (args: Args) => Gap[]) => {
  const shown: string[] = [];
  let total = 0;
  return {
    inspect: (args: Args, index: number) => {
      const gaps = read(args);
      if (!gaps.length) return;
      const to = recipient(args);
      for (const gap of new Set(gaps.map((entry) => entry.gap))) {
        if (shown.length < 5) shown.push(to ? `${gap} (to ${to})` : `${index + 1}. ${gap}`);
        total += 1;
      }
    },
    warning: () => total === 0 ? undefined : messageGapDetail(shown.join(' · ')
      + (total > shown.length ? ` · and ${total - shown.length} more` : '')),
  };
};

/** Only the original gaps still in the edited message. No inference about authorship from an owner's edits. */
export const messageGapRows = (checkpoint: Checkpoint, args: Args, index = 0): ReturnType<typeof messageGapDetail>[] => {
  const held = checkpoint.preflight_context?.message_gaps?.[index];
  if (!Array.isArray(held)) return [];
  const gaps = new Set<string>();
  const current = new Map<string, Set<string>>();
  for (const entry of held) {
    if (typeof entry?.arg !== 'string' || typeof entry.gap !== 'string') continue;
    if (!current.has(entry.arg)) current.set(entry.arg, new Set(placeholders(args, entry.arg)));
    if (current.get(entry.arg)!.has(entry.gap)) gaps.add(entry.gap);
  }
  return gaps.size ? [messageGapDetail([...gaps].join(', '), recipient(args))] : [];
};

/** Even when the host cannot read the rest of the card, the ask still names the gaps. */
export const heldGapWarnings = (checkpoint: Checkpoint, args: Args) => {
  const calls = checkpoint.preflight_context?.foreach_cover?.items;
  return calls ? gatheredWarnings(calls.map((item, i) => messageGapRows(checkpoint, item.args_preview ?? {}, i)))
    : messageGapRows(checkpoint, args);
};
