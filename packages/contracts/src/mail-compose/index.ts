/** D-145 PA7 — mail-compose substrate barrel. */

export { MAIL_SOURCE_LABEL, mailHtmlWords, splitMailHtml } from './html-words.js';

export type {
  MailComposeMode,
  MailComposeValues,
  MailComposeDialogState,
  MailComposeState,
  MailReplyContext,
  MailForwardContext,
  MailSenderSourceOption,
  MailComposeAiAction,
  MailComposeRewriteAction,
  MailComposeAttachment,
} from './types.js';
export {
  MAIL_COMPOSE_MODES,
  EMPTY_MAIL_COMPOSE_VALUES,
  MAIL_COMPOSE_AI_ACTIONS,
  MAIL_COMPOSE_REWRITE_ACTIONS,
  MAIL_COMPOSE_MAX_ATTACHMENTS,
} from './types.js';

export {
  initialMailComposeState,
  openCreateComposeTransition,
  openReplyComposeTransition,
  openForwardComposeTransition,
  setComposeValuesTransition,
  addComposeAttachmentsTransition,
  removeComposeAttachmentTransition,
  setComposeErrorsTransition,
  setComposeSubmittingTransition,
  setComposeSubmitErrorTransition,
  closeComposeTransition,
  forceCloseComposeTransition,
  composeDialog,
} from './state.js';

export { addReReplyPrefix, deriveReplyValues, deriveReplyAllValues } from './reply-context.js';
export { deriveForwardValues } from './forward-context.js';

export type {
  ComposeDispatchMode,
  ComposeDispatchResult,
  ComposeMailSendPayload,
  ComposeDispatchHooks,
} from './dispatch.js';

export type { ComposeRewriteRecipeInput, MailComposeModelSlot } from './assist.js';
export {
  composeRewriteRecipeConfig,
  REWRITE_COMPOSED_MAIL_RECIPE_ID,
  composeDraftRecipeConfig,
  DRAFT_COMPOSED_MAIL_RECIPE_ID,
  MAIL_DRAFT_BRIEF_MAX,
  MAIL_DRAFT_SOURCE_MAX,
  isMailComposeModelSlot,
} from './assist.js';
export type { MailMoveFolder, MailMessageMoveRequest, MailMessageMoveResult } from './message.js';
export type { MailMessageRef, MailReplyOriginalRequest, MailMessageSnapshot, MailMessageAttachment, MailMessageAttachmentsRequest, MailMessageAttachmentsSnapshot, MailMessageState, MailMessageStateChange, MailMessageStateResult, MailUserLabel, MailLabelCatalog, MailMessageLabelsChange, MailConversationScope, MailConversationCursor, MailConversationRequest, MailConversationItem, MailConversationSnapshot } from './message.js';
export type { MailAttachmentVersionSource, MailAttachmentVersionRequest, MailAttachmentVersionResult } from './message.js';
export type { MailConversationAttachment, MailConversationAttachmentSelection, MailConversationAttachmentsRequest,
  MailConversationAttachmentsResult } from './message.js';
export {
  composeStateToSendPayload,
  composePayloadToSendRecipeConfig,
  SAVE_COMPOSED_DRAFT_TO_MAILBOX_RECIPE_ID,
  SEND_COMPOSED_MAIL_RECIPE_ID,
} from './dispatch.js';
export { normalizeMailSend, type NormalizedMailSend } from './normalize.js';
export { FORWARD_MAIL_RECIPE_ID, SEND_FILE_BY_MAIL_RECIPE_ID, MAIL_SEND_RECIPE_IDS, isMailSendRecipe, MAIL_FORWARD_NOTE_MAX } from './recipe-reads.js';
export type { MailForwardComposeResult, MailFileComposeResult, MailAttachmentFile, MailAttachmentUnavailable, MailAttachmentsReadResult } from './recipe-reads.js';
