/** Shared Run | Schedule modal — barrel.
 *
 *  ONE modal for launching an installed recipe (Run tab + Schedule tab),
 *  reused by the recipes library page and the chat-composer "Run a recipe"
 *  command-palette (webclient IA §D.L1). See `types.ts` for the layering.
 */

export type {
  RunModalTab,
  RunModalState,
  RunModalHandle,
  WireRunModalOptions,
  RunModalExecuteCaller,
  RunModalSchedulesListCaller,
  RunModalWorkingDayPreviewCaller,
  RunModalSchedulesCreateCaller,
  RunModalSchedulesUpdateCaller,
  RunModalSchedulesDeleteCaller,
  RunModalTriggersListCaller,
  RunModalTriggersCreateCaller,
  RunModalTriggersUpdateCaller,
  RunModalTriggersDeleteCaller,
  RunModalMailFactTemplate,
  RunModalMailFactTemplatesCaller,
  RunModalMailFactTypesCaller,
  RunModalMailFactDraft,
  RunModalFileDraft,
  RunModalFileFoldersCaller,
  RunModalTriggerKind,
  RunModalNextStep,
} from './types.js';

export {
  describeMailFactTrigger,
  humanizeFactName,
  mailFactChoiceLabel,
  mailFactCreateArgs,
  mailFactFieldOptions,
  mailFactTypeOf,
  mailFactVocabulary,
  mailFactWhereOptions,
  mailFactWhereValue,
  withIndefiniteArticle,
  type MailFactVariableChoice,
  type MailFactWhereOption,
} from './mail-fact-trigger.js';

export { fileCreateArgs, fileSources } from './file-trigger.js';

export {
  initialRunModalState,
  parseRunConfig,
  runTargetGate,
  recipeSchedules,
  recipeTriggers,
  recipeDisplayName,
  plural,
  runConnectionLines,
} from './model.js';

export {
  renderRunModal,
  RUN_MODAL_OVERLAY_ATTR,
  RUN_MODAL_ACTION_ATTR,
  RUN_MODAL_NEXT_ACTION_DONE_ATTR,
  RUN_MODAL_TAB_ATTR,
  RUN_MODAL_CONFIG_ATTR,
  RUN_MODAL_CONNECTION_ATTR,
  RUN_MODAL_FACT_ATTR,
  RUN_MODAL_FILE_ATTR,
  RUN_MODAL_TARGET_ATTR,
  RUN_MODAL_TARGET_WARNING_ATTR,
  RUN_MODAL_CONTEXT_ATTR,
  RUN_MODAL_IDENTITY_ATTR,
  RUN_MODAL_RESULT_ATTR,
  RUN_MODAL_FACTS_ATTR,
  RUN_MODAL_REASON_ATTR,
  RUN_MODAL_NEXT_STEP_ATTR,
  RUN_MODAL_BEFORE_RUN_ATTR,
  RUN_MODAL_PRESET_ATTR,
  RUN_MODAL_RULE_ID_ATTR,
  RUN_MODAL_SCHEDULE_ERROR_ATTR,
  RUN_MODAL_MISSED_POLICY_ATTR,
  RUN_MODAL_NEW_MISSED_POLICY_ATTR,
  missedPolicySelectId,
  RUN_MODAL_PATTERN_ATTR,
  RUN_MODAL_TRIGGER_ERROR_ATTR,
  type RunModalCaps,
} from './render.js';

export { wireRunModal } from './wire.js';

export { RUN_MODAL_STYLES } from './styles.js';
