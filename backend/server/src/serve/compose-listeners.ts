import { createMailReplacementSourceReader } from '../mail-follow-up-replacement-source.js';
import type { AiAutomationService } from '../ai-automation/ai-automation-service.js';
import { createAfterUpdateStore } from '../after-update/after-update.js';
import { aiAutomationNoticeInputs, aiAutomationNotifyFirstInputs, composeAiAutomation, emailInboxReady, aiAutomationErrandsInputs, aiAutomationHiringInputs, aiAutomationStoreOrdersInputs, aiAutomationCommentsInputs, aiAutomationInvoiceRemindersInputs, aiAutomationTenantRequestsInputs, aiAutomationPaidDocumentsInputs,
  aiAutomationOwnerSettingsInput, sendAiAutomationNotice, type AiAutomationNoticeDeps,
} from './compose-ai-automation.js';
import { composeGoals, dishStartsReader, goalInputs, type ComposedGoals } from './compose-goals.js';
import type { GoalService } from '../goals/goal-service.js';
import type { Imports } from '../imports/import-service.js';
import { composeImports } from './compose-imports.js';
import { getMailMessageAttachments } from '../collections/mail/message-attachments.js';
import { createMailAttachmentReader } from '../mail-attachment-evidence.js';
import { createPayoutReadBackNotice } from '../payout-read-back-notice.js';
import { createOpProofRecordReader } from '../op-proof-read.js';
import { createBookingAppRead } from '../ai-automation/booking-app-read.js';
import { withdrawProofOnDiffers } from '../storage/op-proof-store.js';
import { withdrawOwnerCheckTestsOnDiffers } from '../storage/owner-check-test-store.js';
import { ownRecipeIdsOf, runOwnerCheckRecipe, type OwnerCheckRecipeDeps } from '../owner-check-recipe.js';
import { createAiAutomationPrices } from '../ai-automation/price-source.js';
import { legacyAttachmentsAmbiguousIn } from '../collections/mail/mail-attachment-source-id.js';
import { createMailFollowUpAlertRuntime, createMailFollowUpAlertStore } from '../mail-follow-up-alerts.js';
import { createMailFollowUpReplyAlertRuntime, createMailFollowUpReplyAlertStore } from '../mail-follow-up-reply-alerts.js';
import { createMailFollowUpService } from '../mail-follow-up-service.js';
import { createMailFollowUpTaskWriter } from '../mail-follow-up-task-create.js';
import { createMailFollowUpSendService } from '../mail-follow-up-send-service.js';
import { createMailFollowUpRuntime } from '../mail-follow-up-runtime.js';
import { requirePreapprovalOwner } from '../preapproval-handler.js';
import { createInvoiceClaims } from '../ai-automation/invoice-claims.js';
import { createInvoiceMonitor } from '../ai-automation/invoice-monitor.js';
import { verifiedInvoiceBook } from '../ai-automation/verified-invoices.js';
import { createProtectedTime } from '../ai-automation/protected-time.js';
import { calendarInterval, readMeeting } from '../ai-automation/meeting-monitor.js';
import { growthReception } from '../ai-automation/growth-reception.js';
import { createGithubConversations, githubInstalled } from '../ai-automation/github-conversations.js';
import { companyProvider } from '../ai-automation/growth-company-provider.js';
import { createGrowth } from '../ai-automation/growth.js';
import { growthPack } from '../ai-automation/growth-sources.js';
import { createAutomationRequests } from '../ai-automation/automation-requests.js';
import { createGatedReadGrantResolver } from '../read-grant-checker.js';
import { createSignInMailPage, GMAIL_LIVE_READS } from '../sign-in-mail-view.js';
import { createAnswerInTheApp } from '../answer-in-the-app.js';
import { createAppCalls } from '../app-calls.js';
import { createKitchenDraftStore, describeKitchenDraftOrigin } from '../kitchen-draft-store.js';
import { createKitchenPackSourceStore } from '../ingredient-authoring/kitchen-pack-source-store.js';
import { installedPackInstalledAt } from '../pack-inventory.js';
import { mailAccountCapabilities } from '@recued/contracts';
// D-410 slice 12a — a stop-list entry is keyed by the canonical address.
import { canonicalizeEmail } from '@recued/contracts';
import { handleExecute, buildRpcUserExecutionSource } from '../execute-handler.js';
import { createAutomationRehearsalHost } from '../automation-rehearsal-host.js';
import { browserPassBrowserFrom } from '../browser-pass-rpc.js';
import { usualAlertMinutes } from '../collections/calendar/event-alerts.js';
import { createCalendarTimeBlocks } from '../collections/calendar/time-blocks.js';
import { createCalendarEventCreationStore } from '../storage/calendar-event-creations.js';
import { checkAvailabilityPollCalendar, createAvailabilityPollRescheduleCalendar } from '../collections/calendar/availability-poll-calendar.js';
import type { CalendarCollection } from '../collections/calendar/calendar-collection.js';
import { readCalendarMailLinks } from '../collections/calendar/linked-mail-reader.js';
import { readTaskCalendarBlocks } from '../collections/calendar/task-block-reader.js';
import { readCalendarFollowUp } from '../collections/calendar/meeting-follow-ups.js';
import { createAutomationRehearsalStore } from '../storage/automation-rehearsal-store.js';
import { connectionViewFromRow } from '@recued/contracts';
import { randomBytes } from 'node:crypto';
import { createSavedDataViewStore } from '../saved-data-view-store.js';
import { createSavedTaskViewReader } from '../saved-data-view-task-reader.js';
import { createSavedRecordsViewReader } from '../saved-data-view-records-reader.js';
import { createExpenseClaims } from '../records/expense-claims.js';
import { createExpectedFiles } from '../expected-files.js';
import { MAX_EXPECTED_CSV_BYTES } from '../expected-csv.js';
import { handleFileRead } from '../collections/file/file-read-handler.js';
import { createExpectedFileSources } from '../expected-file-sources.js';
import { createSavedDataViewAlertRuntime } from '../saved-data-view-alert-runtime.js';
import { createCustomerDecisionWatch } from '../customer-decision-watch.js';
import { connectionIdentity, connectionRevision } from '../connection-revision.js';
import { connectionVendorOf } from '../work-entity-source-boot.js';
import { createAuthenticationAlertStore } from '../authentication-alert-store.js';
import { sourceIdConnectionName } from '../work-entity-source-boot.js';
import { collectionOAuthSourceName } from '../collection-oauth-sources.js';
import { createAuthenticationAlertRuntime } from '../authentication-alert-runtime.js';
import { createMailboxSyncAlertRuntime, createMailboxSyncWatchStore, watchCoversAuthenticationNotice } from '../mailbox-sync-alerts.js';
import { createPromptScheduleAlertRuntime } from '../prompt-schedule-alert-runtime.js';
import { createPromptScheduleDoneRuntime } from '../prompt-schedule-done.js';
import { shouldSuppressForQuietHours, defaultQuietHoursPolicy } from '@recued/contracts';
import { recipeAiAutomationWorks, recipeDeclaresAiAutomation } from '@recued/contracts';
// D-410 ruling 16, part 2 — the mail fact types a check of the owner's own may read.
import { getMailFactBuiltinType } from '@recued/contracts';
import { createFormDefinitionReader } from '../form-contract-gate.js';
import { join, dirname } from 'node:path';
import { isIPv4 } from 'node:net';

import { createCertChainHolder, DEFAULT_PUBLIC_PORT } from '@recued/server-tls';
import { createCliBinaryReachabilityProbe } from '../cli-binary-reachability.js';
import { createSqliteHandleStateStore } from '../handle/sqlite-store.js';
import { wireReminderDispatchers } from '../composition/bin/wire-reminders.js';
import { createCalendarReminderReader } from '../reminders/calendar-event-reminders.js';
import { createTaskReadyReminders, type TaskReadyReminders } from '../reminders/task-ready-reminders.js';
import { createReminderFollowUps } from '../reminders/reminder-follow-ups.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createFormResponseBatches, type FormResponseBatches } from '../form-response-batches.js';
import { createFileRecipeBatches, type FileRecipeBatches } from '../file-recipe-batches.js';
import { createRecordsRecipeBatches, type RecordsRecipeBatches } from '../records-recipe-batches.js';
import { composeWebhookListeners } from '../composition/bin/wire-webhook-listeners.js';
import { createWebhookPublicReachable } from '../composition/bin/webhook-public-reachable.js';
import { composeVendorWebhookPort } from '../composition/bin/wire-vendor-webhook-port.js';
import { composeInboundAnswerDispatcher } from '../composition/bin/wire-inbound-answer-dispatcher.js';
import { createPreapprovalTelegramIngress } from '../preapproval-telegram-ingress.js';
import { composePreapproval } from '../composition/bin/wire-preapproval.js';
import { createRecipeRegressionStore } from '../storage/recipe-regression-store.js';
import { createRecipeRunCaptureStore } from '../storage/recipe-run-capture-store.js';
import { createScheduleFailureTests } from '../storage/schedule-failure-tests.js';
import { createRecipeReleaseStore } from '../storage/recipe-release-store.js';
import { createRecipeReleaseScheduleCheck } from '../recipe-release-schedule-check.js';
import { createRecipeReleaseCallerCheck } from '../recipe-release-caller-check.js';
import { bundledPackManifestOf } from '../pack-connection-slots.js';
import { catalogSignInReader } from '@recued/recipes';
import { createPermissionRegressionStore } from '../storage/permission-regression-store.js';
import { createPermissionRegressionHost } from '../permission-regression-host.js';
import { createPackUpdateStore } from '../storage/pack-update-store.js';
import { assertRecipeAuthoringGates } from '../recipe-save-handler.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import { composeInboundEmailAnswer, emailAnswerAccountsOf } from '../composition/bin/wire-inbound-email-answer.js';
import { createOwnerCheckPersonAnswersFor } from '../composition/bin/wire-owner-check-person-sweep.js';
import type { OwnerCheckPersonNotice } from '../owner-check-person-answers.js';
import { heldCallConversationOf } from '../owner-check-person-chat-call.js';
import { createOwnerCheckPersonTests } from '../owner-check-person-tests.js';
import { createEmailCloseDay, emailQuotedLines } from '../email-close-day.js';
import { repliedClosingTitle } from '../chat-closing-day.js';
import { takeBackDays } from '../episode-record-tool.js';
import { emailReplyText } from '@recued/notification';
import { normalizeRfcMessageId } from '../collections/mail/provider.js';
import { createOwnerEmailConnection, createOwnerNotificationConnection } from '../composition/bin/owner-email-connection.js';
import { materializeMailBody } from '../mail-body-read-handler.js';
import { composeMailChatTurns } from '../mail-chat-door/turns.js';
import { composeMailChatAnswers, sendAfterContinuation, type MailChatAnswers } from '../mail-chat-door/answers.js';
import { recipeToolTitle } from '../recipe-tool-name.js';
import { closeMailSendOutcomeAsk, raiseMailSendOutcomeAsk } from '../mail-send-outcome-ask.js';
import { createMailSendClaimStore } from '../storage/mail-send-claim-store.js';
import { linkMailFactRuns, mailFactScreensRpcDeps, wireMailFactOwnerAsks } from '../mail-facts/screens-wiring.js';
import { createMailWorkService, MAIL_WORK_MANIFEST } from '../mail-work-service.js';
import { lastChatAnswerAt } from '../chat-linked-mail.js';
import { createMailFollowUpReplyPrepareRuntime, createMailFollowUpReplyPrepareStore, sendReplyPreparationTurn } from '../mail-follow-up-reply-prepare.js';
import { createMailThreadReplyPrepareRuntime, createMailThreadReplyPrepareStore } from '../mail-thread-reply-prepare.js';
import { createRecordChatService, createRecordChatStore } from '../record-chat-service.js';
import { createOwnerStorage } from '../owner-storage.js';
import { createDiskRoomNotifier } from '../storage/disk-room-notice.js';
import { createCopiesPurge, restartUnderCollectionLock } from '../storage/copies-purge.js';
import { createConversationsPurge } from '../storage/conversations-purge.js';
import { createVisitsPurge } from '../storage/visits-purge.js';
import { deleteChatSession } from '../chat-handler.js';
import { createReceivedFilesPurge, type ReceivedFilesTarget } from '../storage/received-files-purge.js';
import {
  assetFileUses, createFileUsage, dishFileUses, downloadLinkFileUses, draftFileUses, linkFileUses, mailFactFileUses,
  pausedRunFileUses, recipeTemplateFileUses, recordsFileUses, replyWatchSendFileUses, reviewedSendFileUses, suggestionFileUses,
} from '../storage/file-usage.js';
import { mailFactAiCallThrough, readMailFactAiEmail } from '../mail-facts/ai-pass.js';
import { createOwnerAskAdvisor, OWNER_ASK_ADVICE_MANIFEST } from '../owner-ask-advice.js';
import { createOwnerAskAdviceStore } from '../storage/owner-ask-advice-store.js';
import { isAiPaused, isByokAllowedForBackground } from '../housekeeping/trust-store.js';
import { wireRecipeMailTemplates } from '../mail-facts/recipe-templates-wiring.js';
import { composeMessengerTurnIngest } from '../composition/bin/wire-messenger-turn.js';
import { createChatReplyDraftSaver } from '../chat-reply-draft-save.js';
import { parseMailDraftCreate } from '@recued/contracts';
import { getMailMessage } from '../collections/mail/message-read.js';
import { getMailConversation } from '../collections/mail/conversation-read.js';
import { handleMailList } from '../collections/mail/enroll.js';
import { composeMessengerLiveControl } from '../composition/bin/wire-messenger-live-control.js';
import { getMessengerNotificationRefresher } from '../composition/bin/wire-messenger-refresher.js';
import { composeSessionGrantPasses } from '../composition/bin/wire-session-grant-passes.js';
import { composeReceptionInboxDeps } from '../composition/bin/wire-reception-inbox-deps.js';
import { resolveIntakeFormAttachment } from '../reception-form-attachment.js';
import { countCalendarOverlap } from '../collections/calendar/overlap-counter.js';
import type { MailCollection } from '../collections/mail/mail-collection.js';
import { createInMemoryAskLandingNonceStore } from '../ask-landing-nonce-store.js';
import { createAskLandingDetailResolver } from '../ask-landing-held-op-details.js';
import { createAskActionNamer } from '../ask-card-action-name.js';
import { chainCallName, chainCallPinLabels } from '../chain-call-name.js';
import { createAskCardDetailResolver, heldCallDetailRows } from '../ask-card-held-op-details.js';
import { resolveArgEditSchema } from '../preflight-arg-schema-resolver.js';
import { buildResolverDeps } from '../composition/bin/wire-reception-inbox-deps.js';
import { createAskLandingInboxApproval } from '../ask-landing-inbox-approval.js';
import { createAuthenticationRepairSnapshot } from '../authentication-repair-worklist.js';
import { createAuthenticationAccessVerification } from '../authentication-access-verification.js';
import { createAuthenticationAccessChecks } from '../authentication-access-checks.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { findReceptionHoldItem } from '../reception-inbox-handler.js';
import {
  packsPlace,
  UPDATES_PLACE,
} from '../ask-landing-answer-link.js';
import { createListenerPublicAddressFacts } from '../public-address.js';
import { createWebhookProfileListener } from '../webhook-profile-listener.js';
import { isOwnNetworkWebhookUrl, webhookOwnNetworkSupported } from '@recued/contracts';
import {
  ownNetworkWebhookAddresses,
  ownNetworkWebhookAddressStands,
  type OwnNetworkWebhookFacts,
} from '../webhook-own-network.js';
import { collectLanInterfaces } from '../cli/url-enumerate.js';
import { runningInContainer } from '../lifecycle/supervisor.js';
import { createWebhookProfileRuntimeRegistry } from '../webhook-profile-runtime.js';
import {
  createBuiltinWebhookDeliveryProfileAdapters,
} from '../webhook-delivery-profile-presets.js';
import { BUILTIN_WEBHOOK_PROFILE_POLICIES } from '../webhook-profile-policy.js';
import { webhookClockFor } from '../webhook-clock-health.js';
import { createWebhookTestDeliveryService } from '../webhook-test-delivery.js';
import { createWebhookManagedRegistrationService } from '../webhook-registration-reconciler.js';
import { createWebhookUnsettledCreateSweepRuntime } from '../webhook-unsettled-create-sweep.js';
import { createWebhookDeliveryExpectationAlerts } from '../webhook-delivery-expectation-alerts.js';
import { setRefusedSecretsAgain } from '../webhook-refusal-run.js';
import {
  createBuiltinWebhookRegistrationProfileRegistry,
} from '../webhook-registration-profile-presets.js';
import { createWebhookRecipeDeliveryRuntime } from '../webhook-recipe-dispatch-worker.js';
import { webhookProfileRuntimeCapability } from '../webhook-profile-capability.js';
import { createWebhookDeadLetterService } from '../webhook-dead-letter-service.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import {
  createOperationBoundWebhookFixtureAdapters,
  createWebhookCallbackBindingRuntimeRegistry,
  createWebhookOperationBindingResolver,
} from '../webhook-operation-binding.js';
import {
  createExecuteWebhookRecipeRunner,
  ownerClosedTheDoorNow,
  heldRunReconcileOptions,
  reconcileWebhookAwaitingApprovalDispatches,
} from '../webhook-recipe-runner.js';
import {
  composeDoorRecipeResolver,
  composeInstallConfigResolver,
  composeInstallConnectionsResolver,
  composeRecipeOpResolver,
  unattendedConnectionProblem,
} from '../recipe-capability-wiring.js';
import {
  followMainDishWebhookDoors,
  rederiveWebhookDoorsAtBoot,
  webhookDoorState,
  type WebhookDoorEnrollDeps,
} from '../webhook-door-enroll.js';
import { finishWebhookReplacementsAtStart } from '../webhook-replacement-finish.js';
import { createWebhookIngressDoors } from '../webhook-ingress-doors.js';
import { heldDeadLetterStep, releaseUnkeptRun } from '../preflight-resumer.js';
import { createHeldRunPass, sweepHeldApprovalRuns } from '../storage/approval-restart-continuation-store.js';
import { assertRecordsNonOwnerRecipeExposure } from '../records/non-owner-exposure.js';
import { readRootProjections, readRootProjectionsBatch, toTimelineRollup } from '../records/root-projection.js';
import type { BulkPackManifest, DishWebhookDoorChange, TimelineRollup } from '@recued/contracts';
import type { ContactRpcDeps } from '../contact-handler.js';
import { createContactMailAutomationStore } from '../storage/contact-mail-automation-store.js';
import { createContactStopListStore } from '../storage/contact-stop-list-store.js';
import { createReceptionInboxSubviewStore } from '../storage/reception-inbox-subview-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { deskContracts } from '../ai-automation/growth-sharing.js';
import { checkAgreementKeyGrant } from '../key-agreement.js';
import { liveVendorRegistry } from '../connection-convention-families.js';
import { createReceptionCalendarEventSeam } from '../ports/reception/projection/reception-calendar-event.js';
import { createReceptionBookingMintSeam } from '../ports/reception/projection/reception-booking-mint.js';
import {
  deriveFormSubmissionPiiKeyFromSubDek,
  openFormSubmissionField,
} from '../ports/reception/form-pii.js';
import { deriveReceptionPepperFromSubDek } from '../ports/reception/server-secret-pepper.js';
import { openReceptionRecordBlob } from '../ports/reception/open-reception-record.js';
import { openReceptionRecord } from '../reception-record-handler.js';
import { deriveDropBlobPiiKeyFromSubDek } from '../ports/reception/drop-pii.js';
import { composeReceptionVisitorRecords, openReceptionDrop } from '../reception-visitor-records.js';
import { createReceptionAttachFileSeam } from '../ports/reception/projection/reception-attach-file.js';
import { createCalendarBusyShares } from '../calendar-busy-share.js';
import { createCalendarBusyShareReader } from '../collections/calendar/busy-share-reader.js';
import { createFileDownloadLinks } from '../file-download-links.js';
import { RECIPIENT_CODE_MINUTES } from '../reception-recipient-verification.js';
import { withRunAbortContext } from '../execution/run-abort-context.js';
import { createTaskHandoffs } from '../task-handoffs.js';
import { createTaskPendingTitleReview } from '../task-pending-title.js';
import { composeTelegramCallbackAck } from '../composition/bin/wire-telegram-callback-ack.js';
import { composeDiscordPressReply } from '../composition/bin/wire-discord-press-reply.js';
import { composeSlackPressReply } from '../composition/bin/wire-slack-press-reply.js';
import { createMessengerIngressStateStore } from '../storage/messenger-ingress-state-store.js';
import {
  createMessengerIngressSupervisor,
  type MessengerIngressSupervisor,
} from '../messenger-ingress/supervisor.js';
import {
  createProductionPathListenerCoordinator,
  type ProductionPathListenerCoordinator,
} from '../network/path-listener-coordinator.js';
import { resolveLanAddress } from '../network/resolve-lan-address.js';
import { readTrustedProxies, trustsWhoeverConnects, visitorForPrograms, visitorOfSettings } from '../network/visitor.js';
import { readDefaultRouteGateway } from '../network/read-default-route-gateway.js';
import { createPortMappingStore } from '../network/port-mapping-store.js';
import {
  composePortMappingDesire,
  createPortMappingSupervisor,
  type PortMappingSupervisor,
} from '../network/port-mapping-supervisor.js';
import { detectPortMappingSupport } from '../network/port-mapping-support.js';
import {
  createIgdDescriptionFetch,
  createIgdHttpPost,
  createSsdpTransport,
  resolvePortMappingActuator,
} from '../network/port-mapping-actuator.js';
import {
  createServerHandlerSet,
  type ServerConfig,
  type ServerHandlerSet,
} from '../server.js';
import {
  loadWebclientBundleFromDisk,
  resolveServedWebclientBundleDir,
  WebclientBundleLoadError,
} from '../webclient-bundle-loader.js';
import type { SystemStatusDeps } from '../system-status-handler.js';
import {
  listRecipeRunnability,
  listRecipesWorsenedByPackUninstall,
  makeRecipeRunnabilityBroadcaster,
  type RecipeRunnabilityHandlerDeps,
} from '../recipe-runnability-handler.js';
import {
  buildPackOpResolution,
  createMissingPackDepsForRecipe,
  privateByoDropIds,
} from '../pack-inventory.js';
import { PDF_OCR_OPERATION } from '../file-searchable-pdf.js';
import type { ContractBroadcastEvent } from '../contract-handler.js';
import {
  aiAutomationAskDeps, createAskAiAutomationFinder, createAskChatPlanFinder, createHeldBatchCallsFinder,
  type AskAiAutomationDeps, type HistoryDeps,
} from '../history-handler.js';
import { composeAiAutomationAsksApproval } from '../ai-automation/asks-rpc-handler.js';
import { composeAskKindLine } from '../ai-automation/ask-kind-line.js';
import { askWaitsForResume } from '../pause-approval.js';
import type { WsServerHandle } from '../ws-server.js';
import type { BridgeDispatcher } from '../bridges/dispatcher.js';
import { createBridgeRegistry } from '../bridges/registry.js';
import { browserSecrets } from '../bridges/browser-secrets.js';
import type { BootedServerIdentity } from '../identity/boot.js';
import {
  createVendorOAuthFlowStore,
  createVendorOAuthResultStore,
} from '../connection-vendor-oauth-flow.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createNoteFiles, createProjectFiles } from '../work-entity-files.js';
import { createProjectConversations } from '../work-entity-project-conversations.js';
import { createProjectWorkHold } from '../work-entity-project-work-hold.js';
import { createTaskUpdates } from '../work-entity-task-updates.js';
import { createTaskCompletionEvidence } from '../work-entity-task-completion.js';
import { BILLABLE_HOURS_OWNER, createTaskTimeTracking } from '../work-entity-task-time.js';
import { createTaskDateBatches } from '../work-entity-task-date-batches.js';
import { createInvoiceHoursReview } from '../records/invoice-hours-review.js';
import { createBillableRetainers } from '../records/billable-retainers.js';
import { INVOICE_BOOK_OWNER } from '../records/store.js';
import { createRefundCreditsService } from '../refund-credits-service.js';
import {
  buildLoadFileCollectionRecord,
  createFileRefDescriber,
  createFileViewResolverFromRegistry,
} from '../file-view-resolver.js';
import { createPreviewConnectionExecute } from '../ingredient-authoring/preview-execute.js';
import type { IngredientDraftRpcDeps } from '../ingredient-authoring/draft-preview-rpc.js';
import { supervisorWillRespawn as supervisorRespawns } from '@recued/contracts';
import { resolveServerTimeZone } from '@recued/contracts';
import type { Lifecycle } from '../lifecycle/index.js';
import { recoverPendingAsksOnceRunning } from '../composition/bin/wire-notification-block.js';
import { composeApprovalAhead } from './compose-approval-ahead.js';
import type { ArchiveRpcDeps } from '../archive/archive-handler.js';
import { createHostnameSniBindingLookup, createNamedPrograms } from '../hostname/index.js';
import { createStaffProgramStore } from '../storage/staff-program-store.js';
import { createReceptionProgramStore } from '../storage/reception-program-store.js';
import { onHostnamesChanged } from '../storage/hostname-registry.js';
import type { CollectionContext } from './compose-collection-context.js';
import type { ExecutionContext } from './compose-execution-context.js';
import type { AppContext } from './compose-app-context.js';
import type { NotificationMessage, PendingAsk } from '@recued/notification';
import { composeEventTriggers } from '../composition/bin/wire-event-triggers.js';
import { folderFileStat } from '../collections/file/folder-file-settle.js';
import { composeWatchManager } from '../composition/bin/wire-watch-manager.js';
import {
  getDefaultWatchSourceRegistry,
  messengerSourceKey,
} from '../watch/source-registry.js';
import { emitAutomationRule, emitSchedule } from '../events/emit-sites.js';
import { removeRecipeOwnedState, type RecipeOwnedStateDeps } from '../recipe-owned-state.js';
import { removeRetiredShippedRecipes } from '../retired-recipe-removal.js';
import { forgetTimeRelativeWatcherRecipe } from '../watchers/time-relative-watcher.js';
import { forgetHttpWatcherRecipe } from '../watchers/http-watcher-memory.js';
import { createDishAutomation } from '../dish-automation.js';
import { readDishStarts, readDishStartCounts } from '../dish-start-review.js';
import { mainDishFor, setDishAuto, setDishPriceSource } from '../dish-handler.js';
import { bundledPackName, bundledPacksShippingRecipe, resolveBundledPackManifest } from '../bundled-pack-source.js';
import { serverPackOperations } from '../pack-operation-source.js';
import { startsOnItsOwn } from '@recued/contracts';
import { createUnattendedSettingsGate } from '../unattended-settings-gate.js';
import { deleteSchedule, listSchedules, updateSchedule } from '../schedule-handler.js';
import { createScheduleMailboxSyncReader } from '../schedule-mailbox-sync.js';
import { createReceptionClosureReview } from '../reception-closure-calendars.js';
import type { EventTriggerDispatcher } from '../triggers/dispatcher.js';
import { switchOffUserTriggers } from '../triggers/handler.js';
import { arrivalOpDepsOf, composeArrivalOffers } from './compose-arrival-offers.js';
import { automationConflictsOnServer } from './compose-automation-conflicts.js';
import { composeArrivalSuggestions } from './compose-arrival-suggestions.js';
import type { PollManagerHandle } from '../watch/poll-manager.js';
import {
  RpcError,
  catalogSlugForVendor,
  getVendorProvider,
  managedOAuthRequiredScopes,
  verifyWebclientBundle,
  type ConnectionDataPurgeSummary,
  type IngredientManifest,
  type ReceptionInboxScanStatus,
  type WatchSourceStatusEntry,
  type WebclientBundleFile,
  webhookProfile,
  type WebhookPairedConnectionKind,
  getMessengerVendorDeclaration,
  listMessengerVendors,
  GENERATED_PACK_PUBLISHER,
  DEFAULT_ROOT_APEX_MODE,
  type FormFieldContractFormView,
  type HostnameSetProgramResponse,
  type RootApexMode,
  readOwnerOperationOverride,
} from '@recued/contracts';
// D-201 Slice 10AW (10AS finding 8) — a paired connection, under its profile's kind.
import { pairedConnectionStands } from '../webhook-paired-connection.js';
// D-225 Slice 2 — the generated-pack install closure handed to connectionDeps.
import { handlePacksInstall, packInstallWrites, recipeInstallBySlugRow } from '../pack-install-handler.js';
import { packUpdateApplyWrites } from '../pack-update-handler.js';
import { currentGeneratedPackChoices } from '../pack-update-carry-over.js';
import { connectionPackUsageDeps } from '../pack-connection-borrowing.js';
import { handlePacksUninstall } from '../pack-uninstall-handler.js';
import { reconcileInstalledPacksOnBoot } from '../pack-reconciliation.js';
import {
  checkInstalledManifestsOnBoot,
  notifyUnrunnablePacks,
} from '../ingredient-authoring/installed-manifest-boot-check.js';
import { projectUnrunnableFindingsToPacks } from '../unrunnable-pack-notice.js';
import {
  decodeAuthFromStorage,
  firstMintGeneratedPack,
  handleConnectionDelete,
} from '../connection-handler.js';
// D-225 auto-mint — the loopback diff's exposed-tool-set resolver.
import { exposedToolNamesForPeerContract } from '../peer-exposed-tools.js';
import { toolNamesByDeclaredOp, type PackToolNames } from '../raw-op-tool-catalog.js';
// D-228 slice 3 — the tool_overrides -> pack-op classification migration.
import { carryMcpToolClassifications } from '../mcp-classification-carryover.js';
import {
  createChatConnectionMcpStore,
  ensureChatConnectionMcpAnnotationSchema,
} from '../storage/chat-connection-mcp-store.js';
import type { McpPackFirstMintDeps } from '../housekeeping/tasks/mcp-pack-first-mint.js';
import { removePackOwnerRulings } from '../pack-inventory.js';
import { curatedCatalogsFor, retireSupersededGeneratedPacks } from '../mcp-curated-pack.js';
import { madePackSource } from '../mcp-made-pack.js';
import { createAppKeys } from '../mcp-scan/app-access.js';
import { createTakenOutStore } from '../mcp-scan/taken-out-store.js';
import { catalogBindingsOf, createConnectionCatalogBindingStore } from '../storage/connection-catalog-binding-store.js';
import { mcpConnectionForPackSlug, recordsCatalogSlug } from '@recued/ingredient-authoring';
import { executeLLM } from '@recued/llm';
import { createChatCardAnswerer, createDayRecordReplacer, createHeldWriteWithdrawal } from '../chat-held-writes.js';
import { createHeldPlanEditor } from '../chat-plan-edits.js';
import { createChatSavesReader } from '../memory-save-count.js';
import { ownerClaimRecords } from '../memory-claim.js';
import {
  CONNECTION_SETUP_GUIDE_MANIFEST,
  CONNECTION_SETUP_GUIDE_TIMEOUT_MS,
} from '../connection-setup-guide.js';
import { parseIntakeFormConfig } from '../ports/reception/transformations/intake-form.js';
import {
  purgeConnectionData as runPurgeConnectionData,
  previewConnectionPurgeCount as runPreviewConnectionPurgeCount,
} from '../source-mirror/connection-purge.js';
import { installedPackSignInNeeds } from '../pack-list-handler.js';
import type { InitialAcmeDomainIssuer } from '../keys/rotation/acme-domain-renewer.js';
import { buildApplyOrchestratorDeps, buildReleaseCheckDeps, buildUpdateModeDeps } from '../update/release-config.js';
import { buildUpdateReleaseEntry, updateAutoApplyRegistry } from '../update/auto-apply-registry.js';
import { runUpdateBootReconcile as runUpdateBootReconcileImpl } from '../update/boot-reconcile.js';
import { createUpdateOwnerAlertSink } from '../update/owner-alert.js';
import { SERVER_VERSION } from '../server-version.js';
import { createTriggerPreapprovalGranter, createTriggerPreapprovalTargets } from '../trigger-preapproval-rpc.js';
import { recipeDefinitionMakesOf, recipeMakesOf, type RecipeMakesDeps } from '../ai-automation/record-starts.js';
import { askAlwaysAllowsRulesOf, previewShorthand } from '../ai-automation/record-starts-preview.js';
import { createAiAutomationLeadCrmRunner } from '../ai-automation/lead-crm.js';
import type { RpcContext } from './compose-rpc-context.js';
import type { StorageContext } from './compose-storage-context.js';

type CollectionDeps = NonNullable<ServerConfig['collectionDeps']>;

export interface ListenerServerFacade {
  wsServer: ServerHandlerSet['wsHandle'];
  port: number;
  close(): Promise<void>;
}

export interface ComposeListenersResult {
  serverHandlerSet: ServerHandlerSet;
  listenerCoordinator: ProductionPathListenerCoordinator;
  /** What the LAN listener BINDS (`0.0.0.0` for a detected LAN address).
   *  Feeds the exposure machine's `bind_addresses.lan`. Not an address to
   *  publish — see `lanAdvertisedAddress`. */
  lanBindAddress: string;
  /** Where the server is REACHABLE on the LAN — the detected interface IP,
   *  or loopback when none resolved. Feeds the pairing address hints
   *  (`wss://<addr>:<port>/ws`), which `0.0.0.0` would make meaningless. */
  lanAdvertisedAddress: string;
  /** True iff a verified webclient bundle loaded at boot, so `/webclient/*`
   *  (and the LAN bare-`/` redirect) actually serve. The boot banner uses it
   *  to decide whether to advertise the local webclient URL. */
  webclientServed: boolean;
  server: ListenerServerFacade;
  /** Reactive-substrate slice 1 — live event-trigger dispatcher
   *  (undefined on dbless boots). The post-listener runtime registers
   *  its stop closure with the background-services registry. */
  eventTriggerDispatcher: EventTriggerDispatcher | undefined;
  /** Poll-manager / G6 — live watch manager (undefined on dbless
   *  boots). Same lifecycle posture as the dispatcher: the
   *  post-listener runtime registers its stop closure; maintenance
   *  exit recomputes via the late-bound getter. */
  watchManager: PollManagerHandle | undefined;
  taskReadyReminders?: TaskReadyReminders;
  /** D-419 — the goals' hourly look, which the post-listener runtime ticks. */
  goals?: Pick<GoalService, 'tick'>;
  /** D-437 — long imports, which the post-listener runtime works on. */
  imports?: Imports;
  formResponseBatches?: FormResponseBatches;
  recordsRecipeBatches?: RecordsRecipeBatches;
  fileRecipeBatches?: FileRecipeBatches;
  /** Local-first Slack/Telegram/Discord ingress. Starts after the shared
   * inbound dispatcher is composed and stops with the listener lifecycle. */
  messengerIngressSupervisor?: MessengerIngressSupervisor;
  /** D-178 slice 4b — on-boot update reconcile (commit / auto-revert +
   *  ledger→audit replay). Undefined on a delegated channel / dbless boot.
   *  The post-housekeeping tail invokes it AFTER markBooted so a healthy
   *  boot of a staged release commits. Best-effort (never throws). */
  runUpdateBootReconcile: (() => Promise<void>) | undefined;
  /** D-225 auto-mint — deps for the `mcp-pack-first-mint` housekeeping sweep,
   *  bound to the composition-capable generated-pack seam. Handed to the
   *  post-listener runtime, which registers the task. Undefined on a boot with no
   *  connection store ⇒ the retry + backfill never runs. */
  mcpPackFirstMintDeps: McpPackFirstMintDeps | undefined;
}

export interface ComposeListenersOptions {
  port: number;
  webhooksEnabled: boolean;
  storage: Pick<
    StorageContext,
    | 'pairing'
    | 'serverInstanceId'
    | 'pairedInstances'
    | 'recoveryKeyCheck'
    // Slice 3b — keyfile ServerKeyStore getter for /auth/pair server-vault
    // enrollment (read live; the signing identity boots lazily).
    | 'signingIdentity'
    | 'auditLog'
    | 'preapprovalStorage'
    | 'mailWorkStore'
    | 'mailFollowUpStore'
    | 'mailFollowUpSendStore'
    // D-175 P5 — account-binding manager backs the `account.*` pair-RPC.
    | 'accountBindingManager'
    // D-175 P8 — Pro convenience provisioner backs `pro_convenience.status`.
    | 'proConvenienceProvisioner'
    // R27 delta-B — DDNS pause/resume handler deps back `ddns.*`.
    | 'ddnsHandlerDeps'
    | 'fileStack'
    | 'workEntityStoreRef'
    | 'formResponseStoreRef'
    // D-315 — the owner's mail templates (`mail_fact.template.*`).
    | 'mailFactStoreRef'
    | 'recordsStore'
    | 's2sPreviewStoreRef'
    // D-170 — local manifest body store + recipe store back the
    // `ingredient.install` / `ingredient.uninstall` rpc (provisioning +
    // pin-guard). N.4 / N.15 — `draftStore` backs the draft rpc + preview.
    | 'localManifestStore'
    | 'draftStore'
    | 'recipeStore'
    | 'hostnameRegistryStore'
    // The server's public addresses — every link and vendor sign-in below
    // reads them; the facts are bound once the listener exists.
    | 'publicAddress'
    | 'serverTimeZoneStore'
    | 'notificationKindPolicyStore'
    | 'quietHoursStore'
    // D-173 INT-3 — Reception Inbox boot-wiring. `db` backs the SQLite
    // subview store (D10); `checkpointStore` is the held-state + N.5 narrow
    // writer; `eventBus` carries the `reception_inbox` broadcast.
    | 'db'
    | 'checkpointStore'
    | 'eventBus'
    // D-403 — the gates' use, for the copies' sizes in the owner's storage view.
    | 'gateRegistry'
    | 'diskRoom'
    // D-210 step 2a / A.8 slice 4c — the record read surface
    // (`reception.record.list`) reads ONE table now: bookings and intakes are
    // both `reception_form_submission` rows, so the booking-store ref that used
    // to sit beside this is gone.
    | 'intakeFormSubmissionStoreRef'
    // 2026-11-28 — a drop's own record, for removing a turned-away request and for their export.
    | 'dropBlobStoreRef'
    // D-210 slice 3 — the endpoint registry, read by the booking-mint seam for
    // the endpoint's owner-authored `display_name` (the booking's title; the
    // visitor-derived alternatives all carry their name / free text).
    | 'publicEndpointRegistryStoreRef'
    | 'receptionRateLimiterRef'
    | 'ipBlockStoreRef'
    // D-329 §3.4 — the owner's write-rule rpc.
    | 'writeRuleStore'
    | 'chainRuleStore'
    | 'runRecordLedgerStore'
    // D-410 slice 8, part 3 — the ledger of payouts, told what a payout that read back different does.
    | 'payoutLedgerStore'
    // D-410 slice 9, part 2 — each op's proof, withdrawn by a payout that reads back different.
    | 'opProofStore'
    // D-410 ruling 16, part 3 — each of the owner's own checks' test, withdrawn by a payout that reads back different.
    | 'ownerCheckTestStore'
    // D-410 slice 9, piece 3 — the actions that ran on the owner's word, for each op's row on its pack's page.
    | 'ownerWordLedgerStore'
    // D-410 slice 10 — and each AI automation's calls its checks refused or that ran on the owner's word, for its digest.
    | 'automationGateLedgerStore'
    | 'browserPassStore'
    // D-335 slice Z — the owner's rpc over the logins remembered for browser steps.
    | 'browserLoginStore'
    // D-341 slice B1 — the owner's rpc over triggers' standing pre-approvals.
    | 'triggerPreapprovalStore'
    // D-420 §10 — what ran without asking before this start updated Recued's own packs.
    | 'approvalsBeforeStart'
    // D-339 slice 12a — the owner's chats' switch for a Body's numbers.
    | 'bodyNumbers'
  >
  // D-410 ruling 16, part 5c-2 — a colleague's asks, whose emailed replies the inbound funnel takes.
  & Partial<Pick<StorageContext, 'ownerCheckPersonAskStore' | 'browserReminders'
    // D-419 — the goals, and what their look reads: the workflows, and what became of each step that waited.
    | 'goalStore' | 'workflowStore' | 'runDecisionStore'>>;
  app: Pick<
    AppContext,
    | 'authDeps'
    | 'llmManager'
    | 'resolveLlmConfig'
    | 'llmQuota'
    | 'llmAdapterRegistry'
    | 'llmEmbeddingsAdapterRegistry'
    | 'llmTranscriptionAdapterRegistry'
    | 'emptyTabProbe'
    | 'cacheDeps'
    // D-250 — the daily batch reads a recipe-defined board's pending result from here.
    // ⚠ The store is built in `compose-app-context`; this hop was the only one missing,
    // which is why an eval board could be granted locally and never submitted.
    | 'sharedStoreRef'
    // D-172 — the CAS root; the messenger media scratch dir is derived as a
    // data-volume sibling so large downloads stream to disk, not tmpfs.
    | 'cacheBlobs'
    // D-198 Slice 2 — the owner-authored `user_memory` store backs the
    // `memory.create/get/update/delete` write half of the Memory lens.
    | 'userMemoryStore'
    // D-198 Slice 4 — the redaction-marker store backs `memory.delete`'s
    // non-`user_self` "forget" path (overlay, never mutates the audit log).
    | 'memoryRedactionStore'
    | 'sharedDeps'
    | 'annotationDeps'
    | 'annotationStoreRef'
    | 'enrichmentStoreRef'
    | 'crmRecordMirrorStoreRef'
    | 'housekeepingStateRef'
    // D-192 Fork B — the remote-file meta-store feeds the `data.mirror.search`
    // files picker (CAS collection + vendor mirror, one resolver).
    | 'fileMetaStoreRef'
    // D-192 remote byte-fetch — the file-source connection resolver, so the
    // `data.file.read` path can authenticate a lazy vendor byte fetch.
    | 'fileSourceConnResolverRef'
    // D-192 remote byte-fetch — the shared `remote` bundle builder for the
    // `data.file.read` pair-RPC (the same one the recipe/ai/mail channels use).
    | 'getRemoteFileReadDeps'
    | 'fileSourceSyncStateRef'
    | 'oauthAppConnectionUses'
    // D-205 #2c — per-Source CONTACT sync health, for `contact.source.list` (the
    // Sources strip on `#data/contact`). The first reader of the runner's counts.
    | 'contactSourceSyncStateRef'
    // D-192 read resolution — per-Source sync cursor/health rows; the
    // work-entity CRUD rpc's freshness metadata reads them through the
    // resolver.
    | 'workEntitySourceSyncStateRef'
    | 'workEntityCrudDepsRef'
    // D-343 §10.64 — the owner's days, which the app's Reopen corrects.
    | 'closingRecordsRef'
    | 'mailFactsRef'
    | 'situationAccessRef'
    | 'getWorkEntityTargetedReadDeps'
    | 'workEntityWriteExecutorRef'
    | 'calendarWriteDepsRef'
    // D-192 P5 — work-graph edges for the CRUD rpc's `get` decoration.
    | 'workEntityEdgeStoreRef'
    // D-192 — the post-commit work-entity Source reconcile the install/uninstall
    // deps drive (enroll-before-install registration).
    | 'reconcileWorkEntitySourcesRef'
    | 'enrichmentCascadeRef'
    | 'connectionStoreRef'
    | 'managedOAuth'
    | 'managedOAuthConsumers'
    | 'contractGrantStoreRef'
    | 'connectionCatalogBindingStoreRef'
    | 'contractStoreRef'
    | 'internalRegistryRef'
    | 'sellerStoreRef'
    | 'sellerOrderStoreRef'
    | 'webhookIngressStoreRef'
    | 'webhookDeliveryStoreRef'
    | 'webhookConsumerStoreRef'
    | 'sellerClaimStoreRef'
    | 'receptionManageCredentialStoreRef'
    | 'chatInboundTokenStoreRef'
    | 'clientTokensRef'
    | 'contactStoreRef'
    // D-139 P5 — the engagement-evidence resolver bundle backs the
    // `data.contact.engagements.list` pair-RPC (and the MCP read).
    | 'contactEngagementsResolveDepsRef'
    | 'chatDeps'
    // D-419 — what the owner's Chat reads and starts goals through, and a goal's own turns work through, set here once
    // they are composed.
    | 'goalsRef'
    | 'bindLinkedMailThreads'
    | 'bindMailboxIncarnation'
    | 'bindMailboxTakesDrafts'
    // D-410 slice 3 — the AI automation service, composed below with the mail work.
    | 'bindAiAutomation'
    | 'ownerDocumentSearch'
    // D-315 §6.1 — Draft with AI's call through the chat's privacy layer.
    | 'privateAiCall'
    | 'keys'
    // R21.1 — gates the event-trigger dispatcher + watch poll-manager on
    // vault-unlocked (drop fan-out / disarm loops while sealed).
    | 'isVaultUnlocked'
    | 'vaultStateBus'
    // Reactive-substrate slice 1 — the event-trigger dispatcher
    // subscribes enabled trigger patterns on the warehouse bus.
    | 'warehouseBus'
    // D-160 A.8 step 6 — the messenger turn wiring drives
    // `runMessengerTurn` + shares the orchestrator's session store.
    | 'chatOrchestratorRef'
    // D-343 — a reply to the day's email closes it in a conversation of its own, as Today's
    // "Close the day" opens one.
    | 'openNoticeConversationRef'
    // D-318 step 5 — the email door reads the answers it sends from it, and
    // hears of a run that settles after its turn.
    | 'chatStoreRef'
    | 'onChatRunSettled'
    // D-337 — and sends a continuation's answer as soon as its turn ends.
    | 'onChatHeldResultTurnEnded'
    // D-188 — master pause flag closes the inbound webhook listeners.
    | 'serverState'
    // D-343 — wrapped here so a day's record held replaces the earlier one of that day.
    | 'tier1HeldRef'
  >;
  collection: Pick<
    CollectionContext,
    | 'collectionRegistry'
    | 'watcherDispatcher'
    | 'calendarStack'
    | 'mailStack'
    | 'collectionAuthentication'
    | 'collectionOAuthAppSwitch'
    | 'yours'
    // D-407 slice 5 — the Occasion tick on a calendar event.
    | 'occasionEventAdoption'
    | 'occasionEvents'
    // D-315 §6.3 — the one fact writer, for a backfill.
    | 'mailFactWriter'
    // D-348 §8 slice 2 — what path 1's offers are made from.
    | 'arrivalOfferSources'
    | 'mailFactTriggerRoom'
    // D-318 P23 — bound here once the notification block exists.
    | 'emailAnswerHook'
    // D-318 step 1 — the email chat door's settings (the chat mailbox).
    | 'mailChatDoor'
    // D-410 ruling 28 — each IMAP mailbox's pinned checker.
    | 'mailCheckerPins'
    // D-318 step 2 — the Sent-record proof, started here with the owner's notice.
    | 'mailChatProof'
    // D-318 §4.13 — the door's conversations, shared with the proof.
    | 'mailChatConversations'
    // D-318 step 5 — the conversation's mail in the owner's other mailboxes.
    | 'mailChatConversationMail'
    | 'isOwnSend'
    | 'mailFactAiSettled'
    | 'mailFactEvents'
    | 'bootEvents'
    | 'supervisionStack'
    | 'channelDispatchers'
    | 'oauthClientConfigDeps'
    | 'oauthAppConfigDeps'
    // D-174 #22 — the bus + cascade-wired work-entity dispatcher instance
    // (constructed in compose-collection-context); reused by the
    // `work_entity.{upsert,delete}` pair-RPC so writes emit warehouse
    // events on the SAME path the ingredient channel uses.
    | 'workEntityDispatchers'
    | 'situationStore'
    // D-160 A.8 step 6 — inbound messenger media lands in the D-172
    // `received` collection (`origin: 'messenger_media'`).
    | 'inboundFileCollection'
    // D-172 resumable uploads — the webclient upload service backs the
    // `upload.*` rpc + the binary `/ws/upload` socket + the sweep task.
    | 'uploadService'
    // M4 archive download — the webclient download service backs the binary
    // `/ws/download` socket.
    | 'downloadService'
    // M4b.1 archive upload — backs `server.archive.upload.*` + the binary
    // `/ws/archive-upload` socket.
    | 'archiveUploadService'
    // D-338 slice 3 — the Agenda decides whether its AI suggestions' done notice goes.
    | 'scheduledSituations'
  >;
  execution: Pick<
    ExecutionContext,
    | 'situationAccess'
    | 'executeDeps'
    | 'notificationBlock'
    // The `/ask` landing's live batch-membership read — a single-member batch
    // may render its held op's values; a multi-member one may not.
    | 'getBatch'
    // D-210 Phase C — the decorated resumer, for the inbox's no-ask release.
    | 'preflightResumer'
    // D-410 slice 10, part 2 — the bare resumer's go of a call held for its time that nobody stopped.
    | 'goUnstopped'
    // D-201 Slice 10W — the owner's try again of a held approved webhook run.
    | 'continueHeldRun'
    // D-201 Slice 10AB — and the settle of one the process went during.
    | 'settleDiedTryAgain'
    // D-201 Slice 10AP — the answers' resumes still under way, for the reconcile.
    | 'isResumingRun'
    | 'messengerChannels'
    | 'executorConfig'
    | 'connectionOperationProfileStore'
    // D-410 ruling 19 — where the AI's advice on the owner's asks is published.
    | 'publishAskAdvisor'
    // D-410 §15.5 (2026-12-17) — and the line a messenger's ask carries, how many more of its kind wait.
    | 'publishAskMessengerLine'
    | 'reconcileConnectionProfile'
    // D-209 #1 W2b — the webhook door mint writes into the SAME contract
    // stores the Gateway reads (threaded, never rebuilt here).
    | 'contractDefinitionStore'
    | 'grantEntryStore'
    // D-321 — the executor's readiness service, for `packs.tool_status`.
    | 'cliToolStatus'
  >;
  rpc: Pick<
    RpcContext,
    | 'housekeepingRpcDeps'
    | 'upstreamMergeDeps'
    | 'contactMergeDeps'
    | 'engagementHealthDeps'
    | 'notificationsDeps'
    | 'packInstallDeps'
    | 'publishSavedDataViewStore'
    | 'publishTriggerPreview'
    | 'publishReceptionPairs'
    | 'publishRecipeOwnedState'
    | 'publishRecipeMailTemplates'
    | 'packListDeps'
    | 'packUninstallDeps'
    | 'observabilityBundle'
    | 'recipeTrustStore'
    | 'autoRunDeps'
  >;
  runtimeConfig: ServerConfig['runtimeConfig'];
  bootstrapDeps: ServerConfig['bootstrapDeps'];
  scheduleDeps: ServerConfig['scheduleDeps'];
  dishDeps: ServerConfig['dishDeps'];
  migrateDeps: ServerConfig['migrateDeps'];
  pressureDeps: ServerConfig['pressureDeps'];
  lifecycle: Lifecycle | undefined;
  /** Scope-B (D-108/D-109) — the live `server.archive.*` runtime deps,
   *  assembled upstream where the lifecycle (restart drain) + db + version
   *  + exit coexist. Absent (db-less / no-lifecycle harness) → the rpc
   *  stays unwired (`makeArchiveHandlers(undefined).slice === undefined`). */
  archiveDeps?: ArchiveRpcDeps;
  clientTokens: ServerConfig['clientTokens'];
  exposureDeps: ServerConfig['exposureDeps'];
  tlsDomainDeps: ServerConfig['tlsDomainDeps'];
  tokenRotationEmitter:
    | NonNullable<ServerConfig['tokenRotationDeps']>['emitter']
    | undefined;
  rotationEngine:
    | NonNullable<ServerConfig['tlsRenewDeps']>['engine']
    | undefined;
  passportFetchDeps: ServerConfig['passportFetchDeps'];
  identityProbeDeps: ServerConfig['identityProbeDeps'];
  passportUserRpcDeps: ServerConfig['passportUserRpcDeps'];
  keyRotateDeps: ServerConfig['keyRotateDeps'];
  proAuthMachine:
    | NonNullable<ServerConfig['proAuthDeps']>['machine']
    | undefined;
  initialAcmeDomainIssuer?: () => InitialAcmeDomainIssuer | undefined;
  receptionRpcDeps: ServerConfig['receptionRpcDeps'];
  receptionPortDeps: ServerConfig['receptionPortDeps'];
  mcpHttpDeps: ServerConfig['mcpHttpDeps'];
  llmGatewayDeps: ServerConfig['llmGatewayDeps'];
  /** D-148 § A.12 / D-165 enroll-host #1 — booted server identity. Wires
   *  the vendor OAuth substrate: `startVendorOAuth` signs the `state`
   *  token with it and the `/oauth/complete` handler verifies the echoed
   *  state against the same key. Threaded by the pre-listener runtime
   *  (identity is booted before listeners compose; see
   *  `startBootRecoveryAndAdapters`). Absent (db-less / pre-boot harness)
   *  → the whole vendor OAuth substrate stays unwired, exactly like
   *  passport.fetch (start rpc → `not_configured`; `oauth` path role
   *  absent → path-router 404). */
  signingIdentity?: BootedServerIdentity;
  /** D-169 P0 follow-on (Codex 2026-05-28 Angle 2 fold) — publish the
   *  live bridge dispatcher to the executor's late-bound ref BEFORE
   *  the listener starts accepting scheduler dispatches. Wired by
   *  the boot site (`startPostStorageAppCollectionExecutionRuntime`)
   *  to `lateBound.publishBridgeDispatcher`; without this in-chain
   *  publish, cron + auto_run can fire a DOM step into the dom slot
   *  before the dispatcher is wired, mis-classifying the unwired
   *  state as `ROLE_RESTRICTION` "no bridge connected." */
  publishBridgeDispatcher?: (dispatcher: BridgeDispatcher | undefined) => void;
}

/** D-226 — the projection -> wire shape, in ONE place.
 *
 *  ⛔ ENUMERATING PROJECTION. It names the fields it forwards, so a field it
 *  omits reaches the client as `undefined` and the section silently never
 *  renders. That already happened once to `rollups` one layer out, which is why
 *  the per-entity reader and the batched list reader now share this rather than
 *  each keeping their own copy. */
/** D-226 — ⛔ ONE definition for THREE call sites. `contactDeps` was built
 *  three times in `composeListeners`; wiring the batched rollup reader into one
 *  of them would have left the other two serving a contact list with no columns
 *  and nothing failing anywhere — the shape that keeps costing us. */
const buildContactDeps = (
  contactStore: NonNullable<AppContext['contactStoreRef']>,
  recordsStore: StorageContext['recordsStore'],
  /** D-336 slice R — what a contact's changed address carries outside the contact store. */
  app?: Pick<AppContext, 'annotationStoreRef' | 'enrichmentCascadeRef'>,
  mailAutomation?: ContactRpcDeps['mailAutomation'],
  /** D-410 slice 12a, step 1 — the owner's stop list, beside the pause. */
  stopList?: ContactRpcDeps['stopList'],
): ContactRpcDeps => ({
  store: contactStore,
  ...(mailAutomation ? { mailAutomation } : {}),
  ...(stopList ? { stopList } : {}),
  // As a merge carries them: the notes and typed links on the contact, keyed on its address,
  // and its enrichment, recomputed under the new address and the old one's dropped.
  onEmailChanged: async ({ from_email, to_email }) => {
    await app?.annotationStoreRef?.rewriteRecordId('contact', from_email, to_email);
    app?.enrichmentCascadeRef?.cascadeForIdentityChange('contact', to_email, [to_email, from_email]);
  },
  // ⚠ BATCHED, and it must stay that way. Looping `readRootProjections` here
  // would read identically and reintroduce the N+1 the batch exists to kill:
  // 50 rows x 20 packs is 2,050 queries against 41.
  rollupsForKeys: (emails: readonly string[]) => {
    const out: Record<string, TimelineRollup[]> = {};
    // D-336 slice R — each contact's records under every address it answers to.
    for (const [key, projections] of readRootProjectionsBatch(recordsStore, 'contact', emails, (email) => contactStore.addressSet(email))) {
      out[key] = projections.map(toTimelineRollup);
    }
    return out;
  },
});

export const composeListeners = async (
  options: ComposeListenersOptions,
): Promise<ComposeListenersResult> => {
  const {
    port,
    webhooksEnabled,
    storage,
    app,
    collection,
    execution,
    rpc,
    runtimeConfig,
    bootstrapDeps,
    scheduleDeps,
    dishDeps,
    migrateDeps,
    pressureDeps,
    lifecycle,
    archiveDeps,
    clientTokens,
    exposureDeps,
    tlsDomainDeps,
    tokenRotationEmitter,
    rotationEngine,
    passportFetchDeps,
    identityProbeDeps,
    passportUserRpcDeps,
    keyRotateDeps,
    proAuthMachine,
    initialAcmeDomainIssuer,
    receptionRpcDeps,
    receptionPortDeps,
    mcpHttpDeps,
    llmGatewayDeps,
  } = options;

  // D-410 slice 3 — the AI automation service, composed with the mail work below. The paths that check a thread's claim
  // (the door's reply drafts, the trigger dispatcher, D-408's watches and preparations) compose before it and read it
  // late; until it is there, none is held.
  let aiAutomationService: AiAutomationService | undefined;
  // D-419 — the goals, composed beside the AI automations below: an approval's card names those its automation serves.
  let goals: ComposedGoals | undefined;
  const aiAutomationHolds = (ref: { slug: string; record_id: string }): boolean =>
    aiAutomationService?.threadHolder(ref) != null;
  // What a pack action's switch is called as a tool: its row in a contract does not say.
  const packToolNames: PackToolNames = () => toolNamesByDeclaredOp(
    () => execution.executeDeps.contractScan?.('installed_pack', []) ?? [],
    (slug) => execution.executorConfig.manifests.get(slug),
  );

  // D-259 launch gate — this is the FIRST stateful work in this composer. Repair
  // only the hash-pinned, authority-equivalent CLI migrations before any mail,
  // webhook, messenger, HTTP, or WebSocket listener/poller can accept work. The
  // validator check runs AFTER the attempt, so it reports only packs still
  // broken/held rather than warning about a body this boot just repaired.
  if (app.contractStoreRef) {
    await reconcileInstalledPacksOnBoot({
      contractStore: app.contractStoreRef,
      localManifestStore: storage.localManifestStore,
      registry: execution.executorConfig.manifests,
      now: rpc.packInstallDeps?.now ?? (() => Date.now()),
      ...(rpc.packInstallDeps?.packDir !== undefined
        ? { packDir: rpc.packInstallDeps.packDir }
        : {}),
      log: (message: string) => console.warn(message),
    });
  }
  if (typeof storage.localManifestStore.listManifests === 'function') {
    const unrunnable = checkInstalledManifestsOnBoot({
      listManifests: () => storage.localManifestStore.listManifests(),
      log: (message: string) => console.warn(message),
    });
    // ⛔ THE LOG LINE ABOVE REACHES NOBODY ON THE SERVER THIS EXISTS FOR.
    //    An unattended owner is not tailing stdout, and after the reconciler
    //    what survives to here is precisely what a machine DECLINED to fix —
    //    the set a human has to see. So it also pings, with a link.
    //
    // ⚠ Two sibling producers in this tree (`pingReceptionInbox`,
    //   `offerExecutionCase`) are marked "ready-to-wire, boot wiring
    //   DEFERRED" and nothing calls either. A third unwired ping would be
    //   the same non-delivery in a new file, so this one is wired here.
    const notifier = execution.notificationBlock;
    if (unrunnable.length > 0 && notifier !== undefined) {
      // `local_manifest` stores the DECOMPOSED catalog (`codex`), while the
      // surface the owner can update is keyed by the installed PACK
      // (`codex-pack`). Join through installed_pack.ingredient_ids before
      // naming or linking the notice. If that identity cannot be proved, the
      // list remains safe; a guessed detail URL does not.
      const notices = projectUnrunnableFindingsToPacks(
        unrunnable,
        app.contractStoreRef,
      );
      // D-259 — the page it opens. Exactly one unrunnable pack has an
      // unambiguous destination (its detail page); several do not, so they get
      // the list.
      const linkUrl = packsPlace(
        notices.exact_pack_identities && notices.findings.length === 1
          ? notices.findings[0]?.slug
          : undefined,
      );
      // ⚠ NO RESTART DEDUP, AND NONE IS NEEDED. This is `notify`, not `ask`:
      // fire-and-forget, persisting no row, so a restart cannot accumulate
      // anything to deduplicate. The dedup this replaced existed only to stop
      // an ASK minting a fresh open row every boot. Re-announcing a condition
      // that is still true on a restart is what a notification is FOR; the
      // durable half lives on the Packs surface (`packs.unrunnable`).
      void notifyUnrunnablePacks(
        notices.findings,
        (message) => notifier.notify(message),
        linkUrl,
      ).catch(() => undefined);
    }
  }

  // WatchSource generalization — the push-source governance registry
  // (process-wide default; salesforce CometD boot + the reception
  // substrate reach the same instance module-globally).
  const watchSourceRegistry = getDefaultWatchSourceRegistry();
  const contactMailAutomationStore = app.contactStoreRef ? createContactMailAutomationStore(storage.db) : undefined;
  const contactStopListStore = app.contactStoreRef ? createContactStopListStore(storage.db) : undefined;
  // Push sources (webhook / messenger / reception / salesforce CometD)
  // are pull-based in the registry, so a fire only bumps `last_event_at`
  // — the #automation surface wouldn't refresh until a manual reload.
  // Wire the notifier here (where `storage.eventBus` exists): a
  // `markEvent` window rate-caps to ≤1 `automation_rule_changed('watch')`
  // per second and the client re-pulls `watch.list`, recomputing
  // `active`/`last_event_at` fresh. Reuses the `'watch'` mechanism —
  // push rows render in the watch section and the client ignores the
  // mechanism beyond a hint.
  watchSourceRegistry.setChangeNotifier(() =>
    emitAutomationRule(storage.eventBus, 'watch'),
  );

  // D-348 — a rule for a request the owner repeats was made, ended or used: every paired client's
  // Live control re-lists the live ones with their uses left.
  storage.chainRuleStore.onChange(({ op, rule_id }) => {
    storage.eventBus.emit({ kind: 'contract.chain_rule_changed', op, rule_id });
  });

  // D-402 slice F5 (§7.10) — a pre-approval was granted, used or ended: every paired client's pages
  // that list them (Contracts, an AI app's page, a recipe's page, a trigger's page) read again.
  // Guarded: a composition without the store (a db-less boot, a test's) fans nothing.
  storage.triggerPreapprovalStore?.onChange(({ change, id, holder }) => {
    storage.eventBus.emit({ kind: 'contract.preapproval_changed', change, id, holder });
  });

  // D-420 §10 — "Always, for this recipe" before anyone has run it: on a contract's page, and asked once after an update.
  const approvalAhead = composeApprovalAhead({ storage, app, execution });
  approvalAhead?.register();

  // The public-reachability switch for every inbound webhook surface: the
  // runtime key `collection.webhook.public_reachable` or the older
  // `RECUED_PUBLIC_REACHABLE`. One thunk, shared with D-201's intake below.
  const webhookPublicReachable = createWebhookPublicReachable({ runtimeConfig });
  const { connectionWebhookListener } =
    await composeWebhookListeners({
      webhooksEnabled,
      publicReachable: webhookPublicReachable,
      // D-128 P3 vendor-connection webhook receiver + the webhook
      // push-source provider (WatchSource generalization — this wires
      // the receiver module that existed unwired since D-128).
      ...(app.connectionStoreRef ? { connectionStore: app.connectionStoreRef } : {}),
      ...(app.enrichmentStoreRef ? { enrichmentStore: app.enrichmentStoreRef } : {}),
      // D-190 — mirror records on HubSpot HTTP-webhook-accelerated changes too,
      // matching the reconciliation cycle + the Salesforce CometD funnel.
      ...(app.crmRecordMirrorStoreRef ? { crmRecordMirror: app.crmRecordMirrorStoreRef } : {}),
      ...(app.housekeepingStateRef ? { readingState: app.housekeepingStateRef } : {}),
      warehouseBus: app.warehouseBus,
      sourceRegistry: watchSourceRegistry,
      // D-188 — close inbound webhook intake while the server is paused.
      ...(app.serverState
        ? { isPaused: (): boolean => app.serverState!.isPaused() }
        : {}),
    });

  // D-169 P0 — in-process bridge registry. Slice 4's multi-bridge
  // dispatcher pre-filters on each connected bridge's most-recent
  // `granted_origins`; this slice wires the producer side
  // (`bridge.capabilityProfile.push` rpc). The registry is in-RAM —
  // bridge identities persist in `client_tokens`, capability state
  // re-pushes on every reconnect (cold-boot recovery without a
  // durable store).
  const bridgeRegistry = createBridgeRegistry();

  // D-148 P9 § A.13 — vendor webhook port (Slack + Telegram bot
  // callbacks). Shares the same `webhooks_enabled` gate; absent
  // connectionStore (daemon-only) ⇒ port stays unwired and the
  // `/webhooks/*` branch in server.ts never engages. The substrate
  // slice (commit 81554dc8) shipped the port handler + per-vendor
  // descriptors + idempotency ledger.
  //
  // D-163 inbound-answer-dispatcher slice — wire the dispatch seams
  // through `composeInboundAnswerDispatcher` so verified `block_actions`
  // / `callback_query` payloads route through the matching
  // `RemoteChannel.parseInboundReply` into `block.submitAnswer`. Non-
  // callback payloads (Slack `event_callback`, plain Telegram messages)
  // still fall through to the substrate slice's log + drop behavior.
  // The dispatcher always returns both seams — degraded inputs (absent
  // block, absent channel) collapse the corresponding dispatcher to log
  // + drop, so the webhook port has a stable seam regardless.
  // D-163 polish — Telegram `answerCallbackQuery` ack. Composed when
  // the connection store is wired so the inbound-answer dispatcher can
  // clear the user's inline-keyboard spinner after `submitAnswer`
  // records the press. Absent connection store ⇒ ack is undefined and
  // the dispatcher skips the call (Telegram's client-side ~5s timeout
  // clears the spinner on its own — annoying-not-broken).
  const telegramAck = app.connectionStoreRef
    ? composeTelegramCallbackAck({
        connectionStore: app.connectionStoreRef,
        ...(app.keys ? { keys: app.keys } : {}),
      })
    : undefined;
  // D-160 A.8 step 6 downstream consumer — the messenger turn wiring.
  // A verified non-callback user message in the bound conversation
  // queues `runMessengerTurn`; the reply posts back over the vendor
  // transport. Degrades to undefined (seam absent — pre-slice posture)
  // without the orchestrator or connection store. Logged to the
  // console deliberately: the binding-gate refusal (a stranger
  // messaging the bot) is an operator-relevant security line.
  // D-408 slice 7c — the enrolled owner's "Save" on Telegram or Slack keeps a Chat reply as a formal draft: through
  // the kernel draft operations as a run from that chat (its switches and the pause apply), then in the mailbox.
  // Each dependency is read when a Save arrives: the draft operations are wired after this composer runs.
  const mailOf = (slug: string) => collection.collectionRegistry.get('mail', slug) as MailCollection | undefined;
  const incarnationOf = (slug: string) => collection.mailStack?.instances?.getIncarnation?.('mail', slug) ?? null;
  const replyDraftSaver = collection.mailStack ? createChatReplyDraftSaver({
    readMessage: async (sessionId, messageId) => {
      const page = await app.chatDeps?.store.listMessagePage(sessionId, 1, undefined, { around_message_id: messageId });
      return page?.messages.find(message => message.id === messageId);
    },
    mail: {
      get: input => getMailMessage({ getCollection: mailOf, listMailInstances: () => handleMailList(collection.mailStack!.enrollDeps),
        getIncarnation: incarnationOf, ...(app.cacheBlobs ? { blobs: app.cacheBlobs } : {}),
        isPaused: () => app.serverState?.isPaused() ?? false }, input),
      conversation: async input => getMailConversation({ getCollection: mailOf, getIncarnation: incarnationOf }, input),
    },
    createDraft: async (input, source) => {
      const drafts = execution.executeDeps.mailDraft;
      if (!drafts) throw new Error('Saved drafts are unavailable on this server');
      const draft = await drafts('create', parseMailDraftCreate(input), {
        step_id: 'core.mail.draft.create', execution_source: source,
      });
      if (!('draft_id' in draft)) throw new Error('Creating a saved draft returned no draft ID');
      return draft;
    },
    copyToMailbox: async (draftId, source) => {
      const copy = execution.executeDeps.mailDraftSaveToMailbox;
      if (!copy) throw new Error('This server cannot copy a draft into the mailbox');
      return copy({ draft_id: draftId }, { step_id: 'core.mail.draft.save-to-mailbox', execution_source: source });
    },
  }) : undefined;
  const messengerTurnIngest = composeMessengerTurnIngest({
    ...(replyDraftSaver ? { saveReplyDraft: replyDraftSaver } : {}),
    ...(app.chatOrchestratorRef ? { orchestrator: app.chatOrchestratorRef } : {}),
    ...(app.connectionStoreRef ? { connectionStore: app.connectionStoreRef } : {}),
    ...(app.keys ? { keys: app.keys } : {}),
    ...(collection.inboundFileCollection
      ? { fileCollection: collection.inboundFileCollection }
      : {}),
    // Media downloads stream to a data-volume scratch dir (sibling of the CAS
    // root), NOT a tmpfs `/tmp` — so a large download never routes through RAM
    // (D-172 streaming ingest). Same-volume as the CAS keeps putFile's
    // temp→rename atomic.
    ...(app.cacheBlobs
      ? { downloadDir: join(dirname(app.cacheBlobs.root), 'messenger_media_tmp') }
      : {}),
    log: (level, msg, data) => {
      const fn = level === 'warn' ? console.warn : console.log;
      fn(`[messenger] ${msg}`, data ?? '');
    },
  });
  // D-181 slice 6b — the messenger live-control surface (`/recued running` +
  // interactive kill/cancel/promote buttons). Reads the SAME live in-flight
  // registry the `execution.*` rpc wraps; resolves the canonical vendor
  // credential like the turn. Degrades to undefined (the seam stays absent —
  // no `/recued` command, no control buttons) without the registry or the
  // connection store.
  // D-186 — the "Active passes" seam backing `/recued passes`: list + early-
  // revoke active session grants through the SAME `contract-handler` helpers
  // (+ the SAME `contract.contract_definition_changed` broadcast on revoke) the
  // `session_grant.{list,revoke}` rpc uses, so the messenger surface never
  // drifts from the webclient "Active passes" bubble. Absent without the
  // contract store (graceful — the run-control half is unaffected).
  const sessionGrantPasses = app.contractStoreRef
    ? composeSessionGrantPasses({
        contractStore: app.contractStoreRef,
        broadcast: (event) => rpc.observabilityBundle.eventsDeps.bus.emit(event),
        // `/recued passes` names what a pass lets through as the webclient does ("Send an email").
        getManifest: (slug: string) => execution.executorConfig.manifests.get(slug) ?? null,
      })
    : undefined;
  const messengerLiveControl = composeMessengerLiveControl({
    ...(execution.executeDeps.inFlightRegistry
      ? { registry: execution.executeDeps.inFlightRegistry }
      : {}),
    ...(app.connectionStoreRef ? { connectionStore: app.connectionStoreRef } : {}),
    ...(app.keys ? { keys: app.keys } : {}),
    ...(sessionGrantPasses ? { passes: sessionGrantPasses } : {}),
    log: (level, msg, data) => {
      const fn = level === 'warn' ? console.warn : console.log;
      fn(`[messenger] ${msg}`, data ?? '');
    },
  });
  const { messengerDispatchers } = composeInboundAnswerDispatcher({
    ...(storage.preapprovalStorage ? { preapprovalReview: createPreapprovalTelegramIngress(storage.preapprovalStorage.repository) } : {}),
    ...(execution.notificationBlock ? { block: execution.notificationBlock } : {}),
    // D-192 CORE #6 seam 7 (Group D) — the vendor→RemoteChannel registry, the
    // SAME instances the notification block registered (lock-step). Always an
    // object (empty when no connection store) so it threads directly.
    messengerChannels: execution.messengerChannels,
    connectionEnrollment: name => app.connectionStoreRef?.get('notification', name)?.enrolled_at,
    householdRemindersOnly: name => collection.yours?.isHouseholdConnection(name) ?? false,
    // D-158 amendment 2026-10-20 — a plain ask went out through the owner's
    // connection for the channel, so only an answer that came in on it counts.
    ...(app.connectionStoreRef && storage.db ? { plainAskConnection: async (vendor: string) => {
      const row = await createOwnerNotificationConnection(storage.db!, app.connectionStoreRef!, vendor)();
      return 'reason' in row ? null : { name: row.name, enrolled_at: row.enrolled_at };
    } } : {}),
    ...(telegramAck ? { telegramAck } : {}),
    // D-325 §5.1 — a press on a Slack reminder that already closed says so.
    slackPressReply: composeSlackPressReply(),
    // D-177 N.10 — and one in Discord what its message cannot show.
    discordPressReply: composeDiscordPressReply(),
    ...(messengerTurnIngest ? { messengerTurnIngest } : {}),
    ...(messengerLiveControl ? { messengerLiveControl } : {}),
    // D-335 slice Z — a sign-in code a browser step waits for, typed in a chat app the ask reached:
    // taken before the turn and the message event, so it is kept nowhere.
    typedSecrets: browserSecrets,
    // WatchSource messenger push source — verified non-callback user
    // messages emit `data.messenger.<vendor>.message.created`.
    warehouseBus: app.warehouseBus,
    markSourceEvent: (source_key, at) => watchSourceRegistry.markEvent(source_key, at),
  });

  // Several embedders compose a deliberately narrow, read-only connection
  // lookup. Local ingress needs the full live store contract so it can follow
  // enroll, rotation, and delete events; do not mistake a lookup-only adapter
  // for that lifecycle-capable store at runtime.
  const messengerIngressStore = app.connectionStoreRef;
  const canSuperviseMessengerIngress = messengerIngressStore
    && typeof messengerIngressStore.list === 'function'
    && typeof messengerIngressStore.addOnUpsert === 'function'
    && typeof messengerIngressStore.addOnDelete === 'function';
  const messengerIngressSupervisor = canSuperviseMessengerIngress && storage.db
    ? createMessengerIngressSupervisor({
        connectionStore: messengerIngressStore,
        stateStore: createMessengerIngressStateStore(storage.db),
        dispatchers: messengerDispatchers,
        decodeAuth: (row) => {
          const keyProvider = app.keys ? app.keys.keyProvider('connection') : undefined;
          return decodeAuthFromStorage(
            row.auth_ciphertext,
            { kind: row.kind, name: row.name },
            keyProvider,
          );
        },
        ...(app.serverState
          ? { isPaused: (): boolean => app.serverState!.isPaused() }
          : {}),
        isVaultUnlocked: app.isVaultUnlocked,
        // D-238 — the SAME process-shared refresher the send path uses
        // (memoized per connection store). Without it a Teams poll runs on the
        // stored access token and stops working about an hour after enrolment;
        // with a SECOND instance, a poll and a send could exchange concurrently
        // and each invalidate the other's rotated refresh token.
        refreshAuth: getMessengerNotificationRefresher({
          connectionStore: messengerIngressStore,
          ...(app.keys ? { keys: app.keys } : {}),
          onFailure: (failure) => {
            console.warn(
              `[messenger-refresh] ${failure.vendor}: ${failure.reason} — ${failure.detail}`,
            );
          },
        }),
        ...(app.vaultStateBus
          ? { subscribeVault: (listener) => app.vaultStateBus.subscribe(listener) }
          : {}),
        log: (level, message, data) => {
          const fn = level === 'warn' ? console.warn : console.log;
          fn(`[messenger-ingress] ${message}`, data ?? '');
        },
      })
    : undefined;
  // D-188 — the supervisor stops each messenger runner while the owner's pause holds (its
  // reconcile reads the pause, as it reads the vault): run one on each of the pause's edges.
  if (bootstrapDeps !== undefined && messengerIngressSupervisor !== undefined) {
    const applyPause = bootstrapDeps.onPauseChanged;
    const supervisor = messengerIngressSupervisor;
    bootstrapDeps.onPauseChanged = async (paused): Promise<void> => {
      const [work, ingress] = await Promise.allSettled([applyPause?.(paused), supervisor.reconcile()]);
      if (work.status === 'rejected') throw work.reason;
      if (ingress.status === 'rejected') throw ingress.reason;
    };
  }
  // D-158 P2b — the inbound reply-by-email funnel, the peer of the Slack /
  // Telegram webhook dispatcher above. Email has no webhook: a reply arrives in
  // the notification account's own mailbox, and a mail upsert hook checks it
  // there. D-318 P23 — only a reply proven to be the owner's answers an ask:
  // the Sent copy in a mailbox Recued reads, or the owner's notification
  // address with a DMARC pass (wire-inbound-email-answer.ts). Inert unless the
  // block and the connection store are composed.
  const emailReplyConnStore = app.connectionStoreRef;
  const mailboxEmail = (slug: string) => (collection.collectionRegistry.get('mail', slug) as MailCollection | undefined)?.accountEmail;
  const resolveEmailAnswerAccounts = (connection_name = 'email') => {
    const record = emailReplyConnStore?.get('notification', connection_name);
    return record ? emailAnswerAccountsOf(record, mailboxEmail) : null;
  };
  // A plain ask went through the owner's email connection, so its reply is checked against it.
  const ownerEmailConnection = emailReplyConnStore && storage.db ? createOwnerEmailConnection(storage.db, emailReplyConnStore) : undefined;
  const emailCloseDay = storage.db && app.chatOrchestratorRef?.turnQueue && app.openNoticeConversationRef ? createEmailCloseDay({
    db: storage.db,
    openNoticeConversation: () => app.openNoticeConversationRef,
    queue: () => app.chatOrchestratorRef?.turnQueue,
    ...(app.keys ? { getKey: app.keys.keyProvider('chat') } : {}),
    canRun: () => app.isVaultUnlocked() && !(app.serverState?.isPaused() ?? false),
    ...(app.vaultStateBus ? { subscribeVault: listener => app.vaultStateBus.subscribe(listener) } : {}),
    readReply: async (source, rfc_message_id) => {
      const mailbox = collection.collectionRegistry.get('mail', source.slug) as MailCollection | undefined;
      const record = mailbox?.get(source.record_id);
      if (!record || record.hot_fields.rfc_message_id !== normalizeRfcMessageId(rfc_message_id)) return null;
      const title = typeof record.hot_fields.subject === 'string' ? repliedClosingTitle(record.hot_fields.subject) : undefined;
      if (!title) return null;
      const body = app.cacheBlobs ? await materializeMailBody(record, app.cacheBlobs) : record.body_inline ?? null;
      if (body === null) return null;
      const text = emailReplyText(body).trim();
      return text ? { title, text, quoted: emailQuotedLines(body) } : null;
    },
    log: (level, msg, data) => (level === 'warn' ? console.warn : console.log)(`[email-reply] ${msg}`, data ?? ''),
  }) : undefined;
  if (emailCloseDay) collection.yours?.bindEmailCloseDay(emailCloseDay);
  // D-410 ruling 16, part 5c-2 — the owner's own addresses (every mailbox Recued reads as theirs, and each email
  // notification connection's sender and recipient): none of them answers a colleague's ask, or is written as one.
  const ownerAddresses = (): string[] => [
    ...collection.collectionRegistry.list().filter((c) => c.platform === 'mail')
      .map((c) => (c as { accountEmail?: unknown }).accountEmail)
      .filter((address): address is string => typeof address === 'string' && address.length > 0),
    ...(emailReplyConnStore !== undefined && typeof emailReplyConnStore.list === 'function'
      ? emailReplyConnStore.list({ kind: 'notification' })
        .filter((row) => row.subtype === 'email' || (row.name === 'email' && !row.subtype))
        .flatMap((row) => {
          const accounts = emailAnswerAccountsOf(row, mailboxEmail);
          return accounts ? [accounts.sender_address, accounts.recipient_address] : [];
        })
      : []),
  ];
  // A colleague's answer continues its run as the sweep continues it (`wire-owner-check-person-sweep.ts`).
  const personAskStore = storage.ownerCheckPersonAskStore;
  const personCheckpoints = execution.executeDeps.checkpointStore;
  // D-410 ruling 16, part 5c-3 — and an answer to a test ask is the check's test, which the owner sent from its page
  // (only where a test ask can be emailed: the page's button is refused, saying why, elsewhere).
  const personTests = personAskStore !== undefined && storage.ownerCheckTestStore !== undefined
    ? createOwnerCheckPersonTests({ store: personAskStore, tests: storage.ownerCheckTestStore,
      manifestOf: (slug: string) => execution.executeDeps.executorConfig.manifests.get(slug),
      ...(execution.executeDeps.deliverOwnerCheckPersonAsk !== undefined
        ? { deliver: execution.executeDeps.deliverOwnerCheckPersonAsk } : {}) })
    : undefined;
  const personNotices = aiAutomationNoticeInputs({
    block: execution.notificationBlock, auditLog: storage.auditLog, publicAddress: storage.publicAddress,
  });
  const personAnswers = personAskStore !== undefined && storage.auditLog !== undefined && personCheckpoints !== undefined
    ? createOwnerCheckPersonAnswersFor({ store: personAskStore, auditLog: storage.auditLog, checkpoints: personCheckpoints,
      getExecuteDeps: () => execution.executeDeps,
      ...(execution.executeDeps.deliverOwnerCheckPersonAsk !== undefined
        ? { deliver: execution.executeDeps.deliverOwnerCheckPersonAsk } : {}),
      // 2026-12-25 — what a colleague wrote back instead of an answer, told to the owner at once.
      ...(personNotices.notify !== undefined ? { tellOwner: ((notices: AiAutomationNoticeDeps) =>
        ({ ask_id, message }: OwnerCheckPersonNotice) => sendAiAutomationNotice(notices, { message, place: '#approvals', target: ask_id })
      )({ ...personNotices, notify: personNotices.notify }) } : {}),
      ...(storage.ownerCheckTestStore !== undefined ? { tests: storage.ownerCheckTestStore } : {}) })
    : undefined;
  const inboundEmailAnswer = composeInboundEmailAnswer({
    ...(personAskStore !== undefined && personAnswers !== undefined ? { personAsks: {
      get: (ask_id: string) => personAskStore.get(ask_id),
      answer: (input: { readonly ask_id: string; readonly by: string; readonly answer: 'yes' | 'no' }) => personAnswers.answer(input),
      unread: (input: { readonly ask_id: string; readonly by: string; readonly text: string; readonly automatic?: boolean }) =>
        personAnswers.unread(input),
      // D-410 ruling 23, step 23f — and a reply to one a newer version replaced is answered, saying so, once.
      ...(execution.executeDeps.tellOwnerCheckPersonReplaced !== undefined ? { replaced: ((tell) =>
        (input: { readonly ask_id: string; readonly to: string; readonly in_reply_to?: string }) =>
          tell(input.ask_id, { to: input.to, ...(input.in_reply_to !== undefined ? { in_reply_to: input.in_reply_to } : {}) })
      )(execution.executeDeps.tellOwnerCheckPersonReplaced) } : {}),
    } } : {}),
    ownerAddresses,
    ...(execution.notificationBlock ? { block: execution.notificationBlock } : {}),
    ...(emailReplyConnStore
      ? {
          resolveAccounts: resolveEmailAnswerAccounts,
          ...(ownerEmailConnection ? { resolveOwnerAccounts: async () => {
            const row = await ownerEmailConnection(); return 'reason' in row ? null : emailAnswerAccountsOf(row, mailboxEmail);
          } } : {}),
          resolveAccountCandidates: () => {
            const rows = typeof emailReplyConnStore.list === 'function'
              ? emailReplyConnStore.list({ kind: 'notification' }) : [];
            const names = rows.filter(row => row.subtype === 'email' || (row.name === 'email' && !row.subtype)).map(row => row.name);
            if (names.length === 0) names.push('email');
            return names.flatMap(name => {
              const accounts = resolveEmailAnswerAccounts(name);
              return accounts ? [accounts] : [];
            });
          },
        }
      : {}),
    // D-343 — a reply to the day's email that answers no reminder closes the day: a conversation
    // in the app, the owner's own turn, the records asked for as the app asks for them.
    ...(emailCloseDay ? { closeDay: emailCloseDay } : {}),
    log: (level, msg, data) => {
      const fn = level === 'warn' ? console.warn : console.log;
      fn(`[email-reply] ${msg}`, data ?? '');
    },
  });
  collection.emailAnswerHook.bind((msg, ctx) => inboundEmailAnswer.onMessageUpserted(msg, ctx));

  // D-318 step 2 — proof (a): a message in the chat mailbox is the owner's only
  // when their own mailbox sent it. Started here, after every mailbox is
  // registered (`startBootRecoveryAndAdapters` runs before the listeners), with
  // the notice that tells the owner when one is not.
  const mailChatProof = collection.mailChatProof;
  let mailChatAnswers: MailChatAnswers | undefined;
  let stopMailChatSettled: (() => void) | undefined;
  let stopMailChatContinued: (() => void) | undefined;
  if (mailChatProof !== undefined) {
    const notifier = execution.notificationBlock;
    if (notifier !== undefined) {
      mailChatProof.bindNotify((message, extras) => notifier.notify(message, undefined, extras));
    }
    // D-318 step 3 — a proven request becomes a chat turn in the `mail` queue
    // family, in its own conversation (`mail:<chat mailbox>:<conversation>`).
    // The family is registered here even with nothing proven yet, so turns a
    // restart left queued run.
    const mailChatTurns = app.chatOrchestratorRef && collection.mailChatDoor && collection.mailChatConversations
      ? composeMailChatTurns({
          orchestrator: app.chatOrchestratorRef,
          door: collection.mailChatDoor,
          mailboxes: () => collection.collectionRegistry.list()
            .filter((entry): entry is MailCollection => entry.platform === 'mail'),
          readBody: (record) => (app.cacheBlobs
            ? materializeMailBody(record, app.cacheBlobs)
            : Promise.resolve(record.body_inline ?? null)),
          conversations: collection.mailChatConversations,
          // A reply to a conversation the owner deleted starts a new one.
          ...(app.chatStoreRef
            ? { sessionExists: (session_id: string) => app.chatStoreRef!.getSession(session_id) !== null }
            : {}),
          // Step 5 — a turn that ended may owe an answer.
          afterTurn: () => mailChatAnswers?.kick(),
          // Step 6 — the owner's clock, for when a request too late to act on arrived.
          timeZone: () => resolveServerTimeZone(
            storage.serverTimeZoneStore?.read(),
            Intl.DateTimeFormat().resolvedOptions().timeZone,
          ),
          log: (level, msg, data) => {
            const fn = level === 'warn' ? console.warn : console.log;
            fn(`[mail-chat] ${msg}`, data ?? '');
          },
        })
      : undefined;
    if (mailChatTurns !== undefined) mailChatProof.bindAdmit(mailChatTurns.admit);
    mailChatProof.start();
    // D-318 step 5 — the answer goes back by email, from the chat mailbox, in
    // the request's thread. Owed from the answer's own commit (a trigger on the
    // chat's messages), so it needs the chat's database and store.
    const answersDb = storage.db;
    mailChatAnswers = mailChatTurns !== undefined && answersDb !== undefined && app.chatStoreRef
      && collection.mailChatDoor && collection.mailChatConversations
      ? composeMailChatAnswers({
          db: answersDb,
          chatStore: app.chatStoreRef,
          door: collection.mailChatDoor,
          mailboxes: () => collection.collectionRegistry.list()
            .filter((entry): entry is MailCollection => entry.platform === 'mail'),
          requests: mailChatProof,
          conversations: collection.mailChatConversations,
          claims: createMailSendClaimStore(answersDb),
          // An answer whose attempt ended unknown is the owner's to settle, as
          // any fenced send is: "Did this email go out?".
          askOwner: async (reconciliation_id) => {
            await raiseMailSendOutcomeAsk({
              notifier: execution.notificationBlock,
              claims: createMailSendClaimStore(answersDb),
              reconciliation_id,
              now: Date.now(),
            });
          },
          closeOwnerQuestion: (reconciliation_id) =>
            closeMailSendOutcomeAsk({ notifier: execution.notificationBlock, reconciliation_id }),
          publicBaseUrl: () => storage.publicAddress.baseUrl('root'),
          // D-410 slice 3 — no reply draft for an email whose thread an AI automation works.
          replyDraftThreadHeld: aiAutomationHolds,
          isUnlocked: app.isVaultUnlocked,
          // D-188 — no answer leaves while the owner's pause holds.
          ...(app.serverState !== undefined ? { isPaused: () => app.serverState!.isPaused() } : {}),
          ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
          // The follow-up after an approval names the recipe by its title.
          toolTitle: (tool_name) => recipeToolTitle(storage.recipeStore, tool_name),
          log: (level, msg, data) => {
            const fn = level === 'warn' ? console.warn : console.log;
            fn(`[mail-chat] ${msg}`, data ?? '');
          },
        })
      : undefined;
    if (mailChatAnswers !== undefined) {
      const notifier = execution.notificationBlock;
      if (notifier !== undefined) {
        mailChatAnswers.bindNotify((message, extras) => notifier.notify(message, undefined, extras));
      }
      mailChatAnswers.start();
      // Part 2 — a run an email turn left waiting for an approval: its result
      // follows in the thread.
      const answers = mailChatAnswers;
      stopMailChatSettled = app.onChatRunSettled?.((settled) => answers.onRunSettled(settled));
      // D-337 — an email chat carrying on after an approval: its answer is owed from the commit,
      // and goes now, as after one of the door's own turns, not at the next idle look.
      stopMailChatContinued = app.onChatHeldResultTurnEnded?.(sendAfterContinuation(answers));
    }
  }

  const vendorWebhookListener = composeVendorWebhookPort({
    webhooksEnabled,
    ...(app.connectionStoreRef ? { connectionStore: app.connectionStoreRef } : {}),
    // D-192 seam 11 — vendor → dispatcher, built once over the registry. A new
    // chat transport threads through here with no edit.
    messengerDispatchers,
    // D-188 — close the vendor webhook port (chat-transport intake) while paused.
    ...(app.serverState
      ? { isPaused: (): boolean => app.serverState!.isPaused() }
      : {}),
  });

  if (app.chatDeps) app.chatDeps.messengerReceiveStatus = vendor => {
    if (!app.isVaultUnlocked()) return 'locked';
    if (app.serverState?.isPaused()) return 'paused';
    const status = messengerIngressSupervisor?.status(vendor, vendor);
    if (status?.state === 'webhook' && vendorWebhookListener === undefined) return 'not_connected';
    return status?.state ?? 'unknown';
  };
  // D-329 — a held write's chat card answers its hold's ask, as any approval channel does,
  // and a card whose hold expired unawares lapses instead of erroring.
  if (app.chatDeps && execution.notificationBlock) {
    app.chatDeps.answerHeldPlanAsk = createChatCardAnswerer(
      execution.notificationBlock,
      {
        ...(execution.executeDeps.checkpointStore !== undefined
          ? { checkpointStore: execution.executeDeps.checkpointStore }
          : {}),
        ...(execution.executeDeps.gatedActionStore !== undefined
          ? { gatedActionStore: execution.executeDeps.gatedActionStore }
          : {}),
      },
      () => aiAutomationService,
      app.onChatRunSettled,
    );
    // D-336 slice E — the owner's change to a held save, made on its card while approving
    // it: checked by the owner's lookups, then written onto the hold and the proposal.
    app.chatDeps.claimRecords = ownerClaimRecords({
      ...(app.contactStoreRef ? { contacts: app.contactStoreRef } : {}),
      ...(storage.workEntityStoreRef ? { work: storage.workEntityStoreRef } : {}),
    });
    const plans = app.chatDeps.planApprovalStore;
    if (execution.executeDeps.checkpointStore !== undefined && plans !== undefined) {
      app.chatDeps.editHeldPlan = createHeldPlanEditor({
        checkpointStore: execution.executeDeps.checkpointStore,
        plans,
      });
    }
    // D-343 (the owner, 2026-11-14) — a day's record held while an earlier one of the same day
    // waits in that conversation replaces it: the earlier ask closes everywhere ("Replaced by a
    // newer version."), with nothing run and no one's no. After the hold's own handler.
    if (execution.executeDeps.checkpointStore !== undefined && execution.executeDeps.gatedActionStore !== undefined
      && plans !== undefined) {
      const replaceDayRecords = createDayRecordReplacer({ plans, withdraw: createHeldWriteWithdrawal({
        block: execution.notificationBlock,
        checkpointStore: execution.executeDeps.checkpointStore,
        gatedActionStore: execution.executeDeps.gatedActionStore,
        plans,
        emit: (event) => rpc.observabilityBundle.eventsDeps.bus.emit(event as never),
      }) });
      const held = app.tier1HeldRef;
      app.tier1HeldRef = async (call) => {
        try { await held?.(call); } finally { await replaceDayRecords(call); }
      };
    }
  }

  // WatchSource messenger push-source provider — one governance row per
  // enrolled messenger-capable notification connection (slack /
  // telegram; the row name IS the vendor per D-163 I-4). Active when
  // the vendor webhook port is composed — per-message auth lives at the
  // port (HMAC / secret-token), so reachability is just network
  // plumbing the operator owns.
  if (app.connectionStoreRef) {
    const messengerConnectionStore = app.connectionStoreRef;
    watchSourceRegistry.register('messenger', {
      list() {
        const rows: WatchSourceStatusEntry[] = [];
        // D-192 seam 12 — every declared chat transport, so a new one appears in
        // the watch-source list with no edit here.
        for (const vendor of listMessengerVendors()) {
          const connection = messengerConnectionStore.get('notification', vendor);
          if (connection === null) continue;
          const status = messengerIngressSupervisor?.status(vendor, vendor) ?? null;
          const webhookActive = status?.state === 'webhook' && vendorWebhookListener !== undefined;
          const localActive = status?.state === 'active';
          const active = webhookActive || localActive;
          rows.push({
            source_key: messengerSourceKey(vendor),
            mechanism: 'messenger',
            // The declaration already carries the string a human should read.
            label: `${getMessengerVendorDeclaration(vendor)?.display_name ?? vendor} inbound messages`,
            emits: [`data.messenger.${vendor}.message.created`],
            active,
            inactive_reason: active
              ? null
              : status?.detail
                ?? (status?.state === 'webhook'
                  ? 'inbound webhooks are off (webhooks_enabled)'
                  : status === null
                    ? 'messenger ingress is not configured'
                    : `messenger ingress is ${status.state}`),
            last_event_at: null,
          });
        }
        return rows;
      },
    });
  }

  const pollCalendarDeps = collection.calendarStack ? {
    instances: collection.calendarStack.instances,
    getCollection: (slug: string) => collection.collectionRegistry.get('calendar', slug) as CalendarCollection | undefined,
    ...(app.serverState ? { isPaused: () => app.serverState!.isPaused() } : {}),
  } : undefined;
  const calendarBusyShares = storage.db && pollCalendarDeps && receptionPortDeps && receptionRpcDeps
    ? createCalendarBusyShares({
        db: storage.db,
        calendars: createCalendarBusyShareReader(pollCalendarDeps.instances, pollCalendarDeps.getCollection, receptionPortDeps.now),
        getPepper: receptionPortDeps.getPepper,
        getShareBaseUrl: receptionRpcDeps.getShareBaseUrl,
        now: receptionPortDeps.now,
        auditLog: receptionRpcDeps.auditLog,
      })
    : undefined;
  const handoffContacts = app.contactStoreRef;
  const taskHandoffs = storage.db && storage.workEntityStoreRef && handoffContacts && collection.workEntityDispatchers
    && receptionPortDeps && receptionRpcDeps
    ? createTaskHandoffs({
        db: storage.db,
        work: storage.workEntityStoreRef,
        resolveContact: ref => handoffContacts.getByContactIdResolved(ref) ?? handoffContacts.get(ref),
        getPepper: receptionPortDeps.getPepper,
        getShareBaseUrl: receptionRpcDeps.getShareBaseUrl,
        now: receptionPortDeps.now,
        taskWritten: collection.workEntityDispatchers.ownerTaskWritten,
      })
    : undefined;
  const calendarStack = collection.calendarStack;
  const calendarEventCreations = calendarStack && storage.db ? createCalendarEventCreationStore(storage.db) : undefined;
  // Said only where they are sent, and of an event as they are sent for it (`wireCalendarAlerts`).
  const usualCalendarAlertMinutes = storage.db && execution.notificationBlock
    ? usualAlertMinutes(() => storage.notificationKindPolicyStore.get('calendar'), collection.occasionEvents?.usualAlert) : undefined;
  const readTaskForCalendar = calendarEventCreations && collection.workEntityDispatchers ? storage.workEntityStoreRef?.readTask : undefined;
  const mailboxSyncWatch = collection.mailStack && storage.db && storage.auditLog && execution.notificationBlock
    ? createMailboxSyncWatchStore(storage.db, collection.mailStack.enrollDeps.instances) : undefined;
  const mailboxSyncAlerts = mailboxSyncWatch && storage.auditLog && execution.notificationBlock
    ? createMailboxSyncAlertRuntime({ store: mailboxSyncWatch, auditLog: storage.auditLog, notifier: execution.notificationBlock,
      canRun: () => (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root') }) : undefined;
  // D-444 §10.2 — an email that answers a template's question with anything but one of its words: the owner says which it is.
  const mailFactOwnerAsks = storage.mailFactStoreRef && collection.mailFactWriter && collection.mailStack && app.cacheBlobs
    && storage.eventBus && execution.notificationBlock
    ? wireMailFactOwnerAsks({ store: storage.mailFactStoreRef, writer: collection.mailFactWriter, notifier: execution.notificationBlock,
      mail: { registry: collection.collectionRegistry, blobs: app.cacheBlobs }, eventBus: storage.eventBus,
      canRun: () => (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      log: (message, detail) => { console.warn(`[mail-facts] ${message}`, detail); } }) : undefined;
  // D-410 slice 8, part 3 — a payout that read back different from what Recued checked pauses the AI automation that
  // made it, saying why, and tells the owner (§3.6, §17).
  if (dishDeps && storage.auditLog && execution.notificationBlock && storage.payoutLedgerStore !== undefined) {
    storage.payoutLedgerStore.onRecorded(createPayoutReadBackNotice({
      dishes: dishDeps, notifier: execution.notificationBlock, auditLog: storage.auditLog,
      recipeNameOf: (recipe_id) => {
        const name = storage.recipeStore.get(recipe_id)?.metadata?.name;
        return typeof name === 'string' && name.length > 0 ? name : undefined;
      },
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root'),
    }));
  }
  // D-410 slice 9, part 2 — and withdraws its op's proof until its test passes again (§3.6).
  if (storage.payoutLedgerStore !== undefined && storage.opProofStore !== undefined) {
    storage.payoutLedgerStore.onRecorded(withdrawProofOnDiffers(storage.opProofStore));
    // D-410 ruling 16, part 3 — and the tests of the owner's own checks on that op, until each is tested again.
    if (storage.ownerCheckTestStore !== undefined) {
      storage.payoutLedgerStore.onRecorded(withdrawOwnerCheckTestsOnDiffers(storage.ownerCheckTestStore));
    }
  }
  const taskUpdates = storage.db && storage.workEntityStoreRef && collection.workEntityDispatchers
    ? createTaskUpdates({ db: storage.db, work: storage.workEntityStoreRef, getIncarnation: incarnationOf,
      getMail: (slug, id) => mailOf(slug)?.get(id) ?? null })
    : undefined;
  const collectionDeps: CollectionDeps = {
    ...(receptionRpcDeps?.availabilityPolls ? { availabilityPolls: receptionRpcDeps.availabilityPolls } : {}),
    ...(app.ownerDocumentSearch ? { ownerDocumentSearch: app.ownerDocumentSearch } : {}),
    registry: collection.collectionRegistry,
    // D-192 Fork B — surface vendor-mirrored files (`file_meta_ref`) in the
    // `data.mirror.search` files picker alongside the CAS collection.
    ...(app.fileMetaStoreRef ? { fileMetaStore: app.fileMetaStoreRef } : {}),
    ...(app.fileSourceSyncStateRef ? { fileSourceSyncState: app.fileSourceSyncStateRef } : {}),
    ...(storage.fileStack ? { fileEnroll: storage.fileStack.enrollDeps } : {}),
    ...(collection.calendarStack
      ? { calendarEnroll: collection.calendarStack.enrollDeps }
      : {}),
    ...(calendarEventCreations ? { calendarEventCreations } : {}),
    ...(usualCalendarAlertMinutes ? { usualCalendarAlertMinutes } : {}),
    ...(calendarStack && storage.db ? { calendarTimeBlocks: createCalendarTimeBlocks(storage.db) } : {}),
    ...(readTaskForCalendar ? { readTaskForCalendar } : {}),
    ...(storage.workEntityStoreRef ? { readBookingsForCalendar: storage.workEntityStoreRef.listConfirmedBookingOverlaps } : {}),
    // D-407 slice 5 — an event's Occasion tick, beside the event's own read.
    ...(collection.occasionEventAdoption ? { calendarEventOccasion: (slug: string, source_id: string) =>
      collection.occasionEventAdoption!.block(slug, source_id) } : {}),
    ...(collection.mailStack ? { mailEnroll: { ...collection.mailStack.enrollDeps, ...(mailboxSyncWatch ? { syncWatch: mailboxSyncWatch } : {}) } } : {}),
    ...(app.cacheBlobs ? { mailBodyBlobs: app.cacheBlobs } : {}),
    ...(taskUpdates ? { mailTaskUpdates: true as const } : {}),
    ...(app.annotationStoreRef ? { mailAttachmentLinks: app.annotationStoreRef } : {}),
    // D-318 step 1 — `collection.mail.chat_door.*`, and the chat mailbox's flag
    // in `collection.mail.list`.
    ...(collection.mailChatDoor ? { mailChatDoor: collection.mailChatDoor } : {}),
    // D-410 ruling 28 — `collection.mail.checker_pin.*`.
    ...(collection.mailCheckerPins ? { mailCheckerPins: collection.mailCheckerPins } : {}),
    // Step 7 — the test round trip's view of each request: the proof's record
    // and its answer.
    ...(mailChatProof ? { mailChatRequests: mailChatProof } : {}),
    ...(mailChatAnswers ? { mailChatAnswers } : {}),
    ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
    ...(app.annotationStoreRef
      ? {
          annotationCascade: (col: string, id: string) =>
            app.annotationStoreRef!.cascadeDelete(col, id),
        }
      : {}),
    ...(app.enrichmentCascadeRef
      ? {
          enrichmentCascadeOnDelete: (scope, id) =>
            app.enrichmentCascadeRef!.cascadeForSourceDelete(scope, id),
          enrichmentCascadeOnUpdate: (scope, id) =>
            app.enrichmentCascadeRef!.cascadeForSourceUpdate(scope, id),
        }
      : {}),
  };

  // D-169 P1 Codex Angle 6/7 fold — `system.status` rpc deps. The
  // bridge side-panel section #1 reads its rich status snapshot from
  // here on mount + each periodic refresh; without composing this slot
  // the rpc surfaces `not_configured` and the panel never populates
  // (P1 acceptance gap). Lazy-bound wsHandle: `createServerHandlerSet`
  // takes deps as input + returns the handle, so we hold a ref + thunk
  // through it; the post-construct line below assigns the live handle.
  let wsHandleForStatusRef: WsServerHandle | undefined;
  /** D-272 — the address the LAN listener BOUND, filled further down where the
   *  resolution happens. Same lazy-ref discipline as `wsHandleForStatusRef`
   *  above: `network.local_urls` is composed before `resolveLanAddress` runs,
   *  and a getter wants the call-time value anyway.
   *
   *  ⚠ `undefined` until then, and the handler OMITS the field rather than
   *  guessing — a probe that has not run must not report "not exposed". */
  let lanBindAddressRef: string | undefined;
  /** D-273 — the port-mapping supervisor, built once the LAN address and the
   *  runtime config are both known. Held as a ref for the same reason as
   *  `lanBindAddressRef`: `network.port_mapping` is composed before this exists,
   *  and the rpc must read the LIVE status rather than a snapshot taken at
   *  compose time — which would report the state before the first reconcile
   *  forever. */
  let portMappingSupervisorRef: PortMappingSupervisor | null = null;
  let portMappingProtocolRef: 'igd' | 'nat-pmp' | undefined;
  const serverStartedAtSeconds = Math.floor(Date.now() / 1000);
  // ⛔⛔ READ THE IDENTIFIER, NEVER `globalThis.__RECUED_SERVER_VERSION__`.
  // `__RECUED_SERVER_VERSION__` is an esbuild DEFINE, and a define substitutes
  // IDENTIFIER REFERENCES — not the property half of a member expression. So
  // this line compiled to a literal `globalThis.__RECUED_SERVER_VERSION__`
  // lookup in every shipped bundle (verified in 26.8.28's `dist/bin.js`),
  // nothing ever assigns that property, and it was `undefined` on every server
  // that has ever run. The banner reads correctly only because it goes through
  // `SERVER_VERSION`, which uses the bare identifier.
  //
  // 🔑 IT WAS NOT COSMETIC. D-178 later wired the update path to this same
  // variable, so `boot-reconcile` compared `stable:unknown` against the staged
  // `stable:<version>`, never matched, and counted every HEALTHY boot as a
  // failed one — auto-reverting the update on the third restart. Measured on a
  // real enrolled realm against the published 26.8.28: three clean boots
  // (`Status: Running`, /health 200), then `rolled_back … boot health failed 3
  // times`. No update could ever commit.
  const SERVER_VERSION_DEFINE: string = SERVER_VERSION;
  const systemStatusDeps: SystemStatusDeps = {
    getServerDisplayName: () =>
      execution.executeDeps?.serverName ?? 'recued',
    getServerVersion: () => SERVER_VERSION_DEFINE,
    getUptimeSeconds: () =>
      Math.max(0, Math.floor(Date.now() / 1000) - serverStartedAtSeconds),
    getWsServer: () => wsHandleForStatusRef,
    // Approximate last-sync as the most-recent `connected_at` across
    // the live WS roster — a fresh inbound message extends connected_at
    // on every register frame the dispatcher receives. Sufficient
    // resolution for the side-panel's "Last sync 5m ago" UX without
    // threading a per-message timestamp tracker through the dispatcher
    // (a follow-on slice can replace with that finer signal).
    getLastSyncAt: () => {
      if (!wsHandleForStatusRef) return null;
      const rows = wsHandleForStatusRef.listConnectedInstances();
      if (rows.length === 0) return null;
      let max = 0;
      for (const r of rows) {
        if (r.connected_at > max) max = r.connected_at;
      }
      return max > 0 ? max * 1000 : null;
    },
    // Pending-asks counter rides off the notification block when wired
    // (block-internal `countOutstandingAsks`); absent → `null` (the
    // side panel renders "—" without faking zeros).
    ...(execution.notificationBlock
      ? {
          countPendingAsks: () =>
            execution.notificationBlock!.countOutstandingAsks().then(
              (n) => n,
              () => null,
            ),
          // λ×W ask-load readout — same block, same best-effort posture.
          getAskLoadStats: () =>
            execution.notificationBlock!.askLoadStats().then(
              (s) => s,
              () => null,
            ),
        }
      : {}),
    // Durable paired-device count — includes offline pairs per spec
    // § N.5 #1. Joins `client_tokens` (non-revoked) when wired; absent
    // → falls back to the live connected count (degraded shape, still
    // functional). Counts ALL kinds (`bridge` + `webclient` + `cli`).
    ...(clientTokens
      ? {
          getPairedClientCount: () =>
            clientTokens.list({ include_revoked: false }).length,
        }
      : {}),
    // D-212 §7.10 — the standing sealing posture. Read live from the key
    // store's own header on every snapshot, not captured at compose time:
    // `bootSigningIdentity` runs after this deps object is built, and a
    // posture cached from before it would report `null` forever.
    //
    // 🔑 This is the floor that replaced the retracted §7.9 refusal. An
    // operator may run an unsealed keyfile; what they may not do is run one
    // without knowing, so `'none'` has to reach a client and be rendered as
    // the warning it is — never collapsed into the not-wired `null`.
    getKeyfileSealing: () =>
      storage.signingIdentity?.keyStore.sealingPosture?.() ?? null,
  };

  // D-178 — release update-check orchestrator deps. Shares the booted db
  // (rollout salt + anti-replay floor in `server_state`); current version
  // from the build-time define. Undefined on an unsupported platform.
  const releaseCheckDeps = buildReleaseCheckDeps({
    db: storage.db,
    currentVersion: SERVER_VERSION_DEFINE,
  });
  const updateModeDeps = buildUpdateModeDeps(storage.db);

  // D-235 P1 — this server's Pro DDNS reservation, for the custom-domain
  // preflight's delegation target. Read-only, and a parallel read-only instance
  // of the very row the cert-stack handle state machine writes — safe.
  let proDdnsBindingStore: ReturnType<typeof createSqliteHandleStateStore> | undefined;
  const readProDdnsBinding = async (): Promise<
    { handle: string; zone_label?: string; subscription_active: boolean } | null
  > => {
    proDdnsBindingStore ??= createSqliteHandleStateStore({ db: storage.db });
    const state = await proDdnsBindingStore.load();
    if (!state || state.current_handle.length === 0) return null;
    return {
      handle: state.current_handle,
      ...(state.ddns_zone !== undefined ? { zone_label: state.ddns_zone } : {}),
      // ⚠ `active` ONLY — `grace` is deliberately excluded, the same call
      //   `wire-pro-cert-enrollment.ts` makes: the cloud has already pulled a
      //   lapsed subscription's DNS records, so DNS-01 cannot validate and
      //   every attempt would burn CA quota to fail.
      subscription_active: state.subscription_state === 'active',
    };
  };
  // D-178 slice 4b — apply/rollback orchestrator. Built only on a self-applying
  // channel (binary / docker-thin); the restart port rides the SAME lifecycle
  // drain → supervisor handoff the bootstrap `requestRestart` rpc uses, read
  // lazily so compose-lifecycle's late `onRestartRequested` assignment is in
  // place by apply time.
  //
  // D-178 P1 — `isQuiesced` is now a REAL signal (I-5: no active runs, engine
  // idle). Two sources, both fail-closed:
  //   - the housekeeping engine-busy signal (auto-run scheduler in-flight +
  //     adapter drains), late-bound by the housekeeping composer via
  //     `bindBusySignal` (no shared signal exists yet at this boot point) — until
  //     bound, the auto path defers rather than restarting;
  //   - the live in-flight registry, which tracks the runs the engine-busy
  //     signal does NOT see (owner / MCP / chat / reactive / scheduled runs
  //     between `registerRun` and `completeRun`).
  // The owner rpc forces `trigger: 'manual'`, which never consults `isQuiesced`,
  // so manual apply works throughout the boot window. Consulted only on `auto`
  // triggers (the `update-auto-apply` housekeeping task).
  //
  // The check→restart admission window is now closed at the DRAIN: the
  // lifecycle restart drain (`compose-lifecycle.ts`'s `getInFlightCount`)
  // awaits BOTH the cron in-flight counter AND this registry's
  // `activeRunCount()` (wired in `start-post-app-collection-execution-runtime`
  // via `getActiveRunCount`), so a run admitted between the quiesce check and
  // the restart still blocks the `await_inflight` step. Benefits every restart
  // trigger, not just auto-apply. (D-153's no-auto-resume + checkpointing
  // already made a mid-run restart safe; the drain now also waits it out.)
  let isEngineBusy: (() => boolean) | undefined;
  const inFlightRegistry = execution.executeDeps.inFlightRegistry;
  const isQuiescedNow = (): boolean => {
    if (!isEngineBusy || isEngineBusy()) return false;
    if (inFlightRegistry && inFlightRegistry.activeRunCount() > 0) return false;
    return true;
  };
  const updateApplyDeps =
    releaseCheckDeps
      ? buildApplyOrchestratorDeps({
          db: storage.db,
          releaseCheckDeps,
          requestRestart: (onDrained) =>
            bootstrapDeps?.onRestartRequested?.('update apply', onDrained),
          // ⛔ The orchestrator refuses an apply nothing would restart. The mode
          // comes from the SAME supervisor the handoff above uses, so the guard
          // and the exit can never disagree about who is watching.
          supervisorWillRespawn: () => supervisorRespawns(lifecycle?.supervisor.mode),
          isQuiesced: isQuiescedNow,
          // D-152 § A.16 — lets a self-update extract the matched webclient to the
          // SAME dir the loader below reads (RECUED_WEBCLIENT_DIR / CAS sibling).
          cacheBlobsRoot: app.cacheBlobs?.root,
        })
      : undefined;
  // D-178 P1 — publish the periodic-release entry for the housekeeping composer
  // (which owns the engine-busy signal). It registers the `update-auto-apply`
  // idle task + calls `bindBusySignal` to back the `isQuiesced` port above.
  // Cleared (published `undefined`) only on an UNSUPPORTED PLATFORM, so a prior
  // boot's entry can't leak into a re-compose.
  //
  // ⛔ The gate is `releaseCheckDeps`, NOT `updateApplyDeps`. It used to be
  // both — which registered NOTHING on `docker-baked` / `source`, the two
  // channels whose default mode is `notify`. They defaulted to being told about
  // releases and had nothing that ever looked.
  updateAutoApplyRegistry.publish(
    buildUpdateReleaseEntry({
      releaseCheckDeps,
      applyDeps: updateApplyDeps,
      modeStore: updateModeDeps.store,
      channel: updateModeDeps.channel,
      ...(updateModeDeps.envMode !== undefined ? { envMode: updateModeDeps.envMode } : {}),
      bindBusySignal: (fn) => {
        isEngineBusy = fn;
      },
      // D-158 — what makes `notify` mode reach a person rather than only the
      // audit log. Absent on a db-less boot, where the audit row is the report.
      ...(execution.notificationBlock ? { notificationBlock: execution.notificationBlock } : {}),
    }),
  );
  // D-178 slice 4b items 3-4 — the on-boot reconcile thunk (commit / auto-revert
  // + ledger→audit replay). Run AFTER markBooted (the server is serving, so a
  // staged release that reached here booted healthy → commit). Best-effort:
  // wrapped so a reconcile failure never blocks the boot it runs after.
  //
  // The owner alert is bound through `NotificationBlock.notify` ONLY. There is
  // no answer to collect after the state machine has decided an outcome, and an
  // ask with a lone Dismiss option would put an error report in the decision
  // queue and let an answer clear it while the condition remained true. The
  // update ledger/journal carries the durable condition; this is its heads-up.
  const updateOwnerAlert = execution.notificationBlock
    ? createUpdateOwnerAlertSink(
        execution.notificationBlock,
        UPDATES_PLACE,
      )
    : undefined;
  const runUpdateBootReconcile =
    updateApplyDeps && releaseCheckDeps
      ? async (): Promise<void> => {
          try {
            const outcome = await runUpdateBootReconcileImpl({
              ports: updateApplyDeps.ports,
              channel: releaseCheckDeps.channel === 'edge' ? 'edge' : 'stable',
              currentVersion: SERVER_VERSION_DEFINE,
              ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
              ...(updateOwnerAlert ? { ownerAlert: updateOwnerAlert } : {}),
              // The exact success/abandon result is known only after lifecycle
              // has closed SQLite. Keep that late callback a local log; the
              // owner notification begins before the drain through the port
              // above, while its settings store is still usable.
              postDrainLog: (m) => console.error(`[update] ${m}`),
            });
            if (outcome.action === 'manual-rollback-recovery-failed') {
              console.error(
                `[update] manual rollback recovery FAILED for ${outcome.releaseIdentity}: `
                + `${outcome.reason}. The durable journal was retained for operator recovery.`,
              );
            }
          } catch (err) {
            console.error('[update] boot reconcile failed', err);
          }
        }
      : undefined;

  // D-169 P2 — historical-view rpc deps. Reads only; sources are
  // already-in-scope state: the D-120 audit log backs `execution.recent`
  // + `notification.recent` (`notification_fired` rows), and the
  // notification block's `listOpenAsks` backs `notification.pending_asks`.
  // Each source is wired only when present; an absent source resolves its
  // read to `[]` (the handler self-gates), matching the `system.status`
  // null-counter posture.
  // D-270 — the approval card's "what will happen" rows.
  //
  // 🔑 BOUND INDEPENDENTLY OF THE RECEPTION BUNDLE, deliberately. The obvious
  // wiring is to reach for `receptionInboxBundle.receptionInboxDeps` (it already
  // holds a live-catalog `resolveArgEditSchema`) — and it would have tied the
  // CARD's details to whether the RECEPTION lane composed, which is exactly the
  // coupling this entry exists to undo. `resolveArgEditSchema` + `buildResolverDeps`
  // are importable on their own and need only the manifest store, so the card's
  // resolver needs nothing the reception lane owns.
  // 2026-12-26 — how a held call reads: one way, for its card here and for the request's own page further down.
  const heldCallReading: Parameters<typeof heldCallDetailRows>[0] = {
    manifest: (slug) => execution.executorConfig.manifests.get(slug),
    ...(execution.executeDeps.recordNow ? { recordNow: execution.executeDeps.recordNow } : {}),
    resolveArgEditSchema: (operationId, prefilledArgs) =>
      resolveArgEditSchema(
        operationId,
        prefilledArgs,
        buildResolverDeps(storage.localManifestStore),
      ),
    // An action whose pack declares no reviewable fields: its declared request
    // fields, read from the same installed catalog (display only).
    lookupRequestSchema: (operationId) =>
      buildResolverDeps(storage.localManifestStore).lookupOperation(operationId)?.request_schema,
    // An attachment reads as its file — name and where it lives — not as its
    // id, on every surface that shows these rows (the tray and Approvals).
    describeFileRef: createFileRefDescriber(createFileViewResolverFromRegistry(
      collection.collectionRegistry,
      app.fileMetaStoreRef,
      app.fileSourceSyncStateRef,
    )),
  };
  const askCardDetails = storage.auditLog && execution.executeDeps.checkpointStore
    ? createAskCardDetailResolver({
      ...heldCallReading,
      getCheckpoint: (id: string) => execution.executeDeps.checkpointStore!.get(id),
      getAnchor: (run_id: string) => storage.auditLog!.get(run_id),
      // D-336 (spec §50) — a held raw op's installed id, as its resume binds it.
      rawOpOperationId: (catalogSlug, operation) =>
        execution.executorConfig.manifests.get(catalogSlug)?.operations?.[operation]?.operation_id ?? operation,
      // ⛔ REQUIRED or every batched ask fails closed and renders no rows — the
      // same silent feature-off the `/ask` page had before its own membership
      // read was threaded. Not passing it is not a smaller feature, it is none.
      ...(execution.getBatch !== undefined ? { getBatch: execution.getBatch } : {}),
      // The owner's zone, read per ask — the same one a recipe's date
      // transforms use. Without it a time renders in the host's zone, which
      // is the owner's only when they never set one.
      ...(execution.executeDeps.ownerTimeZone !== undefined
        ? { timeZone: execution.executeDeps.ownerTimeZone }
        : {}),
    })
    : undefined;

  // D-410 ruling 19 — the AI's advice on the owner's asks: begun as each ask is stored (the notification block, through
  // the getter published here), read from the held call's checkpoint and the email its run started from, through the
  // chat's privacy layer, and shown on the ask's card. A server with no database or no checkpoints advises on nothing.
  const askAdviceDb = storage.db;
  const askAdvisor = askAdviceDb !== undefined && execution.executeDeps.checkpointStore !== undefined
    ? createOwnerAskAdvisor({
      store: createOwnerAskAdviceStore(askAdviceDb),
      getCheckpoint: (checkpoint_id) => execution.executeDeps.checkpointStore!.get(checkpoint_id),
      getManifest: (slug) => execution.executorConfig.manifests.get(slug),
      scan: () => execution.executeDeps.contractScan,
      runContextOf: async (run_id) => (await storage.auditLog?.get(run_id))?.context_snapshot,
      readEmail: (ref) => (app.cacheBlobs === undefined ? Promise.resolve(null) : readMailFactAiEmail({
        blobs: app.cacheBlobs,
        mailboxes: () => collection.collectionRegistry.list().filter((entry): entry is MailCollection => entry.platform === 'mail'),
      })(ref)),
      // Read when it is made: the chat publishes its privacy layer once it is composed.
      call: (input, opts) => mailFactAiCallThrough(app.privateAiCall, OWNER_ASK_ADVICE_MANIFEST)(input, opts),
      isPaused: () => isAiPaused(askAdviceDb, Date.now()) || (app.serverState?.isPaused() ?? false),
      byokAllowed: () => isByokAllowedForBackground(askAdviceDb),
      told: (ask_id) => { storage.eventBus.emit({ kind: 'notification.ask_advice', ask_id }); },
      now: () => Date.now(),
      log: (message, detail) => console.log(`[ask-advice] ${message}`, detail ?? ''),
    })
    : undefined;
  execution.publishAskAdvisor?.(askAdvisor);

  // D-410 slice 4a, part 2 — what an AI automation's held call's ask is read from: its card's case and kind, and the
  // approval of every ask of one kind. The service is composed further down this file, so it is read when an ask is.
  const askAiAutomationDeps: AskAiAutomationDeps | undefined = execution.executeDeps.checkpointStore !== undefined
    ? aiAutomationAskDeps({
        getCheckpoint: (id: string) => execution.executeDeps.checkpointStore!.get(id),
        service: () => aiAutomationService,
        dishOf: (dish_id: string) => dishDeps?.store.get(dish_id),
        recipeNameOf: (recipe_id: string) => execution.executeDeps.recipeStore.get(recipe_id)?.metadata.name,
        // D-410 slice 4b — the case's Chat by its title as it is now, the case's name on its ask.
        chatTitleOf: (chat_session_id: string) => app.chatDeps?.store.getSession(chat_session_id)?.title,
      })
    : undefined;
  // D-410 §15.5 (2026-12-17; the owner kept D-336, "Name only") — on an AI automation's ask sent to a messenger, how
  // many more of its kind wait in Approvals, in words: no address, no id. Its kind is its card's, read from the log; a
  // call held a moment ago is not in the log yet when its ask goes, so its note stands in (`noteHeldCall`), for this
  // line alone.
  execution.publishAskMessengerLine?.(composeAskKindLine({
    block: execution.notificationBlock, askDeps: askAiAutomationDeps,
    heldCallOf: (hold_run_id) => aiAutomationService?.heldCallOf(hold_run_id),
  }));

  const historyDeps: HistoryDeps = {
    ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
    heldNotificationIds: () => app.chatOrchestratorRef?.promptSchedules?.heldNoticeIds() ?? new Set(),
    // So `notification.recent` can give a notice's link as an in-app address too.
    ownerBaseUrl: () => storage.publicAddress.baseUrl('root'),
    ...(askCardDetails ? { resolveAskDetails: askCardDetails } : {}),
    // The card's "Action" row in the owner's words: the held action's name from
    // its manifest, or composed from a catalog operation's id.
    nameAskAction: createAskActionNamer({
      getManifest: (slug: string) => execution.executorConfig.manifests.get(slug),
    }),
    // D-336 slice N — a held chat write's card in Chat, which its approval links to.
    ...(app.chatDeps?.planApprovalStore?.findByHoldRun !== undefined
      ? { findAskChatPlan: createAskChatPlanFinder(app.chatDeps.planApprovalStore) }
      : {}),
    // D-410 slice 4a, part 2 — an AI automation's held call's case, so its card names the case, links its Chat, offers
    // Take over, and says its kind, so every ask of that kind can be approved at once.
    ...(askAiAutomationDeps !== undefined ? { findAskAiAutomation: createAskAiAutomationFinder(askAiAutomationDeps) } : {}),
    // D-410 slice 10, part 3 — a held batch's calls' cases, read as an automation's own ask's case is.
    ...(askAiAutomationDeps !== undefined ? { findHeldBatchCalls: createHeldBatchCallsFinder(askAiAutomationDeps) } : {}),
    // D-410 ruling 19 — the AI's advice on an ask, for an action the owner switched it on for.
    ...(askAdvisor !== undefined ? { askAdviceOf: (ask: PendingAsk) => askAdvisor.adviceOf(ask) } : {}),
    // D-419 §5.11 — the goals the automation it waits in serves.
    goalsOfAsk: async (ask: PendingAsk) => await goals?.goalsOfAsk(ask) ?? [],
    // D-188 — an approval the owner's pause holds back, so its card says so (the owner's rulings
    // of 2026-11-08: no held run can be approved until Resume).
    ...(app.serverState !== undefined
      ? {
          askWaitsForResume: async (ask: PendingAsk) =>
            askWaitsForResume({ isPaused: () => app.serverState!.isPaused() }, ask),
        }
      : {}),
    ...(execution.notificationBlock
      ? {
          listOpenAsks: () => execution.notificationBlock!.listOpenAsks(),
          // D-423 P3c — the sign-in code a question offers to type, read from its email for the card.
          ...(execution.executeDeps.emailedCodes !== undefined ? { emailedCodeIn: execution.executeDeps.emailedCodes.codeIn } : {}),
          // D-335 slice Z — the secret a browser step waits for, given from its ask's card.
          giveSecret: (ask_id: string, value: string, remember: boolean) => browserSecrets.give(ask_id, value, remember),
          // D-169 P2 Slice 3 — the approval card's submit funnel, the app's and the Bridge's. The wire layer owns the
          // `via` channel decision, so the handler stays channel-agnostic.
          submitAnswer: createAnswerInTheApp(execution.notificationBlock),
        }
      : {}),
  };

  // D-173 INT-3 — Reception Inbox boot-wiring. Converges Lane P (the
  // ArgEditSchema resolver over the installed catalog's lowered
  // `editable_args`) + Lane I (the inbox handlers + the N.5 boundary writer)
  // into a working review-then-approve inbox. `submitAnswer` is the SAME
  // notification-block resume funnel `historyDeps` uses (pre-bound to the
  // `ui` channel); the gate handles (`auditLog` / `checkpointStore` /
  // `localManifestStore`) gate the slice (absent → `not_configured`). The
  // returned `projectReception` effect (`runReceptionProjection`-backed) is
  // the ready seam the P3 dispatch-routing slice binds as the catalog op's
  // connection-adapter effect.
  // D-173 P4.3 — the local-calendar create seam for the inbox-side
  // `projectReception` effect (the `calendar.event` branch).
  //
  // ⚠ Since D-210 A.2 that branch serves an INTAKE targeting a calendar, NOT a
  // reservation — a booking is never in the calendar, so the scheduling booking
  // store is no longer one of this seam's deps. Absent → a calendar projection
  // fail-closes. Mirrors the executor-config kernel binding.
  const receptionCalendarSeam = collection.calendarStack
    ? createReceptionCalendarEventSeam({
        calendarCreate: collection.calendarStack.kernelDispatchers.calendarCreate,
      })
    : undefined;

  // D-210 A.2 / slice 3b — the SCHEDULING booking write path: the reservation's
  // whole materialization, replacing the calendar event it used to hang off.
  // Needs BOTH the work-entity store (the row) and the scheduling booking store
  // (the sealed slot + provenance); absent → a reservation projection
  // fail-closes rather than silently dropping an approved booking.
  //
  // The counterparty (sealed email → contact id) and the title (endpoint
  // `display_name`) are each independently optional, so a partial substrate
  // costs the booking a FIELD, never the row.
  // A reception endpoint's name as the owner set it — what Reception → Records calls a record's
  // form, so it matches the notice that named it. Read live: a renamed form shows its new name.
  const receptionFormName = (endpoint_id: string): string | null => {
    const name = storage.publicEndpointRegistryStoreRef?.findById(endpoint_id)?.metadata.display_name;
    return typeof name === 'string' ? name : null;
  };
  const receptionBookingSeam =
    storage.workEntityStoreRef && storage.intakeFormSubmissionStoreRef && app.keys
      ? createReceptionBookingMintSeam({
          writeBooking: (writeInput, now) =>
            storage.workEntityStoreRef!.writeBooking(writeInput, now),
          readBooking: (id) => storage.workEntityStoreRef!.readBooking(id),
          findBooking: (request_id) =>
            storage.intakeFormSubmissionStoreRef!.findById(request_id),
          markProcessed: (input) => storage.intakeFormSubmissionStoreRef!.markProcessed(input),
          ...(receptionPortDeps?.bookingIntake && receptionRpcDeps ? { bookingIntakeUrl: (id: string) => {
            try {
              const base = receptionRpcDeps!.getShareBaseUrl();
              const path = receptionPortDeps?.bookingIntake?.issue(id);
              return path ? new URL(path, base).href : undefined;
            } catch { return undefined; }
          } } : {}),
          ...(storage.publicEndpointRegistryStoreRef
            ? {
                findEndpoint: (endpoint_id) =>
                  storage.publicEndpointRegistryStoreRef!.findById(endpoint_id),
              }
            : {}),
          // The same reception key both verifies the drain-minted id binding
          // and (when contact storage exists) opens the sealed visitor email.
          // The seam is not constructed without it: unauthenticated ids must
          // fail closed rather than becoming a weaker no-counterparty booking.
          getFormSubmissionPiiKey: () =>
            deriveFormSubmissionPiiKeyFromSubDek(app.keys!.getSubDEK('reception')),
          ...(app.contactStoreRef
      ? { contactDeps: buildContactDeps(app.contactStoreRef, storage.recordsStore, app, contactMailAutomationStore, contactStopListStore) }
      : {}),
        })
      : undefined;

  // D-173 P5 — the file-attach seam for the inbox-side `projectReception`
  // effect (the drop branch: a task with the file attached). Built only when
  // the annotation store is up; absent → a work-entity projection carrying a
  // `file_id` fail-closes. Mirrors the executor-config kernel binding.
  const receptionAttachSeam = app.annotationDeps
    ? createReceptionAttachFileSeam({
        attachDeps: {
          annotationDeps: app.annotationDeps,
          registry: collection.collectionRegistry,
        },
      })
    : undefined;

  // D-177 N.14.8 fork 3 — ONE instance: the inbox WRITES rejects through it and
  // the suggestion read COUNTS them through it. Two instances would be two
  // handles on the same table, but naming it once makes the shared-ness the
  // code's claim rather than SQLite's coincidence.
  const receptionInboxSubviewStore = createReceptionInboxSubviewStore(storage.db);

  const receptionInboxBundle = composeReceptionInboxDeps({
    auditLog: storage.auditLog,
    // D-188 — no held item is approved while the server is paused.
    ...(app.serverState !== undefined ? { isServerPaused: () => app.serverState!.isPaused() } : {}),
    checkpointStore: storage.checkpointStore,
    localManifestStore: storage.localManifestStore,
    eventBus: storage.eventBus,
    subviewStore: receptionInboxSubviewStore,
    describeHeldCall: (checkpoint, operation_id, args, apart) => heldCallDetailRows(heldCallReading,
      execution.executeDeps.ownerTimeZone?.() ?? 'UTC', checkpoint, operation_id, { args, apart, hideSecrets: true }),
    recipeNameOf: (recipe_id) => execution.executeDeps.recipeStore.get(recipe_id)?.metadata.name,
    // D-173 D7 — "confirmed at approval": the OWNER-facing overlap count over
    // every calendar they have, so a held booking can say what else is on then.
    // Absent (no calendar stack) ⇒ no count surfaces, and the inbox renders
    // nothing rather than a misleading zero.
    //
    // ⛔ Owner-facing only. The VISITOR slot picker keeps the null reader
    // (`wire-reception-substrate.ts`) — free/busy-vs-your-calendar stays out of
    // scope for visitors per D7, and event intervals are a free/busy
    // disclosure. Same data, opposite audience; never cross-wire these.
    ...(collection.calendarStack
      ? {
          countCalendarOverlap: (window_start: number, window_end: number) => {
            const stack = collection.calendarStack!;
            // Rebuilt per call — calendars can be enrolled or started after
            // boot, and a stale map would silently drop one from the count.
            const live = new Map(stack.listLive().map((c) => [c.slug, c.table]));
            return countCalendarOverlap(
              {
                instances: stack.instances,
                // An enrolled instance with no live collection (never synced /
                // failed to start) resolves to null ⇒ counted as UNREADABLE,
                // never as zero. The gap between `instances` and `listLive()`
                // is exactly the calendar we cannot speak for.
                getTable: (slug) => live.get(slug) ?? null,
              },
              window_start,
              window_end,
            );
          },
        }
      : {}),
    // D-210 A.5.3b — owner-side lookup only. Re-derive from the
    // substrate-authored projection args at this privacy boundary rather than
    // treating the presentation-layer source ref as authority.
    ...(storage.intakeFormSubmissionStoreRef
      && storage.workEntityStoreRef
      && app.contactStoreRef
      && app.keys
      ? {
          lookupBookingHistory: async (
            source: { kind: string },
            args: Readonly<Record<string, unknown>>,
          ) => {
            // A managed reschedule already names the existing booking. Its
            // opaque contact id is enough for an owner-side history lookup and
            // avoids reopening any visitor PII. Exclude the current row so the
            // panel is genuinely prior history.
            const bookingId = args.booking_id;
            if (typeof bookingId === 'string' && bookingId.length > 0) {
              const booking = storage.workEntityStoreRef!.readBooking(bookingId);
              if (booking?.counterparty_contact_id === undefined) return undefined;
              return storage.workEntityStoreRef!.getBookingHistory({
                counterparty_contact_id: booking.counterparty_contact_id,
                exclude_booking_id: booking.id,
                limit: 10,
              });
            }

            // A fresh scheduling approval has no booking yet, so resolve the
            // sealed request email to the local contact id. Other reception
            // sources neither carry this request id nor receive visitor PII.
            if (source.kind !== 'scheduling_link') return undefined;
            const requestId = args.booking_request_id;
            if (typeof requestId !== 'string' || requestId.length === 0) return undefined;
            const row = storage.intakeFormSubmissionStoreRef!.findById(requestId);
            if (row === null || row.slot === null || row.visitor_email_encrypted === null) {
              return undefined;
            }
            const email = await openFormSubmissionField({
              key: deriveFormSubmissionPiiKeyFromSubDek(app.keys!.getSubDEK('reception')),
              endpoint_id: row.endpoint_id,
              submission_id: row.submission_id,
              field: 'visitor_email',
              ciphertext: row.visitor_email_encrypted,
            });
            if (email === null || email.trim().length === 0) return undefined;
            const contact = app.contactStoreRef!.get(email.trim().toLowerCase());
            if (contact?.contact_id === undefined) return undefined;
            return storage.workEntityStoreRef!.getBookingHistory({
              counterparty_contact_id: contact.contact_id,
              limit: 10,
            });
          },
        }
      : {}),
    // A form_response destination is the owner-editable working copy. Reveal
    // its sealed source only on this paired-admin approval surface; public
    // visitor links never receive this resolver.
    ...(storage.intakeFormSubmissionStoreRef && app.keys
      ? {
          resolveFormResponseEdit: async (
            source: { kind: string },
            args: Readonly<Record<string, unknown>>,
          ) => {
            if (source.kind !== 'intake_form') return undefined;
            const metadata = args.metadata;
            if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) {
              return undefined;
            }
            const submissionId = (metadata as Record<string, unknown>)
              .reception_form_submission_id;
            if (typeof submissionId !== 'string' || submissionId.length === 0) return undefined;
            const row = storage.intakeFormSubmissionStoreRef!.findById(submissionId);
            if (row === null || row.submission_blob_encrypted === null) return undefined;
            const key = deriveFormSubmissionPiiKeyFromSubDek(app.keys!.getSubDEK('reception'));
            const [payloadJson, visitorEmail] = await Promise.all([
              openFormSubmissionField({
                key,
                endpoint_id: row.endpoint_id,
                submission_id: row.submission_id,
                field: 'submission_blob',
                ciphertext: row.submission_blob_encrypted,
              }),
              openFormSubmissionField({
                key,
                endpoint_id: row.endpoint_id,
                submission_id: row.submission_id,
                field: 'visitor_email',
                ciphertext: row.visitor_email_encrypted,
              }),
            ]);
            if (payloadJson === null) return undefined;
            const payload = JSON.parse(payloadJson) as unknown;
            if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
              return undefined;
            }
            const fields = (payload as Record<string, unknown>).fields;
            if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
              return undefined;
            }
            return {
              values: fields as Readonly<Record<string, unknown>>,
              ...(visitorEmail !== null ? { visitor_email: visitorEmail } : {}),
            };
          },
        }
      : {}),
    // D-210 Phase C — the no-ask release leg. Independent of the block:
    // a notify-mode hold has no ask to answer, so this is the ONLY way it
    // can be approved or rejected from the inbox.
    ...(execution.preflightResumer
      ? { preflightResumer: execution.preflightResumer }
      : {}),
    ...(execution.notificationBlock
      ? {
          submitPreparedAnswer: (ask_id, option, prepare) =>
            execution.notificationBlock!.submitAnswer({ ask_id, option, via: 'ui' }, { prepare }),
          submitAnswer: async (ask_id: string, option_id: string, note?: string) => {
            await execution.notificationBlock!.submitAnswer({
              ask_id,
              option: option_id,
              via: 'ui',
              // D-234 § 234.4e — forwarded verbatim; the block decides whether
              // this ask invited a note, caps it, and refuses a missing required
              // one. Nothing here re-judges any of that.
              ...(note !== undefined ? { note } : {}),
            });
          },
          // D-177 N.14 — the allow-for-this-form offer, read off the REAL
          // ask (as raised, never recomputed): present iff the ask is
          // still open, actually carries the `allow_session` option, and
          // its payload holds the offer bounds. Feeds the InboxItem hint
          // + the approve path's act-site re-verify.
          readAskAllowOffer: async (ask_id: string) => {
            const ask = await execution.notificationBlock!.getAsk(ask_id);
            if (ask === null || ask.status !== 'open') return undefined;
            if (!ask.options.some((o) => o.id === 'allow_session')) {
              return undefined;
            }
            const offer = (
              ask.handler_payload as {
                session_grant?: { ttl_ms?: unknown; max_uses?: unknown };
              }
            ).session_grant;
            if (
              offer === undefined
              || typeof offer.ttl_ms !== 'number'
              || typeof offer.max_uses !== 'number'
            ) {
              return undefined;
            }
            return { ttl_ms: offer.ttl_ms, max_uses: offer.max_uses };
          },
          // D-341 slice B4 — "Always allow for this form", off the same real ask: an open ask that
          // carries `allow_trigger` (which replaced its `allow_session`).
          readAskAlwaysAllow: async (ask_id: string) => {
            const ask = await execution.notificationBlock!.getAsk(ask_id);
            return ask !== null && ask.status === 'open' && ask.options.some((o) => o.id === 'allow_trigger');
          },
        }
      : {}),
    ...(storage.workEntityStoreRef ? { workEntityStore: storage.workEntityStoreRef } : {}),
    ...(storage.formResponseStoreRef
      ? { formResponseStore: storage.formResponseStoreRef }
      : {}),
    ...(app.contactStoreRef
      ? { contactDeps: buildContactDeps(app.contactStoreRef, storage.recordsStore, app, contactMailAutomationStore, contactStopListStore) }
      : {}),
    ...(receptionCalendarSeam ? { createCalendarEvent: receptionCalendarSeam } : {}),
    ...(receptionBookingSeam ? { createBooking: receptionBookingSeam } : {}),
    ...(receptionAttachSeam ? { attachFile: receptionAttachSeam } : {}),
    ...(storage.intakeFormSubmissionStoreRef && collection.inboundFileCollection ? {
      readIntakeAttachment: (recordId: string, endpointId?: string) => {
        const row = storage.intakeFormSubmissionStoreRef!.findById(recordId);
        return row && (endpointId === undefined || row.endpoint_id === endpointId)
          ? resolveIntakeFormAttachment(row, collection.inboundFileCollection!)
          : undefined;
      },
    } : {}),
    // D-173 P5 (scan-gate part B) — surface a drop attachment's LIVE
    // data.file.received scan_status (the ClamAV pack writes the verdict via
    // core.storage.file.set-scan-status) in the inbox, instead of the static
    // `unscanned` the source resolver stamps. Narrow read over the registry;
    // a missing collection / record yields undefined → the default `unscanned`
    // stands and the advisory gate still warns.
    readFileScanStatus: (file_id: string): ReceptionInboxScanStatus | undefined => {
      const fileCollection = collection.collectionRegistry.get('file', 'received') as
        | { get(id: string): { hot_fields?: { scan_status?: ReceptionInboxScanStatus } } | null }
        | undefined;
      return fileCollection?.get(file_id)?.hot_fields?.scan_status;
    },
  });

  // D-158 P2b-ii — notification ask-landing route deps. Built only when the
  // block is up; closes over the block's getAsk / submitAnswer / verification-
  // phrase reads + a per-process single-use form-nonce store.
  // `createServerHandlerSet` mounts the `/ask/<ask_id>` handler on the `ask`
  // path role when present (else absent → path-router 404s). Honors the same
  // `RECUED_RECEPTION_TRUST_PROXY` gate reception uses for the same-origin
  // scheme tightening.
  //
  // ⚠ ORDER IS LOAD-BEARING since D-210 A.8 3d-2b: this block reads
  // `receptionInboxBundle` for the held-op detail resolver, so it must stay
  // BELOW that composition. It used to sit above it (nearer the other port
  // deps), which is why the move happened rather than a lazily-captured
  // binding — a closure over a `let` assigned later would have compiled and
  // silently resolved `undefined` at every early request.
  // D-210 A.8 3d-2b — what this approval actually commits to, rendered above
  // the options. Bound only when the inbox is wired: absent ⇒ the page
  // renders exactly as it did pre-3d-2b.
  //
  // ⚠ The ANNOTATION is the point, not decoration. This reaches the deps
  // through a conditional SPREAD, and a spread skips TypeScript's
  // excess-property check — so renaming `resolveDetails` on
  // `AskLandingPortHandlerDeps` would leave this site spreading a key
  // nothing reads, at tsc ZERO, with the feature silently dead. That is the
  // same shape that left `receptionManageMintDeps` dead on the wire.
  // `Pick<…, 'resolveDetails'>` fails the build the moment the key moves.
  //
  // ⚠ `editable` and `submitEditedApproval` are bound TOGETHER off the same
  // bundle (D-210 A.8 3d-2c). They must never come apart: controls the
  // submit path cannot honour would let the owner retime a slot, approve,
  // and have the original value land at `success: true`.
  // 2026-12-26 — and so are what both halves read by: the owner's zone, as the card has it (or a time would be shown in one
  // zone and read back in another), and the count of a batch (or a visitor's request would be offered and then refused).
  const askReading = {
    ...(execution.executeDeps.ownerTimeZone !== undefined ? { timeZone: execution.executeDeps.ownerTimeZone } : {}),
    ...(execution.getBatch !== undefined ? { getBatch: execution.getBatch } : {}),
  };
  const askDetailDeps: Pick<
    NonNullable<ServerConfig['askLandingPortDeps']>,
    'resolveDetails' | 'submitEditedApproval'
  > =
    receptionInboxBundle !== undefined && execution.notificationBlock !== undefined
      ? {
          resolveDetails: createAskLandingDetailResolver({
            findHoldItem: (hold_id: string) =>
              findReceptionHoldItem(receptionInboxBundle.receptionInboxDeps, hold_id),
            // ⛔ REQUIRED for a reception hold to render at all. Reception maps
            // to a run-scoped origin unit, so its holds are SINGLE-MEMBER
            // batches; without a live membership read the resolver fails closed
            // on every one of them and the `/ask` page shows no details and no
            // edit controls — which is exactly what it did before this was
            // wired. Not passing it is a silent feature-off, so it is threaded
            // from the same bundle that owns the batch rows (`askReading`).
            ...askReading,
            editable: true,
          }),
          submitEditedApproval: createAskLandingInboxApproval({
            ...askReading,
            inbox: receptionInboxBundle.receptionInboxDeps,
            submitAnswer: (reply, options) => execution.notificationBlock!.submitAnswer(reply, options),
          }),
        }
      : {};

  const askLandingPortDeps: ServerConfig['askLandingPortDeps'] =
    execution.notificationBlock
      && storage.publicEndpointRegistryStoreRef
      && storage.receptionRateLimiterRef
      && storage.ipBlockStoreRef
      && app.keys
      ? {
          getAsk: (ask_id: string) => execution.notificationBlock!.getAsk(ask_id),
          submitAnswer: async (reply) => { await execution.notificationBlock!.submitAnswer(reply); },
          getVerificationPhrase: async () =>
            (await execution.notificationBlock!.getNotificationSettings())
              .verification_phrase,
          nonceStore: createInMemoryAskLandingNonceStore(),
          trustForwardedProto: trustsWhoeverConnects(),
          abuse: {
            getStore: () => storage.publicEndpointRegistryStoreRef!,
            getRateLimiter: () => storage.receptionRateLimiterRef!,
            getIpBlockStore: () => storage.ipBlockStoreRef!,
            getPepper: () => deriveReceptionPepperFromSubDek(
              app.keys!.getSubDEK('reception'),
            ),
            visitorOf: visitorOfSettings(runtimeConfig),
          },
          ...askDetailDeps,
        }
      : undefined;

  // D-165 enroll-host #1 (vendor OAuth popup) — slice 2b Piece W.
  // Construct the shared start↔complete stores ONCE so the start rpc
  // (`connectionDeps.vendorOAuthStart`) and the `/oauth/complete` port
  // handler (`oauthCompletePortDeps`) hand the pending flow + the
  // exchanged credential through the SAME in-memory maps: start `put`s a
  // flow, complete `take`s it + `put`s the result, the result-claim rpc
  // `take`s that. Gated on the booted signing identity — the start rpc
  // signs the `state` token and the complete handler verifies the echoed
  // state against the same key, so without identity neither side can
  // function. Absent → the substrate stays unwired (start rpc →
  // `not_configured`; the `oauth` path role is never mounted → 404),
  // mirroring `composePassportFetchSubstrate`'s identity gate.
  const vendorOAuthIdentity = options.signingIdentity?.identity;
  const vendorOAuth = vendorOAuthIdentity
    ? {
        identity: vendorOAuthIdentity,
        flowStore: createVendorOAuthFlowStore(),

        resultStore: createVendorOAuthResultStore(),
        // The signed state carries one of these; the cloud callback page
        // forwards the code to `<server_url>/oauth/complete`, and each forms a
        // direct-redirect choice. ⛔ Not the variable alone: a Pro server
        // without it refused every vendor sign-in. Read live per call;
        // canonicalisation happens in the rpc / core.
        //
        // The best live address for `/oauth/complete` first — the default the
        // state names — then EVERY own address: a page open at one the probe
        // cannot reach (the owner's LAN resolving the name locally) still
        // signs in directly, and `/oauth/complete` still recognises it.
        serverPublicUrl: (): readonly string[] => [...new Set([
          ...storage.publicAddress.baseUrls('oauth'),
          ...storage.publicAddress.ownBaseUrls(),
        ])],
      }
    : undefined;

  // D-170 N.4 / N.15 — draft store + test-before-save preview deps. The draft
  // store is always present (per-pair db). The preview's READ-execution seam
  // is the SAME connection store + api-handler deps the live executor wires —
  // so a previewed read is the call the installed catalog would make — and
  // degrades cleanly to a non-executing redacted plan when either is absent
  // (dbless / key-uninitialised). The mutation gate lives in the preview
  // itself; this seam is reached only for reads. `ingredient.saveAsNew` rides
  // the same dependency family and uses the local manifest store for the local
  // publish half without a new server.ts forward.
  const previewConnectionStore = app.connectionStoreRef;
  const previewConnectionApi = execution.executorConfig.connectionApi;
  // D-333 — the source each pack made in Kitchen was installed from, so it can be edited
  // again; it counts only while that install is still the installed one.
  const kitchenPackSources = storage.db
    ? createKitchenPackSourceStore(storage.db, (slug) =>
      app.contractStoreRef ? installedPackInstalledAt(app.contractStoreRef, slug) : null)
    : undefined;
  // D-418 — the source of a pack Recued made from an MCP server's tools, for its page and its name in the list.
  const sourceOfMadePack = (slug: string): Promise<BulkPackManifest | null> => madePackSource(slug, {
    installedCatalog: (id) => storage.localManifestStore.getManifest(id),
    mcpConnections: () => app.connectionStoreRef?.list({ kind: 'mcp' }) ?? [],
  });
  const ingredientDraftDeps: IngredientDraftRpcDeps = {
    draftStore: storage.draftStore,
    localManifestStore: storage.localManifestStore,
    ...(kitchenPackSources ? { packSourceFor: (slug: string) => kitchenPackSources.current(slug) } : {}),
    ...(previewConnectionStore
      ? { connectionLookup: (kind, name) => previewConnectionStore.get(kind, name) }
      : {}),
    ...(previewConnectionStore && previewConnectionApi
      ? {
          previewExecute: createPreviewConnectionExecute({
            store: previewConnectionStore,
            connectionApi: previewConnectionApi,
          }),
        }
      : {}),
  };

  // R2 build step 4c.1 — `recipe.runnability` read surface. The gatherer
  // reverse-maps each bound `api` connection's vendor op grants to canonical
  // capabilities, so it needs the live connection store + the LIVE operation-
  // profile instance the gateway reads; the local-manifest store (when present)
  // feeds the merged vendor registry so a 3rd-party CRM pack resolves too.
  // recipeStore is always present; the rpc gates on the connection store (absent in
  // a dbless harness) → `not_configured`, like `recipe.list`. R1 is family-coarse,
  // so the uninstall reverse-walk needs only the manifest store + the pack's
  // refcount-aware local-catalog drop-ids (`privateByoDropIds`) to simulate the
  // post-uninstall registry shrink — the former grant/profile/binding deps are gone.
  const contractStore = app.contractStoreRef;
  const recipeRunnabilityDeps: RecipeRunnabilityHandlerDeps | undefined =
    app.connectionStoreRef
      ? {
          connectionStore: app.connectionStoreRef,
          recipeStore: storage.recipeStore,
          ...(storage.localManifestStore
            ? { localManifestStore: storage.localManifestStore }
            : {}),
          ...(contractStore
            ? {
                localCatalogDropIdsForPack: (pack_slug: string) =>
                  privateByoDropIds(contractStore, pack_slug),
                // The pack arm of the disclosure. Built from the SAME
                // `buildPackOpResolution` the run path lowers through, so the
                // detail cannot advertise a recipe runnable that the run then
                // refuses for a missing pack — the property the whole
                // disclosure exists to hold.
                installedPackRefs: () => new Set(
                  buildPackOpResolution(
                    () => contractStore.scan('installed_pack', []),
                    (slug: string) => execution.executorConfig.manifests.get(slug),
                  ).keys(),
                ),
              }
            : {}),
        }
      : undefined;

  // R2 build step 4c.4 — one broadcaster over the SAME deps as the read surface,
  // bound to the bus. The connection (enroll/delete/grant/revoke) + pack
  // (install/uninstall) handlers call `recomputeAndEmit()` after their mutation
  // commits → a `recipe_runnability_changed` snapshot fans to paired clients.
  // Gated on the bus; best-effort by construction (the broadcaster swallows).
  const recipeRunnabilityBroadcaster =
    recipeRunnabilityDeps && storage.eventBus
      ? makeRecipeRunnabilityBroadcaster(recipeRunnabilityDeps, (event) => {
          storage.eventBus.emit(event);
        })
      : undefined;

  // Reactive-substrate slice 1 — boot the event-trigger substrate
  // (store + warehouse-bus dispatcher) and hand its rpc deps to the
  // handler set below. Returns undefined on dbless boots → the
  // `triggers.*` rpc surface stays `not_configured`.
  const eventTriggersBundle = composeEventTriggers({
    db: storage.db,
    warehouseBus: app.warehouseBus,
    // D-410 slice 3 — one worker per thread: a thread an AI automation holds starts only its rules.
    aiAutomationThreadWorker: (trigger_id, ref, rulesTaking) =>
      aiAutomationService?.dispatchWorks(trigger_id, ref, rulesTaking) ?? true,
    ...(app.connectionStoreRef && app.crmRecordMirrorStoreRef ? {
      traceSources: { connections: app.connectionStoreRef, mirror: app.crmRecordMirrorStoreRef },
    } : {}),
    executeDeps: execution.executeDeps,
    ...(collection.situationStore ? { situations: collection.situationStore } : {}),
    ...(execution.situationAccess ? { readContextForSubscriber: (trigger: import('@recued/contracts').EventTrigger) => {
      try { return execution.situationAccess!.context({ channel: 'reactive', actor: 'system', event_kind: trigger.pattern, source_recipe: trigger.recipe_id,
        ...(trigger.read_contract_id ? { contract_id: trigger.read_contract_id } : {}) }, null); }
      catch { return undefined; }
    } } : {}),
    auditLog: storage.auditLog,
    eventBus: storage.eventBus,
    localManifestStore: storage.localManifestStore,
    // D-427 §3.5 — a start that takes the arrived file waits until it is whole.
    folderFiles: { stat: folderFileStat(storage.fileStack) },
    // R21.1 — reactive fan-out drops while the vault is sealed.
    isVaultUnlocked: app.isVaultUnlocked,
    // D-318 step 1 — a chat-only mailbox's mail starts no mail recipe.
    ...(collection.mailChatDoor
      ? { isChatOnlyMailbox: (slug: string) => collection.mailChatDoor!.isChatOnlyMailbox(slug) }
      : {}),
    // Step 5 — nor do its answers and requests in the owner's other mailboxes.
    ...(collection.mailChatConversationMail
      ? {
          isChatConversationRecord: (slug: string, record_id: string) =>
            collection.mailChatConversationMail!.isConversationRecord(slug, record_id),
        }
      : {}),
    // D-268 — a failed reactive fire finally reaches the owner. Bound here
    // because this is where the dispatcher composition and the notification
    // block meet; the dispatcher itself stays ignorant of the block.
    // ⚠ Fire-and-forget: a dead owner channel must not delay a fan-out.
    ...(execution.notificationBlock
      ? {
        onAutomationFailure: (notice: NotificationMessage): void => {
          void execution.notificationBlock!.notify(notice).catch((err: unknown) => {
            console.warn('[d-268] trigger failure notice not delivered', err);
          });
        },
      }
      : {}),
    // D-315 §6.4 — a run a mail fact's event started is linked to the EMAIL
    // that caused it; the audit entry names only the thing.
    ...(storage.mailFactStoreRef
      ? {
          onFired: linkMailFactRuns(
            storage.mailFactStoreRef,
            storage.eventBus ? () => { storage.eventBus!.emit({ kind: 'mail_fact', subkind: 'facts' }); } : undefined,
          ),
        }
      : {}),
    // D-315 §5.1 — a row made here is checked against every kind of email a
    // fact here can have: the built-in ones and the owner's.
    ...(storage.mailFactStoreRef
      ? { mailFactTypes: () => storage.mailFactStoreRef!.listCustomTypes() }
      : {}),
  });
  // D-124 — the dispatcher hears what comes from now on (composing it
  // subscribed it): the boot recorder keeps no more. What it kept is replayed
  // below, once the pre-approval driver is there.
  collection.bootEvents.seal();
  if (storage.recipeStore) collection.yours?.bindRecipes(storage.recipeStore);
  // D-315 §4.3 — an AI answer that may start recipes waits for room in this
  // dispatcher's queue, as a backfill's email does.
  if (eventTriggersBundle && execution.contractDefinitionStore) collection.yours?.bindSubscribers({
    store: eventTriggersBundle.store, contracts: execution.contractDefinitionStore,
    changed: () => eventTriggersBundle.dispatcher.rebuild(),
  });
  if (eventTriggersBundle && collection.mailFactTriggerRoom !== undefined) {
    collection.mailFactTriggerRoom.current = () => eventTriggersBundle.dispatcher.room();
  }
  // D-296 — the pack install preview names an armed automation an update
  // switches off; it reads the trigger rows and compiles declarations with
  // the SAME vendor registry as the reconcile. Published before listeners start.
  if (eventTriggersBundle) {
    rpc.publishTriggerPreview({
      store: eventTriggersBundle.store,
      getVendorEntities: eventTriggersBundle.getVendorEntities,
      ...(eventTriggersBundle.dishesOf ? { dishesOf: eventTriggersBundle.dishesOf } : {}),
    });
  }
  // D-299 — the Reception pairs a pack's recipes back: an update keeps the ones whose
  // parameters and door are unchanged, and its preview names the rest. Read at call time,
  // like the pair rpcs themselves.
  if (receptionRpcDeps) {
    rpc.publishReceptionPairs(() => {
      const pairs = receptionRpcDeps.getIntakeRecipePairStore?.();
      if (!pairs) return undefined;
      const door = receptionRpcDeps.getDoorBindDeps?.();
      return {
        endpoints: receptionRpcDeps.getStore(),
        pairs,
        ...(door ? { door } : {}),
        now: () => Date.now(),
      };
    });
  }

  if (scheduleDeps && collection.mailStack) {
    const readMailbox = createScheduleMailboxSyncReader(collection.mailStack.instances);
    scheduleDeps.mailboxSync = readMailbox;
    execution.executeDeps.scheduleMailboxSync = readMailbox;
  }

  let refreshPreapprovalAutomations: (() => void | Promise<void>) | undefined;
  const preapproval = storage.preapprovalStorage && app.clientTokensRef && app.connectionStoreRef
    && scheduleDeps && dishDeps?.groupStore && rpc.autoRunDeps && eventTriggersBundle
    && execution.contractDefinitionStore && execution.notificationBlock
    && execution.executeDeps.opAdmissionGate && execution.executeDeps.approvalResumeAuthority
    && execution.executeDeps.commitStore && execution.executeDeps.checkpointStore && execution.executeDeps.gatedActionStore
    ? composePreapproval({ ownerId: storage.serverInstanceId, storage: storage.preapprovalStorage,
      sources: { db: storage.db, recipes: storage.recipeStore, dishes: dishDeps.store, groups: dishDeps.groupStore,
        schedules: scheduleDeps.store, autoRun: rpc.autoRunDeps.settingsStore, triggers: eventTriggersBundle.store },
      circuits: rpc.autoRunDeps.circuitStore, execution: execution.executeDeps,
      profiles: { connectionStore: app.connectionStoreRef, getManifest: slug => execution.executorConfig.manifests.get(slug),
        contractGrantStore: app.contractGrantStoreRef, connectionCatalogBindingStore: app.connectionCatalogBindingStoreRef },
      clientTokens: app.clientTokensRef, definitions: execution.contractDefinitionStore, inboundTokens: app.chatInboundTokenStoreRef,
      notifications: execution.notificationBlock, keys: app.keys,
      serverTimeZone: () => resolveServerTimeZone(
        storage.serverTimeZoneStore?.read(),
        Intl.DateTimeFormat().resolvedOptions().timeZone,
      ),
      onActivationChanged: () => refreshPreapprovalAutomations?.(),
      // D-315 §6.4 — a sealed event the recovery clock runs is kept on the
      // dispatcher's books, so its run is linked to the email that caused it.
      settleRecoveredTrigger: eventTriggersBundle.settleRecovered,
      ...(eventTriggersBundle.dealPauses ? { isDealPaused: eventTriggersBundle.dealPauses.blocks } : {}),
      ...(collection.mailStack && app.cacheBlobs ? { mail: {
        registry: collection.collectionRegistry, instances: collection.mailStack.instances, blobs: app.cacheBlobs,
      } } : {}),
      ...(collection.calendarStack ? { calendar: {
        registry: collection.collectionRegistry, instances: collection.calendarStack.instances,
        isPaused: () => app.serverState?.isPaused() === true,
      } } : {}),
      reviewLink: proposalId => {
        const base = storage.publicAddress.baseUrl('root');
        return base ? `${base}/#approvals/preapproval/${encodeURIComponent(proposalId)}` : null;
      },
    }) : undefined;
  if (preapproval) {
    historyDeps.waitingReviews = preapproval.waitingReviews;
    if (scheduleDeps) {
      scheduleDeps.preapprovalStatus = preapproval.scheduleStatus;
      scheduleDeps.releaseSkipReview = preapproval.releaseScheduleReview;
    }
    if (eventTriggersBundle) eventTriggersBundle.triggersDeps.preapprovalStatus = preapproval.triggerStatus;
  }
  if (preapproval && await storage.preapprovalStorage!.recover()) await preapproval.outbox.drain();
  // D-315 §5 — the fact events held since the mailboxes started go out now:
  // the dispatcher is subscribed and the pre-approval driver it captures
  // through is there. Sooner, they reached no trigger, or were queued with no
  // driver and skipped — and a fact announces once.
  // ⛔ After the events the last stop PARKED (`replayParked`): they are older,
  // and nothing else delivers them either.
  const openMailFacts = (): Promise<void> =>
    collection.mailFactEvents.open(eventTriggersBundle ? () => eventTriggersBundle.dispatcher.room() : undefined);
  void (eventTriggersBundle?.dispatcher.replayParked() ?? Promise.resolve())
    .catch((err) => { console.warn('[event-triggers] the events the last stop parked were not replayed', err); })
    .then(openMailFacts);
  // D-124 — and what the collections' boot scans found before the dispatcher
  // subscribed reaches the triggers now, one at a time as the queue has room.
  void collection.bootEvents.replay(
    (event) => { eventTriggersBundle?.dispatcher.deliver(event); },
    eventTriggersBundle ? () => eventTriggersBundle.dispatcher.room() : undefined,
  );

  // Poll-manager / G6 — the watch substrate composes on top of the
  // trigger store (its demand source). Demand-changing seams hook
  // recompute below: trigger CRUD (late-bound `onRulesChanged`),
  // recipe-store mutations (declarative reconcile first, so a freshly
  // installed recipe's triggers exist before demand derivation), and
  // connection enroll/delete (the profile reseed hooks registered at
  // boot run first — registration order — so the poll path sees the
  // updated grants).
  const watchBundle = composeWatchManager({
    sourceRegistry: watchSourceRegistry,
    db: storage.db,
    warehouseBus: app.warehouseBus,
    executeDeps: execution.executeDeps,
    triggersStore: eventTriggersBundle?.store,
    eventBus: storage.eventBus,
    localManifestStore: storage.localManifestStore,
    // R21.1 — poll loops disarm while the vault is sealed.
    isVaultUnlocked: app.isVaultUnlocked,
    // D-188 — and while the owner's pause holds (the emergency stop).
    ...(app.serverState !== undefined ? { isPaused: (): boolean => app.serverState!.isPaused() } : {}),
  });
  refreshPreapprovalAutomations = async () => {
    eventTriggersBundle?.dispatcher.rebuild();
    watchBundle?.manager.recompute();
    await rpc.autoRunDeps?.getHandle()?.refreshRoster();
    emitAutomationRule(storage.eventBus, 'event_trigger');
    emitAutomationRule(storage.eventBus, 'auto_run');
  };
  if (eventTriggersBundle && watchBundle) {
    eventTriggersBundle.triggersDeps.onRulesChanged = () => watchBundle.manager.recompute();
  }
  // D-304 — a recipe's own state goes with it. Unconditional, and on the store's
  // DELETION hook, so every uninstall path (a pack deleted, a Records pack removing
  // a recipe, `recipe.delete`) cleans up through this one seam. It runs before the
  // mutation hook below, so the reconcile sees what it removed. The same stores feed
  // the uninstall preview ("also removes …").
  const recipeOwnedState: RecipeOwnedStateDeps = {
    recipes: execution.executeDeps.recipeStore,
    ...(dishDeps ? { dishes: dishDeps.store } : {}),
    ...(dishDeps?.contextStore ? { dishContext: dishDeps.contextStore } : {}),
    ...(scheduleDeps ? { schedules: scheduleDeps.store } : {}),
    ...(rpc.autoRunDeps
      ? { autoRun: rpc.autoRunDeps.settingsStore, autoRunCircuit: rpc.autoRunDeps.circuitStore }
      : {}),
    ...(eventTriggersBundle ? { triggers: eventTriggersBundle.store } : {}),
    watcherState: {
      clear: (recipe_id: string) => {
        if (storage.db) {
          forgetTimeRelativeWatcherRecipe(storage.db, recipe_id);
          forgetHttpWatcherRecipe(storage.db, recipe_id);
        }
      },
    },
  };
  rpc.publishRecipeOwnedState(() => recipeOwnedState);
  execution.executeDeps.recipeStore.addOnDeleted?.((recipe_id) => {
    // Read first: the live roster still holds the recipe's timers (one per
    // dish — D-319), with their failure trips.
    const autoRun = rpc.autoRunDeps?.getHandle();
    const onRoster = [...(autoRun?.roster.values() ?? [])].some((entry) => entry.recipe_id === recipe_id);
    const removed = removeRecipeOwnedState(recipe_id, recipeOwnedState);
    if (removed.schedules > 0) emitSchedule(storage.eventBus, 'updated');
    if (removed.automations > 0) {
      // A removed trigger must stop firing now, not at the next rebuild.
      eventTriggersBundle?.dispatcher.rebuild();
      emitAutomationRule(storage.eventBus, 'event_trigger');
    }
    if (removed.automations > 0 || onRoster) {
      // The recipe leaves the live roster now. A rebuild keeps the failure trip of
      // every entry it finds, so waiting would hand this one's trip to a reinstall.
      void Promise.resolve(autoRun?.refreshRoster()).catch(() => undefined);
      emitAutomationRule(storage.eventBus, 'auto_run');
    }
  });
  if (eventTriggersBundle || watchBundle) {
    execution.executeDeps.recipeStore.setOnMutated(() => {
      eventTriggersBundle?.reconcile();
      watchBundle?.manager.recompute();
    });
  }
  // D-193 amendment — a shipped recipe Recued retired and that can never run
  // again goes at boot (`retired-recipe-removal.ts`). HERE, because this is
  // where its deletion hooks are live (the owned-state cleanup above, the grant
  // purge, the reconcile), and before any scheduler starts. Never fatal: a
  // failure leaves the recipe as it was, refused at every run, and the next
  // boot tries again.
  try {
    const retired = removeRetiredShippedRecipes(execution.executeDeps.recipeStore);
    if (retired.removed.length > 0) {
      console.warn(`[recipes] removed retired recipe(s) Recued no longer ships: ${retired.removed.join(', ')}`);
    }
  } catch (error) {
    console.warn(
      '[recipes] removing retired recipes failed, retrying next boot: '
        + (error instanceof Error ? error.message : String(error)),
    );
  }
  // D-315 §5.2 — the templates recipes bring. An install creates or re-applies
  // each recipe's starter (the pack install reads this late, like the saved
  // views), an uninstall removes it, "Duplicate to edit" re-points the settings
  // that held it, and the owner's pick of another re-points the recipe's
  // `template_variable` triggers (`wireRecipeMailTemplates`).
  const recipeMailTemplates = storage.mailFactStoreRef && dishDeps
    ? wireRecipeMailTemplates({
        store: storage.mailFactStoreRef,
        recipeStore: execution.executeDeps.recipeStore,
        dishDeps,
        ...(eventTriggersBundle
          ? { triggers: { reconcile: eventTriggersBundle.reconcile, triggersDeps: eventTriggersBundle.triggersDeps } }
          : {}),
        ...(watchBundle ? { afterTriggersChanged: () => watchBundle.manager.recompute() } : {}),
        ...(storage.eventBus ? { eventBus: storage.eventBus } : {}),
      })
    : undefined;
  if (recipeMailTemplates) rpc.publishRecipeMailTemplates(() => recipeMailTemplates);
  // D-319 — a dish is a recipe switched on: its triggers (the recipe's own,
  // one set per dish, and the owner's) and schedules follow it — made with
  // it, switched with it, re-pointed with its template setting, removed with
  // it. A schedule or trigger made for a recipe without naming a dish joins
  // its main dish. Bound before listeners start, like the trigger preview.
  if (dishDeps) {
    dishDeps.publisherOf = (recipe_id) =>
      execution.executeDeps.recipeStore.getStored(recipe_id)?.publisher_id ?? null;
    // Switching on a recipe the server only ships would start nothing: its
    // timer and triggers are read from the installed recipes (`listStored`).
    dishDeps.recipeInstall = (recipe_id) => {
      const recipes = execution.executeDeps.recipeStore;
      const recipe = recipes.get(recipe_id);
      if (recipe === null) return null;
      const installed = recipes.getStored(recipe_id) !== null;
      const starts = startsOnItsOwn(recipe);
      return {
        installed,
        startsOnItsOwn: starts,
        name: recipe.metadata?.name?.trim() || recipe_id,
        packs: installed || !starts ? [] : bundledPacksShippingRecipe(recipe_id),
      };
    };
    dishDeps.recipeHashOf = id => execution.executeDeps.recipeStore.getStored(id)?.recipe_hash ?? null;
    const timers = rpc.autoRunDeps;
    if (scheduleDeps && eventTriggersBundle && timers) {
      dishDeps.readStartCounts = () => readDishStartCounts(scheduleDeps, eventTriggersBundle.triggersDeps,
        { ...timers, ...(preapproval && { preapprovalStatus: preapproval.autoRunStatus }) });
    }
    dishDeps.readStarts = request => readDishStarts(request, scheduleDeps, eventTriggersBundle?.triggersDeps,
      rpc.autoRunDeps ? { ...rpc.autoRunDeps, ...(preapproval && { preapprovalStatus: preapproval.autoRunStatus }) } : undefined);
    dishDeps.automation = createDishAutomation({
      ...(eventTriggersBundle
        ? {
            triggers: {
              store: eventTriggersBundle.store,
              reconcile: eventTriggersBundle.reconcile,
              rebuild: () => {
                eventTriggersBundle.dispatcher.rebuild();
                watchBundle?.manager.recompute();
              },
            },
          }
        : {}),
      ...(scheduleDeps
        ? {
            schedules: {
              list: () => listSchedules(scheduleDeps, {}).schedules,
              setEnabled: (schedule_id, enabled) => { updateSchedule(scheduleDeps, schedule_id, { enabled }); },
              remove: (schedule_id) => { deleteSchedule(scheduleDeps, schedule_id); },
            },
          }
        : {}),
      ...(rpc.autoRunDeps
        ? {
            autoRun: {
              isAutoRun: (recipe_id: string) => execution.executeDeps.recipeStore.get(recipe_id)?.auto_run !== undefined,
              timers: rpc.autoRunDeps.settingsStore,
              circuits: rpc.autoRunDeps.circuitStore,
              refresh: () => rpc.autoRunDeps!.getHandle()?.refreshRoster(),
              resetCircuit: (dish_id: string) => rpc.autoRunDeps!.getHandle()?.resetCircuit(dish_id),
            },
          }
        : {}),
      ...(storage.eventBus ? { eventBus: storage.eventBus } : {}),
    });
    const mainDish = (input: Parameters<typeof mainDishFor>[1]) => mainDishFor(dishDeps, input);
    if (eventTriggersBundle) eventTriggersBundle.triggersDeps.mainDish = mainDish;
    if (scheduleDeps) scheduleDeps.mainDish = mainDish;
    if (rpc.autoRunDeps) rpc.autoRunDeps.mainDish = mainDish;
    // D-319 amendment (owner, 2026-10-11) — nothing that starts on its own is armed
    // for a dish whose settings leave empty one its recipe needs: a schedule, a
    // trigger, the timer, or the dish switched on or saved while on.
    const dishes = dishDeps;
    const unattendedSettings = createUnattendedSettingsGate({
      recipeOf: (recipe_id) => execution.executeDeps.recipeStore.get(recipe_id),
      dishOf: (dish_id) => dishes.store.get(dish_id),
      mainDishOf: (recipe_id) => dishes.store.getDefault(recipe_id),
      groupOverlayOf: (group_id) => dishes.groupStore?.get(group_id)?.config_overlay,
      ownRowsOf: (dish_id) => dishes.automation?.ownRows?.(dish_id) ?? 0,
      filledBy: (dish_id) => dishes.automation?.filledBy?.(dish_id) ?? [],
      // The run's own connection rules (`settleDoorConnections`, as a run on its own).
      connectionProblemOf: ({ recipe, config, dish }) => unattendedConnectionProblem(recipe, config, {
        ...execution.executeDeps,
        dishChoices: dish?.connections !== undefined && Object.keys(dish.connections).length > 0
          ? { choices: dish.connections, label: dish.label }
          : null,
      }),
    });
    dishDeps.unattendedSettings = unattendedSettings;
    if (eventTriggersBundle) eventTriggersBundle.triggersDeps.unattendedSettings = unattendedSettings;
    if (scheduleDeps) scheduleDeps.unattendedSettings = unattendedSettings;
    if (rpc.autoRunDeps) rpc.autoRunDeps.unattendedSettings = unattendedSettings;
  }
  if (dishDeps && scheduleDeps) {
    collection.yours?.bindWriters({ dishes: dishDeps, schedules: scheduleDeps, execute: input => handleExecute(execution.executeDeps, input) });
    execution.executeDeps.prepareAssetWriterRun = input => collection.yours?.prepareWriterRun(input) ?? input;
  }
  if (watchBundle && execution.executeDeps.connectionStore) {
    execution.executeDeps.connectionStore.addOnUpsert(() => watchBundle.manager.recompute());
    execution.executeDeps.connectionStore.addOnDelete(() => watchBundle.manager.recompute());
  }

  // D-201 Slice 8J — production installs one closed delivery-profile preset
  // registry. Clock-dependent mechanism presets go by the server's own clock,
  // or by the outside one its operator names; their wrappers ask it again for
  // every delivery, handshake, and profile-aware test build.
  const webhookClockAuthority = webhookClockFor(
    process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL,
  );
  if (webhookClockAuthority === null) {
    console.warn(
      '[webhooks] RECUED_WEBHOOK_CLOCK_AUTHORITY_URL is not a plain https address, '
        + 'so webhooks that check the time (Stripe, Paddle, Slack) are off.',
    );
  }
  const webhookProfiles = createWebhookProfileRuntimeRegistry(
    createBuiltinWebhookDeliveryProfileAdapters(webhookClockAuthority),
  );
  // D-179 — a recipe's install config lives on its `is_default` dish. ONE
  // construction, shared by the webhook RUNNER's execute merge and the webhook
  // DOOR's capability derivation below, so the closure the owner's door grants
  // is derived from the exact config the run will use (the same bind-vs-run
  // rule `wire-reception-substrate.ts` pins for the reception door).
  const resolveWebhookInstallConfig = composeInstallConfigResolver(
    execution.executeDeps.dishStore,
  );
  const resolveWebhookDoorRecipe = composeDoorRecipeResolver(execution.executeDeps);
  const resolveWebhookRecipeOp = composeRecipeOpResolver(execution.executeDeps);

  // D-209 #1 W2b — the webhook DOOR substrate: what `recipe.save` /
  // `packs.install` mint a webhook-declaring recipe's derived door with, and
  // what `packs.uninstall` retires them against. The contract stores are the
  // SAME instances the Gateway reads its verdicts from (threaded down from
  // the execution context, never rebuilt here) — a grant the mint writes must
  // be a grant the gate can see. Absent on partial harnesses ⇒ no door mints
  // and the dispatch path stays fail-closed at the contract floor.
  /** § 234.4p.16d — `packs.install` deps that can actually PROVISION a
   *  `composition` content, hoisted so every caller shares ONE definition.
   *
   *  ⛔⛔ THE BUG THIS EXISTS TO CLOSE. `canProvisionComposition`
   *  (`pack-install-handler.ts:664`) requires `contractStore &&
   *  localManifestStore && registry`. The bare `rpc.packInstallDeps`
   *  (`wire-pack-install-rpc-deps.ts`) carries only the first, so any caller
   *  handed that slice DEFERS its composition — silently, because the install
   *  still returns `ok: true` with `installed: []` and a populated
   *  `deferred_contents`. The ws rpc registration below used to add the missing
   *  two INLINE, which meant the one caller that did not go through that literal
   *  — `installGeneratedPack` — never provisioned anything: a generated MCP pack
   *  reported `operations: N` and put nothing in the installed-pack inventory,
   *  so Tier-P resolution said `pack_not_installed` and the raw-op door catalog
   *  surfaced zero ops (driven three ways in `dev/mcp-two-roads-drive.ts`).
   *
   *  🔑 HOISTED RATHER THAN COPIED, and that IS the fix: the enrichment living
   *  inside one object literal is exactly what let a second caller be built
   *  without it. A shared const cannot be forgotten by the next one. */
  const packInstallDepsWithComposition = rpc.packInstallDeps
    ? {
        ...rpc.packInstallDeps,
        ...(app.contractStoreRef
          ? {
              localManifestStore: storage.localManifestStore,
              registry: execution.executorConfig.manifests,
            }
          : {}),
        // ⛔⛔ AND THE PROFILE RECONCILER, for the SAME reason and found the same
        // way. Provisioning the composition is not enough to make its ops
        // dispatchable: the D-165 gateway admits on
        // `source.allowed_operations`, which is DERIVED from granted operation
        // GROUPS (`deriveAllowedOperations` over the `contract.grant` store) and
        // only (re)seeded when the connection's operation profile is
        // reconciled. Without this, a freshly installed pack's ops resolve and
        // then deny `operation_not_granted` forever — grants recorded, profile
        // never re-derived. Chased down from that exact deny reason.
        ...(execution.reconcileConnectionProfile
          ? { reconcileConnectionProfile: execution.reconcileConnectionProfile }
          : {}),
        ...(approvalAhead ? { aroundUpdate: approvalAhead.around } : {}),
      }
    : undefined;


  /** § 234.4p.16d + D-225 auto-mint — the GENERATED-PACK SEAM: everything a
   *  caller needs to probe an mcp connection, turn its `tools/list` into an
   *  installed pack, look that pack up, and tear it down — in ONE place.
   *
   *  ⛔⛔ HOISTED FOR THE REASON `packInstallDepsWithComposition` ABOVE WAS.
   *  That defect was a second caller built without a field that lived inside one
   *  object literal, and it reported success while installing nothing. This is
   *  the same shape one level up: auto-mint runs from the connection rpc AND
   *  from the `mcp-pack-first-mint` housekeeping sweep, which is composed
   *  elsewhere entirely. Spreading these fields at that second site would
   *  reproduce the bug exactly — a sweep that probes, mints, and provisions
   *  nothing. A shared const cannot be forgotten by the next consumer.
   *
   *  🔑 The probe seams (`getEncryptionKey` / `wsConnect` / `spawnStdioMcp`) ride
   *  along for the same reason `mcpToolsDriftProbeDeps` reuses them: the idle
   *  mint and the owner's manual Save must be the SAME probe, or a connection
   *  behaves one way when the owner looks and another when nobody does. */
  const connectionGeneratedPackDeps = {
    mcpPackChangeSources: {
      recipes: storage.recipeStore,
      ...(scheduleDeps ? { schedules: scheduleDeps.store } : {}),
    },
    // ⛔ Whenever a key manager exists — never gated on its state at COMPOSE
    // time. A new server composes 'uninitialized' and its first pairing
    // unlocks the vault in-process; a gate here stored that whole first
    // session's connections as base64 JSON, which fail AEAD after the next
    // restart (driven live 2026-10-08). The closure re-reads state per call.
    ...(app.keys ? { getEncryptionKey: app.keys.keyProvider('connection') } : {}),
    // Manual MCP probes use the exact Node transport capabilities already
    // composed for live recipe execution. Reusing these seams keeps websocket
    // auth/redirect handling and stdio shell/env hardening identical between
    // "Probe" and a real MCP call.
    ...(execution.executorConfig.connectionMcp?.wsConnect
      ? { wsConnect: execution.executorConfig.connectionMcp.wsConnect }
      : {}),
    ...(execution.executorConfig.connectionMcp?.spawnStdioMcp
      ? { spawnStdioMcp: execution.executorConfig.connectionMcp.spawnStdioMcp }
      : {}),
    // D-225 Slice 2 — the Save of the MCP enrollment chain, and (since
    // auto-mint) of the enroll itself. Supplied as a closure so the connection
    // handler needs one verb rather than the whole install dep surface; absent
    // (dbless / partial harness) ⇒ `mcpPackCommit` refuses instead of
    // half-succeeding, and `firstMintGeneratedPack` skips.
    ...(packInstallDepsWithComposition
      ? {
          installGeneratedPack: async (
            manifest: unknown,
            install_scope?: unknown,
          ): Promise<void> => {
            // The generated publisher is VERIFIED here, not taken from
            // the manifest: the runtime authored this derivation, and
            // nothing on the wire chose the handle.
            //
            // ⛔ § 234.4p.16d — the COMPOSITION-CAPABLE deps, not the
            // bare slice. A generated pack's ONLY content is a
            // `composition`, so on the bare slice this install deferred
            // it and wrote no inventory row while still returning
            // `ok: true`.
            const installed = await handlePacksInstall(
              packInstallDepsWithComposition,
              {
                manifest,
                // ⛔⛔ MANDATORY — `parsePacksInstallArgs` rejects
                // `packs.install` outright unless this is an ARRAY, so
                // omitting it made this whole closure throw on every
                // call and slice 3 was inert until a Codex review found
                // it. `[]` is the correct value, not a placeholder: the
                // checker seeds `granted` with BULK_PACK_INSTALL_PERMISSION
                // itself, and that is the only thing a generated pack's
                // `requires` carries (see `mcp-pack.ts` — it is what the
                // install is authorized BY, not a capability the pack
                // requests). A generated pack asks for no capabilities,
                // so granting none is both correct and fail-closed: if a
                // future generated pack ever declares a real requirement,
                // this install fails LOUDLY with `permission_denied`
                // naming it, rather than silently self-granting.
                granted_permissions: [],
                // D-228 slice 3 — spread only when chosen, so an absent
                // selection stays ABSENT rather than becoming an
                // explicit `undefined` the parser might read differently
                // from "not supplied".
                //
                // ⛔ The cast is NARROWED to this one field on purpose.
                // It used to wrap the WHOLE object (`{...} as
                // Parameters<...>[1]`), which suppressed the missing
                // `granted_permissions` above — a whole-object cast
                // silences the very check that would have caught it.
                // Only `install_scope` genuinely needs one (it arrives
                // as `unknown` from the connection handler); `manifest`
                // is typed `unknown` by the callee and needs none.
                ...(install_scope !== undefined
                  ? {
                      install_scope: install_scope as Parameters<
                        typeof handlePacksInstall
                      >[1]['install_scope'],
                    }
                  : {}),
              },
              GENERATED_PACK_PUBLISHER,
            );
            // ⛔⛔ § 234.4p.16d — READ THE RESULT. This closure used to
            // be `Promise<void>` over a discarded return, and that is
            // what made the first defect invisible: `handlePacksInstall`
            // reports `ok: true` with `installed: []` when it DEFERS a
            // composition, so `mcpPackCommit` answered `operations: N`
            // for a pack that had installed nothing. A deferred
            // composition is a FAILED generated-pack install — the
            // composition IS the pack — so it must refuse loudly rather
            // than hand back a success the inventory cannot honour.
            const deferred = installed.result.deferred_contents ?? [];
            if (!installed.result.ok) {
              throw new Error(
                `generated pack install failed: ${JSON.stringify(installed.result.failure ?? null)}`,
              );
            }
            if (deferred.length > 0) {
              throw new Error(
                'generated pack install deferred its composition '
                + `(${String(deferred.length)} content(s)) — the pack would report installed `
                + 'while its operations reach no catalog. This means the install deps could '
                + 'not provision a composition (contractStore + localManifestStore + registry).',
              );
            }
          },
        }
      : {}),
    // D-225 Slice 2 — destroy, direction 1: deleting an MCP connection
    // tears down the pack it minted. ⛔ The deps handed to the uninstall
    // OMIT `removeGeneratedPackConnection`, so the reverse cascade
    // cannot fire back into the connection delete that is already
    // running — the cycle is broken by ABSENCE, not by a flag.
    ...(rpc.packUninstallDeps
      ? {
          teardownGeneratedPack: async (packSlug: string): Promise<void> => {
            await handlePacksUninstall(
              rpc.packUninstallDeps!,
              { pack_slug: packSlug } as Parameters<typeof handlePacksUninstall>[1],
            );
            // ⛔ And the owner's per-op rulings, which pack uninstall
            // deliberately does NOT purge (correct for a marketplace
            // pack; wrong here, where the slug is derived-stable and a
            // re-enrolled connection would silently re-adopt them).
            if (rpc.packUninstallDeps!.contractStore) {
              removePackOwnerRulings(rpc.packUninstallDeps!.contractStore, [packSlug]);
            }
          },
        }
      : {}),
    // D-225 Slice 2 — the drift badge's manifest lookup. Reuses the
    // SAME registry the install path registers into, so the badge reads
    // the pack that is actually live rather than a second view of it.
    // ⛔ § 234.4p.16d — off the COMPOSITION-CAPABLE deps. `registry` is
    // one of the two fields the bare slice never carried, so this read
    // was permanently undefined and the badge silently had no catalog
    // lookup at all — the same root cause as the install itself.
    ...(packInstallDepsWithComposition?.registry
      ? {
          getInstalledCatalog: (slug: string) =>
            packInstallDepsWithComposition.registry!.get(slug),
        }
      : {}),
    // D-225 amendment (2026-11-27) — a curated pack bound to the connection
    // supersedes its generated pack: no mint, no Save (`mcp-curated-pack.ts`).
    ...(app.contractStoreRef
      ? {
          curatedCatalogsFor: (connectionName: string, generatedSlug: string) => curatedCatalogsFor(
            createConnectionCatalogBindingStore(app.contractStoreRef!), connectionName, generatedSlug,
          ),
        }
      : {}),
    // D-294 — where a generated pack's RE-review starts: the Access and audience it
    // holds now, read back as `packs.list` reads any other pack's.
    ...(packInstallDepsWithComposition?.contractStore && packInstallDepsWithComposition.localManifestStore
      ? {
          currentGeneratedPackChoices: (packSlug: string) => currentGeneratedPackChoices({
            contractStore: packInstallDepsWithComposition.contractStore!,
            localManifestStore: packInstallDepsWithComposition.localManifestStore!,
            ...(packInstallDepsWithComposition.sellerStore
              ? { sellerStore: packInstallDepsWithComposition.sellerStore }
              : {}),
            packSlug,
            now: Date.now,
          }),
        }
      : {}),
    // ⛔⛔ D-228 slice 3 — carry the owner's existing per-tool `read`
    // classification onto the freshly minted pack ops. WITHOUT THIS the chat
    // swap is a regression wearing a security improvement: every generated op is
    // `write` + `ask` by construction, so a tool the owner had already
    // classified `read` (and which dispatched with no prompt through Tier-3)
    // would start asking on every call.
    //
    // ⚠ Lazy store construction, for the D-164 trust-store reason
    // `connection-mcp-gate.ts` documents: the annotation schema is ensured by
    // the chat substrate, which composes AFTER this, so an eager `db.prepare`
    // here would crash a fresh-db boot. `ensure…` is idempotent.
    ...(app.contractStoreRef && packInstallDepsWithComposition?.registry && storage.db
      ? {
          carryMcpToolClassifications: (input: {
            connection_name: string;
            pack_slug: string;
          }): void => {
            ensureChatConnectionMcpAnnotationSchema(storage.db!);
            const annotations = createChatConnectionMcpStore(storage.db!);
            carryMcpToolClassifications(
              {
                contractStore: app.contractStoreRef!,
                getAnnotation: (name) => annotations.getAnnotation(name),
                getManifest: (slug) =>
                  packInstallDepsWithComposition.registry!.get(slug),
              },
              input,
            );
          },
        }
      : {}),
    // D-225 auto-mint — the loopback diff's ONLY input: what this server
    // exposes to the peer a connection points at. Both stores are the
    // SAME instances the doors gate on (threaded down, never rebuilt), so
    // "what we expose" here is what a peer actually receives rather than a
    // second view that can disagree. Absent stores ⇒ the closure is not
    // supplied ⇒ no subtraction (see the dep's own doc for why that
    // direction is the safe one).
    ...(execution.grantEntryStore || app.chatInboundTokenStoreRef
      ? {
          exposedToolNamesForPeerContract: (contract_id: string) =>
            exposedToolNamesForPeerContract(
              {
                ...(execution.grantEntryStore
                  ? { grantEntryStore: execution.grantEntryStore }
                  : {}),
                ...(app.chatInboundTokenStoreRef
                  ? { inboundTokenStore: app.chatInboundTokenStoreRef }
                  : {}),
                packToolNames,
              },
              contract_id,
            ),
        }
      : {}),
  };

  /** D-225 auto-mint — the `mcp-pack-first-mint` sweep's deps, built HERE off the
   *  hoisted seam above rather than in the post-listener wire.
   *
   *  ⛔⛔ THE PLACEMENT IS THE POINT, and it is § 234.4p.16d's lesson applied
   *  before it can bite again. The natural home would be beside
   *  `mcpToolsDriftProbeDeps` in `start-post-listener-runtime.ts` — which builds
   *  its own probe slice from first principles. Doing that here would mean
   *  re-deriving `installGeneratedPack` at a site that has no
   *  `packInstallDepsWithComposition`, and a mint on a bare install slice DEFERS
   *  its composition while reporting `ok: true`. The sweep would run every idle
   *  cycle, report mints, and provision nothing. So the deps are assembled where
   *  the composition-capable seam already exists and travel to housekeeping as a
   *  bound closure.
   *
   *  ⚠ `store` is added here rather than living in the seam: it is a single ref,
   *  not a composed slice, so there is nothing about it to get subtly wrong. */
  const mcpPackFirstMintDeps: McpPackFirstMintDeps | undefined =
    app.connectionStoreRef !== undefined
      ? {
          listConnections: (query) => app.connectionStoreRef!.list(query),
          firstMint: (connection) => firstMintGeneratedPack(
            { store: app.connectionStoreRef!, ...connectionGeneratedPackDeps },
            connection,
          ),
        }
      : undefined;

  const webhookDoorDeps: WebhookDoorEnrollDeps | undefined =
    execution.contractDefinitionStore !== undefined
      && execution.grantEntryStore !== undefined
      && app.webhookConsumerStoreRef !== undefined
      ? {
          definitionStore: execution.contractDefinitionStore,
          grantEntryStore: execution.grantEntryStore,
          consumerStore: app.webhookConsumerStoreRef,
          now: () => Date.now(),
          resolveConfig: resolveWebhookInstallConfig,
          resolveDoorRecipe: resolveWebhookDoorRecipe,
          preflightNonOwnerRecipeExposure: (recipe) =>
            assertRecordsNonOwnerRecipeExposure(
              recipe,
              'webhook',
              {
                isOperationId: (operationId) =>
                  storage.recordsStore.isInstalledOperationId(operationId),
                isCatalogOperation: (catalogSlug, operationKey) =>
                  storage.recordsStore.isInstalledCatalogOperation(catalogSlug, operationKey),
              },
            ),
          ...(resolveWebhookRecipeOp ? { resolveOp: resolveWebhookRecipeOp } : {}),
        }
      : undefined;

  // D-320 phase 3 (3b) — a webhook door also follows its pack's list of
  // connections and its default, as its run does: after the owner changes a
  // pack's connections (`packs.connections.*`), every webhook recipe's door is
  // re-derived, and what moved is returned for the rpc to announce. The SAME
  // door deps the dish hook below reads.
  const followPackConnectionsWebhookDoors = webhookDoorDeps && app.webhookConsumerStoreRef
    ? (): DishWebhookDoorChange[] => {
        const consumerStore = app.webhookConsumerStoreRef!;
        const changes: DishWebhookDoorChange[] = [];
        for (const recipe_id of consumerStore.recipesWithTriggers()) {
          const recipe = execution.executeDeps.recipeStore.get(recipe_id);
          if (recipe === null) continue;
          changes.push(...followMainDishWebhookDoors(
            { recipe_id, recipe },
            { ...webhookDoorDeps, consumerStore },
            { mintedBy: 'pack_connections', retireReason: 'pack_connections_changed' },
          ));
        }
        for (const change of changes) {
          if (change.state === 'unchanged') continue;
          console.info(`[packs] webhook door for '${change.recipe_id}' ${change.state} after a pack's connections changed`);
        }
        return changes;
      }
    : undefined;

  // D-209 — a recipe's webhook door FOLLOWS ITS MAIN DISH. Late-bound onto the
  // dish rpc here because the door substrate composes after the dish stores.
  // Reads the SAME door deps the install and save paths mint with, so a door a
  // settings save makes is one the Gateway sees.
  if (dishDeps && webhookDoorDeps && app.webhookConsumerStoreRef) {
    const consumerStore = app.webhookConsumerStoreRef;
    const doorDeps = webhookDoorDeps;
    dishDeps.webhookDoors = {
      mainDishChanged: (recipe_id) => {
        // The store the dish bindings above read, and the webhook runner runs from.
        const recipe = execution.executeDeps.recipeStore.get(recipe_id);
        if (recipe === null) return [];
        const changes = followMainDishWebhookDoors(
          { recipe_id, recipe },
          { ...doorDeps, consumerStore },
        );
        for (const change of changes) {
          if (change.state === 'unchanged') continue;
          console.info(
            `[dish] webhook door for '${recipe_id}' ${change.state}`
              + (change.reason !== undefined ? ` — ${change.reason}` : '')
              + (change.added !== undefined && change.added.length > 0 ? ` (adds ${change.added.join(', ')})` : ''),
          );
        }
        return changes;
      },
    };
  }

  // D-201 Slice 10U (10Q finding 9) — what a process left between a webhook
  // replacement and its finalize is finished first, as its save, delete or
  // install would have finished it: given back when the save never committed,
  // else its door made and the rows re-homed onto it. BEFORE the outbox, the
  // worker and the dead-letter sweep below, and synchronously, so no save
  // interleaves. 10P finished these on the worker's first poll, with no door:
  // every re-homed row was then cancelled unseen.
  if (app.webhookConsumerStoreRef) {
    const finished = finishWebhookReplacementsAtStart({
      consumerStore: app.webhookConsumerStoreRef,
      recipes: execution.executeDeps.recipeStore,
      ...(webhookDoorDeps ? { door: webhookDoorDeps } : {}),
    });
    for (const replacement of finished) {
      const subject = `${replacement.consumer_kind} '${replacement.consumer_id}'`;
      if (replacement.outcome === 'set_aside') {
        console.warn(`[webhook] unfinished replacement of ${subject} set aside at the start: ${replacement.reason}`);
      } else if (replacement.outcome === 'left') {
        console.warn(`[webhook] unfinished replacement of ${subject} left for the next start: ${replacement.reason}`);
      } else {
        console.info(`[webhook] unfinished replacement of ${subject} ${replacement.outcome} at the start`);
      }
    }
  }

  // D-201 Slice 10W — a run held for the owner's try again goes once its dead
  // letter does (the owner closed it; the review limit or a retirement did),
  // with its temp files and "Yes, this time" pre-approvals. Never throws.
  if (app.webhookConsumerStoreRef && execution.executeDeps.approvalRestartContinuations) {
    const consumerStore = app.webhookConsumerStoreRef;
    const executeDeps = execution.executeDeps;
    const released = sweepHeldApprovalRuns({
      continuations: executeDeps.approvalRestartContinuations!,
      stillHeld: (runId) => consumerStore.isRunStillOpen(runId),
      release: (runId) => releaseUnkeptRun(executeDeps, runId),
    });
    if (released > 0) {
      console.info(`[webhook] released ${released} approved run(s) whose dead letter is gone`);
    }
  }

  // ⛔ 2026-10-10 — a door minted before this release grants its ops in a spelling the
  // gate never reads; re-derive each such door now, BEFORE the outbox below starts, so
  // no delivery is claimed against one (`rederiveWebhookDoorsAtBoot`). Same door deps
  // the install, save and settings paths mint with. Never throws.
  if (webhookDoorDeps && app.webhookConsumerStoreRef) {
    const changes = rederiveWebhookDoorsAtBoot({
      ...webhookDoorDeps,
      consumerStore: app.webhookConsumerStoreRef,
      recipeOf: (recipe_id) => execution.executeDeps.recipeStore.get(recipe_id),
    });
    for (const change of changes) {
      if (change.state === 'unchanged') continue;
      console.info(
        `[webhook] door for '${change.recipe_id}' ${change.state} at boot`
          + (change.reason !== undefined ? ` — ${change.reason}` : ''),
      );
    }
  }

  const webhookRuntimeComposable = app.webhookIngressStoreRef !== undefined
    && app.webhookDeliveryStoreRef !== undefined
    && app.webhookConsumerStoreRef !== undefined
    && storage.auditLog !== undefined;
  // D-201 Slice 10B — the owner's review of dead letters across both stores:
  // Settings lists, tries again and closes them; the worker's poll keeps the
  // unresolved ones within the review limit. A dead letter tried again wakes
  // the worker (a target's) or waits for the outbox's next poll (an event's).
  // D-201 Slice 10AB — the runs a restart kept or held, for the outbox's
  // passes: a kept run waits for the start's replay (10AA finding 6), and a
  // held run whose dead letter is closed goes within a pass (10AA finding 14).
  const webhookHeldRunPass = createHeldRunPass({
    continuations: execution.executeDeps.approvalRestartContinuations,
    stillHeld: (runId) => app.webhookConsumerStoreRef?.isRunStillOpen(runId) ?? true,
    release: (runId) => releaseUnkeptRun(execution.executeDeps, runId),
  });
  const webhookDeadLetters = app.webhookDeliveryStoreRef && app.webhookConsumerStoreRef
    ? createWebhookDeadLetterService({
        deliveryStore: app.webhookDeliveryStoreRef,
        consumerStore: app.webhookConsumerStoreRef,
        onRequeue: () => { webhookOutboxRuntime?.worker.kick(); },
        // D-201 Slice 10U (10Q finding 9) — a target dead letter is tried
        // again only through a live door, read from the store the runner reads.
        ...(execution.contractDefinitionStore !== undefined
          ? {
              doorState: (contractId: string | null) =>
                webhookDoorState(execution.contractDefinitionStore!, contractId, Date.now()),
            }
          : {}),
        // D-201 Slice 10W — a held run's dead letter names its step in doubt.
        // D-201 Slice 10AB — and says what its try again does (10AA finding 4),
        // its held copy going with it when it is closed (10AA finding 14).
        ...(execution.executeDeps.approvalRestartContinuations !== undefined
          ? {
              heldStepOf: (runId: string) => heldDeadLetterStep(execution.executeDeps, runId),
              onClosed: () => { webhookHeldRunPass.sweep(); },
            }
          : {}),
        // D-201 Slice 10F — the first poll closes dead letters a stop left
        // open on a retired webhook (its retire closes them as it commits).
        ...(app.webhookIngressStoreRef !== undefined
          ? {
              isIngressRetired: (ingressId: string) =>
                app.webhookIngressStoreRef!.get(ingressId)?.intake_state === 'retired',
            }
          : {}),
      })
    : undefined;
  // D-201 Slice 10A — the event outbox hands each event off to its recipe
  // targets, and the recipe-dispatch worker runs them under its own lease: a
  // long recipe no longer runs inside the outbox's 10-second timeout.
  const webhookOutboxRuntime = webhookRuntimeComposable
    ? createWebhookRecipeDeliveryRuntime(
        {
          deliveryStore: app.webhookDeliveryStoreRef!,
          consumerStore: app.webhookConsumerStoreRef!,
          runner: createExecuteWebhookRecipeRunner({
            executeDeps: execution.executeDeps,
            auditLog: storage.auditLog!,
            // D-179 — the runner must pass the install config explicitly
            // because its idempotency `run_id` suppresses `handleExecute`'s
            // dish merge (see `ExecuteWebhookRecipeRunnerDeps.resolveConfig`).
            resolveConfig: resolveWebhookInstallConfig,
            // D-320 phase 3 (3b) — and its main dish's choice of connection, which
            // its door was derived with.
            resolveDishConnections: composeInstallConnectionsResolver(execution.executeDeps.dishStore),
            resolveDoorRecipe: resolveWebhookDoorRecipe,
            ...(resolveWebhookRecipeOp ? { resolveOp: resolveWebhookRecipeOp } : {}),
            // D-209 #1 W3 — the door snapshot resolves from the SAME store the
            // Gateway reads (a grant the mint wrote must be a grant the gate can
            // see). A partial harness without one resolves every stamped door
            // DEAD (empty allowlist → denies) — fail-closed, never fail-open.
            definitionStore:
              execution.contractDefinitionStore ?? { get: () => null },
            // D-201 Slice 10AV (10AS finding 18) — the owner's closing of the
            // door its delivery goes through now, read as the reconcile reads it.
            closedByItsOwnerNow: ownerClosedTheDoorNow(
              app.webhookConsumerStoreRef!,
              execution.contractDefinitionStore ?? { get: () => null },
            ),
            // D-201 Slice 10W (10V finding 1) — a try again goes on from the
            // step in doubt, what went through standing in.
            ...(execution.continueHeldRun !== undefined
              ? { continueHeldRun: execution.continueHeldRun }
              : {}),
            // D-201 Slice 10AB (10AA finding 1) — a try again the process went
            // during is the dead letter again, never a hold with no ask.
            ...(execution.settleDiedTryAgain !== undefined
              ? { settleDiedTryAgain: execution.settleDiedTryAgain }
              : {}),
          }),
        },
        {
          reconcileWaitingDispatches: async () => {
            await reconcileWebhookAwaitingApprovalDispatches(
              app.webhookConsumerStoreRef!,
              storage.auditLog!,
              // D-201 Slice 10AK (10AI finding 6) — with the owner's refusal,
              // read as the runner reads it, from the door store it reads.
              // D-201 Slice 10AP — the owner's closing of the door the delivery
              // goes through now (finding 3), and a resume still under way
              // waiting (findings 5 and 18).
              heldRunReconcileOptions(webhookHeldRunPass, execution.contractDefinitionStore ?? { get: () => null }, {
                consumerStore: app.webhookConsumerStoreRef!,
                ...(execution.isResumingRun !== undefined ? { isResuming: execution.isResumingRun } : {}),
              }),
            );
            webhookHeldRunPass.sweep();
          },
          canDispatch: () => app.isVaultUnlocked()
            && !(app.serverState?.isPaused() ?? false),
          isStopping: () => execution.executeDeps.isDraining?.() === true,
          // D-201 Slice 10J — a held delivery whose run is going is one the
          // owner approved, resuming outside the worker: the server's stop
          // marks it, so its drain's stop becomes a dead letter, never a
          // silent cancel.
          isRunActive: (runId: string) =>
            execution.executeDeps.inFlightRegistry?.isActive(runId) === true,
          ...(webhookDeadLetters
            ? { onPoll: () => { webhookDeadLetters.enforceReviewLimit(); } }
            : {}),
          log: (level, message, metadata) => {
            const sink = level === 'error' ? console.error : console.warn;
            sink(`[webhook-outbox] ${message}`, metadata);
          },
        },
      )
    : undefined;

  // The switch the D-128 vendor receiver got above, so a D-201 webhook and a
  // vendor's never disagree about it. This read the environment
  // variable alone until 2026-10-10.
  const webhookPublicReachabilityEnabled = webhookPublicReachable;
  const webhookBaseFrom = (base: string): string | null => {
    try {
      const parsed = new URL(base);
      if (parsed.protocol !== 'https:'
        || parsed.username.length > 0
        || parsed.password.length > 0
        || base.includes('?')
        || base.includes('#')
        || parsed.search.length > 0
        || parsed.hash.length > 0) {
        return null;
      }
      // A path prefix is allowed for an operator-owned reverse proxy, but the
      // projected vendor URL must never inherit URL credentials/query/fragment.
      parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
      return parsed.href.replace(/\/+$/, '');
    } catch {
      return null;
    }
  };
  const webhookPublicBaseUrl = (): string | null => {
    // ⚠ A HANDED-OUT address, never the probe-ranked one: it is registered
    // with vendors and matched against confirmed registrations. Kept from its
    // first use, so adding a name later moves nothing; the owner moves it on
    // the Hostnames screen (`public-address.ts` → `handOut`).
    const address = storage.publicAddress.handOut('webhooks').base_url;
    return address === null ? null : webhookBaseFrom(address);
  };
  const webhookEndpointUrl = (publicId: string): string | null => {
    const base = webhookPublicBaseUrl();
    if (base === null) return null;
    const endpoint = `${base}/v1/webhooks/${publicId}`;
    return Buffer.byteLength(endpoint, 'utf8') <= 4_096 ? endpoint : null;
  };
  // D-201 Slice 10BY (10BX finding 2) — every address this server takes a
  // webhook's messages at: the listener answers its path on every name the
  // server serves, and a name the owner moved the webhooks address from stays
  // the server's own (`ownBaseUrls`).
  const webhookOwnEndpointUrls = (publicId: string): string[] =>
    storage.publicAddress.ownBaseUrls()
      .map(webhookBaseFrom)
      .filter((base): base is string => base !== null)
      .map((base) => `${base}/v1/webhooks/${publicId}`);
  // D-201 Slice 6B3 — operation-bound provider calls resolve the same durable
  // owner binding as inbound dispatch, then inject the callback only inside the
  // final trusted catalog dispatch. The reserved first-party fixture adapter
  // proves both attach and detach; any other profile/catalog/operation tuple
  // fails closed until trusted code is registered.
  if (app.webhookIngressStoreRef && app.webhookConsumerStoreRef) {
    execution.executeDeps.operationBoundWebhook = createWebhookOperationBindingResolver({
      ingressStore: app.webhookIngressStoreRef,
      consumerStore: app.webhookConsumerStoreRef,
      adapters: createWebhookCallbackBindingRuntimeRegistry(
        createOperationBoundWebhookFixtureAdapters(),
      ),
      resolveCanonicalEndpoint: (ingress) => webhookEndpointUrl(ingress.public_id),
    });
  }
  // A fresh run is refused once the server begins stopping (`handleExecute`).
  // Bound here because this is where the lifecycle exists; every caller shares
  // this deps object, so a cron tick, a trigger and an RPC all see it.
  execution.executeDeps.isDraining = () => lifecycle?.machine.isAtLeast('draining') === true;
  // D-188 — a run by hand is refused while the owner's pause holds (a lockdown: the owner's
  // ruling of 2026-11-08). Absent server state (dbless) ⇒ never paused.
  if (app.serverState !== undefined) {
    const serverState = app.serverState;
    execution.executeDeps.isServerPaused = () => serverState.isPaused();
    // …and a catalog operation run outside a recipe (`runGatedCatalogOperation`).
    execution.executorConfig.isServerPaused = () => serverState.isPaused();
  }
  const webhookExposed = async (side: 'lan' | 'public'): Promise<boolean> => {
    try {
      const machine = exposureDeps?.getMachine();
      return machine !== undefined
        && (await machine.current()).resolution.webhooks[side];
    } catch {
      return false;
    }
  };
  const webhookPublicExposureEnabled = (): Promise<boolean> => webhookExposed('public');
  const webhookPublicListenerBound = (): boolean => {
    try {
      return listenerCoordinator.status().some(
        (status) => status.listener === 'public' && status.listening,
      );
    } catch {
      return false;
    }
  };
  // D-201 Slice 10CC — the addresses this server has in the owner's own
  // network, read live: the LAN listener as it is bound, and where this
  // computer is on that network now. Kept for a few seconds: on macOS the
  // default route is a subprocess, and a list of webhooks asks once for each.
  let webhookOwnNetworkRead: { at: number; facts: OwnNetworkWebhookFacts } | null = null;
  const webhookOwnNetworkFacts = (): OwnNetworkWebhookFacts => {
    const at = Date.now();
    if (webhookOwnNetworkRead !== null
      && at >= webhookOwnNetworkRead.at
      && at - webhookOwnNetworkRead.at < 5_000) return webhookOwnNetworkRead.facts;
    let bound: OwnNetworkWebhookFacts['listener'] = null;
    try {
      const status = listenerCoordinator.status().find(
        (row) => row.listener === 'lan' && row.listening,
      );
      if (status !== undefined && status.bind_address !== null) {
        bound = { port: status.port, bind_address: status.bind_address };
      }
    } catch {
      bound = null;
    }
    const facts: OwnNetworkWebhookFacts = {
      listener: bound,
      lan_address: readLanAddressNow(),
      interface_addresses: collectLanInterfaces().filter((address) => isIPv4(address)),
      in_container: runningInContainer(),
      set_by_owner: storage.publicAddress.ownBaseUrls()
        .filter((base) => base.startsWith('http://')),
    };
    webhookOwnNetworkRead = { at, facts };
    return facts;
  };
  const webhookTestDelivery = app.webhookIngressStoreRef !== undefined
    && app.webhookDeliveryStoreRef !== undefined
    ? createWebhookTestDeliveryService({
        ingressStore: app.webhookIngressStoreRef,
        deliveryStore: app.webhookDeliveryStoreRef,
        profiles: webhookProfiles,
      })
    : undefined;
  // D-201 Slice 10CC — composed whether or not `webhooks_enabled` is on. That
  // switch is for messages from the internet, and closes them below; a webhook
  // whose sender is in the owner's own network never needed it.
  const webhookProfileListener = webhookOutboxRuntime !== undefined
    && app.webhookIngressStoreRef !== undefined
    && app.webhookDeliveryStoreRef !== undefined
    ? createWebhookProfileListener({
        ingressStore: app.webhookIngressStoreRef,
        deliveryStore: app.webhookDeliveryStoreRef,
        profiles: webhookProfiles,
        isOutboxDispatcherStarted: webhookOutboxRuntime.isStarted,
        ...(app.serverState
          ? { isPaused: (): boolean => app.serverState!.isPaused() }
          : {}),
        isOwnNetworkIntakeOpen: async () => app.isVaultUnlocked()
          && await webhookExposed('lan'),
        isIntakeReachable: async () => webhooksEnabled
          && app.isVaultUnlocked()
          && webhookPublicBaseUrl() !== null
          && webhookPublicReachabilityEnabled()
          && webhookPublicListenerBound()
          && await webhookPublicExposureEnabled(),
        resolveCanonicalPublicUrl: ({ ingress }) =>
          webhookPublicReachabilityEnabled()
            ? webhookEndpointUrl(ingress.public_id)
            : null,
        onHandshakeReadinessProven: (ingressId) => {
          app.webhookIngressStoreRef!.confirmHandshakeReadiness(ingressId);
        },
        log: (level, message, metadata) => {
          const sink = level === 'error' ? console.error : console.warn;
          sink(`[webhook-profile] ${message}`, metadata);
        },
      })
    : undefined;

  const webhookRuntimeReadiness = async (
    ingress: import('@recued/contracts').WebhookIngressRecord,
    profile: import('@recued/contracts').WebhookProfileDescriptor,
  ) => {
    const endpointUrl = webhookEndpointUrl(ingress.public_id);
    const endpointTransportReady = endpointUrl !== null
      && BUILTIN_WEBHOOK_PROFILE_POLICIES.get(profile.profile_id)
        .endpointSupported(endpointUrl);
    // An unavailable exposure authority is a closed listener, never an
    // invitation to infer reachability from the URL alone.
    const webhookPublicExposed = await webhookPublicExposureEnabled();
    const publicListenerBound = webhookPublicListenerBound();
    const ownNetwork = webhookOwnNetworkSupported(profile, ingress.registration_mode)
      ? webhookOwnNetworkFacts()
      : null;
    let clockReady = true;
    if (profile.mechanism_kind === 'timestamped_hmac') {
      try {
        clockReady = webhookClockAuthority !== null
          && (await webhookClockAuthority.check()).healthy;
      } catch {
        clockReady = false;
      }
    }
    return {
      endpoint_url: endpointUrl,
      profile_runtime_available: webhookProfiles.get(profile.profile_id) !== null,
      // D-201 Slice 10AW (10AS finding 8) — under the kind its registration
      // reads it: a bot's connection is a notification connection.
      paired_connection_available: pairedConnectionStands(app.connectionStoreRef, ingress, profile),
      listener_available: webhookProfileListener !== undefined
        && (webhookOutboxRuntime?.isStarted() ?? false)
        && publicListenerBound,
      switched_on: webhooksEnabled,
      ...(ownNetwork !== null ? {
        own_network: {
          addresses: ownNetworkWebhookAddresses(ownNetwork, ingress.public_id),
          confirmed_stands: ingress.confirmed_endpoint_url === null
            || ownNetworkWebhookAddressStands(
              ownNetwork,
              ingress.public_id,
              ingress.confirmed_endpoint_url,
            ),
          listener_available: webhookProfileListener !== undefined
            && (webhookOutboxRuntime?.isStarted() ?? false)
            && ownNetwork.listener !== null,
          enabled: await webhookExposed('lan'),
          in_container: ownNetwork.in_container,
        },
      } : {}),
      public_reachability_enabled: webhookPublicReachabilityEnabled()
        && webhookPublicExposed,
      tls_ready: endpointTransportReady,
      clock_ready: clockReady,
      test_delivery_supported: ingress.environment === 'test'
        && (webhookTestDelivery?.supports(profile.profile_id) ?? false),
      vault_unlocked: app.isVaultUnlocked(),
      server_unpaused: !(app.serverState?.isPaused() ?? false),
    };
  };

  // D-201 Slice 8J — managed registration stays a separate trusted preset
  // registry from delivery admission. Generic composition does not select a
  // vendor, connection shape, endpoint lifecycle, or ownership rule itself.
  const webhookRegistrationRuntime = app.webhookIngressStoreRef
    && app.connectionStoreRef
    && app.keys
    ? createBuiltinWebhookRegistrationProfileRegistry({
        connectionStore: app.connectionStoreRef,
        ingressStore: app.webhookIngressStoreRef,
        connectionKeyProvider: app.keys.keyProvider('connection'),
      })
    : null;
  const webhookManagedRegistration = app.webhookIngressStoreRef
    && webhookRegistrationRuntime
    ? createWebhookManagedRegistrationService({
        store: app.webhookIngressStoreRef,
        adapters: webhookRegistrationRuntime,
        profilePolicies: BUILTIN_WEBHOOK_PROFILE_POLICIES,
        resolveCanonicalEndpoint: (ingress) =>
          webhookEndpointUrl(ingress.public_id),
        ownEndpointUrls: (ingress) => webhookOwnEndpointUrls(ingress.public_id),
      })
    : undefined;
  // D-201 Slice 10Z (10V findings 8 and 9) — a create that may still land is
  // looked for until it no longer could, and a stray endpoint it leaves is
  // removed when it lands, whatever the owner did meanwhile.
  const webhookUnsettledCreateSweep = webhookManagedRegistration
    ? createWebhookUnsettledCreateSweepRuntime({
        service: webhookManagedRegistration,
        canRun: () => app.isVaultUnlocked()
          && !(app.serverState?.isPaused() ?? false)
          && execution.executeDeps.isDraining?.() !== true,
        log: (message, error) => { console.warn(`[webhook-registration] ${message}`, error); },
        // D-201 Slice 10AN (the owner's call, 2026-11-20) — and a webhook whose
        // secret Recued sets, its messages refused, is set again with it.
        ...(app.webhookDeliveryStoreRef !== undefined
          ? {
              // D-201 Slice 10AR (10AM finding 29) — `canRun` read before each
              // webhook, as the sweep is.
              afterSweep: ({ isStopping, canRun }) => setRefusedSecretsAgain({
                ingresses: app.webhookIngressStoreRef!,
                deliveries: app.webhookDeliveryStoreRef!,
                service: webhookManagedRegistration,
                isStopping,
                canRun,
                log: (message, error) => { console.warn(`[webhook-registration] ${message}`, error); },
              }),
            }
          : {}),
      })
    : undefined;
  const webhookProfileCapabilities = Object.freeze(webhookProfiles.list().map((adapter) => {
    const descriptor = webhookProfile(adapter.profile_id);
    if (!descriptor) {
      throw new Error(`webhook profile capability: unknown profile '${adapter.profile_id}'`);
    }
    // D-201 Slice 10C — the projection carries the event catalog too.
    return webhookProfileRuntimeCapability(
      descriptor,
      webhookRegistrationRuntime !== null
        && webhookRegistrationRuntime.get(adapter.profile_id) !== null,
    );
  }));

  // D-152 § A.16 — load the webclient bundle from disk (the production wiring
  // the substrate deferred). The release tarball extracts to
  // `<data-volume>/webclient/` (a CAS-root sibling, same convention as the
  // messenger media scratch dir above); `RECUED_WEBCLIENT_DIR` overrides for
  // non-standard layouts; and in a SOURCE CHECKOUT `apps/webclient/build` is
  // picked up automatically (`resolveServedWebclientBundleDir`) so a dev serve
  // needs no env var. Serving is grid-gated per listener — R26.2 Delta 3 made
  // `/webclient` a first-class path role (`resolution.webclient`, LAN-on /
  // public-off by default), so this is no longer the D-152 LAN-only carve-out;
  // public serving is an owner opt-in on the exposure grid. Outcomes:
  //   - no dir / no manifest → `null`, mount stays dormant (the common case:
  //     the webclient is primarily served from app.recued.com).
  //   - manifest present-but-untrusted (unreadable / malformed / wrong shape),
  //     OR sha / one-to-one drift → logged `webclient_bundle_unverified`,
  //     mount stays dormant (a tampered or partial bundle never serves).
  //   - verified bundle → passed to `createServerHandlerSet`.
  // We verify HERE with the same contract validator the handler factory uses,
  // rather than letting the factory throw mid-construction: a bad bundle is
  // dropped BEFORE the call, so `createServerHandlerSet` runs exactly once on
  // every path. The loader already re-hashed each file from disk into its
  // `sha256` slot, so this `verifyWebclientBundle` pass compares real bytes
  // against the shipped manifest.
  const webclientBundleDir = resolveServedWebclientBundleDir(
    app.cacheBlobs?.root,
    process.env.RECUED_WEBCLIENT_DIR,
  );
  let webclientBundle: { files: ReadonlyArray<WebclientBundleFile> } | undefined;
  if (webclientBundleDir) {
    try {
      const loaded = await loadWebclientBundleFromDisk(webclientBundleDir);
      if (loaded) {
        const verified = verifyWebclientBundle(loaded.manifest, loaded.files);
        if (verified.ok) {
          webclientBundle = { files: loaded.files };
        } else {
          console.warn(
            `[webclient] webclient_bundle_unverified: ${verified.issues
              .map((i) => i.code)
              .join(',')} (dir=${webclientBundleDir}) — not mounting /webclient`,
          );
        }
      }
    } catch (err) {
      // Present-but-untrusted manifest (unreadable / malformed / wrong shape) —
      // distinct from "absent" (→ null above). Warn loudly, stay dormant.
      if (err instanceof WebclientBundleLoadError) {
        console.warn(
          `[webclient] webclient_bundle_unverified: ${err.reason} (dir=${webclientBundleDir}) — not mounting /webclient`,
        );
      } else {
        throw err;
      }
    }
  }

  let mailFollowUpsRunning = true;
  // D-410 slice 12a — the AI automation, composed below: D-408 asks it whether it holds a watch (ruling 29).
  let automationForWatches: {
    holdsWatch(watch: import('@recued/contracts').MailFollowUp): boolean;
    followerOf(mailbox_slug: string): { readonly name: string } | undefined;
    sentByAutomation(reconciliation_id: string | undefined): boolean;
  } | undefined;
  const replyWatchTaskRead = (id: string): import('../mail-follow-up-task-read.js').MailFollowUpTaskRead => {
    const deps = app.workEntityCrudDepsRef.current;
    if (!deps) throw new RpcError('unavailable', 'Tasks are unavailable.', 503);
    const entity = deps.resolver.readEntity('task', id);
    const source = entity ? deps.store.getSource(entity.source_id) : null;
    const [source_freshness] = entity ? deps.resolver.sourceFreshness('task', { source_id: entity.source_id }) ?? [] : [];
    return { entity, source, ...(source_freshness ? { source_freshness } : {}) };
  };
  const mailReadGrants = app.contractStoreRef && createGatedReadGrantResolver(app.contractStoreRef);
  // D-423 — the contract page's line about emails that bring sign-in codes and password links: over the mailboxes kept
  // here, for a contract that lets its app read them, or read a Gmail account live.
  const signInMail = mailReadGrants && execution.contractDefinitionStore ? createSignInMailPage({
    contract: (id) => execution.contractDefinitionStore!.get(id),
    mayReadMail: (id) => {
      const grants = mailReadGrants.resolveForContract(id);
      return grants.isCollectionReadGranted('mail') || GMAIL_LIVE_READS.some((op) => grants.isVerbOpGranted(op));
    },
    mailboxes: () => collection.collectionRegistry.list().filter(({ platform }) => platform === 'mail'),
  }) : undefined;
  const mayReadMail = () => {
    if (!app.isVaultUnlocked?.() || app.serverState?.isPaused() || process.env.RECUED_AUTOMATION_MAIL_DRAFTS === '0') return false;
    const grants = mailReadGrants?.resolveForSource({ channel: 'chat', actor: 'user_self',
      chat_session_id: 'automation-reply', user_id: storage.serverInstanceId });
    return !!grants?.isVerbOpGranted('core.mail.get') && grants.isCollectionReadGranted('mail');
  };
  const mailFollowUpService = storage.mailFollowUpStore && preapproval?.handlers.drafts && storage.preapprovalStorage && collection.mailStack
    ? createMailFollowUpService({
      store: storage.mailFollowUpStore,
      privateDraftAllowed: (id, _mailbox, operation) => {
        const owner = app.clientTokensRef?.get(id);
        // A rehearsal only examines the indexed thread. Starting a watch
        // and preparing its draft both require activation to remain enabled.
        return owner?.client_kind === 'webclient' && owner.revoked_at === null && mayReadMail()
          && (operation === 'preview' ? process.env.RECUED_AUTOMATION_PREVIEW !== '0'
            : process.env.RECUED_AUTOMATION_ACTIVATE !== '0');
      },
      automationHolds: (watch) => automationForWatches?.holdsWatch(watch) ?? false,
      automationFor: (slug) => automationForWatches?.followerOf(slug),
      automationSent: (row) => automationForWatches?.sentByAutomation(
        typeof row.hot_fields.reconciliation_id === 'string' ? row.hot_fields.reconciliation_id : undefined) ?? false,
      ...(storage.workEntityStoreRef ? { tasks: { read: async (id: string) => replyWatchTaskRead(id), current: replyWatchTaskRead,
        create: createMailFollowUpTaskWriter(() => app.workEntityCrudDepsRef.current) } } : {}),
      mailbox: slug => collection.collectionRegistry.get('mail', slug) as MailCollection | undefined,
      incarnation: slug => collection.mailStack!.instances?.getIncarnation?.('mail', slug) ?? null,
      canRun: () => mailFollowUpsRunning && (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      readReplacement: createMailReplacementSourceReader({
        mailbox: slug => collection.collectionRegistry.get('mail', slug) as MailCollection | undefined,
        incarnation: slug => collection.mailStack!.instances.getIncarnation?.('mail', slug) ?? null,
        attachments: ref => getMailMessageAttachments({ registry: collection.collectionRegistry, annotations: app.annotationStoreRef,
          blobs: app.cacheBlobs, getIncarnation: slug => collection.mailStack!.instances.getIncarnation?.('mail', slug) ?? null },
          { slug: ref.slug, record_id: ref.record_id, expected_incarnation: ref.incarnation }),
        assertAttachments: (ref, items) => {
          const record = collection.collectionRegistry.get('mail', ref.slug)?.get(ref.record_id);
          const links = record && createMailAttachmentReader(collection.collectionRegistry, app.annotationStoreRef,
            legacyAttachmentsAmbiguousIn(collection.collectionRegistry))(record, ref.slug);
          const files = collection.collectionRegistry.get('file', 'received') as import('../collections/file/inbound-file-collection.js').InboundFileCollection | undefined;
          if (!links || links.warnings.length || links.truncated || links.attachments.length !== items.length
            || items.some(item => !links.attachments.some(link => link.file_ref === item.file_id && link.content_hash === item.content_hash && link.available)
              || files?.get(item.file_id)?.blob_hash !== item.content_hash || files?.attachmentLifecycle?.selection(item.file_id).selection_revision !== item.selection_revision))
            throw new RpcError('resource_changed', 'The original attachments changed. Refresh Mail before preparing a replacement.', 409);
        },
      }),
      createDraft: (input, tokenId, current) => {
        const tokens = preapproval.handlers.clientTokens, token = tokens.get(tokenId);
        const origin = requirePreapprovalOwner({ client_kind: 'webclient', client_token_id: tokenId,
          instance_id: token?.metadata?.instance_id } as import('../ws-server.js').WsClient, tokens, storage.serverInstanceId).origin;
        const principal = preapproval.handlers.drafts!.principal(origin, 'create');
        return storage.preapprovalStorage!.drafts.create(input, { ...principal, validate() { current(); principal.validate(); } });
      },
    }) : undefined;
  const mailFollowUpSend = mailFollowUpService && storage.mailFollowUpSendStore && preapproval ? createMailFollowUpSendService({
    store: storage.mailFollowUpSendStore, watches: mailFollowUpService,
    mailbox: slug => collection.collectionRegistry.get('mail', slug) as MailCollection | undefined,
    incarnation: slug => collection.mailStack!.instances?.getIncarnation?.('mail', slug) ?? null,
    validateOwner: tokenId => {
      const token = preapproval.handlers.clientTokens.get(tokenId);
      requirePreapprovalOwner({ client_kind: 'webclient', client_token_id: tokenId, instance_id: token?.metadata?.instance_id } as import('../ws-server.js').WsClient,
        preapproval.handlers.clientTokens, storage.serverInstanceId);
    },
    runStatus: async id => (await storage.auditLog?.get(id))?.commit_status,
    canRun: () => mailFollowUpsRunning && (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
  }) : undefined;
  execution.executeDeps.mailFollowUpSend = mailFollowUpSend;
  const mailFollowUpRuntime = mailFollowUpService ? createMailFollowUpRuntime({ sweep: async () => { await mailFollowUpSend?.sweep(); await mailFollowUpService.sweep(); } }) : undefined;
  const mailFollowUpAlerts = mailFollowUpService && storage.db && storage.auditLog && execution.notificationBlock && preapproval
    ? createMailFollowUpAlertRuntime({ store: createMailFollowUpAlertStore(storage.db), service: mailFollowUpService,
      auditLog: storage.auditLog, notifier: execution.notificationBlock,
      canRun: () => mailFollowUpsRunning && (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      isQuiet: at => shouldSuppressForQuietHours({ policy: storage.quietHoursStore?.read() ?? defaultQuietHoursPolicy(), instant: at,
        timeZone: resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone) }),
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root'),
      validateDraft: async watch => {
        const stored = await storage.mailFollowUpStore!.get(watch.id);
        if (!stored || stored.watch.revision !== watch.revision || stored.watch.draft_id !== watch.draft_id)
          throw new Error('The reply watch changed.');
        const token = preapproval.handlers.clientTokens.get(stored.owner_token_id);
        const origin = requirePreapprovalOwner({ client_kind: 'webclient', client_token_id: stored.owner_token_id,
          instance_id: token?.metadata?.instance_id } as import('../ws-server.js').WsClient, preapproval.handlers.clientTokens, storage.serverInstanceId).origin;
        const principal = preapproval.handlers.drafts!.principal(origin, 'get');
        await storage.preapprovalStorage!.drafts.get({ draft_id: watch.draft_id }, principal);
        return () => principal.validate();
      },
      update: (message, activityId, hash) => { storage.eventBus?.emit({ kind: 'notification.notify',
        title: message.title, text: message.text, activity_id: activityId, link_url: hash, replace_existing: true }); },
    }) : undefined;
  const mailReplyAlerts = mailFollowUpService && storage.db && storage.auditLog && execution.notificationBlock && preapproval
    ? createMailFollowUpReplyAlertRuntime({ store: createMailFollowUpReplyAlertStore(storage.db), service: mailFollowUpService,
      auditLog: storage.auditLog, notifier: execution.notificationBlock, threadHeld: aiAutomationHolds,
      canRun: () => mailFollowUpsRunning && (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      isQuiet: at => shouldSuppressForQuietHours({ policy: storage.quietHoursStore?.read() ?? defaultQuietHoursPolicy(), instant: at,
        timeZone: resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone) }),
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root'),
      validateOwner: async watch => {
        const stored = await storage.mailFollowUpStore!.get(watch.id);
        if (!stored || stored.watch.revision !== watch.revision) throw new Error('The reply watch changed.');
        const tokenId = stored.reply_notification_owner_token_id ?? stored.owner_token_id;
        const current = () => {
          const token = preapproval.handlers.clientTokens.get(tokenId);
          requirePreapprovalOwner({ client_kind: 'webclient', client_token_id: tokenId,
            instance_id: token?.metadata?.instance_id } as import('../ws-server.js').WsClient, preapproval.handlers.clientTokens, storage.serverInstanceId);
        };
        current(); return current;
      },
      update: (body, activityId, hash) => { storage.eventBus?.emit({ kind: 'notification.notify', title: body.title,
        text: body.text, activity_id: activityId, link_url: hash, replace_existing: true }); },
    }) : undefined;
  const savedDataViewStore = createSavedDataViewStore(storage.db, {
    ...(storage.workEntityStoreRef && execution.notificationBlock && storage.auditLog
      ? { readTasks: createSavedTaskViewReader(storage.workEntityStoreRef) } : {}),
    ...(execution.notificationBlock && storage.auditLog
      ? { readRecords: createSavedRecordsViewReader(storage.recordsStore) } : {}),
  });
  // D-289 — hand it to the pack install/uninstall deps, which composed a stage
  // earlier and hold a getter over this. Published HERE because this is where
  // the store can first exist: its alert runtime needs the notification block.
  // ⛔ Before the listeners start, so a pack installed by the very first
  // request already has somewhere to put its views.
  rpc.publishSavedDataViewStore(savedDataViewStore);
  const savedDataViewAlerts = execution.notificationBlock && storage.auditLog
    ? createSavedDataViewAlertRuntime({ store: savedDataViewStore.alerts, auditLog: storage.auditLog,
      notifier: execution.notificationBlock,
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root'),
      // D-188 — held while the owner's pause holds.
      ...(app.serverState !== undefined ? { isPaused: () => app.serverState!.isPaused() } : {}),
    }) : undefined;
  const customerWatches = storage.db && app.crmRecordMirrorStoreRef && app.enrichmentStoreRef
    && app.contactEngagementsResolveDepsRef && app.connectionStoreRef
    ? createCustomerDecisionWatch({
        db: storage.db, records: storage.recordsStore, mirror: app.crmRecordMirrorStoreRef, enrichment: app.enrichmentStoreRef,
        accountRevision: (name, vendor) => {
          const connection = app.connectionStoreRef!.get('api', name);
          return connection && connectionVendorOf(connection) === vendor
            ? connectionRevision(connectionIdentity(connection, app.connectionStoreRef!.getAuthSourceId?.('api', name))) : undefined;
        },
        paused: () => app.serverState?.isPaused() ?? false,
      }) : undefined;
  // The owner worklist and unattended alerts read the same passive inventory.
  // No broker, OAuth refresh or provider request is needed by either reader.
  const authenticationRepairSnapshot = storage.db && app.connectionStoreRef ? createAuthenticationRepairSnapshot({
    connections: () => app.connectionStoreRef!.list(),
    decode: row => decodeAuthFromStorage(row.auth_ciphertext, row, app.keys?.keyProvider('connection')),
    instances: () => createInstanceStore({ db: storage.db! }).list(),
    health: (platform, slug) => collection.collectionRegistry.get(platform, slug)?.health(),
    ...(app.managedOAuth?.collectionProfileSignature ? { brokerProfileSignature: app.managedOAuth.collectionProfileSignature } : {}),
    ...(storage.workEntityStoreRef ? { sources: () => storage.workEntityStoreRef!.listSources('file') } : {}),
    ...(app.fileSourceSyncStateRef ? { fileState: id => app.fileSourceSyncStateRef!.get(id) } : {}),
    ...(collection.oauthAppConfigDeps ? { apps: () => collection.oauthAppConfigDeps!.store.listApps() } : {}),
    ...(app.oauthAppConnectionUses ? { connectionUses: app.oauthAppConnectionUses } : {}),
  }) : undefined;
  const authenticationAlertStore = storage.db ? createAuthenticationAlertStore(storage.db) : undefined;
  const authenticationAccess = storage.db && app.connectionStoreRef && authenticationRepairSnapshot
    ? createAuthenticationAccessVerification({ db: storage.db, inventory: async () => (await authenticationRepairSnapshot()).worklist,
      prepare: createAuthenticationAccessChecks({ store: app.connectionStoreRef, instances: createInstanceStore({ db: storage.db }),
        source: id => storage.workEntityStoreRef?.getSource(id) ?? undefined,
        ...(app.keys ? { key: app.keys.keyProvider('connection') } : {}),
        ...(app.managedOAuth ? { broker: app.managedOAuth } : {}),
        ...(collection.collectionAuthentication ? { collections: collection.collectionAuthentication } : {}) }) }) : undefined;
  const authenticationAlerts = authenticationRepairSnapshot && authenticationAlertStore && execution.notificationBlock && storage.auditLog
    ? createAuthenticationAlertRuntime({ store: authenticationAlertStore, read: authenticationRepairSnapshot,
      auditLog: storage.auditLog, notifier: execution.notificationBlock,
      ...(mailboxSyncWatch ? { mailboxWatchOwnsNotice: notice => watchCoversAuthenticationNotice(mailboxSyncWatch, notice) } : {}),
      canRun: () => (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root') }) : undefined;
  const promptSchedules = app.chatOrchestratorRef?.promptSchedules;
  if (promptSchedules && calendarStack) {
    const calendarReader = createCalendarReminderReader(calendarStack, { includeEnd: true });
    promptSchedules.setCalendarReader({
      saved: calendarReader.saved,
      verify: (ref, active) => calendarReader.verify(ref, () =>
        (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false) && (active?.() ?? true)),
    });
  }
  const deliveryExpectations = app.webhookDeliveryStoreRef?.deliveryExpectations;
  const webhookExpectationAlerts = deliveryExpectations && storage.auditLog && execution.notificationBlock
    ? createWebhookDeliveryExpectationAlerts({ store: deliveryExpectations, auditLog: storage.auditLog, notifier: execution.notificationBlock,
      canRun: () => (!lifecycle || lifecycle.machine.state === 'running')
        && (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      isQuiet: at => shouldSuppressForQuietHours({ policy: storage.quietHoursStore?.read() ?? defaultQuietHoursPolicy(), instant: at,
        timeZone: resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone) }),
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root') }) : undefined;
  const promptScheduleAlerts = storage.db && promptSchedules && execution.notificationBlock && storage.auditLog
    ? createPromptScheduleAlertRuntime({ db: storage.db, schedules: promptSchedules,
      auditLog: storage.auditLog, notifier: execution.notificationBlock, events: storage.eventBus,
      canRun: () => (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      isQuiet: at => shouldSuppressForQuietHours({ policy: storage.quietHoursStore?.read() ?? defaultQuietHoursPolicy(), instant: at,
        timeZone: resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone) }),
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root') }) : undefined;
  /** A scheduled run's answer, from its conversation: what its notice sends, and (D-340 slice 4) what
   *  a stream carries of its AI suggestions. */
  const readScheduledAnswer = async (session_id: string, message_id: string) => {
    const page = await app.chatStoreRef!.listMessagePage(session_id, 1, undefined, { around_message_id: message_id });
    return page.messages.find(message => message.id === message_id);
  };
  // D-338 slice 2 — a schedule that notifies when it is done sends its answer; the Agenda's
  // suggestions only on a day the Agenda itself went.
  const promptScheduleDone = storage.db && promptSchedules && execution.notificationBlock && storage.auditLog && app.chatStoreRef
    ? createPromptScheduleDoneRuntime({ db: storage.db, schedules: promptSchedules, readAnswer: readScheduledAnswer,
      auditLog: storage.auditLog, notifier: execution.notificationBlock, events: storage.eventBus,
      canRun: () => (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      isQuiet: at => shouldSuppressForQuietHours({ policy: storage.quietHoursStore?.read() ?? defaultQuietHoursPolicy(), instant: at,
        timeZone: resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone) }),
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root'),
      ...(collection.scheduledSituations ? { gate: collection.scheduledSituations.agendaDoneGate } : {}) }) : undefined;
  // D-340 slice 4 — the streams carry their AI suggestions: they read a run's answer as its notice
  // does, and "Talk it over" links to its conversation by the server's public address.
  if (promptSchedules && app.chatStoreRef) collection.scheduledSituations?.bindSuggestionAnswers({ readAnswer: readScheduledAnswer,
    publicBaseUrl: () => storage.publicAddress.baseUrl('root') });

  // D-174 #22 + slice 1 — built ONCE, used TWICE: the `work_entity.{upsert,
  // delete}` pair-RPC below and the Tier-1 `work.create` chat tool both
  // dispatch through this object.
  //
  // ⛔ HOISTED RATHER THAN BUILT TWICE ON PURPOSE. Re-deriving it for the chat
  // path would mint a SECOND `createWorkEntityResolver` over the same store —
  // two readers with independently-cached freshness, and a chat create landing
  // through a different instance than the click that the owner can see. One
  // object keeps the warehouse events, the enrichment cascade and the audit
  // trail identical whichever surface asked.
  const fileAttachmentLifecycle = collection.inboundFileCollection?.attachmentLifecycle;
  const workEntityFilesDeps = storage.db && storage.workEntityStoreRef && app.annotationDeps && fileAttachmentLifecycle
    ? { db: storage.db, store: storage.workEntityStoreRef, links: app.annotationDeps.store, files: fileAttachmentLifecycle }
    : undefined;
  const projectFiles = workEntityFilesDeps && createProjectFiles(workEntityFilesDeps);
  const noteFiles = workEntityFilesDeps && createNoteFiles(workEntityFilesDeps);
  const fileDownloadLinks = storage.db && app.cacheBlobs && receptionPortDeps && receptionRpcDeps
    ? createFileDownloadLinks({
        db: storage.db,
        blobs: app.cacheBlobs,
        getFiles: () => {
          const files = collection.collectionRegistry.get('file', 'received') as
            import('../collections/file/inbound-file-collection.js').InboundFileCollection | undefined;
          return files?.attachmentLifecycle;
        },
        getPepper: receptionPortDeps.getPepper,
        getShareBaseUrl: receptionRpcDeps.getShareBaseUrl,
        now: receptionPortDeps.now,
        auditLog: receptionRpcDeps.auditLog,
        ...(collection.mailStack ? { recipientMailer: {
          senderIdentity: (slug: string) => {
            const instance = collection.mailStack?.instances.get('mail', slug);
            const mailbox = mailOf(slug);
            const incarnation = incarnationOf(slug);
            if (!instance || instance.auth_state === 'expired' || instance.auth_state === 'unauthorized'
              || !mailbox?.sendCapable || !incarnation) return null;
            return JSON.stringify([incarnation, instance.adapter_type, mailbox.accountEmail]);
          },
          sendCode: async (recipient, code, beforeDispatch) => {
            const mailbox = mailOf(recipient.sender);
            if (!mailbox) throw new Error('The download code mailbox is unavailable.');
            await withRunAbortContext({ unattended_mail: true }, () => mailbox.send({
              to: [recipient.email],
              subject: 'Your Recued download code',
              body_text: `Your verification code is ${code}. It expires within ${RECIPIENT_CODE_MINUTES} minutes.`,
              before_dispatch: () => {
                if (mailOf(recipient.sender) !== mailbox) throw new Error('The download code mailbox changed.');
                beforeDispatch();
              },
              self_addressed: true, redact_audit_recipients: true, verification_code: true,
            }));
          },
        } } : {}),
        ...(storage.workEntityStoreRef && noteFiles ? {
          notes: { read: storage.workEntityStoreRef.readNote, listFiles: noteFiles.list },
        } : {}),
      })
    : undefined;
  const projectConversations = storage.db && storage.workEntityStoreRef && collection.mailStack
    ? createProjectConversations({ db: storage.db, work: storage.workEntityStoreRef, getCollection: mailOf, getIncarnation: incarnationOf })
    : undefined;
  const [taskTimeCatalog, invoiceBookCatalog] = storage.db
    ? await Promise.all([recordsCatalogSlug(BILLABLE_HOURS_OWNER), recordsCatalogSlug(INVOICE_BOOK_OWNER)])
    : [];
  const invoiceHours = storage.db && taskTimeCatalog && invoiceBookCatalog ? createInvoiceHoursReview({
    db: storage.db, records: storage.recordsStore,
    manifest: owner => execution.executorConfig.manifests.get(owner.pack_slug === INVOICE_BOOK_OWNER.pack_slug ? invoiceBookCatalog : taskTimeCatalog),
    ...(storage.workEntityStoreRef ? { work: storage.workEntityStoreRef } : {}),
  }) : undefined;
  const expenseClaims = storage.db && app.keys && storage.recordsStore ? createExpenseClaims({
    db: storage.db, records: storage.recordsStore,
    codec: createPreapprovalCodec(app.keys.keyProvider('vault'), 'Unlock Recued to manage reimbursements.'),
    ...(app.cacheBlobs ? { receipt: async (record_id: string, maxBytes: number) => {
      const { blob_hash, filename, mime_type, size_bytes } = await handleFileRead({
        registry: collection.collectionRegistry, blobs: app.cacheBlobs!, auditLog: storage.auditLog,
      }, { record_id }, undefined, { maxBytes });
      return { record_id, blob_hash, filename, mime_type, size_bytes };
    } } : {}),
  }) : undefined;
  const retainers = storage.db ? createBillableRetainers({
    db: storage.db, records: storage.recordsStore,
    timeZone: () => resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone),
  }) : undefined;
  const taskTime = storage.db && storage.workEntityStoreRef && taskTimeCatalog ? createTaskTimeTracking({
    db: storage.db, work: storage.workEntityStoreRef, records: storage.recordsStore,
    manifest: () => execution.executorConfig.manifests.get(taskTimeCatalog),
  }) : undefined;
  const invoiceSource = verifiedInvoiceBook(storage.recordsStore,
    () => invoiceBookCatalog ? execution.executorConfig.manifests.get(invoiceBookCatalog) : undefined,
    {
      userId: storage.serverInstanceId,
      enabled: () => !!app.isVaultUnlocked?.() && !app.serverState?.isPaused()
        && process.env.RECUED_AUTOMATION_MONITORS !== '0' && process.env.RECUED_AUTOMATION_INVOICES !== '0',
      gate: execution.executeDeps.opAdmissionGate,
      scan: execution.executeDeps.contractScan,
    });
  const invoiceClaims = storage.db && createInvoiceClaims(storage.db,invoiceSource,slug => {
    const instance = collection.mailStack?.instances.get('mail',slug), box = mailOf(slug), id = incarnationOf(slug);
    if (!id || !box?.sendCapable || !instance || ['expired','unauthorized'].includes(instance.auth_state ?? '')) return;
    return JSON.stringify([id,instance.adapter_type,box.accountEmail]);
  }, () => process.env.RECUED_AUTOMATION_ACTIVATE !== '0' && process.env.RECUED_AUTOMATION_INVOICE_MAIL !== '0' && mayReadMail(), () => {
    const gate=execution.executeDeps.opAdmissionGate;
    const source={channel:'chat',actor:'user_self',chat_session_id:'automation-invoices',user_id:storage.serverInstanceId} as const;
    return !!gate && !gate.isFrozenByPause(source) && gate.isOpGranted(source,'core.mail.send');
  });
  const protectedTime = storage.db && createProtectedTime(storage.db,calendarStack ? calendarInterval(calendarStack) : undefined);
  const invoiceChecks = invoiceClaims && createInvoiceMonitor(invoiceSource,invoiceClaims);
  const taskSourceConnections = app.connectionStoreRef;
  const ownerTokens = app.clientTokensRef;
  if (storage.db && app.keys && storage.workEntityStoreRef && ownerTokens && app.contractStoreRef) {
    const reads = createGatedReadGrantResolver(app.contractStoreRef);
    const sync = app.workEntitySourceSyncStateRef;
    const growthDb = storage.db;
    execution.executeDeps.automationRequests = createAutomationRequests({
      github: createGithubConversations({
        db: growthDb, workspace: storage.serverInstanceId, key: app.keys.keyProvider('chat'),
        installed: githubInstalled(app.contractStoreRef,execution.executeDeps.recipeStore),
      }),
      growth: createGrowth({
        db: growthDb, workspace: storage.serverInstanceId, key: app.keys.keyProvider('chat'),
        ...growthPack(app.contractStoreRef,execution.executeDeps.recipeStore),
        companySearch:companyProvider(app.contractStoreRef,app.connectionStoreRef,execution.executeDeps),
        deskContracts:()=>execution.contractDefinitionStore
          ? deskContracts(execution.contractDefinitionStore,Date.now()) : [],
        ...(storage.publicEndpointRegistryStoreRef && storage.intakeFormSubmissionStoreRef &&
          {reception:growthReception(growthDb,storage.publicEndpointRegistryStoreRef)}),
        available: () => !!app.isVaultUnlocked?.() && !app.serverState?.isPaused()
          && process.env.RECUED_AUTOMATION_PREVIEW !== '0',
        activate: () => process.env.RECUED_AUTOMATION_ACTIVATE !== '0',
        reads: () => reads.resolveForSource({ channel:'chat', actor:'user_self',
          chat_session_id:'automation-growth', user_id:storage.serverInstanceId }).isVerbOpGranted('core.http.get'),
        ai: (model,scheduled) => !!app.privateAiCall && !isAiPaused(growthDb,Date.now())
          && !app.llmManager?.isScheduleCutoff() && (!scheduled || model === 'free_pool' || isByokAllowedForBackground(growthDb)),
        // A draft takes a slow model 30 to 45 seconds and sorting up to 85. One that is cut off holds the day's AI. A run has 180, or 240 with sorting.
        generate: (input,authorize,manifest) => app.privateAiCall!(manifest,input,{
          timeout_ms: 120_000, before_provider_call: authorize,
        }),
      }),
      monitors: {
        work: storage.workEntityStoreRef,
        ...(invoiceChecks && {invoices:invoiceChecks}),
        ...(mailFollowUpService && {replies:{allowed:mayReadMail,read:mailFollowUpService.reportWatch}}),
        ...(protectedTime && {protection:protectedTime}),
        ...(calendarStack && { meeting:readMeeting(calendarStack,storage.workEntityStoreRef) }),
        allowed: kind => {
          if (!app.isVaultUnlocked?.() || app.serverState?.isPaused() || process.env.RECUED_AUTOMATION_MONITORS === '0') return false;
          const grants = reads.resolveForSource({ channel:'chat',actor:'user_self',
            chat_session_id:'automation-monitor',user_id:storage.serverInstanceId });
          if (kind === 'protection') return !!calendarStack && process.env.RECUED_AUTOMATION_PROTECTION !== '0'
            && grants.isCollectionReadGranted('calendar') && grants.isVerbOpGranted('core.data.calendar.list');
          if (kind === 'invoices') return !!invoiceChecks?.available();
          if (!grants.isVerbOpGranted('core.work-entity.read')) return false;
          if (kind === 'meeting') return !!calendarStack && grants.isCollectionReadGranted('note')
            && grants.isCollectionReadGranted('calendar') && grants.isVerbOpGranted('core.data.calendar.list');
          if (kind === 'project') return grants.isCollectionReadGranted('project') && grants.isCollectionReadGranted('task');
          return grants.isCollectionReadGranted('commitment');
        },
      },
      suggestions: () => process.env.RECUED_AUTOMATION_SUGGESTIONS !== '0',
      ...(mailFollowUpService ? { reply: mailFollowUpService, mayReadMail } : {}),
      db: storage.db, workspace: storage.serverInstanceId, key: app.keys.keyProvider('chat'),
      work: storage.workEntityStoreRef,
      zone: () => resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone),
      owner: client => { requirePreapprovalOwner(client, ownerTokens, storage.serverInstanceId); },
      mayRead: () => {
        if (!app.isVaultUnlocked?.() || app.serverState?.isPaused()) return false;
        const grants = reads.resolveForSource({ channel: 'chat', actor: 'user_self',
          chat_session_id: 'automation-private-check', user_id: storage.serverInstanceId });
        return grants.isCollectionReadGranted('task') && grants.isVerbOpGranted('core.work-entity.read');
      },
      allow: operation => {
        if (operation === 'connected') return process.env.RECUED_AUTOMATION_CONNECTED === '1';
        if (operation === 'preview') return process.env.RECUED_AUTOMATION_PREVIEW !== '0';
        if (operation === 'activate') return process.env.RECUED_AUTOMATION_ACTIVATE !== '0';
        return process.env.RECUED_AUTOMATION_TASKS !== '0';
      },
      recipe: id => execution.executeDeps.recipeStore.get(id),
      ...(rpc.autoRunDeps && { recipeTimers: rpc.autoRunDeps.settingsStore }),
      ...(sync && taskSourceConnections && process.env.RECUED_AUTOMATION_CONNECTED === '1' ? {
        connected: { sync, reads: app.getWorkEntityTargetedReadDeps, account: (name, vendor) => {
          const row = taskSourceConnections.get('api', name);
          return row && connectionVendorOf(row) === vendor
            ? connectionRevision(connectionIdentity(row, taskSourceConnections.getAuthSourceId?.('api', name))) : undefined;
        } },
      } : {}),
    });
  }
  const taskPendingTitleReview = storage.db && storage.workEntityStoreRef && taskSourceConnections && collection.workEntityDispatchers
    ? createTaskPendingTitleReview({
        db: storage.db,
        store: storage.workEntityStoreRef,
        targetedReads: app.getWorkEntityTargetedReadDeps,
        connectionRevision: name => connectionRevision(connectionIdentity(taskSourceConnections.get('api', name),
          taskSourceConnections.getAuthSourceId?.('api', name))),
        taskDispatchActive: id => app.workEntityWriteExecutorRef.current?.isTaskDispatchActive?.(id) === true,
        publish: collection.workEntityDispatchers.taskSourceVersionAccepted,
      }) : undefined;
  const workEntityCrudDepsShared =
    storage.workEntityStoreRef && collection.workEntityDispatchers
      ? {
          store: storage.workEntityStoreRef,
          ...(projectFiles ? { projectFiles } : {}),
          ...(projectConversations ? { projectConversations } : {}),
          ...(storage.db ? { projectWorkHold: createProjectWorkHold({
            db: storage.db, work: storage.workEntityStoreRef, reminders: createReminderStore(storage.db),
            ...(storage.browserReminders ? { retireQueued: storage.browserReminders.retireQueued } : {}),
          }) } : {}),
          ...(taskUpdates ? { taskUpdates } : {}),
          ...(noteFiles ? { noteFiles } : {}),
          ...(fileDownloadLinks?.noteSharingAvailable ? { noteShares: fileDownloadLinks } : {}),
          ...(receptionPortDeps?.procedureAcknowledgments ? { procedureAcknowledgments: receptionPortDeps.procedureAcknowledgments } : {}),
          ...(storage.db ? { taskCompletionEvidence: createTaskCompletionEvidence({
            db: storage.db, store: storage.workEntityStoreRef,
            ...(fileAttachmentLifecycle ? { files: fileAttachmentLifecycle } : {}),
          }) } : {}),
          ...(taskHandoffs ? { taskHandoffs } : {}),
          ...(taskPendingTitleReview ? { taskPendingTitleReview } : {}),
          ...(taskTime ? { taskTime } : {}),
          ...(storage.db ? { taskDateBatches: createTaskDateBatches({
            db: storage.db, store: storage.workEntityStoreRef, publish: collection.workEntityDispatchers.ownerTaskWritten,
          }) } : {}),
          ...(receptionPortDeps?.bookingIntake ? { bookingIntake: receptionPortDeps.bookingIntake.view } : {}),
          ...(storage.db ? { refundCredits: createRefundCreditsService({
            db: storage.db, work: storage.workEntityStoreRef, records: storage.recordsStore,
          }) } : {}),
          // D-410 slice 4b — a work record an AI automation's turn makes goes into the ledger of what runs nobody
          // watched made, so a run it starts can name the automation (`stampAiAutomationCreate`).
          runRecordLedger: storage.runRecordLedgerStore,
          // The owner's zone, for the Tasks filter's reading of a date-only due.
          timeZone: (): string => resolveServerTimeZone(
            storage.serverTimeZoneStore?.read(),
            Intl.DateTimeFormat().resolvedOptions().timeZone,
          ),
          // D-192 read resolution — the sync-state dep lights up the
          // resolver's `sourceFreshness`, so `work_entity.{list,get}`
          // responses carry per-Source freshness metadata.
          resolver: createWorkEntityResolver(
            storage.workEntityStoreRef,
            app.workEntitySourceSyncStateRef !== undefined
              ? { syncState: app.workEntitySourceSyncStateRef }
              : {},
          ),
          dispatchers: collection.workEntityDispatchers,
          // D-343 §10.64 — the app's Reopen corrects the day as the chat's call does.
          takeBackDays: (commitment: import('@recued/contracts').Commitment) => takeBackDays({
            getWorkEntityCrudDeps: () => app.workEntityCrudDepsRef.current ?? undefined, getClosingRecords: () => app.closingRecordsRef?.current,
            getMailFacts: () => app.mailFactsRef?.current, getSituationAccess: () => app.situationAccessRef?.current,
          }, { collection: 'commitment', id: commitment.id }, commitment.statement),
          ...(collection.yours ? { lentThings: collection.yours.lentThings } : {}),
          ...(calendarStack ? { calendarFollowUp: (ref: import('@recued/contracts').CalendarFollowUpRef) =>
            readCalendarFollowUp(calendarStack, ref) } : {}),
          ...(calendarStack && calendarEventCreations ? { scheduledTime: (task: import('@recued/contracts').CalendarTaskIdentity, limit: number, offset: number) =>
            readTaskCalendarBlocks({ instances: calendarStack.instances,
              getCollection: slug => collection.collectionRegistry.get('calendar', slug) as CalendarCollection | undefined },
            calendarEventCreations, task, limit, offset) } : {}),
          sourceRecords: {
            get: (platform: 'mail' | 'calendar', slug: string, id: string) => collection.collectionRegistry.get(platform, slug)?.get(id) ?? null,
            getIncarnation: (platform: 'mail' | 'calendar', slug: string) =>
              (platform === 'mail' ? collection.mailStack?.instances : collection.calendarStack?.instances)?.getIncarnation?.(platform, slug) ?? null,
            ...(collection.calendarStack ? { linkedCalendar: (target: import('@recued/contracts').SavedWorkAddress, limit: number, offset: number) =>
              readCalendarMailLinks(collection.calendarStack!, target, limit, offset) } : {}),
          },
          // D-192 P5 — `get` responses carry the row's work-graph
          // edges; contact edges forward-resolve to the survivor's
          // display identity at read time.
          ...(app.workEntityEdgeStoreRef !== undefined
            ? { edges: app.workEntityEdgeStoreRef }
            : {}),
          ...(app.contactStoreRef !== undefined
            ? { contactDisplay: app.contactStoreRef }
            : {}),
        }
      : undefined;
  // Publish for the chat tool. Set BEFORE the handler set is built so no
  // ordering question exists between the two consumers.
  app.workEntityCrudDepsRef.current = workEntityCrudDepsShared ?? null;
  const taskReadyReminders = storage.db && workEntityCrudDepsShared && collection.channelDispatchers && storage.auditLog && execution.notificationBlock
    ? createTaskReadyReminders({ db: storage.db, work: workEntityCrudDepsShared.store, resolver: workEntityCrudDepsShared.resolver,
      auditLog: storage.auditLog, notifier: execution.notificationBlock, publicBaseUrl: () => storage.publicAddress.baseUrl('root') })
    : undefined;
  const ownerBatchDeps = storage.db && storage.auditLog && app.clientTokensRef
    ? {
        db: storage.db, recipes: execution.executeDeps.recipeStore,
        ...(execution.executeDeps.dishStore ? { dishes: execution.executeDeps.dishStore } : {}),
        tokens: app.clientTokensRef, auditLog: storage.auditLog,
        isRunActive: (runId: string) => execution.executeDeps.inFlightRegistry?.isActive(runId) ?? false,
        canRun: () => (!lifecycle || lifecycle.machine.state === 'running')
          && (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false)
          && !execution.executeDeps.isDraining?.(),
      }
    : undefined;
  const formResponseBatches = ownerBatchDeps && storage.formResponseStoreRef
    ? createFormResponseBatches({
        ...ownerBatchDeps, responses: storage.formResponseStoreRef,
        execute: ({ actor, recipe_id, context }, beforeRunStart) => handleExecute(execution.executeDeps, {
          recipe_id, context, trigger_source: 'manual', instance_id: actor.instance_id,
          execution_source: buildRpcUserExecutionSource({ client_token_id: actor.token_id, instance_id: actor.instance_id }),
        }, { beforeRunStart, retainRunAudit: true }),
      })
    : undefined;
  const executeBatchRecipe = (
    { actor, recipe_id, config }: { actor: { token_id: string; instance_id: string }; recipe_id: string; config: Record<string, unknown> },
    beforeRunStart: (runId: string) => void,
  ) => handleExecute(execution.executeDeps, {
    recipe_id, config, trigger_source: 'manual', instance_id: actor.instance_id,
    execution_source: buildRpcUserExecutionSource({ client_token_id: actor.token_id, instance_id: actor.instance_id }),
  }, { beforeRunStart, retainRunAudit: true });
  const fileRecipeBatches = ownerBatchDeps && fileAttachmentLifecycle
    ? createFileRecipeBatches({ ...ownerBatchDeps, files: fileAttachmentLifecycle, execute: executeBatchRecipe })
    : undefined;
  const recordsRecipeBatches = ownerBatchDeps
    ? createRecordsRecipeBatches({
        ...ownerBatchDeps, records: storage.recordsStore, execute: executeBatchRecipe,
      })
    : undefined;
  // D-437 — long imports. They go on only while nothing else is held either: running, unlocked, not paused, not draining.
  const imports = ownerBatchDeps && composeImports({ storage, execution, canRun: ownerBatchDeps.canRun,
    appLabel: (token_id) => app.chatInboundTokenStoreRef?.getTokenById(token_id)?.label,
    ...(rpc.packInstallDeps?.packDir !== undefined ? { packDir: rpc.packInstallDeps.packDir } : {}),
    changed: (one) => { storage.eventBus?.emit({ kind: 'import_changed', ...one }); } });
  // Slice 2 — publish the SAME calendar dispatchers the recipe step and the
  // reception booking seam use, so a chat mutation is not a third path into the
  // provider with its own mirroring behaviour.
  app.calendarWriteDepsRef.current = collection.calendarStack
    ? {
        calendarCreate: collection.calendarStack.kernelDispatchers.calendarCreate,
        calendarUpdate: collection.calendarStack.kernelDispatchers.calendarUpdate,
        // D-329 — the same writes' own checks, asked before the owner is.
        checkCalendarCreate: collection.calendarStack.writeChecks.create,
        checkCalendarUpdate: collection.calendarStack.writeChecks.update,
        // D-336 (spec §48) — the calendar a create naming none goes on, on any account.
        defaultCalendar: collection.calendarStack.defaultCalendar,
        // 2026-12-23 — what is on the calendars, or booked, at the time an event would take.
        clashes: collection.calendarStack.clashes(storage.workEntityStoreRef?.listConfirmedBookingOverlaps),
        // 2026-12-23 — an event every week, saved as New event saves one.
        ...(calendarEventCreations ? { repeating: collection.calendarStack.repeatingEvents(calendarEventCreations) } : {}),
        // 2026-12-24 — the alert of a repeating event on a date and every later one, and the usual one before every event.
        seriesAlerts: collection.calendarStack.seriesAlerts,
        ...(usualCalendarAlertMinutes ? { usualAlertMinutes: usualCalendarAlertMinutes } : {}),
      } as never
    : null;

  const recipeRegressionDeps = app.clientTokensRef && app.keys ? {
    store: createRecipeRegressionStore(storage.db,createPreapprovalCodec(app.keys.keyProvider('vault'),'Unlock Recued before using saved recipe tests.')),
    clientTokens: app.clientTokensRef,
    ...(app.llmManager ? { modelComparison: {
      config: () => app.llmManager!.getConfig(),
      recipeTitle: (id: string) => storage.recipeStore.get(id)?.metadata.name,
      isPaused: () => app.serverState?.isPaused() ?? false,
      isOverBudget: (expected: number) => app.llmManager!.isOverBudget(expected),
      reportUsage: (usage: import('@recued/llm').TokenUsage) => { app.llmManager!.addUsage(usage.total_tokens, { kind: 'recipe' }); },
      adapters: app.llmAdapterRegistry, quota: app.llmQuota, tabProbe: app.emptyTabProbe,
      piiKnownValues: execution.executorConfig.piiKnownValues,
    } } : {}),
  } : undefined;
  const recipeRunCaptureDeps = recipeRegressionDeps && app.keys ? (() => {
    const codec = createPreapprovalCodec(app.keys.keyProvider('vault'), 'Unlock Recued before capturing recipe runs.');
    const scheduled = scheduleDeps?.store.realmDatabase === storage.db
      && storage.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'audit_entries'").get()
      ? createScheduleFailureTests(storage.db, codec, () => emitSchedule(scheduleDeps?.eventBus, 'updated'))
      : undefined;
    if (scheduled && scheduleDeps) {
      scheduleDeps.failedRunTests = scheduled;
      execution.executeDeps.scheduleFailureTests = scheduled;
      if (rpc.observabilityBundle.executionFeedDeps) rpc.observabilityBundle.executionFeedDeps.failedRunTests = scheduled;
    }
    return { store: createRecipeRunCaptureStore(codec, recipeRegressionDeps.store), clientTokens: recipeRegressionDeps.clientTokens, scheduled };
  })() : undefined;
  const releaseFormReader = storage.publicEndpointRegistryStoreRef
    ? createFormDefinitionReader(filter => storage.publicEndpointRegistryStoreRef!.list(filter),parseIntakeFormConfig) : undefined;
  const releaseScheduleCheck = scheduleDeps && scheduleDeps.store.realmDatabase === storage.db
    ? createRecipeReleaseScheduleCheck({
        db: storage.db, schedules: scheduleDeps.store,
        ...(execution.executeDeps.dishStore ? { dishes: execution.executeDeps.dishStore } : {}),
        ...(execution.executeDeps.dishGroupStore ? { groups: execution.executeDeps.dishGroupStore } : {}),
      })
    : undefined;
  const releaseCallerCheck = createRecipeReleaseCallerCheck({
    recipes: rpc.observabilityBundle.recipeListDeps.store,
    manifestOf: (slug, version) => execution.executorConfig.manifests.get(slug, version),
    ...(execution.executeDeps.dishStore ? { dishes: execution.executeDeps.dishStore } : {}),
    slotSettings: () => {
      const scan = execution.executeDeps.contractScan;
      const packs = scan
        ? buildPackOpResolution(() => scan('installed_pack', []), slug => execution.executorConfig.manifests.get(slug))
        : undefined;
      const signInOf = catalogSignInReader({
        ...(scan ? { bindingsOf: catalogBindingsOf(scan) } : {}),
        ...(packs ? { packs } : {}),
        packManifestOf: execution.executeDeps.packManifestOf ?? bundledPackManifestOf,
      });
      return { ...(packs ? { packs } : {}), signInOf };
    },
  });
  const recipeReleaseDeps = recipeRegressionDeps && app.keys ? {
    store: createRecipeReleaseStore(storage.db,createPreapprovalCodec(app.keys.keyProvider('vault'),'Unlock Recued before using reviewed recipe releases.'),
      rpc.observabilityBundle.recipeListDeps.store,recipeRegressionDeps.store,
      recipe => { assertRecipeAuthoringGates({ ...(releaseFormReader ? { formDefinitionReader: releaseFormReader } : {}) },recipe,'recipe.release.activate'); },
      { checkCallers: releaseCallerCheck, ...(releaseScheduleCheck ? { checkSchedules: releaseScheduleCheck } : {}) }),
    suites: recipeRegressionDeps.store,clientTokens: recipeRegressionDeps.clientTokens,
  } : undefined;

  const packUpdateDeps = recipeRegressionDeps && app.keys && app.contractStoreRef ? {
    store: createPackUpdateStore(storage.db,createPreapprovalCodec(app.keys.keyProvider('vault'),'Unlock Recued before reviewing pack updates.'),
      rpc.observabilityBundle.recipeListDeps.store,app.contractStoreRef,recipeRegressionDeps.store),
    suites: recipeRegressionDeps.store,clientTokens: recipeRegressionDeps.clientTokens,
  } : undefined;

  const permissionRegressionDeps = app.keys && app.clientTokensRef && app.contractStoreRef && app.chatInboundTokenStoreRef
    && app.connectionStoreRef && execution.contractDefinitionStore && execution.grantEntryStore && scheduleDeps && rpc.autoRunDeps && eventTriggersBundle ? {
      clientTokens: app.clientTokensRef,
      store: createPermissionRegressionStore(storage.db, createPreapprovalCodec(app.keys.keyProvider('vault'), 'Unlock Recued before using permission tests.'),
        createPermissionRegressionHost({ db: storage.db, contracts: app.contractStoreRef, definitions: execution.contractDefinitionStore,
          grants: execution.grantEntryStore, inbound: app.chatInboundTokenStoreRef, execution: execution.executeDeps,
          profiles: { connectionStore: app.connectionStoreRef, getManifest: slug => execution.executorConfig.manifests.get(slug),
            contractGrantStore: app.contractGrantStoreRef, connectionCatalogBindingStore: app.connectionCatalogBindingStoreRef },
          automations: () => [
            ...scheduleDeps.store.list().map(item => ({ kind: 'schedule' as const, id: item.schedule_id, label: 'Schedule for ' + item.recipe_id, recipe_id: item.recipe_id })),
            ...rpc.autoRunDeps!.settingsStore.list().map(item => ({ kind: 'auto_run' as const, id: item.dish_id, label: 'Timer for ' + item.recipe_id, recipe_id: item.recipe_id })),
            ...eventTriggersBundle.store.list().map(item => ({ kind: 'trigger' as const, id: item.trigger_id, label: 'Trigger for ' + item.recipe_id,
              recipe_id: item.recipe_id, ...(item.read_contract_id ? { contract_id: item.read_contract_id } : {}) })),
          ],
        })),
    } : undefined;

  if (scheduleDeps) execution.executeDeps.scheduleAiCalls = scheduleDeps.store.aiCalls;
  if (scheduleDeps && scheduleDeps.store.realmDatabase === storage.db
    && storage.publicEndpointRegistryStoreRef && storage.workEntityStoreRef) {
    scheduleDeps.reviewBookingClosures = createReceptionClosureReview(storage.publicEndpointRegistryStoreRef, storage.workEntityStoreRef);
  }
  if (app.clientTokensRef && scheduleDeps) {
    scheduleDeps.localAutomationOwner = client => {
      const token = client.client_token_id ? app.clientTokensRef!.get(client.client_token_id) : null;
      const instance = client.token_instance_id ?? client.instance_id;
      if (!token || token.client_kind !== 'webclient' || client.client_kind !== 'webclient' || token.revoked_at !== null
        || !instance || token.metadata?.instance_id !== instance) throw new RpcError('forbidden', 'Use your paired owner webclient to manage these schedule settings.', 403);
      return JSON.stringify([token.token_id, instance]);
    };
  }
  if (app.clientTokensRef && scheduleDeps && storage.workEntityStoreRef && execution.executeDeps.recordsStore
    && execution.executeDeps.dishStore && execution.executeDeps.connectionStore) {
    const authority = createScheduledLocalAuthority({ db: storage.db, execution: {
      recipeStore: execution.executeDeps.recipeStore, dishStore: execution.executeDeps.dishStore,
      recordsStore: execution.executeDeps.recordsStore, connectionStore: execution.executeDeps.connectionStore,
      executorConfig: execution.executorConfig },
      schedules: scheduleDeps.store, assets: storage.workEntityStoreRef,
      catalogForPack: ref => execution.executeDeps.contractScan ? buildPackOpResolution(
        () => execution.executeDeps.contractScan!('installed_pack', []), slug => execution.executorConfig.manifests.get(slug)).get(ref)?.catalog_slug : undefined });
    execution.executeDeps.localAutomation = authority;
    scheduleDeps.localAutomation = authority;
  }
  // D-341 slices B1/B2 — triggers' standing pre-approvals: one granter for the owner's rpc and for
  // an ask's answer (the resumer grants what a held write offered), so both are checked alike.
  const triggerPreapprovalGranter = createTriggerPreapprovalGranter({
    store: storage.triggerPreapprovalStore,
    // D-409 ruling 13 — turning one off ends the session grants and rules its automation's runs carry, too.
    ...(execution.contractDefinitionStore ? { definitions: execution.contractDefinitionStore } : {}),
    // ... and the rule the learner made for them (D-409 slice 3).
    chainRules: storage.chainRuleStore,
    recipeStore: execution.executeDeps.recipeStore,
    manifestOf: (slug) => execution.executorConfig.manifests.get(slug),
    ...(execution.executeDeps.contractScan
      ? { packs: () => buildPackOpResolution(() => execution.executeDeps.contractScan!('installed_pack', []),
          (slug) => execution.executorConfig.manifests.get(slug)) }
      : {}),
    ownerOverrideOf: (ingredient_id, operation_id) => readOwnerOperationOverride({
      ...(execution.executeDeps.contractScan ? { scan: execution.executeDeps.contractScan } : {}),
      ingredient_id, operation_id,
    }),
    targets: createTriggerPreapprovalTargets({
      ...(app.webhookConsumerStoreRef ? { webhooks: app.webhookConsumerStoreRef } : {}),
      ...(scheduleDeps ? { schedules: scheduleDeps.store } : {}),
      ...(eventTriggersBundle ? { triggers: eventTriggersBundle.store } : {}),
      // B4 — a reception form's pairing, read at call time like the pair rpcs.
      ...(receptionRpcDeps ? { receptions: { pairOf: (endpoint_id: string) => {
        const pair = receptionRpcDeps.getIntakeRecipePairStore?.()?.findByEndpoint(endpoint_id) ?? null;
        return pair === null ? null : { recipe_id: pair.binding.recipe_id, contract_id: pair.contract_id };
      } } } : {}),
      // B1b — a dish's timer: its recipe, while that recipe runs on its own.
      ...(execution.executeDeps.dishStore ? { timers: { recipeOf: (dish_id: string) => {
        const dish = execution.executeDeps.dishStore?.get(dish_id) ?? null;
        return dish !== null && execution.executeDeps.recipeStore.get(dish.recipe_id)?.auto_run !== undefined ? dish.recipe_id : undefined;
      } } } : {}),
    }),
    // B3 — a scheduled prompt's title and the version of its text, read at call time (the
    // orchestrator is bound late). Absent, it reads as unknown, never as removed.
    prompts: {
      version: async (schedule_id: string) => {
        const schedules = app.chatOrchestratorRef?.promptSchedules;
        if (schedules === undefined) throw new Error('scheduled prompts are not wired');
        return schedules.promptVersion(schedule_id);
      },
    },
    ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
  });
  execution.executeDeps.triggerPreapprovalGranter = triggerPreapprovalGranter;
  const automationRehearsalDeps = app.keys && app.clientTokensRef && scheduleDeps && eventTriggersBundle && rpc.autoRunDeps
    && execution.executeDeps.dishStore && contractStore ? {
      clientTokens: app.clientTokensRef,
      ...(eventTriggersBundle.trace ? { trace: eventTriggersBundle.trace } : {}),
      ...(eventTriggersBundle.dealPauses ? { dealPauses: eventTriggersBundle.dealPauses } : {}),
      store: createAutomationRehearsalStore(storage.db, createPreapprovalCodec(app.keys.keyProvider('vault'), 'Unlock Recued before rehearsing automation.'),
        createAutomationRehearsalHost({ db: storage.db, recipes: execution.executeDeps.recipeStore, dishes: execution.executeDeps.dishStore,
          schedules: { ...scheduleDeps, missingPackDepsForRecipe: createMissingPackDepsForRecipe(storage.recipeStore,
            () => contractStore.scan('installed_pack', []), slug => execution.executorConfig.manifests.get(slug)) },
          triggers: eventTriggersBundle.triggersDeps, timers: rpc.autoRunDeps })),
    } : undefined;

  // D-432 — where the owner's automations get in each other's way, for an automation's page and before one is switched on.
  if (dishDeps && eventTriggersBundle) {
    dishDeps.conflicts = automationConflictsOnServer({
      execution, collection, dishes: dishDeps.store, triggers: eventTriggersBundle, schedules: scheduleDeps, timers: rpc.autoRunDeps,
      rehearsal: automationRehearsalDeps?.store,
    });
  }

  // D-348 §8 slice 2 — path 1's offers: made from what the scan kept, armed as a switched-off trigger with a
  // rehearsal saved for the owner's review (`arrival-offers.ts`). Arming needs the dishes, the triggers and rehearsal.
  const expectedFiles = app.keys && app.clientTokensRef && storage.auditLog && execution.notificationBlock
    ? createExpectedFiles({
      db: storage.db, codec: createPreapprovalCodec(app.keys.keyProvider('vault'), 'Unlock Recued to check expected files.'),
      files: createExpectedFileSources(collection.collectionRegistry),
      ...(app.cacheBlobs ? { readCsv: async (record_id: string) => {
        const file = await handleFileRead({ registry: collection.collectionRegistry, blobs: app.cacheBlobs!,
          auditLog: storage.auditLog }, { record_id }, undefined, { maxBytes: MAX_EXPECTED_CSV_BYTES });
        return Buffer.from(file.bytes_b64, 'base64');
      } } : {}),
      timeZone: () => resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone),
      auditLog: storage.auditLog, notifier: execution.notificationBlock, publicUrl: () => storage.publicAddress.baseUrl('root'),
      canRun: () => (!lifecycle || lifecycle.machine.state === 'running')
        && !!app.isVaultUnlocked?.() && !app.serverState?.isPaused(),
    }) : undefined;
  const arrivalOffersRpcDeps = (collection.arrivalOfferSources || expectedFiles) && app.clientTokensRef ? {
    clientTokens: app.clientTokensRef,
    ...(expectedFiles ? { expectedFiles } : {}),
    offers: collection.arrivalOfferSources && composeArrivalOffers({
      sources: collection.arrivalOfferSources,
      recipes: execution.executeDeps.recipeStore,
      manifestOf: (slug) => execution.executorConfig.manifests.get(slug),
      ...(execution.executeDeps.contractScan ? { contractScan: execution.executeDeps.contractScan } : {}),
      ...(automationRehearsalDeps && dishDeps && eventTriggersBundle && execution.executeDeps.dishStore ? { arming: {
        dishes: dishDeps, dishStore: execution.executeDeps.dishStore, triggers: eventTriggersBundle.triggersDeps,
        rehearsal: automationRehearsalDeps.store,
      } } : {}),
      timeZone: () => resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone),
    }),
  } : undefined;

  // D-348 §8.8 slice 4c — path 2's suggestions: on each mail fact the bus carries, the draft of a kept pattern runs on
  // the new email with its change held for the owner (`arrival-suggestions.ts`). Answered as the approval card answers.
  const arrivalSuggestions = collection.arrivalOfferSources && app.clientTokensRef && app.keys && storage.auditLog
    && execution.notificationBlock && execution.executeDeps.checkpointStore ? composeArrivalSuggestions({
      sources: collection.arrivalOfferSources,
      audit: storage.auditLog,
      recipes: execution.executeDeps.recipeStore,
      writes: arrivalOpDepsOf((slug) => execution.executorConfig.manifests.get(slug), execution.executeDeps.contractScan),
      executeDeps: execution.executeDeps,
      checkpoints: execution.executeDeps.checkpointStore,
      notificationBlock: execution.notificationBlock,
      vaultKey: app.keys.keyProvider('vault'),
      ...(app.chatStoreRef ? { chat: app.chatStoreRef } : {}),
      bus: app.warehouseBus,
      // Slice 4d — Make it an automation: saved as Kitchen saves, armed as path 1's offers arm.
      ...(automationRehearsalDeps && dishDeps && eventTriggersBundle && execution.executeDeps.dishStore ? { arming: {
        dishes: dishDeps, dishStore: execution.executeDeps.dishStore, triggers: eventTriggersBundle.triggersDeps,
        rehearsal: automationRehearsalDeps.store, recipeSave: { store: storage.recipeStore },
      } } : {}),
      timeZone: () => resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone),
    }) : undefined;
  const arrivalSuggestionsRpcDeps = arrivalSuggestions && app.clientTokensRef
    ? { clientTokens: app.clientTokensRef, suggestions: arrivalSuggestions.suggestions } : undefined;

  // D-408 slice 8 — where a Chat's "prepare an answer when a reply arrives" is kept.
  const mailThreadReplyPrepareStore = storage.db ? createMailThreadReplyPrepareStore(storage.db) : undefined;
  const mailWorkService = storage.mailWorkStore && app.cacheBlobs ? createMailWorkService({
    store: storage.mailWorkStore,
    registry: collection.collectionRegistry,
    mailboxAddress: slug => {
      const address = (collection.collectionRegistry.get('mail', slug) as { accountEmail?: unknown } | undefined)?.accountEmail;
      return typeof address === 'string' ? address : null;
    },
    ...(mailThreadReplyPrepareStore ? { replyPrepare: mailThreadReplyPrepareStore } : {}),
    mailboxIncarnation: slug => collection.mailStack?.instances?.getIncarnation?.('mail', slug) ?? null,
    body: record => materializeMailBody(record, app.cacheBlobs!),
    ...(app.chatDeps ? { hasInvestigation: async sessionId => (await app.chatDeps!.store.listRecentConversational(sessionId, 1)).length > 0 } : {}),
    // D-408 — a branch shows its original's threads; "new" counts mail after the Chat's last answer.
    ...(app.chatDeps ? {
      chatBranchOrigin: sessionId => app.chatDeps!.store.getSession(sessionId)?.branch_origin?.session_id,
      chatLastAnswerAt: async sessionId => lastChatAnswerAt(await app.chatDeps!.store.listRecentConversational(sessionId, 20)),
    } : {}),
    ...(app.privateAiCall ? { ai: mailFactAiCallThrough(app.privateAiCall, MAIL_WORK_MANIFEST) } : {}),
  }) : undefined;
  if (mailWorkService) app.bindLinkedMailThreads?.(mailWorkService.linkedChatThreadReader);
  // D-410 slice 3 — a dish's AI automation settings exist only for a recipe that declares the protocol (ruling 10).
  // Set on the dish deps themselves, before the rpc handlers copy them, so Yours' direct saves check the same.
  if (dishDeps) {
    const recipeStore = execution.executeDeps.recipeStore;
    dishDeps.recipeAiAutomation = recipe_id => recipeDeclaresAiAutomation(recipeStore.get(recipe_id));
    dishDeps.emailInboxReady = inbox => emailInboxReady(recipeStore, collection, inbox);
    dishDeps.recipeDiscordMessages = recipe_id => recipeAiAutomationWorks(recipeStore.get(recipe_id)) === 'discord';
  }
  // D-410 ruling 17 — where a recipe's steps' ops are read from, for the records it makes: installed (What it does), or
  // as a change would write it (the warning, part 4c slice 2c).
  const recipeOps: RecipeMakesDeps = {
    manifestOf: slug => execution.executorConfig.manifests.get(slug),
    ...(execution.executeDeps.contractScan
      ? { packs: () => buildPackOpResolution(() => execution.executeDeps.contractScan!('installed_pack', []),
          slug => execution.executorConfig.manifests.get(slug)) }
      : {}),
  };
  const recipeReleases = recipeReleaseDeps?.store;
  // D-410 ruling 16, part 5 — what proves a recipe may be a check's evidence: the recipe, the packs the read-only proof
  // walks (as `recipe.list` builds it), and what tells an AI step from a read. Part 5e — and a sales price's recipe.
  const ownerCheckRecipeDeps: OwnerCheckRecipeDeps = {
    recipeOf: (recipe_id: string) => execution.executeDeps.recipeStore.get(recipe_id),
    // Part 5b — the owner's own: installed or saved here, never a bundled recipe they have not taken.
    ownRecipeIds: () => ownRecipeIdsOf(execution.executeDeps.recipeStore),
    packOperations: serverPackOperations(execution.executeDeps, rpc.packInstallDeps?.packDir),
    opDeps: () => ({
      manifestOf: (slug: string) => execution.executorConfig.manifests.get(slug),
      ...(execution.executeDeps.contractScan
        ? { packs: buildPackOpResolution(() => execution.executeDeps.contractScan!('installed_pack', []),
          (slug) => execution.executorConfig.manifests.get(slug) ?? null) }
        : {}),
    }),
  };
  // D-410 slice 3 — the AI automation on a dish: its step hands each message to its case, its own pass rates it, and
  // the case's turn runs in the thread's Chat under the source the host fills from the dish.
  const aiAutomation = storage.db && mailWorkService && execution.executeDeps.dishStore && eventTriggersBundle
    ? composeAiAutomation({
        ...(protectedTime && {protectedTime}),
        db: storage.db, app, registry: collection.collectionRegistry,
        // D-410 ruling 28 — which IMAP mailboxes' checkers are pinned, and the pin's own email, which it leaves alone.
        ...(collection.mailCheckerPins ? { checkerPins: collection.mailCheckerPins } : {}),
        dishes: execution.executeDeps.dishStore, triggers: eventTriggersBundle.store,
        // D-410 slice 12a — the reply watches the owner gives it to follow up (ruling 29), and the stop list.
        ...(storage.mailFollowUpStore ? { mailFollowUps: storage.mailFollowUpStore } : {}),
        ...(contactStopListStore ? { stopListed: (email: string) => contactStopListStore.entryOf(email),
          stopListAdd: (email: string, by: Parameters<typeof contactStopListStore.addByAutomation>[1]) => {
            const address = canonicalizeEmail(email);
            if (address) contactStopListStore.addByAutomation(address, by, Date.now());
          } } : {}),
        // Slice 4b — the recipes, for a case whose automation's dish has no name of its own.
        recipes: execution.executeDeps.recipeStore,
        // Slice 4b — an automation's What it does: whether a lookup's app is installed, and where its asks go.
        manifestOf: slug => execution.executorConfig.manifests.get(slug) ?? undefined,
        // D-410 slice 10 — what the gate kept of each automation's calls, for its digest.
        automationGate: storage.automationGateLedgerStore,
        // ...and how many of the owner's own settings stand apart from Recued's proposals, as the gate reads them.
        ...aiAutomationOwnerSettingsInput(app.contractStoreRef, slug => execution.executorConfig.manifests.get(slug)),
        // D-410 part 5d — paid documents: an order confirmed paid opens its case (the payer read from Stripe as the owner's
        // own read of the order's session), its asks in the owner's asks, and the runs its decisions start, as any run
        // the server starts. The composed test's server takes the same function.
        ...aiAutomationPaidDocumentsInputs({
          orders: app.sellerOrderStoreRef, offers: app.sellerStoreRef, responses: storage.formResponseStoreRef,
          block: execution.notificationBlock, executeDeps: () => execution.executeDeps,
          manifestOf: slug => execution.executorConfig.manifests.get(slug) ?? undefined,
          collections: collection.collectionRegistry,
        }),
        // D-410 slice 12f — hiring tracker membership.
        ...aiAutomationHiringInputs({
          executeDeps: () => execution.executeDeps,
          manifestOf: (slug) => execution.executorConfig.manifests.get(slug) ?? undefined,
        }),
        // D-410 slice 12d, its second part — a store's orders: Shopify's, read by a sweep through its pack as the owner's
        // own server reads its own store (ruling 31). The composed test's server takes the same function.
        ...aiAutomationStoreOrdersInputs({
          executeDeps: () => execution.executeDeps,
          manifestOf: slug => execution.executorConfig.manifests.get(slug) ?? undefined,
        }),
        // D-410 slice 12g, its second part — the comments on the owner's YouTube channel, read by a sweep through YouTube's
        // pack as the owner's own server reads its own channel (ruling 35). The composed test's server takes the same function.
        ...aiAutomationCommentsInputs({
          executeDeps: () => execution.executeDeps,
          manifestOf: slug => execution.executorConfig.manifests.get(slug) ?? undefined,
        }),
        // D-410 slice 12b — getting paid: Invoice Book's open invoices, read from the owner's records, and the reminders'
        // asks in the owner's asks. The composed test's server takes the same function.
        ...aiAutomationInvoiceRemindersInputs({
          ...(invoiceClaims && {claims:invoiceClaims}),
          records: storage.recordsStore, eventBus: storage.eventBus, block: execution.notificationBlock, executeDeps: () => execution.executeDeps,
        }),
        // D-410 slice 12e, its second part — tenants' requests: Rental Book's tenants and tenancies, read from the owner's
        // records as getting paid reads Invoice Book. The composed test's server takes the same function. Its third part —
        // and the asks its contractor's email and its day told to the tenant ask in (ruling 34).
        ...aiAutomationTenantRequestsInputs({
          records: storage.recordsStore, eventBus: storage.eventBus, block: execution.notificationBlock, executeDeps: () => execution.executeDeps,
        }),
        // D-410 slice 12c — errands: the owner's bills and renewals from the work-entity store, Keep it and Paid closed as
        // the owner's own close closes one, and the asks in the owner's asks.
        ...aiAutomationErrandsInputs({
          work: storage.workEntityStoreRef, dispatchers: collection.workEntityDispatchers, facts: storage.mailFactStoreRef,
          block: execution.notificationBlock,
        }),
        // D-410 part 5c, step 4a — a booking app's reads, as the owner's own call, for where an automation books.
        bookingAppRead: createBookingAppRead({
          manifestOf: slug => execution.executorConfig.manifests.get(slug) ?? undefined,
          contractScan: () => execution.executeDeps.contractScan,
          enrolled: () => {
            const profiles = execution.executeDeps.connectionOperationProfiles;
            return profiles === undefined ? undefined : new Set(profiles.list().map(([name]) => name));
          },
          readRecord: createOpProofRecordReader(() => execution.executeDeps),
        }),
        ...(execution.notificationBlock ? { askSettings: execution.notificationBlock } : {}),
        // Ruling 17 — and the owner's recipes its records can start: what a recipe's own steps make, each step's op as a
        // pre-approval names it, the Contracts page's list, and the ledger's starts (9d's counts).
        recordStarts: {
          makes: recipeMakesOf({ recipes: execution.executeDeps.recipeStore, ...recipeOps }),
          preapprovals: () => triggerPreapprovalGranter.list('ai_automation.what_it_does'),
          ledger: storage.runRecordLedgerStore,
        },
        // Ruling 17, part 4c's second step — what a change's preview reads, each where its handler reads it: the
        // reconcile's recipes and vendors, a group's settings, whether a recipe declares support, a rule's `on`.
        recordStartsPreview: {
          stored: () => execution.executeDeps.recipeStore.listStored(),
          vendorEntities: eventTriggersBundle.getVendorEntities,
          groupOverlay: group_id => execution.executeDeps.dishGroupStore?.get(group_id)?.config_overlay,
          recipeAiAutomation: recipe_id => recipeDeclaresAiAutomation(execution.executeDeps.recipeStore.get(recipe_id)),
          shorthand: previewShorthand(eventTriggersBundle.triggersDeps.mailFactTypes !== undefined
            ? { mailFactTypes: eventTriggersBundle.triggersDeps.mailFactTypes } : {}),
          // Slice 2b — the trigger a rehearsal's activation would apply, as reviewed; and the rules an ask's "Always
          // allow for this trigger" names, off its held run's checkpoint, as `grantOffer` reads them.
          ...(automationRehearsalDeps !== undefined ? {
            rehearsalReviewed: async (target, review_id) => {
              const reviewed = await automationRehearsalDeps.store.reviewed(target, review_id);
              return reviewed?.kind === 'trigger' ? { enabled: reviewed.enabled, pattern: reviewed.pattern } : undefined;
            },
          } : {}),
          ...(execution.notificationBlock !== undefined && execution.executeDeps.checkpointStore !== undefined ? {
            askAlwaysAllowsRules: askAlwaysAllowsRulesOf({
              getAsk: ask_id => execution.notificationBlock!.getAsk(ask_id),
              getCheckpoint: checkpoint_id => execution.executeDeps.checkpointStore!.get(checkpoint_id),
            }),
          } : {}),
          // Slice 2c — what a recipe written would make, read as What it does reads one installed; and the draft a
          // reviewed release's activation would write, from the store the activation writes from. The preview's own
          // rpc is the paired webclient's alone.
          recipeMakes: recipeDefinitionMakesOf(recipeOps),
          ...(recipeReleases !== undefined ? {
            releaseReviewed: (recipe_id, review_id) => recipeReleases.reviewed(recipe_id, review_id, () => {}),
          } : {}),
          // Slice 2d — the recipe Discover's install would save: the install's own read of the marketplace and its
          // checks, from the deps its rpc is handed, unmarked (a preview is no install started).
          ...(packInstallDepsWithComposition !== undefined ? {
            recipeInstallBySlug: slug => recipeInstallBySlugRow(packInstallDepsWithComposition, slug, { install: false }),
            // A pack's install: its own walk, from the same deps, run as a plan (nothing written, nothing counted).
            packInstalled: (method, raw) => packInstallWrites(packInstallDepsWithComposition, method, raw),
          } : {}),
          // Slice 2d — the recipes a reviewed dependency update's apply would write: its staged plan, from the store the
          // apply reads, its request read as the apply reads it.
          ...(packUpdateDeps !== undefined ? {
            packUpdateApplied: raw => packUpdateApplyWrites(packUpdateDeps.store, raw),
          } : {}),
        },
        threadChat: request => mailWorkService.threadChat(request),
        // D-410 part 5b — a lead's ask in the owner's asks, and what Create the lead makes: a task in Recued, or the
        // conversation added to the person's open lead as a dated update with its email (§7.3).
        ...(execution.notificationBlock !== undefined && collection.workEntityDispatchers !== undefined
          && storage.workEntityStoreRef !== undefined
          ? {
              leads: {
                block: execution.notificationBlock,
                createTask: input => collection.workEntityDispatchers!.taskCreate(input),
                readTask: id => storage.workEntityStoreRef!.readTask(id),
                ...(taskUpdates !== undefined ? { addTaskUpdate: input => taskUpdates.add(input) } : {}),
                // Part 5b, step 2 — a lead in the owner's CRM: the owner's own run, its anchor read before it is sent.
                ...(storage.auditLog !== undefined ? {
                  crm: createAiAutomationLeadCrmRunner({
                    execute: (request, internal) => handleExecute(execution.executeDeps, request, internal),
                    anchor: run_id => storage.auditLog!.get(run_id),
                  }),
                } : {}),
              },
            }
          : {}),
        // Slice 4b — each notice kept before it goes, its place linked in the app, and through the public address
        // elsewhere (D-408's reply notice the same).
        ...aiAutomationNoticeInputs({
          block: execution.notificationBlock, auditLog: storage.auditLog, publicAddress: storage.publicAddress,
        }),
        // Slice 4a — what withdraws a case's asks when the owner answers in its thread or takes it over (ruling 15).
        ...(execution.notificationBlock !== undefined && execution.executeDeps.checkpointStore !== undefined
          && execution.executeDeps.gatedActionStore !== undefined
          ? {
              heldWrites: {
                block: execution.notificationBlock,
                checkpointStore: execution.executeDeps.checkpointStore,
                gatedActionStore: execution.executeDeps.gatedActionStore,
                emit: (event) => rpc.observabilityBundle.eventsDeps.bus.emit(event as never),
              },
            }
          : {}),
        // D-410 slice 10, part 2 — Notify first's items (§4.1, §15.5), through the one wiring the composed test takes too.
        ...aiAutomationNotifyFirstInputs({
          block: execution.notificationBlock, checkpointStore: execution.executeDeps.checkpointStore,
          gatedActionStore: execution.executeDeps.gatedActionStore, resumer: execution.preflightResumer,
          goUnstopped: execution.goUnstopped, quietHoursStore: storage.quietHoursStore,
          serverTimeZoneStore: storage.serverTimeZoneStore,
          // Step 2d — "Your day", which carries the calls that wait for it (§4.1).
          dayMessage: collection.scheduledSituations,
        }),
        // Slice 4a, part 1's sixth step — a case whose view changed, and a draft kept in its Chat, told to the paired
        // apps; a kept draft carries its mailbox's enrollment and Recued's own signature, as a Chat's reply draft does.
        bus: storage.eventBus,
        mailboxIncarnation: slug => collection.mailStack?.instances?.getIncarnation?.('mail', slug) ?? null,
        signature: { server_kind: 'recued', version: process.env.RECUED_VERSION ?? '0.0.0', instance_id: storage.serverInstanceId },
        // D-410 part 5e — a sales price's recipe, proven as a check's recipe is and run as the owner's own, every read
        // fresh; and the dish's one write for its price source.
        prices: {
          prices: createAiAutomationPrices({
            recipeCheck: ownerCheckRecipeDeps, runRecipe: (run) => runOwnerCheckRecipe(execution.executeDeps, run),
          }),
          ...(dishDeps ? { keepPriceSource: (dish_id: string, source) => setDishPriceSource(dishDeps, dish_id, source) !== null } : {}),
        },
        // D-410 slice 10, part 4 — the dish's one write for its Auto, made by Auto's switch and Turn off Auto.
        ...(dishDeps ? { keepAuto: (dish_id: string, auto) => setDishAuto(dishDeps, dish_id, auto) !== null } : {}),
      })
    : undefined;
  aiAutomationService = aiAutomation?.service;
  automationForWatches = aiAutomation === undefined ? undefined : {
    holdsWatch: (watch) => aiAutomation.service.holdsWatch(watch),
    followerOf: (slug) => aiAutomation.watches.followerOf(slug),
    sentByAutomation: (reconciliation_id) => aiAutomation.watches.sentByAutomation(reconciliation_id),
  };
  // D-419 slice 1 — goals: what each reads of its automations, its number through the owner's recipe, its notices and its
  // question through the owner's channels.
  const goalsFrom = goalInputs({
    storage, app, execution, collection, number: ownerCheckRecipeDeps, dishDeps, scheduleDeps, aiAutomation: () => aiAutomationService,
    madePackName: async (slug) => (await sourceOfMadePack(slug))?.name,
    preapprovals: () => triggerPreapprovalGranter.list('goals.look'),
    stepsOf: async (trigger) => (await triggerPreapprovalGranter.choices({ trigger }, 'goals.draft')).recipes,
    startsNow: dishStartsReader({
      ...(eventTriggersBundle ? { triggers: eventTriggersBundle.store } : {}),
      ...(scheduleDeps ? { schedules: () => listSchedules(scheduleDeps, {}).schedules } : {}),
      ...(rpc.autoRunDeps ? { timers: rpc.autoRunDeps.settingsStore, circuits: rpc.autoRunDeps.circuitStore } : {}),
    }),
  });
  if (goalsFrom !== undefined) goals = composeGoals(goalsFrom);
  // Slice 2 — and the owner's Chat reads and starts them.
  if (app.goalsRef) app.goalsRef.current = goals?.chat;
  // A deleted dish's cases go with it (§15.6).
  if (aiAutomation && dishDeps) dishDeps.forgetAiAutomation = dish_id => aiAutomation.service.forgetDish(dish_id);
  // D-410 slice 10, part 4 — a save that switched an automation back to today's rules turned its Auto off.
  if (aiAutomation && dishDeps) dishDeps.aiAutomationAutoEnded = dish_id => aiAutomation.service.autoEnded(dish_id);
  // D-408 — a reply draft proposed in any Chat carries its mailbox's enrollment.
  if (collection.mailStack) app.bindMailboxIncarnation?.(slug => collection.mailStack?.instances?.getIncarnation?.('mail', slug) ?? null);
  // D-408 — the line under a reply draft names the mailbox only when its live collection can take Save's copy.
  if (collection.mailStack) app.bindMailboxTakesDrafts?.(slug => collection.mailStack?.enrollDeps.draftCapable?.(slug) === true);
  // D-408 slice 3 — one lasting Chat per contact, calendar event, project, booking or commitment.
  const recordChatService = storage.db ? createRecordChatService({ store: createRecordChatStore(storage.db),
    ...(app.chatDeps ? { hasMessages: async (sessionId: string) => (await app.chatDeps!.store.listRecentConversational(sessionId, 1)).length > 0 } : {}),
    calendarIncarnation: slug => collection.calendarStack?.instances?.getIncarnation?.('calendar', slug) ?? null,
  }) : undefined;
  // D-408 slice 4 — a reply watch set to prepare replies runs one read-only turn in the thread's Chat (the owner's
  // ruling: read and propose only), then alerts with a link to it. Same run conditions and quiet hours as the alerts.
  const mailReplyPrepare = mailFollowUpService && mailWorkService && app.chatDeps && storage.db && storage.auditLog
    && execution.notificationBlock && preapproval
    ? createMailFollowUpReplyPrepareRuntime({ store: createMailFollowUpReplyPrepareStore(storage.db), service: mailFollowUpService,
      auditLog: storage.auditLog, notifier: execution.notificationBlock, threadHeld: aiAutomationHolds,
      canRun: () => mailFollowUpsRunning && (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      isQuiet: at => shouldSuppressForQuietHours({ policy: storage.quietHoursStore?.read() ?? defaultQuietHoursPolicy(), instant: at,
        timeZone: resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone) }),
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root'),
      validateOwner: async watch => {
        const stored = await storage.mailFollowUpStore!.get(watch.id);
        if (!stored || stored.watch.revision !== watch.revision) throw new Error('The reply watch changed.');
        const tokenId = stored.reply_preparation_owner_token_id ?? stored.owner_token_id;
        const current = () => {
          const token = preapproval.handlers.clientTokens.get(tokenId);
          requirePreapprovalOwner({ client_kind: 'webclient', client_token_id: tokenId,
            instance_id: token?.metadata?.instance_id } as import('../ws-server.js').WsClient, preapproval.handlers.clientTokens, storage.serverInstanceId);
        };
        current(); return current;
      },
      threadChat: async reply => {
        const linked = await mailWorkService.threadChat({ email: { slug: reply.slug, record_id: reply.record_id } });
        return linked.state === 'ready' ? { chat_session_id: linked.chat_session_id, title: linked.title } : null;
      },
      send: args => sendReplyPreparationTurn(app.chatDeps!, args),
      answered: async (sessionId, turnId) => (await app.chatDeps!.store.listRecentConversational(sessionId, 10))
        .some(message => message.role === 'assistant' && message.turn_id === turnId && message.content.trim().length > 0),
    }) : undefined;
  // D-408 slice 8 — a Chat set to prepare an answer when a reply arrives runs one read-only turn per burst of replies,
  // a few a day, kept with the paired owner who turned it on; same run conditions and quiet hours as the alerts.
  const mailThreadReplyPrepare = mailWorkService && mailThreadReplyPrepareStore && app.chatDeps && storage.auditLog
    && execution.notificationBlock && preapproval
    ? createMailThreadReplyPrepareRuntime({ store: mailThreadReplyPrepareStore, threadHeld: aiAutomationHolds,
      newReplies: (sessionId, after) => mailWorkService.newRepliesForChat(sessionId, after),
      validateOwner: tokenId => {
        const current = () => {
          const token = preapproval.handlers.clientTokens.get(tokenId);
          requirePreapprovalOwner({ client_kind: 'webclient', client_token_id: tokenId,
            instance_id: token?.metadata?.instance_id } as import('../ws-server.js').WsClient, preapproval.handlers.clientTokens, storage.serverInstanceId);
        };
        current(); return current;
      },
      title: sessionId => app.chatDeps!.store.getSession(sessionId)?.title,
      send: args => sendReplyPreparationTurn(app.chatDeps!, args),
      answered: async (sessionId, turnId) => (await app.chatDeps!.store.listRecentConversational(sessionId, 10))
        .some(message => message.role === 'assistant' && message.turn_id === turnId && message.content.trim().length > 0),
      auditLog: storage.auditLog, notifier: execution.notificationBlock,
      canRun: () => mailFollowUpsRunning && (app.isVaultUnlocked?.() ?? !app.keys) && !(app.serverState?.isPaused() ?? false),
      isQuiet: at => shouldSuppressForQuietHours({ policy: storage.quietHoursStore?.read() ?? defaultQuietHoursPolicy(), instant: at,
        timeZone: resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone) }),
      getPublicBaseUrl: () => storage.publicAddress.baseUrl('root'),
    }) : undefined;

  // D-403 — what takes space, by kind, and the purge the owner runs. Only with a database. One
  // service: the owner's rpc reads it, and the disk notice names the kind that grew most from it.
  const ownerStorage = storage.db ? createOwnerStorage({
    db: storage.db,
    records: storage.recordsStore,
    packName: (owner) => bundledPackName(owner, rpc.packInstallDeps?.packDir),
    gates: () => storage.gateRegistry?.all().map((gate) => { const info = gate.info(); return { surface: info.surface, used: info.used }; }) ?? [],
    disk: () => storage.diskRoom.read(),
    // A Records kind's own `date` goes by the owner's calendar day.
    timeZone: () => resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone),
    // D-403 slice 5 — conversations last active before a date, each through the owner's own delete.
    conversations: createConversationsPurge({ db: storage.db,
      deleteConversation: () => (app.chatDeps ? (id: string) => deleteChatSession(app.chatDeps!, id, { audit: false }) : undefined) }),
    // Webhook deliveries past their replay protection, and the visits to the public pages and links.
    webhooks: () => app.webhookDeliveryStoreRef,
    visits: createVisitsPurge(storage.db),
    // D-403 slice 4 — a mailbox's or a calendar's copies from before a date, and its sync start date moved there.
    copies: createCopiesPurge({ db: storage.db, registry: collection.collectionRegistry,
      ...(app.cacheBlobs ? { blobs: app.cacheBlobs } : {}),
      // Moving a start date back: under the collection's own lock, the writes, then its stack's own
      // stop and start, so the next listing lists the window again.
      restart: restartUnderCollectionLock((platform) => (platform === 'mail' ? collection.mailStack?.enrollDeps : collection.calendarStack?.enrollDeps),
        (message) => console.warn(`[storage] ${message}`)) }),
    // Received files whose original stays elsewhere and that nothing uses (`fileUsage`, below). Both
    // are looked up as a purge runs, not here: nothing at composition may ask the registry.
    receivedFiles: createReceivedFilesPurge({ db: storage.db,
      files: () => collection.collectionRegistry.get('file', 'received') as ReceivedFilesTarget | undefined,
      usage: () => fileUsage, ...(app.cacheBlobs ? { blobs: app.cacheBlobs } : {}) }),
    ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
  }) : undefined;

  // D-403 — one check of everything besides a conversation that uses a received file
  // (`storage/file-usage.ts`): Data → Files names each use before a delete, and refuses one while a
  // send or a run still needs the file.
  const recipeNameOf = (id: string): string | undefined => {
    const name = (storage.recipeStore.get(id) as { metadata?: { name?: unknown } } | null)?.metadata?.name;
    return typeof name === 'string' && name ? name : undefined;
  };
  const fileUsage = storage.db ? createFileUsage({
    // Looked up as a file is checked, not here: nothing at composition may ask the registry.
    rootId: (id) => (collection.collectionRegistry.get('file', 'received') as
      import('../collections/file/inbound-file-collection.js').InboundFileCollection | undefined)?.attachmentLifecycle?.rootId(id) ?? id,
    log: (message, err) => console.warn(`[storage] ${message}`, err instanceof Error ? err.message : String(err)),
    sources: [
      ...(dishDeps ? [dishFileUses({ dishes: dishDeps.store, ...(dishDeps.groupStore ? { groups: dishDeps.groupStore } : {}),
        recipeName: recipeNameOf })] : []),
      draftFileUses({ db: storage.db, ownerId: storage.serverInstanceId,
        get: (draft_id) => storage.preapprovalStorage.drafts.get({ draft_id },
          { owner_id: storage.serverInstanceId, contract_id: null, validate: () => {} }),
        log: (message, err) => console.warn(`[storage] ${message}`, err instanceof Error ? err.message : String(err)) }),
      ...(storage.mailFollowUpSendStore ? [replyWatchSendFileUses({ activeIds: () => storage.mailFollowUpSendStore!.activeIds(),
        get: (id) => storage.mailFollowUpSendStore!.get(id) })] : []),
      reviewedSendFileUses({ db: storage.db }),
      mailFactFileUses({ db: storage.db }),
      linkFileUses({ db: storage.db,
        contactName: (email) => app.contactStoreRef?.get(email)?.name ?? undefined,
        entityTitle: (kind, id) => {
          const work = storage.workEntityStoreRef;
          const entity = !work ? null : kind === 'task' ? work.readTask(id) : kind === 'project' ? work.readProject(id)
            : kind === 'note' ? work.readNote(id) : kind === 'commitment' ? work.readCommitment(id)
              : kind === 'booking' ? work.readBooking(id) : kind === 'asset' ? work.readAsset(id) : null;
          const title = (entity as { title?: unknown; name?: unknown } | null)?.title ?? (entity as { name?: unknown } | null)?.name;
          return typeof title === 'string' && title ? title : undefined;
        } }),
      ...(storage.workEntityStoreRef ? [assetFileUses({ db: storage.db, listAssets: (query) => storage.workEntityStoreRef!.listAssets(query) })] : []),
      suggestionFileUses({ listProposed: (query) => createProactiveProposalStore(storage.db!).list({ state: 'proposed', ...query }) }),
      recordsFileUses({ db: storage.db, packName: (owner) => bundledPackName(owner, rpc.packInstallDeps?.packDir) }),
      recipeTemplateFileUses({ ids: () => storage.recipeStore.ids(), get: (id) => storage.recipeStore.get(id) }),
      downloadLinkFileUses({ db: storage.db }),
      ...(execution.executeDeps.gatedActionStore && execution.executeDeps.checkpointStore
        ? [pausedRunFileUses({ gated: execution.executeDeps.gatedActionStore, checkpoints: execution.executeDeps.checkpointStore,
          recipeName: recipeNameOf })] : []),
    ],
  }) : undefined;

  // D-425 § 2 and D-426 § 5 — bound now, and the ones asked for: a port of
  // ours held by something else for the moment is ours again after a restart.
  const ownPorts = () => [
    ...listenerCoordinator.status().filter((status) => status.listening).map((status) => status.port),
    port, boundPublicPort, requestedPublicPort,
  ];

  // D-426 — the public listener reads the list the owner edits and checks
  // the same pause switch as Reception itself, on every visit.
  const receptionPrograms = storage.db && exposureDeps && receptionRpcDeps
    ? createReceptionProgramStore(storage.db, receptionRpcDeps.now) : undefined;
  const staffPrograms = storage.db && exposureDeps && receptionRpcDeps
    ? createStaffProgramStore(storage.db, storage.hostnameRegistryStore, receptionRpcDeps.getPepper) : undefined;
  const receptionPaused = () => app.serverState?.isPaused() ?? receptionPortDeps?.isPaused?.() ?? false;

  const serverHandlerSet = createServerHandlerSet({
    ...(recipeRegressionDeps ? { recipeRegressionDeps } : {}),
    ...(recipeRunCaptureDeps ? { recipeRunCaptureDeps } : {}),
    ...(recipeReleaseDeps ? { recipeReleaseDeps } : {}),
    ...(automationRehearsalDeps ? { automationRehearsalDeps } : {}),
    ...(arrivalOffersRpcDeps ? { arrivalOffersRpcDeps } : {}),
    ...(imports && app.clientTokensRef ? { importsRpcDeps: { imports, clientTokens: app.clientTokensRef } } : {}),
    ...(goals && app.clientTokensRef ? { goalsRpcDeps: { goals: goals.service, opportunities: goals.opportunities, clientTokens: app.clientTokensRef } } : {}),
    ...(arrivalSuggestionsRpcDeps ? { arrivalSuggestionsRpcDeps } : {}),
    ...(permissionRegressionDeps ? { permissionRegressionDeps } : {}),
    ...(packUpdateDeps ? { packUpdateDeps } : {}),
    ...(preapproval ? { preapprovalDeps: preapproval.handlers } : {}),
    ...(webclientBundle ? { webclientBundle } : {}),
    executeDeps: execution.executeDeps,
    pairing: storage.pairing,
    // Slice 3b — first-boot server-vault enrollment at /auth/pair. Both
    // are live: `app.keys` is the KeyManager; the keyStore getter reads
    // the (lazily-booted) signing identity at call time.
    ...(app.keys ? { keys: app.keys } : {}),
    ...(app.keys ? { database: storage.db } : {}),
    getServerKeyStore: () => storage.signingIdentity?.keyStore,
    // Schedule-creation pack refusal. Augmented HERE rather than where
    // `scheduleDeps` is built: the maintenance composer holds neither the
    // contract store nor the manifest registry, and threading both through it
    // to reach one predicate would widen a deliberately narrow context.
    //
    // ⚠ Only the pack dep is added — `recipeStore` is left off on purpose. It
    // would switch on the dormant existence check as a side effect, and that
    // dormancy is documented as deliberate for the legacy UI path.
    scheduleDeps: scheduleDeps && contractStore
      ? {
          ...scheduleDeps,
          // The same factory the `core.schedule.recipe` step composes with.
          missingPackDepsForRecipe: createMissingPackDepsForRecipe(
            storage.recipeStore,
            () => contractStore.scan('installed_pack', []),
            (slug: string) => execution.executorConfig.manifests.get(slug),
          ),
        }
      : scheduleDeps,
    ...(dishDeps ? { dishDeps } : {}),
    ...(eventTriggersBundle
      ? { triggersDeps: eventTriggersBundle.triggersDeps }
      : {}),
    // "Watch this element" — scaffold + save a local notify recipe; the
    // reconciler (above, on recipeStore.setOnMutated) materializes the watch
    // trigger DISARMED (the user arms it in #automation — D-179 P5c). Gated
    // on the event-trigger bundle being present: without the reconciler a
    // saved recipe would never materialize a trigger row at all.
    ...(eventTriggersBundle
      ? { elementWatchDeps: { recipeStore: execution.executeDeps.recipeStore } }
      : {}),
    ...(rpc.autoRunDeps ? { autoRunDeps: { ...rpc.autoRunDeps,
      ...(preapproval ? { preapprovalStatus: preapproval.autoRunStatus } : {}),
    } } : {}),
    ...(watchBundle ? { watchDeps: watchBundle.watchDeps } : {}),
    // Scope-B (D-108/D-109) — the live `server.archive.*` runtime,
    // assembled upstream (start-lifecycle-recovery-pre-listener-runtime)
    // where the restart-drain lifecycle + db + version + exit coexist.
    ...(archiveDeps ? { archiveDeps: { ...archiveDeps, fileRecovery: collection.inboundFileCollection } } : {}),
    // D-172 resumable uploads — wire the webclient upload service (built in
    // compose-collection-context where the CAS + file collection are born) so
    // the `upload.*` rpc + the binary `/ws/upload` socket dispatch. Absent on a
    // db-less / no-CAS boot ⇒ the rpc 501s + `/ws/upload` 503-closes.
    ...(collection.uploadService
      ? { uploadDeps: { service: collection.uploadService } }
      : {}),
    // M4 archive download — the binary `/ws/download` socket streams a finished
    // export off disk. Built alongside the upload service (data dir lives there);
    // absent on a db-less boot ⇒ `/ws/download` 503-closes.
    ...(collection.downloadService
      ? { downloadDeps: { service: collection.downloadService } }
      : {}),
    // M4b.1 archive upload (no-SSH migrate) — the binary `/ws/archive-upload`
    // socket lands a resumable upload + STAGES it under `exports/` for
    // `server.archive.import`. Db-gated like the download service; absent on a
    // db-less boot ⇒ the rpc 501s + `/ws/archive-upload` 503-closes.
    ...(collection.archiveUploadService
      ? { archiveUploadDeps: { service: collection.archiveUploadService } }
      : {}),
    cacheDeps: app.cacheDeps,
    sharedDeps: app.sharedDeps,
    authDeps: app.authDeps,
    migrateDeps,
    llmConfigManager: app.llmManager,
    llmProbe: {
      adapters: app.llmAdapterRegistry,
      quota: app.llmQuota,
      embeddingsAdapters: app.llmEmbeddingsAdapterRegistry,
      // D-262 § B7 — the SAME registry the runtime transcribes with, so the
      // Test button proves the path that will actually run.
      transcriptionAdapters: app.llmTranscriptionAdapterRegistry,
    },
    sellerStore: app.sellerStoreRef,
    sellerOrderStore: app.sellerOrderStoreRef,
    ...(app.webhookIngressStoreRef
      ? {
          webhookIngressDeps: {
            store: app.webhookIngressStoreRef,
            profileCapabilities: webhookProfileCapabilities,
            profilePolicies: BUILTIN_WEBHOOK_PROFILE_POLICIES,
            ...(app.webhookDeliveryStoreRef
              ? { deliveryStore: app.webhookDeliveryStoreRef }
              : {}),
            ...(webhookExpectationAlerts ? { deliveryExpectations } : {}),
            ...(webhookDeadLetters ? { deadLetters: webhookDeadLetters } : {}),
            ...(app.webhookConsumerStoreRef
              ? {
                  countConsumerBindings: (ingressId: string): number =>
                    app.webhookConsumerStoreRef!.listBindings()
                      .filter((binding) => binding.ingress_id === ingressId).length,
                }
              : {}),
            ...(webhookTestDelivery ? { testDelivery: webhookTestDelivery } : {}),
            // D-201 Slice 10X — each webhook's recipes and their doors for its
            // card, and its switch making them (the owner's control).
            ...(webhookDoorDeps && app.webhookConsumerStoreRef
              ? {
                  recipeDoors: createWebhookIngressDoors({
                    consumerStore: app.webhookConsumerStoreRef,
                    recipeOf: (recipeId: string) => execution.executeDeps.recipeStore.get(recipeId),
                    door: webhookDoorDeps,
                  }),
                }
              : {}),
            ...(webhookManagedRegistration
              ? { managedRegistration: webhookManagedRegistration }
              : {}),
            ...(app.connectionStoreRef
              ? {
                  // D-201 Slice 10AW (10AS finding 8) — of the kind the profile pairs with.
                  pairedConnectionAvailable: (pairedConnectionId: string, kind: WebhookPairedConnectionKind): boolean =>
                    app.connectionStoreRef!.get(kind, pairedConnectionId) !== null,
                }
              : {}),
            runtimeReadiness: webhookRuntimeReadiness,
          },
        }
      : {}),
    sellerContractStore: app.contractStoreRef,
    sellerInboundTokenStore: app.chatInboundTokenStoreRef,
    sellerClaimStore: app.sellerClaimStoreRef,
    sellerRecordsStore: storage.recordsStore,
    runtimeConfig,
    bootstrapDeps,
    serverId: storage.serverInstanceId,
    pairedInstances: storage.pairedInstances,
    ...(storage.auditLog ? { pairRevokeAuditLog: storage.auditLog } : {}),
    // D-175 P5 — recued.com account binding pair-RPC. The manager is
    // built in compose-storage-context against the booted signing
    // identity (proof + binding-credential storage) + the signed audit
    // sink; forward it as the handler dep.
    accountBindingDeps: { manager: storage.accountBindingManager },
    // D-175 P8 — Pro convenience status pair-RPC. The provisioner reads
    // the binding (secret-free) + gates on the Pro entitlement seam
    // (pending until the cloud entitlement-mint endpoint lands).
    proConvenienceDeps: { provisioner: storage.proConvenienceProvisioner },
    // R27 delta-B — DDNS pause/resume pair-RPC. The deps (local publish flag +
    // handle-state target + lazily-bound cloud-pause client) are built in
    // compose-storage-context against the booted signing identity.
    ddnsDeps: storage.ddnsHandlerDeps,
    // Supervision feature — owner-only `supervision.*` (cli-daemon keep-alive).
    // The stack (store + supervisor + getManifest) is composed in
    // compose-collection-context; absent on a db-less boot.
    supervisionDeps: collection.supervisionStack?.rpcDeps,
    // D-178 — owner-only release update-check. The trusted release pubkey is
    // empty pre-GA, so this resolves to `not-configured` until the signing
    // identity is wired (slice 3+); undefined on an unsupported platform.
    ...(releaseCheckDeps
      ? {
          updateDeps: {
            releaseCheckDeps,
            modeDeps: updateModeDeps,
            afterUpdate: createAfterUpdateStore(storage.db),
            ...(updateApplyDeps ? { applyDeps: updateApplyDeps } : {}),
            // D-257 — `update.apply` returns `applying` and the outcome comes
            // back on the bus. WITHOUT THIS WIRE the rpc answers immediately and
            // nothing ever reports the result, which is worse than the
            // 30s-timeout bug it replaces: the UI would sit on "applying"
            // forever. Same emit seam the contract handler uses.
            broadcast: (event) => rpc.observabilityBundle.eventsDeps.bus.emit(event),
          },
        }
      : {}),
    recoveryKeyCheck: storage.recoveryKeyCheck,
    // The WS enrollment twin gets the SAME encryption handles as the HTTP
    // `/auth/pair` door above. It previously got only the check store, so
    // enrolling over WS opened the gate on a plaintext database.
    ...(app.keys
      ? {
          recoveryVaultDeps: {
            keys: app.keys,
            database: storage.db,
            getServerKeyStore: () => storage.signingIdentity?.keyStore,
          },
        }
      : {}),
    ...(clientTokens ? { clientTokens } : {}),
    pressureDeps,
    oauthClientConfigDeps: collection.oauthClientConfigDeps,
    ...(collection.oauthAppConfigDeps
      ? { oauthAppConfigDeps: collection.oauthAppConfigDeps }
      : {}),
    lifecycleHandlers: lifecycle?.handlerSlice,
    lifecycleState: lifecycle ? () => lifecycle.machine.state : undefined,
    collectionDeps,
    ...(webhookProfileListener ? { webhookProfileListener } : {}),
    ...(vendorWebhookListener ? { vendorWebhookListener } : {}),
    ...(connectionWebhookListener ? { connectionWebhookListener } : {}),
    triggerTestRpcDeps: { watcherDispatcher: collection.watcherDispatcher },
    recipeListDeps: rpc.observabilityBundle.recipeListDeps,
    recipeSaveDeps: {
      store: rpc.observabilityBundle.recipeListDeps.store,
      ...(app.webhookConsumerStoreRef
        ? { webhookConsumerStore: app.webhookConsumerStoreRef }
        : {}),
      // D-209 #1 W2b — a webhook-declaring save mints the recipe's door
      // after the cross-store save commits; status/arm read it back.
      ...(webhookDoorDeps ? { webhookDoor: webhookDoorDeps } : {}),
      // D-220 Slice A2b — arming a `form_response.accepted` trigger onto a LIVE
      // form whose fields contradict the recipe's `requires_form_fields` is
      // refused at save. Reads the endpoint registry directly: `include_revoked`
      // is deliberately NOT set, so a revoked form reads as absent — there is
      // nothing live to contradict, and re-creating the form is gated by A2c.
      // ⛔ Built by the SHARED factory, not an inline closure: the MCP save path
      // needs the identical reader, and a second copy is how the two save paths
      // drifted in the first place (finding 3.2).
      ...(storage.publicEndpointRegistryStoreRef
        ? {
            formDefinitionReader: createFormDefinitionReader(
              (filter) => storage.publicEndpointRegistryStoreRef!.list(filter),
              parseIntakeFormConfig,
            ),
          }
        : {}),
    },
    ...(recipeRunnabilityDeps ? { recipeRunnabilityDeps } : {}),
    approvalDeps: rpc.observabilityBundle.approvalDeps,
    ...(app.annotationDeps ? { annotationDeps: app.annotationDeps } : {}),
    ...(app.contactStoreRef
      ? { contactDeps: buildContactDeps(app.contactStoreRef, storage.recordsStore, app, contactMailAutomationStore, contactStopListStore) }
      : {}),
    ...(rpc.contactMergeDeps ? { contactMergeDeps: rpc.contactMergeDeps } : {}),
    ...(app.connectionStoreRef
      ? {
          connectionDeps: {
            store: app.connectionStoreRef,
            mailAccountCapabilities: (slug: string) => {
              const mailbox = storage.db ? createInstanceStore({ db: storage.db }).get('mail', slug) : undefined;
              return mailAccountCapabilities(mailbox?.adapter_type ?? '');
            },
            authenticationRepairTargets: (name: string) => [
              ...(storage.workEntityStoreRef?.listSources('file') ?? [])
                .filter(source => source.source_kind === 'connection' && sourceIdConnectionName(source.id) === name)
                .map(source => ({ kind: 'file_source' as const, source_id: source.id })),
              ...(storage.db ? createInstanceStore({ db: storage.db }).list() : [])
                .filter(row => (row.platform === 'mail' || row.platform === 'calendar') && collectionOAuthSourceName(row.config) === name)
                .map(row => ({ kind: 'collection' as const, platform: row.platform as 'mail' | 'calendar', slug: row.slug })),
            ],
            ...(collection.oauthAppConfigDeps ? { oauthAppConfig: collection.oauthAppConfigDeps.store } : {}),
            ...(authenticationRepairSnapshot ? { authenticationRepairs: async () => (await authenticationRepairSnapshot()).worklist } : {}),
            ...(authenticationAlertStore ? { authenticationHistory: async query => {
              const page = authenticationAlertStore.history(query);
              return collection.oauthAppConfigDeps?.renewal ? collection.oauthAppConfigDeps.renewal.history(page) : page;
            }, authenticationHistoryExport: async query => authenticationAlertStore.export(query) } : {}),
            ...(authenticationAccess ? { authenticationAccess } : {}),
            // D-320 phase 3 (3b) — a deleted connection moves the webhook doors
            // that named it, as a change to a pack's connections does.
            ...(followPackConnectionsWebhookDoors
              ? { webhookDoorsMoved: followPackConnectionsWebhookDoors }
              : {}),
            // Owner-triggered "Suggest and guide" uses the live configured AI
            // route and shared quota, but receives only the minimized prompt
            // built by `connection-setup-guide.ts`. It never fetches the URL
            // and never writes through the connection store.
            setupGuide: {
              generate: async (prompt: string): Promise<string> => {
                const config = app.resolveLlmConfig();
                if (!config) {
                  throw new RpcError(
                    'not_configured',
                    'Set up an AI provider in Settings → AI before asking for a connection guide.',
                    503,
                    'collection.connection.suggestSetup',
                  );
                }
                const body = await executeLLM(
                  CONNECTION_SETUP_GUIDE_MANIFEST,
                  {
                    'llm.data': prompt,
                    'llm.template_type': 'connection setup guide json',
                    'llm.tone': 'clear and cautious',
                  },
                  {
                    config,
                    adapters: app.llmAdapterRegistry,
                    quota: app.llmQuota,
                    tabProbe: app.emptyTabProbe,
                    webChatSupported: false,
                    // D-250 § D — owner-triggered one-off, but it is still the owner's
                    // provider spend, so it counts toward their daily budget like every
                    // other call. Previously reported nothing at all.
                    onTokenUsage: (u) => { app.llmManager?.addUsage(u.total_tokens); },
                    timeout_ms: CONNECTION_SETUP_GUIDE_TIMEOUT_MS,
                  },
                );
                const content = (body as { content?: unknown })?.content;
                return typeof content === 'string' ? content : JSON.stringify(body);
              },
            },
            ...connectionGeneratedPackDeps,
            ...(app.enrichmentCascadeRef
              ? {
                  cascadeForConnectionDelete: (
                    kind: 'api' | 'mcp' | 'notification',
                    name: string,
                    vendor?: string,
                  ): void => {
                    app.enrichmentCascadeRef!.cascadeForConnectionDelete(
                      kind,
                      name,
                      vendor,
                    );
                  },
                }
              : {}),
            // D-192 source-data-removal — the opt-in teardown purge. Pre-bind
            // the per-Source purge stores so `handleConnectionDelete` fans the
            // hard-delete over the connection's registry Sources when the user
            // checks "also remove the mirrored data". Wired only when the whole
            // warehouse quorum is present (dbless / partial harnesses skip it —
            // the delete then leaves the mirror data in place). `auditLog`
            // records the `source_data_purged` provenance row.
            ...(storage.db &&
            storage.workEntityStoreRef &&
            app.fileMetaStoreRef &&
            app.annotationStoreRef &&
            app.enrichmentStoreRef &&
            app.workEntityEdgeStoreRef
              ? {
                  purgeConnectionData: (purgeInput: {
                    connection_name: string;
                    vendor?: string;
                    messenger_vendor?: string;
                  }): ConnectionDataPurgeSummary =>
                    runPurgeConnectionData(purgeInput, {
                      db: storage.db!,
                      workEntityStore: storage.workEntityStoreRef!,
                      fileMetaStore: app.fileMetaStoreRef!,
                      annotationStore: app.annotationStoreRef!,
                      enrichmentStore: app.enrichmentStoreRef!,
                      edges: app.workEntityEdgeStoreRef!,
                      // D-192 slice 3b — the D-190 CRM mirror (per-connection
                      // prefix cut). Optional: absent for non-CRM warehouses.
                      ...(app.crmRecordMirrorStoreRef
                        ? { crmRecordMirror: app.crmRecordMirrorStoreRef }
                        : {}),
                      ...(app.housekeepingStateRef ? { readingState: app.housekeepingStateRef } : {}),
                      resolveVendorRegistry: () => liveVendorRegistry(storage.localManifestStore),
                      // D-192 slice 4 — the D-138 contact store, for the messenger
                      // contact-link retract leg. Optional (dbless skips it).
                      ...(app.contactStoreRef ? { contactStore: app.contactStoreRef } : {}),
                    }),
                }
              : {}),
            // D-192 source-data-removal slice 3c — the read-only "[N] records"
            // removal-preview count (the COUNT twin of the purge above). Smaller
            // quorum: the work-entity registry + file mirror COUNTs (+ the
            // optional CRM mirror) — no db / annotation / edge stores, since it
            // never deletes. Absent → the preview rpc returns 0.
            ...(storage.workEntityStoreRef && app.fileMetaStoreRef
              ? {
                  previewConnectionPurgeCount: (previewInput: {
                    connection_name: string;
                    vendor?: string;
                    messenger_vendor?: string;
                  }): number =>
                    runPreviewConnectionPurgeCount(previewInput, {
                      workEntityStore: storage.workEntityStoreRef!,
                      fileMetaStore: app.fileMetaStoreRef!,
                      ...(app.crmRecordMirrorStoreRef
                        ? { crmRecordMirror: app.crmRecordMirrorStoreRef }
                        : {}),
                      resolveVendorRegistry: () => liveVendorRegistry(storage.localManifestStore),
                      // D-192 slice 4 — the D-138 contact store, for the messenger
                      // contact-link count leg (mirrors the purge quorum).
                      ...(app.contactStoreRef ? { contactStore: app.contactStoreRef } : {}),
                    }),
                }
              : {}),
            ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
            // D-165 follow-on — operation-group grant management. Wires the
            // durable grant store + the LIVE profile instance the gateway reads
            // (`execution.connectionOperationProfileStore`) so a grant/revoke
            // re-derives that exact profile (write→ask reachable next dispatch).
            // `getCatalogManifest` resolves a connection's vendor to its catalog
            // (`CATALOG_VENDOR_SLUGS`: hubspot / salesforce); a vendor with no
            // catalog returns undefined → the grant rpcs reject it.
            ...(app.contractGrantStoreRef && execution.connectionOperationProfileStore
              ? {
                  operationGrants: {
                    store: app.contractGrantStoreRef,
                    profileStore: execution.connectionOperationProfileStore,
                    getCatalogManifest: (vendor) => {
                      const slug = catalogSlugForVendor(vendor);
                      return slug
                        ? execution.executorConfig.manifests.get(slug)
                        : undefined;
                    },
                    // D-170 gap #2 — resolve a connection bound to a private/local
                    // composition catalog → its manifest (the install-recorded binding
                    // by connection name + the SAME live manifest registry the gateway
                    // resolves through), so the grant rpcs admit a local-catalog
                    // connection + the re-seed derives its profile.
                    ...(app.connectionCatalogBindingStoreRef
                      ? {
                          resolveLocalCatalog: (name: string) => {
                            const slug =
                              app.connectionCatalogBindingStoreRef!.resolveCatalogSlug(name);
                            return slug
                              ? execution.executorConfig.manifests.get(slug)
                              : undefined;
                          },
                        }
                      : {}),
                  },
                }
              : {}),
            // D-194 #6 — the connection-precise "Used by packs" set for the
            // connection-detail list. Reads the SAME grant store as
            // `operationGrants`, but needs no catalog/profile machinery — just the
            // pack ids granted on a connection name. Guarded on the grant store
            // alone so it lights up even where the profile store is absent.
            // D-320 §4 — and the packs whose list holds it (most write no grant),
            // and which of them use it by default.
            ...connectionPackUsageDeps({
              ...(app.contractGrantStoreRef ? { grantStore: app.contractGrantStoreRef } : {}),
              ...(app.contractStoreRef ? { contractStore: app.contractStoreRef } : {}),
              // D-320 slice 2h — "· its default" by the run's own rule.
              ...(app.connectionStoreRef
                ? { isSetUp: (name: string) => app.connectionStoreRef!.list().some((row) => row.name === name) }
                : {}),
            }),
            // D-192 S5 — the live merged vendor registry (built-ins + installed
            // packs) so `handleConnectionList` can stamp each api row's
            // `supports_engagement_health`, lighting up the engagement-health
            // toggle for a pack-declared CRM (e.g. Dynamics), not just the
            // built-in hubspot/salesforce. Wired unconditionally: an absent
            // manifest store degrades to the built-ins (the same registry the
            // engagement-health data rpc gates on).
            resolveVendorRegistry: () => liveVendorRegistry(storage.localManifestStore),
            // D-165 enroll-host #1 — vendor OAuth-start. Rides the shared
            // `vendorOAuth` stores constructed above so the start rpc and the
            // `/oauth/complete` handler operate over one flow + result map.
            // Gated on the booted signing identity (the state signer); absent
            // → the start rpc rejects `not_configured`. `vendorOAuthResult`
            // (slice 3) rides the SAME shared `resultStore` the
            // `/oauth/complete` port handler writes, so the owner-bound
            // `takeVendorOAuthResult` rpc consumes exactly what the completion
            // stashed — gated on the `claim_secret` the start rpc handed the
            // originating client.
            ...(vendorOAuth
              ? {
                  vendorOAuthStart: {
                    identity: vendorOAuth.identity,
                    flowStore: vendorOAuth.flowStore,
                    serverPublicUrl: vendorOAuth.serverPublicUrl,
                    // Fork 1 — request a registered vendor's installed packs'
                    // required scopes on top of its const floor (lazy: only
                    // evaluated when the client passes no explicit set).
                    // Those of the service this sign-in is for: a connection to one of a
                    // vendor's services can't serve the packs of another.
                    installedPackScopeUnion: (vendor) =>
                      managedOAuthRequiredScopes(
                        installedPackSignInNeeds(app.contractStoreRef, (slug) => execution.executeDeps?.executorConfig.manifests.get(slug)),
                        vendor,
                        getVendorProvider(vendor)?.default_base_url ?? '',
                      ),
                  },
                  vendorOAuthResult: {
                    resultStore: vendorOAuth.resultStore,
                  },
                }
              : {}),
            // D-322 — the execution context uses this same live broker service.
            ...(app.managedOAuth ? { managedOAuth: app.managedOAuth } : {}),
            ...(collection.collectionAuthentication ? { collectionAuthentication: collection.collectionAuthentication } : {}),
            ...(collection.collectionOAuthAppSwitch ? { collectionOAuthAppSwitch: collection.collectionOAuthAppSwitch } : {}),
            ...(app.managedOAuthConsumers ? { assertCollectionUnreferenced: app.managedOAuthConsumers.assertUnreferenced } : {}),
            // R2 build step 4c.4 — enroll/delete/grant/revoke fan a fresh
            // runnability snapshot after the mutation commits.
            ...(recipeRunnabilityBroadcaster
              ? { recipeRunnabilityBroadcast: recipeRunnabilityBroadcaster }
              : {}),
          },
        }
      : {}),
    // D-166 override-write path — `collection.contract.*` override authoring.
    // Same `app.contractStoreRef` the gateway's override-tightening scan reads
    // (wired into the execution context at 4d.4), so an authored override
    // tightens the next dispatch with no reseed. `getManifest` resolves a
    // catalog-form manifest by the override's `ingredient_id` slug for the
    // declared-operation validation gate. Absent (no db) → the three methods
    // return `not_configured`.
    ...(app.contractStoreRef
      ? {
          contractDeps: {
            store: app.contractStoreRef,
            // D-329 §3.4 — the write rules an AI's approvals teach.
            writeRules: storage.writeRuleStore,
            // D-348 — the chains the owner's approvals teach, each call named as its approval names it.
            chainRules: storage.chainRuleStore,
            // D-410 slice 9, part 2 — whether an op's proof stands, for the words a lift is chosen with.
            ...(storage.opProofStore !== undefined ? { opProofs: storage.opProofStore } : {}),
            // D-410 slice 9, piece 3 — and how many of its actions ran on the owner's word, for its row.
            ...(storage.ownerWordLedgerStore !== undefined ? { ownerWord: storage.ownerWordLedgerStore } : {}),
            nameChainCall: (signature) => chainCallName(signature, (slug) => execution.executorConfig.manifests.get(slug)),
            // ... and the values it names as its approval card does, on the owner's clock.
            labelChainCall: (signature) => chainCallPinLabels(signature, app.internalRegistryRef,
              resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone),
              execution.executeDeps.listSendCapableMailboxes),
            // D-335 slice F — passes for Browser Toolkit writes.
            browserPasses: storage.browserPassStore,
            // D-341 slices B1/B2 — triggers' standing pre-approvals, through the granter the
            // resumer grants an ask's answer with.
            triggerPreapprovals: storage.triggerPreapprovalStore,
            triggerPreapprovalGranter,
            // D-402 slice F4 — callers' pre-approvals listed by their recipe's name and the AI app's.
            triggerPreapprovalRecipes: execution.executeDeps.recipeStore,
            ...(app.chatInboundTokenStoreRef !== undefined && app.chatInboundTokenStoreRef !== null ? { aiAppNameOf: (contract_id: string) =>
              app.chatInboundTokenStoreRef!.listTokens().find((token) => token.contract_id === contract_id && token.revoked_at === null)?.label } : {}),
            ...(approvalAhead ? { approvalAhead } : {}),
            ...(signInMail !== undefined ? { signInMail } : {}),
            ...(storage.db ? { appCalls: createAppCalls(storage.db) } : {}),
            // D-335 slice Z — the logins remembered for browser steps.
            browserLogins: storage.browserLoginStore,
            // D-402 slice H5 — each by the browser it was saved in, named as its owner named it.
            browserNameOf: (browser_id: string) => execution.executeDeps.executorConfig.bridgeDispatcherRef?.()?.listBrowsers?.()
              .find((browser) => browser.browser_id === browser_id)?.name,
            // D-402 slice H4d — each pass by the browser it was granted in, one no longer paired said to be.
            browserPassBrowserOf: browserPassBrowserFrom(() => execution.executeDeps.executorConfig.bridgeDispatcherRef?.()),
            // D-247 D11 — the recipe roster for the op row's STATIC half. Without
            // it `could` is empty everywhere and the row silently degrades to the
            // usage half alone, which is the shape that cannot tell "no recipe
            // reaches this" from "we did not look".
            recipeStore: execution.executeDeps.recipeStore,
            // D-247 D13 — the coverage ledger's read side.
            ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
            // D-177 N.14.8 fork 3 (owner: "surface") — the suggestion card's
            // counter-evidence: how often the owner REFUSED this door over the
            // learner's own lookback. Evidence only; it gates nothing.
            countDoorRejects: (door_contract_id, since_ms) =>
              receptionInboxSubviewStore.countRejectsForDoor(door_contract_id, since_ms),
            getManifest: (slug: string) => execution.executorConfig.manifests.get(slug),
            // Slice A2 — enumerate the registry for `listCatalogOperations`. The
            // handler filters to catalog-form + projects; this just yields every
            // loaded manifest (slugs() → get(), dropping any null).
            listManifests: () => {
              const registry = execution.executorConfig.manifests;
              return registry.slugs().flatMap((slug) => {
                const manifest = registry.get(slug);
                return manifest ? [manifest] : [];
              });
            },
            madePackSource: sourceOfMadePack,
            // D-171 — emit `contract_definition` lifecycle (mint / revoke) on the
            // D-121 bus so paired clients' Contracts inspector + the MCP-door
            // Advanced cap/expiry summary re-list off the authoritative signal
            // (dropping the `chat.inbound_token_changed` proxy). The bus stamps
            // the cursor; `eventsDeps.bus` is always composed in production.
            // D-177 N.13 (P6c): the suggestion accept/dismiss rides the same
            // seam for its `delegation_rule_suggestion_resolved` fan-out.
            broadcast: (event: ContractBroadcastEvent) => {
              rpc.observabilityBundle.eventsDeps.bus.emit(event);
            },
            // D-177 N.13 (P6c) — reserve-class `delegation_rule_minted` audit
            // on the suggestion accept (best-effort, same posture as the
            // session-grant resolver's mint audit).
            ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
            // D-177 rule 5 (5.c, slice C) — the scoped accept rpc's LIVE
            // connection-candidate validation source.
            getConnectionStore: () => app.connectionStoreRef,
          },
        }
      : {}),
    // D-182 §7.2 — `cli.reachability.*` grid rpc. The SAME `app.contractStoreRef`
    // the gateway's cli-reachability resolver reads (wired into the execution
    // context above), so granting a cell authorizes the next dispatch with no
    // reseed. The audit log records the grant/revoke (reserve-class). Absent
    // (no db) → the two methods return `not_configured`.
    ...(app.contractStoreRef
      ? {
          cliReachabilityDeps: {
            store: app.contractStoreRef,
            ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
            // D-182 §7.2 (increment 4) — the installed manifest snapshot the
            // `cli.reachability.universe` read derives the Local-tools grid's
            // tool rows + risk columns from. Read live off the executor config's
            // registry so an install/uninstall is reflected without a reseed.
            getManifests: (): IngredientManifest[] => {
              const reg = execution.executorConfig.manifests;
              return reg
                .slugs()
                .map((slug) => reg.get(slug))
                .filter((m): m is IngredientManifest => m !== null);
            },
            // D-182 — proactive cli-tool readiness: the Local-tools surface shows
            // "not installed" before a run, matching the run-time CLI_TOOL_NOT_FOUND
            // verdict. Spawn-free binary-on-PATH check, never runs the tool.
            probeCliToolReachable: createCliBinaryReachabilityProbe(),
          },
        }
      : {}),
    // D-269 step 1 — `server.timezone.*`. The owner states whether this machine
    // travels with them; every wall-clock surface resolves through the answer
    // instead of guessing from a host clock that cannot know.
    serverTimeZoneDeps: { store: storage.serverTimeZoneStore },
    // D-269 step 2 — the per-kind reminder policy.
    notificationKindPolicyDeps: { store: storage.notificationKindPolicyStore },
    // D-269 step 3 — the quiet-hours window. Carries the timezone store because
    // arming is gated on a resolvable zone: a wall-clock window with no zone is
    // a setting that silently does nothing.
    quietHoursDeps: {
      store: storage.quietHoursStore,
      timezoneStore: storage.serverTimeZoneStore,
    },
    // D-324 — the Data → Reminders list: the same dispatchers as the
    // `core.reminder.*` ops, so the screen and chat answer alike.
    ...(collection.yours ? { yoursDeps: collection.yours } : {}),
    ...(storage.db
      ? {
          reminderDeps: {
            ...(taskReadyReminders ? { taskReady: taskReadyReminders } : {}),
            ...(workEntityCrudDepsShared ? { followUps: createReminderFollowUps({
              db: storage.db, reminders: createReminderStore(storage.db), work: workEntityCrudDepsShared.store,
              publish: workEntityCrudDepsShared.dispatchers.ownerTaskWritten,
            }) } : {}),
            dispatchers: wireReminderDispatchers({
              db: storage.db,
              ...(collection.calendarStack ? { calendar: createCalendarReminderReader(collection.calendarStack) } : {}),
              serverTimeZoneStore: storage.serverTimeZoneStore,
              quietHoursStore: storage.quietHoursStore,
            }),
          },
        }
      : {}),
    hostnameDeps: {
      store: storage.hostnameRegistryStore,
      serverIdentityId: storage.serverInstanceId,
      ...(initialAcmeDomainIssuer ? { initialAcmeIssuer: initialAcmeDomainIssuer } : {}),
      // D-235 P1 — the delegation target `collection.hostname.preflight` checks
      // against comes from THIS server's own reservation, never from the
      // request. Lazily constructed on first use (same discipline as the
      // zone-reader in `compose-storage-context.ts`): this composer can run
      // before boot has created `server_config`, and a `db.prepare` at compose
      // time would throw on a fresh install.
      proDdnsBinding: readProDdnsBinding,
      // The addresses handed out for things someone keeps, and the owner's
      // picks (Settings → Server → Hostnames).
      publicAddress: storage.publicAddress,
      // Webhooks registered at their vendor with the address the webhooks
      // pick moves. An operation-bound one carries its address per call, and
      // one in the owner's own network has none of these names (D-201 Slice
      // 10CC).
      countRegisteredWebhooks: () =>
        (app.webhookIngressStoreRef?.list() ?? []).filter((ingress) =>
          ingress.confirmed_endpoint_url !== null
          && !isOwnNetworkWebhookUrl(ingress.confirmed_endpoint_url)
          && ingress.registration_mode !== 'operation_bound').length,
      publicPort: {
        settle: () => settlePublicPort(),
        ownPorts,
      },
    },
    // LAN-URL kickstart — `network.local_urls` reports the loopback + LAN URLs.
    // `getPort` reads the LIVE listener port at call time via the `server`
    // facade's post-bind getter (defined below), so a configured bind_port of 0
    // (OS-assigned) resolves to the ACTUAL bound port, not `:0`.
    networkDeps: {
      getPort: () => server.port,
      // ⛔⛔ THE PORT BEING SERVED, NOT THE ONE CONFIGURED. This read the config
      // key at call time, on the stated grounds that "`public_port` is a runtime
      // key the owner can change without a restart" — which was never true of
      // the listener. Editing it made `network.local_urls` start handing out an
      // address on a port nothing was bound to, so every client surface agreed
      // on a URL that refuses. `boundPublicPort` is what this process serves.
      // ⚠ Still a getter, for the reason the one beside it is: the value is
      // declared further down and a lazy read keeps the two in one place.
      getPublicPort: () => boundPublicPort,
      // D-273 — the owner's WISH, beside the truth above. Reading the config key
      // at call time is correct HERE and wrong one line up: the handler wants
      // both numbers so it can report the gap between them, which is the only
      // signal a failed live port change produces on the client side. The
      // rebind's own failure path is a `console.warn` the owner never sees.
      ...(runtimeConfig
        ? { getRequestedPublicPort: () => runtimeConfig.get('public_port') as number }
        : {}),
      // ⛔ THE BOUND ADDRESS, NOT THE ADVERTISED ONE — see `getLanBindAddress`.
      // Read through the ref for the same reason as `getPublicPort` beside it:
      // the resolution happens later in this function.
      getLanBindAddress: () => lanBindAddressRef,
    },
    // D-273 — automatic port mapping. ⚠ Every accessor reads through a ref at
    // CALL time; the supervisor does not exist yet at this point in the compose.
    portMappingDeps: {
      getStatus: () => portMappingSupervisorRef?.status() ?? null,
      isEnabled: () => runtimeConfig?.get('network.auto_port_mapping') === true,
      getProtocol: () => portMappingProtocolRef,
    },
    ...(rpc.engagementHealthDeps
      ? { engagementHealthDeps: rpc.engagementHealthDeps }
      : {}),
    ...(rpc.upstreamMergeDeps ? { upstreamMergeDeps: rpc.upstreamMergeDeps } : {}),
    ...(app.enrichmentStoreRef
      ? { enrichmentDeps: { store: app.enrichmentStoreRef } }
      : {}),
    notificationDeps: { dispatchers: collection.channelDispatchers ?? {} },
    mailGetDeps: { registry: collection.collectionRegistry },
    ...(rpc.housekeepingRpcDeps
      ? { housekeepingDeps: rpc.housekeepingRpcDeps }
      : {}),
    // D-250 § D7 — `metric.read`. The stores live on the same server db that
    // housekeeping writes them into, but the DEP is separate: this slice READS and
    // housekeeping WRITES, so a hidden coupling would make "no metrics" read as a
    // housekeeping fault. Absent db (harness / db-less boot) => the slice is simply not
    // registered, which is the same degrade every store-backed slice takes.
    ...(rpc.housekeepingRpcDeps?.db
      ? {
          metricDeps: {
            // ⛔ ADAPTED TO A NARROW READER RIGHT HERE, so nothing downstream holds the store.
            // `read` answers `SharedRecord | null`; the batch wants the VALUE, and a missing
            // row is the same silence as a row with nothing useful in it.
            ...(app.sharedStoreRef === undefined
              ? {}
              : {
                  readPendingBoardResult: async (key: string): Promise<unknown> =>
                    (await app.sharedStoreRef!.read(key))?.value,
                }),
            db: rpc.housekeepingRpcDeps.db,
            // D-250 § B3.3 — everything the daily batch needs and this module cannot
            // derive. ⛔ RETURNS undefined WHEN THE SERVER CANNOT PUBLISH (no booted
            // signing identity), and `metric.submit` then reports `sent: false`. Not
            // publishing is the DEFAULT state, so it must not read as a fault.
            submitter: () => {
              const identity = storage.signingIdentity?.identity;
              if (identity === undefined) return undefined;
              const db = rpc.housekeepingRpcDeps!.db!;
              return {
                // ⛔ A SIGN FUNCTION, NOT THE KEYPAIR — the key never leaves the
                // identity module.
                sign: (payload: string) => identity.signWithServerIdentity(payload),
                // ⚠ RESOLVED PER SEND, not captured here. A handle can be reserved,
                // changed or transferred while the server runs; a captured one would
                // keep signing for a name the cloud no longer maps to this publisher,
                // and every submission would 403 as a handle mismatch.
                resolveTarget: async () => {
                  const state = await createSqliteHandleStateStore({ db }).load();
                  if (!state || state.current_handle.length === 0) return null;
                  return { publisher_id: state.publisher_id, handle: state.current_handle };
                },
                endpoint: `${
                  ((): string => {
                    try {
                      const v = runtimeConfig?.get('cloud.base_url');
                      return typeof v === 'string' && v.length > 0 ? v : 'https://api.recued.com';
                    } catch { return 'https://api.recued.com'; }
                  })()
                }/v1/boards/submit`,
                post: async (url: string, body: string) =>
                  fetch(url, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body,
                  }),
              };
            },
          },
        }
      : {}),
    ...(rpc.notificationsDeps
      ? { notificationsDeps: rpc.notificationsDeps }
      : {}),
    // D-169 P1 — `system.status` rpc. The deps construct above
    // assembles every source from already-in-scope state; the thunk-
    // backed `getWsServer` resolves once the post-construct ref below
    // fires.
    systemStatusDeps,
    // D-169 P2 — historical-view rpc deps (built above from in-scope
    // audit log + notification block). Always passed; the slice self-gates
    // per-source on the deps.
    historyDeps,
    ...(storage.db && app.keys && app.chatInboundTokenStoreRef && execution.contractDefinitionStore && execution.grantEntryStore
      ? {
          mcpTakeOutDeps: {
            takenOut: createTakenOutStore(storage.db, app.keys.keyProvider('connection')),
            appKeys: createAppKeys({
              db: storage.db, tokens: app.chatInboundTokenStoreRef,
              contracts: execution.contractDefinitionStore, grants: execution.grantEntryStore, packToolNames,
            }),
          },
        }
      : {}),
    ...(packInstallDepsWithComposition
      ? {
          packInstallDeps: {
            ...packInstallDepsWithComposition,
            ...(kitchenPackSources ? { kitchenPackSource: (slug: string) => kitchenPackSources.current(slug) } : {}),
            madePackSource: sourceOfMadePack,
            ...(app.connectionStoreRef ? {
              hasMcpConnection: (name) => app.connectionStoreRef!.get('mcp', name) !== null,
              getVendorPermissionSourceId: name => app.connectionStoreRef!.getAuthSourceId?.('api', name),
              getVendorPermissionSnapshot: () => JSON.stringify(app.connectionStoreRef!.list({ kind: 'api' })
                .map(row => [row.pk, row.updated_at, row.auth_ciphertext, row.config_json, row.granted_scopes_json])),
              getVendorPermissionConnections: async () => {
              const store = app.connectionStoreRef!;
              const rows = store.list({ kind: 'api' });
              const views = await Promise.all(rows.map(async row => {
                const view = connectionViewFromRow(row);
                view.updated_at = row.updated_at;
                try { view.auth_type = (await decodeAuthFromStorage(row.auth_ciphertext, row, app.keys?.keyProvider('connection'))).type; }
                catch { /* Locked or unavailable authentication stays unknown. */ }
                return view;
              }));
              if (JSON.stringify(rows.map(r => [r.pk, r.updated_at, r.auth_ciphertext, r.config_json, r.granted_scopes_json]))
                !== JSON.stringify(store.list({ kind: 'api' }).map(r => [r.pk, r.updated_at, r.auth_ciphertext, r.config_json, r.granted_scopes_json]))) {
                throw new Error('Saved connections changed while reviewing permissions.');
              }
              return views;
            } } : {}),
            // D-247 D15 — manifest lookup so the install preview can resolve a
            // catalog op's risk tier. Absent ⇒ the recipe reports `unknown`
            // rather than a guessed class, which is the honest degradation.
            // ⚠ `?? undefined` — the registry answers `null` for a miss while the
            // dep is typed `undefined`; conflating them would be a type-level lie.
            getManifest: (slug: string) => execution.executorConfig.manifests.get(slug) ?? undefined,
            // D-247 D15.1 — the grant rows, so the install can PRE-WRITE each
            // recipe's with the owner's chosen ceiling applied, before the save.
            // Without it the store hook seeds on `chat_exposed` alone and the
            // install dialog's answer is decorative.
            ...(app.contractStoreRef
              ? { grantEntryStore: createContractGrantEntryStore(app.contractStoreRef) }
              : {}),
            // D-209 #1 W2b — a successful install mints one webhook door per
            // webhook-declaring recipe (installs default ARMED; the install
            // consent screen is the gesture).
            ...(webhookDoorDeps ? { webhookDoor: webhookDoorDeps } : {}),
            // D-320 phase 3 (3b) — and a change to a pack's connections moves them.
            ...(followPackConnectionsWebhookDoors
              ? { packConnectionWebhookDoors: followPackConnectionsWebhookDoors }
              : {}),
            // D-170 (packs.install composition branch) — the local manifest
            // store + live registry that let an `app_pack` carrying a
            // `composition` content (N.17) provision it alongside its recipes,
            // so the gateway resolves its operations (N.16).
            //
            // ⛔ § 234.4p.16d — these now come from the HOISTED
            // `packInstallDepsWithComposition` rather than being spread inline
            // here. Inline was the defect: this literal was the only place the
            // two fields existed, so `installGeneratedPack` — built from the
            // bare slice — deferred every composition it ever installed.
            // D-170 gap #2 live-reconcile — (re)derive the bound connection's
            // operation profile the moment the composition's binding + grants
            // commit, so a connect-BEFORE-install dispatch works at once.
            ...(execution.reconcileConnectionProfile
              ? { reconcileConnectionProfile: execution.reconcileConnectionProfile }
              : {}),
            // D-225 amendment (2026-11-27) — installing a curated pack on an MCP
            // connection retires the generated pack it already has, keeping the
            // connection: `teardownGeneratedPack` uninstalls through deps that omit
            // the connection-removal hook.
            ...(app.connectionStoreRef && connectionGeneratedPackDeps.teardownGeneratedPack
              && packInstallDepsWithComposition.registry
              ? {
                  retireSupersededGeneratedPacks: (manifest: BulkPackManifest, chosenConnection: string | undefined) =>
                    retireSupersededGeneratedPacks(manifest, chosenConnection, {
                      isMcpConnection: (name) => app.connectionStoreRef!.get('mcp', name) !== null,
                      hasInstalledPack: (slug) => packInstallDepsWithComposition.registry!.get(slug) !== null,
                      teardown: connectionGeneratedPackDeps.teardownGeneratedPack!,
                    }),
                }
              : {}),
            // D-192 — register/unregister pack-declared work-entity Sources for the
            // bound connection the moment the binding commits / drops (enroll-before-
            // install; mirrors reconcileConnectionProfile).
            ...(app.reconcileWorkEntitySourcesRef
              ? { reconcileWorkEntitySources: app.reconcileWorkEntitySourcesRef }
              : {}),
            // R2 build step 4c.4 — a successful install fans a fresh runnability
            // snapshot (new recipes + their provisioned grants).
            ...(recipeRunnabilityBroadcaster
              ? { recipeRunnabilityBroadcast: recipeRunnabilityBroadcaster }
              : {}),
            // R2 build step 4c.2 — the install result's born-blocked/-degraded
            // disclosure reads the SAME runnability service the broadcaster + rpc
            // use. Gated on the same deps (absent → the result omits the born
            // fields, like `recipe.runnability` returning `not_configured`).
            ...(recipeRunnabilityDeps
              ? { computeRunnability: () => listRecipeRunnability(recipeRunnabilityDeps).recipes }
              : {}),
          },
        }
      : {}),
    ...(rpc.packListDeps
      ? {
          packListDeps: {
            ...rpc.packListDeps,
            // The installed catalogs an update is diffed against — the SAME
            // store `packs.install` provisions them into (above).
            localManifestStore: storage.localManifestStore,
            madePackSource: sourceOfMadePack,
            // Customer packages, so an update's audience names the tiers it is
            // shared with (D-294).
            ...(app.sellerStoreRef ? { sellerStore: app.sellerStoreRef } : {}),
          },
        }
      : {}),
    // D-259 — the durable half of the boot pack finding. Composed HERE rather
    // than threaded through `rpc`, because both inputs are already in scope and
    // both must be the SAME sources the boot check reads: if the rpc and the
    // boot notification could disagree, the Packs surface would contradict the
    // message that sent the owner to it.
    ...(typeof storage.localManifestStore.listManifests === 'function'
      ? {
          packUnrunnableDeps: {
            listManifests: () => storage.localManifestStore.listManifests!(),
            getContractStore: () => app.contractStoreRef,
          },
        }
      : {}),
    // D-321 slice 3 — the pack list badge and the Programs block. Over the
    // executor's OWN readiness service, so a page and a run read one answer.
    packToolStatusDeps: {
      getContractStore: () => app.contractStoreRef,
      getManifest: (slug: string) => execution.executorConfig.manifests.get(slug),
      toolStatus: execution.cliToolStatus,
      // D-321 C1 — a pack's page before install: the manifest an install would use.
      resolvePackManifest: (slug: string) =>
        resolveBundledPackManifest(rpc.packInstallDeps?.packDir, slug)
          ?? rpc.packInstallDeps?.resolveDependencyManifest?.(slug)
          ?? null,
    },
    ...(rpc.packUninstallDeps
      ? {
          packUninstallDeps: {
            ...rpc.packUninstallDeps,
            // D-225 Slice 2 — destroy, direction 2: uninstalling a GENERATED
            // pack removes the MCP connection it was minted from. The mapping
            // is RECOMPUTED (`mcpConnectionForPackSlug`) rather than stored —
            // the slug is a one-way hash of `{kind, name}`, and a stored
            // mapping could disagree with the derivation it claims to describe.
            // ⛔ The connection-delete deps here OMIT `teardownGeneratedPack`,
            // so this cannot cascade back into the uninstall already running.
            ...(app.connectionStoreRef
              ? {
                  removeGeneratedPackConnection: async (
                    packSlug: string,
                  ): Promise<string | null> => {
                    const store = app.connectionStoreRef!;
                    const found = await mcpConnectionForPackSlug(
                      packSlug,
                      store.list({ kind: 'mcp' }).map((row) => ({
                        kind: row.kind,
                        name: row.name,
                      })),
                    );
                    if (found === null) return null;
                    // D-225 amendment — the connection still serves a curated
                    // pack, so removing this generated pack leaves it in place.
                    if (app.contractStoreRef && curatedCatalogsFor(
                      createConnectionCatalogBindingStore(app.contractStoreRef), found.name, packSlug,
                    ).length > 0) {
                      return null;
                    }
                    await handleConnectionDelete(
                      { store },
                      { name: found.name, kind: 'mcp' } as Parameters<
                        typeof handleConnectionDelete
                      >[1],
                    );
                    return found.name;
                  },
                }
              : {}),
            // D-209 #1 W2b — uninstall retires the pack's webhook doors
            // alongside their trigger rows (mint/retire symmetry).
            ...(webhookDoorDeps
              ? { webhookDoorDefinitionStore: webhookDoorDeps.definitionStore }
              : {}),
            // D-170 (packs.install composition branch) — same local manifest
            // store + registry as `packInstallDeps`, so uninstalling a pack the
            // install path provisioned a composition for also deletes its local
            // catalog body + deregisters it (the install/uninstall symmetry).
            ...(app.contractStoreRef
              ? {
                  localManifestStore: storage.localManifestStore,
                  registry: execution.executorConfig.manifests,
                }
              : {}),
            // D-170 gap #2 live-reconcile — drop the formerly-bound connection's
            // now-orphan profile the moment its binding is removed (symmetry with
            // install; a registered-vendor connection keeps its vendor profile).
            ...(execution.reconcileConnectionProfile
              ? { reconcileConnectionProfile: execution.reconcileConnectionProfile }
              : {}),
            // D-192 — register/unregister pack-declared work-entity Sources for the
            // bound connection the moment the binding commits / drops (enroll-before-
            // install; mirrors reconcileConnectionProfile).
            ...(app.reconcileWorkEntitySourcesRef
              ? { reconcileWorkEntitySources: app.reconcileWorkEntitySourcesRef }
              : {}),
            // R2 build step 4c.4 — a successful uninstall fans a fresh runnability
            // snapshot (survivors that lost their last provider go blocked).
            ...(recipeRunnabilityBroadcaster
              ? { recipeRunnabilityBroadcast: recipeRunnabilityBroadcaster }
              : {}),
            // R2 build step 4c.3 + §1.6 follow-on — the "disables N recipes"
            // disclosure reverse-walks the SAME runnability deps the broadcaster +
            // rpc use; gated identically (absent → the result omits `would_disable`
            // / `would_degrade`, like `not_configured`). The walk derives the
            // pack's bound + grant-target connections from its own stores.
            ...(recipeRunnabilityDeps
              ? {
                  computeWouldWorsen: (pack_slug: string) =>
                    listRecipesWorsenedByPackUninstall(recipeRunnabilityDeps, pack_slug),
                }
              : {}),
          },
        }
      : {}),
    // D-170 — `ingredient.install` / `ingredient.uninstall` rpc. Provisioning
    // writes bodies to the local manifest store + inventory to the SAME
    // `contract.*` store the gateway resolves through, then registers the
    // catalog into the live registry (N.16). The pin-guard scans the recipe
    // store. Gated on the contract store + local manifest store; absent (db-
    // less) → both methods return `not_configured`.
    ...(app.contractStoreRef
      ? {
          ingredientAuthoringDeps: {
            draftStore: storage.draftStore,
            localManifestStore: storage.localManifestStore,
            contractStore: app.contractStoreRef,
            ...(kitchenPackSources ? { kitchenPackSources } : {}),
            registry: execution.executorConfig.manifests,
            recipeStore: storage.recipeStore,
            compiledRecipeStore: storage.recipeStore,
            recipeTrustStore: rpc.recipeTrustStore,
            // D-170 gap #2 live-reconcile — install seeds the bound connection's
            // profile post-commit; uninstall drops it. Lets a connect-BEFORE-
            // install (or an uninstall) take effect at dispatch immediately.
            ...(execution.reconcileConnectionProfile
              ? { reconcileConnectionProfile: execution.reconcileConnectionProfile }
              : {}),
            // D-192 — register/unregister pack-declared work-entity Sources for the
            // bound connection the moment the binding commits / drops (enroll-before-
            // install; mirrors reconcileConnectionProfile).
            ...(app.reconcileWorkEntitySourcesRef
              ? { reconcileWorkEntitySources: app.reconcileWorkEntitySourcesRef }
              : {}),
            ...(app.sellerStoreRef
              ? { sellerStore: app.sellerStoreRef }
              : {}),
            ...(app.chatInboundTokenStoreRef
              ? { inboundTokenStore: app.chatInboundTokenStoreRef }
              : {}),
          },
        }
      : {}),
    // D-170 N.4 / N.15 / #2 — `ingredient.draft.*`,
    // `ingredient.preview`, and `ingredient.compose.decompose` rpc deps. Built
    // above with the preview READ-execution seam. The decompose method operates
    // on drafts, so it rides this same dependency family and the single
    // server.ts forward for `ingredientDraftDeps`.
    ...{ ingredientDraftDeps },
    // D-333 — In progress names an AI app by its key's label ("From VS Code").
    ...(storage.db ? { kitchenDraftStore: createKitchenDraftStore(storage.db, Date.now, (origin) =>
      describeKitchenDraftOrigin(origin, (tokenId) => app.chatInboundTokenStoreRef?.getTokenById(tokenId)?.label)) } : {}),
    bridgeCapabilityDeps: { registry: bridgeRegistry },
    // D-169 P0 follow-on — same registry instance threaded through the
    // WS upgrade's `bridgeRegistry.attach()` call (gated on
    // `client_kind === 'bridge'`). Keeps attach + push pinned to one
    // map so capability pushes land via `updateCapabilities` instead of
    // the no-op pre-attach branch.
    bridgeRegistry,
    // D-169 P0 follow-on — optional audit log for the multi-bridge
    // dispatcher's `lastSuccessfulBridgeDispatch` recency ordering +
    // `bridge_dispatch_succeeded` activity emit. When absent (db-less
    // harness) the dispatcher's iteration order degrades to WS
    // attachment recency alone — same posture as `pairRevokeAuditLog`.
    ...(storage.auditLog
      ? { bridgeDispatcherAuditLog: storage.auditLog }
      : {}),
    // D-187 AMENDMENT — `mcp.visibility.{read,write}` rpc operates on the OWNER
    // contract's `enrichment.<topic>` grant rows via the unified grant store (a
    // stateless wrap of the shared contract store).
    ...(app.contractStoreRef
      ? {
          mcpVisibilityDeps: {
            store: createContractGrantEntryStore(app.contractStoreRef),
          },
        }
      : {}),
    // Grant-foundation slice 3 — `contract.grant.{read,read_by_entry,write}` over the
    // unified grant store (a stateless wrap of the shared contract store).
    ...(app.contractStoreRef
      ? {
          contractGrantDeps: {
            store: createContractGrantEntryStore(app.contractStoreRef),
            // D-339 slice 12a — `contract.grant.body_numbers.*`, from a Body's page.
            bodyNumbers: storage.bodyNumbers,
            ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
            // D-327 — see `ContractGrantRpcDeps.checkKeyGrant`. Read at call time:
            // the chat deps that own the check are composed after this block.
            checkKeyGrant: (contract_id: string, entry_key: string) =>
              checkAgreementKeyGrant(
                {
                  definitions: createContractDefinitionStore(app.contractStoreRef!),
                  preflight: app.chatDeps?.preflightExternalToolGrant,
                },
                contract_id,
                entry_key,
              ),
            ...(approvalAhead ? { recipeTurnedOff: approvalAhead.turnedOff } : {}),
          },
        }
      : {}),
    exposureDeps,
    ...(tlsDomainDeps ? { tlsDomainDeps } : {}),
    ...(tokenRotationEmitter
      ? { tokenRotationDeps: { emitter: tokenRotationEmitter } }
      : {}),
    ...(rotationEngine ? { tlsRenewDeps: { engine: rotationEngine } } : {}),
    ...(passportFetchDeps ? { passportFetchDeps } : {}),
    ...(identityProbeDeps ? { identityProbeDeps } : {}),
    ...(passportUserRpcDeps ? { passportUserRpcDeps } : {}),
    ...(keyRotateDeps ? { keyRotateDeps } : {}),
    ...(proAuthMachine ? { proAuthDeps: { machine: proAuthMachine } } : {}),
    ...(storage.workEntityStoreRef
      ? {
          workEntitySourceDeps: {
            resolver: createWorkEntityResolver(storage.workEntityStoreRef),
            taskRepeatAvailable: collection.workEntityDispatchers !== undefined,
            taskChecklistAvailable: collection.workEntityDispatchers !== undefined,
            taskTimeAvailable: workEntityCrudDepsShared?.taskTime !== undefined,
            taskDateBatchAvailable: workEntityCrudDepsShared?.taskDateBatches !== undefined,
            projectDatePlanAvailable: workEntityCrudDepsShared !== undefined,
            taskPendingTitleReviewAvailable: taskPendingTitleReview !== undefined,
            taskCalendarBlocksAvailable: Boolean(readTaskForCalendar),
            bookingCalendarConflictsAvailable: collection.calendarStack !== undefined,
            deletedWorkAvailable: collection.workEntityDispatchers !== undefined,
            noteVersionsAvailable: collection.workEntityDispatchers !== undefined,
            noteSharingAvailable: workEntityCrudDepsShared?.noteShares !== undefined,
            noteTaskTrackingAvailable: workEntityCrudDepsShared !== undefined,
            noteMarkdownImportAvailable: collection.workEntityDispatchers !== undefined,
            noteIdempotentCreateAvailable: collection.workEntityDispatchers !== undefined,
            noteSharedAppendAvailable: workEntityCrudDepsShared !== undefined,
            noteAppendAvailable: workEntityCrudDepsShared?.noteFiles !== undefined,
          },
        }
      : {}),
    // D-205 #2c — `contact.source.list`: the Sources health strip on `#data/contact`.
    // Needs BOTH the Source registry (for `source_label` / `enabled`, off the work-
    // entity store like its `work_entity.source.list` sibling) and the contact
    // sync-state rows (for the health + the runner's cycle counts). Either absent →
    // the method returns `not_configured` and the strip simply does not render.
    ...(storage.workEntityStoreRef && app.contactSourceSyncStateRef
      ? {
          contactSourceDeps: {
            resolver: createWorkEntityResolver(storage.workEntityStoreRef),
            syncState: app.contactSourceSyncStateRef,
          },
        }
      : {}),
    // D-205 #5 — selective CRM promotion. The strangers are ALREADY on disk: the
    // reconcilers mirror every CRM contact into `crm_record_mirror` regardless of
    // whether Recued knows the person, and the contact sync already COUNTS them
    // (`last_cycle.skipped`). So this is a picker over data we already hold, not an
    // import. Both stores required — no mirror means no CRM, hence no strangers.
    ...(app.contactStoreRef && app.crmRecordMirrorStoreRef
      ? {
          contactImportDeps: {
            store: app.contactStoreRef,
            mirror: app.crmRecordMirrorStoreRef,
            ...(storage.db ? {
              history: createProactiveHistoryStore(storage.db, createProactiveProposalStore(storage.db)),
              transaction: <T>(work: () => T): T => storage.db!.transaction(work).immediate(),
            } : {}),
          },
        }
      : {}),
    // D-174 #22 — work-entity warehouse CRUD pair-RPC (Data route).
    // Reads through a resolver over the store; writes through the SAME
    // bus + cascade-wired dispatcher instance compose-collection-context
    // built (so `work_entity.{upsert,delete}` emit warehouse events on
    // the ingredient channel's path). Gated on both the store + the
    // dispatchers (the latter is undefined when the store is absent).
    // Slice 1 (`work.create`) — the SAME deps object is also published onto
    // `app.workEntityCrudDepsRef` ABOVE, so the Tier-1 chat tool writes
    // through this exact dispatcher instance rather than a second one. One
    // write path, one set of warehouse events, one audit story.
    ...(workEntityCrudDepsShared
      ? { workEntityCrudDeps: workEntityCrudDepsShared }
      : {}),
    // Accepted Reception forms are canonical owner data independent of any
    // downstream materialization plan. Expose their immutable store through a
    // dedicated registered-client read slice for Data → Form responses.
    ...(storage.formResponseStoreRef
      ? { formResponseDeps: { store: storage.formResponseStoreRef, ...(formResponseBatches ? { batches: formResponseBatches } : {}),
        ...(receptionPortDeps?.intakeDetails ? { intakeDetails: receptionPortDeps.intakeDetails } : {}),
      } }
      : {}),
    // D-315 — the owner's mail templates and the reads behind Data → Received →
    // Mail facts. Recipes read facts through the kernel's `core.mail.fact.*`; this
    // slice is the owner's control plane and screens.
    ...(storage.mailFactStoreRef
      ? {
          mailFactRpcDeps: mailFactScreensRpcDeps({
            store: storage.mailFactStoreRef,
            ...(recipeMailTemplates ? { recipeTemplates: recipeMailTemplates } : {}),
            ...(collection.mailStack && app.cacheBlobs
              ? {
                  mail: {
                    registry: collection.collectionRegistry,
                    instances: collection.mailStack.instances,
                    blobs: app.cacheBlobs,
                    ...(app.contactStoreRef
                      ? { relationshipsOf: (address: string) => app.contactStoreRef!.get(address)?.network_domain ?? [] }
                      : {}),
                  },
                }
              : {}),
            ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
            recipeStore: storage.recipeStore,
            ...(storage.eventBus ? { eventBus: storage.eventBus } : {}),
            ...(collection.mailFactWriter ? { writer: collection.mailFactWriter } : {}),
            // D-318 audit — the email chat door's conversation is not the owner's
            // mail: no facts from a chat-only mailbox, or from its answers and
            // requests in the owner's mailboxes (the chat mailbox too, with one
            // mailbox).
            ...(collection.mailChatDoor
              ? { isChatOnlyMailbox: (slug: string) => collection.mailChatDoor!.isChatOnlyMailbox(slug) }
              : {}),
            ...(collection.mailChatConversationMail
              ? { isConversationMail: collection.mailChatConversationMail.isConversationMail }
              : {}),
            // And Recued's own mail is what its send claims hold, never a header.
            ...(collection.isOwnSend ? { isOwnSend: collection.isOwnSend } : {}),
            // D-315 §6.3 — a backfill that runs recipes tells each email as it
            // came: it waits for the AI's answer to one before the next.
            aiSettled: collection.mailFactAiSettled,
            // D-315 §6.1 — Draft with AI calls through the chat's privacy layer.
            ...(app.privateAiCall ? { privateAiCall: app.privateAiCall } : {}),
            // D-315 §5.1 — deleting a template or kind switches off the rows
            // narrowed to it, through the triggers rpc's own update.
            ...(eventTriggersBundle
              ? {
                  switchOffTriggers: (match) => switchOffUserTriggers(eventTriggersBundle.triggersDeps, match),
                  // D-315 §6.3 — a backfill that runs recipes waits for room
                  // in the trigger queue rather than overflow it.
                  triggerRoom: () => eventTriggersBundle.dispatcher.room(),
                }
              : {}),
          }),
        }
      : {}),
    // D-221 — #data Records uses this owner-pair control plane, never a
    // `data.records.*` resolver or the agent-facing Tier-P executor.
    recordsRpcDeps: {
      store: storage.recordsStore,
      ...(invoiceHours ? { invoiceHours } : {}),
      ...(expenseClaims ? { expenseClaims } : {}),
      ...(retainers ? { retainers } : {}),
      ...(preapproval?.handlers.localUndo ? { changeReview: {
        available: preapproval.handlers.localUndo.reviewableRecordEvents,
        read: (input, client) => {
          const { origin } = requirePreapprovalOwner(client, preapproval.handlers.clientTokens, storage.serverInstanceId);
          return preapproval.handlers.localUndo!.readRecordChange(input, origin);
        },
      } } : {}),
      ...(customerWatches ? { customerWatches } : {}),
      ...(recordsRecipeBatches ? { recipeBatches: recordsRecipeBatches } : {}),
      // The owning pack's name for Data → Records, from the same roster the Packs screen
      // reads. Only when the publisher matches: two packs may share a slug (D-221 full refs).
      packName: (owner) => bundledPackName(owner, rpc.packInstallDeps?.packDir),
      // D-410 slice 2 — what runs nobody watched made or changed each record, on its page.
      runLedger: storage.runRecordLedgerStore,
      ...(storage.auditLog ? { runs: storage.auditLog } : {}),
      recipeName: (recipe_id) => {
        const name = storage.recipeStore.get(recipe_id)?.metadata?.name;
        return typeof name === 'string' && name.length > 0 ? name : undefined;
      },
    },
    // D-403 — what takes space, by kind, and the purge the owner runs. Only with a database.
    ...(ownerStorage ? { ownerStorageRpcDeps: { storage: ownerStorage } } : {}),
    ...(mailWorkService ? { mailWorkService } : {}),
    ...(recordChatService ? { recordChatService } : {}),
    // D-410 slice 4a — the owner's controls on an AI automation's case.
    ...(aiAutomationService ? { aiAutomationCases: aiAutomationService } : {}),
    // D-410 slice 4a, part 2's last step — every ask of one kind, approved at once, each as its card's Approve is.
    ...(aiAutomationService && askAiAutomationDeps !== undefined && execution.notificationBlock ? {
      aiAutomationAsks: composeAiAutomationAsksApproval({
        block: execution.notificationBlock, askDeps: askAiAutomationDeps, log: aiAutomationService,
      }),
    } : {}),
    // D-410 slice 9, part 2 — an op's proof: its test reads a record through the pack's own read, as the owner's call.
    ...(storage.opProofStore !== undefined ? { opProofs: {
      proofs: storage.opProofStore,
      getManifest: (slug: string) => execution.executeDeps.executorConfig.manifests.get(slug),
      readRecord: createOpProofRecordReader(() => execution.executeDeps),
      ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
    } } : {}),
    // D-410 ruling 16 — the owner's own checks for an op, kept with the owner's other rulings (the contract store).
    ...(app.contractStoreRef !== undefined ? { ownerChecks: {
      store: app.contractStoreRef,
      getManifest: (slug: string) => execution.executeDeps.executorConfig.manifests.get(slug),
      ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
      // D-410 ruling 16, part 5c-2 — a colleague is someone else: the owner's own addresses cannot be named as one.
      ownerAddresses,
      // D-410 ruling 16, part 5c-3 — and a colleague's yes is tested by a test ask to each of them.
      ...(personTests !== undefined && execution.executeDeps.deliverOwnerCheckPersonAsk !== undefined ? { personTests } : {}),
      // D-410 ruling 16, part 5c-3 — the runs waiting for a colleague's yes, and stopping one: continued through the same
      // answers the email funnel and the sweep continue them through.
      ...(personAskStore !== undefined && personAnswers !== undefined
        ? { personWaits: { store: personAskStore, cancel: personAnswers.cancel,
          // D-410 ruling 22, slice 1c — reminding a colleague, and a chat call's conversation, from its held call.
          ...(execution.executeDeps.remindOwnerCheckPersonAsk !== undefined
            ? { remind: execution.executeDeps.remindOwnerCheckPersonAsk } : {}),
          ...(personCheckpoints !== undefined ? { conversationOf: async (ask: { readonly checkpoint_id: string }) =>
            heldCallConversationOf(await personCheckpoints.get(ask.checkpoint_id)) } : {}),
        } } : {}),
      // D-410 ruling 16, part 2 — the mail fact types a check may read, built in or the owner's own.
      ...(storage.mailFactStoreRef ? { mailFactType: (type: string) =>
        getMailFactBuiltinType(type) ?? storage.mailFactStoreRef!.getCustomType(type) ?? undefined } : {}),
      // D-410 ruling 16, part 3 — each check's test, which reads its evidence as the gate does.
      ...(storage.ownerCheckTestStore !== undefined ? { tests: storage.ownerCheckTestStore } : {}),
      readRecord: createOpProofRecordReader(() => execution.executeDeps),
      ...(execution.executeDeps.readOwnerCheckSource !== undefined
        ? { readOwnerCheckSource: execution.executeDeps.readOwnerCheckSource } : {}),
      // D-410 ruling 16, part 5 — what proves a recipe may be a check's evidence (built once, above).
      recipeCheck: ownerCheckRecipeDeps,
    } } : {}),
    ...(mailFollowUpService && preapproval ? { mailFollowUpDeps: { service: mailFollowUpService, send: mailFollowUpSend,
      authorize: (client: import('../ws-server.js').WsClient) => requirePreapprovalOwner(client, preapproval.handlers.clientTokens, storage.serverInstanceId).origin.credential_id! } } : {}),
    savedDataViewStore,
    // D-198 — `memory.*` owner-trusted pair-RPCs (Memory lens). Slice 1
    // `memory.list` reuses the audit store's `listRecent` origin filter; Slice
    // 2 adds the owner-authored `user_memory` store (create/get/update/delete +
    // the read union) and the realtime bus so a write silently refreshes paired
    // lenses. Absent `auditLog` → the whole slice drops (`not_configured`).
    ...(storage.auditLog
      ? {
          memoryRpcDeps: {
            auditLog: storage.auditLog,
            ...(app.userMemoryStore ? { userMemoryStore: app.userMemoryStore } : {}),
            ...(app.memoryRedactionStore ? { redactionStore: app.memoryRedactionStore } : {}),
            ...(storage.eventBus ? { bus: storage.eventBus } : {}),
            // D-336 — an imported claim keeps a linked end whose record is here (§3.8), and
            // the Delete count keys a deleted save's claim by the same records (slice B).
            claimRecords: ownerClaimRecords({
              ...(app.contactStoreRef ? { contacts: app.contactStoreRef } : {}),
              ...(storage.workEntityStoreRef ? { work: storage.workEntityStoreRef } : {}),
            }),
            // D-198 §13 — `memory.saves` reads a deleted note's words back from the chat
            // that saved it: its call rows, and the approval cards of saves held for you.
            ...(app.chatDeps
              ? {
                  readChatSaves: createChatSavesReader({
                    chatStore: app.chatDeps.store,
                    ...(app.chatDeps.planApprovalStore ? { plans: app.chatDeps.planApprovalStore } : {}),
                  }),
                }
              : {}),
          },
        }
      : {}),
    // D-174 #22 — `data.timeline` read pair-RPC (Data route drill-down).
    // Mirrors the recipe-channel `timeline-read` deps construction
    // (wire-executor-config.ts): db + auditLog + annotationStore are
    // required; enrichment + mcp-visibility stores fold in when present.
    // `gateMcpPrivate` is intentionally OMITTED → paired-client reads see
    // private rows (the MCP channel keeps its own gated handler).
    ...(storage.db && storage.auditLog && app.annotationStoreRef
      ? {
          timelineRpcDeps: {
            ...(collection.yours ? { loadContactInteractions: collection.yours.contactInteractions } : {}),
            timelineDeps: {
              db: storage.db,
              auditLog: storage.auditLog,
              annotationStore: app.annotationStoreRef,
              ...(app.enrichmentStoreRef
                ? { enrichmentStore: app.enrichmentStoreRef }
                : {}),
              // D-192 Fork B (B2) — surface a file record (CAS or vendor-mirror)
              // as the timeline's raw-record source, so the webclient Data→Files
              // drill-down shows the file's metadata. The loader is file-scoped
              // (returns null for other collections, unchanged). This is the
              // FIRST implementation of the long-unwired `loadCollectionRecord`.
              loadCollectionRecord: buildLoadFileCollectionRecord(
                createFileViewResolverFromRegistry(
                  collection.collectionRegistry,
                  app.fileMetaStoreRef,
                  app.fileSourceSyncStateRef,
                ),
              ),
              // D-226 — each installed pack's declared projection onto this
              // identity, computed from its live rows. The paired client is the
              // owner's own UI, so it sees this on the same terms it sees
              // private rows; the MCP channel wires the same loader behind its
              // own grant fence.
              rollupsForEntity: (collectionName: string, id: string) =>
                collectionName === 'contact'
                  // D-336 slice R — under every address the contact answers to.
                  ? readRootProjections(storage.recordsStore, 'contact', id,
                    app.contactStoreRef === undefined ? undefined : (email) => app.contactStoreRef!.addressSet(email)).map(toTimelineRollup)
                  : [],
            },
          },
        }
      : {}),
    // D-172 Half-A "open" — `data.file.read` owner read pair-RPC (Files tab
    // open/download). Same lazy `fileReadDeps` shape as compose-collection-
    // context's mail-send closure (registry + blobs + auditLog); yields
    // undefined on a dbless / no-CAS boot so the handler returns not_configured
    // rather than half-reading. Owner-trusted (registered-client boundary in the
    // handler) — the contract/egress gate is only for the AI/recipe channels.
    fileReadRpcDeps: {
      ...(fileRecipeBatches ? { recipeBatches: fileRecipeBatches } : {}),
      ...(fileUsage ? { fileUsage } : {}),
      ...(receptionRpcDeps?.fileVersionRequests ? { versionArrived: receptionRpcDeps.fileVersionRequests.hasArrived } : {}),
      ...(fileDownloadLinks ? { downloadLinks: fileDownloadLinks } : {}),
      diskRoom: () => storage.diskRoom.read(),
      conversions: {
        readers: () => {
          const config = execution.executeDeps.executorConfig;
          const resolution = buildPackOpResolution(
            () => execution.executeDeps.contractScan?.('installed_pack', []) ?? [],
            slug => config.manifests.get(slug),
          );
          return (['markitdown', 'docling'] as const).flatMap(converter => {
            const binding = resolution.get(`recued-core.${converter}`);
            if (!binding?.operations.has('document.to_markdown')) return [];
            return [{ converter, fingerprint: JSON.stringify([binding.catalog_slug, config.manifests.get(binding.catalog_slug)]) }];
          });
        },
        ocrReader: () => {
          const config = execution.executeDeps.executorConfig;
          const pack = buildPackOpResolution(
            () => execution.executeDeps.contractScan?.('installed_pack', []) ?? [],
            slug => config.manifests.get(slug),
          ).get('recued-core.ocrmypdf');
          if (!pack?.operations.has(PDF_OCR_OPERATION)) return;
          const manifest = config.manifests.get(pack.catalog_slug);
          const binding = manifest?.surfaces?.connector?.executes?.[PDF_OCR_OPERATION];
          const capture = binding?.kind === 'cli_invocation' ? binding.output_capture : undefined;
          if (binding?.kind !== 'cli_invocation' || binding.shape !== 'ref' || (binding.storage ?? 'temp') !== 'temp'
            || !capture || !('dir_arg' in capture) || capture.mime_type !== 'application/pdf'
            || binding.input_materialize?.kind !== 'file_ref' || binding.input_materialize.arg !== 'source') return;
          return JSON.stringify([pack.catalog_slug, manifest]);
        },
        execute: (request, client) => handleExecute(execution.executeDeps, { ...request, trigger_source: 'manual',
          instance_id: client.instance_id!, execution_source: buildRpcUserExecutionSource(client) }),
        runStatus: async run => (await storage.auditLog?.get(run))?.commit_status,
      },
      ...(storage.db && app.connectionStoreRef && storage.workEntityStoreRef ? {
        cloudAttachments: { db: storage.db, connections: app.connectionStoreRef, sources: storage.workEntityStoreRef,
          ...(app.fileSourceSyncStateRef ? { syncState: app.fileSourceSyncStateRef } : {}) },
      } : {}),
      // D-106 follow-up — a watched folder's file brought into Chat as a copy.
      ...(storage.db ? { folderAttachments: { db: storage.db, ...(storage.fileStack ? { instances: storage.fileStack.instances } : {}) } } : {}),
      getFileReadDeps: () => {
        if (!app.cacheBlobs) return undefined;
        // D-192 remote byte-fetch — when the file-source mirror + its connection
        // resolver are wired, a `file:remote:*` id lazily fetches the vendor's
        // bytes (S3 GetObject, …) instead of returning 501. The bundle is built
        // once in compose-app-context (shared by every file-read channel — recipe
        // / ai / mail / this pair-RPC).
        const remote = app.getRemoteFileReadDeps();
        return {
          registry: collection.collectionRegistry,
          blobs: app.cacheBlobs,
          ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
          ...(remote ? { remote } : {}),
        };
      },
    },
    // D-139 P5 — `data.contact.engagements.list` resolver pair-RPC. Reuses
    // the shared resolver bundle built once in compose-app-context so the
    // WS-rpc + MCP channels resolve identically. Absent (dbless boot /
    // missing stores) → the slice drops + the rpc returns `not_configured`.
    ...(app.contactEngagementsResolveDepsRef
      ? { contactEngagementsRpcDeps: app.contactEngagementsResolveDepsRef }
      : {}),
    ...(storage.s2sPreviewStoreRef
      ? {
          s2sPreviewDeps: {
            store: storage.s2sPreviewStoreRef,
            ...(storage.auditLog ? { auditLog: storage.auditLog } : {}),
            now: () => Date.now(),
            randomToken: () => randomBytes(32).toString('hex'),
          },
        }
      : {}),
    ...(receptionRpcDeps ? { receptionRpcDeps: {
      ...receptionRpcDeps,
      // D-426 § 5 — a path follows Reception's switch. Saving retries a
      // failed bind when needed, but a path of its own never opens the port.
      ...(receptionPrograms && exposureDeps ? { programs: {
        store: receptionPrograms,
        ...(staffPrograms ? { staff: staffPrograms } : {}),
        ownPorts,
        status: async (action) => {
          const machine = exposureDeps.getMachine();
          if (action === 'set') await machine.rebind();
          const { resolution } = await machine.current();
          return { reception_public: resolution.reception.public, public_port: publicPortStatus() };
        },
      } } : {}),
      ...(calendarBusyShares ? { calendarBusyShares } : {}),
      ...(fileDownloadLinks ? { fileDownloadLinks } : {}),
      ...(taskHandoffs ? { taskHandoffs } : {}),
      ...(pollCalendarDeps ? {
        checkAvailabilityPollCalendar: (event: import('@recued/contracts').AvailabilityPollEventDraft) =>
          checkAvailabilityPollCalendar(pollCalendarDeps, event),
        reschedulePollCalendar: createAvailabilityPollRescheduleCalendar(pollCalendarDeps),
      } : {}),
    } } : {}),
    // D-188 — augment the reception port deps with the master pause flag so
    // a paused server closes the public reception door (intake bypasses the
    // op-admission gate). Injected here, where `app.serverState` is in scope.
    ...(receptionPortDeps
      ? {
          receptionPortDeps: {
            ...receptionPortDeps,
            ...(calendarBusyShares ? { calendarBusyShares } : {}),
            ...(fileDownloadLinks ? { fileDownloadLinks } : {}),
            ...(taskHandoffs ? { taskHandoffs } : {}),
            isPaused: receptionPaused,
          },
        }
      : {}),
    // D-173 INT-3 — Reception Inbox rpc deps (the convergence). Absent
    // bundle (gate handles unwired) → the slice drops + `reception.inbox.*`
    // returns `not_configured`.
    ...(receptionInboxBundle
      ? {
          receptionInboxDeps: {
            ...receptionInboxBundle.receptionInboxDeps,
            // D-173 D10 (2026-11-28) — the export of turned-away requests opens each one as
            // `reception.record.open` does, with the reception key; without it, each is listed bare.
            ...(storage.intakeFormSubmissionStoreRef && app.keys
              ? {
                  openRecord: (record_id: string) => openReceptionRecord({
                    find: (id: string) => storage.intakeFormSubmissionStoreRef!.findById(id),
                    open: (row: Parameters<typeof openReceptionRecordBlob>[0]['row']) =>
                      openReceptionRecordBlob({
                        key: deriveFormSubmissionPiiKeyFromSubDek(app.keys!.getSubDEK('reception')),
                        row,
                      }),
                    formName: receptionFormName,
                  }, record_id),
                }
              : {}),
            // 2026-11-28 — the export opens a drop too: what the visitor sent with the file, and the file's name.
            ...(storage.dropBlobStoreRef && app.keys
              ? {
                  openDrop: (record_id: string) => openReceptionDrop({
                    find: (id: string) => storage.dropBlobStoreRef!.findById(id),
                    key: () => deriveDropBlobPiiKeyFromSubDek(app.keys!.getSubDEK('reception')),
                  }, record_id),
                }
              : {}),
            // 2026-11-28 — Remove (`reception.inbox.remove`): what the visitor sent behind a request. A drop's
            // file in Data → Files is named, never deleted here.
            ...(storage.intakeFormSubmissionStoreRef || storage.dropBlobStoreRef
              ? {
                  visitorRecords: composeReceptionVisitorRecords({
                    ...(storage.intakeFormSubmissionStoreRef ? { submissions: storage.intakeFormSubmissionStoreRef } : {}),
                    ...(storage.dropBlobStoreRef ? { drops: storage.dropBlobStoreRef } : {}),
                  }),
                }
              : {}),
          },
        }
      : {}),
    // D-210 step 2a — the reception RECORD read surface. Gated on EITHER store: the handler
    // answers with the kind it has, because a missing booking store must not hide the
    // submissions. Neither present ⇒ omitted ⇒ the method is not registered at all, which is
    // the honest answer on a db-less boot (a registered method over no store would answer
    // `[]`, and on THIS surface `[]` reads as "you have received nothing").
    // ⚠ D-210 A.8 slice 4b-ii — BOTH arms read the MERGED store now; the handler
    // tells the two flows apart with `record_kind`, not by which store it holds.
    // 🔴 Pointing `getBookingStore` at the old ref here would have compiled
    // fine (a conditional SPREAD skips tsc's excess-property check) and the
    // owner's booking list would have silently read an EMPTY table.
    ...(storage.intakeFormSubmissionStoreRef
      ? {
          receptionRecordDeps: {
            getBookingStore: () => storage.intakeFormSubmissionStoreRef,
            getSubmissionStore: () => storage.intakeFormSubmissionStoreRef,
            formName: receptionFormName,
            // D-149 § N.6 — `reception.record.open`, the owner opening ONE record. Only with
            // the reception key: without it the method stays unregistered (`not_configured`)
            // rather than answering every record as unreadable.
            ...(app.keys
              ? {
                  openRecord: {
                    find: (record_id: string) => storage.intakeFormSubmissionStoreRef!.findById(record_id),
                    open: (row: Parameters<typeof openReceptionRecordBlob>[0]['row']) =>
                      openReceptionRecordBlob({
                        key: deriveFormSubmissionPiiKeyFromSubDek(app.keys!.getSubDEK('reception')),
                        row,
                      }),
                    formName: receptionFormName,
                    ...(collection.inboundFileCollection ? {
                      readAttachment: (row: Parameters<typeof resolveIntakeFormAttachment>[0]) =>
                        resolveIntakeFormAttachment(row, collection.inboundFileCollection!),
                    } : {}),
                  },
                }
              : {}),
          },
        }
      : {}),
    // D-210 Appendix B — `reception.manage.mint`. Needs all three: the manage
    // credential store (to issue), the booking's work entity (`readBooking`, for
    // its `reception_record_id`) and the submission store (`findById`). Any
    // absent ⇒ the method is not registered rather than half-wired.
    // ⚠ This object still passed the pre-A.2 `listInboundLinks` walk and no
    // `readBooking` until 2026-10-21: `ServerConfig` never declared the key, so
    // tsc checked nothing here and `server.ts` dropped it, and the method never
    // answered on a live server.
    ...(app.receptionManageCredentialStoreRef
      && storage.intakeFormSubmissionStoreRef
      && storage.workEntityStoreRef
      ? {
          receptionManageMintDeps: {
            getCredentialStore: () => app.receptionManageCredentialStoreRef!,
            readBooking: (id: string) => storage.workEntityStoreRef!.readBooking(id),
            getBookingStore: () => storage.intakeFormSubmissionStoreRef!,
            now: () => Date.now(),
          },
        }
      : {}),
    // D-240 § D11 — `reception.lookup.revoke`. Needs only the credential store:
    // it revokes CREDENTIALS, and deliberately does not check that the record
    // still exists (a record collected by retention whose link is still in
    // someone's inbox is exactly when a revoke is most wanted).
    //
    // ⚠ THIS IS A CONDITIONAL SPREAD, so tsc will NOT catch a key `ServerConfig`
    // does not declare — which is how this one, `receptionRecordDeps` and
    // `receptionManageMintDeps` were all dropped until 2026-10-21 while
    // `d-240-slice6-lookup-revoke` (which builds the slice directly) stayed
    // green. The guards are `server-config-forwarding.test.ts` (every key here
    // is declared) and `archive-rpc-wiring.test.ts` (the method answers live).
    ...(app.receptionManageCredentialStoreRef
      ? {
          receptionLookupRevokeDeps: {
            getCredentialStore: () => app.receptionManageCredentialStoreRef!,
            now: () => Date.now(),
          },
        }
      : {}),
    // D-165 enroll-host #1 (vendor OAuth popup) — slice 2b Piece W. The
    // seam in `createServerHandlerSet` mounts the `createVendorOAuthComplete
    // PortHandler` on the `oauth` path role when these deps are present
    // (else the role is absent → path-router 404s `/oauth/complete`). Shares
    // the start↔complete stores + signing identity with `vendorOAuthStart`
    // above. `onCompleted` fires AFTER a successful completion response is
    // written, fanning the `{ flow_id }`-only completion broadcast (NEVER the
    // refresh_token — the bus reaches every paired client) so the dialog
    // claims the credential point-to-point via `takeVendorOAuthResult`.
    ...(vendorOAuth
      ? {
          oauthCompletePortDeps: {
            identity: vendorOAuth.identity,
            ...(collection.oauthAppConfigDeps ? { oauthAppConfig: collection.oauthAppConfigDeps.store } : {}),
            flowStore: vendorOAuth.flowStore,
            resultStore: vendorOAuth.resultStore,
            serverPublicUrl: vendorOAuth.serverPublicUrl,
            onCompleted: (flow_id: string) => {
              rpc.observabilityBundle.eventsDeps.bus.emit({
                kind: 'connection.vendor_oauth_completed',
                flow_id,
              });
            },
          },
        }
      : {}),
    // D-158 P2b-ii — mounts the `/ask/<ask_id>` notification ask-landing
    // handler on the `ask` path role when the block is up (else absent →
    // path-router 404s `/ask/*`).
    ...(askLandingPortDeps ? { askLandingPortDeps } : {}),
    eventsDeps: rpc.observabilityBundle.eventsDeps,
    ...(rpc.observabilityBundle.auditExportDeps
      ? { auditExportDeps: rpc.observabilityBundle.auditExportDeps }
      : {}),
    ...(rpc.observabilityBundle.executionFeedDeps
      ? { executionFeedDeps: rpc.observabilityBundle.executionFeedDeps }
      : {}),
    ...(rpc.observabilityBundle.statusPageDeps
      ? { statusPageDeps: rpc.observabilityBundle.statusPageDeps }
      : {}),
    ...(app.chatDeps ? { chatDeps: app.chatDeps } : {}),
    ...(mcpHttpDeps ? { mcpHttpDeps } : {}),
    ...(llmGatewayDeps
      ? {
          llmGatewayDeps: {
            ...llmGatewayDeps,
            isStopping: () => lifecycle?.machine.isAtLeast('draining') === true,
            // D-188 — the AI door is shut while the owner's pause holds (a lockdown).
            ...(app.serverState !== undefined
              ? { isPaused: (): boolean => app.serverState!.isPaused() }
              : {}),
          },
        }
      : {}),
  });

  // D-169 P0 follow-on (Codex 2026-05-28 Angle 2 fold) — publish the
  // live bridge dispatcher to the executor's late-bound ref BEFORE the
  // listener coordinator starts + before schedulers spin up. The
  // post-extraction chain calls `startPostListenerRuntime` AFTER this
  // helper returns; without an in-chain publish, cron + auto_run could
  // dispatch a DOM step before `lateBound.publishBridgeDispatcher` fires
  // and the runner adapter mis-classifies the unwired state as
  // "no bridge connected." Publishes `undefined` when the registry isn't
  // wired (composeExecutionContext always passes `getBridgeDispatcher`
  // so the ref's getter returns this exact value verbatim).
  options.publishBridgeDispatcher?.(serverHandlerSet.wsHandle.bridgeDispatcher);
  if (serverHandlerSet.wsHandle.bridgeReminders) execution.notificationBlock?.bindBridgeReminders(serverHandlerSet.wsHandle.bridgeReminders);

  // D-169 P1 — Bind the live WS handle into the system-status thunk
  // ref. Construct order: deps → createServerHandlerSet → wsHandle
  // available. The thunk reads through this ref on every status fetch,
  // so the side-panel's first mount tick sees the live serving count
  // even if the panel opens before the listener accepts traffic.
  wsHandleForStatusRef = serverHandlerSet.wsHandle;

  // Resolve LAN bind address per § A.7.5, with both inputs the resolver has
  // always accepted and nothing supplied until now:
  //   - the owner's `network.lan_bind_address` (config.toml / setConfigField —
  //     there is no generic runtime-config page in the webclient yet);
  //   - the host's default-route gateway, which resolves the multi-interface
  //     case (Docker bridge / VM bridge / VPN alongside the real LAN) that
  //     otherwise lands on `ambiguous_lan_candidates` + loopback.
  // Both are best-effort: no config store (dbless boot) or an unreadable
  // routing table just returns undefined, which is the behaviour this call
  // had unconditionally before.
  const lanResolution = resolveLanAddress({
    override: runtimeConfig
      ? (runtimeConfig.get('network.lan_bind_address') as string)
      : undefined,
    defaultRouteGateway: readDefaultRouteGateway(),
  });
  // Two different addresses, deliberately (see `ResolvedLanAddress`):
  //   - what the listener BINDS — `0.0.0.0` for a detected LAN address, so
  //     the loopback origin the webclient needs is served too;
  //   - what we ADVERTISE — the LAN IP, for pairing address hints + docs.
  const lanBindAddress = lanResolution.bind_address;
  const lanAdvertisedAddress = lanResolution.address;

  /** This machine's advertised LAN address, RE-RESOLVED on demand.
   *
   *  ⛔⛔ THE PORT MAPPING CLOSED OVER THE BOOT-TIME VALUE. After a DHCP renewal
   *  or a network switch the mapping kept naming the machine's OLD internal
   *  client, and `planIgdBoot`'s DHCP-move branch — which exists precisely to
   *  recover from that — could never fire, because production never supplied a
   *  changed address. Half the network snapshot was live (the gateway WAS
   *  re-read every reconcile) and half was frozen at boot.
   *
   *  ⚠ NOT FOR THE BIND. The listener's address is settled at startup by
   *  construction and must not move under a running socket. This is for the
   *  callers whose question is "where am I on this network RIGHT NOW" — the
   *  mapping's destination, and the interface SSDP leaves by.
   *
   *  ⚠ FALLS BACK TO THE BOOT VALUE if a later resolve comes back empty: a
   *  transient failure to read the routing table is not evidence that we moved. */
  const readLanAddressNow = (): string => {
    try {
      const now = resolveLanAddress({
        override: runtimeConfig
          ? (runtimeConfig.get('network.lan_bind_address') as string)
          : undefined,
        defaultRouteGateway: readDefaultRouteGateway(),
      }).address;
      return now.length > 0 ? now : lanAdvertisedAddress;
    } catch {
      return lanAdvertisedAddress;
    }
  };

  /** The public port the LISTENER IS ACTUALLY BOUND ON, right now.
   *
   *  ⛔⛔ ONE VALUE FOR THE LISTENER, THE MAPPING AND THE ADVERTISED URLS,
   *  BECAUSE THEY WERE THREE. The listener captured `public_port` at compose
   *  time; the mapping supervisor re-read the config key every reconcile; the
   *  URL builders read it lazily. Editing 443 to 8446 released a working router
   *  forward, created one to a port nothing served, and started advertising an
   *  address that did not answer.
   *
   *  ⚠ THE FIRST FIX FROZE THE WRONG END. It made the mapping follow the
   *  listener and declared `public_port` restart-required — on the belief that
   *  the path coordinator could not rebind live. It can: `applyResolution`
   *  already stops and rebinds a SINGLE listener for a TLS-mode flip, and a port
   *  change is the same shape (a bound socket cannot move ports any more than it
   *  can move addresses). The restart requirement was a property of the SEAM —
   *  `public_port` was closure-captured, so nothing could ask the listener to
   *  move — not of the system.
   *
   *  ⇒ Now: a write to `public_port` rebinds the public listener in place, and
   *  everything downstream follows because they all read THIS, which is updated
   *  only once a bind actually succeeded. ⛔ It is still the BOUND port, never
   *  the configured one — a failed rebind must not make three surfaces start
   *  advertising a port nothing is listening on. That was the original bug and
   *  it is the one thing that must not come back. */
  let boundPublicPort = runtimeConfig
    ? (runtimeConfig.get('public_port') as number)
    : DEFAULT_PUBLIC_PORT;
  /** The public port last asked of the listeners: what they bind whenever they bind, which
   *  `boundPublicPort` follows only once a bind succeeds. They differ after a move that failed, or
   *  one made while no path was public. */
  let requestedPublicPort = boundPublicPort;
  // D-272 — publish the BOUND address to `network.local_urls`, which folds it
  // into `lan_exposure`. Assigned here because this is where it becomes known.
  lanBindAddressRef = lanBindAddress;

  /** ⚠ Rebuilt on every operation rather than cached. Which protocol answers —
   *  and whether either does — changes when the machine moves networks, and a
   *  client pinned at boot would keep talking to the last network's router. */
  const resolvePortMappingActuatorForHost = () => resolvePortMappingActuator({
    gateway: readDefaultRouteGateway(),
    // ⚠ The SSDP bind interface AND the IGD internal client both come from here,
    // so a stale value sends discovery out the wrong interface and names the
    // wrong destination — see `readLanAddressNow`.
    lanAddress: readLanAddressNow(),
    ssdp: createSsdpTransport(),
    httpPost: createIgdHttpPost(),
    fetchDescription: createIgdDescriptionFetch(),
  });

  // ── D-273 — automatic port mapping ──────────────────────────────────────
  //
  // ⛔ OFF UNLESS THE OWNER TURNED IT ON. `network.auto_port_mapping` defaults
  // to false, and the supervisor's first reconcile with it off is a no-op that
  // still runs DETECTION — which is the whole of P0: the router step can say
  // "your router supports this" before anyone opens anything.
  //
  // ⚠ Started only where a database exists. A dbless boot has nowhere to record
  // what we mapped, and without that record we would be the blind-deleting
  // client D-273 exists to avoid.
  // ⛔ THE WHOLE BLOCK IS NON-FATAL. This is an optional convenience that talks
  // to hardware we do not control, over protocols half the fleet implements
  // loosely. `resolvePortMappingActuator` already degrades internally; this is
  // the same rule one level up, where a throw would stop the SERVER starting
  // rather than stopping a port from being mapped. The composition root is
  // exactly where that distinction is decided.
  try {
  if (storage.db) {
    const portMappingStore = createPortMappingStore(storage.db);
    portMappingSupervisorRef = createPortMappingSupervisor({
      store: portMappingStore,
      readDesire: () => composePortMappingDesire({
        enabled: runtimeConfig?.get('network.auto_port_mapping') === true,
        gateway: readDefaultRouteGateway(),
        // ⚠ SSDP IS WIRED HERE, so a host with no readable default route can
        // still find a router. Without this the desire short-circuits to
        // `no_gateway` and win32 — where the read ALWAYS returns undefined —
        // never reaches the IGD path at all.
        discoveryAvailable: true,
        // ⛔ THE ADVERTISED ADDRESS, NOT THE BIND ADDRESS. The bind is `0.0.0.0`
        // so loopback stays served; a mapping must name a real host.
        // ⛔⛔ AND RE-RESOLVED PER RECONCILE — see `readLanAddressNow`. This
        // closed over the boot-time value, so a DHCP move left the mapping
        // naming a host we no longer are, and the planner's DHCP-move branch
        // could never fire because production never supplied a changed address.
        lanAddress: readLanAddressNow(),
        // ⛔⛔ THE PORT THE LISTENER IS ACTUALLY ON, NOT THE CONFIGURED ONE.
        // This read `runtimeConfig.get('public_port')` fresh while the LISTENER
        // held its startup port, so editing 443 to 8446 released the working
        // forward and created one to a port nothing served.
        //
        // 🔑 A MAPPING IS A PROMISE ABOUT A LISTENER, so it is derived from the
        // listener, never from the wish. `boundPublicPort` now MOVES — but only
        // after a rebind succeeds — so the mapping follows a live port change on
        // its next reconcile with no restart and no special handling here. The
        // supervisor was never boot-bound; freezing this value was what made it
        // look that way.
        publicPort: boundPublicPort,
      }),
      // ⛔⛔ `getMapping` IS FORWARDED NOW, AND DROPPING IT WAS THE WHOLE DEFECT.
      // This object used to expose `map`/`unmap` only, so the supervisor could
      // never tell an IGD router from a NAT-PMP one and always ran the blind
      // plan — which overwrites whatever is on the port and deletes without
      // looking. `resolvePortMappingActuator` has returned `getMapping` for IGD
      // since P2; the composition root threw it away.
      //
      // ⚠ IT IS ALWAYS PRESENT AND MAY ANSWER `undefined`, which is the honest
      // shape: the protocol that answers can change between calls when the
      // machine moves networks, so capability is a per-call fact, not a
      // per-composition one. The supervisor treats a thrown/absent answer as
      // "cannot enumerate" and falls back.
      makeActuator: () => ({
        // ⚠ Resolved per call and cached only for the duration of one operation:
        // which protocol answers can change when the machine moves networks.
        map: async (a) => {
          const resolved = await resolvePortMappingActuatorForHost();
          if (resolved === null) throw new Error('port mapping: no gateway answered');
          return resolved.actuator.map(a);
        },
        unmap: async (a) => {
          const resolved = await resolvePortMappingActuatorForHost();
          // ⛔ THROWS RATHER THAN RETURNING QUIETLY. This used to `return`, so a
          // gateway that had gone away read to the caller as a completed
          // deletion — the record was cleared and the owner was told the port
          // was closed while the lease stayed open on the router.
          if (resolved === null) throw new Error('port mapping: no gateway answered');
          await resolved.actuator.unmap(a);
        },
        getMapping: async (a) => {
          const resolved = await resolvePortMappingActuatorForHost();
          if (resolved === null || resolved.getMapping === null) {
            throw new Error('port mapping: this gateway cannot be asked');
          }
          return resolved.getMapping(a);
        },
      }),
      // ⚠ Resolved against whichever gateway answers NOW, not recorded at boot.
      canEnumerate: async () => {
        const resolved = await resolvePortMappingActuatorForHost();
        return resolved !== null && resolved.getMapping !== null;
      },
      detect: async () => {
        const resolved = await resolvePortMappingActuatorForHost();
        if (resolved === null) return { kind: 'unknown', detail: 'no gateway answered' };
        portMappingProtocolRef = resolved.protocol;
        // ⚠ Detection needs ONE method, and the probe type says so — the stub
        // `map`/`unmap` this used to carry were a smell: a detector that could
        // be handed something able to open a port is a detector one edit away
        // from doing it.
        return detectPortMappingSupport({
          externalAddress: () => resolved.externalAddress(),
        });
      },
      // ⚠ GUARDED ON THE METHOD, NOT THE OBJECT. `RuntimeConfigStore` declares
      // `onChange`, but this composer is reached with partial stores, and
      // without the check a missing method turns an OPTIONAL feature into a
      // failed boot. Absent → no live remap on a `public_port` edit, which is a
      // degraded feature rather than a dead server.
      ...(typeof runtimeConfig?.onChange === 'function'
        ? { onConfigChange: (listener) => runtimeConfig.onChange(() => { listener(); }) }
        : {}),
      log: (level, message) => {
        if (level === 'warn') console.warn(message);
        else console.log(message);
      },
    });
    portMappingSupervisorRef.start();
  }
  } catch (err) {
    portMappingSupervisorRef = null;
    console.warn(
      '[port-mapping] disabled: '
      + (err instanceof Error ? err.message : String(err)),
    );
  }
  // Spell out what the bind actually reaches. `0.0.0.0` serves loopback AND
  // the LAN IP; a single address serves only itself — and an operator who
  // pinned one needs to see that loopback went with it, because that is the
  // origin the bundled webclient can boot from.
  const reachable = lanBindAddress === '0.0.0.0'
    ? [...new Set(['127.0.0.1', lanAdvertisedAddress])].join(' + ')
    : lanBindAddress;
  console.log(
    `[network] LAN bind: ${lanBindAddress} (reachable at ${reachable};`
    + ` source=${lanResolution.source}; candidates=${lanResolution.candidates.length})`,
  );
  // Loud, standing, and actionable: a silently-dropped override reads exactly
  // like one that was never saved. Names the value, why it lost, and what the
  // machine actually offers.
  if (lanResolution.override_ignored) {
    console.warn(
      `[network] ignoring network.lan_bind_address='${lanResolution.override_ignored.value}'`
      + ` — this machine has no such address (reason=${lanResolution.override_ignored.reason}).`
      + ` Bound ${lanBindAddress} instead.`
      + (lanResolution.candidates.length > 0
        ? ` Available: ${lanResolution.candidates.map((c) => `${c.address} (${c.iface})`).join(', ')}.`
        : ''),
    );
  }
  // A typo in there counts everybody behind that proxy as one visitor again, and nothing else would show it.
  const sayUnreadProxies = (): void => {
    for (const entry of readTrustedProxies(String(runtimeConfig?.get('network.trusted_proxies') ?? '')).unread) {
      console.warn(`[network] network.trusted_proxies: passed over '${entry}'. It takes own network, this computer, cloudflare,`
        + ' none, an address, or a range such as 203.0.113.0/24, with commas between.');
    }
  };
  sayUnreadProxies();
  runtimeConfig?.onChange?.((key) => { if (key === 'network.trusted_proxies') sayUnreadProxies(); });

  // Stays empty: the certificates are per name, in the TLS domain store, which
  // the public listener asks at every handshake (`tls_domain_lookup` below).
  // ⛔ Filling this one would make the listener https only, and a proxy in
  // front of it sends plain http.
  const certChain = createCertChainHolder(null);
  // ⚠ The same value the port mapping is derived from — see `boundPublicPort`.
  const publicPort = boundPublicPort;
  const tlsDomainStore = tlsDomainDeps?.getStore();
  const hostnameBindingLookup = tlsDomainStore
    ? createHostnameSniBindingLookup(storage.hostnameRegistryStore)
    : undefined;
  const namedPrograms = createNamedPrograms(storage.hostnameRegistryStore);

  const listenerCoordinator = createProductionPathListenerCoordinator({
    handlers: serverHandlerSet.handlers,
    upgradeHandlers: serverHandlerSet.upgradeHandlers,
    legacyAliases: serverHandlerSet.legacyAliases,
    // D-148 FU#7 — bare-302 root redirect handler. The coordinator
    // threads this onto the public listener via `PathListenerSetOptions.rootHandler`
    // on every rebuild; LAN listener never sees it (the path-router
    // gates it with `listener === 'public'`). Absent → public-listener
    // bare `/` 404s as it did pre-FU#7.
    ...(serverHandlerSet.rootHandler
      ? { rootHandler: serverHandlerSet.rootHandler }
      : {}),
    // Offline-pairing convenience — the LAN bare-`/` handler (mirror of
    // `rootHandler`, LAN-scoped). Present only when a verified webclient
    // bundle loaded at boot; the coordinator threads it onto the LAN
    // listener so a self-hoster's `http://localhost:<port>/` 302-redirects
    // to `/webclient/` to pair offline. Absent → LAN bare `/` 404s.
    ...(serverHandlerSet.lanRootHandler
      ? { lanRootHandler: serverHandlerSet.lanRootHandler }
      : {}),
    // R26.2 Delta 3 — the webclient bundle handler is now a normal
    // `webclient` entry in `serverHandlerSet.handlers` (forwarded via the
    // `handlers` line above), gated by the per-listener
    // `resolution.webclient` grid bit. No separate threading + no
    // structural LAN-only carve-out.
    cert_chain: certChain,
    ...(hostnameBindingLookup ? { hostname_binding_lookup: hostnameBindingLookup } : {}),
    ...(tlsDomainStore
      ? {
          tls_domain_lookup: (servername: string) => tlsDomainStore.lookup(servername),
          tls_domain_prepare: (servername: string) => tlsDomainStore.prepare(servername),
        }
      : {}),
    named_programs: namedPrograms,
    ...(staffPrograms ? { staff_programs: {
      any: staffPrograms.any, target: staffPrograms.target, isPaused: receptionPaused,
    } } : {}),
    ...(receptionPrograms && receptionPortDeps ? { reception_programs: {
      portFor: receptionPrograms.portFor,
      isPaused: receptionPaused,
    } } : {}),
    program_visitor: visitorForPrograms(visitorOfSettings(runtimeConfig)),
    lan_port: port,
    // Public listener port defaults to 443 unless overridden in
    // recued.config. The persisted exposure state's `public` bits are
    // false at first boot (lan_only), so this listener doesn't actually
    // bind until the user toggles.
    public_port: publicPort,
    // ⛔ `boundPublicPort` FOLLOWS EVERY BIND, not only the ones a port change made: an exposure
    // flip binds the port last asked for, which can differ from the one advertised (asked for while
    // no path was public, or after a move that failed). Only a listening public listener moves it,
    // so a failed bind never advertises a port nothing serves.
    on_applied: (statuses) => {
      const pub = statuses.find((status) => status.listener === 'public');
      if (pub?.listening === true && pub.port > 0 && pub.port !== boundPublicPort) {
        boundPublicPort = pub.port;
        console.log(`[listener] public port moved to ${String(pub.port)}`);
      }
    },
    log: (level, msg, data) => {
      const fn =
        level === 'error'
          ? console.error
          : level === 'warn'
            ? console.warn
            : console.log;
      fn(`[listener] ${msg}`, data ?? '');
    },
  });

  // ── the public port follows the names ───────────────────────────────────
  //
  // D-425 — a name that opens another program needs the public port open, with
  // or without a public path of Recued's own. Names change in the background
  // too: one is verified, or switched off with the Pro subscription.
  const settlePublicPort = async (): Promise<HostnameSetProgramResponse['public_port']> => {
    const machine = exposureDeps?.getMachine();
    if (machine === undefined) throw new Error('exposure machine not wired');
    await machine.rebind();
    return publicPortStatus();
  };
  const publicPortStatus = (): HostnameSetProgramResponse['public_port'] => {
    const status = listenerCoordinator.status().find((one) => one.listener === 'public');
    return status?.listening === true
      ? { port: status.port, listening: true }
      : {
          port: requestedPublicPort,
          listening: false,
          ...(status?.failure !== undefined ? { failure: status.failure } : {}),
        };
  };
  let openForPrograms: boolean | undefined;
  const stopFollowingNames = storage.db
    ? onHostnamesChanged(storage.db, () => {
        const wanted = namedPrograms.any() || staffPrograms?.any() === true;
        if (wanted === openForPrograms) return;
        openForPrograms = wanted;
        settlePublicPort().catch((err: unknown) => {
          console.warn('[listener] the public port did not follow the names', err);
        });
      })
    : undefined;

  // ── the public address's facts ──────────────────────────────────────────
  //
  // How this listener serves, for the links built from here on: whether the
  // public listener is up, which paths the Exposure grid makes Public, the
  // apex mode, whether a webclient bundle loaded. The grid is read on each
  // probe round and pushed here on every change; the rest is read live.
  const publicAddressFacts = createListenerPublicAddressFacts({
    readResolution: async () => {
      const machine = exposureDeps?.getMachine();
      if (machine === undefined) throw new Error('exposure machine not wired');
      return (await machine.current()).resolution;
    },
    apexMode: () =>
      (runtimeConfig?.get('network.apex_mode') as RootApexMode | undefined)
      ?? DEFAULT_ROOT_APEX_MODE,
    webclientBundleLoaded: webclientBundle != null,
    publicListenerBound: webhookPublicListenerBound,
  });
  storage.publicAddress.bindFacts(publicAddressFacts);
  // An object, not a string: its identity cannot collide with a client's id.
  const publicAddressSubscriber = { subscriber: 'public-address' };
  storage.eventBus?.subscribe(
    publicAddressSubscriber,
    { kinds: ['exposure_changed'] },
    (event) => {
      if (event.kind !== 'exposure_changed') return;
      publicAddressFacts.setResolution(event.resolution);
      storage.publicAddress.publish();
    },
  );

  // ── a live `public_port` edit moves the listener ────────────────────────
  //
  // ⛔⛔ THE PORT IS THE ONE SETTING WHOSE WHOLE POINT IS TO MOVE. A self-hoster
  // putting Recued behind an existing web server needs 443 free; telling them to
  // restart for it — as this did until today — makes the setting useless on a
  // machine they cannot casually bounce.
  //
  // ⚠ ONLY `boundPublicPort` MOVES ON SUCCESS. The rebind can fail (the new port
  // is taken, privileged, or the machine refuses it), and `startListener`
  // records that rather than throwing. If the advertised port followed the
  // CONFIG instead of the BIND, a failed move would leave three surfaces
  // publishing an address nothing serves — which is the original defect, from
  // the other direction.
  //
  // ⚠ NON-FATAL, like every other optional block here: a throw while rebinding
  // must not take down a server that is currently serving.
  if (runtimeConfig !== undefined && typeof runtimeConfig.onChange === 'function') {
    runtimeConfig.onChange(() => {
      const wanted = runtimeConfig.get('public_port') as number;
      // Nothing to do only when the port is both bound and the one asked for. Bound but not asked
      // for: a move that failed is still being asked for, and setting the port back must ask again
      // (the listener is down meanwhile). Asked for but not bound: a failed move is retried.
      if (typeof wanted !== 'number' || (wanted === boundPublicPort && wanted === requestedPublicPort)) return;
      void (async () => {
        try {
          // ⚠ THE LIVE RESOLUTION, not a remembered one. `applyResolution`
          // rewrites the shared table, so passing a stale copy would silently
          // revert whatever exposure change happened since.
          const machine = exposureDeps?.getMachine();
          if (machine === undefined) return;
          const { resolution } = await machine.current();
          requestedPublicPort = wanted;
          const statuses = await listenerCoordinator.apply({
            resolution,
            // ⛔ The address the exposure machine binds, or the coordinator
            // rebuilds BOTH listeners, now and at the next exposure change.
            bind_addresses: { lan: lanBindAddress, public: '0.0.0.0' },
            ports: { public: wanted },
          });
          if (statuses.public.listening) {
            // `on_applied` has adopted it already, unless the coordinator reports without one.
            if (boundPublicPort !== wanted) {
              boundPublicPort = wanted;
              console.log(`[listener] public port moved to ${String(wanted)}`);
            }
          } else if (statuses.public.failure === undefined) {
            // Off because no path is public: nothing failed, and the port is bound when one is.
            console.log(
              `[listener] public port set to ${String(wanted)}; the public listener binds it once a`
              + ' path is public',
            );
          } else {
            // ⛔ NOT ADOPTED. Everything downstream keeps advertising — and the
            // router mapping keeps pointing at — the port still being served.
            console.warn(
              `[listener] public port ${String(wanted)} did not bind`
              + ` (${statuses.public.failure ?? 'unknown'}); still on `
              + `${String(boundPublicPort)}`,
            );
          }
        } catch (err) {
          console.warn('[listener] public port change failed', err);
        }
      })();
    });
  }

  // Start only after every handler and listener dependency has composed. If a
  // later constructor above throws, no polling timer survives failed startup.
  // ⛔ The messengers wait for the boot to complete, too: a Slack or Telegram
  // message goes into the chat, and what the rest of the boot wires (the source
  // write executor, read-through reads, schedulers) is not there yet, so its
  // answer would be refused or reduced. The web app's RPC and MCP over HTTP
  // answer "not ready" until then; messages wait at the vendor meanwhile.
  let holdMessengerIngress: (() => void) | undefined;
  if (messengerIngressSupervisor && lifecycle && lifecycle.machine.state !== 'running') {
    holdMessengerIngress = lifecycle.machine.onStateChange((_prev, next) => {
      if (next === 'booting') return;
      holdMessengerIngress?.(); holdMessengerIngress = undefined;
      if (next !== 'running') return;
      messengerIngressSupervisor.start().catch((err) => {
        console.warn('[messenger-ingress] start after boot failed', err);
      });
    });
  } else {
    await messengerIngressSupervisor?.start();
  }
  // D-158 P3 — the notification block's sweep waits for the same flip: an open
  // ask's email and an approved run reach the mailboxes and calendars
  // `startCollectionAdapters` registers after the boot's recovery step.
  let holdNotificationSweep: (() => void) | undefined = execution.notificationBlock
    ? recoverPendingAsksOnceRunning({ block: execution.notificationBlock, ...(lifecycle ? { lifecycle } : {}),
      ...(receptionInboxBundle?.recoverPendingRejections
        ? { recoverInboxRejections: receptionInboxBundle.recoverPendingRejections } : {}),
      ...(approvalAhead ? { askAfterStart: () => approvalAhead.after(storage.approvalsBeforeStart ?? [], 'Recued') } : {}),
    })
    : undefined;
  webhookOutboxRuntime?.start();
  webhookUnsettledCreateSweep?.start();
  webhookExpectationAlerts?.start();
  mailFollowUpRuntime?.start();
  mailFollowUpAlerts?.start();
  mailReplyAlerts?.start();
  mailReplyPrepare?.start();
  mailThreadReplyPrepare?.start();
  savedDataViewAlerts?.start();
  expectedFiles?.start();
  customerWatches?.start();
  mailboxSyncAlerts?.start();
  authenticationAlerts?.start();
  promptScheduleAlerts?.start();
  promptScheduleDone?.start();
  emailCloseDay?.start();
  const tickTaskRepeats = (): void => {
    if (!taskRepeatTimer || (lifecycle && lifecycle.machine.state !== 'running')) return;
    if (!(app.isVaultUnlocked?.() ?? !app.keys) || app.serverState?.isPaused()) return;
    try { collection.workEntityDispatchers?.taskRepeatTick(); }
    catch (error) { console.error('[task-repeat] Could not create the next occurrence', error); }
  };
  // D-403 — the disk is looked at each minute, and the owner told when it runs low, fills (new mail
  // and calendar copies then wait for room; nothing is deleted) or has room again, with the kind
  // that grew most and a link to Storage.
  const stopDiskNotices = execution.notificationBlock
    ? createDiskRoomNotifier({
        monitor: storage.diskRoom,
        notify: (message) => execution.notificationBlock!.notify(message),
        growing: () => ownerStorage?.read().growing,
        log: (message, error) => console.warn(`[storage] ${message}`, error),
      })
    : undefined;
  storage.diskRoom.start();
  let taskRepeatTimer = collection.workEntityDispatchers ? setInterval(tickTaskRepeats, 30_000) : undefined;
  taskRepeatTimer?.unref();
  const stopTaskRepeats = (): void => {
    clearInterval(taskRepeatTimer);
    taskRepeatTimer = undefined;
  };
  tickTaskRepeats();

  // ⛔ What would otherwise START work during a restart is told to stop the
  // moment the server begins stopping, before any drain step waits on anything:
  //  - the chat's turn queue claimed a waiting turn every second and nothing
  //    closed it, so it kept starting turns that call the model and their tools
  //    while the drain stopped both. Closed, it claims none, and a running turn
  //    settles `interrupted` at its next check (`chat-turn-queue.ts`);
  //  - an answer (Approve in the web app, a messenger button, an email reply) is
  //    recorded and its handler — for an approval, the whole resumed run — is
  //    left to the next start's sweep, once that server runs
  //    (`NotificationBlock.beginStopping`, `recoverPendingAsksOnceRunning`).
  // D-188 — a pause the owner set before a restart holds after it. ⛔ The flag was stored, but
  // only the toggle stopped the server's own work and its sync, so a restart while paused
  // started every schedule, trigger and poll again. Once the server runs (and again after a
  // maintenance window), a stored pause is applied as the toggle applies it.
  if (lifecycle && app.serverState !== undefined) {
    const serverState = app.serverState;
    lifecycle.machine.onStateChange((_prev, next) => {
      if (next !== 'running' || !serverState.isPaused()) return;
      void Promise.resolve(bootstrapDeps?.onPauseChanged?.(true)).then(() => {
        // Says why nothing runs after a restart, to whoever reads the log.
        console.log('[pause] the server is paused: its own work, sync and senders stay stopped until Resume');
      }, (err: unknown) => {
        console.warn('[pause] applying the stored pause failed', err);
      });
    });
  }

  // D-201 Slice 10E — the webhook worker marks the runs it has going as soon as
  // the server begins to stop, before the drain stops what outlives its grace:
  // a run the restart ends then runs again at the next start, instead of
  // reading as the owner's Stop. Marking first also covers a process that
  // exits before the worker hears how the run ended.
  if (lifecycle && webhookOutboxRuntime) {
    const webhookWorker = webhookOutboxRuntime.worker;
    lifecycle.machine.onStateChange((_prev, next) => {
      if (next === 'draining') webhookWorker.noteServerStopping();
    });
  }

  const turnQueue = app.chatOrchestratorRef?.turnQueue;
  const answers = execution.notificationBlock;
  if (lifecycle && (turnQueue || answers || promptScheduleAlerts || promptScheduleDone || taskRepeatTimer)) {
    lifecycle.machine.onStateChange((_prev, next) => {
      if (next === 'running') tickTaskRepeats();
      if (next !== 'draining') return;
      stopTaskRepeats();
      turnQueue?.close();
      answers?.beginStopping();
      void promptScheduleAlerts?.stop();
      void promptScheduleDone?.stop();
      void emailCloseDay?.stop();
    });
  }

  let closePromise: Promise<void> | undefined;
  const closeServer = (): Promise<void> => {
    if (closePromise) return closePromise;
    // A boot that ends before `running` never starts the messengers, nor sweeps the asks.
    holdMessengerIngress?.(); holdMessengerIngress = undefined;
    holdNotificationSweep?.(); holdNotificationSweep = undefined;
    const begin = (stop: () => void | Promise<void>): Promise<void> => {
      try { return Promise.resolve(stop()); }
      catch (err) { return Promise.reject(err); }
    };
    // Close every independent admission door before waiting for a potentially
    // slow or failed sibling. Database teardown happens later in lifecycle;
    // report failures only after every network/background branch has drained.
    mailFollowUpsRunning = false;
    stopTaskRepeats();
    storage.diskRoom.stop();
    stopDiskNotices?.();
    customerWatches?.stop();
    const drains = [
      ...(mailFollowUpAlerts ? [begin(() => mailFollowUpAlerts.stop())] : []),
      ...(mailReplyAlerts ? [begin(() => mailReplyAlerts.stop())] : []),
      ...(mailReplyPrepare ? [begin(() => mailReplyPrepare.stop())] : []),
      ...(mailThreadReplyPrepare ? [begin(() => mailThreadReplyPrepare.stop())] : []),
      ...(aiAutomation ? [begin(() => aiAutomation.dispose())] : []),
      ...(goals ? [begin(() => goals!.dispose())] : []),
      ...(mailFactOwnerAsks ? [begin(() => mailFactOwnerAsks.dispose())] : []),
      ...(mailFollowUpRuntime ? [begin(() => mailFollowUpRuntime.stop())] : []),
      ...(savedDataViewAlerts ? [begin(() => savedDataViewAlerts.stop())] : []),
      ...(expectedFiles ? [begin(() => expectedFiles.stop())] : []),
      ...(mailboxSyncAlerts ? [begin(() => mailboxSyncAlerts.stop())] : []),
      ...(authenticationAlerts ? [begin(() => authenticationAlerts.stop())] : []),
      ...(promptScheduleAlerts ? [begin(() => promptScheduleAlerts.stop())] : []),
      ...(promptScheduleDone ? [begin(() => promptScheduleDone.stop())] : []),
      ...(webhookOutboxRuntime ? [begin(() => webhookOutboxRuntime.stop())] : []),
      ...(webhookUnsettledCreateSweep ? [begin(() => webhookUnsettledCreateSweep.stop())] : []),
      ...(webhookExpectationAlerts ? [begin(() => webhookExpectationAlerts.stop())] : []),
      ...(messengerIngressSupervisor
        ? [begin(() => messengerIngressSupervisor.stop())]
        : []),
      begin(() => inboundEmailAnswer.dispose()),
      // D-348 slice 4c — no fact heard any more, and a suggestion still being made finishes (it writes its row after its
      // run) before the database closes.
      ...(arrivalSuggestions ? [begin(async () => { arrivalSuggestions.dispose(); await arrivalSuggestions.drained(); })] : []),
      ...(emailCloseDay ? [begin(() => emailCloseDay.stop())] : []),
      ...(mailChatProof !== undefined ? [begin(() => mailChatProof.dispose())] : []),
      ...(mailChatAnswers !== undefined ? [begin(() => mailChatAnswers!.dispose())] : []),
      ...(stopMailChatSettled !== undefined ? [begin(() => stopMailChatSettled!())] : []),
      begin(() => { storage.eventBus?.unsubscribe(publicAddressSubscriber); }),
      begin(() => serverHandlerSet.close()),
      // First, so a name that changes now does not open the port again.
      begin(() => { stopFollowingNames?.(); }),
      begin(() => listenerCoordinator.stop()),
      // ⛔⛔ THE PORT-MAPPING SUPERVISOR WAS STARTED AND NEVER STOPPED. Its
      // renewal timer and its runtime-config subscription outlived listener
      // teardown, so a reconcile could still be in flight — talking to a router,
      // then writing its record — while the database it writes to was being
      // closed underneath it. And a process that stays alive after `closeServer`
      // kept renewing a mapping for a server that no longer serves.
      //
      // ⚠ `stop()` DELIBERATELY DOES NOT RELEASE THE MAPPING. D-273 lets the
      // lease expire instead, because the process is not reliably alive at this
      // point anyway. This drains OUR side: admission, timers, subscription,
      // and (its promise, returned) the router request in flight, bounded.
      ...(portMappingSupervisorRef !== null
        ? [begin(() => portMappingSupervisorRef?.stop())]
        : []),
      // D-337 — the email door stops hearing that continuations ended (after the answers above).
      ...(stopMailChatContinued !== undefined ? [begin(() => stopMailChatContinued!())] : []),
    ];
    closePromise = Promise.allSettled(drains).then((results) => {
      const errors = results
        .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
        .flatMap((result) => result.reason instanceof AggregateError
          ? result.reason.errors
          : [result.reason]);
      if (errors.length > 0) {
        throw new AggregateError(errors, 'listener runtime teardown failed');
      }
    });
    return closePromise;
  };

  // Surface a `RunningServer`-shaped facade so the remaining serve
  // orchestration keeps reading `server.wsServer` / `server.port` /
  // `server.close` unchanged. The port getter observes the coordinator
  // after exposure finalization starts the LAN listener.
  const server: ListenerServerFacade = {
    wsServer: serverHandlerSet.wsHandle,
    get port(): number {
      const lanStatus = listenerCoordinator
        .status()
        .find((s) => s.listener === 'lan');
      return lanStatus?.port ?? port;
    },
    close: closeServer,
  };

  return {
    serverHandlerSet,
    listenerCoordinator,
    lanBindAddress,
    lanAdvertisedAddress,
    webclientServed: webclientBundle != null,
    server,
    eventTriggerDispatcher: eventTriggersBundle?.dispatcher,
    watchManager: watchBundle?.manager,
    ...(taskReadyReminders ? { taskReadyReminders } : {}),
    ...(goals ? { goals: goals.service } : {}),
    ...(imports ? { imports } : {}),
    ...(formResponseBatches ? { formResponseBatches } : {}),
    ...(recordsRecipeBatches ? { recordsRecipeBatches } : {}),
    ...(fileRecipeBatches ? { fileRecipeBatches } : {}),
    messengerIngressSupervisor,
    runUpdateBootReconcile,
    mcpPackFirstMintDeps,
  };
};
import { createScheduledLocalAuthority } from '../scheduled-local-authority.js';
