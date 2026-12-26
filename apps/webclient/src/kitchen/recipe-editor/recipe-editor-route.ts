/** Kitchen recipe workbench. The route owns an unsaved document, editor history,
 * field drafts, navigation, and sample results; callers supply server simulation, validation
 * and persistence. Owner webhook controls remain separate from document history. */

import type {
  LocalRecipeWebhookDoorPreview,
  LocalRecipeWebhookDoorStatus,
  LocalRecipeWebhookStatus,
  RecipeDefinition,
  RecipeEventTrigger,
  RecipeWebhookRequirement,
  PrefetchOpStep,
  RecipeStep,
  Condition,
  ConditionOp,
  MailFactTypeSpec,
  MailTemplate,
  MailTemplateDefinition,
  RecipeRegressionStepChange,
  RecipeRunCaptureSummary,
  ServerExecuteResponse,
  VariableDefault,
  WebhookIngressBindingSelection,
  WebhookIngressView,
} from '@recued/contracts';
import {
  FORM_RESPONSE_ON_SHORTHAND,
  MAIL_FACT_BUILTIN_TYPES,
  mailFactOn,
  parseCondition,
  parseTriggerOn,
  recipeBrowserSettings,
  recipeEventTriggerNotes,
  recipeMailboxSettings,
  recipeProjectSettings,
  repointRecipePack,
  RECIPE_RUN_CAPTURE_LIMITS,
  UNARY_OPS,
  validateRecipeEventTriggerEntry,
  WEBHOOK_PROFILE_REGISTRY,
} from '@recued/contracts';
import { TRANSFORM_SCHEMAS, type ParamDef } from '@recued/transforms';
import {
  createValueEditor, parseEditorValue, REFERENCE_PICKER_LABEL, type FieldDraft, type ReferenceGroup,
} from './value-editor.js';
import { createEditorHistory, readEditorDraft, writeEditorDraft, type DraftRecovery, type EditorSnapshot } from './editor-history.js';
import {
  createRecipeTestMenu, observeRecipeOutlineLayout, observeRecipeSampleLayout, observeRecipeSaveReviewLayout, observeRecipeStepsToolbar,
  revealRecipeEditorControl, revealRecipeOutlineSection, renderRecipeSettings,
  scrollBelowRecipeEditorTopbar, EDITOR_WORKBENCH_STYLES, RECIPE_EDITOR_DESKTOP_MEDIA, RECIPE_EDITOR_SHORT_DESKTOP_MEDIA,
  RECIPE_ARGUMENT_EDITOR_SELECTOR, RECIPE_ARGUMENT_HEIGHT_PROPERTY,
  RECIPE_STEPS_TOOLBAR_PINNED_ATTR, RECIPE_STEPS_TOOLBAR_GAP,
} from './editor-panels.js';
import type { RecipeSimulationResult } from '@recued/contracts';
import type { RecipeSimulationCaller } from './recipe-simulation-caller.js';
import type { RecipeTryCaller, RecipeTryResult } from './recipe-try-caller.js';
import type { RecipeRegressionCaller } from './recipe-regression-caller.js';
import { createRecipeRegressionPanel } from './recipe-regression-panel.js';
import { createRecipeRunCapturePanel } from './recipe-run-capture-panel.js';
import type { RecipeRunCaptureCaller } from './recipe-run-capture-caller.js';
import { createRecipeReleasePanel } from './recipe-release-panel.js';
import { adoptRecipe, canonicalJson, sameAdoptedRecipe } from './recipe-adopt.js';
import { selectRecordedTrialSelector, type TrialStepError } from './trial-selector.js';
import type { RecipeReleaseCaller } from './recipe-release-caller.js';
import type { RecipeReleaseView } from '@recued/contracts';
import { PRIMITIVE_STYLES } from '@recued/ui-shared/primitives';
import {
  RunModal,
  startPhrase,
  wireConfigEditorOverlay,
  type BrowserVariableCallers,
  type ConfigEditorOverlayHandle,
  type MailboxVariableCallers,
  type ProjectVariableCallers,
} from '@recued/ui-shared';
import type { HeldRunDelivery } from '../../held-run-follow.js';

import {
  applyFieldToStep,
  createBlankOpStep,
  createBlankStep,
  formatCSV,
  formatCondition,
  generateStepId,
  parseCSV,
  parseStepFieldValue,
  removeStepById,
  renameStepIdInRecipe,
  reorderSteps,
  validateStepIdRename,
} from './step-utils.js';
import {
  CONDITION_OP_LABELS,
  detectStepKind,
  enumerateIngredientInputs,
  enumerateOpArgs,
  enumerateTransformParams,
  getStepDiscriminator,
  type StepKind,
} from './step-logic.js';
import {
  FORM_RESPONSE_EVENT_RECORD_ID_REF,
  FORM_RESPONSE_READER_OP,
} from './form-response-automation-seed.js';
import { humanizeRpcError } from '../../shell/rpc-error-copy.js';
// D-201 Slice 10AX — the owner's closing in the words the webhook's card uses too.
import { ownerClosedDoorClause } from '../../connections/webhook-door-words.js';
import { mailTemplateVariableNames, starterChanged, starterOf, starterSourceOf } from './mail-template-starters.js';

// ────────────────────────────────────────────────────────────────
// Test/route attribute hooks (mirror INGREDIENT_BUILDER_*_ATTR)
// ────────────────────────────────────────────────────────────────

export const RECIPE_EDITOR_STYLES_MARKER = 'data-recued-recipe-editor-styles';
export const RECIPE_EDITOR_ROUTE_ATTR = 'data-recued-recipe-editor-route';
/** Programmatic route-entry target; focus announces the editor without placing
 *  a caret in a mutable recipe field. */
export const RECIPE_EDITOR_HEADING_ATTR = 'data-recued-recipe-editor-heading';
/** Each step card — value is the step id. */
export const RECIPE_EDITOR_ROW_ATTR = 'data-recued-recipe-editor-step';
/** Each editable field — value is a `data-field` key like `param:foo`,
 *  `input:bar`, `skip_when`, `fail_on`, `step_id`. */
export const RECIPE_EDITOR_FIELD_ATTR = 'data-recued-recipe-editor-field';
export const RECIPE_EDITOR_ADD_KIND_ATTR = 'data-recued-recipe-editor-add-kind';
export const RECIPE_EDITOR_ADD_NAME_ATTR = 'data-recued-recipe-editor-add-name';
export const RECIPE_EDITOR_ADD_ATTR = 'data-recued-recipe-editor-add';
export const RECIPE_EDITOR_REMOVE_ATTR = 'data-recued-recipe-editor-remove';
/** Per-step "move up" / "move down" reorder buttons — value is the step id. */
export const RECIPE_EDITOR_MOVE_UP_ATTR = 'data-recued-recipe-editor-move-up';
export const RECIPE_EDITOR_MOVE_DOWN_ATTR = 'data-recued-recipe-editor-move-down';
const RECIPE_EDITOR_MOVE_TO_ATTR = 'data-recued-recipe-editor-move-to';
/** The "+ Skip when" / "+ Fail on" / "+ Stop when" reveal buttons on a step
 *  card with no condition set — value is `<step_id>:<field>`. */
export const RECIPE_EDITOR_COND_ADD_ATTR = 'data-recued-recipe-editor-cond-add';
/** The Steps-header Collapse-all / Expand-all toggle. */
export const RECIPE_EDITOR_COLLAPSE_ALL_ATTR =
  'data-recued-recipe-editor-collapse-all';
export const RECIPE_EDITOR_VALIDATE_ATTR = 'data-recued-recipe-editor-validate';
/** D-402 slice C — "Try it", a recipe not saved yet run once for real, and what it did. */
export const RECIPE_EDITOR_TRY_ATTR = 'data-recued-recipe-editor-try';
export const RECIPE_EDITOR_TRIAL_ATTR = 'data-recued-recipe-trial';
export const RECIPE_EDITOR_TRIAL_STATUS_ATTR = 'data-recued-recipe-trial-status';
export const RECIPE_EDITOR_TRIAL_ERROR_ATTR = 'data-recued-recipe-trial-error';
export const RECIPE_EDITOR_TRIAL_CAPTURE_ATTR = 'data-recued-recipe-trial-capture';
/** D-402 slice C5 — the waits between reads of a held trial's saved test once the run ended, while the
 *  server still builds it (its replay is bounded at 10 seconds). */
export const TRIAL_CAPTURE_READ_DELAYS_MS: readonly number[] = [250, 500, 1_000, 2_000, 4_000, 8_000];
/** D-402 slice C5 — the saved test of a held trial that ended, while it is read again, or once it
 *  cannot be told. */
const TRIAL_CAPTURE_LINES = {
  checking: 'Checking whether this run is the recipe\'s saved test…',
  gone: 'No saved test from this run: it is no longer kept.',
  unknown: 'Whether this run is the recipe\'s saved test shows on its page, once you save it.',
} as const;
export const RECIPE_EDITOR_SAVE_ATTR = 'data-recued-recipe-editor-save';
export const RECIPE_EDITOR_RECIPE_ID_ATTR = 'data-recued-recipe-editor-recipe-id';
export const RECIPE_EDITOR_RECIPE_NAME_ATTR = 'data-recued-recipe-editor-recipe-name';
let recipePickerSerial = 0;
let recipeValidationReportSerial = 0;
const RECIPE_EDITOR_UNSAVED_STATUS = 'You have changes. Check them, or save.';
const RECIPE_EDITOR_HISTORY_STATUS = {
  undo: 'Undid last edit',
  redo: 'Redid edit',
} as const;
const RECIPE_EDITOR_INVALID_FIELDS_STATUS = 'Fill in the boxes marked before you check or save.';
const failedRecipeCheckStatus = (count: number): string => `Check failed: ${plural(count, 'issue')}`;
const savedRecipeStatus = (id: string, version: number): string => `Saved ${id} v${version}`;
/** D-333 — switches a pack the recipe needs to its copy, or back (value = the pack it names now). */
export const RECIPE_EDITOR_PACK_SWITCH_ATTR = 'data-recued-recipe-editor-pack-switch';
export const RECIPE_EDITOR_STATUS_ATTR = 'data-recued-recipe-editor-status';
export const RECIPE_EDITOR_ISSUES_ATTR = 'data-recued-recipe-editor-issues';
export const RECIPE_EDITOR_ISSUE_ATTR = 'data-recued-recipe-editor-issue';
export const RECIPE_EDITOR_VALID_CHIP_ATTR = 'data-recued-recipe-editor-valid';
export const RECIPE_EDITOR_DIRTY_ATTR = 'data-recued-recipe-editor-dirty';
export const RECIPE_EDITOR_OP_NOTICE_ATTR = 'data-recued-recipe-editor-op-notice';
/** The "new arg name" input in an op-step's Add-arg control. */
export const RECIPE_EDITOR_OP_ARG_NAME_ATTR = 'data-recued-recipe-editor-op-arg-name';
/** The "Add arg" button in an op-step body. */
export const RECIPE_EDITOR_OP_ARG_ADD_ATTR = 'data-recued-recipe-editor-op-arg-add';
/** The per-arg Remove button — value is the arg name. */
export const RECIPE_EDITOR_OP_ARG_REMOVE_ATTR = 'data-recued-recipe-editor-op-arg-remove';
/** The recipe-level Connection-variables / dependencies section. */
export const RECIPE_EDITOR_BINDINGS_ATTR = 'data-recued-recipe-editor-bindings';
/** Each connection-variable row — value is the variable name. */
export const RECIPE_EDITOR_CONN_VAR_ROW_ATTR = 'data-recued-recipe-editor-conn-var';
/** The per-variable Remove button — value is the variable name. */
export const RECIPE_EDITOR_CONN_VAR_REMOVE_ATTR = 'data-recued-recipe-editor-conn-var-remove';
/** The "new connection input" name input. */
export const RECIPE_EDITOR_CONN_VAR_NAME_ATTR = 'data-recued-recipe-editor-conn-var-name';
/** The "new connection input" kind select. */
export const RECIPE_EDITOR_CONN_VAR_KIND_ATTR = 'data-recued-recipe-editor-conn-var-kind';
/** The "Add variable" button. */
export const RECIPE_EDITOR_CONN_VAR_ADD_ATTR = 'data-recued-recipe-editor-conn-var-add';
/** D-320 phase 3 — the advice under an API connection input to remove it (value =
 *  the input's name). */
export const RECIPE_EDITOR_CONN_VAR_ADVICE_ATTR = 'data-recued-recipe-editor-conn-var-advice';
/** D-315 §5.2 — the recipe's mail template settings, each row (value = the
 *  setting's name), its "copy from" choice, its copy button, and the add
 *  control's name input and button. */
export const RECIPE_EDITOR_MAIL_TEMPLATES_ATTR = 'data-recued-recipe-editor-mail-templates';
export const RECIPE_EDITOR_MAIL_TEMPLATE_ROW_ATTR = 'data-recued-recipe-editor-mail-template';
export const RECIPE_EDITOR_MAIL_TEMPLATE_SOURCE_ATTR = 'data-recued-recipe-editor-mail-template-source';
export const RECIPE_EDITOR_MAIL_TEMPLATE_COPY_ATTR = 'data-recued-recipe-editor-mail-template-copy';
export const RECIPE_EDITOR_MAIL_TEMPLATE_NAME_ATTR = 'data-recued-recipe-editor-mail-template-name';
export const RECIPE_EDITOR_MAIL_TEMPLATE_ADD_ATTR = 'data-recued-recipe-editor-mail-template-add';
const RECIPE_EDITOR_MAIL_TEMPLATE_ADD_MIN_WIDTH = 730;
/** Recipe-level warehouse-event subscriptions. */
export const RECIPE_EDITOR_TRIGGERS_ATTR = 'data-recued-recipe-editor-triggers';
/** One event-trigger row — value is its array index. */
export const RECIPE_EDITOR_TRIGGER_ROW_ATTR = 'data-recued-recipe-editor-trigger';
/** Editable form-definition narrowing on the accepted-response preset. */
export const RECIPE_EDITOR_TRIGGER_FORM_ID_ATTR =
  'data-recued-recipe-editor-trigger-form-id';
/** Editable raw warehouse-bus pattern on a custom trigger. */
export const RECIPE_EDITOR_TRIGGER_EVENT_ATTR = 'data-recued-recipe-editor-trigger-event';
/** A mail-fact trigger's controls (D-315 §5.1) — value is `<index>:type`,
 *  `<index>:field:<name>`, `<index>:where`, `<index>:value` or
 *  `<index>:problems`. */
export const RECIPE_EDITOR_TRIGGER_FACT_ATTR = 'data-recued-recipe-editor-trigger-fact';
/** Per-row remove control — value is its array index. */
export const RECIPE_EDITOR_TRIGGER_REMOVE_ATTR = 'data-recued-recipe-editor-trigger-remove';
/** New-trigger kind picker. */
export const RECIPE_EDITOR_TRIGGER_ADD_KIND_ATTR =
  'data-recued-recipe-editor-trigger-add-kind';
/** New custom-trigger event pattern input. */
export const RECIPE_EDITOR_TRIGGER_ADD_EVENT_ATTR =
  'data-recued-recipe-editor-trigger-add-event';
/** New mail-fact trigger's kind of email (`''`: any kind). */
export const RECIPE_EDITOR_TRIGGER_ADD_FACT_TYPE_ATTR =
  'data-recued-recipe-editor-trigger-add-fact-type';
/** Add-trigger action. */
export const RECIPE_EDITOR_TRIGGER_ADD_ATTR = 'data-recued-recipe-editor-trigger-add';
const RECIPE_EDITOR_TRIGGER_ADD_FORM_ID = 'recipe-editor-trigger-add-form';
const RECIPE_EDITOR_TRIGGER_DESKTOP_MIN_WIDTH = 700;
const RECIPE_EDITOR_FILTERED_EVENT_MIN_WIDTH = 864;
const RECIPE_EDITOR_OP_CONDITIONS_MIN_WIDTH = 720;
/** Accepted-response event → full-record reader bridge (`missing` /
 *  `needs-binding` / `ready`). */
export const RECIPE_EDITOR_FORM_RESPONSE_READER_ATTR =
  'data-recued-recipe-editor-form-response-reader';
/** Response-reader action (`add` or explicit `bind`). */
export const RECIPE_EDITOR_FORM_RESPONSE_READER_ACTION_ATTR =
  'data-recued-recipe-editor-form-response-reader-action';
/** Standalone recipe webhook ingress chooser + arm state. */
export const RECIPE_EDITOR_WEBHOOKS_ATTR = 'data-recued-recipe-editor-webhooks';
export const RECIPE_EDITOR_WEBHOOK_SELECT_ATTR =
  'data-recued-recipe-editor-webhook-select';
export const RECIPE_EDITOR_WEBHOOK_ARM_ATTR = 'data-recued-recipe-editor-webhook-arm';
export const RECIPE_EDITOR_WEBHOOK_DISARM_ATTR =
  'data-recued-recipe-editor-webhook-disarm';
export const RECIPE_EDITOR_WEBHOOK_STATUS_ATTR =
  'data-recued-recipe-editor-webhook-status';
export const RECIPE_EDITOR_WEBHOOK_ADD_ATTR = 'data-recued-recipe-editor-webhook-add';
export const RECIPE_EDITOR_WEBHOOK_REMOVE_ATTR =
  'data-recued-recipe-editor-webhook-remove';
/** D-209 #1 Task 3 — the door-authority consent block. Attribute value = the
 * door state (`minted` / `missing` / `refused`) so tests can pin the branch. */
export const RECIPE_EDITOR_WEBHOOK_DOOR_ATTR = 'data-recued-recipe-editor-webhook-door';
/** D-201 Slice 10I — the save's "keep its webhook on?", asked before anything
 *  is saved; its value is `checking` or `asking`. Its buttons carry
 *  `RECIPE_EDITOR_SAVE_ANSWER_ATTR` = `keep-on` / `switch-off` / `cancel`. */
export const RECIPE_EDITOR_SAVE_QUESTION_ATTR = 'data-recued-recipe-editor-save-question';
export const RECIPE_EDITOR_SAVE_ANSWER_ATTR = 'data-recued-recipe-editor-save-answer';

// ────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────

export interface RecipeValidateIssue {
  path?: string;
  message: string;
  severity: string;
}

export interface RecipeValidateResult {
  ok: boolean;
  issues: RecipeValidateIssue[];
}

export interface RecipeSaveResult {
  saved: true;
  recipe_id: string;
  version: number;
  name: string;
  /** D-182 — non-blocking advisories from the save seam (e.g. a Tier-P op whose
   *  pack isn't covered by `depends_on`). The recipe saved; these are surfaced
   *  as `warn`-severity issues. */
  op_warnings?: string[];
  webhook?: LocalRecipeWebhookStatus;
}

export interface RecipeWebhookControl {
  ingresses: readonly WebhookIngressView[];
  initialStatus: LocalRecipeWebhookStatus;
  armCaller: (args: { recipe_id: string }) => Promise<{
    webhook: LocalRecipeWebhookStatus;
  }>;
  disarmCaller: (args: { recipe_id: string }) => Promise<{
    webhook: LocalRecipeWebhookStatus;
  }>;
  /** D-201 Slice 10I — what saving a draft would let its webhook do. Without
   *  it a save leaves the webhook off, as before. */
  previewCaller?: (args: {
    recipe: RecipeDefinition;
    /** D-201 Slice 10M — the ways in the save would send. */
    webhook_bindings?: ReadonlyArray<WebhookIngressBindingSelection>;
  }) => Promise<{
    door: LocalRecipeWebhookDoorPreview | null;
  }>;
}

export type RecipeEditorSaveStage =
  | 'idle'
  | 'validating'
  | 'saving'
  | 'saved'
  | 'error';

export interface BootstrapRecipeEditorRouteOptions {
  root: HTMLElement;
  document?: Document;
  recovery?: DraftRecovery;
  validateCaller: (args: { recipe: RecipeDefinition }) => Promise<RecipeValidateResult>;
  simulateCaller?: RecipeSimulationCaller;
  /** D-402 slice C — "Try it" for a recipe not saved yet: Kitchen's work in progress only. */
  tryCaller?: RecipeTryCaller;
  /** D-402 slice C5 — a trial held for the owner's answer, followed to its end (`held-run-follow.ts`), so
   *  the trial says what it did once they answer, wherever they answer. Without it, the trial says its
   *  result shows in Logs. */
  followHeldRun?: (held: ServerExecuteResponse, deliver: HeldRunDelivery) => () => void;
  /** D-402 slice C5 — the recipe's captures (`recipe.capture.list`), so a held trial that ended says
   *  whether it is the recipe's saved test. */
  trialCapturesCaller?: (args: { recipe_id: string }) => Promise<{ captures: RecipeRunCaptureSummary[] }>;
  /** D-402 slice C5 — the owner's browsers, mailboxes and projects, which a trial's settings offer for a
   *  setting that names one. Without them, such a setting is a text box. */
  trialSettingsCallers?: {
    readonly browsers?: BrowserVariableCallers;
    readonly mailboxes?: MailboxVariableCallers;
    readonly projects?: ProjectVariableCallers;
  };
  regressionCaller?: RecipeRegressionCaller;
  captureCaller?: RecipeRunCaptureCaller;
  failedRunId?: string;
  initialStepId?: string;
  releaseCaller?: RecipeReleaseCaller;
  releaseInitial?: RecipeReleaseView;
  saveCaller: (args: {
    recipe: RecipeDefinition;
    publisher_id?: string;
    webhook_bindings?: ReadonlyArray<WebhookIngressBindingSelection>;
    /** D-201 Slice 10I — the owner's answer to "keep its webhook on?". */
    webhook_on?: boolean;
    /** D-201 Slice 10M — the `consent` of the question answered. */
    webhook_consent?: string;
  }) => Promise<RecipeSaveResult>;
  /** Present only on the owner Kitchen surface. MCP authoring deliberately has
   * no equivalent arm authority. */
  webhookControl?: RecipeWebhookControl;
  /** D-315 §5.1 — the kinds of email the owner made on this server, so a
   *  mail-fact trigger can watch their variables too. Without it the pickers
   *  offer the built-in kinds' alone. */
  mailFactTypesCaller?: () => Promise<{ readonly types: readonly MailFactTypeSpec[] }>;
  /** D-333 — the packs copied in Kitchen and what each copies, so a pack the recipe needs can
   *  be switched to its copy (or back) with one button. Without it no switch is offered. */
  packCopiesCaller?: () => Promise<{ copies: ReadonlyArray<{ pack_ref: string; copy_of: string }> }>;
  /** D-333 — the recipe is the owner's own (saved from Kitchen). Absent: it is. Switching the
   *  packs of another author's recipe makes a copy of it instead, as a pack's copy does. */
  ownRecipe?: boolean;
  /** D-315 §5.2 — the author's own mail templates, so a `mail_template`
   *  setting can bring one as its starter. */
  mailTemplatesCaller?: () => Promise<{ readonly templates: readonly MailTemplate[] }>;
  /** D-315 §5.2 — one of them as a starter, checked by the author's server for
   *  anything of their mail (`mail_fact.template.starter`). */
  mailTemplateStarterCaller?: (args: { template_id: string }) => Promise<{ readonly starter: MailTemplateDefinition }>;
  initialRecipe?: RecipeDefinition;
  /** A caller-provided draft that has never been persisted. New-recipe entry
   *  points set this so the shell leave guard protects the seeded work even
   *  before the owner edits a field. Existing loaded recipes leave it false. */
  initialDirty?: boolean;
  /** Post-persist navigation hook. The editor has already recorded the save as
   *  successful before this runs; callers use it to replace a contextual
   *  `new` URL with the canonical installed-recipe URL. `saved` is the recipe as
   *  saved, at its new version (D-333: edits made meanwhile are not in it). */
  onSaved?: (result: RecipeSaveResult, saved: RecipeDefinition) => void;
  /** D-333 — every change to the recipe (an edit, a structural change, undo or redo),
   *  so Kitchen can keep the work in progress as it is typed. */
  onChange?: (recipe: RecipeDefinition) => void;
}

export interface RecipeEditorRoute {
  dispose(): void;
  getRecipe(): RecipeDefinition;
  /** True while the working recipe has edits that navigating away would
   *  discard — the shell's leave-guard seam. */
  hasUnsavedChanges(): boolean;
  /** Validate/save request already dispatched to the source server. */
  hasInFlightWork(): boolean;
}

interface RecipeEditorState {
  recipe: RecipeDefinition;
  saveStage: RecipeEditorSaveStage;
  issues: RecipeValidateIssue[];
  status: string;
  /** A field edit happened since the last SAVE. The label-carries-state pattern
   *  (pack editor): the Save button label, not its disabled flag, tracks
   *  progress so a focused field edit (which calls markDirty WITHOUT a
   *  rerender) never disables the button mid-typing. Only a successful save
   *  clears it — validating doesn't make edits any less unsaved. */
  dirty: boolean;
  /** Step ids whose cards render collapsed (summary only). Survives rerenders;
   *  a fresh (added) step is never in here, so it opens for editing. */
  collapsed: Set<string>;
  /** `<step_id>:<field>` keys whose empty skip_when / fail_on / stop_when
   *  builder is force-shown (the user clicked its "+" button). A set field
   *  always shows its builder without needing an entry here. */
  openConditions: Set<string>;
  /** Bumped by every edit. A save captures the epoch at dispatch; if edits
   *  landed mid-flight the completion must NOT clear `dirty` — those
   *  keystrokes are not in the saved recipe. */
  editEpoch: number;
}

// ────────────────────────────────────────────────────────────────
// Blank recipe + helpers
// ────────────────────────────────────────────────────────────────

/** A minimal valid `RecipeDefinition` for a fresh editor. Fills every required
 *  field (`version` / `ttl` / `variables` / `prefetch_steps`) so the working
 *  value type-checks; the visible defaults match the spec (`new-recipe`,
 *  "New recipe"). */
const blankRecipe = (): RecipeDefinition => ({
  recipe_id: 'new-recipe',
  version: 1,
  ttl: 300,
  metadata: {
    name: 'New recipe',
    description: '',
    author: '',
    supported_platforms: [],
  },
  variables: {},
  prefetch_steps: [],
  steps: [],
  output: { render: [] },
});

/** The kinds the Add-step control offers. Op-steps are inline-authorable since
 *  the D-182 absorb (the `recipe.save` seam lowers + runs them). */
type AddStepKind = 'transform' | 'ingredient' | 'guard' | 'op';
const ADD_STEP_KINDS: ReadonlyArray<AddStepKind> = [
  'transform',
  'ingredient',
  'guard',
  'op',
];

const TRANSFORM_NAMES: readonly string[] = Object.keys(TRANSFORM_SCHEMAS).sort();
const DEFAULT_ADD_TRANSFORM = TRANSFORM_NAMES.includes('filter') ? 'filter' : (TRANSFORM_NAMES[0] ?? '');

/** Connection-variable kinds (the `connection_kind` facet — an unlisted
 *  ValueHint field accepted by design; see value-hint.ts CONTRACT_GAP).
 *  D-320 phase 3 (3d): a new one is never `api`. A step that calls a pack uses the
 *  connection chosen for that pack, so a recipe names none; an existing `api` one
 *  is shown as it is, with the advice to remove it. */
const CONNECTION_KINDS = ['notification', 'mcp'] as const;

const ADD_TRIGGER_KINDS = ['A form answer you accepted', 'A mail fact', 'Your own event pattern'] as const;
type AddTriggerKind = (typeof ADD_TRIGGER_KINDS)[number];

/** D-315 §5.1 — a mail-fact trigger, on one kind of email (ruling 43) or on
 *  any kind that has what it watches (ruling 42): the kind it names, or null. */
const mailFactTriggerType = (trigger: RecipeEventTrigger): string | null | undefined => {
  if (trigger.event !== undefined || typeof trigger.on !== 'string') return undefined;
  const parsed = parseTriggerOn(trigger.on);
  return parsed?.kind === 'mail_fact' ? parsed.type : undefined;
};
const isMailFactTrigger = (trigger: RecipeEventTrigger): boolean => mailFactTriggerType(trigger) !== undefined;

/** Whether the owner's kinds of email are known: until they are, a kind the
 *  recipe names that is not built in may well be one of them. */
type OwnedMailFactKinds = 'loading' | 'loaded' | 'unread';

/** The kinds a mail-fact trigger may be on: any, the built-in ones, the
 *  owner's — and one not among them, kept as the recipe names it. It is "not
 *  on this server" only once the server's kinds have been read. */
const mailFactKindOptions = (
  owned: readonly MailFactTypeSpec[],
  current: string | null,
  known: OwnedMailFactKinds,
): { value: string; label: string }[] => {
  const options = [
    { value: '', label: 'Any kind that has what it watches' },
    ...MAIL_FACT_BUILTIN_TYPES.map((kind) => ({ value: kind.id, label: kind.name })),
    ...owned.map((kind) => ({ value: kind.id, label: `${kind.name} (you made it)` })),
  ];
  if (current !== null && !options.some((option) => option.value === current)) {
    options.push({
      value: current,
      label: known === 'loaded' ? `${current} (not on this server)`
        : known === 'loading' ? `${current} (reading your kinds of email…)`
        : `${current} (your kinds of email could not be read)`,
    });
  }
  return options;
};

/** Build a `type:'connection'` recipe variable. `type` / `connection_kind` are
 *  unlisted ValueHint fields (the structural validator accepts them by design),
 *  so the shape is cast through `unknown`. */
const makeConnectionVar = (label: string, kind: string): VariableDefault =>
  ({
    label,
    type: 'connection',
    connection_kind: kind,
    default: '',
  } as unknown as VariableDefault);

const KIND_PILL_LABEL: Record<StepKind, string> = {
  transform: 'TRANSFORM',
  ingredient: 'INGREDIENT',
  guard: 'GUARD',
  op: 'OP',
};

/** The gated per-step condition fields — the one list every consumer (builder
 *  render, reveal buttons, rename carry-over, removal pruning) shares. */
const CONDITION_FIELDS = ['skip_when', 'fail_on', 'stop_when'] as const;
type ConditionField = (typeof CONDITION_FIELDS)[number];

/** How each condition field reads on a step card. */
const CONDITION_LABELS: Record<ConditionField, string> = {
  skip_when: 'Skip when',
  fail_on: 'Fail on',
  stop_when: 'Stop when',
};

// D-201 Slice 10BD — `adoptRecipe` lives in its own module, which the release
// panel reads too; exported here as before.
export { adoptRecipe };

/** All step ids across prefetch + steps — for rename uniqueness checks. */
const allStepIds = (recipe: RecipeDefinition): string[] => [
  // ⚠ Same optional-field hazard as the Prefetch section guard below: the key
  // is absent on a valid recipe, and unguarded this threw on every rename.
  ...(recipe.trigger_steps ?? []).map((s) => s.id),
  ...(recipe.prefetch_steps ?? []).map((s) => s.id),
  ...recipe.steps.map((s) => s.id),
];

/** Names of the recipe's `type:'connection'` variables — the legal op-step
 *  connection slots. (`'connection'` is an unlisted ValueHint type accepted by
 *  design.) The slot UI to DECLARE these lands in a later slice; until then this
 *  surfaces any that a loaded recipe already carries so the op body offers a
 *  picker instead of free text. */
const connectionVarNames = (recipe: RecipeDefinition): string[] =>
  Object.entries(recipe.variables ?? {})
    .filter(
      ([, v]) =>
        v !== null
        && typeof v === 'object'
        && !Array.isArray(v)
        && (v as { type?: unknown }).type === 'connection',
    )
    .map(([name]) => name);

/** D-320 phase 3 — the recipe's API connection settings, which a recipe no
 *  longer declares (the validator's `api_connection_setting` advice). */
const apiConnectionVarNames = (recipe: RecipeDefinition): string[] =>
  connectionVarNames(recipe).filter(
    (name) => ((recipe.variables ?? {})[name] as { connection_kind?: unknown }).connection_kind === 'api',
  );

/** Coerce a `skip_when` / `fail_on` field (string | Condition | undefined) into
 *  the inline-string form the condition builder edits. Object-form conditions
 *  serialize to a non-empty JSON string, which the renderer shows read-only. */
const conditionFieldString = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  return JSON.stringify(value);
};

const isObjectCondition = (value: unknown): value is Condition =>
  value !== null
  && typeof value === 'object'
  && typeof (value as { field?: unknown }).field === 'string';

const serializeValue = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (value === undefined) return '';
  if (value === null) return 'null';
  return JSON.stringify(value);
};

const errorMessage = (error: unknown): string =>
  humanizeRpcError(error);

const plural = (count: number, singular: string): string =>
  `${count} ${singular}${count === 1 ? '' : 's'}`;

const stepSearchText = (step: RecipeStep): string => `${step.id} ${getStepDiscriminator(step)}`.toLowerCase();

// ────────────────────────────────────────────────────────────────
// Styles — token-only, sibling of the pack editor sheet
// ────────────────────────────────────────────────────────────────

const inlineOpArgField = '.recipe-editor-field:has(> .recipe-editor-arg-row > input)';
const singleFormAnswerTriggerRow = `.recipe-editor-trigger-row:has(
  > .recipe-editor-trigger-body > .recipe-editor-trigger-fields
  > .recipe-editor-field:only-child > [${RECIPE_EDITOR_TRIGGER_FORM_ID_ATTR}]
)`;
const filteredEventTriggerRow = '.recipe-editor-trigger-row--filtered-event';
const mailFactTriggerHeaderRow = `.recipe-editor-trigger-row:has(
  [${RECIPE_EDITOR_TRIGGER_FACT_ATTR}$=":type"]
):not(:has([${RECIPE_EDITOR_TRIGGER_FACT_ATTR}$=":template"]))`;
const mailFactTemplateTriggerRow = '.recipe-editor-trigger-row:has(.recipe-editor-fact-source)';
const mailFactField = (part: string): string =>
  `.recipe-editor-field:has(> [${RECIPE_EDITOR_TRIGGER_FACT_ATTR}$=":${part}"])`;

const compactStepToolbarStyles = (section: string): string => {
  const scope = `[${RECIPE_EDITOR_ROUTE_ATTR}] ${section}`;
  return `
    ${scope} > .recipe-editor-section-header {
      column-gap: 12px;
    }
    ${scope} > .recipe-editor-section-header > .recipe-editor-section-meta {
      margin-right: 0;
    }
    ${scope} .recipe-editor-add--step {
      flex: 1 1 390px;
      min-width: 0;
      grid-template-columns: minmax(115px, 0.75fr) minmax(162px, 1.25fr) auto;
      margin: 0;
      padding: 0;
      border: 0;
      background: transparent;
    }
    ${scope} .recipe-editor-add--step > .recipe-editor-add-copy {
      display: none;
    }
    ${scope} .recipe-editor-add--step > .recipe-editor-field {
      min-width: 0;
    }
  `;
};

export const RECIPE_EDITOR_STYLES = `
[${RECIPE_EDITOR_ROUTE_ATTR}] {
  box-sizing: border-box;
  max-width: 1200px;
  margin: 0 auto;
  padding: 20px 24px 40px;
  color: var(--fg);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar {
  position: sticky;
  top: 12px;
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  align-items: center;
  justify-content: space-between;
  margin: 0 0 24px;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 8px 24px rgba(24, 24, 27, 0.06), 0 1px 2px rgba(24, 24, 27, 0.04);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-header {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  align-items: end;
  flex: 1 1 620px;
  min-width: 0;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-heading {
  display: grid;
  gap: 2px;
  align-self: center;
  flex: 0 0 170px;
  min-width: 0;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-eyebrow {
  color: var(--accent);
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-subtitle {
  color: var(--fg-muted);
  font-size: 11px;
  line-height: 1.35;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-header .recipe-editor-field {
  flex: 1 1 200px;
  min-width: 180px;
  max-width: 320px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-save-actions {
  display: contents;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-statusbar {
  flex-basis: 100%;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] h1 {
  margin: 0;
  font-size: 21px;
  line-height: 1.15;
  font-weight: 720;
  letter-spacing: -0.02em;
  color: var(--fg-strong);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-field {
  display: grid;
  gap: 4px;
  min-width: 160px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] label {
  font-size: 12px;
  color: var(--fg-muted);
  font-weight: 600;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] input,
[${RECIPE_EDITOR_ROUTE_ATTR}] select,
[${RECIPE_EDITOR_ROUTE_ATTR}] textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 38px;
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  padding: 8px 11px;
  color: var(--fg);
  background: var(--surface);
  font: inherit;
  font-size: 13px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] input:focus-visible,
[${RECIPE_EDITOR_ROUTE_ATTR}] select:focus-visible,
[${RECIPE_EDITOR_ROUTE_ATTR}] textarea:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
  border-color: var(--accent);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] textarea {
  min-height: 58px;
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  line-height: 1.35;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] textarea[${RECIPE_EDITOR_FIELD_ATTR}="depends_on"] {
  field-sizing: content;
  min-height: 38px;
  max-height: calc(4lh + 18px);
  font-family: inherit;
  resize: none;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] [readonly],
[${RECIPE_EDITOR_ROUTE_ATTR}] [disabled] {
  background: var(--surface-sunk);
  color: var(--fg-muted);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-section {
  display: grid;
  gap: 14px;
  margin-top: 20px;
  padding: 20px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(24, 24, 27, 0.035);
}
[${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-row {
  display: grid;
  grid-template-columns: minmax(150px, .7fr) minmax(240px, 1.3fr);
  gap: 10px;
  align-items: end;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}
[${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-row code {
  overflow-wrap: anywhere;
  color: var(--fg-muted);
  font-size: 12px;
}
[${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
[${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-review,
[${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-bindings {
  display: contents;
}
@media ${RECIPE_EDITOR_DESKTOP_MEDIA} {
  [${RECIPE_EDITOR_WEBHOOKS_ATTR}]:has(> .recipe-editor-webhook-review) {
    container: recipe-webhooks / inline-size;
  }
  @container recipe-webhooks (min-width: 800px) {
    [${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-review {
      display: grid;
      grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr);
      align-items: start;
      gap: 14px;
    }
    [${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-bindings {
      display: grid;
      gap: 14px;
      min-width: 0;
    }
    [${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-bindings > .recipe-editor-webhook-row {
      grid-template-columns: minmax(0, 1fr);
    }
  }
}
[${RECIPE_EDITOR_WEBHOOK_STATUS_ATTR}] { color: var(--fg-muted); font-size: 12px; }
[${RECIPE_EDITOR_WEBHOOK_DOOR_ATTR}] {
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  display: grid;
  gap: 6px;
}
[${RECIPE_EDITOR_WEBHOOK_DOOR_ATTR}] p { margin: 0; font-size: 12px; }
[${RECIPE_EDITOR_WEBHOOK_DOOR_ATTR}] .recipe-editor-webhook-door-lede {
  font-weight: 650;
  color: var(--fg-strong);
}
[${RECIPE_EDITOR_WEBHOOK_DOOR_ATTR}] ul {
  margin: 0;
  padding-left: 18px;
  display: grid;
  gap: 2px;
}
[${RECIPE_EDITOR_WEBHOOK_DOOR_ATTR}] li { font-size: 12px; }
[${RECIPE_EDITOR_WEBHOOK_DOOR_ATTR}] code { overflow-wrap: anywhere; }
[${RECIPE_EDITOR_WEBHOOK_DOOR_ATTR}] .recipe-editor-webhook-door-help {
  color: var(--fg-muted);
}
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] {
  flex-basis: 100%;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--accent);
  border-radius: 10px;
  background: var(--surface);
  display: grid;
  gap: 6px;
}
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] p { margin: 0; font-size: 13px; }
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] .recipe-editor-save-question-lede {
  font-weight: 650;
  color: var(--fg-strong);
}
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] ul { margin: 0; padding-left: 18px; display: grid; gap: 2px; }
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] code { overflow-wrap: anywhere; }
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] .recipe-editor-save-question-help { color: var(--fg-muted); font-size: 12px; }
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] .recipe-editor-save-question-details {
  display: grid;
  align-content: start;
  gap: 6px;
  min-width: 0;
}
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] .recipe-editor-save-question-details[tabindex="0"] {
  overflow-y: auto;
  overscroll-behavior-y: contain;
}
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] .recipe-editor-save-question-details:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
[${RECIPE_EDITOR_SAVE_QUESTION_ATTR}] .recipe-editor-save-question-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-section-header {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-section-header > .recipe-editor-section-meta {
  margin-right: auto;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--fg-strong);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-section-meta {
  display: inline-flex;
  align-items: center;
  min-height: 22px;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--fg-muted);
  background: var(--surface);
  font-size: 11px;
  font-weight: 600;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add {
  flex: 1 0 100%;
  display: grid;
  gap: 10px;
  align-items: end;
  box-sizing: border-box;
  margin-top: 4px;
  padding: 12px;
  border: 1px dashed var(--border-strong);
  border-radius: 10px;
  background: var(--surface-sunk);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add--step {
  grid-template-columns: minmax(150px, 0.8fr) minmax(150px, 0.8fr) minmax(220px, 1fr) auto;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-position[hidden] {
  display: none;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-position-trigger {
  width: 100%;
  min-width: 0;
  min-height: 38px;
  justify-content: space-between;
  gap: 8px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-position-trigger > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-position-trigger::after {
  content: "";
  flex: none;
  width: 6px;
  height: 6px;
  border-right: 1px solid currentColor;
  border-bottom: 1px solid currentColor;
  transform: translateY(-2px) rotate(45deg);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add--compact {
  grid-template-columns: minmax(180px, 0.8fr) minmax(260px, 1.2fr) auto;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add--compact > .rx-btn {
  min-height: 38px;
}
[${RECIPE_EDITOR_MAIL_TEMPLATES_ATTR}] > .recipe-editor-section-header > .recipe-editor-mail-template-add {
  flex: 0 1 510px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
}
[${RECIPE_EDITOR_MAIL_TEMPLATES_ATTR}] > .recipe-editor-section-header > .recipe-editor-mail-template-add > .recipe-editor-field {
  grid-template-columns: max-content minmax(0, 1fr);
  align-items: center;
  column-gap: 8px;
  min-width: 0;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-copy {
  display: grid;
  gap: 3px;
  align-self: center;
  min-width: 0;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-copy strong {
  color: var(--fg-strong);
  font-size: 13px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-copy span {
  color: var(--fg-muted);
  font-size: 11px;
  line-height: 1.35;
}
@media ${RECIPE_EDITOR_DESKTOP_MEDIA} {
  ${compactStepToolbarStyles('.recipe-editor-section--steps')}
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add--step:has(> .recipe-editor-add-position:not([hidden])) {
    grid-template-columns: minmax(86px, 0.7fr) minmax(0, 1fr) minmax(0, 1.15fr) auto;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-section--trigger-steps {
    container: recipe-trigger-steps / inline-size;
  }
  @container recipe-trigger-steps (min-width: 680px) {
    ${compactStepToolbarStyles('.recipe-editor-section--trigger-steps')}
  }
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-card {
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  overflow: hidden;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-card:hover {
  border-color: var(--border-strong);
  box-shadow: 0 5px 16px rgba(24, 24, 27, 0.055);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary {
  list-style: none;
  cursor: pointer;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  padding: 12px 16px;
  transition: background 120ms ease;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary:hover {
  background: var(--surface-sunk);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary::before {
  content: "▸";
  flex: 0 0 auto;
  color: var(--fg-muted);
  font-size: 12px;
  transform-origin: center;
  transition: transform 120ms ease;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-card[open] > .recipe-editor-step-summary::before {
  transform: rotate(90deg);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary::-webkit-details-marker {
  display: none;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-card[open] > .recipe-editor-step-summary {
  border-bottom: 1px solid var(--border);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary .rx-btn {
  flex: 0 0 auto;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions {
  display: inline-flex;
  flex: 0 0 auto;
  gap: 6px;
  align-items: center;
  margin-left: auto;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions .rx-btn {
  min-width: 36px;
  min-height: 36px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] [${RECIPE_EDITOR_MOVE_TO_ATTR}][hidden] {
  display: none;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] button.recipe-editor-reference-picker {
  justify-content: flex-start;
  text-align: start;
  white-space: normal;
  overflow-wrap: anywhere;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog {
  box-sizing: border-box;
  width: min(440px, calc(100vw - 32px));
  padding: 20px;
  border: 1px solid var(--border-strong);
  border-radius: 14px;
  background: var(--surface);
  color: var(--fg);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog::backdrop {
  background: rgb(0 0 0 / 0.4);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog[open] {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: calc(100vh - 24px);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  flex: none;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog h2 {
  margin: 0;
  font-size: 18px;
  overflow-wrap: anywhere;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-step-dialog {
  width: min(640px, calc(100vw - 32px));
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-step-dialog > .recipe-editor-add {
  display: flex;
  flex: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-step-dialog > .recipe-editor-add > .recipe-editor-field {
  flex: 1 1 0;
  min-width: 0;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-step-dialog > .recipe-editor-add > .recipe-editor-field:first-child {
  flex: 0 1 112px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add-step-dialog > .recipe-editor-add > .recipe-editor-add-position {
  flex-grow: 1.3;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-position-actions {
  display: flex;
  flex: none;
  gap: 8px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-search {
  display: grid;
  gap: 8px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-results {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-results[hidden] {
  display: none;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog .recipe-editor-outline-list {
  max-height: none;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog .recipe-editor-outline-number {
  flex: 0 0 auto;
  min-width: 3ch;
  white-space: nowrap;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog :is(
  .recipe-editor-outline-list [aria-selected="true"],
  .recipe-editor-step-positions > [data-active],
  .recipe-editor-reference-results [data-active]
) {
  background: var(--accent-weak);
  border-color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] :is(.recipe-editor-picker-results, .recipe-editor-reference-choices) > .rx-btn {
  flex: none;
  justify-content: flex-start;
  text-align: start;
  white-space: normal;
  overflow-wrap: anywhere;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-reference-choices {
  flex: none;
  display: grid;
  gap: 4px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-reference-choices h3 {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--fg-muted);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-reference-results > .recipe-editor-reference-exact {
  justify-content: space-between;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-reference-source {
  flex: none;
  color: var(--fg-muted);
  font-size: 11px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-positions > [aria-selected="true"] {
  border-color: var(--accent);
}
@media (max-height: 300px) {
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog {
    padding: 12px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-dialog h2 {
    font-size: 16px;
    line-height: 1.25;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-picker-search {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
  }
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-identity {
  display: contents;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-id {
  flex: 0 1 200px;
  min-width: 140px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-id input {
  min-height: 28px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-id:has(> .recipe-editor-sample-return:not([hidden])) {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 2px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-sample-return {
  align-self: flex-end;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-disc {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  color: var(--fg-subtle);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-kind-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-weak);
  color: var(--accent);
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.02em;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-card {
  container: recipe-step / inline-size;
}
@media ${RECIPE_EDITOR_DESKTOP_MEDIA} {
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions:has(> [${RECIPE_EDITOR_MOVE_TO_ATTR}]) {
    gap: 2px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions:has(> [${RECIPE_EDITOR_MOVE_TO_ATTR}]) > .rx-btn {
    padding-inline: 4px;
  }
  @container recipe-step (min-width: 680px) {
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary {
      display: grid;
      grid-template-columns: max-content minmax(92px, max-content) minmax(0, 1fr) max-content;
      column-gap: 6px;
      padding-inline: 12px;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-kind-pill {
      justify-self: start;
      white-space: nowrap;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-identity {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 8px;
      min-width: 0;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-id {
      flex: 1 1 auto;
      min-width: min(100%, 140px);
      max-width: 100%;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-id input {
      field-sizing: content;
      width: auto;
      min-width: 100%;
      max-width: 100%;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-disc {
      flex: 0 1 auto;
      max-width: min(100%, 15rem);
      white-space: normal;
      overflow-wrap: anywhere;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions {
      margin-inline-start: 0;
    }
  }
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-body {
  display: grid;
  gap: 16px;
  padding: 16px;
  background: var(--surface-sunk);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-field-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
  align-items: end;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-field-grid .span-full {
  grid-column: 1 / -1;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-field-checkbox {
  display: inline-flex;
  gap: 8px;
  align-items: center;
  min-height: 34px;
  color: var(--fg);
  font-size: 13px;
  font-weight: 600;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-field-checkbox input {
  width: auto;
  min-height: auto;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-subsection-label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--fg-subtle);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-condition-row {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 0.9fr) minmax(0, 1.4fr);
  gap: 8px;
  align-items: end;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-arg-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: end;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-arg-add {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: end;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-arg-add .recipe-editor-field {
  min-width: 200px;
}
@media ${RECIPE_EDITOR_DESKTOP_MEDIA} {
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-condition-row:has(> select:last-child) {
    grid-template-columns: minmax(0, 2.8fr) minmax(0, 0.9fr);
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] ${RECIPE_ARGUMENT_EDITOR_SELECTOR} {
    min-height: clamp(38px, var(${RECIPE_ARGUMENT_HEIGHT_PROPERTY}, 58px), 58px);
    max-block-size: var(${RECIPE_ARGUMENT_HEIGHT_PROPERTY}, none);
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-arg-row:has(> .recipe-editor-trial-return:not([hidden])) {
    grid-template-columns: minmax(0, 1fr) max-content max-content;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-args-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-width: 0;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] [data-step-kind="op"] > .recipe-editor-step-body > .recipe-editor-field-grid {
    container: recipe-op-fields / inline-size;
  }
  @container recipe-op-fields (min-width: 610px) {
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${inlineOpArgField} {
      grid-template-columns: clamp(148px, 26%, 208px) minmax(0, 1fr);
      column-gap: 12px;
      align-items: center;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${inlineOpArgField} > label {
      overflow-wrap: anywhere;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${inlineOpArgField} > .recipe-editor-arg-row {
      align-items: center;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${inlineOpArgField} > .recipe-editor-field-error {
      grid-column: 2;
    }
  }
  [${RECIPE_EDITOR_CONN_VAR_ROW_ATTR}] {
    container: recipe-connection-input / inline-size;
  }
  @container recipe-connection-input (min-width: 710px) {
    [${RECIPE_EDITOR_ROUTE_ATTR}] [${RECIPE_EDITOR_CONN_VAR_ROW_ATTR}] > .recipe-editor-field-grid {
      grid-template-columns: minmax(252px, 1.1fr) minmax(180px, 1.3fr) 136px max-content;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] [${RECIPE_EDITOR_CONN_VAR_ROW_ATTR}] > .recipe-editor-field-grid > .recipe-editor-field {
      min-width: 0;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] [${RECIPE_EDITOR_CONN_VAR_ROW_ATTR}] > .recipe-editor-field-grid > .span-full {
      grid-column: auto;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] [${RECIPE_EDITOR_CONN_VAR_ROW_ATTR}] > .recipe-editor-field-grid .recipe-editor-readonly {
      min-height: 40px;
      box-sizing: border-box;
      align-content: center;
    }
  }
  [${RECIPE_EDITOR_MAIL_TEMPLATE_ROW_ATTR}] {
    container: recipe-mail-template / inline-size;
  }
  @container recipe-mail-template (min-width: 700px) {
    [${RECIPE_EDITOR_MAIL_TEMPLATE_ROW_ATTR}] > .recipe-editor-field-grid {
      grid-template-columns: minmax(260px, 0.9fr) minmax(0, 1.1fr);
    }
    [${RECIPE_EDITOR_MAIL_TEMPLATE_ROW_ATTR}] > .recipe-editor-field-grid > .span-full {
      grid-column: auto;
    }
    [${RECIPE_EDITOR_MAIL_TEMPLATE_ROW_ATTR}] > .recipe-editor-field-grid .recipe-editor-readonly {
      min-height: 40px;
      box-sizing: border-box;
      align-content: center;
      overflow-wrap: anywhere;
    }
    [${RECIPE_EDITOR_MAIL_TEMPLATE_ROW_ATTR}] > .recipe-editor-add--compact {
      grid-template-columns: minmax(0, 1fr) max-content;
    }
    [${RECIPE_EDITOR_MAIL_TEMPLATE_ROW_ATTR}] > .recipe-editor-add--compact > .recipe-editor-field {
      min-width: 0;
    }
  }
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-conn-var-row {
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  padding: 12px 16px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  align-items: end;
  padding: 12px 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-body {
  display: grid;
  gap: 8px;
  min-width: 0;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-title {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  font-size: 13px;
  font-weight: 650;
  color: var(--fg-strong);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-code {
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--surface-sunk);
  color: var(--fg-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  font-weight: 500;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-fact-source {
  display: contents;
}
[${RECIPE_EDITOR_TRIGGERS_ATTR}] > #${RECIPE_EDITOR_TRIGGER_ADD_FORM_ID}[hidden] {
  display: none;
}
[${RECIPE_EDITOR_TRIGGERS_ATTR}] > #${RECIPE_EDITOR_TRIGGER_ADD_FORM_ID} > .recipe-editor-hint {
  grid-column: 1 / -1;
}
@media ${RECIPE_EDITOR_DESKTOP_MEDIA} {
  [${RECIPE_EDITOR_TRIGGERS_ATTR}] {
    container: recipe-triggers / inline-size;
  }
  @container recipe-triggers (min-width: ${RECIPE_EDITOR_TRIGGER_DESKTOP_MIN_WIDTH}px) {
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-body:has(
      > .recipe-editor-trigger-fields > .recipe-editor-field:only-child > [${RECIPE_EDITOR_TRIGGER_EVENT_ATTR}]
    ) {
      grid-template-columns: 200px minmax(0, 1fr);
      column-gap: 12px;
      align-items: end;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-body:has(
      > .recipe-editor-trigger-fields > .recipe-editor-field:only-child > [${RECIPE_EDITOR_TRIGGER_EVENT_ATTR}]
    ) > .recipe-editor-trigger-title {
      min-height: 40px;
      align-content: center;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${singleFormAnswerTriggerRow} {
      grid-template-columns: minmax(200px, 0.65fr) minmax(0, 1fr) max-content;
      row-gap: 8px;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] :is(${singleFormAnswerTriggerRow}, ${mailFactTriggerHeaderRow}, ${mailFactTemplateTriggerRow}) > .recipe-editor-trigger-body,
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} .recipe-editor-trigger-fields {
      display: contents;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${singleFormAnswerTriggerRow} .recipe-editor-trigger-title {
      grid-area: 1 / 1;
      min-height: 40px;
      align-content: center;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${singleFormAnswerTriggerRow} .recipe-editor-trigger-fields {
      grid-area: 1 / 2;
      grid-template-columns: minmax(0, 1fr);
      min-width: 0;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${singleFormAnswerTriggerRow} > [${RECIPE_EDITOR_TRIGGER_REMOVE_ATTR}] {
      grid-area: 1 / 3;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${singleFormAnswerTriggerRow} > .recipe-editor-trigger-body > .recipe-editor-hint {
      grid-column: 1 / -1;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} {
      grid-template-columns: repeat(6, minmax(0, 1fr)) max-content;
      grid-template-areas:
        "title title kind kind kind kind remove"
        "watched watched watched watched watched watched watched"
        "watch watch watch filter filter filter filter";
      row-gap: 8px;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow}:has([${RECIPE_EDITOR_TRIGGER_FACT_ATTR}$=":value"]) {
      grid-template-areas:
        "title title kind kind kind kind remove"
        "watched watched watched watched watched watched watched"
        "watch watch filter filter value value value";
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} .recipe-editor-trigger-title {
      grid-area: title;
      min-height: 40px;
      align-content: center;
      overflow-wrap: anywhere;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} ${mailFactField('type')} {
      grid-area: kind;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} > [${RECIPE_EDITOR_TRIGGER_REMOVE_ATTR}] {
      grid-area: remove;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} .recipe-editor-fact-fields {
      grid-area: watched;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} ${mailFactField('field-add')} {
      grid-area: watch;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} ${mailFactField('where')} {
      grid-area: filter;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} ${mailFactField('value')} {
      grid-area: value;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} .recipe-editor-trigger-fields > .span-full,
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTriggerHeaderRow} > .recipe-editor-trigger-body > :is(.recipe-editor-hint, .recipe-editor-field-error) {
      grid-column: 1 / -1;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTemplateTriggerRow} {
      grid-template-columns: minmax(0, 1fr) max-content;
      grid-template-areas:
        "title title"
        "fields fields"
        "guidance remove";
      row-gap: 8px;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTemplateTriggerRow} .recipe-editor-trigger-title {
      grid-area: title;
      overflow-wrap: anywhere;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTemplateTriggerRow} .recipe-editor-trigger-fields {
      grid-area: fields;
      min-width: 0;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTemplateTriggerRow} .recipe-editor-fact-source {
      display: grid;
      grid-template-columns: minmax(244px, 29%) minmax(0, 1fr);
      grid-column: 1 / -1;
      align-items: end;
      gap: 8px;
      min-width: 0;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTemplateTriggerRow} .recipe-editor-fact-guidance {
      grid-area: guidance;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTemplateTriggerRow} > [${RECIPE_EDITOR_TRIGGER_REMOVE_ATTR}] {
      grid-area: remove;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${mailFactTemplateTriggerRow} > .recipe-editor-trigger-body > [${RECIPE_EDITOR_TRIGGER_FACT_ATTR}] {
      grid-column: 1 / -1;
    }
  }
  @container recipe-triggers (min-width: ${RECIPE_EDITOR_FILTERED_EVENT_MIN_WIDTH}px) {
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${filteredEventTriggerRow} {
      grid-template-columns: minmax(170px, 0.65fr) minmax(0, 0.9fr) minmax(0, 1.1fr) max-content;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${filteredEventTriggerRow} :is(.recipe-editor-trigger-body, .recipe-editor-trigger-fields) {
      display: contents;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${filteredEventTriggerRow} .recipe-editor-trigger-title {
      min-height: 40px;
      align-content: center;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${filteredEventTriggerRow} .recipe-editor-trigger-fields > .recipe-editor-field {
      min-width: 0;
    }
    [${RECIPE_EDITOR_ROUTE_ATTR}] ${filteredEventTriggerRow} .recipe-editor-readonly {
      box-sizing: border-box;
      min-height: 40px;
      align-content: center;
      overflow-wrap: anywhere;
    }
  }
  @container recipe-triggers (min-width: 804px) {
    [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-bridge[${RECIPE_EDITOR_FORM_RESPONSE_READER_ATTR}="needs-binding"] {
      display: grid;
      grid-template-columns: minmax(0, 1fr) max-content max-content;
      overflow-wrap: anywhere;
    }
  }
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-fact-fields {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  gap: 0 16px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-fact-fields legend {
  padding: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--fg-muted);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-bridge {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  padding: 12px 16px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-sunk);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-bridge-copy {
  display: grid;
  gap: 4px;
  flex: 1 1 480px;
  min-width: 0;
  font-size: 12px;
  color: var(--fg-muted);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-bridge-copy strong {
  color: var(--fg-strong);
  font-size: 13px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-bridge-copy code {
  overflow-wrap: anywhere;
  color: var(--fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-readonly {
  display: block;
  padding: 6px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: 6px;
  color: var(--fg-muted);
  background: var(--surface);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  word-break: break-word;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-hint {
  font-size: 11px;
  color: var(--fg-subtle);
  line-height: 1.45;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] p.recipe-editor-hint {
  margin: 0;
}
[${RECIPE_EDITOR_OP_NOTICE_ATTR}] {
  display: block;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--fg-muted);
  font-size: 12px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-empty {
  display: grid;
  gap: 4px;
  padding: 28px 18px;
  text-align: center;
  border: 1px dashed var(--border-strong);
  border-radius: 12px;
  background: var(--surface-sunk);
  color: var(--fg-muted);
  font-size: 13px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-empty strong {
  color: var(--fg-strong);
  font-size: 14px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-dirty-dot {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--fg-muted);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-dirty-dot::before {
  content: "";
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--accent);
}
/* Clean state — hide the whole cue (incl. the ::before dot; textContent is
 * the only dot-less carrier, so :empty means clean). */
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-dirty-dot:empty {
  display: none;
}
/* Visually-hidden live region for validate/save outcome announcements. */
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-sr-announcer {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-cond-controls {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-op-arguments,
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-op-conditions {
  display: contents;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-op-arguments + .recipe-editor-op-conditions > * {
  /* Keep the stacked step body's 16px gap within the 12px field grid. */
  margin-block-start: 4px;
}
[${RECIPE_EDITOR_STATUS_ATTR}] {
  min-width: 0;
  max-width: 100%;
  color: var(--fg-muted);
  font-size: 13px;
  overflow-wrap: anywhere;
}
[${RECIPE_EDITOR_STATUS_ATTR}][data-state="error"] {
  color: var(--danger);
}
.recipe-editor-view-issues,
.recipe-editor-issue-toggle,
.recipe-editor-sample-return,
.recipe-editor-trial-return {
  min-height: 24px;
  padding: 0 6px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 12px;
  font-weight: 650;
  text-decoration: underline;
  cursor: pointer;
}
.recipe-editor-view-issues:focus-visible,
.recipe-editor-issue-toggle:focus-visible,
.recipe-editor-sample-return:focus-visible,
.recipe-editor-trial-return:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.recipe-editor-trial-return { white-space: nowrap; }
[${RECIPE_EDITOR_VALID_CHIP_ATTR}] {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 3px 8px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  color: var(--fg-strong);
  background: var(--surface);
  font-size: 12px;
  font-weight: 600;
}
@media ${RECIPE_EDITOR_DESKTOP_MEDIA} {
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-heading:has(> .recipe-editor-statusbar) > .recipe-editor-subtitle,
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-heading [${RECIPE_EDITOR_VALID_CHIP_ATTR}] {
    display: none;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-heading > .recipe-editor-statusbar {
    padding: 0;
    border: 0;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-heading [${RECIPE_EDITOR_STATUS_ATTR}] {
    font-size: 12px;
    line-height: 1.35;
    font-weight: 600;
  }
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar.recipe-editor-topbar--compact {
  gap: 8px 12px;
  margin-block-end: 12px;
  padding: 8px 12px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar--compact > .recipe-editor-header {
  flex-basis: 320px;
  align-items: center;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar--compact .recipe-editor-heading {
  display: flex;
  flex: 1 1 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar--compact .recipe-editor-heading > .recipe-editor-statusbar {
  flex-basis: auto;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar--compact .recipe-editor-eyebrow,
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar--compact .recipe-editor-subtitle {
  display: none;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar--compact h1 {
  font-size: 17px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-current-context {
  position: relative;
  min-width: 0;
  max-inline-size: 28ch;
  font-size: 13px;
  font-weight: 600;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-current-name {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-current-context:has(> .recipe-editor-current-step:not([hidden])) {
  flex-grow: 1;
  min-inline-size: 16ch;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-current-context:has(> .recipe-editor-current-step:not([hidden])) > .recipe-editor-current-name {
  visibility: hidden;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-current-step {
  position: absolute;
  inset-inline-start: 0;
  inset-block-start: 50%;
  transform: translateY(-50%);
  box-sizing: border-box;
  inline-size: 100%;
  block-size: 24px;
  padding: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  text-align: start;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-current-step:hover {
  background: var(--accent-weak);
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-current-step:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-identity-fields:not([hidden]) {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 320px));
  gap: 12px;
  padding-inline: 13px;
  margin-block-end: 16px;
}
[${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-identity-fields > .recipe-editor-field {
  min-width: 0;
}
[${RECIPE_EDITOR_ISSUES_ATTR}] {
  min-width: 0;
  display: grid;
  gap: 6px;
  margin-top: 12px;
  /* revealIssues() scrolls this panel to the viewport top — keep it clear of
   * the sticky topbar overlaying that edge. */
  scroll-margin-top: 120px;
}
[${RECIPE_EDITOR_ISSUE_ATTR}] {
  min-width: 0;
  display: flex;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  font-size: 12px;
}
[${RECIPE_EDITOR_ISSUE_ATTR}] > * {
  min-width: 0;
  overflow-wrap: anywhere;
}
[${RECIPE_EDITOR_ISSUE_ATTR}][data-severity="error"] {
  border-color: var(--danger);
  background: var(--danger-weak);
  color: var(--danger);
}
[${RECIPE_EDITOR_ISSUE_ATTR}][data-severity="warn"] {
  border-color: var(--border-strong);
  background: var(--warn-bg);
  color: var(--fg);
}
[${RECIPE_EDITOR_ISSUE_ATTR}] .recipe-editor-issue-badge {
  flex: 0 0 auto;
  font-weight: 700;
  font-size: 11px;
}
/* The place keeps the width of its name: shrunk beside a long message, it broke letter by letter. */
[${RECIPE_EDITOR_ISSUE_ATTR}] .recipe-editor-issue-path {
  flex: 0 0 auto;
  max-width: 40%;
  color: var(--fg-subtle);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
[${RECIPE_EDITOR_ISSUES_ATTR}] .recipe-editor-issue-counts {
  color: var(--fg-muted);
  font-size: 12px;
  font-weight: 500;
}
[${RECIPE_EDITOR_ISSUES_ATTR}] .recipe-editor-more-issues {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
}
.recipe-editor-more-issues > summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  color: var(--fg-strong);
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
  list-style: none;
}
.recipe-editor-more-issues > summary::-webkit-details-marker { display: none; }
.recipe-editor-more-issues > summary::before { content: '▸'; color: var(--fg-muted); }
.recipe-editor-more-issues[open] > summary::before { transform: rotate(90deg); }
.recipe-editor-more-issues .recipe-editor-issue-counts { margin-inline-start: auto; }
.recipe-editor-more-issue-list { display: grid; gap: 6px; padding: 0 6px 6px; }
[${RECIPE_EDITOR_ISSUES_ATTR}].recipe-editor-issues--compact,
.recipe-editor-issues--compact .recipe-editor-more-issue-list {
  gap: 4px;
}
.recipe-editor-issue-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
}
.recipe-editor-issue-controls > .recipe-editor-issue-toggle {
  min-height: 26px;
  padding: 2px 4px;
}
.recipe-editor-issues--compact [${RECIPE_EDITOR_ISSUE_ATTR}] {
  align-items: center;
  padding-block: 2px;
}
.recipe-editor-issues--compact .recipe-editor-issue-path {
  --wc-control-h: 26px;
  min-height: var(--wc-control-h);
  padding-block: 2px;
}
.recipe-editor-issues--compact > .recipe-editor-more-issues {
  border: 0;
  background: transparent;
}
.recipe-editor-issues--compact > .recipe-editor-more-issues:not([open]),
.recipe-editor-issues--compact > .recipe-editor-more-issues > summary {
  display: none;
}
.recipe-editor-issues--compact .recipe-editor-more-issue-list {
  padding: 0;
}
@media (max-width: 980px) {
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar {
    position: static;
  }
  /* Leave room for the focus ring when controls move on resize. */
  [${RECIPE_EDITOR_ROUTE_ATTR}] :focus {
    scroll-margin-block: 4px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add--step {
    grid-template-columns: minmax(140px, 0.7fr) minmax(180px, 1fr) auto;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add--step .recipe-editor-add-copy {
    grid-column: 1 / -1;
  }
}
@media (max-width: 760px) {
  [${RECIPE_EDITOR_ROUTE_ATTR}] {
    padding: 16px 12px 24px;
  }
  /* The message under its place, on a line of its own. */
  [${RECIPE_EDITOR_ISSUE_ATTR}]:has(> .recipe-editor-issue-path) {
    flex-wrap: wrap;
  }
  [${RECIPE_EDITOR_ISSUE_ATTR}] > .recipe-editor-issue-path {
    flex-shrink: 1;
    max-width: 100%;
  }
  [${RECIPE_EDITOR_ISSUE_ATTR}] > .recipe-editor-issue-path + * {
    flex: 1 0 100%;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar {
    padding: 14px;
    border-radius: 12px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-heading {
    flex-basis: 100%;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-eyebrow,
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-subtitle {
    display: none;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-header .recipe-editor-field {
    min-width: 0;
    max-width: none;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-actions {
    flex: 1 1 100%;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-save-actions {
    display: flex;
    flex-wrap: wrap;
    gap: inherit;
    flex: 1 0 auto;
    max-width: 100%;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-topbar .recipe-editor-actions button {
    flex: 1 0 auto;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] button.rx-btn {
    min-height: 36px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-section {
    min-width: 0;
    padding: 16px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-field,
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-field-grid,
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-fields {
    min-width: 0;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-field-grid,
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-fields {
    grid-template-columns: minmax(0, 1fr);
  }
  [${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-row {
    min-width: 0;
    grid-template-columns: minmax(0, 1fr);
  }
  [${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-row > *,
  [${RECIPE_EDITOR_WEBHOOKS_ATTR}] .recipe-editor-webhook-actions {
    min-width: 0;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add {
    grid-template-columns: 1fr;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-add > .rx-btn {
    width: 100%;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    padding: 12px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary::before {
    grid-column: 1;
    grid-row: 1;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-kind-pill {
    grid-column: 2;
    grid-row: 1;
    justify-self: start;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions {
    grid-column: 3;
    grid-row: 1;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions .rx-btn {
    min-width: 36px;
    min-height: 36px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-id {
    grid-column: 2 / -1;
    grid-row: 2;
    width: 100%;
    min-width: 0;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-id input {
    min-height: 36px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-field-checkbox {
    min-height: 36px;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-disc {
    grid-column: 2 / -1;
    grid-row: 3;
    white-space: normal;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-condition-row {
    grid-template-columns: minmax(0, 1fr);
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-arg-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-arg-add .recipe-editor-field {
    flex: 1 1 100%;
    min-width: 0;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-trigger-row {
    grid-template-columns: 1fr;
  }
}
/* A Kitchen draft has less space for its cards than a standalone recipe at the same width. */
@container recipe-step (max-width: 380px) {
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-summary {
    grid-template-columns: auto minmax(0, 1fr);
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions {
    grid-column: 1 / -1;
    grid-row: 4;
    width: 100%;
    margin-left: 0;
    justify-content: flex-end;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-id {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-disc {
    grid-column: 1 / -1;
    grid-row: 3;
    overflow-wrap: anywhere;
  }
}
@container recipe-step (max-width: 262px) {
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  [${RECIPE_EDITOR_ROUTE_ATTR}] .recipe-editor-step-actions .rx-btn {
    padding-inline: 4px;
  }
}
`;

// ────────────────────────────────────────────────────────────────
// DOM primitives (mirror the pack editor)
// ────────────────────────────────────────────────────────────────

const clearChildren = (el: HTMLElement): void => {
  while (el.firstChild) el.removeChild(el.firstChild);
};

const appendText = (
  doc: Document,
  parent: HTMLElement,
  tag: keyof HTMLElementTagNameMap,
  text: string,
): HTMLElement => {
  const el = doc.createElement(tag);
  el.textContent = text;
  parent.appendChild(el);
  return el;
};

const makeButton = (
  doc: Document,
  label: string,
  variant: 'primary' | 'secondary' | 'danger-text',
  size: 'xs' | 'sm',
  onClick: () => void,
): HTMLButtonElement => {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = `rx-btn rx-btn-${variant} rx-btn-${size}`;
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
};

const makeTextInput = (
  doc: Document,
  value: string,
  fieldKey: string,
  onInput: (next: string) => void,
): HTMLInputElement => {
  const input = doc.createElement('input');
  input.type = 'text';
  input.value = value;
  input.setAttribute(RECIPE_EDITOR_FIELD_ATTR, fieldKey);
  input.addEventListener('input', () => onInput(input.value));
  return input;
};

const revealPickerOption = (results: HTMLElement, option: HTMLElement): void => {
  // Scroll the results independently of the dialog and the editor behind it.
  const viewport = results.getBoundingClientRect();
  const row = option.getBoundingClientRect();
  if (row.top < viewport.top || row.height > viewport.height) {
    results.scrollTop += Math.floor(row.top - viewport.top);
  } else if (row.bottom > viewport.bottom) {
    results.scrollTop += Math.ceil(row.bottom - viewport.bottom);
  }
};

const attachPickerNavigation = (search: HTMLInputElement, results: HTMLElement, label: string) => {
  results.id = `recipe-picker-results-${++recipePickerSerial}`;
  results.tabIndex = -1;
  results.setAttribute('role', 'listbox');
  results.setAttribute('aria-label', label);
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-autocomplete', 'list');
  search.setAttribute('autocomplete', 'off');
  search.setAttribute('aria-controls', results.id);

  let options: HTMLButtonElement[] = [];
  let activeIndex = -1;
  let defaultOption: HTMLButtonElement | undefined;
  const highlight = (index: number): void => {
    options[activeIndex]?.removeAttribute('data-active');
    activeIndex = index;
    const option = options[index];
    if (!option) {
      search.removeAttribute('aria-activedescendant');
      return;
    }
    option.setAttribute('data-active', '');
    search.setAttribute('aria-activedescendant', option.id);
    revealPickerOption(results, option);
  };

  search.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) (options[activeIndex] ?? defaultOption)?.click();
    } else if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      highlight(Math.max(0, Math.min(activeIndex + delta, options.length - 1)));
    }
  });

  const setOptions = (next: HTMLButtonElement[], preferred?: HTMLButtonElement): void => {
    highlight(-1);
    options = next;
    defaultOption = preferred;
    for (const [index, option] of options.entries()) {
      option.id = `${results.id}-${index}`;
      option.tabIndex = -1;
      option.setAttribute('role', 'option');
    }
    results.hidden = options.length === 0;
    search.setAttribute('aria-expanded', String(!results.hidden));
    results.scrollTop = 0;
  };
  return { highlight, setOptions };
};

/** A monospace multi-line editor for structured values (JSON objects/arrays,
 *  long templates) that would be unreadable in a one-line input. Rows scale
 *  with content, bounded so a huge blob doesn't own the page. */
const makeTextArea = (
  doc: Document,
  value: string,
  fieldKey: string,
  onInput: (next: string) => void,
): HTMLTextAreaElement => {
  const area = doc.createElement('textarea');
  area.value = value;
  area.rows = Math.min(8, Math.max(2, Math.ceil(value.length / 72)));
  area.setAttribute(RECIPE_EDITOR_FIELD_ATTR, fieldKey);
  area.addEventListener('input', () => onInput(area.value));
  return area;
};

/** Values that deserve the multi-line editor: actual JSON containers (the raw
 *  value is the truth — string-sniffing would misread `"[urgent] call"` or a
 *  `{{ref}}`) and anything serialized too long to scan in one line. */
const isBlockValue = (value: unknown, serialized: string): boolean =>
  (typeof value === 'object' && value !== null) || serialized.length > 64;

const makeNumberInput = (
  doc: Document,
  value: string,
  fieldKey: string,
  onInput: (next: string) => void,
): HTMLInputElement => {
  const input = doc.createElement('input');
  input.type = 'number';
  input.value = value;
  input.setAttribute(RECIPE_EDITOR_FIELD_ATTR, fieldKey);
  input.addEventListener('input', () => onInput(input.value));
  return input;
};

const makeSelect = (
  doc: Document,
  value: string,
  options: readonly string[],
  fieldKey: string,
  onChange: (next: string) => void,
): HTMLSelectElement => {
  const select = doc.createElement('select');
  select.value = value;
  select.setAttribute(RECIPE_EDITOR_FIELD_ATTR, fieldKey);
  for (const option of options) {
    const el = doc.createElement('option');
    el.value = option;
    el.textContent = option.length === 0 ? 'none' : option;
    if (option === value) el.selected = true;
    select.appendChild(el);
  }
  select.addEventListener('change', () => onChange(select.value));
  return select;
};

/** A select whose options show a label apart from their value. */
const makeLabelledSelect = (
  doc: Document,
  value: string,
  options: readonly { value: string; label: string }[],
  fieldKey: string,
  onChange: (next: string) => void,
): HTMLSelectElement => {
  const select = doc.createElement('select');
  select.setAttribute(RECIPE_EDITOR_FIELD_ATTR, fieldKey);
  for (const option of options) {
    const el = doc.createElement('option');
    el.value = option.value;
    el.textContent = option.label;
    if (option.value === value) el.selected = true;
    select.appendChild(el);
  }
  select.value = value;
  select.addEventListener('change', () => onChange(select.value));
  return select;
};

const addField = (
  doc: Document,
  grid: HTMLElement,
  labelText: string,
  child: HTMLElement,
  wide = false,
): void => {
  const field = doc.createElement('div');
  field.className = wide ? 'recipe-editor-field span-full' : 'recipe-editor-field';
  const label = doc.createElement('label');
  label.textContent = labelText;
  if (child.getAttribute('aria-label') === null) {
    child.setAttribute('aria-label', labelText);
  }
  field.appendChild(label);
  field.appendChild(child);
  grid.appendChild(field);
};

const addReadonlyField = (
  doc: Document,
  grid: HTMLElement,
  labelText: string,
  text: string,
): void => {
  const field = doc.createElement('div');
  field.className = 'recipe-editor-field span-full';
  const label = doc.createElement('label');
  label.textContent = labelText;
  field.appendChild(label);
  const ro = doc.createElement('code');
  ro.className = 'recipe-editor-readonly';
  ro.textContent = text.length > 0 ? text : '(empty)';
  field.appendChild(ro);
  grid.appendChild(field);
};

// ────────────────────────────────────────────────────────────────
// Bootstrap
// ────────────────────────────────────────────────────────────────

const injectStyles = (doc: Document): void => {
  if (
    doc.head !== undefined
    && doc.head.querySelector(`style[${RECIPE_EDITOR_STYLES_MARKER}]`) === null
  ) {
    const style = doc.createElement('style');
    style.setAttribute(RECIPE_EDITOR_STYLES_MARKER, '');
    style.textContent = [PRIMITIVE_STYLES, RECIPE_EDITOR_STYLES, EDITOR_WORKBENCH_STYLES].join('\n');
    doc.head.appendChild(style);
  }
};

export const bootstrapRecipeEditorRoute = (
  options: BootstrapRecipeEditorRouteOptions,
): RecipeEditorRoute => {
  const doc = options.document ?? (globalThis as { document?: Document }).document;
  if (doc === undefined) {
    throw new Error(
      'bootstrapRecipeEditorRoute: no document available; pass options.document for non-browser environments',
    );
  }
  injectStyles(doc);
  const desktopLayout = doc.defaultView?.matchMedia?.(RECIPE_EDITOR_DESKTOP_MEDIA);
  const shortDesktopLayout = doc.defaultView?.matchMedia?.(RECIPE_EDITOR_SHORT_DESKTOP_MEDIA);

  const focusDocument = doc as Partial<Pick<Document, 'activeElement' | 'body'>>;
  const activeBeforeMount = focusDocument.activeElement ?? null;
  let focusHeadingOnMount = activeBeforeMount === null
    || activeBeforeMount === focusDocument.body;
  if (!focusHeadingOnMount && activeBeforeMount !== null) {
    try {
      focusHeadingOnMount = options.root.contains(activeBeforeMount);
    } catch {
      focusHeadingOnMount = false;
    }
  }

  const state: RecipeEditorState = {
    // ⛔ NORMALISE, don't guard each read. `prefetch_steps` is OPTIONAL in a
    // valid recipe (`parseRecipe` accepts one without the key), but this editor
    // was written against `blankRecipe()`, which always seeds it — so dozens of
    // reads assume an array and any one of them throws on a recipe that omits
    // it. Three such reads were found by hand and that was clearly not all of
    // them; seeding once here fixes the ones nobody has hit yet too.
    //
    // Hit live on 2026-07-29 by the first D-219 AI draft, but nothing about it
    // is AI-specific: an imported or hand-written recipe omitting the key
    // crashed the editor at mount with "Cannot read properties of undefined".
    // ⚠ Seeding an EMPTY list changes no behaviour — an absent list and an
    // empty one mean the same thing to every reader and to save.
    recipe: adoptRecipe(options.initialRecipe) ?? blankRecipe(),
    saveStage: 'idle',
    issues: [],
    status: '',
    dirty: options.initialDirty ?? false,
    collapsed: new Set(),
    openConditions: new Set(),
    editEpoch: 0,
  };
  let fieldDrafts: Record<string, FieldDraft> = {};
  const validationFields = new Map<HTMLElement, string>();
  let savedRecipe = state.recipe;
  let neverSaved = options.initialDirty ?? false;
  const snapshot = (): EditorSnapshot => ({ recipe: state.recipe, fields: fieldDrafts });
  const history = createEditorHistory(snapshot());
  let recoveredDraft = readEditorDraft(options.recovery);
  let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
  let recoveryFailed = false;
  const persistDraft = (): void => {
    if (recoveryTimer !== undefined) clearTimeout(recoveryTimer);
    recoveryTimer = undefined;
    // D-201 Slice 10BR (10BM finding 21) — a recovery copy on offer is the
    // owner's to restore or discard: offered only while they have made no edit
    // (an edit drops the offer), it is never written over. It was kept only
    // until the edit count first moved, and loading a recipe ("Restore as
    // draft", "Reload saved draft"), or an undo or redo after it, moves that
    // count with the offer standing: the next write deleted or replaced the copy
    // while it was still offered, so the page opened again offered nothing.
    // While it stands, the editor holds only recipes opened or loaded, none
    // typed (its undo history starts at the mount), so nothing typed goes
    // unkept.
    if (!options.recovery || recoveredDraft) return;
    recoveryFailed = !writeEditorDraft(options.recovery, state.dirty
      ? { base: savedRecipe, snapshot: snapshot() } : null);
    if (recoveryFailed) {
      const status = host.querySelector?.<HTMLElement>(`[${RECIPE_EDITOR_STATUS_ATTR}]`);
      if (status) {
        status.textContent = 'This browser cannot keep a backup copy. Save to keep your work.';
        placeStatusLine();
      }
      announce('This browser cannot keep a backup copy. Save to keep your work.');
    }
  };
  const queueDraft = (): void => {
    options.onChange?.(state.recipe);
    if (!options.recovery) return;
    if (recoveryTimer !== undefined) clearTimeout(recoveryTimer);
    recoveryTimer = setTimeout(persistDraft, 250);
  };
  const panelOpen = new Set<string>();
  if ((doc.defaultView?.innerWidth ?? 1440) > 1100) panelOpen.add('outline');
  let outlineQuery = '';
  let refreshOutline: ((resetScroll?: boolean) => void) | undefined;
  let activeOutlineStep: string | undefined;
  let outline: ReturnType<typeof renderOutline> | undefined;
  let findStepBtn: HTMLButtonElement | undefined;
  let recipeSettings: ReturnType<typeof renderRecipeSettings> | undefined;
  let selectedRecipeInput: string | undefined;
  let disposeOutlineLayout: (() => void) | undefined;
  let disposeBindingsLayout: (() => void) | undefined;
  let disposeMailTemplatesLayout: (() => void) | undefined;
  let disposeSampleLayout: (() => void) | undefined;
  let stepsToolbarLayout: ReturnType<typeof observeRecipeStepsToolbar>;
  let undoBtn: HTMLButtonElement | undefined;
  let redoBtn: HTMLButtonElement | undefined;
  let testText = JSON.stringify({ config: {}, context: { event: {} }, mocks: {} }, null, 2);
  let testResult: RecipeSimulationResult | undefined;
  let testError = '';
  let testEpoch = -1;
  let sampleEpoch = 0;
  let testedSampleEpoch = -1;
  let testStatusEl: HTMLElement | undefined;
  let testRunBtn: HTMLButtonElement | undefined;
  let testCancelBtn: HTMLButtonElement | undefined;
  let testViewResultsBtn: HTMLButtonElement | undefined;
  type SampleResultView = {
    section: HTMLDetailsElement;
    detail: HTMLDetailsElement;
    heading: HTMLElement;
    values: HTMLElement;
    payloads: Array<{ element: HTMLElement; label: string }>;
    goToStep?: HTMLButtonElement;
  };
  let sampleResultReturn: {
    result: RecipeSimulationResult['steps'][number];
    stepId: string;
    view: SampleResultView;
    focusedPayload: number | undefined;
    scrollPositions: number[];
  } | undefined;
  let sampleResultReturnButton: HTMLButtonElement | undefined;
  const renderedTestStepActions: Array<{
    detail: HTMLDetailsElement;
    heading: HTMLElement;
    button: HTMLButtonElement;
  }> = [];
  let testAbort: AbortController | undefined;
  let testGeneration = 0;
  // D-402 slice C — the trial ("Try it"): whether one is going, and what the last one did.
  let trialRunning = false;
  let trialResult: RecipeTryResult | undefined;
  let trialError = '';
  let trialEpoch = 0;
  let trialGeneration = 0;
  const trialBrowserActions = new Map<string, string>();
  let trialErrorReturn: {
    error: TrialStepError;
    stepId: string;
    panel: HTMLDetailsElement;
    repair: HTMLButtonElement;
    link?: { editor: HTMLElement; button: HTMLButtonElement };
  } | undefined;
  // D-402 slice C5 — the settings the last trial ran with, where the next one starts; the form asking
  // for them; a held trial followed to its end; and its saved test, read again once it ended.
  let trialConfig: Record<string, unknown> = {};
  let trialSettingsForm: ConfigEditorOverlayHandle | undefined;
  let trialFollowed: ServerExecuteResponse | undefined;
  let stopTrialFollow: (() => void) | undefined;
  let trialCaptureLine: 'checking' | 'gone' | 'unknown' | undefined;
  let trialCaptureTimer: ReturnType<typeof setTimeout> | undefined;
  let regressionPanel: ReturnType<typeof createRecipeRegressionPanel> | undefined;
  let stepComparisonReturn: { change: RecipeRegressionStepChange; button: HTMLButtonElement } | undefined;
  let capturePanel: ReturnType<typeof createRecipeRunCapturePanel> | undefined;
  let regressionRecipeEpoch = state.editEpoch;
  let releasePanel: ReturnType<typeof createRecipeReleasePanel> | undefined;
  let releaseRecipeEpoch = state.editEpoch;
  const idsOnLoad = allStepIds(state.recipe);
  if (idsOnLoad.length > 100) for (const id of idsOnLoad.slice(1)) state.collapsed.add(id);
  const webhookSelections = new Map(
    options.webhookControl?.initialStatus.bindings.map((selection) => [
      selection.binding,
      selection.ingress_id,
    ]) ?? [],
  );
  let persistedRecipeId = state.recipe.recipe_id;
  /** D-315 §5.1 — the owner's kinds of email, once loaded: their variables
   *  join the mail-fact pickers. */
  let ownedMailFactKinds: readonly MailFactTypeSpec[] = [];
  let ownedMailFactKindsKnown: OwnedMailFactKinds = options.mailFactTypesCaller === undefined ? 'unread' : 'loading';
  let packCopies: ReadonlyArray<{ pack_ref: string; copy_of: string }> = [];
  /** D-315 §5.2 — the author's mail templates (null until loaded), the one each
   *  setting copies from when the author picked it, and what a copy refused. */
  let authorTemplates: readonly MailTemplate[] | null = null;
  let mailTemplateNameDraft = '';
  const starterPicks = new Map<string, string>();
  const starterProblems = new Map<string, readonly string[]>();
  let starterCopying: string | null = null;
  let webhookStatus = options.webhookControl?.initialStatus;
  let webhookBusy = false;
  // D-201 Slice 10AF (10AE finding 15) — which way the switch in flight goes:
  // only its own button reads busy ("Switching off…" never sat beside an
  // "Opening its door…" that nobody pressed).
  let webhookBusyArming: boolean | null = null;
  let webhookError: string | null = null;

  let disposed = false;
  /** True while a validate/save rpc is in flight — the stage fields can't
   *  carry this (markDirty resets them on a mid-flight edit), and a reflex
   *  Cmd+S must not start an overlapping call. */
  let rpcInFlight = false;

  const host = doc.createElement('section');
  host.setAttribute(RECIPE_EDITOR_ROUTE_ATTR, '');
  options.root.appendChild(host);
  host.addEventListener('focusout', () => history.breakGroup());

  // Screen-reader outcome announcer — one PERSISTENT visually-hidden live
  // region. A live region only announces mutations made while it is already
  // in the tree (AT also ignores mutations in a node re-inserted the same
  // task), so it mounts ONCE outside the per-render `content` wrapper and is
  // never detached until dispose; `announce()` mutates it only on
  // validate/save completion.
  const announcer = doc.createElement('div');
  announcer.className = 'recipe-editor-sr-announcer';
  announcer.setAttribute('role', 'status');
  announcer.setAttribute('aria-live', 'polite');
  host.appendChild(announcer);
  const announce = (text: string): void => {
    announcer.textContent = text;
  };

  // Everything rerender() paints lives under this wrapper — clearing it
  // leaves the announcer attached across renders.
  const content = doc.createElement('div');
  host.appendChild(content);

  type RecipeEditorFieldFocus = {
    fieldKey: string;
    occurrence: number;
    selectionStart: number | null;
    selectionEnd: number | null;
    selectionDirection?: HTMLInputElement['selectionDirection'];
    reveal?: boolean;
  };

  const editorFields = (fieldKey: string): HTMLElement[] => {
    const matches: HTMLElement[] = [];
    const walk = (element: HTMLElement): void => {
      if (element.getAttribute?.(RECIPE_EDITOR_FIELD_ATTR) === fieldKey) {
        matches.push(element);
      }
      const children = (
        element as unknown as { children?: ArrayLike<HTMLElement> }
      ).children;
      if (children === undefined) return;
      for (let index = 0; index < children.length; index += 1) {
        walk(children[index] as HTMLElement);
      }
    };
    walk(content);
    return matches;
  };

  const captureFieldFocus = (
    element: HTMLElement,
  ): RecipeEditorFieldFocus | null => {
    const fieldKey = element.getAttribute?.(RECIPE_EDITOR_FIELD_ATTR) ?? null;
    if (fieldKey === null) return null;
    const occurrence = editorFields(fieldKey).indexOf(element);
    if (occurrence < 0) return null;
    const selection = element as unknown as {
      selectionStart?: number | null;
      selectionEnd?: number | null;
      selectionDirection?: HTMLInputElement['selectionDirection'];
    };
    return {
      fieldKey,
      occurrence,
      selectionStart: typeof selection.selectionStart === 'number'
        ? selection.selectionStart
        : null,
      selectionEnd: typeof selection.selectionEnd === 'number'
        ? selection.selectionEnd
        : null,
      selectionDirection: selection.selectionDirection,
    };
  };

  const restoreFieldFocus = (focus: RecipeEditorFieldFocus): boolean => {
    const target = recipeSettings?.revealInputField(focus.fieldKey) ?? editorFields(focus.fieldKey)[focus.occurrence];
    if (target === undefined || (target as HTMLInputElement).disabled === true) {
      return false;
    }
    target.focus?.({ preventScroll: true });
    if (focus.reveal === true) {
      target.scrollIntoView?.({ block: 'nearest' });
    }
    if (focus.selectionStart !== null && focus.selectionEnd !== null) {
      try {
        (target as HTMLInputElement | HTMLTextAreaElement).setSelectionRange?.(
          focus.selectionStart,
          focus.selectionEnd,
          focus.selectionDirection ?? undefined,
        );
      } catch {
        // Selects and non-text inputs have no caret to restore.
      }
    }
    return true;
  };

  /** A field edit that must NOT trigger a rerender (keeps input focus). Marks
   *  the recipe dirty + invalidates the prior validate result, and updates the
   *  Save button label in place via `syncActionLabels`. */
  const markDirty = (): void => {
    if (recoveredDraft) {
      recoveredDraft = null;
      if (!recoveryFailed) host.querySelector?.('.recipe-editor-recovery')?.remove();
    }
    state.dirty = true;
    state.saveStage = 'idle';
    closeSaveQuestion();
    const hadIssues = state.issues.length > 0;
    state.issues = [];
    if (!rpcInFlight && !webhookBusy) state.status = RECIPE_EDITOR_UNSAVED_STATUS;
    state.editEpoch += 1;
    for (const [field, key] of validationFields) {
      if (!fieldDrafts[key]) field.removeAttribute('aria-invalid');
    }
    validationFields.clear();
    for (const message of Array.from(host.querySelectorAll?.('[data-recued-recipe-validation-message]') ?? [])) message.remove();
    recipeSettings?.refreshInputErrors();
    issuesPanel?.remove(); issuesPanel = undefined;
    placeValidationIssues = undefined;
    expandedValidationIssues = undefined;
    statusbarEl?.remove();
    if (topbarEl) renderStatusLine();
    if (hadIssues || outlineQuery.trim()) refreshOutline?.();
    const active = doc.activeElement as HTMLElement | null;
    const group = active?.getAttribute?.(RECIPE_EDITOR_FIELD_ATTR) ?? undefined;
    history.record(snapshot(), group);
    queueDraft();
    syncActionLabels();
  };

  /** D-333 — every place the recipe names `from` names `to` instead: its dependencies, each
   *  step's op and the text that repeats them. Another author's recipe stays as it is — the
   *  switch makes a copy of your own, as a pack's copy does (a recipe from a pack cannot be
   *  saved under its own id anyway). One edit: Undo takes it back. */
  const switchPack = (from: string, to: string): void => {
    let next = repointRecipePack(state.recipe, from, to);
    const becomesCopy = options.ownRecipe === false && next.recipe_id === options.initialRecipe?.recipe_id;
    if (becomesCopy) {
      next = { ...next, recipe_id: `${next.recipe_id}-copy`,
        metadata: { ...next.metadata, name: `Copy of ${next.metadata.name}` } };
    }
    mutateAndRerender(next);
    state.status = becomesCopy
      ? `Now uses ${to}, as your own copy of this recipe (${next.recipe_id}). Save to keep it.`
      : `Now uses ${to}. Save to keep it.`;
    rerender();
    announce(state.status);
  };

  /** Mutate the recipe and rerender (structure changed — add / remove / rename /
   *  kind change / condition rebuild). */
  const mutateAndRerender = (next: RecipeDefinition): void => {
    recoveredDraft = null;
    state.recipe = next;
    state.dirty = true;
    state.saveStage = 'idle';
    state.issues = [];
    if (!rpcInFlight && !webhookBusy) state.status = RECIPE_EDITOR_UNSAVED_STATUS;
    state.editEpoch += 1;
    history.record(snapshot());
    queueDraft();
    rerender();
  };

  /** Patch the fields of an existing recipe variable in place (a focused field
   *  edit — no rerender; the caller follows with markDirty). */
  const patchVariable = (name: string, patch: Record<string, unknown>): void => {
    const prev = ((state.recipe.variables ?? {})[name] ?? {}) as Record<string, unknown>;
    state.recipe = {
      ...state.recipe,
      variables: {
        ...state.recipe.variables,
        [name]: { ...prev, ...patch } as unknown as VariableDefault,
      },
    };
  };

  // Live references to the action buttons / dirty cue / issues panel, so a
  // focused field edit can update labels without a full rerender and the
  // validate/save handlers can scroll fresh issues into view.
  let saveBtn: HTMLButtonElement | undefined;
  let validateBtn: HTMLButtonElement | undefined;
  let dirtyCue: HTMLElement | undefined;
  let issuesPanel: HTMLElement | undefined;
  let viewIssuesButton: HTMLButtonElement | undefined;
  let placeValidationIssues: (() => HTMLElement | undefined) | undefined;
  let expandedValidationIssues: readonly RecipeValidateIssue[] | undefined;
  let topbarEl: HTMLElement | undefined;
  let lastFocusedStepCard: HTMLElement | undefined;
  content.addEventListener('focusin', event => {
    const target = event.target as HTMLElement | null;
    if (!topbarEl?.contains(target)) {
      lastFocusedStepCard = target?.closest?.<HTMLElement>(
        `[${RECIPE_EDITOR_ROW_ATTR}][data-recued-recipe-editor-step-list="steps"]`,
      ) ?? undefined;
    }
    stepsToolbarLayout?.scheduleShortcuts();
  });
  let placeHeaderFields: (() => HTMLElement | undefined) | undefined;
  let statusbarEl: HTMLElement | undefined;
  let routeHeading: HTMLElement | undefined;
  let webhookAuthorityBtn: HTMLButtonElement | undefined;
  // D-201 Slice 10AF (10AE finding 15) — every webhook button by its action, so
  // the one pressed keeps focus. One slot held the last drawn: pressing "Switch
  // off webhook" beside "Open its door" left focus on nothing.
  const webhookAuthorityBtns = new Map<'arm' | 'disarm' | 'reopen', HTMLButtonElement>();
  let pendingWebhookAuthority: 'arm' | 'disarm' | 'reopen' | null = null;
  // Render-owning controls rebuild the entire editor. Remember which one had
  // focus, then restore its durable replacement; Validate/Save and webhook
  // Arm/Disarm hold ownership across their guarded, aria-busy paint. A user
  // who moves to another connected element while an RPC runs cancels it.
  let pendingActionFocus:
    | 'validate'
    | 'save'
    | 'collapse-all'
    | 'webhook-authority'
    | 'save-question'
    | null = null;
  /** D-201 Slice 10I — the save's question while its webhook is on, asked
   *  before anything is saved, with what the new version could do. `epoch`
   *  is the draft it was asked about. */
  let saveQuestion: {
    epoch: number;
    checking: boolean;
    door: LocalRecipeWebhookDoorPreview | null;
    error: string | null;
  } | null = null;
  let saveQuestionBlock: HTMLElement | undefined;
  let disposeSaveQuestionLayout: (() => void) | undefined;
  let saveQuestionIds = 0;
  /** Set as Save asks: the question the owner just asked for takes the focus
   *  from wherever it is (⌘S leaves it in a field). Its later repaint, once
   *  checked, takes it only from Save, the question or nowhere. */
  let saveQuestionClaimsFocus = false;
  /** The question is about the draft and the webhook as they were when Save
   *  was pressed: an edit, or switching the webhook on or off, closes it. */
  const closeSaveQuestion = (): void => {
    if (saveQuestion === null) return;
    saveQuestion = null;
    disposeSaveQuestionLayout?.();
    disposeSaveQuestionLayout = undefined;
    saveQuestionBlock?.remove();
    saveQuestionBlock = undefined;
  };
  let pendingFieldFocus: RecipeEditorFieldFocus | null = null;

  const saveLabel = (): string => {
    if (releasePanel?.managesCurrentRecipe() && state.recipe.recipe_id === options.initialRecipe?.recipe_id) return 'Save draft';
    switch (state.saveStage) {
      case 'saving':
        return 'Saving…';
      case 'saved':
        return 'Saved';
      default:
        // While VALIDATING the Save button keeps its own label — the progress
        // reads on the Validate button + status line, not here.
        return 'Save';
    }
  };

  const syncActionLabels = (): void => {
    if (releaseRecipeEpoch !== state.editEpoch) { releaseRecipeEpoch = state.editEpoch; releasePanel?.recipeChanged(); }
    if (regressionRecipeEpoch !== state.editEpoch) { regressionRecipeEpoch = state.editEpoch; regressionPanel?.recipeChanged(); }
    if (stepComparisonReturn && !stepComparisonReturn.button.parentElement) stepComparisonReturn = undefined;
    if (testResult && testStatusEl && testEpoch !== state.editEpoch) {
      testStatusEl.textContent = `Test ${testResult.status} — recipe changed since this test`;
      testStatusEl.setAttribute('data-state', 'stale');
    }
    if (undoBtn) undoBtn.setAttribute('aria-disabled', String(!history.canUndo || rpcInFlight || webhookBusy));
    if (redoBtn) redoBtn.setAttribute('aria-disabled', String(!history.canRedo || rpcInFlight || webhookBusy));
    // While an rpc is in flight, a mid-flight edit resets the stage — but the
    // busy labels/disabled state must hold until the completion repaints
    // (an enabled-looking 'Save' over a still-disabled button lies).
    if (rpcInFlight && state.saveStage === 'idle') {
      if (dirtyCue !== undefined) {
        dirtyCue.textContent = state.dirty ? 'Unsaved' : '';
      }
      return;
    }
    const busy = state.saveStage === 'validating'
      || state.saveStage === 'saving'
      || webhookBusy || (releasePanel?.hasInFlightWork() ?? false);
    const syncBusyState = (button: HTMLButtonElement): void => {
      // These RPC actions remain focusable while guarded. Native `disabled`
      // drops focus when rerender replaces the active button, stranding a
      // keyboard user on the document until the request settles. The handler
      // guards above remain the single-flight authority; ARIA exposes the same
      // unavailable + progress state without destroying focus ownership.
      button.disabled = false;
      button.setAttribute('aria-disabled', String(busy));
      button.setAttribute('aria-busy', String(busy));
    };
    if (saveBtn !== undefined) {
      saveBtn.textContent = saveLabel();
      syncBusyState(saveBtn);
    }
    if (validateBtn !== undefined) {
      validateBtn.textContent =
        state.saveStage === 'validating' ? 'Validating…' : 'Validate';
      syncBusyState(validateBtn);
    }
    if (dirtyCue !== undefined) {
      // Text-only carrier — the ● comes from the ::before dot; an empty cue
      // hides entirely via :empty.
      dirtyCue.textContent = state.dirty ? 'Unsaved' : '';
    }
  };

  /** Bring the freshly rendered issues panel into view — validate/save fire
   *  from the sticky topbar while the user may be scrolled anywhere. The
   *  sticky bar overlays the scrollport top, so: measure its CURRENT height
   *  into scroll-margin-top (it grows a status row at exactly this moment;
   *  the CSS 120px is only the no-measure fallback) and align to 'start'
   *  ('nearest' would no-op while the panel sits occluded UNDER the bar).
   *  No-op in non-browser docs (the fake-DOM harness has neither offsetHeight
   *  nor scrollIntoView). */
  const revealIssues = (focusReport = false): void => {
    if (state.issues.length === 0 || issuesPanel === undefined) return;
    if (focusReport) {
      issuesPanel.focus({ preventScroll: true });
      scrollBelowRecipeEditorTopbar(topbarEl, issuesPanel, 'start');
      return;
    }
    const barHeight = topbarEl?.offsetHeight;
    if (typeof barHeight === 'number' && barHeight > 0) {
      issuesPanel.style?.setProperty?.('scroll-margin-top', `${barHeight + 12}px`);
    }
    issuesPanel.scrollIntoView?.({ block: 'start' });
  };

  const runValidate = (): void => {
    if (disposed || rpcInFlight || webhookBusy || blockInvalidFields()) return;
    state.saveStage = 'validating';
    state.status = 'Validating…';
    rerenderKeepingPosition();
    rpcInFlight = true;
    // Fields remain editable while validation runs. A response only describes
    // the snapshot dispatched at this epoch, never edits made afterward.
    const epochAtValidate = state.editEpoch;
    void options
      .validateCaller({ recipe: state.recipe })
      .then((result) => {
        rpcInFlight = false;
        if (disposed) return;
        const staleEdits = state.editEpoch !== epochAtValidate;
        state.issues = staleEdits ? [] : result.issues;
        state.saveStage = staleEdits ? 'idle' : result.ok ? 'idle' : 'error';
        state.status = staleEdits
          ? 'Checked, but you have changed things since'
          : result.ok
            ? 'Valid'
            : failedRecipeCheckStatus(result.issues.length);
        // Validating never clears `dirty` — the edits are still unsaved.
        rerenderKeepingPosition(state.issues.length === 0);
        announce(state.status);
        revealIssues();
      })
      .catch((error: unknown) => {
        rpcInFlight = false;
        if (disposed) return;
        state.saveStage = 'error';
        state.status = errorMessage(error);
        rerenderKeepingPosition();
        announce(state.status);
      });
  };

  /** D-201 Slice 10I — its webhook is on: before anything is saved, ask
   *  whether to keep it on for this version, saying first what this version
   *  could do that the saved one cannot. */
  const askToKeepWebhookOn = (
    webhookBindings: ReadonlyArray<WebhookIngressBindingSelection>,
  ): void => {
    const previewCaller = options.webhookControl?.previewCaller;
    if (previewCaller === undefined) return;
    const epoch = state.editEpoch;
    saveQuestion = { epoch, checking: true, door: null, error: null };
    pendingActionFocus = 'save-question';
    saveQuestionClaimsFocus = true;
    rerender();
    void previewCaller({ recipe: state.recipe, webhook_bindings: webhookBindings }).then(
      (result) => {
        if (disposed || saveQuestion?.epoch !== epoch || !saveQuestion.checking) return;
        saveQuestion = { epoch, checking: false, door: result.door, error: null };
        pendingActionFocus = 'save-question';
        rerender();
      },
      (error: unknown) => {
        if (disposed || saveQuestion?.epoch !== epoch || !saveQuestion.checking) return;
        saveQuestion = { epoch, checking: false, door: null, error: errorMessage(error) };
        pendingActionFocus = 'save-question';
        rerender();
      },
    );
  };

  /** `null` is Cancel. A draft changed since it was asked is asked again. */
  const answerSaveQuestion = (keepOn: boolean | null): void => {
    const question = saveQuestion;
    if (question === null || question.checking || rpcInFlight) return;
    saveQuestion = null;
    pendingActionFocus = 'save';
    if (keepOn === null) {
      rerender();
      return;
    }
    if (question.epoch !== state.editEpoch || webhookStatus?.armed !== true) {
      runSave();
      return;
    }
    // D-201 Slice 10M — kept on, the save carries what the owner was shown.
    runSave(keepOn, keepOn ? question.door?.consent : undefined);
  };

  const rerenderKeepingPosition = (preservePosition = true, section?: HTMLElement): void => {
    const scrollport = preservePosition && desktopLayout?.matches
      ? host.closest('[data-recued-webclient-content]') ?? doc.scrollingElement
      : null;
    if (!scrollport) {
      rerender();
      return;
    }

    // Each repaint uses the current position, including scroll changes while the request was pending.
    const scrollTop = scrollport.scrollTop;
    const workspaceSelector = '.recipe-editor-workspace';
    const headerBottom = topbarEl?.getBoundingClientRect().bottom;
    // The tests panel survives a repaint, so it can hold the reading position
    // when a history change affects the height of fields or steps above it.
    const sectionBounds = section?.getBoundingClientRect();
    const keepSection = sectionBounds !== undefined && headerBottom !== undefined
      && sectionBounds.top < headerBottom && sectionBounds.bottom > headerBottom;
    const anchorTop = keepSection ? sectionBounds.top : content.querySelector(workspaceSelector)?.getBoundingClientRect().top;
    rerender();
    const anchor = keepSection ? section : content.querySelector(workspaceSelector);
    // The header and any feedback above the workspace can change height.
    scrollport.scrollTop = anchor && anchorTop !== undefined && headerBottom !== undefined && anchorTop < headerBottom
      ? scrollport.scrollTop + anchor.getBoundingClientRect().top - anchorTop
      : scrollTop;
  };

  const runSave = (answer?: boolean, answeredConsent?: string): void => {
    // Only a real answer counts: a click handed straight to runSave would pass
    // its event, which must never read as "keep it on" or skip the question.
    const webhookOn = typeof answer === 'boolean' ? answer : undefined;
    const webhookConsent = typeof answeredConsent === 'string' ? answeredConsent : undefined;
    if (blockInvalidFields()) return;
    if (disposed || rpcInFlight || webhookBusy) return;
    if (releasePanel?.managesCurrentRecipe() && state.recipe.recipe_id === options.initialRecipe?.recipe_id) { void releasePanel.saveDraft(); return; }
    if (webhookStatus?.armed && state.recipe.recipe_id !== persistedRecipeId) {
      state.saveStage = 'error';
      state.status = 'Switch off the saved webhook before you copy this Recipe';
      state.issues = [{
        path: 'recipe_id',
        severity: 'error',
        message: `Disarm '${persistedRecipeId}' first so the editor cannot hide an armed original after saving the new id.`,
      }];
      rerender();
      return;
    }
    const requirements = state.recipe.webhook_requirements ?? [];
    const declaresWebhook = requirements.length > 0
      || (state.recipe.webhook_triggers?.length ?? 0) > 0;
    let webhookBindings: WebhookIngressBindingSelection[] | undefined;
    if (declaresWebhook) {
      if (!options.webhookControl) {
        state.saveStage = 'error';
        state.status = 'You cannot change webhook settings here';
        state.issues = [{
          severity: 'error',
          message: 'Open this in your own Kitchen to choose where webhooks come in.',
        }];
        rerender();
        return;
      }
      webhookBindings = [];
      for (const requirement of requirements) {
        const ingressId = webhookSelections.get(requirement.binding);
        if (!ingressId) {
          state.saveStage = 'error';
          state.status = 'Choose where every webhook comes in before you save';
          state.issues = [{
            path: `webhook_requirements.${requirement.binding}`,
            severity: 'error',
            message: `Choose an enabled compatible ingress for '${requirement.binding}'.`,
          }];
          rerender();
          return;
        }
        webhookBindings.push({ binding: requirement.binding, ingress_id: ingressId });
      }
      if (webhookOn === undefined
        && webhookStatus?.armed === true
        && options.webhookControl.previewCaller !== undefined) {
        if (saveQuestion !== null && saveQuestion.epoch === state.editEpoch) {
          saveQuestionBlock?.focus({ preventScroll: true });
          return;
        }
        askToKeepWebhookOn(webhookBindings);
        return;
      }
    }
    saveQuestion = null;
    // D-410 ruling 17 — what the editor said before Save, for a save the owner cancels at the warning of what it would
    // let an AI automation's records start: nothing was saved, so it says it again.
    const stageBefore = state.saveStage;
    const statusBefore = state.status;
    state.saveStage = 'saving';
    state.status = 'Saving…';
    const preservePosition = webhookOn === undefined && state.recipe.recipe_id === persistedRecipeId;
    rerenderKeepingPosition(preservePosition);
    rpcInFlight = true;
    // Edits landing while the save is in flight are NOT in the saved body —
    // the completion checks the epoch so it never reports them clean.
    const epochAtSave = state.editEpoch;
    const recipeAtSave = state.recipe;
    void options
      .saveCaller({
        recipe: state.recipe,
        ...(webhookBindings ? { webhook_bindings: webhookBindings } : {}),
        ...(webhookBindings && webhookOn === true
          ? { webhook_on: true, ...(webhookConsent !== undefined ? { webhook_consent: webhookConsent } : {}) }
          : {}),
      })
      .then((result) => {
        rpcInFlight = false;
        if (disposed) return;
        const warnings = result.op_warnings ?? [];
        const staleEdits = state.editEpoch !== epochAtSave;
        state.saveStage = staleEdits ? 'idle' : 'saved';
        const savedNote = savedRecipeStatus(result.recipe_id, result.version);
        // A save kept on whose door could not be made switches it off.
        const keptOff = webhookOn === true && result.webhook !== undefined && !result.webhook.armed;
        state.status =
          keptOff
            ? `${savedNote}. Its webhook could not stay on, so it is off`
            : warnings.length > 0
              ? `${savedNote} — ${plural(warnings.length, 'warning')}`
              : staleEdits
                ? `${savedNote} — newer edits pending`
                : savedNote;
        // Surface non-blocking save advisories as warn-severity issues.
        state.issues = warnings.map((message) => ({ message, severity: 'warn' }));
        if (result.webhook) {
          webhookStatus = result.webhook;
          webhookSelections.clear();
          for (const selection of result.webhook.bindings) {
            webhookSelections.set(selection.binding, selection.ingress_id);
          }
          webhookError = null;
        } else if (!declaresWebhook && options.webhookControl) {
          webhookStatus = {
            declared: false,
            configured: false,
            armed: false,
            bindings: [],
          };
          webhookSelections.clear();
          webhookError = null;
        }
        persistedRecipeId = result.recipe_id;
        savedRecipe = { ...recipeAtSave, version: result.version };
        if (state.recipe.recipe_id === recipeAtSave.recipe_id) {
          state.recipe = { ...state.recipe, version: result.version };
        }
        history.updateVersion(recipeAtSave.recipe_id, result.version);
        neverSaved = false;
        // D-201 Slice 10BW (10BS finding 19) — a recovery copy on offer is the
        // owner's to restore or discard, and no edit can be made while it is
        // offered: a Save (with none, so) deleted it, against 10BL's ruling for
        // a release draft saved with no edits. Kept, and moved with the
        // recipe's new key where saving gives it one.
        const offered = recoveredDraft;
        state.dirty = staleEdits;
        history.breakGroup();
        if (options.recovery?.savedKey) {
          const key = options.recovery.savedKey(result.recipe_id);
          if (key !== options.recovery.key) {
            writeEditorDraft(options.recovery, null);
            options.recovery.key = key;
            if (offered !== null) writeEditorDraft(options.recovery, offered);
          }
        }
        persistDraft();
        rerenderKeepingPosition(preservePosition && result.recipe_id === recipeAtSave.recipe_id && !keptOff && warnings.length === 0);
        announce(state.status);
        revealIssues();
        if (options.onSaved !== undefined) {
          try {
            options.onSaved(result, savedRecipe);
          } catch (error: unknown) {
            state.status = `${savedNote} — editor link was not updated`;
            state.issues = [
              ...state.issues,
              {
                severity: 'warn',
                message: `The Recipe was saved, but Recued could not update the address: ${errorMessage(error)}`,
              },
            ];
            rerender();
            announce(state.status);
            revealIssues();
          }
        }
      })
      .catch((error: unknown) => {
        rpcInFlight = false;
        if (disposed) return;
        // D-201 Slice 10M — what keeping it on would allow changed since the
        // owner was asked: nothing was saved, so ask again, as it stands now.
        if (webhookOn === true
          && webhookBindings !== undefined
          && (error as { code?: unknown } | null)?.code === 'webhook_consent_stale') {
          state.saveStage = 'idle';
          state.status = 'What keeping its webhook on would allow changed since you were asked. Here it is again.';
          announce(state.status);
          askToKeepWebhookOn(webhookBindings);
          return;
        }
        // D-410 ruling 17 — cancelled at that warning (the save is called with no signal of its own, so nothing else
        // ends it so): nothing was saved and nothing failed, so the editor is as it was before Save, and says nothing.
        if ((error as { code?: unknown } | null)?.code === 'aborted') {
          state.saveStage = stageBefore;
          state.status = statusBefore;
          rerenderKeepingPosition(preservePosition);
          return;
        }
        // The save rpc throws on rejection (e.g. an inline op-step). Surface it.
        state.saveStage = 'error';
        state.status = errorMessage(error);
        rerender();
        announce(state.status);
      });
  };

  // ────────────────────────────────────────────────────────────
  // Condition builder (skip_when / fail_on) — common to all kinds
  // ────────────────────────────────────────────────────────────
  const locateStep = (id: string): { key: 'trigger_steps' | 'prefetch_steps' | 'steps'; index: number } | undefined => {
    for (const key of ['trigger_steps', 'prefetch_steps', 'steps'] as const) {
      const index = (state.recipe[key] ?? []).findIndex(step => step.id === id);
      if (index >= 0) return { key, index };
    }
    return undefined;
  };
  const fieldPath = (key: string, stepId?: string): string => {
    if (!stepId) return key;
    const location = locateStep(stepId);
    const suffix = key.replace(/^param:/, '').replace(/^input:/, 'input.').replace(/^arg:/, 'args.');
    return location ? `${location.key}[${location.index}].${suffix}` : key;
  };
  const renderedReferencePickers = new Map<string, { trigger: HTMLButtonElement; select: HTMLSelectElement }>();
  const valueField = (
    label: string, key: string, value: unknown, schema: ParamDef | undefined,
    apply: (next: unknown) => void, stepId?: string,
  ): HTMLElement => {
    const draftKey = JSON.stringify([stepId ?? '', key]);
    const field = doc.createElement('div');
    const compact = stepId !== undefined && ['string', 'number', 'boolean'].includes(schema?.type ?? '');
    field.className = compact ? 'recipe-editor-field' : 'recipe-editor-field span-full';
    appendText(doc, field, 'label', label + (schema?.required ? ' *' : ''));
    const fieldLabel = stepId ? `${label} for step ${stepId}` : label;
    const patch = (next: unknown, draft?: FieldDraft): void => {
      if (draft) fieldDrafts[draftKey] = draft;
      else { delete fieldDrafts[draftKey]; apply(next); }
      markDirty();
    };
    const references = stepId ? (): ReferenceGroup[] => {
      const ids = allStepIds(state.recipe);
      const phase = locateStep(stepId)?.key;
      const earlier = ids.slice(0, ids.indexOf(stepId)).filter(id =>
        phase !== 'prefetch_steps' || locateStep(id)?.key !== 'prefetch_steps');
      return [
        {
          label: 'Step outputs',
          optionPrefix: 'Output: ',
          choices: earlier.map(id => {
            const ns = locateStep(id)?.key === 'trigger_steps' ? 'trigger' : 'step';
            return { value: `{{${ns}.${id}}}`, label: id };
          }),
        },
        {
          label: 'Recipe variables',
          optionPrefix: 'Variable: ',
          choices: Object.keys(state.recipe.variables ?? {}).map(name => ({ value: `{{config.${name}}}`, label: name })),
        },
        { label: 'Trigger', choices: [{ value: '{{context.event}}', label: 'Trigger event' }] },
      ];
    } : undefined;
    const chooseReference = (next: string): void => {
      patch(next);
      pendingFieldFocus = { fieldKey: key, occurrence: 0, selectionStart: null, selectionEnd: null };
      rerender();
      revealIssue(fieldPath(key, stepId));
    };
    const { element, referenceSelect } = createValueEditor({
      document: doc, fieldAttribute: RECIPE_EDITOR_FIELD_ATTR, fieldKey: key,
      label: fieldLabel, value, schema,
      draft: fieldDrafts[draftKey],
      references,
      change: patch,
      chooseReference,
    });
    if (references && referenceSelect && desktopLayout) {
      const trigger = makeButton(doc, REFERENCE_PICKER_LABEL, 'secondary', 'sm', () => {
        openReferencePicker(draftKey, fieldLabel, references, chooseReference);
      });
      trigger.classList.add('recipe-editor-reference-picker');
      trigger.setAttribute('aria-label', `${REFERENCE_PICKER_LABEL} ${fieldLabel}`);
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.hidden = !desktopLayout.matches;
      referenceSelect.hidden = desktopLayout.matches;
      renderedReferencePickers.set(draftKey, { trigger, select: referenceSelect });
      element.appendChild(trigger);
    }
    field.appendChild(element);
    return field;
  };
  const blockInvalidFields = (): boolean => {
    const local = Object.entries(fieldDrafts).map(([key, draft]) => {
      const [stepId, field] = JSON.parse(key) as [string, string];
      return { path: fieldPath(field, stepId || undefined), message: draft.error, severity: 'error' as const };
    });
    if (!local.length) return false;
    state.issues = local;
    state.status = RECIPE_EDITOR_INVALID_FIELDS_STATUS;
    state.saveStage = 'error';
    rerender(); revealIssues();
    return true;
  };
  const changeHistory = (direction: 'undo' | 'redo'): void => {
    if (rpcInFlight || webhookBusy) return;
    const active = doc.activeElement as HTMLElement | null;
    const focus = active ? captureFieldFocus(active) : null;
    const next = history[direction]();
    if (!next) return;
    state.recipe = adoptRecipe(next.recipe)!;
    fieldDrafts = next.fields;
    state.dirty = neverSaved || JSON.stringify(state.recipe) !== JSON.stringify(savedRecipe) || Object.keys(fieldDrafts).length > 0;
    state.editEpoch += 1; state.issues = []; state.saveStage = 'idle';
    state.status = RECIPE_EDITOR_HISTORY_STATUS[direction];
    pendingFieldFocus = focus;
    queueDraft();
    rerenderKeepingPosition(true, regressionPanel?.element);
    announce(state.status);
    if (!focus) {
      const action = direction === 'undo' ? undoBtn : redoBtn;
      action?.focus({ preventScroll: desktopLayout?.matches === true });
    }
  };
  const issueDestination = (path: string): { stepId?: string; field: string } => {
    const normalized = path.replace(/^recipe\./, '');
    const match = /^(steps|prefetch_steps|trigger_steps)(?:\[(\d+)\]|\.(\d+))(?:\.(.*))?/.exec(normalized);
    if (match) {
      const key = match[1] as 'steps' | 'prefetch_steps' | 'trigger_steps';
      const step = state.recipe[key]?.[Number(match[2] ?? match[3])];
      const suffix = match[4] ?? 'id';
      let field = suffix === 'id' ? 'step_id' : suffix;
      if (/^(skip_when|fail_on|stop_when)([.\[]|$)/.test(suffix)) field = suffix.split(/[.\[]/)[0]!;
      else if (suffix.startsWith('args.')) field = `arg:${suffix.slice(5).split(/[.\[]/)[0]}`;
      else if (suffix.startsWith('input.')) field = `input:${suffix.slice(6).split(/[.\[]/)[0]}`;
      else if (step && detectStepKind(step as RecipeStep) === 'transform'
        && !['step_id', 'skip_when', 'fail_on', 'stop_when'].includes(field)) field = `param:${suffix.split(/[.\[]/)[0]}`;
      return { stepId: step?.id, field };
    }
    if (/^output([.\[]|$)/.test(normalized)) return { field: 'output' };
    const variable = /^variables\.([^.\[]+)/.exec(normalized)?.[1];
    if (variable && mailTemplateVariableNames(state.recipe).includes(variable)) {
      return { field: `mail_template_label:${variable}` };
    }
    if (variable) return { field: connectionVarNames(state.recipe).includes(variable)
      ? `${normalized.endsWith('.kind') ? 'conn_var_kind' : 'conn_var_label'}:${variable}`
      : `variables.${variable}` };
    return { field: normalized === 'metadata.name' ? 'recipe_name' : normalized };
  };
  const openStepCard = (stepId: string, listKey?: string): HTMLDetailsElement | undefined => {
    const cards = host.querySelectorAll?.<HTMLDetailsElement>(`[${RECIPE_EDITOR_ROW_ATTR}]`);
    const card = cards ? Array.from(cards).find(el => el.getAttribute(RECIPE_EDITOR_ROW_ATTR) === stepId
      && (listKey === undefined || el.getAttribute('data-recued-recipe-editor-step-list') === listKey)) : undefined;
    if (card) {
      card.setAttribute('open', '');
      state.collapsed.delete(stepId);
    }
    return card;
  };
  const revealIssue = (path: string): void => {
    const destination = issueDestination(path);
    const scope = destination.stepId ? openStepCard(destination.stepId) ?? host : host;
    const fields = scope.querySelectorAll?.<HTMLElement>(`[${RECIPE_EDITOR_FIELD_ATTR}]`);
    const target = fields ? Array.from(fields).find(el => el.getAttribute(RECIPE_EDITOR_FIELD_ATTR) === destination.field)
      ?? Array.from(fields).find(el => destination.field.startsWith(`${el.getAttribute(RECIPE_EDITOR_FIELD_ATTR)}.`)) : undefined;
    const fallback = target ?? (scope === host ? editorFields('recipe_id')[0] : scope.querySelector?.<HTMLElement>('summary'));
    let ancestor = fallback?.parentElement;
    while (ancestor && ancestor !== host) {
      if (ancestor.tagName === 'DETAILS') ancestor.setAttribute('open', '');
      ancestor = ancestor.parentElement;
    }
    if (target && scope === host) recipeSettings?.revealInputField(target.getAttribute(RECIPE_EDITOR_FIELD_ATTR) ?? '');
    fallback?.focus?.({ preventScroll: true });
    if (target && destination.field === 'output' && recipeSettings?.revealOutputField()) return;
    fallback?.scrollIntoView?.({ block: 'center' });
    const stepSection = desktopLayout?.matches && scope !== host ? scope.closest('.recipe-editor-section') : null;
    if (stepSection && fallback) {
      const summary = scope.querySelector<HTMLElement>(':scope > summary') ?? fallback;
      revealStepControl(stepSection, summary, fallback);
    }
  };
  const workingStepLists = { trigger: 'trigger_steps', prefetch: 'prefetch_steps', sequential: 'steps' } as const;
  const hasWorkingStep = (change: RecipeRegressionStepChange): boolean =>
    state.recipe[workingStepLists[change.phase]]?.some(step => step.id === change.step_id) ?? false;
  const revealWorkingStep = (change: RecipeRegressionStepChange, back: HTMLButtonElement): boolean => {
    if (!hasWorkingStep(change)) return false;
    const card = openStepCard(change.step_id, workingStepLists[change.phase]);
    const body = card?.querySelector<HTMLElement>(':scope > .recipe-editor-step-body');
    if (!card || !body) return false;
    back.setAttribute(RECIPE_EDITOR_FIELD_ATTR, `back_to_step_comparison:${change.step_id}`);
    body.prepend(back);
    stepComparisonReturn = { change, button: back };

    const fields = change.fields.includes('input') || change.kind === 'added'
      ? Array.from(body.querySelectorAll<HTMLElement>(`:is(input, select, textarea)[${RECIPE_EDITOR_FIELD_ATTR}]:enabled:not([readonly])`))
      : [];
    const field = fields.find(control => control.getAttribute(RECIPE_EDITOR_FIELD_ATTR) === 'param:input')
      ?? fields.find(control => /^(param:|input:|arg:)/.test(control.getAttribute(RECIPE_EDITOR_FIELD_ATTR) ?? ''));
    const target = field ?? card.querySelector<HTMLElement>(':scope > summary') ?? back;
    const anchor = field ? back : target;
    target.focus({ preventScroll: true });
    doc.defaultView?.requestAnimationFrame(() => {
      if (disposed || doc.activeElement !== target) return;
      const toolbar = card.parentElement?.querySelector<HTMLElement>(`:scope > [${RECIPE_STEPS_TOOLBAR_PINNED_ATTR}]`);
      const clearance = toolbar ? toolbar.offsetHeight + RECIPE_STEPS_TOOLBAR_GAP : 0;
      scrollBelowRecipeEditorTopbar(topbarEl, anchor, 'start', clearance);
      if (target !== anchor) scrollBelowRecipeEditorTopbar(topbarEl, target, 'nearest', clearance);
    });
    return true;
  };
  const renderOutlineResults = (list: HTMLElement, countLabel: HTMLElement, beforeJump?: () => void): void => {
    clearChildren(list);
    const query = outlineQuery.toLowerCase().trim();
    const exactId = query && desktopLayout?.matches ? query : undefined;
    const exactMatches: HTMLButtonElement[] = [];
    let count = 0;
    for (const [key, label] of [['trigger_steps', 'Trigger steps'], ['prefetch_steps', 'Prefetch'], ['steps', 'Steps']] as const) {
      const group = doc.createElement('div'); group.className = 'recipe-editor-outline-group';
      appendText(doc, group, 'span', label).className = 'recipe-editor-outline-group-title';
      for (const [index, step] of (state.recipe[key] ?? []).entries()) {
        const exact = step.id.toLowerCase() === exactId;
        if (query && !exact && !JSON.stringify(step).toLowerCase().includes(query)) continue;
        count += 1;
        const issues = state.issues.filter(issue => issue.path && issueDestination(issue.path).stepId === step.id);
        const link = makeButton(doc, '', 'secondary', 'sm', () => {
          beforeJump?.();
          activeOutlineStep = step.id;
          for (const item of Array.from(outline?.list.querySelectorAll('[data-recued-recipe-outline-step]') ?? [])) {
            if (item.getAttribute('data-recued-recipe-outline-step') === step.id) item.setAttribute('aria-current', 'step');
            else item.removeAttribute('aria-current');
          }
          revealIssue(`${key}[${index}].id`);
        });
        appendText(doc, link, 'span', String(index + 1)).className = 'recipe-editor-outline-number';
        const copy = doc.createElement('span'); copy.className = 'recipe-editor-outline-copy';
        appendText(doc, copy, 'strong', step.id);
        appendText(doc, copy, 'span', getStepDiscriminator(step as RecipeStep)); link.appendChild(copy);
        if (issues.length) appendText(doc, link, 'span', `⚠ ${issues.length}`);
        link.setAttribute('data-recued-recipe-outline-step', step.id);
        link.setAttribute(RECIPE_EDITOR_FIELD_ATTR, `outline_step:${step.id}`);
        if (issues.length) link.setAttribute('data-has-error', '');
        if (activeOutlineStep === step.id) link.setAttribute('aria-current', 'step');
        if (exact) exactMatches.push(link);
        else group.appendChild(link);
      }
      if (group.children.length > 1) list.appendChild(group);
    }
    if (exactMatches.length) {
      const group = doc.createElement('div');
      group.className = 'recipe-editor-outline-group';
      appendText(doc, group, 'span', 'Exact match').className = 'recipe-editor-outline-group-title';
      group.append(...exactMatches);
      list.prepend(group);
    }
    countLabel.textContent = query ? `${count} of ${plural(allStepIds(state.recipe).length, 'step')}` : '';
    if (!count) appendText(doc, list, 'span', query ? 'No steps match. Try a name, something it does, or an input.' : 'Add a step to begin.').className = 'recipe-editor-outline-empty';
  };
  const changeOutlineQuery = (value: string): void => {
    outlineQuery = value;
    refreshOutline?.(true);
  };
  const outlineFocusTarget = (): HTMLElement | undefined =>
    outline?.disclosure.open ? outline.entry : outline?.summary;

  const renderOutline = (topbar: HTMLElement, findStep: HTMLButtonElement) => {
    const nav = doc.createElement('nav'); nav.className = 'recipe-editor-outline';
    nav.setAttribute('aria-label', 'The steps in this Recipe');
    const disclosure = doc.createElement('details');
    disclosure.setAttribute('data-recued-recipe-outline', '');
    const summary = appendText(doc, disclosure, 'summary', '');
    summary.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'outline_summary');
    appendText(doc, summary, 'span', 'The steps');
    const stepCount = allStepIds(state.recipe).length;
    appendText(doc, summary, 'span', plural(stepCount, 'step')).className = 'recipe-editor-panel-hint';
    rememberPanel(disclosure, 'outline'); nav.appendChild(disclosure);
    const body = doc.createElement('div'); body.className = 'recipe-editor-panel-body'; disclosure.appendChild(body);
    const controls = doc.createElement('div'); controls.className = 'recipe-editor-outline-controls'; body.appendChild(controls);
    const shortcuts = doc.createElement('div'); shortcuts.className = 'recipe-editor-outline-shortcuts';
    const sectionShortcut = (label: string, selector: string, panel?: string): HTMLButtonElement => {
      const link = makeButton(doc, label, 'secondary', 'sm', () => {
        const target = host.querySelector<HTMLElement>(selector);
        if (!target) return;
        if (panel) panelOpen.add(panel);
        if (target.tagName === 'DETAILS') target.setAttribute('open', '');
        revealRecipeOutlineSection(topbar, target);
      });
      link.setAttribute(RECIPE_EDITOR_FIELD_ATTR, `outline_shortcut:${label}`);
      return link;
    };
    for (const [label, selector, panel] of [
      ['Settings', '[data-recued-recipe-settings]', 'settings'],
      ['Runs when', `[${RECIPE_EDITOR_TRIGGERS_ATTR}]`, ''],
      ['Connections', `[${RECIPE_EDITOR_BINDINGS_ATTR}]`, ''],
    ] as const) {
      shortcuts.appendChild(sectionShortcut(label, selector, panel));
    }
    const sample = sectionShortcut('Sample test', '[data-recued-recipe-test]', 'test');
    const testChoices = [sectionShortcut('Sample test', '[data-recued-recipe-test]', 'test')];
    if (options.tryCaller) testChoices.push(sectionShortcut('Try it for real', `[${RECIPE_EDITOR_TRIAL_ATTR}]`, 'trial'));
    if (regressionPanel) testChoices.push(sectionShortcut('Saved recipe tests', '[data-recipe-regression]'));
    if (capturePanel) testChoices.push(sectionShortcut('Capture a run', '[data-recipe-run-capture]'));
    if (releasePanel) testChoices.push(sectionShortcut('Reviewed releases', '[data-recipe-release]'));
    const testMenu = createRecipeTestMenu(doc, nav, disclosure, sample, testChoices, desktopLayout, findStep);
    shortcuts.appendChild(sample);
    if (testMenu) {
      testMenu.trigger.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'outline_shortcut:Tests & releases');
      shortcuts.append(testMenu.trigger, testMenu.element);
    }
    const toolbar = doc.createElement('div'); toolbar.className = 'recipe-editor-search';
    const search = makeTextInput(doc, outlineQuery, 'outline_search', changeOutlineQuery);
    search.type = 'search'; search.setAttribute('aria-label', 'Search the steps');
    search.placeholder = 'Find a step…'; toolbar.appendChild(search);
    const clear = makeButton(doc, 'Clear', 'secondary', 'sm', () => {
      changeOutlineQuery(''); search.focus();
    });
    clear.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'outline_clear');
    clear.setAttribute('aria-label', 'Clear the step search'); toolbar.appendChild(clear);
    const entry = stepCount ? search : makeButton(doc, 'Add first step', 'secondary', 'sm', revealAddStep);
    if (!stepCount) controls.appendChild(entry);
    controls.appendChild(shortcuts);
    if (stepCount) controls.appendChild(toolbar);
    const countLabel = appendText(doc, controls, 'span', '');
    countLabel.className = 'recipe-editor-search-count'; countLabel.setAttribute('role', 'status');
    const list = doc.createElement('div'); list.className = 'recipe-editor-outline-list'; body.appendChild(list);
    search.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape' && outlineQuery) { event.preventDefault(); event.stopPropagation(); clear.click(); }
      if (event.key === 'Enter') { event.preventDefault(); list.querySelector<HTMLButtonElement>('button')?.click(); }
    });
    let layout: ReturnType<typeof observeRecipeOutlineLayout>;
    const paint = (resetScroll = false): void => {
      const scroll = resetScroll ? 0 : list.scrollTop;
      if (search.value !== outlineQuery) search.value = outlineQuery;
      clear.hidden = outlineQuery.length === 0;
      if (stepCount) renderOutlineResults(list, countLabel);
      layout?.update();
      list.scrollTop = scroll;
      pickerDialog?.refresh?.(resetScroll);
    };
    refreshOutline = paint; paint();
    return {
      nav, disclosure, summary, entry, list, testMenu,
      observeLayout() {
        layout = observeRecipeOutlineLayout({
          nav, topbar, disclosure, summary, controls, list,
          showHeaderShortcuts(visible) {
            const restoreFocus = !visible && doc.activeElement === findStep;
            findStep.hidden = !visible || !stepCount;
            testMenu?.update(visible);
            if (!restoreFocus) return;
            const target = disclosure.open ? entry : summary;
            target.focus({ preventScroll: true });
            scrollBelowRecipeEditorTopbar(topbar, target, 'nearest');
          },
        });
        if (!testMenu) return layout?.dispose;
        const view = doc.defaultView;
        const scrollport = nav.closest('[data-recued-webclient-content]') ?? view;
        view?.addEventListener('resize', testMenu.position);
        scrollport?.addEventListener('scroll', testMenu.position, { passive: true });
        return () => {
          layout?.dispose();
          view?.removeEventListener('resize', testMenu.position);
          scrollport?.removeEventListener('scroll', testMenu.position);
        };
      },
    };
  };
  const rememberPanel = (panel: HTMLElement, key: string): void => {
    if (panelOpen.has(key)) panel.setAttribute('open', '');
    panel.addEventListener('toggle', () => {
      if (panel.isConnected === false) return;
      if (panel.hasAttribute('open')) panelOpen.add(key); else panelOpen.delete(key);
    });
  };
  const renderRecovery = (): HTMLElement | null => {
    if (!recoveredDraft && !recoveryFailed) return null;
    const row = doc.createElement('div'); row.className = 'recipe-editor-recovery';
    if (recoveryFailed) appendText(doc, row, 'span', 'This browser cannot keep a backup copy. Save this draft to keep your work.');
    if (recoveredDraft) {
      appendText(doc, row, 'span', JSON.stringify(recoveredDraft.base) === JSON.stringify(savedRecipe)
        ? 'There is unsaved work from this tab.'
        : 'There is unsaved work. The saved Recipe has changed since then.');
      row.appendChild(makeButton(doc, 'Restore draft', 'secondary', 'sm', () => {
        if (!recoveredDraft) return;
        fieldDrafts = recoveredDraft.snapshot.fields;
        const recipe = recoveredDraft.snapshot.recipe;
        recoveredDraft = null;
        mutateAndRerender(adoptRecipe(recipe)!);
      }));
      row.appendChild(makeButton(doc, 'Discard draft', 'secondary', 'sm', () => {
        recoveredDraft = null; writeEditorDraft(options.recovery, null); rerender();
      }));
    }
    return row;
  };
  const focusTrialStatus = (reveal: boolean): void => {
    const panel = content.querySelector?.<HTMLDetailsElement>(`[${RECIPE_EDITOR_TRIAL_ATTR}][open]`);
    if (!panel) return;
    const status = panel.querySelector<HTMLElement>(`[${RECIPE_EDITOR_TRIAL_STATUS_ATTR}]`);
    if (!status) return;
    status.focus({ preventScroll: true });
    if (!reveal) return;

    scrollBelowRecipeEditorTopbar(topbarEl, panel.querySelector('summary') ?? status, 'start');
    if (status.getBoundingClientRect().bottom > (doc.defaultView?.innerHeight ?? 0)) {
      scrollBelowRecipeEditorTopbar(topbarEl, status, 'start');
    }
  };
  /** D-402 slice C — "Try it": the recipe as it is here, run once for real in the owner's browser, each
   *  change asked about first in their approvals (`recipe.try`). Recued never saves it: Save does.
   *  C5: a recipe with settings asks first for this trial's (`openTrialSettings`). */
  const runTrial = (): void => {
    if (trialRunning || !options.tryCaller || blockInvalidFields()) return;
    if (Object.keys(state.recipe.variables ?? {}).length === 0) startTrial({});
    else openTrialSettings();
  };
  const startTrial = (config: Record<string, unknown>): boolean => {
    if (trialRunning || !options.tryCaller) return false;
    stopFollowingTrial();
    const generation = ++trialGeneration; trialEpoch = state.editEpoch;
    const recipe = JSON.parse(JSON.stringify(state.recipe)) as RecipeDefinition;
    trialBrowserActions.clear();
    for (const step of [...(recipe.trigger_steps ?? []), ...(recipe.prefetch_steps ?? []), ...recipe.steps]) {
      if (!('op' in step) || step.op !== 'core.dom.act') continue;
      const args = step.args;
      if (typeof args === 'object' && args !== null && 'steps' in args && Array.isArray(args.steps)) {
        trialBrowserActions.set(step.id, canonicalJson(args.steps));
      }
    }
    // Only what the recipe declares: a run refuses a setting it does not (`undeclared_config_argument`).
    const declared = recipe.variables ?? {};
    const settings = Object.fromEntries(Object.entries(config).filter(([key]) => Object.hasOwn(declared, key)));
    trialRunning = true; trialError = ''; trialResult = undefined; panelOpen.add('trial'); rerender();
    if (desktopLayout?.matches && trialSettingsForm === undefined) focusTrialStatus(true);
    void options.tryCaller({ recipe, config: settings }).then((result) => {
      if (disposed || generation !== trialGeneration) return;
      trialResult = result;
      followTrial(result, generation);
    }).catch((error: unknown) => {
      if (!disposed && generation === trialGeneration) trialError = errorMessage(error);
    }).finally(() => {
      if (disposed || generation !== trialGeneration) return;
      trialRunning = false; rerender();
    });
    return true;
  };
  /** D-402 slice C5 — the settings this trial runs with: the shared settings form, each setting where the
   *  last trial left it, else at its default. A setting that names one of the owner's browsers, mailboxes or
   *  projects is a choice of them. The recipe itself is not changed. */
  const openTrialSettings = (): void => {
    if (trialSettingsForm !== undefined) return;
    const recipe = state.recipe;
    const variables = recipe.variables ?? {};
    const browsers = recipeBrowserSettings(recipe);
    const mailboxes = recipeMailboxSettings(recipe);
    const projects = recipeProjectSettings(recipe);
    const callers = options.trialSettingsCallers;
    let started = false;
    trialSettingsForm = wireConfigEditorOverlay({
      document: doc,
      title: `Try “${recipe.metadata?.name?.trim() || recipe.recipe_id}”`,
      copy: 'Settings for this trial only. They do not change the recipe.',
      confirmLabel: 'Try it',
      compactDesktop: true,
      variables,
      currentOverlay: { ...trialConfig },
      requireSettings: true,
      ...(callers?.browsers !== undefined && browsers.length > 0
        ? { browsers: { settings: browsers, callers: callers.browsers } } : {}),
      ...(callers?.mailboxes !== undefined && mailboxes.length > 0
        ? { mailboxes: { settings: mailboxes, callers: callers.mailboxes } } : {}),
      ...(callers?.projects !== undefined && projects.length > 0
        ? { projects: { settings: projects, callers: callers.projects } } : {}),
      onConfirm: (config) => {
        trialConfig = { ...config };
        started = startTrial(config);
      },
      onClose: () => {
        trialSettingsForm = undefined;
        if (disposed) return;
        if (started && desktopLayout?.matches) focusTrialStatus(true);
        else host.querySelector?.<HTMLElement>(`[${RECIPE_EDITOR_TRY_ATTR}]`)?.focus?.();
      },
    });
  };
  /** D-402 slice C5 — a trial held for an answer, followed to its end: approved anywhere, its result shows
   *  here; declined, it says so; held again further on, it is followed on. Only a hold with its receipt
   *  (`action_ref`) can be followed; without one, the trial says its result shows in Logs. */
  const followTrial = (result: RecipeTryResult, generation: number): void => {
    if (options.followHeldRun === undefined || result.awaiting_approval !== true
      || typeof result.action_ref !== 'string' || result.action_ref === '') return;
    trialFollowed = result;
    stopTrialFollow = options.followHeldRun(result, (next, later) => {
      if (disposed || generation !== trialGeneration || later.replaces !== trialFollowed) return;
      trialFollowed = next;
      const capture = trialResult?.capture;
      trialResult = capture !== undefined ? { ...next, capture } : next;
      if (next.awaiting_approval !== true) {
        stopTrialFollow = undefined;
        if (capture !== undefined) readTrialCapture(generation, capture, 0);
      }
      rerender();
    });
  };
  const stopFollowingTrial = (): void => {
    stopTrialFollow?.(); stopTrialFollow = undefined; trialFollowed = undefined;
    if (trialCaptureTimer !== undefined) clearTimeout(trialCaptureTimer);
    trialCaptureTimer = undefined; trialCaptureLine = undefined;
  };
  /** D-402 slice C5 — once a held trial ended, whether it is the recipe's saved test, as the server says
   *  now. The capture settles just after the run's result (its replay is built then), so a read that still
   *  finds it running asks again, a few times. */
  const readTrialCapture = (generation: number, capture: RecipeRunCaptureSummary, attempt: number): void => {
    const caller = options.trialCapturesCaller;
    if (caller === undefined) { trialCaptureLine = 'unknown'; return; }
    trialCaptureLine = 'checking';
    const current = (): boolean => !disposed && generation === trialGeneration && trialResult !== undefined;
    void caller({ recipe_id: capture.recipe_id }).then(({ captures }) => {
      if (!current()) return;
      const found = captures.find((one) => one.capture_id === capture.capture_id);
      if (found?.state === 'running' && attempt < TRIAL_CAPTURE_READ_DELAYS_MS.length) {
        trialCaptureTimer = setTimeout(() => {
          trialCaptureTimer = undefined;
          if (current()) readTrialCapture(generation, capture, attempt + 1);
        }, TRIAL_CAPTURE_READ_DELAYS_MS[attempt]);
        return;
      }
      trialCaptureLine = found === undefined ? 'gone' : found.state === 'running' ? 'unknown' : undefined;
      if (found !== undefined) trialResult = { ...trialResult!, capture: found };
      rerender();
    }, () => {
      if (!current()) return;
      trialCaptureLine = 'unknown'; rerender();
    });
  };
  /** What a trial's failed step needs, when its element is the trouble (§8.2, §4 rule 4). */
  const trialFix = (error: { code?: string; message: string }): string | undefined => {
    if (/names \d+ elements on the page/u.test(error.message)) {
      return 'To fix: name this element so that only one on the page matches it, by a selector of its own.';
    }
    if (error.code === 'DOM_SELECTOR_NOT_FOUND' || error.code === 'DOM_SELECTOR_MISSING') {
      return 'To fix: the page does not show this element as the step names it now. Name it as the page shows it.';
    }
    return undefined;
  };
  const trialStatus = (): { text: string; state: string } => {
    if (trialRunning) return { text: 'Trying… answer each change in your approvals.', state: 'running' };
    if (trialError !== '') return { text: trialError, state: 'failed' };
    if (trialResult === undefined) return { text: 'Not tried yet.', state: 'ready' };
    const since = trialEpoch !== state.editEpoch ? ' You changed the recipe since.' : '';
    if (trialResult.awaiting_approval === true) {
      return { text: stopTrialFollow !== undefined
        ? `It waits for your answer in your approvals. Its result shows here once you answer.${since}`
        : `It waits for your answer in your approvals. It finishes once you answer, and its result shows in Logs.${since}`, state: 'held' };
    }
    return trialResult.success ? { text: `It worked.${since}`, state: 'passed' } : { text: `It stopped.${since}`, state: 'failed' };
  };
  const trialCaptureText = (capture: NonNullable<RecipeTryResult['capture']>): string => {
    const minutes = Math.round(RECIPE_RUN_CAPTURE_LIMITS.ttl_ms / 60_000);
    if (capture.state === 'ready') {
      return `Kept as this recipe's saved test for ${String(minutes)} minutes: save the recipe, then keep it under Captured runs on its page.`;
    }
    if (capture.state === 'unavailable') return `No saved test from this run: ${capture.reason ?? 'it could not be kept.'}`;
    return 'Kept for its saved test as it goes, while it waits for you.';
  };

  const clearTrialErrorReturn = (): void => {
    trialErrorReturn?.link?.button.remove();
    trialErrorReturn = undefined;
  };

  const attachTrialErrorReturn = (editor: HTMLElement): void => {
    const origin = trialErrorReturn;
    if (!origin) return;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'recipe-editor-trial-return';
    button.textContent = 'Back to trial error';
    button.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'back_to_trial_error');
    button.hidden = desktopLayout?.matches !== true;
    button.addEventListener('click', () => {
      if (trialErrorReturn !== origin || !origin.repair.isConnected) return;
      clearTrialErrorReturn();
      origin.panel.open = true;
      panelOpen.add('trial');
      origin.repair.focus({ preventScroll: true });
      revealRecipeEditorControl(origin.repair, topbarEl);
    });
    button.addEventListener('focus', () => {
      doc.defaultView?.requestAnimationFrame(() => {
        if (disposed || doc.activeElement !== button || button.hidden) return;
        const toolbar = editor.closest('.recipe-editor-section')
          ?.querySelector<HTMLElement>(`:scope > [${RECIPE_STEPS_TOOLBAR_PINNED_ATTR}]`) ?? undefined;
        revealRecipeEditorControl(editor.parentElement ?? button, topbarEl, toolbar);
        revealRecipeEditorControl(button, topbarEl, toolbar);
      });
    });
    editor.after(button);
    origin.link = { editor, button };
  };

  const renderTrialPanel = (): HTMLElement => {
    const section = doc.createElement('details'); section.className = 'recipe-editor-section recipe-editor-trial';
    section.setAttribute(RECIPE_EDITOR_TRIAL_ATTR, '');
    const summary = appendText(doc, section, 'summary', '');
    appendText(doc, summary, 'span', 'Try it for real');
    summary.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'trial_heading');
    appendText(doc, summary, 'span', 'In your browser, asking first').className = 'recipe-editor-panel-hint';
    rememberPanel(section, 'trial');
    const body = doc.createElement('div'); body.className = 'recipe-editor-panel-body'; section.appendChild(body);
    appendText(doc, body, 'p', 'Runs this recipe once, as it is here, before you save it. Each change it makes asks you first, '
      + 'in your approvals: what it will type or click, on the page as it is then.').className = 'recipe-editor-test-intro';
    const { text, state: shown } = trialStatus();
    const status = appendText(doc, body, 'p', text);
    status.setAttribute('role', 'status'); status.setAttribute(RECIPE_EDITOR_TRIAL_STATUS_ATTR, ''); status.setAttribute('data-state', shown);
    status.tabIndex = -1;
    if (trialResult !== undefined && !trialRunning) {
      const errors = (trialResult.errors ?? []) as TrialStepError[];
      if (errors.length > 0) {
        const list = doc.createElement('ul'); list.className = 'recipe-editor-trial-errors';
        for (const error of errors) {
          const message = typeof error.message === 'string' ? error.message : 'This step failed.';
          const stepId = error.source?.step_id;
          const location = stepId !== undefined ? locateStep(stepId) : undefined;
          const item = doc.createElement('li');
          item.setAttribute(RECIPE_EDITOR_TRIAL_ERROR_ATTR, error.code ?? '');
          const copy = location ? doc.createElement('div') : item;
          copy.textContent = `${stepId !== undefined ? `Step ${stepId}: ` : ''}${message}`;
          const fix = trialFix({ ...(error.code !== undefined ? { code: error.code } : {}), message });
          if (fix !== undefined) appendText(doc, copy, 'p', fix).className = 'recipe-editor-trial-fix';
          if (location) {
            const row = doc.createElement('div');
            row.className = 'recipe-editor-trial-error-row';
            copy.className = 'recipe-editor-trial-error-copy';
            const repair = makeButton(doc, 'Go to step', 'secondary', 'sm', () => {
              const step = state.recipe[location.key]?.[location.index];
              const selectorFailure = error.code === 'DOM_SELECTOR_NOT_FOUND' || error.code === 'DOM_SELECTOR_MISSING';
              const actions = desktopLayout?.matches && selectorFailure && step && 'op' in step && step.op === 'core.dom.act'
                ? renderedOpArgFocusTargets.get(`${step.id}\u0000steps`)
                : undefined;
              const editableActions = actions?.matches(':enabled:not([readonly])') ? actions : undefined;
              clearTrialErrorReturn();
              if (editableActions && step) {
                trialErrorReturn = { error, stepId: step.id, panel: section, repair };
                attachTrialErrorReturn(editableActions);
              }
              revealIssue(`${location.key}[${location.index}].${editableActions ? 'args.steps' : 'id'}`);
              if (editableActions?.tagName !== 'TEXTAREA') return;
              const editor = editableActions as HTMLTextAreaElement;
              const value = editor.value;
              const recorded = step && error.source?.recipe_id === trialResult?.recipe_id
                ? trialBrowserActions.get(step.id)
                : undefined;
              doc.defaultView?.requestAnimationFrame(() => {
                if (!disposed && doc.activeElement === editor && editor.value === value) {
                  selectRecordedTrialSelector(editor, error, recorded);
                }
              });
            });
            repair.addEventListener('focus', () => {
              if (!shortDesktopLayout?.matches) return;
              // Reveal the action after the browser's native focus scroll.
              doc.defaultView?.requestAnimationFrame(() => {
                if (shortDesktopLayout.matches && doc.activeElement === repair) {
                  revealRecipeEditorControl(repair, topbarEl);
                }
              });
            });
            row.appendChild(copy);
            row.appendChild(repair);
            item.appendChild(row);
            if (trialErrorReturn?.error === error) {
              trialErrorReturn.panel = section;
              trialErrorReturn.repair = repair;
            }
          }
          list.appendChild(item);
        }
        body.appendChild(list);
      }
      if (trialResult.capture !== undefined) {
        const line = appendText(doc, body, 'p', trialCaptureLine !== undefined
          ? TRIAL_CAPTURE_LINES[trialCaptureLine] : trialCaptureText(trialResult.capture));
        line.setAttribute(RECIPE_EDITOR_TRIAL_CAPTURE_ATTR, trialCaptureLine ?? trialResult.capture.state);
      }
    }
    return section;
  };

  const rerenderSampleTest = (): void => {
    const view = doc.defaultView;
    const scrollport = desktopLayout?.matches
      ? host.closest('[data-recued-webclient-content]') ?? doc.scrollingElement
      : null;
    const selector = '[data-recued-recipe-test]';
    const panel = scrollport && content.querySelector(selector);
    if (!view || !scrollport || !panel) {
      rerender();
      return;
    }

    // A reply can arrive after the user has moved elsewhere in the editor.
    const scrollTop = scrollport.scrollTop;
    const bounds = panel.getBoundingClientRect();
    const viewport = scrollport === doc.scrollingElement ? undefined : scrollport.getBoundingClientRect();
    const visibleTop = Math.max(viewport?.top ?? 0, topbarEl?.getBoundingClientRect().bottom ?? 0);
    const visibleBottom = Math.min(view.innerHeight, viewport?.bottom ?? view.innerHeight);
    const focus = doc.activeElement;
    const focusedBounds = focus?.getBoundingClientRect();
    const focusInView = focusedBounds !== undefined && focusedBounds.height > 0
      && focusedBounds.top >= visibleTop && focusedBounds.bottom <= visibleBottom;
    let edge: 'top' | 'bottom' | undefined;
    if (focusInView && (focus === testRunBtn || focus === testCancelBtn)) {
      edge = 'top';
    } else if (bounds.bottom <= visibleTop
      || (focusInView && panel.parentElement?.contains(focus) && focusedBounds.top >= bounds.bottom)) {
      // Result rows can change the position of every panel below this one.
      edge = 'bottom';
    }

    rerender();
    const nextPanel = edge && content.querySelector(selector);
    scrollport.scrollTop = edge && nextPanel
      ? scrollport.scrollTop + nextPanel.getBoundingClientRect()[edge] - bounds[edge]
      : scrollTop;
  };

  const syncSampleResultsLayout = (): void => {
    if (!testViewResultsBtn || !testRunBtn) return;
    const setup = testViewResultsBtn.closest('.recipe-editor-test-setup');
    const paired = desktopLayout?.matches === true && setup !== null
      && doc.defaultView?.getComputedStyle(setup).display === 'grid';
    if (!paired && doc.activeElement === testViewResultsBtn) {
      testRunBtn.focus({ preventScroll: true });
      scrollBelowRecipeEditorTopbar(topbarEl, testRunBtn, 'nearest');
    }
    testViewResultsBtn.hidden = !paired;
  };
  const sampleResultsResize = desktopLayout && typeof ResizeObserver === 'function'
    ? new ResizeObserver(syncSampleResultsLayout)
    : undefined;

  const clearSampleResultReturn = (): void => {
    sampleResultReturnButton?.remove();
    sampleResultReturnButton = undefined;
    sampleResultReturn = undefined;
  };

  const returnToSampleResult = (): void => {
    const source = sampleResultReturn;
    if (!source?.view.detail.isConnected) return;
    const { section, detail, heading, values, payloads, goToStep } = source.view;
    clearSampleResultReturn();
    section.open = true;
    panelOpen.add('test');
    detail.open = true;
    payloads.forEach(({ element }, index) => { element.scrollTop = source.scrollPositions[index] ?? 0; });
    const payload = source.focusedPayload === undefined ? undefined : payloads[source.focusedPayload];
    if (payload && !payload.element.hasAttribute('tabindex')) {
      payload.element.tabIndex = -1;
      payload.element.setAttribute('role', 'region');
      payload.element.setAttribute('aria-label', payload.label);
    }
    const target = payload?.element ?? goToStep ?? heading;
    target.focus({ preventScroll: true });
    revealRecipeEditorControl(payload ? values : target, topbarEl);
  };

  const attachSampleResultReturn = (input: HTMLInputElement): void => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'recipe-editor-sample-return';
    button.textContent = 'Back to sample result';
    button.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'back_to_sample_result');
    button.hidden = desktopLayout?.matches !== true;
    // Keep the step id from committing a rename and repainting the row before click.
    button.addEventListener('mousedown', event => {
      if (event.button === 0 && doc.activeElement === input) event.preventDefault();
    });
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (doc.activeElement === input) input.blur();
      returnToSampleResult();
    });
    input.before(button);
    sampleResultReturnButton = button;
  };

  const renderTestPanel = () => {
    const section = doc.createElement('details'); section.className = 'recipe-editor-section recipe-editor-test';
    section.setAttribute('data-recued-recipe-test', '');
    const summary = appendText(doc, section, 'summary', '');
    appendText(doc, summary, 'span', 'Test with sample data');
    summary.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'sample_test_heading');
    appendText(doc, summary, 'span', 'Sample preview').className = 'recipe-editor-panel-hint';
    rememberPanel(section, 'test');
    const body = doc.createElement('div'); body.className = 'recipe-editor-panel-body'; section.appendChild(body);
    appendText(doc, body, 'p', 'Try it out with made-up inputs and pretend results. Nothing real is called.').className = 'recipe-editor-test-intro';

    const setup = doc.createElement('div');
    setup.className = 'recipe-editor-test-setup';
    body.appendChild(setup);
    const sampleFields = doc.createElement('div');
    sampleFields.className = 'recipe-editor-test-sample';
    setup.appendChild(sampleFields);
    const controls = doc.createElement('div');
    controls.className = 'recipe-editor-test-controls';
    setup.appendChild(controls);

    const help = doc.createElement('details'); help.className = 'recipe-editor-test-help';
    appendText(doc, help, 'summary', 'How to write sample data');
    appendText(doc, help, 'p', 'Use config to change settings, context for event details, and mocks to pretend what a step sent back. Key them by step id.');
    appendText(doc, help, 'pre', JSON.stringify({ config: {}, context: { event: {} }, mocks: { read: { result: [] } } }, null, 2));
    appendText(doc, help, 'p', 'For different outputs in a loop, use {"iterations": [...]}. To test a failed call, use {"error": "message"}.');
    rememberPanel(help, 'test-help');
    sampleFields.appendChild(help);
    const sampleLabel = appendText(doc, sampleFields, 'label', 'Sample data (JSON)');
    sampleLabel.className = 'recipe-editor-sample-label';
    const sample = makeTextArea(doc, testText, 'test_sample', next => {
      testText = next; sampleEpoch += 1; testError = '';
      if (testStatusEl) {
        testStatusEl.textContent = 'You changed the sample. Run it again';
        testStatusEl.setAttribute('data-state', 'stale');
      }
    });
    sample.setAttribute('aria-label', 'Sample settings, event details, data and pretend results (JSON)'); sample.rows = 8;
    sampleFields.appendChild(sample);
    const status = appendText(doc, controls, 'p', testAbort ? 'Testing…' : testError || (testResult
      ? `Test ${testResult.status}${testEpoch !== state.editEpoch ? ' — recipe changed since this test' : testedSampleEpoch !== sampleEpoch ? ' — sample changed since this test' : ''}` : 'Ready to test'));
    status.setAttribute('role', 'status'); status.setAttribute('data-recued-recipe-test-status', '');
    status.setAttribute('data-state', testAbort ? 'running' : testError ? 'failed'
      : testResult && (testEpoch !== state.editEpoch || testedSampleEpoch !== sampleEpoch) ? 'stale' : testResult?.status ?? 'ready');
    testStatusEl = status;
    const actions = doc.createElement('div');
    actions.className = 'recipe-editor-actions';
    controls.appendChild(actions);
    const run = makeButton(doc, testAbort ? 'Testing…' : 'Test recipe', 'primary', 'sm', () => {
      if (testAbort || blockInvalidFields()) return;
      if (!options.simulateCaller) { testError = 'This server cannot try Recipes out.'; rerenderSampleTest(); return; }
      let sampleInput: unknown;
      try {
        sampleInput = JSON.parse(testText);
        if (!sampleInput || typeof sampleInput !== 'object' || Array.isArray(sampleInput)) throw new Error('Sample data must be a JSON object.');
      } catch (error) { testError = errorMessage(error); rerenderSampleTest(); return; }
      const controller = new AbortController(); testAbort = controller;
      const generation = ++testGeneration; testEpoch = state.editEpoch; testedSampleEpoch = sampleEpoch;
      const recipe = JSON.parse(JSON.stringify(state.recipe)) as RecipeDefinition;
      testError = ''; testResult = undefined; panelOpen.add('test'); rerenderSampleTest();
      void options.simulateCaller({ recipe, sample: sampleInput }, controller.signal).then(result => {
        controller.signal.throwIfAborted();
        if (!disposed && generation === testGeneration) testResult = result;
      }).catch((error: unknown) => {
        if (!disposed && generation === testGeneration) testError = controller.signal.aborted ? 'Test cancelled' : errorMessage(error);
      }).finally(() => {
        if (disposed || generation !== testGeneration) return;
        testAbort = undefined; rerenderSampleTest();
      });
    });
    run.setAttribute('data-recued-recipe-test-run', ''); run.setAttribute('aria-disabled', String(testAbort !== undefined)); run.setAttribute('aria-busy', String(testAbort !== undefined)); testRunBtn = run; actions.appendChild(run);
    testCancelBtn = undefined;
    testViewResultsBtn = undefined;
    if (testAbort) {
      testCancelBtn = makeButton(doc, 'Cancel test', 'secondary', 'sm', () => testAbort?.abort());
      actions.appendChild(testCancelBtn);
    }
    const payloads = new Map<HTMLElement, string>();
    if (testResult) {
      const results = doc.createElement('div'); results.className = 'recipe-editor-test-results';
      const counts = new Map<string, number>();
      for (const step of testResult.steps) counts.set(step.status, (counts.get(step.status) ?? 0) + 1);
      const totals = appendText(doc, results, 'p', Array.from(counts, ([key, count]) => `${count} ${key}`).join(' · '));
      totals.className = 'recipe-editor-test-totals';
      let firstResult: HTMLElement | undefined;
      for (const step of testResult.steps) {
        const detail = doc.createElement('details');
        detail.setAttribute('data-state', step.status);
        const summary = appendText(doc, detail, 'summary', `${step.id} · ${step.status}${step.mocked ? ' · mocked' : ''}`);
        summary.setAttribute('data-recued-recipe-test-step', step.id);
        summary.setAttribute(RECIPE_EDITOR_FIELD_ATTR, `sample_test_result:${step.id}`);
        firstResult ??= summary;
        if (step.message) appendText(doc, detail, 'p', step.message);
        const values = doc.createElement('div'); values.className = 'recipe-editor-test-values';
        const resultView: SampleResultView = { section, detail, heading: summary, values, payloads: [] };
        let focusedPayload: number | undefined;
        for (const [label, value] of [['Input', step.input], ['Output', step.output]] as const) {
          const valueHost = doc.createElement('div');
          appendText(doc, valueHost, 'strong', label);
          const payload = appendText(doc, valueHost, 'pre', JSON.stringify(value, null, 2) ?? `No ${label.toLowerCase()}`);
          const name = `${label} for ${step.id}`;
          const index = resultView.payloads.length;
          payload.addEventListener('focus', () => { focusedPayload = index; });
          resultView.payloads.push({ element: payload, label: name });
          payloads.set(payload, name);
          values.appendChild(valueHost);
        }
        detail.appendChild(values);
        const location = locateStep(step.id);
        if (location) {
          const button = makeButton(doc, 'Go to step', 'secondary', 'sm', () => {
            clearSampleResultReturn();
            const input = desktopLayout?.matches ? renderedStepFocusTargets.get(step.id)?.idInput : undefined;
            if (input) {
              sampleResultReturn = {
                result: step, stepId: step.id, view: resultView, focusedPayload,
                scrollPositions: resultView.payloads.map(({ element }) => element.scrollTop),
              };
              attachSampleResultReturn(input);
            }
            revealIssue(`${location.key}[${location.index}].id`);
            if (input?.parentElement) {
              const toolbar = input.closest('.recipe-editor-section')
                ?.querySelector<HTMLElement>(`:scope > [${RECIPE_STEPS_TOOLBAR_PINNED_ATTR}]`);
              revealRecipeEditorControl(input.parentElement, topbarEl, toolbar ?? undefined);
            }
          });
          resultView.goToStep = button;
          button.className += ' recipe-editor-test-step-action';
          if (desktopLayout?.matches) summary.after(button);
          else detail.appendChild(button);
          renderedTestStepActions.push({ detail, heading: summary, button });
          detail.addEventListener('toggle', () => {
            const active = doc.activeElement;
            if (detail.open && detail.isConnected && desktopLayout?.matches
              && (active === summary || !detail.contains(active))) {
              scrollBelowRecipeEditorTopbar(topbarEl, summary, 'nearest');
            }
          });
        }
        if (sampleResultReturn?.result === step) sampleResultReturn.view = resultView;
        results.appendChild(detail);
      }
      if (desktopLayout && firstResult) {
        const target = firstResult;
        const viewResults = makeButton(doc, 'View results', 'secondary', 'sm', () => {
          target.focus({ preventScroll: true });
          scrollBelowRecipeEditorTopbar(topbarEl, target, 'start');
        });
        viewResults.className += ' recipe-editor-test-view-results';
        viewResults.hidden = true;
        testViewResultsBtn = viewResults;
        actions.appendChild(viewResults);
        sampleResultsResize?.observe(setup);
      }
      body.appendChild(results);
    }
    return { section, setup, editor: sample, actions, payloads };
  };

  const renderConditionField = (
    step: RecipeStep,
    listKey: 'trigger_steps' | 'prefetch_steps' | 'steps',
    field: ConditionField,
    grid: HTMLElement,
  ): void => {
    const raw = (step as Record<string, unknown>)[field];
    const current = conditionFieldString(raw);
    const conditionLabel = CONDITION_LABELS[field];

    if (isObjectCondition(raw)) {
      stepValue(grid, step, listKey, conditionLabel, field, raw, { type: 'object' });
      return;
    }

    const parsed = parseCondition(current);
    const conditionKey = `${step.id}:${field}`;
    const parts = {
      field: parsed.field ?? '',
      operator: parsed.operator ?? '',
      value: parsed.value ?? '',
    };

    const applyCondition = (rebuild: boolean): void => {
      const built = formatCondition(parts);
      const value = parseStepFieldValue(built, 'string', true);
      const nextList = applyFieldToStep(
        state.recipe[listKey] as Array<{ id: string }>,
        step.id,
        field,
        value,
      );
      const nextRecipe = {
        ...state.recipe,
        [listKey]: nextList,
      } as RecipeDefinition;
      // Once someone is editing a condition, keep the builder revealed even
      // if its current parts temporarily format to an empty value.
      state.openConditions.add(conditionKey);
      if (rebuild) {
        pendingConditionFocus = { conditionKey, part: 'operator' };
        mutateAndRerender(nextRecipe);
      } else {
        // Source/value commits do not change the row shape. Updating in place
        // lets native Tab/Shift+Tab continue through the builder uninterrupted.
        state.recipe = nextRecipe;
        markDirty();
      }
    };

    const section = doc.createElement('div');
    section.className = 'recipe-editor-field span-full';
    const label = doc.createElement('label');
    label.textContent = conditionLabel;
    section.appendChild(label);

    const row = doc.createElement('div');
    row.className = 'recipe-editor-condition-row';

    const fieldInput = makeTextInput(doc, parts.field, field, (next) => {
      parts.field = next;
    });
    fieldInput.setAttribute(
      'aria-label',
      `${conditionLabel} source for step ${step.id}`,
    );
    fieldInput.setAttribute('placeholder', '{{step.x}}');
    fieldInput.setAttribute('data-recued-recipe-deferred-value', parts.field);
    fieldInput.addEventListener('change', () => {
      fieldInput.setAttribute('data-recued-recipe-deferred-value', fieldInput.value);
      applyCondition(false);
    });
    row.appendChild(fieldInput);

    const opOptions = ['', ...CONDITION_OP_LABELS.map((entry) => entry.op)];
    const opSelect = makeSelect(doc, parts.operator, opOptions, `${field}_op`, (next) => {
      const priorUnary = UNARY_OPS.has(parts.operator as ConditionOp);
      parts.operator = next;
      const nextUnary = UNARY_OPS.has(parts.operator as ConditionOp);
      applyCondition(priorUnary !== nextUnary);
    });
    opSelect.setAttribute(
      'aria-label',
      `${conditionLabel} operator for step ${step.id}`,
    );
    row.appendChild(opSelect);

    const unary = UNARY_OPS.has(parts.operator as ConditionOp);
    if (!unary) {
      const valueInput = makeTextInput(doc, parts.value, `${field}_value`, (next) => {
        parts.value = next;
      });
      valueInput.setAttribute(
        'aria-label',
        `${conditionLabel} value for step ${step.id}`,
      );
      valueInput.setAttribute('placeholder', 'value');
      valueInput.setAttribute('data-recued-recipe-deferred-value', parts.value);
      valueInput.addEventListener('change', () => {
        valueInput.setAttribute('data-recued-recipe-deferred-value', valueInput.value);
        applyCondition(false);
      });
      row.appendChild(valueInput);
    }

    renderedConditionFocusTargets.set(conditionKey, {
      field: fieldInput,
      operator: opSelect,
    });

    section.appendChild(row);
    grid.appendChild(section);
  };

  // ────────────────────────────────────────────────────────────
  // Per-kind body renderers
  // ────────────────────────────────────────────────────────────
  const stepValue = (
    grid: HTMLElement, step: RecipeStep, listKey: 'trigger_steps' | 'prefetch_steps' | 'steps',
    name: string, key: string, value: unknown, schema?: ParamDef,
  ): void => {
    const field = valueField(name, key, value, schema, next => {
      const nextList = applyFieldToStep(state.recipe[listKey] as RecipeStep[], step.id, key, next);
      state.recipe = { ...state.recipe, [listKey]: nextList } as RecipeDefinition;
    }, step.id);
    grid.appendChild(field);
  };

  const renderTransformBody = (
    step: RecipeStep, listKey: 'trigger_steps' | 'prefetch_steps' | 'steps', grid: HTMLElement,
  ): void => {
    for (const { name, value, def } of enumerateTransformParams(step)) {
      stepValue(grid, step, listKey, name, `param:${name}`, value, def);
    }
  };

  const renderIngredientBody = (
    step: RecipeStep, listKey: 'trigger_steps' | 'prefetch_steps' | 'steps', grid: HTMLElement,
  ): void => {
    addField(doc, grid, 'Action', makeTextInput(doc, getStepDiscriminator(step), 'ingredient', next => {
      const list = (state.recipe[listKey] as RecipeStep[]).map(s => s.id === step.id ? { ...s, ingredient: next } : s);
      state.recipe = { ...state.recipe, [listKey]: list } as RecipeDefinition;
      markDirty();
    }), true);
    for (const { name, value } of enumerateIngredientInputs(step)) {
      stepValue(grid, step, listKey, name, `input:${name}`, value);
    }
    const row = doc.createElement('div'); row.className = 'recipe-editor-variable-row span-full';
    const name = makeTextInput(doc, '', 'new_ingredient_input', () => {});
    name.setAttribute('aria-label', `New input name for step ${step.id}`);
    row.appendChild(name);
    row.appendChild(makeButton(doc, 'Add input', 'secondary', 'sm', () => {
      const key = name.value.trim();
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key)) return;
      const current = (state.recipe[listKey] as RecipeStep[]).find(s => s.id === step.id) as { input?: Record<string, unknown> } | undefined;
      if (Object.hasOwn(current?.input ?? {}, key)) return;
      const list = applyFieldToStep(state.recipe[listKey] as RecipeStep[], step.id, `input:${key}`, null);
      mutateAndRerender({ ...state.recipe, [listKey]: list } as RecipeDefinition);
    }));
    grid.appendChild(row);
  };

  const renderGuardBody = (
    step: RecipeStep,
    listKey: 'trigger_steps' | 'prefetch_steps' | 'steps',
    grid: HTMLElement,
  ): void => {
    const guardValue = String((step as { guard?: unknown }).guard ?? '');
    addField(
      doc,
      grid,
      'Guard',
      makeTextInput(doc, guardValue, 'guard', (next) => {
        const nextList = (state.recipe[listKey] as Array<{ id: string }>).map((s) =>
          s.id === step.id ? { ...s, guard: next } : s,
        );
        state.recipe = { ...state.recipe, [listKey]: nextList } as RecipeDefinition;
        markDirty();
      }),
      true,
    );
  };

  const renderOpBody = (
    step: RecipeStep,
    listKey: 'trigger_steps' | 'prefetch_steps' | 'steps',
    grid: HTMLElement,
  ): { argumentsGroup: HTMLElement; hasConnection: boolean } => {
    const opStep = step as { op?: unknown; connection?: unknown; foreach?: unknown };

    // Patch a top-level op-step field on this step. For `connection` / `foreach`
    // an empty value DELETES the key (an empty connection slot / foreach must be
    // omitted, never `''`); `op` always sets (the discriminator is required).
    const patchTopLevel = (
      key: 'op' | 'connection' | 'foreach',
      raw: string,
    ): void => {
      const nextList = (state.recipe[listKey] as Array<{ id: string }>).map((s) => {
        if (s.id !== step.id) return s;
        const next = { ...s } as Record<string, unknown>;
        if (key !== 'op' && raw.trim() === '') delete next[key];
        else next[key] = raw;
        return next;
      });
      state.recipe = { ...state.recipe, [listKey]: nextList } as RecipeDefinition;
      markDirty();
    };

    // Op id — the primary discriminator (free text; recipe.validate checks shape).
    addField(
      doc,
      grid,
      'Op',
      makeTextInput(doc, String(opStep.op ?? ''), 'op', (next) =>
        patchTopLevel('op', next),
      ),
      true,
    );

    // Connection slot — a {{config.<var>}} ref naming a type:'connection'
    // variable. D-320 phase 3: a step names none (it uses the connection chosen
    // for the pack it calls), so the field shows only while this step or the
    // recipe still names one. A picker when the recipe declares any, else free text.
    const connVars = connectionVarNames(state.recipe);
    const connValue = String(opStep.connection ?? '');
    const apiVars = apiConnectionVarNames(state.recipe);
    const hasConnection = connValue !== '' || apiVars.length > 0;
    if (!hasConnection) {
      // Nothing to show: the run settles the connection.
    } else if (connVars.length > 0) {
      const refs = connVars.map((name) => `{{config.${name}}}`);
      const options =
        connValue !== '' && !refs.includes(connValue)
          ? ['', connValue, ...refs]
          : ['', ...refs];
      addField(
        doc,
        grid,
        'Connection slot',
        makeSelect(doc, connValue, options, 'connection', (next) =>
          patchTopLevel('connection', next),
        ),
      );
    } else {
      const connInput = makeTextInput(doc, connValue, 'connection', (next) =>
        patchTopLevel('connection', next),
      );
      connInput.setAttribute('placeholder', '{{config.crm}}');
      addField(doc, grid, 'Connection slot', connInput);
    }

    // foreach — per-iteration dispatch over a source collection (tool ops only).
    const foreachInput = makeTextInput(
      doc,
      String(opStep.foreach ?? ''),
      'foreach',
      (next) => patchTopLevel('foreach', next),
    );
    foreachInput.setAttribute('placeholder', '{{step.items}}');
    addField(doc, grid, 'For each', foreachInput);

    // Args — vendor-neutral key/value pairs (add / edit / remove). No schema,
    // so values are always editable free text and smart-parsed on commit (refs
    // stay strings; JSON literals become their typed value).
    const argumentsGroup = doc.createElement('div');
    argumentsGroup.className = 'recipe-editor-op-arguments';
    grid.appendChild(argumentsGroup);
    const argsHeader = doc.createElement('div');
    argsHeader.className = 'recipe-editor-args-header span-full';
    appendText(doc, argsHeader, 'div', 'Args').className = 'recipe-editor-subsection-label';
    argumentsGroup.appendChild(argsHeader);
    let afterArguments: HTMLElement = argsHeader;

    for (const { name, value } of enumerateOpArgs(step)) {
      const wrap = doc.createElement('div');
      wrap.className = 'recipe-editor-field span-full';
      const label = doc.createElement('label');
      label.textContent = name;
      wrap.appendChild(label);

      const row = doc.createElement('div');
      row.className = 'recipe-editor-arg-row';

      const draftKey = JSON.stringify([step.id, `arg:${name}`]);
      const serialized = fieldDrafts[draftKey]?.text ?? serializeValue(value);
      const error = doc.createElement('span');
      error.className = 'recipe-editor-field-error';
      error.setAttribute('role', 'status');
      error.textContent = fieldDrafts[draftKey]?.error ?? '';
      const applyArg = (raw: string): void => {
        const parsed = parseEditorValue(raw, undefined, undefined, true);
        error.textContent = parsed.error ?? '';
        if (parsed.error !== undefined) {
          fieldDrafts[draftKey] = { text: raw, error: parsed.error };
          valueInput.setAttribute('aria-invalid', 'true');
          markDirty();
          return;
        }
        delete fieldDrafts[draftKey];
        valueInput.removeAttribute('aria-invalid');
        const nextList = applyFieldToStep(
          state.recipe[listKey] as Array<{ id: string }>,
          step.id,
          `arg:${name}`,
          parsed.value,
        );
        state.recipe = { ...state.recipe, [listKey]: nextList } as RecipeDefinition;
        markDirty();
      };
      // JSON containers / long values get the multi-line monospace editor —
      // a nested op body is unworkable in a one-line input.
      const valueInput = isBlockValue(value, serialized)
        ? makeTextArea(doc, serialized, `arg:${name}`, applyArg)
        : makeTextInput(doc, serialized, `arg:${name}`, applyArg);
      valueInput.setAttribute(
        'aria-label',
        `Argument ${name} value for step ${step.id}`,
      );
      if (fieldDrafts[draftKey]) valueInput.setAttribute('aria-invalid', 'true');
      row.appendChild(valueInput);

      const removeArg = makeButton(doc, 'Remove', 'danger-text', 'xs', () => {
        delete fieldDrafts[draftKey];
        const fresh = (state.recipe[listKey] as RecipeStep[]).find(
          (candidate) => candidate.id === step.id,
        );
        const orderedBefore = fresh === undefined
          ? []
          : enumerateOpArgs(fresh).map((arg) => arg.name);
        const removedIndex = orderedBefore.indexOf(name);
        const orderedAfter = orderedBefore.filter((argName) => argName !== name);
        pendingRemovedOpArgFocus = {
          stepId: step.id,
          argName: removedIndex < 0
            ? null
            : orderedAfter[Math.min(removedIndex, orderedAfter.length - 1)] ?? null,
        };
        const nextList = (state.recipe[listKey] as Array<{ id: string }>).map((s) => {
          if (s.id !== step.id) return s;
          const nextArgs = { ...((s as { args?: Record<string, unknown> }).args ?? {}) };
          delete nextArgs[name];
          return { ...s, args: nextArgs };
        });
        mutateAndRerender({ ...state.recipe, [listKey]: nextList } as RecipeDefinition);
      });
      removeArg.setAttribute(RECIPE_EDITOR_OP_ARG_REMOVE_ATTR, name);
      removeArg.setAttribute(
        'aria-label',
        `Remove argument ${name} from step ${step.id}`,
      );
      row.appendChild(removeArg);
      renderedOpArgFocusTargets.set(
        `${step.id}\u0000${name}`,
        valueInput,
      );
      if (name === 'steps' && opStep.op === 'core.dom.act' && trialErrorReturn?.stepId === step.id) {
        attachTrialErrorReturn(valueInput);
      }

      wrap.appendChild(row);
      wrap.appendChild(error);
      argumentsGroup.appendChild(wrap);
      afterArguments = wrap;
    }

    // Add-arg control — a name input + button (mints args.<name> = '').
    const argDraft = { name: '' };
    const addWrap = doc.createElement('div');
    addWrap.className = 'recipe-editor-arg-add span-full';

    const nameField = doc.createElement('div');
    nameField.className = 'recipe-editor-field';
    const nameLabel = doc.createElement('label');
    nameLabel.textContent = 'New arg';
    nameField.appendChild(nameLabel);
    const nameInput = makeTextInput(doc, '', 'op_arg_name', (next) => {
      argDraft.name = next;
    });
    nameInput.setAttribute(RECIPE_EDITOR_OP_ARG_NAME_ATTR, '');
    nameInput.setAttribute('aria-label', `New argument name for step ${step.id}`);
    nameInput.setAttribute('placeholder', 'arg name');
    renderedOpArgDraftTargets.set(step.id, nameInput);
    nameField.appendChild(nameInput);
    addWrap.appendChild(nameField);

    const addArg = makeButton(doc, 'Add arg', 'secondary', 'sm', () => {
      const name = argDraft.name.trim();
      if (name === '') return;
      if (enumerateOpArgs(step).some((a) => a.name === name)) return; // dup — ignore
      const nextList = (state.recipe[listKey] as Array<{ id: string }>).map((s) =>
        s.id === step.id
          ? {
              ...s,
              args: { ...((s as { args?: Record<string, unknown> }).args ?? {}), [name]: '' },
            }
          : s,
      );
      pendingAddedOpArgFocus = { stepId: step.id, argName: name };
      mutateAndRerender({ ...state.recipe, [listKey]: nextList } as RecipeDefinition);
    });
    addArg.setAttribute(RECIPE_EDITOR_OP_ARG_ADD_ATTR, '');
    addArg.setAttribute('aria-label', `Add argument to step ${step.id}`);
    addWrap.appendChild(addArg);
    (desktopLayout?.matches ? argsHeader : argumentsGroup).appendChild(addWrap);
    renderedOpArgForms.push({ header: argsHeader, afterArguments, form: addWrap, input: nameInput });

    // Guidance — only while it's actionable: THIS card names an API connection
    // setting, which a recipe no longer does (D-320 phase 3). A card that names
    // none is the normal case and needs no reminder; the same sentence on every
    // op card is noise.
    const namedApi = /^\{\{config\.([A-Za-z_][A-Za-z0-9_]*)\}\}$/.exec(connValue.trim())?.[1];
    if (namedApi !== undefined && apiVars.includes(namedApi)) {
      const notice = doc.createElement('p');
      notice.className = 'span-full';
      notice.setAttribute(RECIPE_EDITOR_OP_NOTICE_ATTR, '');
      notice.textContent =
        'This step names a connection. Leave Connection slot empty, and the step '
        + 'uses the connection chosen for the pack it calls.';
      argumentsGroup.appendChild(notice);
    }
    return { argumentsGroup, hasConnection };
  };

  type PickerKind = 'add-position' | 'add-step' | 'move' | 'reference' | 'find-step';
  let pickerDialog: {
    element: HTMLDialogElement;
    kind: PickerKind;
    returnFocus(): HTMLElement | undefined;
    refresh?(resetScroll?: boolean): void;
  } | undefined;
  const closeRecipePicker = (): void => {
    const dialog = pickerDialog?.element;
    if (!dialog) return;
    pickerDialog = undefined;
    if (dialog.open) dialog.close();
    dialog.remove();
  };

  const dismissRecipePicker = (dialog: HTMLDialogElement): void => {
    const current = pickerDialog;
    if (current?.element !== dialog) return;
    closeRecipePicker();
    current.returnFocus()?.focus({ preventScroll: true });
  };

  const showRecipeDialog = (
    dialog: HTMLDialogElement,
    initialFocus: HTMLElement,
    kind: PickerKind,
    returnFocus: () => HTMLElement | undefined,
    refresh?: (resetScroll?: boolean) => void,
  ): void => {
    dialog.setAttribute('aria-modal', 'true');
    dialog.addEventListener('close', () => dismissRecipePicker(dialog), { once: true });
    pickerDialog = { element: dialog, kind, returnFocus, refresh };
    host.appendChild(dialog);
    dialog.showModal();
    initialFocus.focus({ preventScroll: true });
  };

  const showRecipePicker = (
    dialog: HTMLDialogElement,
    search: HTMLInputElement,
    kind: PickerKind,
    returnFocus: () => HTMLElement | undefined,
    refresh?: (resetScroll?: boolean) => void,
  ): void => {
    search.type = 'search';
    search.placeholder ||= kind === 'reference' ? 'Step output, variable, or event' : 'Step ID or operation';
    search.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      dismissRecipePicker(dialog);
    });
    showRecipeDialog(dialog, search, kind, returnFocus, refresh);
  };

  const openFindStepPicker = (): void => {
    if (disposed || pickerDialog || !desktopLayout?.matches || findStepBtn?.hidden !== false) return;
    const dialog = doc.createElement('dialog');
    dialog.className = 'recipe-editor-picker-dialog';
    dialog.setAttribute('aria-label', 'Find step');
    const heading = doc.createElement('header');
    appendText(doc, heading, 'h2', 'Find step');
    heading.appendChild(makeButton(doc, 'Cancel', 'secondary', 'sm', () => dismissRecipePicker(dialog)));

    const search = makeTextInput(doc, outlineQuery, 'find_step_search', changeOutlineQuery);
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-label', 'Search the steps');
    search.setAttribute('aria-autocomplete', 'list');
    search.setAttribute('autocomplete', 'off');
    search.placeholder = 'Find a step…';
    const countLabel = doc.createElement('span');
    countLabel.className = 'recipe-editor-search-count';
    countLabel.setAttribute('role', 'status');
    const searchRow = doc.createElement('div');
    searchRow.className = 'recipe-editor-picker-search';
    searchRow.append(search, countLabel);
    const results = doc.createElement('div');
    results.className = 'recipe-editor-picker-results recipe-editor-outline-list';
    results.id = `recipe-find-step-results-${++recipePickerSerial}`;
    results.tabIndex = -1;
    results.setAttribute('role', 'listbox');
    results.setAttribute('aria-label', 'Matching steps');
    search.setAttribute('aria-controls', results.id);
    const emptyState = doc.createElement('div');

    let options: HTMLButtonElement[] = [];
    let activeIndex = -1;
    const highlight = (index: number, reveal = false): void => {
      options[activeIndex]?.setAttribute('aria-selected', 'false');
      activeIndex = index;
      const option = options[activeIndex];
      if (!option) {
        search.removeAttribute('aria-activedescendant');
        return;
      }
      option.setAttribute('aria-selected', 'true');
      search.setAttribute('aria-activedescendant', option.id);
      if (reveal) revealPickerOption(results, option);
    };

    search.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        (options[activeIndex] ?? options[0])?.click();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      if (!options.length || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      highlight(Math.max(0, Math.min(activeIndex + delta, options.length - 1)), true);
    });
    const refresh = (resetScroll = false): void => {
      const scroll = resetScroll ? 0 : results.scrollTop;
      const step = resetScroll ? undefined : options[activeIndex]?.getAttribute('data-recued-recipe-outline-step');
      if (search.value !== outlineQuery) search.value = outlineQuery;
      renderOutlineResults(results, countLabel, closeRecipePicker);
      for (const title of results.querySelectorAll<HTMLElement>('.recipe-editor-outline-group-title')) {
        title.parentElement?.setAttribute('role', 'group');
        title.parentElement?.setAttribute('aria-label', title.textContent ?? '');
        title.setAttribute('aria-hidden', 'true');
      }
      options = Array.from(results.querySelectorAll<HTMLButtonElement>('[data-recued-recipe-outline-step]'));
      for (const [index, option] of options.entries()) {
        option.id = `${results.id}-${index}`;
        option.tabIndex = -1;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');
      }
      const empty = results.querySelector('.recipe-editor-outline-empty');
      emptyState.replaceChildren();
      if (empty) emptyState.appendChild(empty);
      emptyState.hidden = !empty;
      results.hidden = options.length === 0;
      search.setAttribute('aria-expanded', String(!results.hidden));
      activeIndex = -1;
      highlight(options.findIndex(option => option.getAttribute('data-recued-recipe-outline-step') === step));
      results.scrollTop = scroll;
    };
    dialog.append(heading, searchRow, results, emptyState);
    refresh();
    showRecipePicker(dialog, search, 'find-step',
      () => findStepBtn?.hidden === false ? findStepBtn : outlineFocusTarget(), refresh);
  };

  const openReferencePicker = (
    key: string, label: string, references: () => ReferenceGroup[], chooseReference: (value: string) => void,
  ): void => {
    if (disposed || pickerDialog || !desktopLayout?.matches) return;
    const groups = references();
    const dialog = doc.createElement('dialog');
    dialog.className = 'recipe-editor-picker-dialog';
    dialog.setAttribute('aria-label', `Choose a reference for ${label}`);
    const heading = doc.createElement('header');
    appendText(doc, heading, 'h2', 'Choose a reference');
    heading.appendChild(makeButton(doc, 'Cancel', 'secondary', 'sm', () => dismissRecipePicker(dialog)));

    const results = doc.createElement('div');
    results.className = 'recipe-editor-picker-results recipe-editor-reference-results';
    const status = doc.createElement('p');
    status.className = 'recipe-editor-hint';
    status.setAttribute('role', 'status');
    const paint = (value: string): void => {
      const query = value.trim().toLowerCase();
      const exactOptions: HTMLButtonElement[] = [];
      const partialOptions: HTMLButtonElement[] = [];
      const sections: HTMLElement[] = [];
      for (const group of groups) {
        const groupOptions: HTMLButtonElement[] = [];
        for (const choice of group.choices) {
          const name = choice.label.toLowerCase();
          const token = choice.value.toLowerCase();
          if (!name.includes(query) && !token.includes(query)) continue;
          const option = makeButton(doc, choice.label, 'secondary', 'sm', () => {
            if (pickerDialog?.element !== dialog || !dialog.open) return;
            if (!renderedReferencePickers.has(key)) {
              dismissRecipePicker(dialog);
              return;
            }
            closeRecipePicker();
            chooseReference(choice.value);
          });
          option.setAttribute('aria-selected', 'false');
          if (query && (name === query || token === query)) {
            option.classList.add('recipe-editor-reference-exact');
            option.setAttribute('aria-label', `${choice.label}, ${group.label}`);
            appendText(doc, option, 'span', group.label).className = 'recipe-editor-reference-source';
            exactOptions.push(option);
          } else {
            groupOptions.push(option);
          }
        }
        if (!groupOptions.length) continue;
        const section = doc.createElement('div');
        section.className = 'recipe-editor-reference-choices';
        section.setAttribute('role', 'group');
        section.setAttribute('aria-label', group.label);
        appendText(doc, section, 'h3', group.label).setAttribute('aria-hidden', 'true');
        section.append(...groupOptions);
        sections.push(section);
        partialOptions.push(...groupOptions);
      }
      results.replaceChildren(...exactOptions, ...sections);
      const options = [...exactOptions, ...partialOptions];
      navigation.setOptions(options, exactOptions.length === 1 ? exactOptions[0] : undefined);
      const matches = options.length;
      status.textContent = query ? (matches ? plural(matches, 'matching reference') : 'No matching references.') : '';
    };

    const search = makeTextInput(doc, '', 'reference_search', paint);
    search.setAttribute('aria-label', 'Search references');
    const navigation = attachPickerNavigation(search, results, 'Matching references');
    const searchRow = doc.createElement('div');
    searchRow.className = 'recipe-editor-picker-search';
    searchRow.append(search, status);
    dialog.append(heading, searchRow, results);
    paint('');
    showRecipePicker(dialog, search, 'reference', () => {
      const controls = renderedReferencePickers.get(key);
      return desktopLayout?.matches ? controls?.trigger : controls?.select;
    });
  };

  const positionLabel = (index: number, id: string): string =>
    index < 0 ? 'At end' : `After ${index + 1} · ${id}`;

  const createStepPositionPicker = ({
    edgeLabel, listLabel, searchLabel, searchKey, initialAfter, movingStep, onSelectionChange,
  }: {
    edgeLabel: string;
    listLabel: string;
    searchLabel: string;
    searchKey: string;
    initialAfter: string;
    movingStep?: string;
    onSelectionChange: (afterId: string | null) => void;
  }) => {
    const results = doc.createElement('div');
    results.className = 'recipe-editor-picker-results recipe-editor-step-positions';
    const status = doc.createElement('p');
    status.className = 'recipe-editor-hint';
    status.setAttribute('role', 'status');
    const edge = { id: '', label: edgeLabel };
    let selectedAfter: string | null = initialAfter;

    const paint = (value: string): void => {
      const query = value.trim().toLowerCase();
      const matches: { id: string; label: string }[] = [];
      for (const [index, step] of state.recipe.steps.entries()) {
        if (step.id === movingStep || !stepSearchText(step).includes(query)) continue;
        matches.push({ id: step.id, label: positionLabel(index, step.id) });
      }
      const exact = matches.findIndex(match => match.id.toLowerCase() === query);
      if (exact > 0) matches.unshift(...matches.splice(exact, 1));

      const choices = query ? [...matches, edge] : [edge, ...matches];
      if (movingStep !== undefined && selectedAfter !== null && !choices.some(choice => choice.id === selectedAfter)) {
        selectedAfter = null;
        onSelectionChange(null);
      }
      const options = choices.map(({ id, label }, index) => {
        const option = makeButton(doc, label, 'secondary', 'sm', () => {
          search.focus({ preventScroll: true });
          if (id && !state.recipe.steps.some(step => step.id === id)) {
            paint(search.value);
            return;
          }
          navigation.highlight(index);
          selectedAfter = id;
          results.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
          option.setAttribute('aria-selected', 'true');
          onSelectionChange(id);
        });
        option.setAttribute('aria-selected', String(id === selectedAfter));
        return option;
      });
      results.replaceChildren(...options);
      // A search with no matches still offers the edge as an explicit choice.
      navigation.setOptions(options, query && !matches.length ? undefined : options[0]);
      status.textContent = query ? (matches.length ? plural(matches.length, 'matching step') : 'No matching steps.') : '';
    };

    const search = makeTextInput(doc, '', searchKey, paint);
    search.type = 'search';
    search.placeholder = 'Step ID or operation';
    search.setAttribute('aria-label', searchLabel);
    const navigation = attachPickerNavigation(search, results, listLabel);
    paint('');
    return { search, results, status, get selectedAfter() { return selectedAfter; } };
  };

  const openStepMoveDialog = (stepId: string): void => {
    if (disposed || pickerDialog || !desktopLayout?.matches) return;
    const steps = state.recipe.steps;
    const index = steps.findIndex(step => step.id === stepId);
    if (index < 0 || steps.length < 2) return;

    const dialog = doc.createElement('dialog');
    dialog.className = 'recipe-editor-picker-dialog';
    dialog.setAttribute('aria-label', `Move step ${stepId}`);
    const heading = doc.createElement('header');
    appendText(doc, heading, 'h2', `Move step ${stepId}`);
    const currentAfter = steps[index - 1]?.id ?? '';

    const actions = doc.createElement('div');
    actions.className = 'recipe-editor-step-position-actions';
    const cancel = makeButton(doc, 'Cancel', 'secondary', 'sm', () => dismissRecipePicker(dialog));
    const confirm = makeButton(doc, 'Move', 'primary', 'sm', () => {
      const afterId = positionPicker.selectedAfter;
      if (pickerDialog?.element !== dialog || !dialog.open || afterId === null) return;
      const fresh = state.recipe.steps;
      const from = fresh.findIndex(step => step.id === stepId);
      // Measure the destination in the list with the moved step removed.
      const after = afterId ? fresh.filter(step => step.id !== stepId).findIndex(step => step.id === afterId) : -1;
      if (afterId && after < 0) {
        dismissRecipePicker(dialog);
        return;
      }
      const reordered = reorderSteps(fresh, from, after + 1);
      if (reordered === fresh) {
        dismissRecipePicker(dialog);
        return;
      }

      closeRecipePicker();
      mutateAndRerender({ ...state.recipe, steps: reordered });
      const summary = renderedStepFocusTargets.get(stepId)?.summary;
      if (summary?.isConnected) {
        summary.focus({ preventScroll: true });
        const toolbar = summary.closest('.recipe-editor-section--steps')
          ?.querySelector<HTMLElement>(`:scope > [${RECIPE_STEPS_TOOLBAR_PINNED_ATTR}]`);
        const clearance = toolbar ? toolbar.offsetHeight + RECIPE_STEPS_TOOLBAR_GAP : 0;
        scrollBelowRecipeEditorTopbar(topbarEl, summary, 'start', clearance);
      }
    });
    confirm.disabled = true;
    const positionPicker = createStepPositionPicker({
      edgeLabel: 'At start',
      listLabel: 'Step destinations',
      searchLabel: 'Find a destination',
      searchKey: 'move_step_search',
      initialAfter: currentAfter,
      movingStep: stepId,
      onSelectionChange: afterId => { confirm.disabled = afterId === null || afterId === currentAfter; },
    });
    const { search, status, results } = positionPicker;
    const searchRow = doc.createElement('div');
    searchRow.className = 'recipe-editor-picker-search';
    searchRow.append(search, status);
    actions.append(cancel, confirm);
    heading.appendChild(actions);
    dialog.append(heading, searchRow, results);

    showRecipePicker(dialog, search, 'move', () => {
      const targets = renderedStepFocusTargets.get(stepId);
      return targets?.moveTo?.hidden === false ? targets.moveTo : targets?.summary;
    });
  };

  const revealStepControl = (section: Element | null, anchor: HTMLElement, focusTarget = anchor): void => {
    const view = doc.defaultView;
    if (!section || !view || !anchor.scrollIntoView) return;

    const pinnedToolbar = section.querySelector<HTMLElement>(`:scope > [${RECIPE_STEPS_TOOLBAR_PINNED_ATTR}]`);
    const toolbar = pinnedToolbar?.contains(focusTarget) ? undefined : pinnedToolbar;
    const scrollport = section.closest('[data-recued-webclient-content]') ?? doc.scrollingElement;
    const viewport = scrollport?.getBoundingClientRect();
    const visibleTop = () => Math.max(
      viewport?.top ?? 0,
      topbarEl?.getBoundingClientRect().bottom ?? 0,
      toolbar?.getBoundingClientRect().bottom ?? 0,
    );
    const visibleBottom = Math.min(view.innerHeight, viewport?.bottom ?? view.innerHeight);
    const bounds = focusTarget.getBoundingClientRect();
    if (bounds.top >= visibleTop() && bounds.bottom <= visibleBottom) return;

    const clearance = toolbar ? toolbar.offsetHeight + RECIPE_STEPS_TOOLBAR_GAP : 0;
    scrollBelowRecipeEditorTopbar(topbarEl, anchor, 'start', clearance);
    if (focusTarget === anchor || !scrollport) return;

    // A wrapped summary can leave its focused control below a short viewport.
    const focused = focusTarget.getBoundingClientRect();
    const overflow = focused.bottom - visibleBottom;
    if (overflow > 0) {
      const roomAbove = Math.max(0, focused.top - visibleTop());
      // Round up so WebKit's scroll rounding does not leave the control clipped.
      scrollport.scrollTop += Math.min(roomAbove, Math.ceil(overflow) + 1);
    }
  };

  // ────────────────────────────────────────────────────────────
  // One step card
  // ────────────────────────────────────────────────────────────
  const renderStepCard = (
    step: RecipeStep,
    listKey: 'trigger_steps' | 'prefetch_steps' | 'steps',
    index: number,
    listLength: number,
  ): HTMLElement => {
    const kind = detectStepKind(step);
    const card = doc.createElement('details');
    card.className = 'recipe-editor-step-card';
    card.setAttribute(RECIPE_EDITOR_ROW_ATTR, step.id);
    card.setAttribute('data-recued-recipe-editor-step-list', listKey);
    card.setAttribute('data-step-kind', kind);
    card.setAttribute('aria-label', `Step ${step.id}`);
    // Open unless the user collapsed this card — the summary (kind + id +
    // discriminator) is the collapsed overview, and the choice survives
    // rerenders via state.collapsed keyed on the step id.
    if (!state.collapsed.has(step.id)) card.setAttribute('open', '');
    card.addEventListener('toggle', () => {
      if (card.isConnected === false) return;
      if ((card as unknown as { open?: boolean }).open === true) {
        state.collapsed.delete(step.id);
      } else {
        state.collapsed.add(step.id);
      }
      // Manual toggles update both toolbar actions in place.
      syncStepCollapseLabels();
    });

    const summary = doc.createElement('summary');
    summary.className = 'recipe-editor-step-summary';

    const kindPill = doc.createElement('span');
    kindPill.className = 'recipe-editor-kind-pill';
    kindPill.textContent = KIND_PILL_LABEL[kind];
    summary.appendChild(kindPill);

    // Editable step id — rename rewrites refs everywhere on commit.
    const idWrap = doc.createElement('div');
    idWrap.className = 'recipe-editor-step-id';
    const idInput = doc.createElement('input');
    idInput.type = 'text';
    idInput.value = step.id;
    // Provide an intrinsic width on browsers without field-sizing.
    idInput.size = Math.max(1, step.id.length);
    idInput.setAttribute('data-recued-recipe-deferred-value', step.id);
    idInput.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'step_id');
    idInput.setAttribute('aria-label', `Step id (${step.id})`);
    let renameFocusTarget: 'self' | 'previous' | 'next' = 'self';
    const commitRename = (): void => {
      const proposed = idInput.value;
      if (proposed === step.id) return;
      const others = allStepIds(state.recipe).filter((id) => id !== step.id);
      const verdict = validateStepIdRename(others, step.id, proposed);
      if (!verdict.ok) {
        state.status = verdict.error;
        state.saveStage = 'error';
        idInput.value = step.id; // revert
        pendingRenamedStepFocus = { stepId: step.id, target: 'self' };
        rerender();
        return;
      }
      // Carry per-card UI state (collapse / revealed conditions) across the
      // rename — both sets are keyed on the step id.
      for (const [key, draft] of Object.entries(fieldDrafts)) {
        const [owner, field] = JSON.parse(key) as [string, string];
        if (owner === step.id) { delete fieldDrafts[key]; fieldDrafts[JSON.stringify([proposed, field])] = draft; }
      }
      if (state.collapsed.delete(step.id)) state.collapsed.add(proposed);
      for (const field of CONDITION_FIELDS) {
        if (state.openConditions.delete(`${step.id}:${field}`)) {
          state.openConditions.add(`${proposed}:${field}`);
        }
      }
      if (sampleResultReturn?.stepId === step.id) sampleResultReturn.stepId = proposed;
      pendingRenamedStepFocus = { stepId: proposed, target: renameFocusTarget };
      mutateAndRerender(renameStepIdInRecipe(state.recipe, step.id, proposed));
    };
    idInput.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') {
        renameFocusTarget = event.shiftKey ? 'previous' : 'next';
      }
    });
    idInput.addEventListener('change', commitRename);
    idWrap.appendChild(idInput);
    if (sampleResultReturn?.stepId === step.id) {
      attachSampleResultReturn(idInput);
    }

    const disc = doc.createElement('span');
    disc.className = 'recipe-editor-step-disc';
    disc.textContent = getStepDiscriminator(step);
    const identity = doc.createElement('div');
    identity.className = 'recipe-editor-step-identity';
    identity.appendChild(idWrap);
    identity.appendChild(disc);
    summary.appendChild(identity);

    // Reorder — step order IS execution order, so every card can move. The
    // handler re-reads the CURRENT list at click time: focused field edits
    // replace state.recipe without a rerender (markDirty path), so the
    // render-time list/index — fine for the disabled cues below — would
    // silently revert those edits if committed.
    const moveTo = (offset: number): boolean => {
      const fresh = state.recipe[listKey] as Array<{ id: string }>;
      const from = fresh.findIndex((s) => s.id === step.id);
      if (from < 0) return false;
      const nextList = reorderSteps(fresh, from, from + offset);
      if (nextList === fresh) return false;
      mutateAndRerender({
        ...state.recipe,
        [listKey]: nextList,
      } as RecipeDefinition);
      return true;
    };
    const requestMove = (
      action: 'move-up' | 'move-down',
      offset: number,
    ): void => {
      pendingStepActionFocus = { stepId: step.id, action };
      if (!moveTo(offset)) pendingStepActionFocus = null;
    };
    const moveUp = makeButton(
      doc,
      '↑',
      'secondary',
      'xs',
      () => requestMove('move-up', -1),
    );
    moveUp.setAttribute(RECIPE_EDITOR_MOVE_UP_ATTR, step.id);
    moveUp.setAttribute('aria-label', `Move step ${step.id} up`);
    moveUp.setAttribute('title', 'Move up');
    moveUp.disabled = index <= 0;

    const moveDown = makeButton(
      doc,
      '↓',
      'secondary',
      'xs',
      () => requestMove('move-down', 1),
    );
    moveDown.setAttribute(RECIPE_EDITOR_MOVE_DOWN_ATTR, step.id);
    moveDown.setAttribute('aria-label', `Move step ${step.id} down`);
    moveDown.setAttribute('title', 'Move down');
    moveDown.disabled = index >= listLength - 1;

    const remove = makeButton(doc, 'Remove', 'danger-text', 'xs', () => {
      const orderedBefore = allStepIds(state.recipe);
      const removedIndex = orderedBefore.indexOf(step.id);
      if (removedIndex < 0) return;
      const nextList = removeStepById(
        state.recipe[listKey] as Array<{ id: string }>,
        step.id,
      );
      const nextRecipe = {
        ...state.recipe,
        [listKey]: nextList,
      } as RecipeDefinition;
      const orderedAfter = allStepIds(nextRecipe);
      pendingRemovedStepFocus = {
        stepId: orderedAfter[Math.min(removedIndex, orderedAfter.length - 1)] ?? null,
      };
      // Prune the removed id's UI state — generateStepId reuses freed ids, so
      // a stale entry would make a later fresh step render collapsed (or with
      // a pre-revealed condition builder).
      state.collapsed.delete(step.id);
      for (const key of Object.keys(fieldDrafts)) {
        if ((JSON.parse(key) as string[])[0] === step.id) delete fieldDrafts[key];
      }
      for (const field of CONDITION_FIELDS) {
        state.openConditions.delete(`${step.id}:${field}`);
      }
      mutateAndRerender(nextRecipe);
    });
    remove.setAttribute(RECIPE_EDITOR_REMOVE_ATTR, step.id);
    remove.setAttribute('aria-label', `Remove step ${step.id}`);
    remove.setAttribute('title', `Remove ${step.id}`);

    const actions = doc.createElement('div');
    actions.className = 'recipe-editor-step-actions';
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', `Step ${step.id} actions`);
    actions.appendChild(moveUp);
    actions.appendChild(moveDown);
    let moveToButton: HTMLButtonElement | undefined;
    if (listKey === 'steps' && listLength > 1) {
      moveToButton = makeButton(doc, 'Move…', 'secondary', 'xs', () => openStepMoveDialog(step.id));
      moveToButton.setAttribute(RECIPE_EDITOR_MOVE_TO_ATTR, '');
      moveToButton.setAttribute('aria-label', `Move to position for step ${step.id}`);
      moveToButton.setAttribute('aria-haspopup', 'dialog');
      moveToButton.setAttribute('title', 'Move to…');
      moveToButton.hidden = desktopLayout?.matches !== true;
      actions.appendChild(moveToButton);
    }
    const duplicate = makeButton(doc, 'Duplicate', 'secondary', 'xs', () => {
      const id = generateStepId(allStepIds(state.recipe), `${step.id}_copy`);
      const renamed = renameStepIdInRecipe(state.recipe, step.id, id);
      const copy = (renamed[listKey] as RecipeStep[]).find(candidate => candidate.id === id);
      if (!copy) return;
      const list = [...(state.recipe[listKey] as RecipeStep[])];
      list.splice(index + 1, 0, copy);
      for (const [key, draft] of Object.entries(fieldDrafts)) {
        const [owner, field] = JSON.parse(key) as [string, string];
        if (owner === step.id) fieldDrafts[JSON.stringify([id, field])] = { ...draft };
      }
      pendingAddedStepFocusId = id;
      mutateAndRerender({ ...state.recipe, [listKey]: list } as RecipeDefinition);
      revealStep(id, listKey === 'steps');
    });
    duplicate.setAttribute('aria-label', `Duplicate step ${step.id}`);
    duplicate.setAttribute('data-recued-recipe-duplicate', step.id);
    actions.appendChild(duplicate);
    actions.appendChild(remove);
    summary.appendChild(actions);

    renderedStepFocusTargets.set(step.id, {
      summary,
      idInput,
      moveUp,
      moveDown,
      moveTo: moveToButton,
      remove,
    });

    card.appendChild(summary);

    const body = doc.createElement('div');
    body.className = 'recipe-editor-step-body';

    const grid = doc.createElement('div');
    grid.className = 'recipe-editor-field-grid';

    let operation: ReturnType<typeof renderOpBody> | undefined;
    if (kind === 'transform') renderTransformBody(step, listKey, grid);
    else if (kind === 'ingredient') renderIngredientBody(step, listKey, grid);
    else if (kind === 'guard') renderGuardBody(step, listKey, grid);
    else operation = renderOpBody(step, listKey, grid);

    body.appendChild(grid);

    // Conditions — every kind (incl. op-steps, which extend BaseStep) carries
    // skip_when / fail_on / stop_when, but most steps set none. Render a builder
    // only for a field with a value (or one the user revealed); the rest stay
    // behind "+ Skip when" / "+ Fail on" / "+ Stop when" so an unconditioned
    // card stays short.
    const condControls = doc.createElement('div');
    condControls.className = 'recipe-editor-cond-controls';
    const condLabel = doc.createElement('span');
    condLabel.className = 'recipe-editor-subsection-label';
    condLabel.textContent = 'Conditions';
    condControls.appendChild(condLabel);

    const condGrid = doc.createElement('div');
    condGrid.className = 'recipe-editor-field-grid';
    let builtAny = false;
    for (const field of CONDITION_FIELDS) {
      const value = (step as Record<string, unknown>)[field];
      const revealed = state.openConditions.has(`${step.id}:${field}`);
      if (conditionFieldString(value) !== '' || revealed) {
        renderConditionField(step, listKey, field, condGrid);
        builtAny = true;
      } else if (field !== 'stop_when' || listKey === 'steps') {
        // `stop_when` works on a step in `steps` only (the validator refuses it on
        // prefetch and trigger steps), so it is not OFFERED there. One already
        // set still shows above, where the refusal can be seen and fixed.
        const reveal = makeButton(
          doc,
          `+ ${CONDITION_LABELS[field]}`,
          'secondary',
          'xs',
          () => {
            const conditionKey = `${step.id}:${field}`;
            state.openConditions.add(conditionKey);
            pendingConditionFocus = { conditionKey, part: 'field' };
            rerender();
          },
        );
        reveal.setAttribute(RECIPE_EDITOR_COND_ADD_ATTR, `${step.id}:${field}`);
        reveal.setAttribute(
          'aria-label',
          `Add ${CONDITION_LABELS[field]} condition for step ${step.id}`,
        );
        condControls.appendChild(reveal);
      }
    }
    if (operation) {
      const conditions = doc.createElement('div');
      conditions.className = 'recipe-editor-op-conditions';
      condControls.className += ' span-full';
      conditions.appendChild(condControls);
      if (builtAny) {
        condGrid.className += ' span-full';
        conditions.appendChild(condGrid);
      }
      grid.appendChild(conditions);
      renderedOpConditions.set(grid, { ...operation, conditions, controls: condControls });
      opConditionsResize?.observe(grid);
    } else {
      body.appendChild(condControls);
      if (builtAny) body.appendChild(condGrid);
    }

    const back = stepComparisonReturn;
    if (back?.change.step_id === step.id && workingStepLists[back.change.phase] === listKey && back.button.parentElement) {
      body.prepend(back.button);
    }
    card.appendChild(body);
    return card;
  };

  // ────────────────────────────────────────────────────────────
  // A steps section (Prefetch or Steps)
  // ────────────────────────────────────────────────────────────
  /** Bulk and individual toggles share the collapsed step state. */
  let collapseAllBtn: HTMLButtonElement | undefined;
  let collapsePrefetchBtn: HTMLButtonElement | undefined;
  let pendingStepActionFocus: {
    stepId: string;
    action: 'move-up' | 'move-down';
  } | null = null;
  let pendingAddedStepFocusId: string | null = null;
  let pendingRemovedStepFocus: { stepId: string | null } | null = null;
  let pendingRenamedStepFocus: {
    stepId: string;
    target: 'self' | 'previous' | 'next';
  } | null = null;
  let pendingConditionFocus: {
    conditionKey: string;
    part: 'field' | 'operator';
  } | null = null;
  let pendingAddedOpArgFocus: { stepId: string; argName: string } | null = null;
  let pendingRemovedOpArgFocus: {
    stepId: string;
    argName: string | null;
  } | null = null;
  let addStepBtn: HTMLButtonElement | undefined;
  let addStepShortcut: HTMLButtonElement | undefined;
  let addStepPositionTrigger: HTMLButtonElement | undefined;
  let renderedStepFocusTargets = new Map<string, {
    summary: HTMLElement;
    idInput: HTMLInputElement;
    moveUp: HTMLButtonElement;
    moveDown: HTMLButtonElement;
    moveTo?: HTMLButtonElement;
    remove: HTMLButtonElement;
  }>();
  let renderedConditionFocusTargets = new Map<string, {
    field: HTMLInputElement;
    operator: HTMLSelectElement;
  }>();
  let renderedOpArgFocusTargets = new Map<string, HTMLElement>();
  let renderedOpArgDraftTargets = new Map<string, HTMLInputElement>();
  const renderedOpArgForms: Array<{
    header: HTMLElement;
    afterArguments: HTMLElement;
    form: HTMLElement;
    input: HTMLInputElement;
  }> = [];
  const renderedOpConditions = new Map<Element, {
    argumentsGroup: HTMLElement;
    conditions: HTMLElement;
    controls: HTMLElement;
    hasConnection: boolean;
  }>();
  const placeOpConditions = (grid: Element, width: number): void => {
    const layout = renderedOpConditions.get(grid);
    if (!layout) return;
    const { argumentsGroup, conditions, controls, hasConnection } = layout;
    const beforeArgs = desktopLayout?.matches === true && width >= RECIPE_EDITOR_OP_CONDITIONS_MIN_WIDTH;
    if ((conditions.nextElementSibling === argumentsGroup) === beforeArgs) return;

    const focused = doc.activeElement as HTMLElement | null;
    // Move the sibling of a focused group so a deferred edit keeps its focus.
    if (focused && conditions.contains(focused)) {
      if (beforeArgs) conditions.after(argumentsGroup);
      else conditions.before(argumentsGroup);
    } else if (beforeArgs) argumentsGroup.before(conditions);
    else argumentsGroup.after(conditions);
    controls.classList.toggle('span-full', !beforeArgs || hasConnection);
    if (focused && (conditions.contains(focused) || argumentsGroup.contains(focused))) {
      scrollBelowRecipeEditorTopbar(topbarEl, focused, 'nearest');
      stepsToolbarLayout?.revealFocused();
    }
  };
  const syncOpConditions = (): void => {
    const widths = Array.from(renderedOpConditions.keys(), grid =>
      [grid, desktopLayout?.matches ? grid.getBoundingClientRect().width : 0] as const);
    for (const [grid, width] of widths) placeOpConditions(grid, width);
  };
  let opConditionsFrame: number | undefined;
  const opConditionsResize = desktopLayout && typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
      // Reordering the groups can change the grid height.
      opConditionsFrame ??= doc.defaultView?.requestAnimationFrame(() => {
        opConditionsFrame = undefined;
        syncOpConditions();
      });
    })
    : undefined;
  const stopOpConditionsLayout = (): void => {
    opConditionsResize?.disconnect();
    if (opConditionsFrame !== undefined) {
      doc.defaultView?.cancelAnimationFrame(opConditionsFrame);
      opConditionsFrame = undefined;
    }
    renderedOpConditions.clear();
  };
  let pendingTriggerFocus: { index: number | null } | null = null;
  let renderedTriggerFocusTargets = new Map<number, HTMLElement>();
  let triggerAddFocusTarget: HTMLElement | undefined;
  let placeTriggerAddForm: (() => void) | undefined;
  const triggerAddResize = desktopLayout && typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => placeTriggerAddForm?.())
    : undefined;

  const focusTriggerControl = (target: HTMLElement): void => {
    target.focus({ preventScroll: true });
    if (desktopLayout?.matches === true) scrollBelowRecipeEditorTopbar(topbarEl, target, 'nearest');
    else target.scrollIntoView?.({ block: 'nearest' });
  };

  const prefetchStepIds = (): string[] =>
    (state.recipe.prefetch_steps ?? []).map((step) => step.id);
  const everyCardCollapsed = (ids: readonly string[]): boolean =>
    ids.length > 0 && ids.every((id) => state.collapsed.has(id));

  const syncStepCollapseLabels = (): void => {
    if (collapseAllBtn !== undefined) {
      collapseAllBtn.textContent = everyCardCollapsed(allStepIds(state.recipe))
        ? 'Expand all' : 'Collapse all';
    }
    if (collapsePrefetchBtn !== undefined) {
      collapsePrefetchBtn.textContent = everyCardCollapsed(prefetchStepIds())
        ? 'Expand prefetch' : 'Collapse prefetch';
    }
  };

  const buildCollapseAllControl = (): HTMLElement | undefined => {
    if (allStepIds(state.recipe).length === 0) {
      collapseAllBtn = undefined;
      return undefined;
    }
    const toggle = makeButton(doc, '', 'secondary', 'xs', () => {
      const toolbarSelector = `[${RECIPE_STEPS_TOOLBAR_PINNED_ATTR}]`;
      const toolbar = toggle.closest?.<HTMLElement>(toolbarSelector);
      let anchorId: string | null = null;
      if (toolbar && doc.defaultView) {
        const scrollport = toolbar.closest('[data-recued-webclient-content]') ?? doc.scrollingElement;
        const viewportBottom = Math.min(doc.defaultView.innerHeight, scrollport?.getBoundingClientRect().bottom ?? Infinity);
        const readingTop = Math.max(toolbar.getBoundingClientRect().bottom, topbarEl?.getBoundingClientRect().bottom ?? 0) + 4;
        if (readingTop < viewportBottom) {
          const cards = toolbar.parentElement?.querySelectorAll<HTMLElement>(`:scope > [${RECIPE_EDITOR_ROW_ATTR}]`);
          const visibleCard = Array.from(cards ?? []).find(card => {
            const bounds = card.getBoundingClientRect();
            return bounds.bottom > readingTop && bounds.top < viewportBottom;
          });
          anchorId = visibleCard?.getAttribute(RECIPE_EDITOR_ROW_ATTR) ?? null;
        }
      }
      const ids = allStepIds(state.recipe);
      if (everyCardCollapsed(ids)) {
        state.collapsed.clear();
      } else {
        for (const id of ids) state.collapsed.add(id);
      }
      rerender();

      // The cards changed height, so restore the visible step by identity.
      if (anchorId === null) return;
      const summary = renderedStepFocusTargets.get(anchorId)?.summary;
      if (summary) {
        const nextToolbar = collapseAllBtn?.closest<HTMLElement>(toolbarSelector);
        const clearance = nextToolbar ? nextToolbar.offsetHeight + RECIPE_STEPS_TOOLBAR_GAP : 0;
        scrollBelowRecipeEditorTopbar(topbarEl, summary, 'start', clearance);
      }
    });
    toggle.setAttribute(RECIPE_EDITOR_COLLAPSE_ALL_ATTR, '');
    collapseAllBtn = toggle;
    return toggle;
  };

  const buildCollapsePrefetchControl = (section: HTMLElement): HTMLButtonElement | undefined => {
    if ((state.recipe.prefetch_steps?.length ?? 0) < 2) return undefined;
    const toggle = makeButton(doc, '', 'secondary', 'xs', () => {
      const ids = prefetchStepIds();
      const expand = everyCardCollapsed(ids);
      for (const id of ids) {
        if (expand) state.collapsed.delete(id);
        else state.collapsed.add(id);
      }
      // Keep the heading and focus anchored while the cards change height.
      const cards = section.querySelectorAll<HTMLDetailsElement>(`:scope > [${RECIPE_EDITOR_ROW_ATTR}]`);
      for (const card of cards) card.open = expand;
      syncStepCollapseLabels();
    });
    toggle.hidden = desktopLayout?.matches !== true;
    return toggle;
  };

  const renderStepsSection = (
    host2: HTMLElement,
    title: string,
    listKey: 'trigger_steps' | 'prefetch_steps' | 'steps',
    controls: ReadonlyArray<HTMLElement | undefined>,
  ): { section: HTMLElement; toolbar: HTMLElement } => {
    const list = state.recipe[listKey] ?? [];
    const section = doc.createElement('section');
    section.className = 'recipe-editor-section';
    if (listKey === 'steps') {
      section.className += ' recipe-editor-section--steps';
    } else if (listKey === 'trigger_steps') {
      section.className += ' recipe-editor-section--trigger-steps';
    }

    const header = doc.createElement('div');
    header.className = 'recipe-editor-section-header';
    appendText(doc, header, 'h2', title);
    const meta = appendText(doc, header, 'span', plural(list.length, 'step'));
    meta.className = 'recipe-editor-section-meta';
    for (const control of controls) {
      if (control !== undefined) header.appendChild(control);
    }
    section.appendChild(header);

    if (list.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'recipe-editor-empty';
      appendText(doc, empty, 'strong', 'No steps yet');
      appendText(
        doc,
        empty,
        'span',
        'Pick a kind above and press Add step to start.',
      );
      section.appendChild(empty);
    } else {
      // `renderStepCard` discriminates kind itself (op-steps render read-only),
      // so prefetch op-steps and sequential steps both route through it.
      for (const [index, step] of list.entries()) {
        section.appendChild(
          renderStepCard(step as unknown as RecipeStep, listKey, index, list.length),
        );
      }
    }

    host2.appendChild(section);
    return { section, toolbar: header };
  };

  // ────────────────────────────────────────────────────────────
  // Add-step control (transform / ingredient / guard / op)
  // ────────────────────────────────────────────────────────────
  const revealStep = (id: string, insertedInSteps = false): void => {
    // A tall card can scroll its focused ID under the sticky header on short desktops.
    const summary = insertedInSteps && shortDesktopLayout?.matches
      ? renderedStepFocusTargets.get(id)?.summary
      : undefined;
    if (summary?.scrollIntoView) {
      scrollBelowRecipeEditorTopbar(topbarEl, summary, 'start');
      return;
    }
    const card = host.querySelector?.(`[${RECIPE_EDITOR_ROW_ATTR}="${id}"]`) as
      | { scrollIntoView?: (opts?: unknown) => void }
      | null
      | undefined;
    card?.scrollIntoView?.({ block: 'nearest' });
  };

  type AddStepDraft = {
    kind: AddStepKind;
    name: string;
    // An empty ID is an explicit choice of At end.
    afterStepId?: string;
  };
  const createAddStepDraft = (): AddStepDraft => ({ kind: 'transform', name: DEFAULT_ADD_TRANSFORM });
  let stepsAddDraft = createAddStepDraft();

  const visibleFocusedStep = (): { card: HTMLElement; top: number } | undefined => {
    const card = lastFocusedStepCard;
    const view = doc.defaultView;
    if (!card?.isConnected || !view) return undefined;

    const scrollport = card.closest('[data-recued-webclient-content]') ?? doc.scrollingElement;
    const viewport = scrollport?.getBoundingClientRect();
    const toolbar = card.parentElement?.querySelector<HTMLElement>(`:scope > [${RECIPE_STEPS_TOOLBAR_PINNED_ATTR}]`);
    const top = Math.max(
      viewport?.top ?? 0,
      topbarEl?.getBoundingClientRect().bottom ?? 0,
      toolbar?.getBoundingClientRect().bottom ?? 0,
    );
    const bottom = Math.min(view.innerHeight, viewport?.bottom ?? view.innerHeight);
    const bounds = card.getBoundingClientRect();
    if (top >= bottom || bounds.bottom <= top || bounds.top >= bottom) return undefined;
    return { card, top };
  };

  const visibleStepForAdd = (): string | undefined =>
    visibleFocusedStep()?.card.getAttribute(RECIPE_EDITOR_ROW_ATTR) ?? undefined;

  const openAddStepPositionDialog = (
    draft: AddStepDraft,
    trigger: HTMLButtonElement,
    updatePosition: () => void,
    formDialog?: HTMLDialogElement,
  ): void => {
    if (disposed || !desktopLayout?.matches || !state.recipe.steps.length) return;
    if (formDialog ? pickerDialog?.element !== formDialog || !formDialog.open : pickerDialog !== undefined) return;
    const dialog = formDialog ?? doc.createElement('dialog');
    if (!formDialog) dialog.className = 'recipe-editor-picker-dialog';
    const form = formDialog ? Array.from(formDialog.childNodes) : [];
    const finish = (): void => {
      if (!formDialog) {
        dismissRecipePicker(dialog);
        return;
      }
      dialog.removeEventListener('cancel', backToForm);
      dialog.replaceChildren(...form);
      dialog.setAttribute('aria-label', 'Add step');
      trigger.focus({ preventScroll: true });
    };
    const backToForm = (event: Event): void => {
      event.preventDefault();
      finish();
    };
    dialog.setAttribute('aria-label', 'Choose step position');
    const heading = doc.createElement('header');
    appendText(doc, heading, 'h2', 'Choose step position');
    heading.appendChild(makeButton(doc, formDialog ? 'Back' : 'Cancel', 'secondary', 'sm', finish));

    const { search, status, results } = createStepPositionPicker({
      edgeLabel: 'At end',
      listLabel: 'Positions',
      searchLabel: 'Find a position',
      searchKey: 'add_position_search',
      initialAfter: draft.afterStepId ?? '',
      onSelectionChange: afterId => {
        if (afterId === null || pickerDialog?.element !== dialog || !dialog.open) return;
        draft.afterStepId = afterId;
        updatePosition();
        finish();
      },
    });
    dialog.replaceChildren(heading, search, status, results);
    if (formDialog) {
      search.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.isComposing) return;
        event.stopPropagation();
        backToForm(event);
      });
      dialog.addEventListener('cancel', backToForm);
      search.focus({ preventScroll: true });
    } else {
      showRecipePicker(dialog, search, 'add-position', () => addStepPositionTrigger ?? addStepBtn);
    }
  };

  const buildAddStepControl = (
    listKey: 'trigger_steps' | 'prefetch_steps' | 'steps' = 'steps',
    dialog?: HTMLDialogElement,
  ): { element: HTMLElement; kind: HTMLSelectElement } => {
    const wrap = doc.createElement('div');
    wrap.className = 'recipe-editor-add recipe-editor-add--step';

    if (!dialog) {
      const copy = doc.createElement('div');
      copy.className = 'recipe-editor-add-copy';
      appendText(doc, copy, 'strong', 'Add a step');
      appendText(doc, copy, 'span', 'Steps run in order, from top to bottom.');
      wrap.appendChild(copy);
    }

    // A canceled dialog leaves the toolbar's draft available for later use.
    const toolbarDraft = listKey === 'steps' ? stepsAddDraft : createAddStepDraft();
    if (toolbarDraft.afterStepId && !state.recipe.steps.some(step => step.id === toolbarDraft.afterStepId)) {
      toolbarDraft.afterStepId = undefined;
    }
    const draft = dialog
      ? { ...toolbarDraft, afterStepId: toolbarDraft.afterStepId ?? visibleStepForAdd() }
      : toolbarDraft;

    const kindField = doc.createElement('div');
    kindField.className = 'recipe-editor-field';
    const kindLabel = doc.createElement('label');
    kindLabel.textContent = 'Kind';
    kindField.appendChild(kindLabel);
    const kindSelect = makeSelect(doc, draft.kind, ADD_STEP_KINDS, 'add_kind', (next) => {
      draft.kind = next as AddStepKind;
      draft.name = draft.kind === 'transform' ? DEFAULT_ADD_TRANSFORM : '';
      // Transform offers a known-name picker; the others a free text input.
      rebuildNameControl();
    });
    if (!dialog) kindSelect.setAttribute(listKey === 'steps' ? RECIPE_EDITOR_ADD_KIND_ATTR : 'data-recued-recipe-trigger-add-kind', '');
    kindSelect.setAttribute('aria-label', 'Step kind');
    kindField.appendChild(kindSelect);
    wrap.appendChild(kindField);

    const nameField = doc.createElement('div');
    nameField.className = 'recipe-editor-field';
    const nameLabel = doc.createElement('label');
    nameLabel.textContent = 'Name';
    nameField.appendChild(nameLabel);
    wrap.appendChild(nameField);

    const rebuildNameControl = (): void => {
      // Clear everything after the label (the prior name control).
      while (nameField.children.length > 1) {
        nameField.removeChild(nameField.children[nameField.children.length - 1]!);
      }
      if (draft.kind === 'transform') {
        const sel = makeSelect(doc, draft.name, TRANSFORM_NAMES, 'add_name', (next) => {
          draft.name = next;
        });
        if (!dialog) sel.setAttribute(listKey === 'steps' ? RECIPE_EDITOR_ADD_NAME_ATTR : 'data-recued-recipe-trigger-add-name', '');
        sel.setAttribute('aria-label', 'Step name');
        nameField.appendChild(sel);
      } else {
        const inp = makeTextInput(doc, draft.name, 'add_name', (next) => {
          draft.name = next;
        });
        if (!dialog) inp.setAttribute(listKey === 'steps' ? RECIPE_EDITOR_ADD_NAME_ATTR : 'data-recued-recipe-trigger-add-name', '');
        inp.setAttribute('aria-label', 'Step name');
        const placeholder =
          draft.kind === 'ingredient'
            ? 'ingredient-slug'
            : draft.kind === 'op'
              ? 'core.crm.deal.search'
              : 'condition';
        inp.setAttribute('placeholder', placeholder);
        nameField.appendChild(inp);
      }
    };
    rebuildNameControl();

    if (listKey === 'steps') {
      if (!dialog) addStepPositionTrigger = undefined;
      if (state.recipe.steps.length > 0) {
        const field = doc.createElement('div');
        field.className = 'recipe-editor-field recipe-editor-add-position';
        field.hidden = desktopLayout?.matches !== true;
        appendText(doc, field, 'label', 'Position');
        const trigger = makeButton(doc, '', 'secondary', 'sm', () => {
          openAddStepPositionDialog(draft, trigger, updatePosition, dialog);
        });
        trigger.className += ' recipe-editor-add-position-trigger';
        trigger.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'add_position');
        trigger.setAttribute('aria-haspopup', 'dialog');
        if (!dialog) addStepPositionTrigger = trigger;
        const caption = appendText(doc, trigger, 'span', '');
        const updatePosition = (): void => {
          const afterStepId = draft.afterStepId ?? '';
          const index = state.recipe.steps.findIndex(step => step.id === afterStepId);
          const label = positionLabel(index, afterStepId);
          caption.textContent = label;
          trigger.setAttribute('aria-label', `Step position, ${label}`);
          trigger.title = label;
        };
        updatePosition();
        field.appendChild(trigger);
        wrap.appendChild(field);
      }
    }

    const add = makeButton(doc, 'Add step', dialog ? 'primary' : 'secondary', 'sm', () => {
      if (dialog && (pickerDialog?.element !== dialog || !dialog.open)) return;
      const list = [...(state.recipe[listKey] ?? [])];
      const afterStepId = desktopLayout?.matches ? draft.afterStepId : '';
      const afterIndex = afterStepId ? list.findIndex(step => step.id === afterStepId) : list.length - 1;
      if (afterStepId && afterIndex < 0) return;

      const kind = draft.kind;
      const name = kind === 'op' ? draft.name.trim() : draft.name;
      let base: string = kind;
      if (kind === 'op') {
        // Seed the step id from the op's last segment (`deal.search` → `search`).
        base = name.split('.').pop() || kind;
      } else if (kind === 'transform') {
        base = name || kind;
      }
      const id = generateStepId(allStepIds(state.recipe), base);
      const step = kind === 'op' ? createBlankOpStep(name, id) : createBlankStep(kind, name, id);
      list.splice(afterIndex + 1, 0, step);
      pendingAddedStepFocusId = id;
      if (dialog) closeRecipePicker();
      if (listKey === 'steps') stepsAddDraft = createAddStepDraft();
      mutateAndRerender({ ...state.recipe, [listKey]: list });
      revealStep(id, listKey === 'steps');
    });
    if (!dialog) {
      add.setAttribute(listKey === 'steps' ? RECIPE_EDITOR_ADD_ATTR : 'data-recued-recipe-trigger-add', '');
      if (listKey === 'steps') addStepBtn = add;
    }
    wrap.appendChild(add);

    return { element: wrap, kind: kindSelect };
  };

  const revealAddStep = (): void => {
    const kind = host.querySelector<HTMLSelectElement>(`[${RECIPE_EDITOR_ADD_KIND_ATTR}]`);
    if (!kind) return;
    kind.focus({ preventScroll: true });
    const toolbar = kind.closest<HTMLElement>('.recipe-editor-section-header') ?? kind;
    scrollBelowRecipeEditorTopbar(topbarEl, toolbar, 'start');
    scrollBelowRecipeEditorTopbar(topbarEl, kind, 'nearest');
  };

  const openAddStep = (): void => {
    if (disposed || pickerDialog || addStepShortcut?.hidden !== false) return;
    if (!desktopLayout?.matches) return revealAddStep();
    const dialog = doc.createElement('dialog');
    dialog.className = 'recipe-editor-picker-dialog recipe-editor-add-step-dialog';
    dialog.setAttribute('aria-label', 'Add step');
    const heading = doc.createElement('header');
    appendText(doc, heading, 'h2', 'Add step');
    heading.appendChild(makeButton(doc, 'Cancel', 'secondary', 'sm', () => dismissRecipePicker(dialog)));
    const form = buildAddStepControl('steps', dialog);
    dialog.append(heading, form.element);
    showRecipeDialog(dialog, form.kind, 'add-step',
      () => addStepShortcut?.hidden === false ? addStepShortcut : addStepBtn);
  };

  // ────────────────────────────────────────────────────────────
  // Recipe-level event triggers
  // ────────────────────────────────────────────────────────────
  type ReaderListKey = 'prefetch_steps' | 'steps';
  interface FormResponseReaderMatch {
    listKey: ReaderListKey;
    index: number;
    id: string;
    boundToEvent: boolean;
  }

  const formResponseReaderMatches = (): FormResponseReaderMatch[] => {
    const matches: FormResponseReaderMatch[] = [];
    for (const listKey of ['prefetch_steps', 'steps'] as const) {
      for (const [index, step] of state.recipe[listKey].entries()) {
        if (step === null || typeof step !== 'object') continue;
        const candidate = step as unknown as {
          id?: unknown;
          op?: unknown;
          args?: unknown;
        };
        if (candidate.op !== FORM_RESPONSE_READER_OP || typeof candidate.id !== 'string') {
          continue;
        }
        const args = candidate.args !== null
          && typeof candidate.args === 'object'
          && !Array.isArray(candidate.args)
          ? candidate.args as Record<string, unknown>
          : undefined;
        matches.push({
          listKey,
          index,
          id: candidate.id,
          boundToEvent: args?.submission_id === FORM_RESPONSE_EVENT_RECORD_ID_REF,
        });
      }
    }
    return matches;
  };

  const bindFormResponseReader = (match: FormResponseReaderMatch): void => {
    const nextList = state.recipe[match.listKey].map((step, index) => {
      if (index !== match.index || step === null || typeof step !== 'object') return step;
      const current = step as unknown as Record<string, unknown>;
      const currentArgs = current.args !== null
        && typeof current.args === 'object'
        && !Array.isArray(current.args)
        ? current.args as Record<string, unknown>
        : {};
      return {
        ...current,
        args: {
          ...currentArgs,
          submission_id: FORM_RESPONSE_EVENT_RECORD_ID_REF,
        },
      };
    });
    pendingAddedStepFocusId = match.id;
    mutateAndRerender({
      ...state.recipe,
      [match.listKey]: nextList,
    } as RecipeDefinition);
    revealStep(match.id);
  };

  const addFormResponseReader = (): void => {
    const id = generateStepId(allStepIds(state.recipe), 'form_response');
    const reader: PrefetchOpStep = {
      id,
      op: FORM_RESPONSE_READER_OP,
      args: { submission_id: FORM_RESPONSE_EVENT_RECORD_ID_REF },
    };
    pendingAddedStepFocusId = id;
    mutateAndRerender({
      ...state.recipe,
      prefetch_steps: [...state.recipe.prefetch_steps, reader],
    });
    revealStep(id);
  };

  const patchEventTrigger = (index: number, trigger: RecipeEventTrigger): void => {
    const triggers = [...(state.recipe.event_triggers ?? [])];
    if (index < 0 || index >= triggers.length) return;
    triggers[index] = trigger;
    state.recipe = { ...state.recipe, event_triggers: triggers };
    markDirty();
  };

  const removeEventTrigger = (index: number): void => {
    const current = state.recipe.event_triggers ?? [];
    if (index < 0 || index >= current.length) return;
    const triggers = current.filter((_, i) => i !== index);
    // Keep the replacement control available when removing the last trigger from the inline form.
    if (!triggers.length && !desktopLayout?.matches) panelOpen.add('new-trigger');
    pendingTriggerFocus = {
      index: triggers.length === 0
        ? null
        : Math.min(index, triggers.length - 1),
    };
    const next = { ...state.recipe };
    if (triggers.length > 0) next.event_triggers = triggers;
    else delete next.event_triggers;
    mutateAndRerender(next);
  };

  const ingressMatchesWebhookRequirement = (
    ingress: WebhookIngressView,
    requirement: RecipeWebhookRequirement,
    triggerEventTypes: readonly string[],
  ): boolean => ingress.intake_state === 'enabled'
    && requirement.profile_ids.includes(ingress.profile_id)
    && (requirement.registration_modes === undefined
      || requirement.registration_modes.includes(ingress.registration_mode))
    && (requirement.required_event_types ?? []).every((eventType) =>
      ingress.selected_event_types.includes(eventType))
    && triggerEventTypes.every((eventType) =>
      ingress.selected_event_types.includes(eventType))
    && !(requirement.environment_policy === 'test_only' && ingress.environment !== 'test')
    && !(requirement.environment_policy === 'live_only' && ingress.environment !== 'live')
    && !(requirement.environment_policy === 'match_connection'
      && ingress.paired_connection_id === null)
    && !(requirement.paired_connection_slot !== undefined
      && ingress.paired_connection_id === null);

  const setWebhookArmed = (armed: boolean): void => {
    if (disposed
      || rpcInFlight
      || webhookBusy
      || (armed && state.dirty)
      || !options.webhookControl) {
      return;
    }
    webhookBusy = true;
    webhookBusyArming = armed;
    webhookError = null;
    closeSaveQuestion();
    rerender();
    const caller = armed
      ? options.webhookControl.armCaller
      : options.webhookControl.disarmCaller;
    void caller({ recipe_id: persistedRecipeId }).then(
      (result) => {
        webhookBusy = false;
        webhookBusyArming = null;
        if (disposed) return;
        webhookStatus = result.webhook;
        state.status = armed ? 'Webhook trigger switched on' : 'Webhook trigger switched off';
        rerender();
        announce(state.status);
      },
      (error: unknown) => {
        webhookBusy = false;
        webhookBusyArming = null;
        if (disposed) return;
        webhookError = errorMessage(error);
        state.status = webhookError;
        rerender();
        announce(state.status);
      },
    );
  };

  const ownWebhookAuthorityButton = (
    button: HTMLButtonElement,
    action: 'arm' | 'disarm' | 'reopen',
  ): void => {
    if (webhookAuthorityBtn === undefined) webhookAuthorityBtn = button;
    webhookAuthorityBtns.set(action, button);
    if (webhookBusy) {
      // The handler guard is the single-flight authority. Keep the command in
      // the focus order while its RPC owns the editor so the repaint does not
      // strand a keyboard user on <body>.
      button.setAttribute('aria-disabled', 'true');
      // D-201 Slice 10AF — busy only where the switch in flight goes.
      if ((action === 'disarm') === (webhookBusyArming === false)) button.setAttribute('aria-busy', 'true');
    }
  };
  /** D-201 Slice 10AF (10AE finding 16) — a closed door: `missing` with
   *  `closed` from a server since 10AF, `closed` from a 10AC server. */
  const doorClosed = (door: LocalRecipeWebhookDoorStatus | undefined): boolean =>
    door?.state === 'closed' || (door?.state === 'missing' && door.closed === true);
  const doorMissing = (door: LocalRecipeWebhookDoorStatus | undefined): boolean =>
    door?.state === 'missing' && door.closed !== true;
  /** D-201 Slice 10AX (10AS finding 13) — a door its owner closed, in the
   *  card's words: with no door now (`no_door`, `no_door_yet`), opening it
   *  makes one; with a door there, opens it again. */
  const ownerClosedDoorStatus = (door: LocalRecipeWebhookDoorStatus, armed: boolean, setUp: boolean): string => {
    const doorLess = door.no_door === true || door.no_door_yet === true;
    const clause = ownerClosedDoorClause(door);
    const what = 'with what you switched off under Contracts still off.';
    if (armed) {
      return `${clause}${door.no_door_yet === true ? ' and' : ', so'} nothing it lets through runs. `
        + `${doorLess ? 'Open its door to make one' : 'Open its door to open it again'}, ${what}`;
    }
    const switching = doorLess ? 'switching it on makes one' : 'switching it on opens it again';
    return `${clause}. ${setUp ? switching.charAt(0).toUpperCase() + switching.slice(1) : `Once its webhook is set up, ${switching}`}, ${what}`;
  };

  const focusWebhookIngressAfterRender = (binding: string): void => {
    pendingFieldFocus = {
      fieldKey: `webhook_ingress:${binding}`,
      occurrence: 0,
      selectionStart: null,
      selectionEnd: null,
      reveal: true,
    };
  };

  let newWebhookIngress = '';
  const renderWebhooksSection = (host2: HTMLElement): void => {
    const requirements = state.recipe.webhook_requirements ?? [];
    const triggers = state.recipe.webhook_triggers ?? [];
    const empty = requirements.length === 0 && triggers.length === 0;
    if (empty && !options.webhookControl) return;

    // An empty draft may still have a saved webhook to review or switch off.
    const setup = empty && !webhookStatus?.configured && !webhookStatus?.armed;
    const panel = doc.createElement(setup ? 'details' : 'section');
    panel.className = setup ? 'recipe-editor-section recipe-editor-settings' : 'recipe-editor-section';
    panel.setAttribute(RECIPE_EDITOR_WEBHOOKS_ATTR, '');
    const header = doc.createElement(setup ? 'summary' : 'div');
    if (!setup) header.className = 'recipe-editor-section-header';
    appendText(doc, header, setup ? 'span' : 'h2', 'Webhooks coming in');
    const label = state.dirty && webhookStatus?.configured
      ? 'Webhook choices not saved yet'
      : webhookStatus?.armed
        ? 'On'
        : webhookStatus?.configured
          ? 'Off'
          : 'Not set up';
    const meta = appendText(doc, header, 'span', label);
    meta.className = 'recipe-editor-section-meta';
    panel.appendChild(header);
    const section = setup ? doc.createElement('div') : panel;
    if (setup) {
      rememberPanel(panel, 'webhooks');
      section.className = 'recipe-editor-panel-body';
      panel.appendChild(section);
    }
    const hint = appendText(
      doc,
      section,
      'p',
      'Pick a switched-on way in for every webhook. While its webhook is on, saving asks '
        + 'whether to keep it on for the version you save, and says first what that version '
        + 'could do that the saved one cannot.',
    );
    hint.className = 'recipe-editor-hint';

    if (empty) {
      const row = doc.createElement('div');
      row.className = 'recipe-editor-webhook-row';
      const copy = doc.createElement('div');
      appendText(doc, copy, 'strong', 'Add a webhook trigger');
      appendText(
        doc,
        copy,
        'p',
        'The way in you pick decides who is trusted and what gets let through.',
      ).className = 'recipe-editor-hint';
      row.appendChild(copy);
      const field = doc.createElement('label');
      field.textContent = 'Way in that is switched on';
      const select = doc.createElement('select');
      select.setAttribute(RECIPE_EDITOR_WEBHOOK_SELECT_ATTR, 'new');
      select.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'webhook_ingress:new');
      const placeholder = doc.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Pick a way in that is switched on…';
      select.appendChild(placeholder);
      const candidates = options.webhookControl?.ingresses.filter(
        (ingress) => ingress.intake_state === 'enabled'
          && ingress.selected_event_types.length > 0
          && Object.prototype.hasOwnProperty.call(
            WEBHOOK_PROFILE_REGISTRY,
            ingress.profile_id,
          ),
      ) ?? [];
      for (const ingress of candidates) {
        const option = doc.createElement('option');
        option.value = ingress.ingress_id;
        option.textContent = `${ingress.display_name} · ${ingress.environment} · ${ingress.profile_id}`;
        select.appendChild(option);
      }
      field.appendChild(select);
      row.appendChild(field);
      section.appendChild(row);

      const actions = doc.createElement('div');
      actions.className = 'recipe-editor-webhook-actions';
      const add = makeButton(doc, 'Add webhook trigger', 'secondary', 'sm', () => {
        const ingress = candidates.find((candidate) => candidate.ingress_id === select.value);
        if (!ingress) return;
        const profile = WEBHOOK_PROFILE_REGISTRY[
          ingress.profile_id as keyof typeof WEBHOOK_PROFILE_REGISTRY
        ];
        const binding = 'webhook_delivery';
        newWebhookIngress = '';
        webhookSelections.set(binding, ingress.ingress_id);
        focusWebhookIngressAfterRender(binding);
        mutateAndRerender({
          ...state.recipe,
          webhook_requirements: [{
            binding,
            profile_ids: [ingress.profile_id],
            required_event_types: [...ingress.selected_event_types],
            registration_modes: [ingress.registration_mode],
            environment_policy: ingress.environment === 'test'
              ? 'test_only'
              : ingress.environment === 'live'
                ? 'live_only'
                : 'any',
            decoded_payload_access: 'metadata_only',
            source_truth_policy: profile.minimum_source_truth_policy,
          }],
          webhook_triggers: [{
            binding,
            event_types: [...ingress.selected_event_types],
          }],
        });
      });
      add.setAttribute(RECIPE_EDITOR_WEBHOOK_ADD_ATTR, '');
      if (candidates.some(candidate => candidate.ingress_id === newWebhookIngress)) select.value = newWebhookIngress;
      add.disabled = !select.value;
      select.addEventListener('change', () => {
        newWebhookIngress = select.value;
        add.disabled = select.value.length === 0;
      });
      actions.appendChild(add);
      if (webhookStatus?.armed) {
        const disarm = makeButton(
          doc,
          webhookBusy && webhookBusyArming === false ? 'Switching off…' : 'Switch off saved webhook',
          'secondary',
          'sm',
          () => {
            setWebhookArmed(false);
          },
        );
        disarm.setAttribute(RECIPE_EDITOR_WEBHOOK_DISARM_ATTR, '');
        disarm.disabled = rpcInFlight;
        ownWebhookAuthorityButton(disarm, 'disarm');
        actions.appendChild(disarm);
      }
      const stateLabel = doc.createElement('span');
      stateLabel.setAttribute(RECIPE_EDITOR_WEBHOOK_STATUS_ATTR, '');
      stateLabel.textContent = state.dirty && webhookStatus?.armed
        ? 'The saved webhook stays on until you save this change.'
        : candidates.length === 0
          ? 'Make a way in under Connections and switch it on first.'
          : 'This only changes your draft. Save, then switch it on separately.';
      actions.appendChild(stateLabel);
      section.appendChild(actions);
      host2.appendChild(panel);
      return;
    }

    // D-209 #1 Task 3 — the consent surface. The server derives the door's op
    // closure at save (`reconcileWebhookDoors`) and returns it on every
    // save/status/arm response; naming the ops HERE, next to the Arm button,
    // is what makes arming consent rather than a rubber stamp. Unlike a
    // reception form, an armed webhook's granted writes run WITHOUT a
    // per-delivery approval (two-sided enrollment IS the standing approval),
    // so the list must be visible before the owner arms.
    const door = webhookStatus?.door;
    const review = door && requirements.length > 0 ? doc.createElement('div') : undefined;
    const bindings = review ? doc.createElement('div') : section;
    if (door) {
      const block = doc.createElement('div');
      block.className = 'recipe-editor-webhook-door';
      // D-201 Slice 10AF — `closed` however the server sends it.
      block.setAttribute(RECIPE_EDITOR_WEBHOOK_DOOR_ATTR, doorClosed(door) ? 'closed' : door.state);
      if (door.state === 'refused') {
        // D-201 Slice 10AX (10AS finding 13) — under its owner's closing, both,
        // as the webhook's card says them: "refused" alone read here where the
        // card said "you closed it".
        const lede = appendText(
          doc,
          block,
          'p',
          door.closed_by_owner === true
            ? `${ownerClosedDoorClause(door)}. A webhook cannot start this Recipe as it stands:`
            : 'A webhook cannot start this Recipe:',
        );
        lede.className = 'recipe-editor-webhook-door-lede';
        const refusal = door.refusal;
        appendText(
          doc,
          block,
          'code',
          refusal ? `${refusal.detail} (step ${refusal.step_id})` : 'the door could not be made',
        );
        const help = appendText(
          doc,
          block,
          'p',
          'Nothing gets through. Change the step that was refused, then save again.',
        );
        help.className = 'recipe-editor-webhook-door-help';
      } else if (doorMissing(door) || doorClosed(door)) {
        // D-201 Slice 10AC (10AA finding 9) — its switch makes or opens it, as
        // the card's "Open its door" does; a closed door was shown as open.
        const armedNow = webhookStatus?.armed === true;
        const missing = doorMissing(door);
        // D-201 Slice 10AF (10AE finding 15) — not set up, the switch cannot be
        // pressed, so it is not offered as the remedy.
        const setUp = webhookStatus?.configured === true;
        // D-201 Slice 10AX (10AS finding 13) — its owner's closing in the
        // card's words (`ownerClosedDoorClause`): with no door now, or closed
        // before one was made, it is not "the door behind this webhook is
        // closed", which said a door stood where the card said there was none.
        const lede = appendText(
          doc,
          block,
          'p',
          missing
            ? 'There is no door behind this webhook.'
            : door.closed_by_owner === true
              ? `${ownerClosedDoorClause(door)}.`
              : 'The door behind this webhook is closed.',
        );
        lede.className = 'recipe-editor-webhook-door-lede';
        const help = appendText(
          doc,
          block,
          'p',
          missing
            ? `Nothing gets through until there is one. ${armedNow ? 'Open its door to make one.' : setUp ? 'Switching it on makes one.' : 'Once its webhook is set up, switching it on makes one.'}`
            // D-201 Slice 10AX (10AS finding 13) — with no door to open again,
            // opening it makes one.
            : door.no_door === true || door.no_door_yet === true
              ? `Nothing gets through while it is closed. ${armedNow ? 'Open its door to make one' : setUp ? 'Switching it on makes one' : 'Once its webhook is set up, switching it on makes one'}, with what you switched off under Contracts still off.`
              : `Nothing gets through while it is closed. ${armedNow ? 'Open its door to open it again' : setUp ? 'Switching it on opens it again' : 'Once its webhook is set up, switching it on opens it again'}, with what you switched off under Contracts still off.`,
        );
        help.className = 'recipe-editor-webhook-door-help';
      } else {
        // D-201 Slice 10S (10Q finding 12) — what the owner switched off under
        // Contracts never runs, so it is not listed as let through.
        // D-201 Slice 10Y (10V finding 20) — only the door's own: a server
        // before 10Y also lists one carried onto a door without it.
        const switchedOff = (door.switched_off ?? []).filter((op) => (door.operation_ids ?? []).includes(op));
        const ops = (door.operation_ids ?? []).filter((op) => !switchedOff.includes(op));
        const hasOps = ops.length > 0;
        // The consent copy must match the ARMED state — "Once armed …" on a
        // live webhook would read as if the deliveries it describes were
        // still hypothetical.
        const armedNow = webhookStatus?.armed === true;
        const lede = appendText(
          doc,
          block,
          'p',
          !hasOps
            ? switchedOff.length > 0
              ? 'Everything it would ask for is switched off under Contracts, so nothing is let through.'
              : 'This Recipe does nothing that needs asking, so the door gives nothing away.'
            : armedNow
              ? 'Anything let through may:'
              : 'Once this is on, anything let through may:',
        );
        lede.className = 'recipe-editor-webhook-door-lede';
        if (hasOps) {
          const list = doc.createElement('ul');
          for (const op of ops) {
            const item = doc.createElement('li');
            appendText(doc, item, 'code', op);
            list.appendChild(item);
          }
          block.appendChild(list);
          const help = appendText(
            doc,
            block,
            'p',
            armedNow
              ? 'These run without asking you each time. Switching it on was your yes. '
                + 'Switch it off to take that back.'
              : 'These run without asking you each time. Switching it on is your yes. '
                + 'Switch it off to take that back.',
          );
          help.className = 'recipe-editor-webhook-door-help';
        }
        if (switchedOff.length > 0) {
          const offLede = appendText(doc, block, 'p', 'Switched off under Contracts, so these never run:');
          offLede.className = 'recipe-editor-webhook-door-lede';
          const offList = doc.createElement('ul');
          for (const op of switchedOff) {
            const item = doc.createElement('li');
            appendText(doc, item, 'code', op);
            offList.appendChild(item);
          }
          block.appendChild(offList);
        }
        // The capability diff arrives only on the SAVE response that
        // re-minted (status/arm recompute the door without it). Suppress it
        // once the draft is dirty again — "this save" would then describe a
        // state the editor has already moved past.
        // D-201 Slice 10Y (10V finding 20) — one switched off is not listed as
        // added: it stays off, so the save did not change that.
        const added = (door.added ?? []).filter((op) => !switchedOff.includes(op));
        const removed = door.removed ?? [];
        if (!state.dirty && (added.length > 0 || removed.length > 0)) {
          const diffLede = appendText(doc, block, 'p', 'Saving changed what this webhook may do:');
          diffLede.className = 'recipe-editor-webhook-door-lede';
          const diff = doc.createElement('ul');
          for (const op of added) {
            const item = doc.createElement('li');
            appendText(doc, item, 'code', `+ ${op}`);
            diff.appendChild(item);
          }
          for (const op of removed) {
            const item = doc.createElement('li');
            appendText(doc, item, 'code', `− ${op}`);
            diff.appendChild(item);
          }
          block.appendChild(diff);
        }
      }
      (review ?? section).appendChild(block);
    }

    for (const requirement of requirements) {
      const row = doc.createElement('div');
      row.className = 'recipe-editor-webhook-row';
      const identity = doc.createElement('div');
      appendText(doc, identity, 'strong', requirement.binding);
      const eventLabel = (requirement.required_event_types ?? []).join(', ')
        || 'the events it named';
      const payloadLabel = requirement.decoded_payload_access === 'scoped_read'
        ? 'can read what was sent'
        : 'only the labels around it';
      const truthLabel = requirement.source_truth_policy === 'provider_readback_required'
        ? 'has to check back with the service'
        : 'can trust what was sent';
      appendText(
        doc,
        identity,
        'code',
        `${requirement.profile_ids.join(' or ')} · ${eventLabel} · ${payloadLabel} · ${truthLabel}`,
      );
      row.appendChild(identity);

      const field = doc.createElement('label');
      field.textContent = 'The way in you picked';
      const select = doc.createElement('select');
      select.setAttribute(RECIPE_EDITOR_WEBHOOK_SELECT_ATTR, requirement.binding);
      select.setAttribute(
        RECIPE_EDITOR_FIELD_ATTR,
        `webhook_ingress:${requirement.binding}`,
      );
      select.disabled = webhookBusy || rpcInFlight || !options.webhookControl;
      const placeholder = doc.createElement('option');
      placeholder.value = '';
      placeholder.textContent = options.webhookControl
        ? 'Pick a way in that is switched on…'
        : 'You cannot change webhooks here';
      select.appendChild(placeholder);
      const triggerEventTypes = triggers
        .filter((trigger) => trigger.binding === requirement.binding)
        .flatMap((trigger) => trigger.event_types);
      const compatible = options.webhookControl?.ingresses.filter((ingress) =>
        ingressMatchesWebhookRequirement(
          ingress,
          requirement,
          triggerEventTypes,
        )) ?? [];
      const selected = webhookSelections.get(requirement.binding) ?? '';
      for (const ingress of compatible) {
        const option = doc.createElement('option');
        option.value = ingress.ingress_id;
        option.textContent = `${ingress.display_name} · ${ingress.environment} · ${ingress.profile_id}`;
        select.appendChild(option);
      }
      if (selected.length > 0
        && !compatible.some((ingress) => ingress.ingress_id === selected)) {
        const unavailable = doc.createElement('option');
        unavailable.value = selected;
        unavailable.textContent = `What you picked is not there any more · ${selected}`;
        select.appendChild(unavailable);
      }
      select.value = selected;
      select.addEventListener('change', () => {
        if (select.value.length > 0) webhookSelections.set(requirement.binding, select.value);
        else webhookSelections.delete(requirement.binding);
        markDirty();
        rerender();
      });
      field.appendChild(select);
      row.appendChild(field);
      bindings.appendChild(row);
    }
    if (review) {
      review.className = 'recipe-editor-webhook-review';
      bindings.className = 'recipe-editor-webhook-bindings';
      review.appendChild(bindings);
      section.appendChild(review);
    }

    const actions = doc.createElement('div');
    actions.className = 'recipe-editor-webhook-actions';
    if (requirements.length === 1
      && triggers.every((trigger) => trigger.binding === requirements[0]!.binding)) {
      const remove = makeButton(doc, 'Remove this webhook', 'secondary', 'sm', () => {
        webhookSelections.clear();
        const next = { ...state.recipe };
        delete next.webhook_requirements;
        delete next.webhook_triggers;
        panelOpen.add('webhooks');
        focusWebhookIngressAfterRender('new');
        mutateAndRerender(next);
      });
      remove.setAttribute(RECIPE_EDITOR_WEBHOOK_REMOVE_ATTR, '');
      remove.disabled = webhookBusy || rpcInFlight;
      actions.appendChild(remove);
    }
    if (webhookStatus?.armed) {
      const disarm = makeButton(
        doc,
        webhookBusy && webhookBusyArming === false ? 'Switching off…' : 'Switch off webhook',
        'secondary',
        'sm',
        () => {
          setWebhookArmed(false);
        },
      );
      disarm.setAttribute(RECIPE_EDITOR_WEBHOOK_DISARM_ATTR, '');
      disarm.disabled = rpcInFlight;
      ownWebhookAuthorityButton(disarm, 'disarm');
      actions.appendChild(disarm);
      // D-201 Slice 10AC (10AA finding 9) — on, with no door open: switching
      // it on again makes or opens its door, as the card's "Open its door" does.
      if (doorMissing(door) || doorClosed(door)) {
        const reopen = makeButton(
          doc,
          webhookBusy && webhookBusyArming === true ? 'Opening its door…' : 'Open its door',
          'primary',
          'sm',
          () => {
            setWebhookArmed(true);
          },
        );
        reopen.setAttribute(RECIPE_EDITOR_WEBHOOK_ARM_ATTR, '');
        reopen.disabled = rpcInFlight || state.dirty;
        ownWebhookAuthorityButton(reopen, 'reopen');
        actions.appendChild(reopen);
      }
    } else {
      const arm = makeButton(
        doc,
        webhookBusy && webhookBusyArming === true ? 'Switching on…' : 'Switch on webhook',
        'primary',
        'sm',
        () => {
          setWebhookArmed(true);
        },
      );
      arm.setAttribute(RECIPE_EDITOR_WEBHOOK_ARM_ATTR, '');
      // A refused door means the server WILL refuse the arm
      // (`webhook_not_ready`); disable proactively so the status line explains
      // instead of a failed round-trip. D-201 Slice 10AC (10AA finding 9) — a
      // missing or closed door is made or opened by switching it on (the
      // owner's ruling of 2026-11-19), as the card's "Open its door" does: it
      // was disabled, with the owner told to save again. An absent door
      // (substrate unwired on a partial harness) keeps the pre-door behavior.
      arm.disabled = rpcInFlight
        || state.dirty
        || triggers.length === 0
        || webhookStatus?.configured !== true
        || door?.state === 'refused';
      ownWebhookAuthorityButton(arm, 'arm');
      actions.appendChild(arm);
    }
    const status = doc.createElement('span');
    status.setAttribute(RECIPE_EDITOR_WEBHOOK_STATUS_ATTR, '');
    status.textContent = webhookError
      ?? (webhookBusy ? 'Changing what the webhook may do…'
        : state.dirty ? 'Save your webhook choices before switching it on.'
          : triggers.length === 0 ? 'Add a webhook trigger before switching it on.'
          : doorMissing(door)
            ? webhookStatus?.armed
              ? 'Its webhook door is missing, so nothing it lets through runs. Open its door to make one.'
              : webhookStatus?.configured === true
                ? 'Its webhook door is missing. Switching it on makes one.'
                : 'Its webhook door is missing. Once its webhook is set up, switching it on makes one.'
          // D-201 Slice 10AX (10AS finding 13) — its owner's closing as the
          // webhook's card says it, and with no door now, opening makes one.
          : doorClosed(door) && door?.closed_by_owner === true
            ? ownerClosedDoorStatus(door, webhookStatus?.armed === true, webhookStatus?.configured === true)
          : doorClosed(door)
            ? webhookStatus?.armed
              ? 'Its webhook door is closed, so nothing it lets through runs. Open its door to open it again, with what you switched off under Contracts still off.'
              : webhookStatus?.configured === true
                ? 'Its webhook door is closed. Switching it on opens it again, with what you switched off under Contracts still off.'
                : 'Its webhook door is closed. Once its webhook is set up, switching it on opens it again, with what you switched off under Contracts still off.'
          : door?.state === 'refused'
            ? door.closed_by_owner === true
              ? `${ownerClosedDoorClause(door)}. This Recipe cannot have a webhook door as it stands. Change the step that was refused, then save.`
              : 'This Recipe cannot have a webhook door. Change the step that was refused, then save.'
          : webhookStatus?.armed ? 'Anything let through from now on can start this Recipe.'
            : 'No webhook can start this Recipe yet.');
    actions.appendChild(status);
    const settings = doc.createElement('a');
    settings.setAttribute('href', '#connections/webhooks');
    settings.textContent = 'Manage ways in for webhooks';
    actions.appendChild(settings);
    section.appendChild(actions);
    host2.appendChild(section);
  };

    /** D-315 §5.1 — "A mail fact": the values whose change wakes it, one "only
   *  when" and its value, checked as they change by the check the recipe is
   *  validated with, with what no built-in kind has named as a note. It names
   *  no kind of email: each value is labelled with the kinds that have it,
   *  the owner's included. No template picker: a recipe names its template
   *  through its template variable (§5.2) — an id from this server would match
   *  nothing on another. */
  const renderMailFactTrigger = (
    fields: HTMLElement,
    body: HTMLElement,
    index: number,
    trigger: RecipeEventTrigger,
  ): HTMLElement => {
    const part = (name: string): string => `${index}:${name}`;
    let current = trigger;
    const problems = doc.createElement('span');
    problems.className = 'recipe-editor-field-error';
    problems.setAttribute('role', 'status');
    problems.setAttribute(RECIPE_EDITOR_TRIGGER_FACT_ATTR, part('problems'));
    const notes = doc.createElement('span');
    notes.className = 'recipe-editor-hint';
    notes.setAttribute('role', 'status');
    notes.setAttribute(RECIPE_EDITOR_TRIGGER_FACT_ATTR, part('notes'));
    const showProblems = (): void => {
      problems.textContent = validateRecipeEventTriggerEntry(current).join(' ');
      notes.textContent = recipeEventTriggerNotes(current).join(' ');
    };
    /** A value edit: no other control depends on it. */
    const patch = (next: RecipeEventTrigger): void => {
      current = next;
      patchEventTrigger(index, next);
      showProblems();
    };
    /** A choice that changes which controls the row shows. */
    const replace = (next: RecipeEventTrigger): void => {
      const triggers = [...(state.recipe.event_triggers ?? [])];
      triggers[index] = next;
      mutateAndRerender({ ...state.recipe, event_triggers: triggers });
    };
    const withWhere = (where: Record<string, string | number | boolean>): RecipeEventTrigger => {
      const next = { ...current };
      if (Object.keys(where).length > 0) next.where = where;
      else delete next.where;
      return next;
    };
    // D-315 §5.1 — a recipe can narrow the facts to the template its setting
    // holds on the owner's server.
    const settings = mailTemplateVariableNames(state.recipe);
    const hasTemplateSelector = settings.length > 0 || current.template_variable !== undefined;
    const sourceFields = hasTemplateSelector ? doc.createElement('div') : fields;
    if (hasTemplateSelector) {
      sourceFields.className = 'recipe-editor-fact-source';
      fields.appendChild(sourceFields);
    }
    const type = mailFactTriggerType(current) ?? null;
    const kindSelect = makeLabelledSelect(
      doc,
      type ?? '',
      mailFactKindOptions(ownedMailFactKinds, type, ownedMailFactKindsKnown),
      `event_trigger_fact_type:${index}`,
      (value) => {
        // What was watched and filtered belongs to the kind it was for.
        const next: RecipeEventTrigger = { ...current, on: mailFactOn(value === '' ? null : value) };
        delete next.fields;
        delete next.where;
        replace(next);
      },
    );
    kindSelect.setAttribute(RECIPE_EDITOR_TRIGGER_FACT_ATTR, part('type'));
    addField(doc, sourceFields, 'Kind of email', kindSelect);
    if (hasTemplateSelector) {
      const readBy = makeLabelledSelect(
        doc,
        current.template_variable ?? '',
        [
          { value: '', label: 'Any template, or none' },
          ...settings.map((name) => {
            const label = ((state.recipe.variables ?? {})[name] as { label?: unknown } | undefined)?.label;
            return { value: name, label: `The one in the setting “${typeof label === 'string' && label !== '' ? label : name}”` };
          }),
          ...(current.template_variable !== undefined && !settings.includes(current.template_variable)
            ? [{ value: current.template_variable, label: `${current.template_variable} (no such setting)` }]
            : []),
        ],
        `event_trigger_fact_template:${index}`,
        (value) => {
          const next: RecipeEventTrigger = { ...current };
          if (value === '') delete next.template_variable;
          else next.template_variable = value;
          patch(next);
        },
      );
      readBy.setAttribute(RECIPE_EDITOR_TRIGGER_FACT_ATTR, part('template'));
      addField(doc, sourceFields, 'Read by', readBy);
    }
    const vocabulary = RunModal.mailFactVocabulary(ownedMailFactKinds, type);
    const labelOf = (name: string): string => {
      const choice = vocabulary.find((candidate) => candidate.name === name);
      return choice === undefined ? RunModal.humanizeFactName(name) : RunModal.mailFactChoiceLabel(choice, ownedMailFactKinds, type);
    };

    // What it watches: the chosen values, then one more to choose.
    const watched = current.fields ?? [];
    const watch = doc.createElement('fieldset');
    watch.className = 'recipe-editor-fact-fields';
    appendText(doc, watch, 'legend', 'Wake when one of these changes — none chosen: on every change');
    for (const name of watched) {
      const label = doc.createElement('label');
      label.className = 'recipe-editor-field-checkbox';
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.checked = true;
      box.setAttribute(RECIPE_EDITOR_FIELD_ATTR, `event_trigger_fact_field:${index}:${name}`);
      box.setAttribute(RECIPE_EDITOR_TRIGGER_FACT_ATTR, part(`field:${name}`));
      box.addEventListener('change', () => {
        // Kept in place until the row repaints, to tick again.
        const kept = (current.fields ?? []).filter((field) => field !== name);
        const picked = box.checked ? watched.filter((field) => field === name || kept.includes(field)) : kept;
        const next = { ...current };
        if (picked.length > 0) next.fields = picked;
        else delete next.fields;
        patch(next);
      });
      label.appendChild(box);
      appendText(doc, label, 'span', labelOf(name));
      watch.appendChild(label);
    }
    fields.appendChild(watch);
    const add = makeLabelledSelect(
      doc,
      '',
      [
        { value: '', label: 'choose a value…' },
        ...vocabulary
          .filter((choice) => !watched.includes(choice.name))
          .map((choice) => ({ value: choice.name, label: RunModal.mailFactChoiceLabel(choice, ownedMailFactKinds, type) })),
      ],
      `event_trigger_fact_field_add:${index}`,
      (value) => {
        if (value === '' || (current.fields ?? []).includes(value)) return;
        replace({ ...current, fields: [...(current.fields ?? []), value] });
      },
    );
    add.setAttribute(RECIPE_EDITOR_TRIGGER_FACT_ATTR, part('field-add'));
    addField(doc, fields, watched.length > 0 ? 'Also watch' : 'Watch', add);

    const whereOptions = RunModal.mailFactWhereOptions(ownedMailFactKinds, type);
    const where = current.where ?? {};
    const editable = Object.keys(where).find((key) => whereOptions.some((option) => option.name === key));
    const chosen = whereOptions.find((option) => option.name === editable);
    const variable = makeLabelledSelect(
      doc,
      editable ?? '',
      [
        { value: '', label: 'Always' },
        ...whereOptions.map((option) => ({
          value: option.name,
          label: option.kind === 'complete' ? 'Every required value was read' : labelOf(option.name),
        })),
      ],
      `event_trigger_fact_where:${index}`,
      (value) => {
        const nextWhere = { ...(current.where ?? {}) };
        if (editable !== undefined) delete nextWhere[editable];
        const picked = whereOptions.find((option) => option.name === value);
        // A closed kind starts at its first value; an open one is typed next.
        if (picked !== undefined && !(picked.name in nextWhere)) {
          nextWhere[picked.name] = picked.values === undefined
            ? ''
            : picked.kind === 'complete' || picked.kind === 'boolean' ? true : picked.values[0]!;
        }
        replace(withWhere(nextWhere));
      },
    );
    variable.setAttribute(RECIPE_EDITOR_TRIGGER_FACT_ATTR, part('where'));
    addField(doc, fields, 'Only when', variable);

    if (chosen !== undefined && editable !== undefined) {
      const stored = where[editable];
      const setWhereValue = (value: string | number | boolean): void =>
        patch(withWhere({ ...(current.where ?? {}), [editable]: value }));
      let control: HTMLInputElement | HTMLSelectElement;
      if (chosen.values !== undefined) {
        const yesNo = chosen.kind === 'complete' || chosen.kind === 'boolean';
        control = makeLabelledSelect(
          doc,
          String(stored),
          chosen.values.map((value) => ({
            value,
            label: yesNo ? (value === 'true' ? 'Yes' : 'No') : RunModal.humanizeFactName(value),
          })),
          `event_trigger_fact_value:${index}`,
          (raw) => {
            const typed = RunModal.mailFactWhereValue(chosen, raw);
            if ('value' in typed) setWhereValue(typed.value);
          },
        );
      } else {
        control = makeTextInput(doc, stored === undefined ? '' : String(stored), `event_trigger_fact_value:${index}`, (raw) => {
          const typed = RunModal.mailFactWhereValue(chosen, raw);
          // What a fact cannot hold is kept as typed, for the check to name.
          setWhereValue('value' in typed ? typed.value : raw.trim());
        });
        if (chosen.kind === 'date') control.type = 'date';
      }
      control.setAttribute(RECIPE_EDITOR_TRIGGER_FACT_ATTR, part('value'));
      addField(doc, fields, 'Must be', control);
    }

    const others = Object.fromEntries(Object.entries(where).filter(([key]) => key !== editable));
    if (Object.keys(others).length > 0) addReadonlyField(doc, fields, 'Other filters', JSON.stringify(others));

    const hint = doc.createElement('span');
    hint.className = 'recipe-editor-hint recipe-editor-fact-guidance';
    const typeSpec = type === null ? undefined : RunModal.mailFactTypeOf(type, ownedMailFactKinds);
    hint.textContent = (type === null
      ? 'Starts when a fact read from mail is new or changes, whatever kind of email it came from, if it has what this watches'
      : `Starts when ${RunModal.withIndefiniteArticle((typeSpec?.name ?? type).toLowerCase())} read from mail is new or changes`)
      + `${Object.keys(others).length > 0 ? ', and the other filters shown still apply' : ''}. Later steps read its values at `;
    const ref = doc.createElement('code');
    ref.textContent = '{{context.event.payload.record}}';
    hint.appendChild(ref);
    appendText(doc, hint, 'span', ', and its kind at ');
    const kindRef = doc.createElement('code');
    kindRef.textContent = '{{context.event.payload.record.type}}';
    hint.appendChild(kindRef);
    appendText(doc, hint, 'span', '.');
    body.appendChild(hint);
    body.appendChild(problems);
    body.appendChild(notes);
    showProblems();
    return kindSelect;
  };

  const createTriggerDraft = () => ({ kind: ADD_TRIGGER_KINDS[0] as AddTriggerKind, event: '', factType: '' });
  let triggerDraft = createTriggerDraft();
  const renderTriggersSection = (host2: HTMLElement, showsMailTemplates: boolean): void => {
    const triggers = state.recipe.event_triggers ?? [];
    const section = doc.createElement('section');
    section.className = 'recipe-editor-section';
    section.setAttribute(RECIPE_EDITOR_TRIGGERS_ATTR, '');

    const header = doc.createElement('div');
    header.className = 'recipe-editor-section-header';
    appendText(doc, header, 'h2', 'Runs when');
    const meta = appendText(doc, header, 'span', plural(triggers.length, 'trigger'));
    meta.className = 'recipe-editor-section-meta';
    section.appendChild(header);

    const hint = appendText(
      doc,
      section,
      'p',
      // D-319 §5.5 — nothing starts until the Recipe is switched on, with its settings.
      'Start when something happens. Nothing starts until you switch the Recipe on from its page, '
        + 'with its settings. Form answers only start this after you have looked at them. '
        + 'Add a reader to use what people wrote.',
    );
    hint.className = 'recipe-editor-hint';

    const empty = triggers.length === 0;
    if (empty) {
      // A timer says when it really runs: its window, at the recipe's defaults.
      const timer = state.recipe.auto_run ? startPhrase(state.recipe) : null;
      meta.textContent = timer !== null
        ? `${timer.charAt(0).toUpperCase()}${timer.slice(1)} once switched on`
        : state.recipe.webhook_triggers?.length ? 'No event triggers' : 'Runs manually';
    }

    for (const [index, trigger] of triggers.entries()) {
      const row = doc.createElement('div');
      row.className = 'recipe-editor-trigger-row';
      row.setAttribute(RECIPE_EDITOR_TRIGGER_ROW_ATTR, String(index));

      const body = doc.createElement('div');
      body.className = 'recipe-editor-trigger-body';
      const title = doc.createElement('div');
      title.className = 'recipe-editor-trigger-title';
      body.appendChild(title);

      const fields = doc.createElement('div');
      fields.className = 'recipe-editor-trigger-fields';
      body.appendChild(fields);
      let triggerFocusTarget: HTMLElement | null = null;

      if (trigger.on === FORM_RESPONSE_ON_SHORTHAND) {
        appendText(doc, title, 'span', 'A form answer you accepted');
        const code = appendText(doc, title, 'code', FORM_RESPONSE_ON_SHORTHAND);
        code.className = 'recipe-editor-trigger-code';

        const formDefinitionId = trigger.where?.form_definition_id;
        const input = makeTextInput(
          doc,
          typeof formDefinitionId === 'string' ? formDefinitionId : '',
          `event_trigger_form_definition_id:${index}`,
          (raw) => {
            const nextWhere = { ...(trigger.where ?? {}) };
            const value = raw.trim();
            if (value.length > 0) nextWhere.form_definition_id = value;
            else delete nextWhere.form_definition_id;

            const nextTrigger = { ...trigger };
            if (Object.keys(nextWhere).length > 0) nextTrigger.where = nextWhere;
            else delete nextTrigger.where;
            patchEventTrigger(index, nextTrigger);
          },
        );
        input.setAttribute(RECIPE_EDITOR_TRIGGER_FORM_ID_ATTR, String(index));
        input.setAttribute('placeholder', 'Any form');
        triggerFocusTarget = input;
        addField(doc, fields, 'Form ID', input);

        const otherWhere = Object.fromEntries(
          Object.entries(trigger.where ?? {}).filter(([key]) => key !== 'form_definition_id'),
        );
        if (Object.keys(otherWhere).length > 0) {
          addReadonlyField(doc, fields, 'Other filters', JSON.stringify(otherWhere));
        }

        const readerHint = appendText(
          doc,
          body,
          'span',
          'Leave this empty to take answers from every form. The other filters shown '
            + 'still apply. The reader below gets the whole answer once you have said yes to it.',
        );
        readerHint.className = 'recipe-editor-hint';
      } else if (isMailFactTrigger(trigger)) {
        appendText(doc, title, 'span', 'A mail fact');
        const code = appendText(doc, title, 'code', trigger.on ?? '');
        code.className = 'recipe-editor-trigger-code';
        triggerFocusTarget = renderMailFactTrigger(fields, body, index, trigger);
      } else if (typeof trigger.event === 'string') {
        appendText(doc, title, 'span', 'Your own event pattern');
        const code = appendText(doc, title, 'code', 'event');
        code.className = 'recipe-editor-trigger-code';

        const input = makeTextInput(
          doc,
          trigger.event,
          `event_trigger_event:${index}`,
          (value) => patchEventTrigger(index, { ...trigger, event: value.trim() }),
        );
        input.setAttribute(RECIPE_EDITOR_TRIGGER_EVENT_ATTR, String(index));
        input.setAttribute('placeholder', 'data.platform.slug.entity.created or run.recipe.*.completed');
        triggerFocusTarget = input;
        addField(doc, fields, 'Event name pattern', input, true);
        if (trigger.filter !== undefined) {
          row.className += ' recipe-editor-trigger-row--filtered-event';
          addReadonlyField(doc, fields, 'Only when', JSON.stringify(trigger.filter));
        }
      } else {
        appendText(doc, title, 'span', 'Advanced trigger');
        const code = appendText(doc, title, 'code', trigger.on ?? 'invalid');
        code.className = 'recipe-editor-trigger-code';
        addReadonlyField(doc, fields, 'Trigger JSON', JSON.stringify(trigger));
        const advancedHint = appendText(
          doc,
          body,
          'span',
          'This trigger uses advanced settings. Recued keeps them exactly as they are.',
        );
        advancedHint.className = 'recipe-editor-hint';
      }

      row.appendChild(body);

      const remove = makeButton(doc, 'Remove', 'danger-text', 'sm', () => {
        removeEventTrigger(index);
      });
      remove.setAttribute(RECIPE_EDITOR_TRIGGER_REMOVE_ATTR, String(index));
      remove.setAttribute('aria-label', `Remove trigger ${index + 1}`);
      row.appendChild(remove);
      renderedTriggerFocusTargets.set(index, triggerFocusTarget ?? remove);
      section.appendChild(row);
    }

    if (triggers.some((trigger) => trigger.on === FORM_RESPONSE_ON_SHORTHAND)) {
      const readers = formResponseReaderMatches();
      const ready = readers.find((reader) => reader.boundToEvent);
      const repair = ready === undefined ? readers[0] : undefined;
      const bridge = doc.createElement('div');
      bridge.className = 'recipe-editor-trigger-bridge';
      bridge.setAttribute(
        RECIPE_EDITOR_FORM_RESPONSE_READER_ATTR,
        ready !== undefined ? 'ready' : repair !== undefined ? 'needs-binding' : 'missing',
      );

      const copy = doc.createElement('div');
      copy.className = 'recipe-editor-trigger-bridge-copy';
      if (ready !== undefined) {
        appendText(doc, copy, 'strong', 'Answer reader ready');
        const detail = doc.createElement('span');
        detail.textContent = 'Later steps can read the whole answer at ';
        const ref = doc.createElement('code');
        ref.textContent = `{{step.${ready.id}.record}}`;
        detail.appendChild(ref);
        appendText(doc, detail, 'span', '.');
        copy.appendChild(detail);
      } else if (repair !== undefined) {
        appendText(doc, copy, 'strong', 'Keep the reader you have, or hook it up');
        appendText(
          doc,
          copy,
          'span',
          `Step ${repair.id} always reads the same answer. Keep it and add a reader for the event, or `
            + `point it at the answer this trigger brings in.`,
        );
      } else {
        appendText(doc, copy, 'strong', 'Read what people wrote');
        appendText(
          doc,
          copy,
          'span',
          'The event only says where to look. Add the owner-only reader before '
            + 'building the steps.',
        );
      }
      bridge.appendChild(copy);

      if (ready === undefined) {
        const addAction = makeButton(
          doc,
          repair !== undefined ? 'Add a separate reader for the event' : 'Add an answer reader',
          'secondary',
          'sm',
          addFormResponseReader,
        );
        addAction.setAttribute(RECIPE_EDITOR_FORM_RESPONSE_READER_ACTION_ATTR, 'add');
        bridge.appendChild(addAction);
        if (repair !== undefined) {
          const bindAction = makeButton(
            doc,
            'Point the reader you have at it',
            'secondary',
            'sm',
            () => bindFormResponseReader(repair),
          );
          bindAction.setAttribute(RECIPE_EDITOR_FORM_RESPONSE_READER_ACTION_ATTR, 'bind');
          bridge.appendChild(bindAction);
        }
      }
      section.appendChild(bridge);
    }

    const draft = triggerDraft;
    const addWrap = doc.createElement('div');
    addWrap.className = 'recipe-editor-add recipe-editor-add--compact';
    addWrap.id = RECIPE_EDITOR_TRIGGER_ADD_FORM_ID;
    let desktop = false;

    const kindField = doc.createElement('div');
    kindField.className = 'recipe-editor-field';
    appendText(doc, kindField, 'label', 'Trigger');
    const kindSelect = makeSelect(
      doc,
      draft.kind,
      ADD_TRIGGER_KINDS,
      'event_trigger_add_kind',
      (value) => {
        draft.kind = value as AddTriggerKind;
        rebuildEventControl();
        syncAddTrigger();
      },
    );
    kindSelect.setAttribute(RECIPE_EDITOR_TRIGGER_ADD_KIND_ATTR, '');
    kindSelect.setAttribute('aria-label', 'Trigger type');
    triggerAddFocusTarget = kindSelect;
    kindField.appendChild(kindSelect);
    addWrap.appendChild(kindField);

    const eventField = doc.createElement('div');
    eventField.className = 'recipe-editor-field';
    const eventLabel = appendText(doc, eventField, 'label', 'Event pattern');
    addWrap.appendChild(eventField);

    const patternHint = doc.createElement('span');
    patternHint.className = 'recipe-editor-hint';
    patternHint.id = `${RECIPE_EDITOR_TRIGGER_ADD_FORM_ID}-pattern-help`;
    patternHint.textContent = "Events about your own records start with 'data.' or 'run.'. Use '*' for one part of the name, and '**' for any number of parts.";
    const placePatternHint = (): void => {
      if (draft.kind === 'Your own event pattern') {
        (desktop ? addWrap : eventField).appendChild(patternHint);
      } else {
        patternHint.remove();
      }
    };

    let addTrigger: HTMLButtonElement | undefined;
    const canAddCustomEvent = (): boolean => {
      const event = draft.event.trim();
      return (event.startsWith('data.') || event.startsWith('run.'))
        && validateRecipeEventTriggerEntry({ event }).length === 0;
    };
    const syncAddTrigger = (): void => {
      if (addTrigger === undefined) return;
      addTrigger.disabled = draft.kind === 'Your own event pattern'
        && !canAddCustomEvent();
    };
    const rebuildEventControl = (): void => {
      while (eventField.children.length > 1) {
        eventField.removeChild(eventField.children[eventField.children.length - 1]!);
      }
      eventLabel.textContent = draft.kind === 'A mail fact' ? 'Kind of email' : 'Event pattern';
      if (draft.kind === 'A mail fact') {
        const select = makeLabelledSelect(doc, draft.factType, mailFactKindOptions(ownedMailFactKinds, null, ownedMailFactKindsKnown), 'event_trigger_add_fact_type', (value) => {
          draft.factType = value;
        });
        select.setAttribute(RECIPE_EDITOR_TRIGGER_ADD_FACT_TYPE_ATTR, '');
        select.setAttribute('aria-label', 'Kind of email');
        eventField.appendChild(select);
      } else if (draft.kind === 'Your own event pattern') {
        const input = makeTextInput(doc, draft.event, 'event_trigger_add_event', (value) => {
          draft.event = value;
          syncAddTrigger();
        });
        input.setAttribute(RECIPE_EDITOR_TRIGGER_ADD_EVENT_ATTR, '');
        input.setAttribute('aria-label', 'Event pattern');
        input.setAttribute('aria-describedby', patternHint.id);
        input.setAttribute('placeholder', 'data.platform.slug.entity.created or run.recipe.*.completed');
        eventField.appendChild(input);
      } else {
        const fixed = doc.createElement('code');
        fixed.className = 'recipe-editor-readonly';
        fixed.textContent = 'After you accept it';
        eventField.appendChild(fixed);
      }
      placePatternHint();
    };
    rebuildEventControl();

    addTrigger = makeButton(doc, 'Add trigger', 'secondary', 'sm', () => {
      const nextTrigger: RecipeEventTrigger = draft.kind === 'A form answer you accepted'
        ? { on: FORM_RESPONSE_ON_SHORTHAND }
        : draft.kind === 'A mail fact'
          ? { on: mailFactOn(draft.factType === '' ? null : draft.factType) }
          : { event: draft.event.trim() };
      if (
        draft.kind === 'Your own event pattern'
          ? !canAddCustomEvent()
          : validateRecipeEventTriggerEntry(nextTrigger).length > 0
      ) return;
      triggerDraft = createTriggerDraft();
      panelOpen.delete('new-trigger');
      pendingTriggerFocus = { index: state.recipe.event_triggers?.length ?? 0 };
      mutateAndRerender({
        ...state.recipe,
        event_triggers: [...(state.recipe.event_triggers ?? []), nextTrigger],
      });
    });
    addTrigger.setAttribute(RECIPE_EDITOR_TRIGGER_ADD_ATTR, '');
    addWrap.appendChild(addTrigger);
    syncAddTrigger();
    section.appendChild(addWrap);

    const newTrigger = makeButton(doc, 'New trigger', 'secondary', 'xs', () => {
      const expanded = !panelOpen.has('new-trigger');
      if (expanded) panelOpen.add('new-trigger'); else panelOpen.delete('new-trigger');
      updateDisclosure();
      focusTriggerControl(expanded ? kindSelect : newTrigger);
      if (expanded && !desktop) addWrap.scrollIntoView?.({ block: 'nearest' });
    });
    newTrigger.setAttribute('aria-controls', addWrap.id);
    const mailTemplates = showsMailTemplates ? makeButton(doc, 'Mail templates', 'secondary', 'xs', () => {
      const target = host.querySelector<HTMLElement>(`[${RECIPE_EDITOR_MAIL_TEMPLATES_ATTR}]`);
      if (target && topbarEl) revealRecipeOutlineSection(topbarEl, target);
    }) : undefined;
    mailTemplates?.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'mail_templates_shortcut');
    const updateDisclosure = (): void => {
      const expanded = panelOpen.has('new-trigger');
      newTrigger.setAttribute('aria-expanded', String(expanded));
      addWrap.hidden = (desktop || empty) && !expanded;
      hint.hidden = empty && !expanded;
      triggerAddFocusTarget = addWrap.hidden ? newTrigger : kindSelect;
    };

    if (empty) header.appendChild(newTrigger);
    updateDisclosure();
    placeTriggerAddForm = (): void => {
      const style = desktopLayout?.matches === true ? doc.defaultView?.getComputedStyle(section) : undefined;
      const nextDesktop = style !== undefined
        && section.clientWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd)
          >= RECIPE_EDITOR_TRIGGER_DESKTOP_MIN_WIDTH;
      if (nextDesktop === desktop) return;

      const focused = doc.activeElement as HTMLElement | null;
      const formHasFocus = focused !== null && addWrap.contains(focused);
      const input = addWrap.querySelector<HTMLInputElement>(`[${RECIPE_EDITOR_TRIGGER_ADD_EVENT_ATTR}]`);
      const selection = input !== null && input === focused
        ? { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection }
        : null;

      desktop = nextDesktop;
      if (desktop) {
        if (formHasFocus) panelOpen.add('new-trigger');
        if (!empty) header.appendChild(newTrigger);
        if (mailTemplates) header.appendChild(mailTemplates);
        hint.after(addWrap);
      } else {
        if (mailTemplates && focused === mailTemplates) panelOpen.add('new-trigger');
        if (!empty) newTrigger.remove();
        mailTemplates?.remove();
        section.appendChild(addWrap);
      }
      placePatternHint();
      updateDisclosure();
      if (formHasFocus) {
        focusTriggerControl(focused);
        if (selection && selection.start !== null && selection.end !== null) {
          input?.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined);
        }
      } else if ((!empty && focused === newTrigger) || (mailTemplates && focused === mailTemplates)) {
        focusTriggerControl(kindSelect);
      }
    };

    host2.appendChild(section);
    placeTriggerAddForm();
    triggerAddResize?.observe(section);
  };

  // ────────────────────────────────────────────────────────────
  // Recipe-level bindings: connection variables + depends_on
  // ────────────────────────────────────────────────────────────
  const renderBindingsSection = (host2: HTMLElement): (() => void) | undefined => {
    const connVars = connectionVarNames(state.recipe);
    const section = doc.createElement('section');
    section.className = 'recipe-editor-section';
    section.setAttribute(RECIPE_EDITOR_BINDINGS_ATTR, '');

    const header = doc.createElement('div');
    header.className = 'recipe-editor-section-header';
    appendText(doc, header, 'h2', 'Connections & dependencies');
    const meta = appendText(doc, header, 'span', plural(connVars.length, 'connection input'));
    meta.className = 'recipe-editor-section-meta';
    section.appendChild(header);

    const hint = appendText(
      doc,
      section,
      'p',
      'A step that calls a pack uses the connection chosen for that pack, so a '
        + 'recipe names none. Add a connection input only to send mail or a '
        + 'notification, or to reach an MCP server.',
    );
    hint.className = 'recipe-editor-hint';

    // Existing connection variables — label + kind editable, name is the key
    // ({{config.<name>}}), renamed by remove + re-add.
    for (const name of connVars) {
      const cv = (state.recipe.variables ?? {})[name] as {
        label?: unknown;
        connection_kind?: unknown;
      };
      const row = doc.createElement('div');
      row.className = 'recipe-editor-conn-var-row';
      row.setAttribute(RECIPE_EDITOR_CONN_VAR_ROW_ATTR, name);

      const grid = doc.createElement('div');
      grid.className = 'recipe-editor-field-grid';

      addReadonlyField(doc, grid, 'Write it like this', `{{config.${name}}}`);
      addField(
        doc,
        grid,
        'Label',
        makeTextInput(doc, String(cv.label ?? ''), `conn_var_label:${name}`, (next) => {
          patchVariable(name, { label: next });
          markDirty();
        }),
      );
      // An input a recipe no longer adds keeps its kind on show, beside the ones
      // it can be changed to.
      const kind = String(cv.connection_kind ?? 'api');
      addField(
        doc,
        grid,
        'Kind',
        makeSelect(
          doc,
          kind,
          (CONNECTION_KINDS as readonly string[]).includes(kind) ? CONNECTION_KINDS : [kind, ...CONNECTION_KINDS],
          `conn_var_kind:${name}`,
          (next) => {
            patchVariable(name, { connection_kind: next });
            markDirty();
          },
        ),
      );

      const removeWrap = doc.createElement('div');
      removeWrap.className = 'recipe-editor-field';
      appendText(doc, removeWrap, 'label', ' ');
      const remove = makeButton(doc, 'Remove', 'danger-text', 'sm', () => {
        const removedIndex = connVars.indexOf(name);
        const remaining = connVars.filter((candidate) => candidate !== name);
        const survivor = remaining[
          Math.min(Math.max(removedIndex, 0), remaining.length - 1)
        ] ?? null;
        pendingFieldFocus = {
          fieldKey: survivor === null
            ? 'conn_var_new_name'
            : `conn_var_label:${survivor}`,
          occurrence: 0,
          selectionStart: 0,
          selectionEnd: 0,
          reveal: true,
        };
        const nextVars = { ...state.recipe.variables };
        delete nextVars[name];
        mutateAndRerender({ ...state.recipe, variables: nextVars });
      });
      remove.setAttribute(RECIPE_EDITOR_CONN_VAR_REMOVE_ATTR, name);
      remove.setAttribute('aria-label', `Remove connection input ${name}`);
      removeWrap.appendChild(remove);
      grid.appendChild(removeWrap);

      row.appendChild(grid);
      if (cv.connection_kind === 'api') {
        const advice = appendText(
          doc,
          row,
          'p',
          'A recipe no longer asks for this: a step that calls a pack uses the '
            + 'connection chosen for that pack. Remove it, and leave each step\'s '
            + 'Connection slot empty.',
        );
        advice.className = 'recipe-editor-hint';
        advice.setAttribute(RECIPE_EDITOR_CONN_VAR_ADVICE_ATTR, name);
      }
      section.appendChild(row);
    }

    // Add-variable control — name + kind + Add.
    const draft = { name: '', kind: CONNECTION_KINDS[0] as string };
    const addWrap = doc.createElement('div');
    addWrap.className = 'recipe-editor-add recipe-editor-add--compact';

    const nameField = doc.createElement('div');
    nameField.className = 'recipe-editor-field';
    appendText(doc, nameField, 'label', 'New connection input');
    const nameInput = makeTextInput(doc, '', 'conn_var_new_name', (next) => {
      draft.name = next;
    });
    nameInput.setAttribute(RECIPE_EDITOR_CONN_VAR_NAME_ATTR, '');
    nameInput.setAttribute('aria-label', 'New connection input');
    nameInput.setAttribute('placeholder', 'email');
    nameField.appendChild(nameInput);
    addWrap.appendChild(nameField);

    const kindField = doc.createElement('div');
    kindField.className = 'recipe-editor-field';
    appendText(doc, kindField, 'label', 'Kind');
    const kindSelect = makeSelect(doc, draft.kind, CONNECTION_KINDS, 'conn_var_new_kind', (next) => {
      draft.kind = next;
    });
    kindSelect.setAttribute(RECIPE_EDITOR_CONN_VAR_KIND_ATTR, '');
    kindSelect.setAttribute('aria-label', 'Connection kind');
    kindField.appendChild(kindSelect);
    addWrap.appendChild(kindField);

    const addVar = makeButton(doc, 'Add connection input', 'secondary', 'sm', () => {
      const name = draft.name.trim();
      if (name === '') return;
      if (name in (state.recipe.variables ?? {})) return; // dup any variable — ignore
      pendingFieldFocus = {
        fieldKey: `conn_var_label:${name}`,
        occurrence: 0,
        selectionStart: 0,
        selectionEnd: name.length,
        reveal: true,
      };
      mutateAndRerender({
        ...state.recipe,
        variables: {
          ...state.recipe.variables,
          [name]: makeConnectionVar(name, draft.kind),
        },
      });
    });
    addVar.setAttribute(RECIPE_EDITOR_CONN_VAR_ADD_ATTR, '');
    addWrap.appendChild(addVar);
    section.appendChild(addWrap);

    // Pack dependencies (depends_on) — comma-separated Tier-P pack ids.
    const depLabel = doc.createElement('div');
    depLabel.className = 'recipe-editor-subsection-label';
    depLabel.textContent = 'Pack dependencies (depends_on)';
    section.appendChild(depLabel);

    const depGrid = doc.createElement('div');
    depGrid.className = 'recipe-editor-field-grid';
    const updateDependencies = (raw: string): void => {
      const arr = parseCSV(raw);
      const next = { ...state.recipe };
      if (arr.length > 0) next.depends_on = arr;
      else delete next.depends_on;
      state.recipe = next;
      markDirty();
    };
    const depInput = makeTextInput(doc, formatCSV(state.recipe.depends_on ?? []), 'depends_on', updateDependencies);
    depInput.setAttribute('placeholder', 'recued-core.hubspot, recued-core.salesforce');
    addField(doc, depGrid, 'Packs it needs', depInput, true);
    const depHint = appendText(
      doc,
      depGrid,
      'span',
      'The <publisher>.<pack> ids this Recipe uses, separated by commas. '
        + 'Steps that only use core.* need none.',
    );
    depHint.className = 'recipe-editor-hint span-full';
    // D-333 — a pack the recipe needs that has a copy (or is one) switches with one button.
    for (const dep of state.recipe.depends_on ?? []) {
      const copy = packCopies.find((entry) => entry.copy_of === dep);
      const original = packCopies.find((entry) => entry.pack_ref === dep);
      const to = copy?.pack_ref ?? original?.copy_of;
      if (to === undefined) continue;
      const row = doc.createElement('div');
      row.className = 'recipe-editor-hint span-full';
      appendText(doc, row, 'span', copy !== undefined
        ? `${dep} has your copy, ${to}. `
        : `${dep} is your copy of ${to}. `);
      const swap = makeButton(doc, copy !== undefined ? 'Use my copy' : 'Use the original', 'secondary', 'sm', () => switchPack(dep, to));
      swap.setAttribute(RECIPE_EDITOR_PACK_SWITCH_ATTR, dep);
      row.appendChild(swap);
      depGrid.appendChild(row);
    }
    section.appendChild(depGrid);

    host2.appendChild(section);
    const view = doc.defaultView;
    if (!view || !desktopLayout) return undefined;

    const depArea = makeTextArea(doc, depInput.value, 'depends_on', raw => {
      // Soft wrapping keeps the same comma-separated value as the text input.
      // A multiline paste follows the text input's line-break sanitization.
      const singleLine = raw.replace(/\n/g, '');
      if (singleLine !== raw) {
        const { selectionStart, selectionEnd, selectionDirection } = depArea;
        const offset = (position: number): number => raw.slice(0, position).replace(/\n/g, '').length;
        depArea.value = singleLine;
        depArea.setSelectionRange(offset(selectionStart), offset(selectionEnd), selectionDirection);
      }
      updateDependencies(singleLine);
    });
    depArea.rows = 2;
    depArea.placeholder = depInput.placeholder;
    depArea.setAttribute('aria-label', 'Packs it needs');
    depArea.addEventListener('beforeinput', event => {
      if (event.inputType === 'insertLineBreak' || event.inputType === 'insertParagraph') event.preventDefault();
    });

    let control: HTMLInputElement | HTMLTextAreaElement = depInput;
    const placeBindingControls = (): void => {
      const wide = desktopLayout.matches && depGrid.getBoundingClientRect().width >= 760;
      const next = wide ? depArea : depInput;
      if (next === control) return;

      const moveConnectionForm = connVars.length > 0;
      const active = doc.activeElement as HTMLElement | null;
      const movedFocus = active && (depGrid.contains(active) || (moveConnectionForm && addWrap.contains(active)))
        ? active : null;
      const focusTarget = movedFocus === control ? next : movedFocus;
      const fieldFocus = movedFocus === null ? null : captureFieldFocus(movedFocus);
      next.value = control.value;
      const invalid = control.getAttribute('aria-invalid');
      if (invalid === null) next.removeAttribute('aria-invalid');
      else next.setAttribute('aria-invalid', invalid);
      const validationKey = validationFields.get(control);
      if (validationKey !== undefined) {
        validationFields.delete(control);
        validationFields.set(next, validationKey);
      }

      control.replaceWith(next);
      control = next;
      if (wide) {
        header.after(depLabel, depGrid);
        if (moveConnectionForm) hint.after(addWrap);
      } else {
        section.append(depLabel, depGrid);
        if (moveConnectionForm) depLabel.before(addWrap);
      }

      if (focusTarget !== null) {
        if (fieldFocus === null || !restoreFieldFocus(fieldFocus)) focusTarget.focus({ preventScroll: true });
        scrollBelowRecipeEditorTopbar(topbarEl, focusTarget, 'nearest');
      }
    };

    let frame: number | undefined;
    const schedule = (): void => {
      frame ??= view.requestAnimationFrame(() => {
        frame = undefined;
        placeBindingControls();
      });
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined;
    observer?.observe(depGrid);
    desktopLayout.addEventListener('change', schedule);
    placeBindingControls();
    return () => {
      observer?.disconnect();
      desktopLayout.removeEventListener('change', schedule);
      if (frame !== undefined) view.cancelAnimationFrame(frame);
    };
  };

  /** D-315 §5.2 — the recipe's mail template settings. Each may bring the
   *  template the recipe was built and tested with: one of the author's own,
   *  copied in by their server, which refuses a copy holding anything of their
   *  mail. "Update from my template" copies it again once it changed. */
  const copyStarter = async (name: string, template_id: string): Promise<void> => {
    const call = options.mailTemplateStarterCaller;
    if (call === undefined || starterCopying !== null) return;
    starterCopying = name;
    starterProblems.delete(name);
    rerender();
    try {
      const { starter } = await call({ template_id });
      if (disposed) return;
      starterCopying = null;
      // Removed while its copy was on the way: nothing to bring it to.
      if (!mailTemplateVariableNames(state.recipe).includes(name)) {
        rerender();
        return;
      }
      starterPicks.set(name, template_id);
      const prev = (state.recipe.variables ?? {})[name] as unknown as Record<string, unknown>;
      mutateAndRerender({
        ...state.recipe,
        variables: { ...state.recipe.variables, [name]: { ...prev, starter } as unknown as VariableDefault },
      });
    } catch (error) {
      if (disposed) return;
      starterCopying = null;
      const problems = (error as { details?: { problems?: unknown } }).details?.problems;
      starterProblems.set(name, Array.isArray(problems) && problems.every((p) => typeof p === 'string')
        ? problems as string[]
        : [humanizeRpcError(error)]);
      rerender();
    }
  };

  const renderMailTemplatesSection = (host2: HTMLElement, names: readonly string[]): (() => void) | undefined => {
    const section = doc.createElement('section');
    section.className = 'recipe-editor-section';
    section.setAttribute(RECIPE_EDITOR_MAIL_TEMPLATES_ATTR, '');
    const header = doc.createElement('div');
    header.className = 'recipe-editor-section-header';
    const heading = appendText(doc, header, 'h2', 'Mail templates');
    heading.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'mail_templates_heading');
    heading.tabIndex = -1;
    const meta = appendText(doc, header, 'span', plural(names.length, 'setting'));
    meta.className = 'recipe-editor-section-meta';
    section.appendChild(header);
    const hint = appendText(
      doc,
      section,
      'p',
      'A setting that holds one of the owner’s mail templates, written as {{config.<name>}}. '
        + 'It can bring the template you built this Recipe with: installing the Recipe adds it, with its AI off.',
    );
    hint.className = 'recipe-editor-hint';

    for (const name of names) {
      const hintDef = (state.recipe.variables ?? {})[name] as { label?: unknown };
      const starter = starterOf((state.recipe.variables ?? {})[name]);
      const row = doc.createElement('div');
      row.className = 'recipe-editor-conn-var-row';
      row.setAttribute(RECIPE_EDITOR_MAIL_TEMPLATE_ROW_ATTR, name);
      const grid = doc.createElement('div');
      grid.className = 'recipe-editor-field-grid';
      addReadonlyField(doc, grid, 'Write it like this', `{{config.${name}}}`);
      addField(
        doc,
        grid,
        'Label',
        makeTextInput(doc, String(hintDef.label ?? ''), `mail_template_label:${name}`, (next) => {
          patchVariable(name, { label: next });
          markDirty();
        }),
      );
      row.appendChild(grid);

      const brings = appendText(
        doc,
        row,
        'p',
        starter === null
          ? 'Brings no template: whoever installs it picks one of theirs.'
          : `Brings “${starter.name}”, a ${starter.type.replace(/_/g, ' ')} template.`,
      );
      brings.className = 'recipe-editor-hint';

      // Copy one of the author's templates in, or again.
      const templates = authorTemplates ?? [];
      const found = starter !== null ? starterSourceOf(starter, templates) : null;
      const picked = starterPicks.get(name) ?? found?.template_id ?? '';
      const source = templates.find((template) => template.template_id === picked) ?? null;
      if (options.mailTemplateStarterCaller !== undefined && templates.length > 0) {
        const copyWrap = doc.createElement('div');
        copyWrap.className = 'recipe-editor-add recipe-editor-add--compact';
        const field = doc.createElement('div');
        field.className = 'recipe-editor-field';
        appendText(doc, field, 'label', 'From my template');
        const select = makeLabelledSelect(
          doc,
          picked,
          [
            { value: '', label: 'Choose one' },
            ...templates.map((template) => ({ value: template.template_id, label: `${template.name} (${template.type.replace(/_/g, ' ')})` })),
          ],
          `mail_template_source:${name}`,
          (next) => {
            if (next === '') starterPicks.delete(name);
            else starterPicks.set(name, next);
            rerender();
          },
        );
        select.setAttribute(RECIPE_EDITOR_MAIL_TEMPLATE_SOURCE_ATTR, name);
        select.setAttribute('aria-label', `The template ${name} brings`);
        field.appendChild(select);
        copyWrap.appendChild(field);
        const again = starter !== null && source !== null && source.template_id === found?.template_id;
        const copy = makeButton(
          doc,
          starterCopying === name ? 'Copying…' : again ? 'Update from my template' : 'Bring this template',
          'secondary',
          'sm',
          () => { if (source !== null) void copyStarter(name, source.template_id); },
        );
        copy.setAttribute(RECIPE_EDITOR_MAIL_TEMPLATE_COPY_ATTR, name);
        if (source === null || starterCopying !== null) copy.setAttribute('disabled', '');
        copyWrap.appendChild(copy);
        row.appendChild(copyWrap);
        if (starter !== null && source !== null && again && starterChanged(starter, source)) {
          const changed = appendText(doc, row, 'p', `“${source.name}” changed since this copy. Update from it to bring the change.`);
          changed.className = 'recipe-editor-hint';
        }
      }
      const make = doc.createElement('a');
      make.className = 'rx-link';
      make.setAttribute('href', '#data/mail_fact/templates/new');
      make.textContent = 'Make a template';
      row.appendChild(make);
      for (const problem of starterProblems.get(name) ?? []) {
        const line = appendText(doc, row, 'p', problem);
        line.className = 'recipe-editor-field-error';
        line.setAttribute('role', 'alert');
      }
      const remove = makeButton(doc, 'Remove', 'danger-text', 'sm', () => {
        const nextVars = { ...state.recipe.variables };
        delete nextVars[name];
        starterPicks.delete(name);
        starterProblems.delete(name);
        mutateAndRerender({ ...state.recipe, variables: nextVars });
      });
      remove.setAttribute('aria-label', `Remove the template setting ${name}`);
      row.appendChild(remove);
      section.appendChild(row);
    }

    // Add a template setting.
    const addWrap = doc.createElement('div');
    addWrap.className = 'recipe-editor-add recipe-editor-add--compact recipe-editor-mail-template-add';
    const nameField = doc.createElement('div');
    nameField.className = 'recipe-editor-field';
    appendText(doc, nameField, 'label', 'New template setting');
    const nameInput = makeTextInput(doc, mailTemplateNameDraft, 'mail_template_new_name', (next) => {
      mailTemplateNameDraft = next;
    });
    nameInput.setAttribute(RECIPE_EDITOR_MAIL_TEMPLATE_NAME_ATTR, '');
    nameInput.setAttribute('aria-label', 'New template setting');
    nameInput.setAttribute('placeholder', 'template');
    nameField.appendChild(nameInput);
    addWrap.appendChild(nameField);
    const add = makeButton(doc, 'Add template setting', 'secondary', 'sm', () => {
      const name = mailTemplateNameDraft.trim();
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || name in (state.recipe.variables ?? {})) return;
      mailTemplateNameDraft = '';
      const active = doc.activeElement as HTMLElement | null;
      if (active && addWrap.contains(active)) active.blur();
      pendingFieldFocus = {
        fieldKey: `mail_template_label:${name}`,
        occurrence: 0,
        selectionStart: 0,
        selectionEnd: name.length,
        reveal: true,
      };
      mutateAndRerender({
        ...state.recipe,
        variables: {
          ...state.recipe.variables,
          [name]: { label: 'Mail template', type: 'mail_template' } as unknown as VariableDefault,
        },
      });
    });
    add.setAttribute(RECIPE_EDITOR_MAIL_TEMPLATE_ADD_ATTR, '');
    add.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'mail_template_add');
    addWrap.appendChild(add);
    section.appendChild(addWrap);
    host2.appendChild(section);

    const view = doc.defaultView;
    if (!view || !desktopLayout) return undefined;

    const placeAddForm = (): void => {
      const inline = desktopLayout.matches && header.clientWidth >= RECIPE_EDITOR_MAIL_TEMPLATE_ADD_MIN_WIDTH;
      if ((addWrap.parentNode === header) === inline) return;

      const active = doc.activeElement as HTMLElement | null;
      const focus = active && addWrap.contains(active) ? captureFieldFocus(active) : null;
      (inline ? header : section).appendChild(addWrap);
      if (active && focus && restoreFieldFocus(focus)) {
        scrollBelowRecipeEditorTopbar(topbarEl, active, 'nearest');
      }
    };

    let frame: number | undefined;
    const schedule = (): void => {
      frame ??= view.requestAnimationFrame(() => {
        frame = undefined;
        placeAddForm();
      });
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined;
    observer?.observe(header);
    desktopLayout.addEventListener('change', schedule);
    placeAddForm();
    return () => {
      observer?.disconnect();
      desktopLayout.removeEventListener('change', schedule);
      if (frame !== undefined) view.cancelAnimationFrame(frame);
    };
  };

  // ────────────────────────────────────────────────────────────
  // Status line (sticky topbar) + issues panel (top of content)
  // ────────────────────────────────────────────────────────────

  /** D-201 Slice 10I — the save's question, next to the Save it asks for. */
  const renderSaveQuestion = (topbar: HTMLElement) => {
    saveQuestionBlock = undefined;
    const question = saveQuestion;
    if (question === null) return;
    const block = doc.createElement('div');
    block.className = 'recipe-editor-save-question';
    block.setAttribute(RECIPE_EDITOR_SAVE_QUESTION_ATTR, question.checking ? 'checking' : 'asking');
    block.setAttribute('role', 'group');
    // The block takes the focus, not an answer: it is read whole, and a stray
    // Enter cannot say yes to what it warns about.
    block.setAttribute('tabindex', '-1');
    const ledeId = `recipe-editor-save-question-${++saveQuestionIds}`;
    // D-201 Slice 10S (10Q finding 13) — switched off since (another tab): the
    // lede no longer says it is on above the line that says it is not.
    // D-201 Slice 10Y (10V finding 21) — above a draft that cannot keep it on
    // too: a server from 10Y says so on a refusal.
    const switchedOffSince = !question.checking
      && question.error === null
      && question.door?.armed === false;
    const lede = appendText(
      doc,
      block,
      'p',
      switchedOffSince
        ? 'Its webhook was switched off since you opened this.'
        : 'Its webhook is on. Keep it on for the version you save?',
    );
    lede.className = 'recipe-editor-save-question-lede';
    lede.setAttribute('id', ledeId);
    block.setAttribute('aria-labelledby', ledeId);
    const details = doc.createElement('div');
    details.className = 'recipe-editor-save-question-details';
    block.appendChild(details);
    const warningId = `${ledeId}-warning`;
    const listId = `${ledeId}-list`;
    const consentId = `${ledeId}-consent`;
    let described = warningId;
    let warned = false;
    if (question.checking) {
      appendText(doc, details, 'p', 'Checking what this version could do…').setAttribute('id', warningId);
    } else if (question.error !== null) {
      const text = appendText(
        doc,
        details,
        'p',
        `Recued could not check what this version could do (${question.error}), so it cannot keep it on with this save. `
          + 'Save and switch it off, then switch it on again to see what it may do.',
      );
      text.setAttribute('id', warningId);
      warned = true;
    } else if (switchedOffSince) {
      // D-201 Slice 10M — switched off since (another tab): nothing to keep on,
      // whatever this version could do.
      appendText(doc, details, 'p', 'Saving now leaves it off.').setAttribute('id', warningId);
      warned = true;
    } else if (question.door?.state === 'refused') {
      const reason = question.door.refusal?.reason;
      const detail = question.door.refusal?.detail ?? 'it cannot have a webhook door';
      const text = appendText(
        doc,
        details,
        'p',
        // D-201 Slice 10AC (10AA finding 16) — the remedy that keeps what is
        // waiting: open the door, then save. Saving switched off closed that.
        reason === 'door_revoked'
          ? 'Its door is closed, so this save cannot keep it on. Open its door first, from its webhook in Settings → Connections → Webhooks, then save again: what is waiting for it is kept. Saving with it switched off closes that.'
          : reason === 'not_ready'
            ? `Its webhook cannot stay on: ${detail}.`
            : `This version cannot keep it on: ${detail}.`,
      );
      text.setAttribute('id', warningId);
      warned = true;
    } else if (question.door?.state === 'derivable') {
      // D-201 Slice 10M (10L finding 1) — everything the door gains, as the
      // mint names it: operations, connections, steps, and more of each message.
      const added = question.door.added ?? [];
      const prefixed = (prefix: string) => added
        .filter((entry) => entry.startsWith(prefix))
        .map((entry) => entry.slice(prefix.length));
      const connections = prefixed('connection:');
      const ingredients = prefixed('ingredient:');
      // D-201 Slice 10S (10Q finding 13) — one the owner switched off stays off
      // (the mint keeps it so), so it is listed there, never also as new.
      const stayingOff = new Set(question.door.kept_off ?? []);
      const operations = added.filter((entry) =>
        !entry.startsWith('connection:') && !entry.startsWith('ingredient:') && !stayingOff.has(entry));
      const widened = question.door.widened ?? [];
      if (operations.length + connections.length + ingredients.length + widened.length > 0) {
        const intro = appendText(
          doc,
          details,
          'p',
          'This version can also do these when a message comes in, which the saved one cannot:',
        );
        intro.setAttribute('id', warningId);
        const list = doc.createElement('ul');
        list.setAttribute('id', listId);
        const listItem = (before: string, name: string, after = ''): void => {
          const item = doc.createElement('li');
          if (before.length > 0) appendText(doc, item, 'span', before);
          appendText(doc, item, 'code', name);
          if (after.length > 0) appendText(doc, item, 'span', after);
          list.appendChild(item);
        };
        for (const operation of operations) listItem('', operation);
        for (const connection of connections) listItem('use the connection ', connection);
        for (const ingredient of ingredients) listItem('run ', ingredient);
        for (const entry of widened) {
          const cut = entry.lastIndexOf(':');
          const slot = entry.slice(0, cut);
          if (entry.slice(cut + 1) === 'delivery_payload_allowed') {
            listItem('trust what ', slot, ' messages say without checking with the service');
          } else {
            listItem('read what ', slot, ' messages say');
          }
        }
        details.appendChild(list);
        appendText(doc, details, 'p', 'Keeping it on says yes to them. They run without asking you each time.')
          .setAttribute('id', consentId);
        described = `${warningId} ${listId} ${consentId}`;
        warned = true;
      } else {
        appendText(doc, details, 'p', 'This version can do nothing a message could start that the saved one cannot.')
          .setAttribute('id', warningId);
      }
      // The owner's call: what they switched off under Contracts stays off.
      // D-201 Slice 10AC (10AA finding 22) — only what this version's door has:
      // a server before 10Y sends a switch-off kept for an operation it lacks.
      const doorOperations = question.door.operation_ids;
      const keptOff = (question.door.kept_off ?? [])
        .filter((entry) => doorOperations === undefined || doorOperations.includes(entry));
      if (keptOff.length > 0) {
        const offId = `${ledeId}-kept-off`;
        const stays = appendText(doc, details, 'p', 'These stay off, as you switched them off under Contracts:');
        stays.setAttribute('id', offId);
        const list = doc.createElement('ul');
        for (const entry of keptOff) {
          const item = doc.createElement('li');
          appendText(doc, item, 'code', entry);
          list.appendChild(item);
        }
        details.appendChild(list);
        described = `${described} ${offId}`;
      }
    }
    // D-201 Slice 10M (10L finding 7) — the history is kept only when the
    // setup continues; the question says which.
    const history = question.door?.state === 'derivable' ? question.door.history : undefined;
    // D-201 Slice 10S (10Q finding 13) — "keeping it on keeps them" only where
    // keeping it on is an answer; switched off since, there is nothing to close.
    const keepable = !question.checking
      && question.error === null
      && question.door?.state !== 'refused'
      && !switchedOffSince;
    // D-201 Slice 10Y (10V finding 6) — per trigger: a keep-on save keeps each
    // one that continues, so one that does not closes only its own messages.
    const historyTriggers = question.door?.state === 'derivable' ? question.door.history_triggers : undefined;
    const closing = (historyTriggers ?? []).filter((trigger) => trigger.history === 'closed');
    const keeping = (historyTriggers ?? []).filter((trigger) => trigger.history === 'kept');
    const triggerList = (triggers: typeof closing): HTMLElement => {
      const list = doc.createElement('ul');
      for (const trigger of triggers) {
        const item = doc.createElement('li');
        appendText(doc, item, 'code', trigger.event_type);
        appendText(doc, item, 'span', ' on ');
        appendText(doc, item, 'code', trigger.slot);
        list.appendChild(item);
      }
      return list;
    };
    if (!switchedOffSince) {
      const partlyKept = keepable && history === 'closed' && closing.length > 0 && keeping.length > 0;
      const help = appendText(
        doc,
        details,
        'p',
        !keepable
          ? 'Switching it off closes the messages that did not reach it and cancels the ones waiting.'
          : partlyKept
            ? 'This version changes how these messages reach it, so the ones that did not reach it close and the ones waiting are cancelled, whichever you choose:'
            : history === 'closed' && historyTriggers === undefined
              // A server before 10Y says only that one closes, not which.
              ? 'This version changes how messages reach it, so those it takes differently close if they did not reach it and their waiting ones are cancelled, whichever you choose. Keeping it on keeps the rest for this version.'
              : history === 'closed'
                ? 'This version changes how messages reach it, so the messages that did not reach it close and the ones waiting are cancelled, whichever you choose.'
                : 'Switching it off closes the messages that did not reach it and cancels the ones waiting. Keeping it on keeps them for this version.',
      );
      help.className = 'recipe-editor-save-question-help';
      // D-201 Slice 10AC (10AA finding 23) — what the history does is part of
      // the question, so it is part of its description: it was left out, the
      // per-trigger lists with it.
      help.setAttribute('id', `${ledeId}-history`);
      described = `${described} ${ledeId}-history`;
      if (partlyKept) {
        const closingList = triggerList(closing);
        closingList.setAttribute('id', `${ledeId}-closing`);
        details.appendChild(closingList);
        const keeps = appendText(doc, details, 'p', 'Keeping it on keeps these for this version. Switching it off closes them too:');
        keeps.className = 'recipe-editor-save-question-help';
        keeps.setAttribute('id', `${ledeId}-keeps`);
        const keepingList = triggerList(keeping);
        keepingList.setAttribute('id', `${ledeId}-keeping`);
        details.appendChild(keepingList);
        described = `${described} ${ledeId}-closing ${ledeId}-keeps ${ledeId}-keeping`;
      }
    }
    block.setAttribute('aria-describedby', described);
    const actions = doc.createElement('div');
    actions.className = 'recipe-editor-save-question-actions';
    const keep = makeButton(doc, 'Save and keep it on', 'primary', 'sm', () => { answerSaveQuestion(true); });
    keep.setAttribute(RECIPE_EDITOR_SAVE_ANSWER_ATTR, 'keep-on');
    keep.disabled = question.checking
      || question.error !== null
      || question.door?.state === 'refused'
      || question.door?.armed === false;
    if (warned) keep.setAttribute('aria-describedby', described);
    const off = makeButton(doc, 'Save and switch it off', 'secondary', 'sm', () => { answerSaveQuestion(false); });
    off.setAttribute(RECIPE_EDITOR_SAVE_ANSWER_ATTR, 'switch-off');
    off.disabled = question.checking;
    const cancel = makeButton(doc, 'Cancel', 'secondary', 'sm', () => { answerSaveQuestion(null); });
    cancel.setAttribute(RECIPE_EDITOR_SAVE_ANSWER_ATTR, 'cancel');
    actions.appendChild(keep);
    actions.appendChild(off);
    actions.appendChild(cancel);
    block.appendChild(actions);
    saveQuestionBlock = block;
    topbar.appendChild(block);
    return { block, details, actions, topbar };
  };

  const placeStatusLine = (): void => {
    if (!statusbarEl || !topbarEl) return;
    const desktop = desktopLayout?.matches === true;
    const status = statusbarEl.querySelector?.<HTMLElement>(`[${RECIPE_EDITOR_STATUS_ATTR}]`);
    const shortDesktop = shortDesktopLayout?.matches === true;
    const text = status?.textContent;
    const fullStatus = state.status;
    const shortReceipt = state.saveStage === 'saved' && fullStatus === savedRecipeStatus(persistedRecipeId, savedRecipe.version)
      ? `Saved v${savedRecipe.version}`
      : undefined;
    let shortIssueStatus: string | undefined;
    if (viewIssuesButton) {
      const count = state.issues.length;
      if (state.saveStage === 'idle' && fullStatus === 'Valid') {
        shortIssueStatus = `Valid · ${plural(count, 'issue')}`;
      } else if (fullStatus === RECIPE_EDITOR_INVALID_FIELDS_STATUS || fullStatus === failedRecipeCheckStatus(count)) {
        shortIssueStatus = plural(count, 'issue');
      }
    }
    const abbreviated = shortIssueStatus ?? shortReceipt;
    // Recovery can replace the visible status with a backup warning in place.
    const canAbbreviate = abbreviated !== undefined && (text === fullStatus || text === abbreviated);
    const showAbbreviated = shortDesktop && canAbbreviate;
    if (status) {
      if (canAbbreviate) {
        const label = showAbbreviated ? abbreviated : fullStatus;
        if (text !== label) status.textContent = label;
      }
      if (showAbbreviated) status.title = fullStatus;
      else status.removeAttribute('title');
    }
    const shortStatus = showAbbreviated || (shortDesktop && (
      text === RECIPE_EDITOR_UNSAVED_STATUS
      || text === 'Saving…'
      || text === RECIPE_EDITOR_HISTORY_STATUS.undo
      || text === RECIPE_EDITOR_HISTORY_STATUS.redo
    ));
    const compactIssues = showAbbreviated && shortIssueStatus !== undefined;
    const fitsHeading = compactIssues || (!viewIssuesButton && status?.getAttribute('data-state') !== 'error'
      && (shortStatus || text === 'Validating…' || text === 'Valid'));
    let destination = topbarEl;
    if (desktop && fitsHeading) {
      destination = topbarEl.querySelector<HTMLElement>('.recipe-editor-heading') ?? topbarEl;
    }

    const focused = [status, viewIssuesButton].find(control => control === doc.activeElement);
    const moved = statusbarEl.parentNode !== destination;
    if (moved) destination.appendChild(statusbarEl);
    if (viewIssuesButton) viewIssuesButton.hidden = !desktop;
    if (!desktop && viewIssuesButton && focused === viewIssuesButton) status?.focus();
    else if (moved) focused?.focus({ preventScroll: true });
  };

  const revealActiveStepId = (): void => {
    const active = doc.activeElement as HTMLElement | null;
    if (active?.getAttribute(RECIPE_EDITOR_FIELD_ATTR) === 'step_id' && host.contains(active)) {
      doc.defaultView?.requestAnimationFrame(() => {
        if (!disposed && doc.activeElement === active) {
          revealStepControl(active.closest('.recipe-editor-section'), active);
        }
      });
    }
  };

  const syncShortDesktopHeader = (): void => {
    const focused = placeHeaderFields?.();
    placeStatusLine();
    const target = placeValidationIssues?.() ?? (shortDesktopLayout?.matches ? focused : undefined);
    if (target) scrollBelowRecipeEditorTopbar(topbarEl, target, 'nearest');
    revealActiveStepId();
  };

  const syncDesktopLayout = (): void => {
    placeStatusLine();
    outline?.testMenu?.update();
    syncSampleResultsLayout();
    const desktop = desktopLayout?.matches === true;
    if (desktop) addStepShortcut?.setAttribute('aria-haspopup', 'dialog');
    else addStepShortcut?.removeAttribute('aria-haspopup');
    const dismissAdd = !desktop && (pickerDialog?.kind === 'add-position' || pickerDialog?.kind === 'add-step');
    const dismissFindStep = !desktop && pickerDialog?.kind === 'find-step';
    const restoreReferenceFocus = !desktop && pickerDialog?.kind === 'reference' ? pickerDialog.returnFocus : undefined;
    if (dismissAdd || dismissFindStep || restoreReferenceFocus) closeRecipePicker();
    const focused = doc.activeElement as HTMLElement | null;
    if (outlineQuery.trim()) {
      const resultFocus = focused && outline?.list.contains(focused) ? captureFieldFocus(focused) : null;
      refreshOutline?.();
      if (resultFocus) restoreFieldFocus({ ...resultFocus, reveal: true });
    }
    let movedFocus: HTMLElement | undefined;
    if (sampleResultReturnButton && sampleResultReturn) {
      if (!desktop && focused === sampleResultReturnButton) {
        const input = renderedStepFocusTargets.get(sampleResultReturn.stepId)?.idInput;
        input?.focus({ preventScroll: true });
        movedFocus = input;
      }
      sampleResultReturnButton.hidden = !desktop;
    }
    const trialLink = trialErrorReturn?.link;
    if (trialLink) {
      if (!desktop && focused === trialLink.button) {
        trialLink.editor.focus({ preventScroll: true });
        movedFocus = trialLink.editor;
      }
      trialLink.button.hidden = !desktop;
    }
    for (const { trigger, select } of renderedReferencePickers.values()) {
      const visible = desktop ? trigger : select;
      const hidden = desktop ? select : trigger;
      visible.hidden = false;
      if (focused === hidden) {
        visible.focus({ preventScroll: true });
        movedFocus = visible;
      }
      hidden.hidden = true;
    }
    const pickerTarget = dismissFindStep ? outlineFocusTarget() : restoreReferenceFocus?.();
    if (pickerTarget) {
      pickerTarget.focus({ preventScroll: true });
      movedFocus = pickerTarget;
    }
    for (const { moveTo, summary } of renderedStepFocusTargets.values()) {
      if (!moveTo) continue;
      if (!desktop && focused === moveTo) {
        summary.focus({ preventScroll: true });
        movedFocus = summary;
      }
      moveTo.hidden = !desktop;
    }
    const positionTrigger = addStepPositionTrigger;
    if (!desktop && (dismissAdd || focused === positionTrigger)) {
      movedFocus = addStepBtn;
      movedFocus?.focus({ preventScroll: true });
    }
    const positionField = positionTrigger?.parentElement;
    if (positionField) positionField.hidden = !desktop;
    if (collapsePrefetchBtn !== undefined) {
      if (!desktop && focused === collapsePrefetchBtn) {
        const firstPrefetch = state.recipe.prefetch_steps?.[0];
        if (firstPrefetch !== undefined) {
          movedFocus = renderedStepFocusTargets.get(firstPrefetch.id)?.summary;
          movedFocus?.focus({ preventScroll: true });
        }
      }
      collapsePrefetchBtn.hidden = !desktop;
    }
    for (const { header, afterArguments, form, input } of renderedOpArgForms) {
      if ((form.parentNode === header) === desktop) continue;
      const hadFocus = focused !== null && form.contains(focused);
      const selection = focused === input
        ? { start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection }
        : null;
      if (desktop) header.appendChild(form);
      else afterArguments.after(form);
      if (hadFocus) {
        focused.focus({ preventScroll: true });
        if (selection && selection.start !== null && selection.end !== null) {
          input.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined);
        }
        movedFocus = focused;
      }
    }
    for (const { detail, heading, button } of renderedTestStepActions) {
      if ((heading.nextElementSibling === button) === desktop) continue;
      if (desktop) heading.after(button);
      else detail.appendChild(button);
      if (focused === button) {
        button.focus({ preventScroll: true });
        movedFocus = button;
      }
    }
    movedFocus = recipeSettings?.placeDesktopControls(desktop) ?? movedFocus;
    movedFocus = placeValidationIssues?.() ?? movedFocus;
    if (movedFocus) scrollBelowRecipeEditorTopbar(topbarEl, movedFocus, 'nearest');
    placeTriggerAddForm?.();
    syncOpConditions();
    revealActiveStepId();
  };

  /** Keep outcomes in the sticky topbar. Routine desktop validation uses
   *  the title slot, and the live region announces the outcome. */
  const renderStatusLine = (): void => {
    statusbarEl = undefined;
    viewIssuesButton = undefined;
    const hasChip = state.saveStage === 'idle' && state.status === 'Valid';
    if (state.status.length === 0 && !hasChip) return;

    const bar = doc.createElement('div');
    bar.className = 'recipe-editor-statusbar';
    statusbarEl = bar;

    if (hasChip) {
      const chip = doc.createElement('span');
      chip.setAttribute(RECIPE_EDITOR_VALID_CHIP_ATTR, '');
      chip.textContent = 'Valid';
      bar.appendChild(chip);
    }

    const status = doc.createElement('div');
    status.setAttribute(RECIPE_EDITOR_STATUS_ATTR, '');
    if (state.saveStage === 'error') status.setAttribute('data-state', 'error');
    status.textContent = state.status;
    bar.appendChild(status);
    if (desktopLayout && state.issues.length > 0) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'recipe-editor-view-issues';
      button.textContent = 'View issues';
      button.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'view_issues');
      button.addEventListener('click', () => revealIssues(true));
      status.tabIndex = -1;
      viewIssuesButton = button;
      bar.appendChild(button);
    }

    placeStatusLine();
  };

  const renderIssues = (host2: HTMLElement): void => {
    issuesPanel = undefined;
    placeValidationIssues = undefined;
    const report = state.issues;
    if (expandedValidationIssues !== report) expandedValidationIssues = undefined;
    if (report.length === 0) return;
    const issues = doc.createElement('div');
    issues.setAttribute(RECIPE_EDITOR_ISSUES_ATTR, '');
    const rows = report.map(issue => {
      const row = doc.createElement('div');
      row.setAttribute(RECIPE_EDITOR_ISSUE_ATTR, '');
      row.setAttribute('data-severity', issue.severity);
      // Meaning carried by a glyph + label (not colour alone — WCAG 1.4.1).
      if (issue.severity === 'warn') {
        const badge = appendText(doc, row, 'span', '⚠ Warning');
        badge.className = 'recipe-editor-issue-badge';
      }
      if (issue.path !== undefined && issue.path.length > 0) {
        const path = makeButton(doc, issue.path, 'secondary', 'sm', () => revealIssue(issue.path!));
        path.className += ' recipe-editor-issue-path';
        path.setAttribute('aria-label', `Fix ${issue.path}`);
        row.appendChild(path);
      }
      appendText(doc, row, 'span', issue.message);
      issues.appendChild(row);
      return row;
    });
    host2.appendChild(issues);
    issuesPanel = issues;
    if (!desktopLayout) return;

    issues.setAttribute('role', 'region');
    issues.setAttribute('aria-label', 'Validation issues');
    issues.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'validation_report');
    issues.tabIndex = -1;
    issues.addEventListener('focusin', (event) => {
      if (!shortDesktopLayout?.matches || event.target === issues) return;
      const target = event.target as HTMLElement;
      // Wait for the browser's own focus scroll before clearing the sticky toolbar.
      doc.defaultView?.requestAnimationFrame(() => {
        if (!disposed && issuesPanel === issues && shortDesktopLayout.matches && doc.activeElement === target) {
          scrollBelowRecipeEditorTopbar(topbarEl, target, 'nearest');
        }
      });
    });
    const errors = rows.filter(row => row.getAttribute('data-severity') === 'error');
    const others = rows.filter(row => row.getAttribute('data-severity') !== 'error');
    const warnings = report.filter(issue => issue.severity === 'warn').length;
    const ordered = [...errors, ...others];
    const counts = doc.createElement('span');
    counts.className = 'recipe-editor-issue-counts';
    counts.textContent = `${plural(errors.length, 'error')} · ${plural(warnings, 'warning')}`;
    const compactControls = doc.createElement('div');
    compactControls.className = 'recipe-editor-issue-controls';

    const previewCount = 2;
    const remaining = ordered.length - previewCount;
    let more: {
      panel: HTMLDetailsElement;
      summary: HTMLElement;
      body: HTMLElement;
      toggle: HTMLButtonElement;
      syncDisclosure: () => void;
    } | undefined;
    if (remaining > 0) {
      const panel = doc.createElement('details');
      panel.className = 'recipe-editor-more-issues';
      panel.open = expandedValidationIssues === report;
      const summary = doc.createElement('summary');
      const caption = (open: boolean): string => open
        ? `Hide ${plural(remaining, 'issue')}`
        : `Show ${plural(remaining, 'more issue')}`;
      const label = appendText(doc, summary, 'span', '');
      const body = doc.createElement('div');
      body.className = 'recipe-editor-more-issue-list';
      body.id = `recipe-validation-more-${++recipeValidationReportSerial}`;
      panel.append(summary, body);
      const toggle = doc.createElement('button');
      toggle.type = 'button';
      toggle.className = 'recipe-editor-issue-toggle';
      toggle.setAttribute('aria-controls', body.id);
      compactControls.appendChild(toggle);
      const syncDisclosure = (): void => {
        expandedValidationIssues = panel.open ? report : undefined;
        const text = caption(panel.open);
        label.textContent = text;
        toggle.textContent = text;
        toggle.setAttribute('aria-expanded', String(panel.open));
      };
      toggle.addEventListener('click', () => {
        panel.open = !panel.open;
        syncDisclosure();
      });
      // Capture the choice even when a repaint precedes the native toggle event.
      summary.addEventListener('click', () => { expandedValidationIssues = panel.open ? undefined : report; });
      panel.addEventListener('toggle', () => {
        if (panel.isConnected) syncDisclosure();
      });
      syncDisclosure();
      more = { panel, summary, body, toggle, syncDisclosure };
    }

    let placedLayout: 'stacked' | 'desktop' | 'compact' = 'stacked';
    placeValidationIssues = () => {
      const desktop = desktopLayout.matches;
      const compact = desktop && shortDesktopLayout?.matches === true;
      const layout = compact ? 'compact' : desktop ? 'desktop' : 'stacked';
      if (placedLayout === layout) return undefined;
      const active = doc.activeElement as HTMLElement | null;
      const focused = active && issues.contains(active) ? active : null;
      placedLayout = layout;
      issues.classList.toggle('recipe-editor-issues--compact', compact);
      if (desktop) {
        more?.body.replaceChildren(...ordered.slice(previewCount));
        const preview = ordered.slice(0, previewCount);
        if (compact) {
          compactControls.prepend(counts);
          issues.replaceChildren(compactControls, ...preview, ...(more ? [more.panel] : []));
        } else {
          more?.summary.appendChild(counts);
          issues.replaceChildren(...preview, more?.panel ?? counts);
        }
      } else {
        issues.replaceChildren(...rows);
      }
      if (!focused) return undefined;
      if (desktop && more?.body.contains(focused) && !more.panel.open) {
        more.panel.open = true;
        more.syncDisclosure();
      }
      let target = focused;
      if (more && (focused === more.summary || focused === more.toggle)) {
        target = compact ? more.toggle : desktop ? more.summary : issues;
      }
      target.focus({ preventScroll: true });
      return target;
    };
    placeValidationIssues();
  };

  // ────────────────────────────────────────────────────────────
  // Full render
  // ────────────────────────────────────────────────────────────
  const rerender = (): void => {
    if (disposed) return;
    // The save's question is about the draft it was asked for: any change to
    // it (a structural edit, undo or redo, a load) closes it here, before the
    // focus is read, so a focus inside it goes back to Save.
    if (saveQuestion !== null && saveQuestion.epoch !== state.editEpoch) saveQuestion = null;
    const activeBeforeRender = (
      doc.activeElement as HTMLElement | null | undefined
    ) ?? null;
    let restoreActiveField = pendingFieldFocus;
    pendingFieldFocus = null;
    if (activeBeforeRender !== null) {
      const testMenu = outline?.testMenu;
      const focusTarget = testMenu?.element.contains(activeBeforeRender) ? testMenu.trigger : activeBeforeRender;
      const capturedField = captureFieldFocus(focusTarget);
      if (capturedField !== null) {
        if (
          outline?.nav.contains?.(activeBeforeRender)
          || activeBeforeRender.hasAttribute(RECIPE_EDITOR_MAIL_TEMPLATE_NAME_ATTR)
          || activeBeforeRender.hasAttribute(RECIPE_EDITOR_MAIL_TEMPLATE_ADD_ATTR)
        ) capturedField.reveal = true;
        restoreActiveField = capturedField;
      }
    }
    const restoreStepShortcut = restoreActiveField?.fieldKey === 'current_step_shortcut';
    const restoreStepId = restoreStepShortcut ? lastFocusedStepCard?.getAttribute(RECIPE_EDITOR_ROW_ATTR) : undefined;
    const restoreTestFocus = (testRunBtn !== undefined && activeBeforeRender === testRunBtn)
      || (testCancelBtn !== undefined && activeBeforeRender === testCancelBtn);
    const restoreViewResultsFocus = testViewResultsBtn !== undefined && activeBeforeRender === testViewResultsBtn;
    const restorePrefetchFocus = collapsePrefetchBtn !== undefined && activeBeforeRender === collapsePrefetchBtn;
    const restoreTrialFocus = activeBeforeRender?.hasAttribute?.(RECIPE_EDITOR_TRIAL_STATUS_ATTR) === true;
    const previousTrialStatus = restoreTrialFocus && desktopLayout?.matches
      ? activeBeforeRender?.getBoundingClientRect()
      : undefined;
    const revealFocusedTrialStatus = previousTrialStatus !== undefined
      && previousTrialStatus.top >= (topbarEl?.getBoundingClientRect().bottom ?? 0)
      && previousTrialStatus.bottom <= (doc.defaultView?.innerHeight ?? 0);
    const inSaveQuestion = saveQuestionBlock !== undefined
      && activeBeforeRender !== null
      && saveQuestionBlock.contains?.(activeBeforeRender) === true;
    const questionClaims = saveQuestionClaimsFocus;
    saveQuestionClaimsFocus = false;
    if (pendingActionFocus === 'save-question'
      && saveQuestion !== null
      && (questionClaims
        || activeBeforeRender === null
        || activeBeforeRender === doc.body
        || activeBeforeRender === saveBtn
        || inSaveQuestion)) {
      // A question just asked takes the focus; one just checked takes it from
      // Save (a click focuses Save in a browser) or the question, never from
      // a field the owner went to while it was checking.
      if (questionClaims) restoreActiveField = null;
    } else if (activeBeforeRender === validateBtn) {
      pendingActionFocus = 'validate';
    } else if (activeBeforeRender === saveBtn) {
      pendingActionFocus = 'save';
    } else if (activeBeforeRender === collapseAllBtn) {
      pendingActionFocus = 'collapse-all';
    } else if ([...webhookAuthorityBtns.values()].includes(activeBeforeRender as HTMLButtonElement)) {
      pendingActionFocus = 'webhook-authority';
      pendingWebhookAuthority = [...webhookAuthorityBtns.entries()]
        .find(([, button]) => button === activeBeforeRender)?.[0] ?? null;
    } else if (inSaveQuestion) {
      pendingActionFocus = saveQuestion === null ? 'save' : 'save-question';
    } else if (
      activeBeforeRender !== null
      && activeBeforeRender !== doc.body
      && activeBeforeRender.isConnected
    ) {
      pendingActionFocus = null;
    }
    const outlineScroll = outline?.list.scrollTop ?? 0;
    const outlineRailScroll = outline?.nav.scrollTop ?? 0;
    if (outline) {
      if (outline.disclosure.hasAttribute('open')) panelOpen.add('outline');
      else panelOpen.delete('outline');
    }
    disposeOutlineLayout?.();
    disposeBindingsLayout?.();
    disposeMailTemplatesLayout?.();
    disposeSaveQuestionLayout?.();
    disposeSaveQuestionLayout = undefined;
    stepsToolbarLayout?.dispose();
    stepsToolbarLayout = undefined;
    triggerAddResize?.disconnect();
    sampleResultsResize?.disconnect();
    disposeSampleLayout?.();
    if (sampleResultReturn && (!testResult?.steps.includes(sampleResultReturn.result)
      || !locateStep(sampleResultReturn.stepId))) {
      clearSampleResultReturn();
    }
    sampleResultReturnButton = undefined;
    if (trialErrorReturn && trialResult?.errors?.includes(trialErrorReturn.error)) {
      trialErrorReturn.link = undefined;
    } else {
      trialErrorReturn = undefined;
    }
    stopOpConditionsLayout();
    recipeSettings?.dispose();
    clearChildren(content);
    renderedReferencePickers.clear();
    validationFields.clear();
    renderedStepFocusTargets = new Map();
    renderedConditionFocusTargets = new Map();
    renderedOpArgFocusTargets = new Map();
    renderedOpArgDraftTargets = new Map();
    renderedOpArgForms.length = 0;
    renderedTestStepActions.length = 0;
    renderedTriggerFocusTargets = new Map();
    triggerAddFocusTarget = undefined;
    placeTriggerAddForm = undefined;
    collapsePrefetchBtn = undefined;
    webhookAuthorityBtn = undefined;
    webhookAuthorityBtns.clear();

    // Slim sticky header.
    const topbar = doc.createElement('section');
    topbar.className = 'recipe-editor-topbar';
    topbar.setAttribute('aria-label', 'Recipe editor buttons');

    const header = doc.createElement('div');
    header.className = 'recipe-editor-header';

    const heading = doc.createElement('div');
    heading.className = 'recipe-editor-heading';
    const eyebrow = appendText(doc, heading, 'span', 'Recipe workspace');
    eyebrow.className = 'recipe-editor-eyebrow';
    routeHeading = appendText(doc, heading, 'h1', 'Recipe editor');
    routeHeading.setAttribute(RECIPE_EDITOR_HEADING_ATTR, '');
    routeHeading.tabIndex = -1;
    const currentContext = doc.createElement('span');
    currentContext.className = 'recipe-editor-current-context';
    currentContext.hidden = true;
    heading.appendChild(currentContext);
    const currentName = appendText(doc, currentContext, 'span', '');
    currentName.className = 'recipe-editor-current-name';
    let stepShortcutTarget: HTMLElement | undefined;
    const focusStepHeader = (target: HTMLElement): void => {
      target.focus({ preventScroll: true });
      revealStepControl(target.closest('.recipe-editor-section--steps'), target);
    };
    const stepShortcut = doc.createElement('button');
    stepShortcut.type = 'button';
    stepShortcut.className = 'recipe-editor-current-step';
    stepShortcut.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'current_step_shortcut');
    stepShortcut.hidden = true;
    stepShortcut.addEventListener('click', () => {
      const target = stepShortcutTarget;
      if (target?.isConnected) focusStepHeader(target);
      updateStepContext();
    });
    stepShortcut.addEventListener('focusout', () => stepsToolbarLayout?.scheduleShortcuts());
    currentContext.appendChild(stepShortcut);
    const updateStepContext = (restoreShortcutFocus = false): void => {
      const shortcutFocused = restoreShortcutFocus || doc.activeElement === stepShortcut;
      const visible = currentContext.hidden ? undefined : visibleFocusedStep();
      const card = shortcutFocused ? lastFocusedStepCard : visible?.card;
      const summary = card?.isConnected ? card.querySelector<HTMLElement>(':scope > summary') : null;
      const id = card?.getAttribute(RECIPE_EDITOR_ROW_ATTR);
      if (!currentContext.hidden && summary && id && card?.hasAttribute('open')
        && (shortcutFocused || (visible && summary.getBoundingClientRect().top < visible.top))) {
        stepShortcutTarget = summary;
        const label = `Step: ${id}`;
        if (stepShortcut.textContent !== label) {
          stepShortcut.textContent = label;
          stepShortcut.title = `Go to the header for ${id}`;
        }
        stepShortcut.hidden = false;
        if (restoreShortcutFocus) stepShortcut.focus({ preventScroll: true });
        return;
      }
      if (shortcutFocused) {
        if (summary) focusStepHeader(summary);
        else routeHeading?.focus({ preventScroll: true });
      }
      stepShortcutTarget = undefined;
      stepShortcut.hidden = true;
    };
    const updateCurrentName = (): void => {
      const name = state.recipe.metadata.name.trim() || state.recipe.recipe_id;
      currentName.textContent = name;
      currentName.setAttribute('title', name);
    };
    updateCurrentName();
    const subtitle = appendText(
      doc,
      heading,
      'span',
      'Build it, check it, and save it.',
    );
    subtitle.className = 'recipe-editor-subtitle';
    header.appendChild(heading);

    const idField = doc.createElement('div');
    idField.className = 'recipe-editor-field';
    appendText(doc, idField, 'label', 'Recipe id');
    const idInput = makeTextInput(doc, state.recipe.recipe_id, 'recipe_id', (next) => {
      state.recipe = { ...state.recipe, recipe_id: next };
      updateCurrentName();
      markDirty();
    });
    idInput.setAttribute(RECIPE_EDITOR_RECIPE_ID_ATTR, '');
    idInput.setAttribute('aria-label', 'Recipe id');
    idField.appendChild(idInput);
    header.appendChild(idField);

    const nameField = doc.createElement('div');
    nameField.className = 'recipe-editor-field';
    appendText(doc, nameField, 'label', 'Name');
    const nameInput = makeTextInput(doc, state.recipe.metadata.name, 'recipe_name', (next) => {
      state.recipe = {
        ...state.recipe,
        metadata: { ...state.recipe.metadata, name: next },
      };
      updateCurrentName();
      markDirty();
    });
    nameInput.setAttribute(RECIPE_EDITOR_RECIPE_NAME_ATTR, '');
    nameInput.setAttribute('aria-label', 'Recipe name');
    nameField.appendChild(nameInput);
    header.appendChild(nameField);

    topbar.appendChild(header);

    const actions = doc.createElement('div');
    actions.className = 'recipe-editor-actions';

    // Label set by the syncActionLabels() call below — one owner for the text.
    dirtyCue = doc.createElement('span');
    dirtyCue.className = 'recipe-editor-dirty-dot';
    dirtyCue.setAttribute(RECIPE_EDITOR_DIRTY_ATTR, '');
    actions.appendChild(dirtyCue);
    const findStep = makeButton(doc, 'Find step', 'secondary', 'sm', openFindStepPicker);
    findStep.setAttribute('aria-haspopup', 'dialog');
    findStep.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'find_step');
    findStep.hidden = true;
    findStepBtn = findStep;
    actions.appendChild(findStep);
    const addShortcut = makeButton(doc, 'Add step…', 'secondary', 'sm', openAddStep);
    if (desktopLayout?.matches) addShortcut.setAttribute('aria-haspopup', 'dialog');
    addShortcut.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'add_step_shortcut');
    addShortcut.hidden = desktopLayout?.matches === true;
    addStepShortcut = addShortcut;
    actions.appendChild(addShortcut);
    undoBtn = makeButton(doc, 'Undo', 'secondary', 'sm', () => changeHistory('undo'));
    undoBtn.setAttribute('title', 'Undo (⌘Z or Ctrl+Z)');
    undoBtn.setAttribute('data-recued-recipe-undo', ''); actions.appendChild(undoBtn);
    redoBtn = makeButton(doc, 'Redo', 'secondary', 'sm', () => changeHistory('redo'));
    redoBtn.setAttribute('title', 'Redo (⌘⇧Z or Ctrl+Shift+Z)');
    redoBtn.setAttribute('data-recued-recipe-redo', ''); actions.appendChild(redoBtn);

    const saveActions = doc.createElement('div');
    saveActions.className = 'recipe-editor-save-actions';
    actions.appendChild(saveActions);
    if (options.tryCaller) {
      const tryBtn = makeButton(doc, trialRunning ? 'Trying…' : 'Try it', 'secondary', 'sm', runTrial);
      tryBtn.setAttribute(RECIPE_EDITOR_TRY_ATTR, '');
      tryBtn.setAttribute('title', 'Run this recipe once in your browser, asking before each change');
      tryBtn.setAttribute('aria-busy', String(trialRunning)); tryBtn.setAttribute('aria-disabled', String(trialRunning));
      saveActions.appendChild(tryBtn);
    }
    validateBtn = makeButton(doc, 'Validate', 'secondary', 'sm', runValidate);
    validateBtn.setAttribute(RECIPE_EDITOR_VALIDATE_ATTR, '');
    validateBtn.setAttribute('title', 'Check this Recipe without saving');
    saveActions.appendChild(validateBtn);

    // Wrapped: a click's event must never reach runSave's answer.
    saveBtn = makeButton(doc, saveLabel(), 'primary', 'sm', () => { runSave(); });
    saveBtn.setAttribute(RECIPE_EDITOR_SAVE_ATTR, '');
    saveBtn.setAttribute('title', 'Save Recipe (⌘S or Ctrl+S)');
    saveActions.appendChild(saveBtn);

    topbar.appendChild(actions);
    const review = renderSaveQuestion(topbar);
    const identityFields = doc.createElement('div');
    identityFields.className = 'recipe-editor-identity-fields';
    identityFields.hidden = true;
    topbarEl = topbar;
    content.appendChild(topbar);
    content.appendChild(identityFields);
    placeHeaderFields = () => {
      const compact = shortDesktopLayout?.matches === true;
      const destination = compact ? identityFields : header;
      if (idField.parentNode === destination) return undefined;
      const active = doc.activeElement;
      const movingInput = [idInput, nameInput].find(input => input === active);
      const focus = movingInput ? captureFieldFocus(movingInput) : null;
      topbar.className = compact ? 'recipe-editor-topbar recipe-editor-topbar--compact' : 'recipe-editor-topbar';
      currentContext.hidden = !compact;
      destination.appendChild(idField);
      destination.appendChild(nameField);
      identityFields.hidden = !compact;
      updateStepContext(active === stepShortcut);
      return focus && restoreFieldFocus(focus) ? movingInput : undefined;
    };
    placeHeaderFields();
    renderStatusLine();

    syncActionLabels();

    // Issues sit at the top of the content, right under the sticky topbar
    // that reports them — not below the step list.
    renderIssues(content);

    const recovery = renderRecovery(); if (recovery) content.appendChild(recovery);
    const workspace = doc.createElement('div'); workspace.className = 'recipe-editor-workspace';
    outline = renderOutline(topbar, findStep);
    workspace.appendChild(outline.nav);
    const body = doc.createElement('div'); workspace.appendChild(body); content.appendChild(workspace);
    recipeSettings = renderRecipeSettings({
      document: doc,
      get recipe() { return state.recipe; },
      selectedInput: selectedRecipeInput,
      selectInput(name) { selectedRecipeInput = name; },
      revealField(target) { scrollBelowRecipeEditorTopbar(topbarEl, target, 'nearest'); },
      change(recipe, rebuild, focusInput) {
        if (rebuild) {
          for (const key of Object.keys(fieldDrafts)) {
            const [owner, field] = JSON.parse(key) as [string, string];
            if (owner) continue;
            if ((field.startsWith('variables.') && !Object.hasOwn(recipe.variables ?? {}, field.slice(10)))
              || (field.startsWith('auto_run.') && !recipe.auto_run)) delete fieldDrafts[key];
          }
          const added = Object.keys(recipe.variables ?? {}).find(key => !Object.hasOwn(state.recipe.variables ?? {}, key));
          const nextInput = added ?? focusInput;
          if (nextInput !== undefined) selectedRecipeInput = nextInput;
          const intervalChanged = Boolean(state.recipe.auto_run) !== Boolean(recipe.auto_run);
          pendingFieldFocus = { fieldKey: nextInput !== undefined ? `variables.${nextInput}` : intervalChanged
            ? recipe.auto_run ? 'auto_run.interval_ms' : 'auto_run_enabled' : 'variable_new_name',
            occurrence: 0, selectionStart: null, selectionEnd: null, reveal: true };
          panelOpen.add('settings'); mutateAndRerender(recipe);
        }
        else state.recipe = recipe;
      },
      value: valueField,
    });
    rememberPanel(recipeSettings.section, 'settings');
    body.appendChild(recipeSettings.section);
    recipeSettings.placeDesktopControls(desktopLayout?.matches === true);
    renderWebhooksSection(body);
    const mailTemplateNames = mailTemplateVariableNames(state.recipe);
    const showsMailTemplates = mailTemplateNames.length > 0
      || (state.recipe.event_triggers ?? []).some(isMailFactTrigger);
    renderTriggersSection(body, showsMailTemplates);
    if (state.recipe.auto_run || state.recipe.trigger_steps?.length) {
      renderStepsSection(body, 'Trigger steps', 'trigger_steps', [buildAddStepControl('trigger_steps').element]);
    }
    if ((state.recipe.prefetch_steps?.length ?? 0) > 0) {
      const prefetch = renderStepsSection(body, 'Prefetch', 'prefetch_steps', []);
      collapsePrefetchBtn = buildCollapsePrefetchControl(prefetch.section);
      if (collapsePrefetchBtn !== undefined) prefetch.toolbar.appendChild(collapsePrefetchBtn);
    }
    const steps = renderStepsSection(body, 'Steps', 'steps', [buildCollapseAllControl(), buildAddStepControl().element]);
    syncStepCollapseLabels();
    disposeBindingsLayout = renderBindingsSection(body);
    disposeMailTemplatesLayout = showsMailTemplates ? renderMailTemplatesSection(body, mailTemplateNames) : undefined;
    const sampleTest = renderTestPanel();
    body.appendChild(sampleTest.section);
    if (options.tryCaller) body.appendChild(renderTrialPanel());
    if (trialErrorReturn && (!trialErrorReturn.link || !trialErrorReturn.repair.isConnected)) {
      clearTrialErrorReturn();
    }
    if (regressionPanel) {
      body.appendChild(regressionPanel.element);
      regressionPanel.setTopbar(topbar);
    }
    if (capturePanel) body.appendChild(capturePanel.element);
    if (releasePanel) {
      releasePanel.element.querySelector?.('summary')?.setAttribute(RECIPE_EDITOR_FIELD_ATTR, 'release_heading');
      body.appendChild(releasePanel.element);
      releasePanel.setTopbar(topbar);
    }
    syncOpConditions();
    syncSampleResultsLayout();
    if (restoreTestFocus || restoreViewResultsFocus) {
      const target = restoreViewResultsFocus && testViewResultsBtn?.hidden === false ? testViewResultsBtn : testRunBtn;
      target?.focus?.({ preventScroll: true });
    }
    if (restoreTrialFocus) focusTrialStatus(revealFocusedTrialStatus);
    for (const issue of state.issues) {
      if (!issue.path) continue;
      const destination = issueDestination(issue.path);
      const scope = destination.stepId
        ? Array.from(host.querySelectorAll?.<HTMLElement>(`[${RECIPE_EDITOR_ROW_ATTR}]`) ?? [])
          .find(el => el.getAttribute(RECIPE_EDITOR_ROW_ATTR) === destination.stepId)
        : host;
      const field = Array.from(scope?.querySelectorAll?.<HTMLElement>(`[${RECIPE_EDITOR_FIELD_ATTR}]`) ?? [])
        .find(el => el.getAttribute(RECIPE_EDITOR_FIELD_ATTR) === destination.field);
      if (field?.parentElement) {
        const draftKey = JSON.stringify([destination.stepId ?? '', destination.field]);
        if (fieldDrafts[draftKey]?.error === issue.message) continue;
        if (issue.severity === 'error') {
          field.setAttribute('aria-invalid', 'true');
          validationFields.set(field, draftKey);
        }
        const message = appendText(doc, field.parentElement, 'span', issue.message);
        message.className = 'recipe-editor-field-error';
        message.setAttribute('data-recued-recipe-validation-message', '');
      }
    }
    recipeSettings.refreshInputErrors();
    recipeSettings.observeOutputLayout(topbar, desktopLayout);
    if (review) disposeSaveQuestionLayout = observeRecipeSaveReviewLayout(review, desktopLayout);

    disposeOutlineLayout = outline.observeLayout();
    stepsToolbarLayout = observeRecipeStepsToolbar(steps.section, steps.toolbar, topbar, addStepBtn, addShortcut, updateStepContext);
    outline.list.scrollTop = outlineScroll;
    outline.nav.scrollTop = outlineRailScroll;
    const ownedAction: HTMLElement | undefined = pendingActionFocus === 'validate'
      ? validateBtn
      : pendingActionFocus === 'save'
        ? saveBtn
        : pendingActionFocus === 'collapse-all'
          ? collapseAllBtn
          : pendingActionFocus === 'webhook-authority'
            // The button pressed, else the one drawn in its place (after
            // "Switch off webhook", "Switch on webhook").
            ? (pendingWebhookAuthority === null ? undefined : webhookAuthorityBtns.get(pendingWebhookAuthority))
              ?? webhookAuthorityBtn
            : pendingActionFocus === 'save-question'
              ? saveQuestionBlock
              : undefined;
    if (ownedAction !== undefined && (ownedAction as { disabled?: boolean }).disabled !== true) {
      pendingActionFocus = null;
      ownedAction.focus({ preventScroll: true });
    } else if (restorePrefetchFocus && collapsePrefetchBtn?.hidden === false) {
      collapsePrefetchBtn.focus({ preventScroll: true });
    }
    if (restoreStepShortcut) {
      lastFocusedStepCard = restoreStepId
        ? renderedStepFocusTargets.get(restoreStepId)?.summary.parentElement ?? undefined
        : undefined;
      updateStepContext(true);
    } else if (restoreActiveField !== null) {
      restoreFieldFocus(restoreActiveField);
    }
    if (pendingAddedOpArgFocus !== null) {
      const pending = pendingAddedOpArgFocus;
      pendingAddedOpArgFocus = null;
      const target = renderedOpArgFocusTargets.get(
        `${pending.stepId}\u0000${pending.argName}`,
      );
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'nearest' });
    }
    if (pendingRemovedOpArgFocus !== null) {
      const pending = pendingRemovedOpArgFocus;
      pendingRemovedOpArgFocus = null;
      const target = pending.argName === null
        ? renderedOpArgDraftTargets.get(pending.stepId)
        : renderedOpArgFocusTargets.get(
            `${pending.stepId}\u0000${pending.argName}`,
          );
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: 'nearest' });
    }
    if (pendingStepActionFocus !== null) {
      const pending = pendingStepActionFocus;
      pendingStepActionFocus = null;
      const targets = renderedStepFocusTargets.get(pending.stepId);
      if (targets !== undefined) {
        const action = pending.action === 'move-up'
          ? targets.moveUp
          : targets.moveDown;
        const target = action.disabled ? targets.summary : action;
        target.focus({ preventScroll: true });
        if (desktopLayout?.matches) {
          revealStepControl(targets.summary.closest('.recipe-editor-section--steps'), targets.summary, target);
        }
      }
    }
    if (pendingAddedStepFocusId !== null) {
      const stepId = pendingAddedStepFocusId;
      pendingAddedStepFocusId = null;
      renderedStepFocusTargets.get(stepId)?.idInput.focus({
        preventScroll: true,
      });
    }
    if (pendingRemovedStepFocus !== null) {
      const pending = pendingRemovedStepFocus;
      pendingRemovedStepFocus = null;
      const target = pending.stepId === null
        ? addStepBtn
        : renderedStepFocusTargets.get(pending.stepId)?.summary;
      target?.focus({ preventScroll: true });
      if (target && desktopLayout?.matches) {
        revealStepControl(target.closest('.recipe-editor-section'), target);
      }
    }
    if (pendingRenamedStepFocus !== null) {
      const pending = pendingRenamedStepFocus;
      pendingRenamedStepFocus = null;
      const targets = renderedStepFocusTargets.get(pending.stepId);
      if (targets !== undefined) {
        const target = pending.target === 'previous'
          ? targets.idInput.parentElement?.querySelector<HTMLButtonElement>(
            '.recipe-editor-sample-return:not([hidden])',
          ) ?? targets.summary
          : pending.target === 'next'
            ? [targets.moveUp, targets.moveDown, targets.remove]
              .find((action) => !action.disabled)
            : targets.idInput;
        target?.focus({ preventScroll: true });
        if (target && desktopLayout?.matches) {
          revealStepControl(targets.summary.closest('.recipe-editor-section'), targets.summary, target);
        }
      }
    }
    if (pendingConditionFocus !== null) {
      const pending = pendingConditionFocus;
      pendingConditionFocus = null;
      const targets = renderedConditionFocusTargets.get(pending.conditionKey);
      const target = pending.part === 'field' ? targets?.field : targets?.operator;
      target?.focus({ preventScroll: true });
    }
    if (pendingTriggerFocus !== null) {
      const pending = pendingTriggerFocus;
      pendingTriggerFocus = null;
      const target = pending.index === null
        ? triggerAddFocusTarget
        : renderedTriggerFocusTargets.get(pending.index);
      if (target) focusTriggerControl(target);
    }
    // Install after restoring focus so a sample reply can't scroll back to the test.
    disposeSampleLayout = observeRecipeSampleLayout({ ...sampleTest, topbar }, desktopLayout, shortDesktopLayout);
  };

  if (options.regressionCaller && options.initialRecipe) regressionPanel = createRecipeRegressionPanel({
    document: doc,recipeId: options.initialRecipe.recipe_id,caller: options.regressionCaller,
    announce,
    revealResult: (target, block) => scrollBelowRecipeEditorTopbar(topbarEl, target, block),
    workingStep: { exists: hasWorkingStep, reveal: revealWorkingStep },
    changed: () => { capturePanel?.refreshAvailability(); syncActionLabels(); },
    getRecipe: () => {
      if (blockInvalidFields()) throw new Error('Fix unfinished recipe fields before running saved tests.');
      return state.recipe;
    },
  });
  if (options.captureCaller && options.regressionCaller && options.initialRecipe) capturePanel = createRecipeRunCapturePanel({
    document: doc,recipeId: options.initialRecipe.recipe_id,caller: options.captureCaller,regressionCaller: options.regressionCaller,
    failedRunId: options.failedRunId,
    reveal: (target) => scrollBelowRecipeEditorTopbar(topbarEl, target, 'start'),
    testsBusy: () => !!regressionPanel && (regressionPanel.hasUnsavedChanges() || regressionPanel.hasInFlightWork()),
    savedTest: {
      canOpen: (caseId, minimumRevision) => regressionPanel?.canOpenSavedCase(caseId, minimumRevision) === true,
      open: (caseId, minimumRevision) => regressionPanel?.openSavedCase(caseId, minimumRevision),
    },
    imported: () => {
      if (regressionPanel && !regressionPanel.hasUnsavedChanges() && !regressionPanel.hasInFlightWork()) {
        void regressionPanel.load(undefined, desktopLayout?.matches);
      }
    },
    changed: syncActionLabels,
  });
  if (options.releaseCaller && options.initialRecipe) releasePanel = createRecipeReleasePanel({
    document: doc,recipeId: options.initialRecipe.recipe_id,caller: options.releaseCaller,
    ...(options.releaseInitial ? { initial: options.releaseInitial } : {}),
    getRecipe: () => {
      if (blockInvalidFields()) throw new Error('Fix unfinished recipe fields before saving or reviewing a release draft.');
      return state.recipe;
    },
    hasUnsavedChanges: () => state.dirty,
    // D-201 Slice 10BD (10AY finding 13) — adopted, as every other road into the
    // editor is: loaded as written, a draft without `variables` saved none, and
    // draft recovery, which needs them, dropped the edits made after it.
    loadRecipe(recipe) {
      const adopted = adoptRecipe(recipe)!;
      mailTemplateNameDraft = '';
      for (const key of Object.keys(fieldDrafts)) delete fieldDrafts[key];
      state.recipe = structuredClone(adopted); state.editEpoch++; state.dirty = false;
      savedRecipe = structuredClone(adopted); history.record({ recipe: state.recipe,fields: {} }); history.breakGroup();
      persistDraft(); rerender();
    },
    draftSaved(recipe,unchanged,warnings) {
      // D-201 Slice 10BD (10AY finding 12) — as the editor holds it.
      if (unchanged && sameAdoptedRecipe(state.recipe, recipe)) {
        savedRecipe = structuredClone(adoptRecipe(recipe)!); state.dirty = false; state.saveStage = 'saved';
        // D-201 Slice 10BL (10BF finding 18) — a recovery copy the owner has not
        // restored or discarded stays offered, and stored: an activation, or a
        // draft saved with no edits, deleted it unasked.
        history.breakGroup();
        if (recoveredDraft === null) persistDraft();
      }
      // What the save says of the draft, as an ordinary save lists it; an activation says nothing of its own.
      if (warnings !== undefined) state.issues = warnings.map((message) => ({ message, severity: 'warn' }));
      state.status = `Release draft saved${warnings?.length ? ` with ${plural(warnings.length, 'warning')}` : ''}. The active recipe changes only after testing and activation.`;
      rerender();
    },
    activated(sequence) { state.status = `Activated release ${sequence}.`; rerender(); },
    changed: syncActionLabels,
  });
  const initialStep = options.initialStepId ? locateStep(options.initialStepId) : undefined;
  if (options.initialStepId && !initialStep) {
    state.status = 'That step is no longer in this recipe.';
  }
  rerender();
  if (initialStep) {
    revealIssue(`${initialStep.key}[${initialStep.index}].op`);
  } else if (focusHeadingOnMount) {
    routeHeading?.focus?.({ preventScroll: true });
  }
  void options.mailTemplatesCaller?.().then(({ templates }) => {
    if (disposed) return;
    authorTemplates = templates;
    if (mailTemplateVariableNames(state.recipe).length > 0) rerender();
  }, () => {
    // No list: a setting keeps its starter, and offers no copy.
    if (disposed) return;
    authorTemplates = [];
  });
  // D-333 — the copies made in Kitchen; the dependency section offers each switch.
  void options.packCopiesCaller?.().then(({ copies }) => {
    if (disposed) return;
    packCopies = copies;
    const deps = state.recipe.depends_on ?? [];
    if (copies.some((entry) => deps.includes(entry.copy_of) || deps.includes(entry.pack_ref))) rerender();
  }, () => { /* no switch is offered */ });
  void options.mailFactTypesCaller?.().then(({ types }) => {
    if (disposed) return;
    ownedMailFactKinds = types;
    ownedMailFactKindsKnown = 'loaded';
    if ((state.recipe.event_triggers ?? []).some(isMailFactTrigger)) rerender();
  }, () => {
    // The pickers keep the built-in kinds, and a kind the recipe names is not
    // called missing: it may be one of the owner's.
    if (disposed) return;
    ownedMailFactKindsKnown = 'unread';
    if ((state.recipe.event_triggers ?? []).some(isMailFactTrigger)) rerender();
  });

  // Cmd/Ctrl+S saves — the reflex every editor user has. Scoped and gated:
  // the listener sits on the document (a focused field must not swallow it),
  // but persistent surfaces OUTSIDE the route (chat drawer, approvals
  // popover) survive alongside it, so only act when focus is on the editor
  // or nowhere in particular; skip while a validate/save is in flight; and
  // only save DIRTY work — recipe.save mints a new version per call, so a
  // clean reflex-save must be a no-op, not a version bump.
  const onKeydown = (event: KeyboardEvent): void => {
    if (regressionPanel?.element.contains(event.target as Node) || capturePanel?.element.contains(event.target as Node) || releasePanel?.element.contains(event.target as Node)) return;
    if (event.isComposing || pickerDialog?.element.open) return;
    if (!(event.metaKey || event.ctrlKey)) return;
    if (!['s', 'z', 'y'].includes(event.key.toLowerCase())) return;
    const target = event.target as Node | null;
    const scoped =
      target === null
      || target === (doc as Partial<Document>).body
      || typeof host.contains !== 'function'
      || host.contains(target);
    if (!scoped) return;
    const fieldKey = (target as HTMLElement | null)?.getAttribute?.(RECIPE_EDITOR_FIELD_ATTR);
    const deferredValue = (target as HTMLElement | null)?.getAttribute?.('data-recued-recipe-deferred-value');
    if (event.key.toLowerCase() !== 's' && deferredValue !== null && deferredValue !== undefined
      && (target as HTMLInputElement).value !== deferredValue) return;
    // These inputs edit UI drafts rather than the recipe. Keep their native
    // text undo instead of unexpectedly undoing an unrelated recipe edit.
    if (event.key.toLowerCase() !== 's' && fieldKey && [
      'test_sample', 'outline_search', 'variable_new_name', 'new_ingredient_input',
      'op_arg_name', 'add_name', 'conn_var_new_name', 'event_trigger_add_event',
    ].includes(fieldKey)) return;
    event.preventDefault();
    if (event.key.toLowerCase() !== 's') {
      changeHistory(event.key.toLowerCase() === 'y' || event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (rpcInFlight) return;
    if (state.saveStage === 'saving' || state.saveStage === 'validating') return;
    // Flush the in-progress field edit first — commit handlers run on
    // 'change', which a keyboard save would otherwise bypass (an uncommitted
    // step-id rename would silently save the OLD id).
    const active = (doc as Partial<Document>).activeElement as
      | (Node & HTMLElement & { blur?: () => void })
      | null
      | undefined;
    pendingFieldFocus = active === null || active === undefined
      ? null
      : captureFieldFocus(active);
    if (pendingFieldFocus === null) pendingActionFocus = 'save';
    active?.blur?.();
    if (!state.dirty) {
      if (pendingFieldFocus !== null) {
        restoreFieldFocus(pendingFieldFocus);
        pendingFieldFocus = null;
      } else {
        pendingActionFocus = null;
        active?.focus?.({ preventScroll: true });
      }
      return;
    }
    runSave();
  };
  const docEvents = doc as Partial<
    Pick<Document, 'addEventListener' | 'removeEventListener'>
  >;
  if (typeof docEvents.addEventListener === 'function') {
    docEvents.addEventListener('keydown', onKeydown as EventListener);
    doc.defaultView?.addEventListener('pagehide', persistDraft);
  }
  desktopLayout?.addEventListener('change', syncDesktopLayout);
  shortDesktopLayout?.addEventListener('change', syncShortDesktopHeader);

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      closeRecipePicker();
      desktopLayout?.removeEventListener('change', syncDesktopLayout);
      shortDesktopLayout?.removeEventListener('change', syncShortDesktopHeader);
      disposeOutlineLayout?.();
      disposeBindingsLayout?.();
      disposeMailTemplatesLayout?.();
      disposeSaveQuestionLayout?.();
      stepsToolbarLayout?.dispose();
      triggerAddResize?.disconnect();
      sampleResultsResize?.disconnect();
      disposeSampleLayout?.();
      stopOpConditionsLayout();
      recipeSettings?.dispose();
      testGeneration += 1; testAbort?.abort();
      stopFollowingTrial(); trialSettingsForm?.destroy();
      regressionPanel?.dispose();
      capturePanel?.dispose();
      releasePanel?.dispose();
      if (state.dirty) persistDraft();
      else if (recoveryTimer !== undefined) clearTimeout(recoveryTimer);
      doc.defaultView?.removeEventListener('pagehide', persistDraft);
      if (typeof docEvents.removeEventListener === 'function') {
        docEvents.removeEventListener('keydown', onKeydown as EventListener);
      }
      host.remove();
    },
    getRecipe() {
      return state.recipe;
    },
    hasUnsavedChanges() {
      return state.dirty || (regressionPanel?.hasUnsavedChanges() ?? false) || (capturePanel?.hasUnsavedChanges() ?? false);
    },
    hasInFlightWork() {
      return rpcInFlight || webhookBusy || (capturePanel?.hasInFlightWork() ?? false) || (regressionPanel?.hasInFlightWork() ?? false) || (releasePanel?.hasInFlightWork() ?? false);
    },
  };
};
