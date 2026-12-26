import { counted } from '@recued/ui-shared';
import { e } from '@recued/ui-shared/template';
import { button } from '@recued/ui-shared/primitives';
import type { LaunchWizardInput, LaunchWizardStepId } from '@recued/contracts';
import type { LaunchWizardStepperModel } from './launch-wizard.js';
import type { LaunchWizardRunResult } from './page-shell.js';
import { DROP_LINK_MIME_TYPE_COPY, type AuthoringValidationSummary } from './authoring.js';

type Step = LaunchWizardStepId;
type Item = {
  id: Step;
  name: string;
  label: string;
  info: string;
  preview?: string;
};
export interface SetupView {
  stepper: LaunchWizardStepperModel;
  input: LaunchWizardInput;
  visited: ReadonlySet<Step>;
  checked: ReadonlySet<string>;
  issues: ReadonlyMap<Step, AuthoringValidationSummary<string>>;
  showIssues: boolean;
  dirty: boolean;
  busy: boolean;
  progress: LaunchWizardRunResult;
  error: string | null;
  uncertain: boolean;
  pageReview: string;
  existing: boolean;
  content: string;
  preview: string;
  previewKind: string;
  previewLoading: boolean;
  previewError: string | null;
  complete: boolean;
}

const fileLimit = (bytes: number) => bytes > 0 && bytes % 1_048_576 === 0
  ? `${bytes / 1_048_576} MiB` : `${bytes.toLocaleString('en-US')} bytes`;
const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clock = (m: number) => m === 1440 ? 'midnight' :
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

function describe(input: LaunchWizardInput): Item[] {
  const { reception_page: page, scheduling_link: booking, intake_form: form, drop_link: file } = input;
  const contact = page.display_overrides;
  const hours = booking.available_window_definition;
  const windows = hours.standing_instructions_ref ? 'Standing instructions' :
    hours.explicit_windows?.map(w => `${days[w.day_of_week]} ${clock(w.start_minute)}–${clock(w.end_minute)}`).join(', ');
  const count = form.form_definition.fields.length;
  const links = (page.link_buttons?.length ?? 0) + (page.custom_links?.length ?? 0);
  const items: Item[] = [
    { id: 'reception_page', label: 'Reception page', name: contact.display_name,
      info: [contact.tagline, contact.tz_label, links ? `${links} page link${links === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ') },
    { id: 'scheduling_link', label: 'Bookings', name: booking.display_name, preview: 'scheduling link',
      info: [windows, hours.tz, booking.duration_options_minutes.join(' / ') + ' min', 'No expiry'].filter(Boolean).join(' · ') },
    { id: 'intake_form', label: 'Intake form', name: form.display_name, preview: 'intake form',
      info: `${count} question${count === 1 ? '' : 's'} · ${form.form_definition.form_definition_id} · No expiry` },
  ];
  if (file) items.push({ id: 'drop_link', label: 'File uploads', name: file.display_name, preview: 'drop link',
    info: `${fileLimit(file.size_cap_bytes)} per file · ${file.allowed_mime_types.map(type => DROP_LINK_MIME_TYPE_COPY[type].label).join(', ') || 'Choose a file type'} · Expires in ${file.expiry_days} day${file.expiry_days === 1 ? '' : 's'}` });
  return items;
}

const jump = (id: Step, label: string, issue = false) => button({
  label, size: 'sm', action: 'reception-wizard-goto-step',
  data: { 'step-id': id, ...(issue ? { issue: 'first' } : {}) },
});

function renderSteps(view: SetupView, count: number) {
  const { stepper, visited, checked, issues } = view;
  const rail: string[] = [], choices: string[] = [];
  for (const step of stepper.steps) {
    const id = step.step_id, current = id === stepper.current_step;
    const skipped = step.status === 'skipped';
    const status = skipped ? 'Skipped' : id === 'view_as_visitor' ? `${checked.size} of ${count} previewed`
      : id === 'share' ? 'Review and finish'
      : current && id !== 'profile_check' && !view.showIssues ? 'Editing'
      : !visited.has(id) && !view.showIssues ? 'Not started'
      : issues.has(id) ? 'Needs attention' : id === 'profile_check' ? 'Viewed' : 'Ready';
    const title = e(step.title);
    if (!skipped) choices.push(`<option value="${id}"${current ? ' selected' : ''}>${step.position}. ${title}${current ? '' : ' · ' + status}</option>`);
    const body = `<span class="setup-index">${step.position ?? '–'}</span><span>${title}<small>${status}</small></span>`;
    rail.push(skipped ? `<span class="setup-skip">${body}</span>` :
      `<button type="button" data-action="reception-wizard-goto-step" data-step-id="${id}"${current ? ' aria-current="step"' : ''}>${body}</button>`);
  }
  return {
    list: `<nav class="reception-wizard-stepper" aria-label="Setup steps">${rail.join('')}</nav>`,
    picker: `<select aria-label="Go to setup step" data-setup-picker>${choices.join('')}</select>`,
  };
}

function review(view: SetupView, items: Item[]): string {
  const { progress, error, uncertain, busy, complete } = view;
  const done = progress.created.length + (progress.recovered?.length ?? 0);
  const locked = progress.page_upserted;
  const info = !locked && uncertain ? 'Page save unconfirmed. Check the latest version before creating links.' : locked ? `Page saved. ${done} of ${counted(items.length - 1, 'link')} ${uncertain ? 'confirmed' : 'created'}.`
    : view.existing ? 'Finish updates your saved Reception page and creates the new links disabled.'
      : 'Finish saves your Reception page and creates the new links disabled.';
  const state = locked && uncertain ? ' Check &amp; resume will find the saved link or create it if the request never arrived.'
    : !locked && !uncertain ? ' Visitors can see the page if public access is on.' : '';
  return `<p class="reception-wizard-save-status" role="status">${info}${state}</p>
    <div class="setup-review">${items.map((item, index) => {
      const recovered = progress.recovered?.find(row => row.kind === item.id);
      const saved = index === 0 ? locked : index <= done;
      const current = !complete && index === (locked ? done + 1 : 0);
      const status = recovered ? 'Created earlier' : saved ? 'Saved' : current && busy ? 'Saving…'
        : current && uncertain ? 'Result unknown' : current && error ? 'Needs retry' : locked ? 'Waiting'
        : view.issues.has(item.id) ? 'Incomplete' : index === 0 ? (view.existing ? 'Update' : 'Create') : 'Starts disabled';
      return `<article class="setup-summary" data-review-step="${item.id}">
        <div><small>${item.label} · ${status}</small><h3>${e(item.name || 'Name needed')}</h3>
        <p>${e(item.info)}</p></div>
        ${!locked ? jump(item.id, 'Edit ' + item.label.toLowerCase()) : ''}
        ${recovered && complete ? `<div class="setup-recover">The original share URL was not received. Open this endpoint and choose Rotate token for a new URL.
          ${button({ label: 'Open ' + item.name, action: 'reception-wizard-open-result', size: 'sm',
            data: { 'endpoint-id': recovered.endpoint_id } })}</div>` : ''}
      </article>`;
    }).join('')}</div>`;
}

function previews(view: SetupView, items: Item[]): string {
  const choices = items.filter(item => item.preview).map(item => {
    const current = view.previewKind === item.id;
    return `<article class="setup-summary"${current && view.preview ? ' data-selected' : ''}>
      <div><small>${item.label} · ${view.checked.has(item.id) ? 'Previewed' : 'Not previewed'}</small>
      <h3>${e(item.name)}</h3><p>${e(item.info)}</p></div>
      ${button({ label: 'Preview ' + item.preview, action: 'reception-wizard-preview', size: 'sm',
        data: { kind: item.id }, disabled: view.previewLoading })}</article>`;
  });
  return `<div class="setup-previews${view.preview ? ' is-open' : ''}">
    <div class="setup-review">${choices.join('')}</div>
    ${view.previewLoading ? '<p role="status">Loading visitor preview…</p>' : ''}
    ${view.previewError ? `<p class="setup-feedback" role="alert" tabindex="-1">${e(view.previewError)}</p>` : ''}
    ${view.preview}</div>`;
}

export function renderSetup(view: SetupView): string {
  const { stepper, busy, issues, showIssues, pageReview, complete } = view;
  const items = describe(view.input);
  const step = stepper.steps.find(s => s.step_id === stepper.current_step)!;
  const id = step.step_id;
  const steps = renderSteps(view, items.length - 1);
  const preview = id === 'view_as_visitor';
  const final = stepper.is_last_step;
  const invalid = issues.size > 0 && (showIssues || preview);
  const issueList = (preview || final) && invalid ? `<section class="setup-feedback" role="alert" tabindex="-1">
    <strong>${preview ? 'Complete these settings to preview the links' : 'Fix these settings before you finish'}</strong>
    ${items.filter(i => issues.has(i.id)).map(i => `<div>${jump(i.id, 'Fix ' + i.label.toLowerCase(), true)}
      <span>${e(issues.get(i.id)!.failures[0]!.message)}</span></div>`).join('')}</section>` : '';
  const toggle = id === 'drop_link' || (!stepper.includes_drop_link && (final || preview))
    ? button({ label: stepper.includes_drop_link ? 'Skip file uploads' : 'Include file uploads',
      action: 'reception-wizard-toggle-drop-link', size: 'sm', disabled: view.progress.page_upserted }) : '';
  const status = complete ? 'Saved' : view.progress.page_upserted ? 'Setup in progress' : view.dirty ? 'Unsaved changes' : 'Draft';
  const forward = complete ? 'Done' : !final ? 'Next' : busy ? 'Saving…' : view.uncertain ? 'Check & resume' : view.error ? 'Retry setup' : 'Finish';
  return `<div class="rx-setup" data-current-step="${id}" aria-busy="${busy}">
    <header class="setup-title"><h1>Set up Reception</h1>
      <span data-editor-state${view.dirty ? ' data-edited' : ''}>${status}</span>
      ${complete ? '' : button({ label: 'Cancel', size: 'sm', action: 'reception-wizard-cancel' })}</header>
    <div class="setup-bar">
      <span class="setup-count">Step ${stepper.current_position} of ${stepper.total_active_steps}</span>
      ${complete ? '' : pageReview ? '<button type="button" class="rx-btn" data-setup-notice>Review changes</button>' : steps.picker}
      <div class="setup-buttons">
        ${stepper.is_first_step || complete ? '' : button({ label: 'Back', size: 'sm', action: 'reception-wizard-prev' })}
        ${button({ label: forward, size: 'sm', variant: 'primary',
          action: complete ? 'reception-wizard-done' : final ? 'reception-wizard-finish' : 'reception-wizard-next',
          disabled: busy || (final && (invalid || !!pageReview)) })}
      </div>
    </div>
    <div class="setup-layout">
      ${steps.list}
      <div class="setup-main">
        ${pageReview}
        ${view.error && final ? `<div class="setup-feedback" role="alert" tabindex="-1">${e(view.error)}</div>` : ''}
        <div class="setup-head"><h2 tabindex="-1" class="reception-wizard-current-title">${complete ? 'Setup complete' : final ? 'Review and create links' : e(step.title)}</h2>${toggle}</div>
        ${issueList}
        <div class="reception-wizard-step-slot" data-wizard-step="${id}">
          ${view.content || (final ? review(view, items) : preview && !invalid ? previews(view, items) : '')}
        </div>
      </div>
    </div>
  </div>`;
}
