/** Reception setup owns the draft and uses the same authoring fields as
 * the standalone editors. The routed page checks saved settings before
 * accepting edits. The legacy modal supplies its own initial configs.
 * Both send a single immutable dispatch plan across partial retries. */

import { counted } from '@recued/ui-shared';
import { e } from '@recued/ui-shared/template';
import { button } from '@recued/ui-shared/primitives';
import { createActionDispatcher } from '@recued/ui-shared/action-dispatcher';

import {
  LAUNCH_WIZARD_STEP_SET,
  type DropLinkConfig,
  type IntakeFormConfig,
  type LaunchWizardInput,
  type LaunchWizardStepId,
  type ReceptionPageConfig,
  type ReceptionPageGetResult,
  type SchedulingLinkConfig,
} from '@recued/contracts';

import {
  buildLaunchWizardDispatchPlan,
  buildLaunchWizardPlan,
  buildLaunchWizardPlanModel,
  buildLaunchWizardStepperModel,
  summarizeLaunchWizardValidation,
  type LaunchWizardStepperModel,
  type LaunchWizardValidationSummary,
  type LaunchWizardDispatchPlan,
} from './launch-wizard.js';
import {
  renderLaunchWizard,
  type LaunchWizardAction,
  type LaunchWizardRenderView,
} from './launch-wizard-render.js';
import { renderAuthoringForm } from './authoring-render.js';
import {
  addRepeaterRow,
  applyFieldDelegateEvent,
  attachFieldDelegator,
  buildAuthoringView,
  intakeFormEditChangesControls,
  removeRepeaterRow,
  seedWorkingConfig,
  validateConfigForKind,
  type FieldDelegateEvent,
} from './authoring-mount.js';
import type {
  LaunchWizardRunResult,
  ReceptionPageShell,
} from './page-shell.js';
import { createPageReview } from './page-edit-review.js';
import { decorateAuthoringRows, focusAuthoringIssue, linkIssues, updateRowLabels } from './authoring-workspace.js';
import { SETUP_STYLES } from './launch-wizard-styles.js';
import { renderSetup } from './launch-wizard-workspace.js';
import type { AuthoringValidationSummary } from './authoring.js';
import { classifyRpcError, humanizeRpcError } from '../shell/rpc-error-copy.js';
import { trackCustomerWorkspaceFocus } from './customer-workspace-focus.js';
import { buildViewAsVisitorModel, type ViewAsVisitorModel } from './view-as-visitor.js';
import { renderViewAsVisitorView } from './page-render.js';

// ════════════════════════════════════════════════════════════════
// Config-editing steps
// ════════════════════════════════════════════════════════════════

/** The four wizard steps that edit a per-kind config — exactly
 *  `LAUNCH_WIZARD_PLAN_STEP_SET`, and every member is also a
 *  `ReceptionEndpointKind`, so a config step id doubles as the kind
 *  argument to the shared working-config machinery. */
type WizardConfigStep =
  | 'reception_page'
  | 'scheduling_link'
  | 'intake_form'
  | 'drop_link';

const isConfigStep = (step: LaunchWizardStepId): step is WizardConfigStep =>
  step === 'reception_page' ||
  step === 'scheduling_link' ||
  step === 'intake_form' ||
  step === 'drop_link';

const isLaunchWizardStepId = (value: string): value is LaunchWizardStepId =>
  (LAUNCH_WIZARD_STEP_SET as ReadonlySet<string>).has(value);

/** Every `data-action` the wizard mount's dispatcher handles — the
 *  `LaunchWizardAction` frame controls plus the two repeater-editing
 *  actions the embedded authoring forms emit. The embedded forms' other
 *  `reception-form-*` actions (submit / preview / cancel) have no
 *  handler here — they are inert inside the wizard by design. */
type WizardMountAction =
  | LaunchWizardAction
  | 'reception-form-add-row'
  | 'reception-form-remove-row'
  | 'reception-wizard-preview'
  | 'reception-wizard-close-preview'
  | 'reception-wizard-open-result'
  | 'reception-wizard-done'
  | 'reception-form-check-page'
  | 'reception-form-use-saved'
  | 'reception-form-keep-mine';

// ════════════════════════════════════════════════════════════════
// mountLaunchWizard
// ════════════════════════════════════════════════════════════════

/** Options for `mountLaunchWizard`. */
export interface LaunchWizardMountOptions {
  /** Host element the wizard is rendered into — replaced on every
   *  re-render, cleared on `dispose()`. */
  host: HTMLElement;
  /** Routed setup reads a guarded page snapshot before accepting edits. */
  readPage?: () => Promise<ReceptionPageGetResult>;
  onOpenEndpoint?: (endpointId: string) => void;
  /** The page shell — the finish flow fires `shell.runLaunchWizard`. */
  shell: ReceptionPageShell;
  /** Profile id for the existing planner. The access UI reads the shell's
   *  current Reception status and links to the actual Exposure settings. */
  exposureProfile: string;
  /** Optional per-kind seed configs for the four config-editing steps —
   *  omitted / `null` ⇒ a fresh default config (the step starts blank).
   *  Accepts either typed contract configs or plain working objects. */
  initialConfigs?: {
    reception_page?: object | null;
    scheduling_link?: object | null;
    intake_form?: object | null;
    drop_link?: object | null;
  };
  /** Starting step — defaults to `profile_check` (the § A.20.1 step 1). */
  initialStep?: LaunchWizardStepId;
  /** Whether the optional `drop_link` step is part of this run —
   *  defaults to `true`. The user flips it via the step's toggle. */
  includeDropLink?: boolean;
  /** Called after a successful finish (the ordered `runLaunchWizard`
   *  plan landed) and on cancel — the host unmounts the wizard.
   *
   *  A successful **finish** passes its `LaunchWizardRunResult` — each
   *  `created[].result` carries the one-shot `share_url_once` the
   *  substrate never re-surfaces (the page shell does NOT auto-cache
   *  it). The host must register them via `shell.setEndpointShare` so
   *  the § A.20.1 Share step / a later detail view can draw the Share
   *  Cards for the endpoints the wizard just created. Cancel passes no
   *  result. */
  onClose?: (result?: LaunchWizardRunResult) => void;
  /** Capture acknowledged one-shot results before another step can fail. */
  onProgress?: (result: LaunchWizardRunResult) => void;
  /** `reception-wizard-switch-profile` forward — the wizard owns no
   *  exposure-profile dispatch; the host bridges it to D-148's exposure
   *  rpc. */
  onSwitchProfile?: () => void;
  /** Fill the per-step content slot for the three non-config-editing
   *  steps (`profile_check` / `view_as_visitor` / `share`) — other
   *  satellites' surfaces with no mount yet. Returns the slot HTML (the
   *  host owns its escaping) or `null` for an empty slot. The four
   *  config-editing steps are filled by the wizard itself with
   *  `renderAuthoringForm`. */
  renderStepContent?: (stepId: LaunchWizardStepId) => string | null;
  /** Clock seam — feeds `buildLaunchWizardPlan` + `buildLaunchWizardPlanModel`.
   *  Defaults to `Date.now`. */
  now?: () => number;
}

/** Mounted Launch Wizard handle. */
export interface LaunchWizardMount {
  hasInFlightWork(): boolean;
  hasUnsavedChanges(): boolean;
  /** Re-render from the current cursor + working configs. */
  update(): void;
  /** Detach both dispatchers + clear the host. Idempotent. */
  dispose(): void;
}

/** Mount the routed setup workspace or the legacy modal. */
export const mountLaunchWizard = (
  opts: LaunchWizardMountOptions,
): LaunchWizardMount => {
  const { host, shell } = opts;
  const now = opts.now ?? ((): number => Date.now());

  let currentStep: LaunchWizardStepId = opts.initialStep ?? 'profile_check';
  let includeDropLink = opts.includeDropLink ?? true;
  const configs: Record<WizardConfigStep, Record<string, unknown>> = {
    reception_page: seedWorkingConfig(
      'reception_page',
      opts.initialConfigs?.reception_page ?? null,
    ),
    scheduling_link: seedWorkingConfig(
      'scheduling_link',
      opts.initialConfigs?.scheduling_link ?? null,
    ),
    intake_form: seedWorkingConfig(
      'intake_form',
      opts.initialConfigs?.intake_form ?? null,
    ),
    drop_link: seedWorkingConfig(
      'drop_link',
      opts.initialConfigs?.drop_link ?? null,
    ),
  };
  let validation: LaunchWizardValidationSummary | null = null;
  let disposed = false;
  let busy = false;
  let error: string | null = null;
  let lastHtml = '';
  let dispatchPlan: LaunchWizardDispatchPlan | null = null;
  let progress: LaunchWizardRunResult = { page_upserted: false, created: [] };
  let preview: ViewAsVisitorModel | null = null;
  let previewLoading = false;
  let previewError: string | null = null;
  let previewKind = '';
  let previewRevision = 0;
  let pendingFocus: (() => void) | null = null;
  const focusOwner = host.ownerDocument ? trackCustomerWorkspaceFocus(host.ownerDocument) : null;
  const fingerprint = () => JSON.stringify({ configs, includeDropLink });
  let savedConfig = fingerprint();
  const visited = new Set<LaunchWizardStepId>([currentStep]);
  const checked = new Set<string>();
  const pane = () => host.closest?.<HTMLElement>('[data-recued-webclient-content]');
  let previewScroll = 0;
  let review: ReturnType<typeof createPageReview> | undefined;
  let loadError = '';
  let loadId = 0;
  let uncertain = false;
  let complete = false;
  const read = async (): Promise<ReceptionPageGetResult> => {
    const value = await opts.readPage!();
    return value.setup_retry_supported ? value : { ...value, revision: undefined };
  };
  const getIssues = (stepper: LaunchWizardStepperModel) => {
    const issues = new Map<LaunchWizardStepId, AuthoringValidationSummary<string>>();
    for (const { step_id: step, status } of stepper.steps) {
      if (!isConfigStep(step) || status === 'skipped') continue;
      const summary = validateConfigForKind(step, configs[step]);
      if (!summary.valid) issues.set(step, summary);
    }
    return issues;
  };
  const currentStepper = (): LaunchWizardStepperModel => buildLaunchWizardStepperModel({ current_step: currentStep, include_drop_link: includeDropLink });
  const buildWizardInput = (): LaunchWizardInput => ({
    current_exposure_profile: opts.exposureProfile,
    reception_page: configs.reception_page as unknown as ReceptionPageConfig,
    scheduling_link: configs.scheduling_link as unknown as SchedulingLinkConfig,
    intake_form: configs.intake_form as unknown as IntakeFormConfig,
    ...(includeDropLink ? { drop_link: configs.drop_link as unknown as DropLinkConfig } : {}),
  });
  const makePlan = (): LaunchWizardDispatchPlan => {
    const plan = buildLaunchWizardPlan(structuredClone(buildWizardInput()), now());
    return buildLaunchWizardDispatchPlan({
      ...plan, page_upsert: { ...plan.page_upsert, expected_revision: review?.revision },
    });
  };
  const focus = (selector: string): void => {
    const target = host.querySelector?.<HTMLElement>(selector);
    if (!target) return;
    target.tabIndex = -1;
    target.focus?.({ preventScroll: true });
    if (opts.readPage && selector === '.reception-wizard-current-title') {
      const container = pane();
      const bar = host.querySelector('.setup-bar');
      if (container && bar) {
        // On short screens, keep the first field and step actions together.
        container.scrollTop = 0;
        if (container.clientHeight < 500) bar.scrollIntoView({ block: 'start' });
      }
    } else target.scrollIntoView?.({ block: opts.readPage ? 'start' : 'nearest' });
  };
  const stepContentFor = (step: LaunchWizardStepId, issues?: AuthoringValidationSummary<string>): string => {
    if (isConfigStep(step)) return renderAuthoringForm(buildAuthoringView(step, configs[step], issues ?? null, true), {
      embedded: !!opts.readPage,
      localCalendarBookingSupported: shell.getState?.()?.local_calendar_booking_supported === true,
      oneBookingAtATimeSupported: shell.getState?.()?.one_booking_at_a_time_supported === true,
      outlookBookingCalendars: shell.getState?.()?.outlook_booking_calendars,
    });
    const supplied = opts.renderStepContent?.(step);
    if (supplied != null) return supplied;
    if (step === 'profile_check') {
      const status = shell.getState?.()?.status;
      if (opts.readPage) return `<div class="reception-wizard-access">
        <strong>${status?.reception_public ? 'Public Reception access is enabled.' : 'Public Reception access is off.'}</strong>
        <p>${status?.reception_public
          ? 'Visitors can see your Reception page as soon as you finish. Review what you want to share.'
          : 'You can set up your page now. Visitors will need public access to reach it.'}</p>
        <p>Setup leaves access settings unchanged.</p>
        <a href="#settings/server/exposure">Review public access</a>
        ${opts.onSwitchProfile ? button({ label: 'Change who can reach it', size: 'sm', action: 'reception-wizard-switch-profile' }) : ''}</div>
        <div class="setup-scope"><h3>What you’ll set up</h3>
          <p>${review?.exists ? 'Review your saved page' : 'Create a page with your contact details'}, then set your booking hours and choose intake questions. File uploads are optional.</p>
          <p>Preview the links as a visitor before you finish. New links start disabled. Enable each one from Endpoints when you’re ready to share.</p></div>`;
      return `<div class="reception-wizard-access"><p>${status?.reception_public
        ? 'Public Reception access is enabled. Check your public address and visibility settings before sharing.'
        : 'Public Reception access is not enabled. You can prepare your links now and review public access before enabling them.'}</p>
        <p>Setup creates links disabled. It does not change who can reach your server.</p>
        <a href="#settings/server/exposure">Review public access</a>
        ${opts.onSwitchProfile ? button({ label: 'Change who can reach it', size: 'sm', action: 'reception-wizard-switch-profile' }) : ''}</div>`;
    }
    if (opts.readPage) return '';
    if (step === 'share') return '<p>Finish saves your Reception page settings and creates the new links disabled. This replaces any existing Reception page settings. Open each endpoint to review and enable it before sharing.</p>';
    const input = buildWizardInput();
    if (!summarizeLaunchWizardValidation(input).valid) return '<p>Complete your page, booking, intake and file settings before previewing the new links. Use the steps above to review them.</p>';
    const plan = buildLaunchWizardPlanModel({ plan: buildLaunchWizardPlan(input, now()), now: now() });
    return `<div class="reception-wizard-preview-actions">${plan.endpoint_drafts.map(d => button({ label: 'Preview ' + d.kind_label, size: 'sm', action: 'reception-wizard-preview', data: { kind: d.kind }, disabled: previewLoading })).join('')}</div>
      ${previewLoading ? '<p role="status">Loading visitor preview…</p>' : ''}
      ${previewError ? `<p class="reception-wizard-feedback" role="alert" tabindex="-1">${e(previewError)}</p>` : ''}
      ${preview ? `<section role="region" aria-label="Visitor preview" tabindex="-1">${renderViewAsVisitorView(preview, 'reception-wizard-close-preview', 'Close preview')}</section>` : ''}`;
  };
  const modal = (stepper: LaunchWizardStepperModel, input: LaunchWizardInput): string => {
    const valid = summarizeLaunchWizardValidation(input).valid;
    const planModel = valid ? buildLaunchWizardPlanModel({ plan: buildLaunchWizardPlan(input, now()), now: now() }) : null;
    const view: LaunchWizardRenderView = { stepper, validation, plan: planModel, hasProfileContent: true, busy, error,
      progress: progress.page_upserted ? `Page saved. ${progress.created.length} of ${counted(dispatchPlan?.drafts.length ?? 0, 'link')} created.${busy ? ' Saving the remaining links…' : error ? ' Retry to finish the remaining links.' : ''}` : busy ? 'Saving your Reception page…' : '' };
    const marker = `class="reception-wizard-step-slot" data-wizard-step="${e(stepper.current_step)}"></div>`;
    return renderLaunchWizard(view).replace(marker, `class="reception-wizard-step-slot" data-wizard-step="${e(stepper.current_step)}">${stepContentFor(stepper.current_step)}</div>`);
  };

  const render = (): void => {
    if (disposed) return;
    if (opts.readPage && !review) {
      host.innerHTML = loadError ? `<div role="alert" class="setup-feedback">${e(loadError)}
        ${button({ label: 'Check again', action: 'reception-form-check-page' })}</div>`
        : '<p role="status">Checking your Reception page…</p>';
      return;
    }
    const stepper = currentStepper(), input = buildWizardInput();
    const issues = opts.readPage ? getIssues(stepper) : new Map<LaunchWizardStepId, AuthoringValidationSummary<string>>();
    const fieldIssues = validation && issues.get(stepper.current_step);
    const html = opts.readPage ? renderSetup({
      stepper, input, issues, visited, checked, busy, error, progress, complete, uncertain,
      showIssues: !!validation, dirty: savedConfig !== fingerprint(), existing: !!review?.exists,
      pageReview: review?.html(configs.reception_page, 'Finish') ?? '',
      content: stepContentFor(stepper.current_step, fieldIssues ?? undefined),
      preview: preview ? `<section class="reception-form-preview-region" role="region" aria-label="Visitor preview" tabindex="-1">${renderViewAsVisitorView(preview, 'reception-wizard-close-preview', 'Close preview')}</section>` : '',
      previewKind, previewLoading, previewError,
    }) : modal(stepper, input);
    if (html !== lastHtml) {
      const active = host.ownerDocument?.activeElement as HTMLInputElement | null;
      const identity = active && host.contains(active) ? { ...active.dataset } : null;
      const href = identity ? active?.getAttribute('href') : null;
      const headingFocused = identity && active?.matches('.reception-wizard-current-title');
      const selection = identity && typeof active?.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd!, active.selectionDirection] as const : null;
      host.innerHTML = html; lastHtml = html;
      if (opts.readPage) {
        decorateAuthoringRows(host);
        updateRowLabels(host);
        if (fieldIssues) linkIssues(host, fieldIssues);
        const picker = host.querySelector<HTMLSelectElement>('[data-setup-picker]');
        if (picker) picker.onchange = () => { if (isLaunchWizardStepId(picker.value)) move(picker.value); };
        const notice = host.querySelector<HTMLButtonElement>('[data-setup-notice]');
        if (notice) {
          if (host.querySelector('.rx-edit-check[role="status"]')) {
            notice.textContent = 'Checking…';
            notice.disabled = true;
          } else notice.onclick = () => focus('.rx-edit-check');
        }
      }
      for (const control of host.querySelectorAll?.<HTMLInputElement>('input,select,textarea,button') ?? []) {
        const action = control.dataset.action;
        if ((busy && action !== 'reception-wizard-cancel') ||
            (complete && action !== 'reception-wizard-open-result' && action !== 'reception-wizard-done') ||
            (progress.page_upserted && (control.matches('input,select:not([data-setup-picker]),textarea')
              || action === 'reception-form-add-row' || action === 'reception-form-remove-row'
              || action === 'reception-wizard-toggle-drop-link'))) control.disabled = true;
      }
      if (identity && !pendingFocus) {
        const next = headingFocused ? host.querySelector?.<HTMLInputElement>('.reception-wizard-current-title')
          : href ? [...host.querySelectorAll?.<HTMLInputElement>('a[href]') ?? []].find(node => node.getAttribute('href') === href)
          : [...host.querySelectorAll?.<HTMLInputElement>('[data-field-key],[data-row-field],[data-action],[data-setup-picker]') ?? []].find(node =>
            ['fieldKey','repeaterKey','rowIndex','rowField','action','optionValue','stepId','kind','setupPicker','issue'].every(key => node.dataset[key] === identity[key]) && !node.disabled);
        next?.focus?.({ preventScroll: true });
        if (next && selection && typeof next.selectionStart === 'number') next.setSelectionRange(selection[0], selection[1], selection[2] ?? undefined);
      }
    }
    pendingFocus?.(); pendingFocus = null;
  };
  const clearPreview = () => {
    previewRevision++; previewLoading = false; preview = null; previewError = null;
  };
  const move = (step: LaunchWizardStepId | null, correct = false): void => {
    if (busy || disposed || complete || step === null || (!includeDropLink && step === 'drop_link')) return;
    clearPreview();
    currentStep = step;
    visited.add(step);
    if (correct) validation = summarizeLaunchWizardValidation(buildWizardInput());
    pendingFocus = () => {
      const first = correct && getIssues(currentStepper()).get(step)?.failures[0];
      if (first && focusAuthoringIssue(host, first)) return;
      focus('.reception-wizard-current-title');
    };
    render();
    if (!opts.readPage) host.querySelector?.<HTMLElement>('[aria-current="step"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  const edited = (step: WizardConfigStep) => {
    dispatchPlan = null; error = null; uncertain = false;
    clearPreview();
    checked.delete(step);
    if (validation) {
      const next = summarizeLaunchWizardValidation(buildWizardInput());
      validation = opts.readPage && !next.valid ? next : null;
    }
  };
  const checkPage = async () => {
    if (disposed || busy || progress.page_upserted || !opts.readPage) return;
    if (review) {
      const check = review.check();
      render();
      await check;
    } else {
      const id = ++loadId;
      loadError = '';
      render();
      try {
        const snapshot = await read();
        if (id !== loadId || disposed) return;
        if (!snapshot.revision || snapshot.unavailable) {
          loadError = snapshot.unavailable ? 'This Reception page is unavailable. Check its status in Endpoints.'
            : 'Update the server to protect page changes and recognize saved links before starting setup.';
        } else {
          review = createPageReview({ snapshot, read }, value => seedWorkingConfig('reception_page', value));
          configs.reception_page = seedWorkingConfig('reception_page', snapshot.config);
          savedConfig = fingerprint();
        }
      } catch {
        if (id !== loadId || disposed) return;
        loadError = 'Could not load your Reception page. Check again before starting setup.';
      }
    }
    render();
  };
  const applyReview = (keepMine: boolean) => {
    if (disposed || busy || progress.page_upserted || !review) return;
    const applied = review.apply(configs.reception_page, keepMine);
    if (!applied) return;
    configs.reception_page = applied.draft;
    const baseline = JSON.parse(savedConfig);
    baseline.configs.reception_page = applied.saved;
    savedConfig = JSON.stringify(baseline);
    edited('reception_page');
    move(currentStep);
  };
  const onFieldEdit = (event: FieldDelegateEvent): void => {
    if (busy || progress.page_upserted || disposed) return;
    const step = currentStepper().current_step;
    if (!isConfigStep(step)) return;
    // Preserve native field editing (including partial times) when the
    // validation controls and affected fields have not changed.
    const failures = () => validation ? JSON.stringify(validateConfigForKind(step, configs[step]).failures) : null;
    const prior = failures();
    const feedback = error || preview || previewError || (review && !review.revision);
    applyFieldDelegateEvent(step, configs[step], event);
    edited(step);
    if (feedback || prior !== failures()
        || step === 'intake_form' && intakeFormEditChangesControls(event)) render();
    else if (opts.readPage) {
      updateRowLabels(host);
      const state = host.querySelector<HTMLElement>('[data-editor-state]');
      if (state) {
        const dirty = savedConfig !== fingerprint();
        state.textContent = dirty ? 'Unsaved changes' : 'Draft';
        state.toggleAttribute('data-edited', dirty);
      }
    }
  };
  const handlers = {
    'reception-form-check-page': () => { void checkPage(); },
    'reception-form-use-saved': () => applyReview(false),
    'reception-form-keep-mine': () => applyReview(true),
    'reception-wizard-open-result': (data: DOMStringMap) => {
      const saved = progress.recovered?.find(item => item.endpoint_id === data.endpointId);
      if (complete && saved) opts.onOpenEndpoint?.(saved.endpoint_id);
    },
    'reception-wizard-done': () => { if (complete) opts.onClose?.(progress); },
    'reception-wizard-next': () => move(currentStepper().next_step),
    'reception-wizard-prev': () => move(currentStepper().prev_step),
    'reception-wizard-goto-step': (data: DOMStringMap) => {
      if (data.stepId && isLaunchWizardStepId(data.stepId)) move(data.stepId, data.issue === 'first');
    },
    'reception-wizard-toggle-drop-link': () => {
      if (busy || progress.page_upserted || disposed) return;
      includeDropLink = !includeDropLink;
      edited('drop_link');
      move(!includeDropLink && currentStep === 'drop_link' ? 'view_as_visitor'
        : opts.readPage && includeDropLink ? 'drop_link' : currentStep);
    },
    'reception-wizard-switch-profile': () => { if (!busy) opts.onSwitchProfile?.(); },
    'reception-wizard-finish': () => {
      if (busy || disposed || complete || (opts.readPage && !review?.revision)) return;
      if (!dispatchPlan) {
        validation = summarizeLaunchWizardValidation(buildWizardInput());
        if (!validation.valid) { pendingFocus = () => focus('[role="alert"]'); render(); return; }
        dispatchPlan = makePlan();
      }
      busy = true; error = null; uncertain = false; render();
      const ownsFocus = focusOwner?.capture() ?? (() => true);
      void shell.runLaunchWizard(dispatchPlan, {
        shouldContinue: () => !disposed,
        onProgress: value => {
          progress = value;
          opts.onProgress?.(value);
          if (!disposed) render();
        },
      }).then(result => {
        if (disposed) return;
        busy = false;
        if (result.cancelled) { render(); return; }
        savedConfig = fingerprint();
        if (opts.readPage && result.recovered?.length) {
          progress = result;
          complete = true;
          if (ownsFocus()) pendingFocus = () => focus('.reception-wizard-current-title');
          render();
          return;
        }
        opts.onClose?.(result);
      }, async err => {
        if (disposed) return;
        busy = false;
        if (review && err?.code === 'reception_page_changed' && !progress.page_upserted) {
          dispatchPlan = null;
          await checkPage();
          if (disposed) return;
          if (review.revision) error = 'The page changed. Review the settings and finish again.';
        } else {
          uncertain = classifyRpcError(err).connectionCaused;
          error = humanizeRpcError(err);
        }
        if (ownsFocus()) pendingFocus = () => focus('[role="alert"]');
        render();
      });
    },
    'reception-wizard-cancel': () => opts.onClose?.(),
    'reception-wizard-preview': (data: DOMStringMap) => {
      if (busy || previewLoading || disposed || !summarizeLaunchWizardValidation(buildWizardInput()).valid) return;
      const item = (dispatchPlan ?? makePlan()).drafts.find(d => d.draft.kind === data.kind);
      if (!item) return;
      if (!preview) previewScroll = pane()?.scrollTop ?? 0;
      const revision = ++previewRevision;
      previewKind = data.kind!; previewLoading = true; previewError = null; preview = null; render();
      const ownsFocus = focusOwner?.capture() ?? (() => true);
      void shell.runPreview(structuredClone(item.preview)).then(result => {
        if (disposed || revision !== previewRevision) return;
        checked.add(previewKind);
        preview = buildViewAsVisitorModel({ result, now: now() }); previewLoading = false;
        if (ownsFocus()) pendingFocus = () => focus('[aria-label="Visitor preview"]');
        render();
      }, err => {
        if (disposed || revision !== previewRevision) return;
        previewLoading = false; previewError = humanizeRpcError(err);
        if (ownsFocus()) pendingFocus = () => focus('[role="alert"]');
        render();
      });
    },
    'reception-wizard-close-preview': () => {
      clearPreview();
      render();
      const container = pane();
      if (container) container.scrollTop = previewScroll;
      const trigger = host.querySelector?.<HTMLElement>(`[data-action="reception-wizard-preview"][data-kind="${previewKind}"]`);
      trigger?.focus?.({ preventScroll: true });
      trigger?.scrollIntoView?.({ block: 'nearest' });
    },
    'reception-form-add-row': (data: DOMStringMap) => {
      const step = currentStepper().current_step;
      if (busy || progress.page_upserted || !isConfigStep(step) || !data.repeaterKey) return;
      addRepeaterRow(configs[step], data.repeaterKey);
      edited(step);
      pendingFocus = () => {
        const rows = host.querySelectorAll?.<HTMLElement>(`.reception-form-repeater-row[data-repeater-key="${data.repeaterKey}"]`);
        const control = rows?.[rows.length - 1]?.querySelector?.<HTMLElement>('input,select,textarea');
        control?.focus?.({ preventScroll: true }); control?.scrollIntoView?.({ block: 'nearest' });
      };
      render();
    },
    'reception-form-remove-row': (data: DOMStringMap) => {
      const step = currentStepper().current_step;
      if (busy || progress.page_upserted || !isConfigStep(step) || !data.repeaterKey || data.rowIndex === undefined) return;
      removeRepeaterRow(configs[step], data.repeaterKey, Number(data.rowIndex));
      edited(step);
      pendingFocus = () => {
        const control = host.querySelector?.<HTMLElement>(`[data-action="reception-form-add-row"][data-repeater-key="${data.repeaterKey}"]`);
        control?.focus?.({ preventScroll: true }); control?.scrollIntoView?.({ block: 'nearest' });
      };
      render();
    },
  } satisfies Record<WizardMountAction, (dataset: DOMStringMap) => void>;
  const detachActions = createActionDispatcher<WizardMountAction>({ root: host, handlers });
  const detachFields = attachFieldDelegator(host, onFieldEdit);
  let pageChange = shell.getState?.()?.pageChange;
  if (opts.readPage) void checkPage();
  else render();
  const unsubscribe = shell.subscribe?.(state => {
    if (opts.readPage && state.pageChange !== pageChange) {
      pageChange = state.pageChange;
      void checkPage();
    } else render();
  });
  if (shell.getState?.()?.local_calendar_booking_supported === undefined) {
    void shell.loadPage?.().catch(() => {});
  }
  return {
    update: render,
    hasInFlightWork: () => busy,
    hasUnsavedChanges: () => fingerprint() !== savedConfig,
    dispose: () => {
      if (disposed) return;
      disposed = true; previewRevision++; loadId++;
      detachActions(); detachFields(); unsubscribe?.(); focusOwner?.dispose(); host.innerHTML = '';
    },
  };
};

// Only the legacy modal still receives a standalone form action bar.
export const LAUNCH_WIZARD_MOUNT_STYLES = `
.reception-wizard-step-slot .reception-form > .rx-action-bar {
  display: none;
}
${SETUP_STYLES}
`;
