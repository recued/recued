/** D-410 ruling 17 — the owner's recipes that an AI automation's records start (spec §6.1).
 *
 *  A recipe that the automation's records can start has gained a source the owner may not have had in mind when arming
 *  it. Nothing about the recipe changes: a pre-approved one acts as its pre-approval says (ruling 15), and one that asks
 *  keeps asking. What the ruling rules out is the new source going unseen, so the automation's What it does lists every
 *  such recipe before anything has run (part 4c's first step), and Recued says so as either side is set up (its second).
 *
 *  Both read kinds of record and triggers, never who made a given record: the kinds of record the automation may make,
 *  the rules that are on whose trigger names one of them, and what those rules' recipes make in turn, a bounded number
 *  of recipes deep. So nothing here needs a record's source traced, and nothing at a run depends on it.
 *
 *  Spec: D-410 §6.1, §12 (part 4c), §17.3. */
import { actionRankFor } from './ai-automation-admission.js';
import { gridCells, INCIDENT_RANKS, type ActionRank, type AiAutomationGrid } from './ai-automation-grid.js';
import { TIER1_TOOL_DESCRIPTORS } from './chat.js';
import { tier1ToolTerms } from './kernel-op-terms.js';
import { WORK_ENTITY_DERIVED_EVENT_KINDS, WORK_ENTITY_KINDS, type WorkEntityKind } from './work-entities.js';

/** Recued follows this many recipes deep: the automation's records start the first, what it makes starts the second,
 *  and so on. A recipe further along is not named, and the list says so. */
export const AI_AUTOMATION_RECORD_START_STEPS = 3;

/** The events a work record's rule can start on. Any of them on a record the automation made counts: its own write, the
 *  clock's due dates, and a later change to what it wrote all carry what it wrote into the recipe. */
export const WORK_RECORD_EVENT_KINDS: readonly string[] = ['created', 'updated', 'deleted', ...WORK_ENTITY_DERIVED_EVENT_KINDS];

/** The kinds of work record `work.create` makes, read from the tool's own arguments: an occasion is kept apart from the
 *  work records, so no rule on a work record's event starts on one. */
const workCreateKinds = (): WorkEntityKind[] => {
  const schema = TIER1_TOOL_DESCRIPTORS['work.create'].arg_schema as {
    readonly properties?: { readonly kind?: { readonly enum?: readonly unknown[] } };
  } | undefined;
  const taken = schema?.properties?.kind?.enum ?? [];
  return WORK_ENTITY_KINDS.filter((kind) => taken.includes(kind));
};

/** The kinds of record an AI automation may make (§6.1): each kind its turn's `work.create` makes, at a rank its grid
 *  does not set to Not allowed for every incident rank. A call is ranked as the gate ranks it, both when it reaches only
 *  the owner and when it reaches others (a task with an assignee ranks higher), so a kind either can make counts. In
 *  rehearsal its records are still its own, made once the owner says yes. Its turn changes no record yet; a change it
 *  may make joins these when its turn offers one. */
export const aiAutomationRecordKinds = (grid: AiAutomationGrid): WorkEntityKind[] => {
  const cells = gridCells(grid);
  const open = (rank: ActionRank): boolean => INCIDENT_RANKS.some((incident) => cells[incident][rank - 1] !== 'not_allowed');
  return workCreateKinds().filter((kind) => [{ kind }, { kind, assigned_contact_id: 'someone else' }].some((args) =>
    open(actionRankFor('work.create', 'write', args, tier1ToolTerms('work.create', args)).rank)));
};

/** One of the owner's recipes that the automation's records can start: its rule is on, and its trigger names a kind of
 *  record the automation may make, or one that a recipe its records start makes in turn. */
export interface AiAutomationRecipeStart {
  /** Its rule: the event trigger that starts it. */
  readonly trigger_id: string;
  /** As the owner knows it: its dish's name, else its recipe's. */
  readonly name: string;
  /** Its dish, whose page its line links. */
  readonly dish_id?: string;
  /** The kinds of record that start it: the automation's own, or those the recipe it is reached through makes. */
  readonly kinds: readonly WorkEntityKind[];
  /** The recipe it is reached through, by name. Absent: the automation's own records start it. */
  readonly through?: string;
  /** Its rule's Always allow, each that is on, in the Contracts page's words: it acts without asking. None: it asks. */
  readonly preapprovals: ReadonlyArray<{ readonly id: string; readonly description: string }>;
  /** How many of the records the automation made have started it, by kind, while they are kept (slice 2's ledger). */
  readonly records: Readonly<Partial<Record<WorkEntityKind, number>>>;
}

/** The recipes an automation's records can start, as the server read them. */
export interface AiAutomationRecordStarts {
  /** The kinds of record the automation may make ({@link aiAutomationRecordKinds}). */
  readonly kinds: readonly WorkEntityKind[];
  /** Each recipe once, nearest first: those its own records start, then those reached through them. */
  readonly recipes: readonly AiAutomationRecipeStart[];
  /** A recipe further along than {@link AI_AUTOMATION_RECORD_START_STEPS} starts too, and is not named. */
  readonly deeper: boolean;
}

// ────────────────────────────────────────────────────────────────
// The words both the list and the warning say a recipe in
// ────────────────────────────────────────────────────────────────

/** Items in a sentence: "a", "a and b", "a, b and c". */
const listed = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)!}`;

/** Kinds of record in the owner's words, as many: "tasks", "tasks and notes". */
export const aiAutomationKindsWords = (kinds: readonly WorkEntityKind[]): string => listed(kinds.map((kind) => `${kind}s`));

const capitalized = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** What starts a recipe, as a sentence begins: "Tasks it makes start “Follow up”", or "Notes that “Triage” makes start
 *  “Log it”"; `once`, as a change would leave it: "… will start …". */
export const aiAutomationRecipeStartWords = (
  recipe: Pick<AiAutomationRecipeStart, 'kinds' | 'name' | 'through'>,
  when: 'now' | 'once' = 'now',
): string => {
  const kinds = capitalized(aiAutomationKindsWords(recipe.kinds));
  const start = when === 'now' ? 'start' : 'will start';
  return recipe.through === undefined
    ? `${kinds} it makes ${start} “${recipe.name}”`
    : `${kinds} that “${recipe.through}” makes ${start} “${recipe.name}”`;
};

/** Whether it acts without asking, as a sentence goes on: each Always allow on its rule in the Contracts page's words,
 *  or that it asks, as Contracts says of a rule without one. */
export const aiAutomationRecipeActsWords = (recipe: Pick<AiAutomationRecipeStart, 'preapprovals'>): string =>
  recipe.preapprovals.length > 0
    ? `, which acts without asking. ${recipe.preapprovals.map((each) => each.description).join(' ')} This automation's`
      + ' grid does not decide what that recipe does.'
    : ', whose changes ask you.';

// ────────────────────────────────────────────────────────────────
// Part 4c's second step: the warning, before a change goes
// ────────────────────────────────────────────────────────────────

/** The changes Recued previews before they go (§6.1), each by the rpc that makes it: a dish made, switched over,
 *  switched on or given other settings; a rule added, switched on or pointed elsewhere, by hand or by a rehearsal's
 *  reviewed activation; an Always allow turned on, from the Contracts page or as an ask's answer ("Always allow for
 *  this trigger"); a recipe written, by a Kitchen save, a reviewed release's activation, an install from Discover, a
 *  pack's install (by its manifest, or from the marketplace) or a reviewed dependency update's apply (its rules follow
 *  its new declarations, and its new steps can make other records). The grid has no editor yet; a dish's settings
 *  carry it, so a widened grid is previewed with them. Chat's "Always allow" is a scheduled prompt's, or the chat's
 *  own: neither is on a rule a record starts.
 *
 *  Slice 2d's doors came one at a time. Until its own preview came, the server answered each before the app asked of
 *  it: with nothing to warn of while it kept no AI automation, and otherwise that it could not check it yet. A server
 *  from before a door's preview still answers so, so an app newer than its server is told it cannot check, never that
 *  a change adds nothing when it might. */
export const AI_AUTOMATION_RECORD_START_CHANGES = [
  'dishes.create', 'dishes.update', 'triggers.create', 'triggers.update', 'collection.contract.grantTriggerPreapproval',
  'automation.rehearsal.activate', 'notification.submitAnswer', 'recipe.save', 'recipe.release.activate',
  'recipe.installBySlug', 'packs.update.apply', 'packs.install', 'packs.installBySlug',
] as const;
export type AiAutomationRecordStartChange = typeof AI_AUTOMATION_RECORD_START_CHANGES[number];

/** A change as the app is about to send it: its rpc, and that rpc's own request. */
export interface AiAutomationRecordStartsPreviewRequest {
  readonly method: AiAutomationRecordStartChange;
  readonly request: Readonly<Record<string, unknown>>;
}

/** A recipe a change would add to what an automation's records start. */
export interface AiAutomationRecipeStartGained {
  /** Its rule. */
  readonly trigger_id: string;
  readonly name: string;
  readonly kinds: readonly WorkEntityKind[];
  readonly through?: string;
  /** `starts`: the records would start it, and do not now. `acts`: they start it now, and it would act without
   *  asking. */
  readonly gained: 'starts' | 'acts';
  /** Its rule's Always allow, each that is on now: it acts without asking, and Recued offers to make it ask first. */
  readonly preapprovals: ReadonlyArray<{ readonly id: string; readonly description: string }>;
}

/** What a change adds for one AI automation. */
export interface AiAutomationRecordStartsGained {
  /** Its dish; absent for one the change itself would make. */
  readonly automation_id?: string;
  readonly name: string;
  /** The kinds of record it may make, once the change goes. */
  readonly kinds: readonly WorkEntityKind[];
  readonly recipes: readonly AiAutomationRecipeStartGained[];
  /** A recipe further along than Recued follows would start too, and does not now. */
  readonly deeper: boolean;
}

/** What a change would add, for each automation it adds anything for. None: the change goes without a word. */
export interface AiAutomationRecordStartsPreview {
  readonly automations: readonly AiAutomationRecordStartsGained[];
}

/** A line of the warning. One that acts without asking carries the offer: both choices in the owner's words, the
 *  first their own setting as it stands, and the Always allows "Ask me first" turns off. */
export interface AiAutomationRecordStartsWarningLine {
  readonly key: string;
  readonly text: string;
  readonly ask_first?: {
    readonly trigger_id: string;
    readonly name: string;
    readonly preapproval_ids: readonly string[];
    readonly keep: string;
    readonly ask: string;
  };
}

export interface AiAutomationRecordStartsWarning {
  readonly title: string;
  readonly intro: string;
  /** One for each automation, headed by what it can make. */
  readonly blocks: ReadonlyArray<{
    readonly key: string;
    readonly head: string;
    readonly lines: readonly AiAutomationRecordStartsWarningLine[];
  }>;
  /** Said under the lines when any of them carries the offer. */
  readonly ask_first_note?: string;
}

const gainedWords = (recipe: AiAutomationRecipeStartGained): string => recipe.gained === 'acts'
  ? `${aiAutomationRecipeStartWords(recipe)}. With Always allow on, it will act on them without asking.`
  : `${aiAutomationRecipeStartWords(recipe, 'once')}${aiAutomationRecipeActsWords(recipe)}`;

/** The warning in the owner's words (§6.1): for each automation, what it can make and each recipe the change would
 *  let its records start, or let act without asking. Read as 'unreadable', it says Recued could not tell, never none. */
export const aiAutomationRecordStartsWarning = (
  preview: AiAutomationRecordStartsPreview | 'unreadable',
): AiAutomationRecordStartsWarning => {
  if (preview === 'unreadable') {
    return {
      title: 'Recued could not check your recipes',
      intro: 'Recued could not read which of your recipes an AI automation\'s records would start once this goes.'
        + ' Continue makes the change anyway; Cancel leaves everything as it was.',
      blocks: [],
    };
  }
  const blocks = preview.automations.map((automation, at) => ({
    key: automation.automation_id ?? `new_${String(at)}`,
    head: automation.kinds.length > 0
      ? `“${automation.name}” can make ${aiAutomationKindsWords(automation.kinds)}.`
      : `“${automation.name}”`,
    lines: [
      ...automation.recipes.map((recipe): AiAutomationRecordStartsWarningLine => ({
        key: recipe.trigger_id,
        text: gainedWords(recipe),
        ...(recipe.gained === 'starts' && recipe.preapprovals.length > 0 ? { ask_first: {
          trigger_id: recipe.trigger_id, name: recipe.name, preapproval_ids: recipe.preapprovals.map((each) => each.id),
          keep: 'Keep acting without asking', ask: 'Ask me first',
        } } : {}),
      })),
      ...(automation.deeper ? [{
        key: 'deeper',
        text: `Recued follows them ${String(AI_AUTOMATION_RECORD_START_STEPS)} recipes deep, and a recipe further along`
          + ' will start too: it is not named here.',
      }] : []),
    ],
  }));
  const offered = blocks.some((block) => block.lines.some((line) => line.ask_first !== undefined));
  // An Always allow turned on starts nothing new: the recipe it is on already starts, and now acts without asking.
  const starts = preview.automations.some((automation) => automation.deeper
    || automation.recipes.some((recipe) => recipe.gained === 'starts'));
  return {
    ...(starts
      ? {
        title: 'This lets an AI automation start your recipes',
        intro: 'Once this goes, records an AI automation makes will start these recipes of yours. Each does what its own'
          + ' steps say, as it does for any record.',
      }
      : {
        title: 'This lets a recipe act on an AI automation\'s records',
        intro: 'Records an AI automation makes start this recipe of yours. Once this goes, it acts on them without asking.'
          + ' It does what its own steps say, as it does for any record.',
      }),
    blocks,
    ...(offered
      ? { ask_first_note: 'Ask me first turns its Always allow off, as the Contracts page does. Cancel leaves everything'
          + ' as it was.' }
      : {}),
  };
};
