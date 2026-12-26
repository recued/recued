import type { AuthoringValidationSummary, AuthoringValidationFailure } from './authoring.js';

type Input = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const questions = 'form_definition.fields';
const hours = 'available_window_definition.explicit_windows';
const rowKeys: Record<string, string> = {
  [questions]: 'question', [hours]: 'time window', custom_links: 'link', link_buttons: 'button',
  'form_definition.user_only_field_names': 'private field', options: 'option',
};
const value = (row: HTMLElement, field: string) =>
  row.querySelector<Input>(`[data-row-field="${field}"]`)?.value ?? '';
const rowLabel = (row: HTMLElement) => {
  const key = row.dataset.repeaterKey!;
  const day = row.querySelector<HTMLSelectElement>('[data-row-field="day_of_week"]')?.selectedOptions[0]?.text;
  const title = day ? `${day} · ${value(row, 'start_minute')} – ${value(row, 'end_minute')}`
    : value(row, 'label') || value(row, 'name') || value(row, 'value');
  const noun = rowKeys[key] ?? 'row';
  return `${noun[0]!.toUpperCase()}${noun.slice(1)} ${Number(row.dataset.rowIndex) + 1}${title ? ' · ' + title : ''}`;
};

const fieldHints: Record<string, string> = {
  tz_empty: 'available_window_definition.tz', duration_options_empty: 'duration_options_minutes',
  form_definition_id_empty: 'form_definition.form_definition_id', context_summary_empty: 'context_raw.summary',
  window_definition_empty: hours, explicit_window_invalid: hours, fields_empty: questions,
};

function locateIssue(host: HTMLElement, issue: AuthoringValidationFailure<string>, occurrence: number) {
  const { code, detail } = issue;
  const controls = Array.from(host.querySelectorAll<Input>('[data-field-key]'));
  const mapped = fieldHints[code];
  const direct = controls.find(el => el.dataset.fieldKey === mapped)
    ?? controls.find(el => detail.startsWith(el.dataset.fieldKey!))
    ?? controls.find(el => code.startsWith(el.dataset.fieldKey! + '_'));
  if (direct) return direct;
  const repeaters = Array.from(host.querySelectorAll<HTMLElement>('.reception-form-repeater'));
  const key = mapped ?? (code.startsWith('field_') ? questions
    : code.startsWith('custom_link_') ? 'custom_links' : code.startsWith('link_button_') ? 'link_buttons' : undefined);
  const group = repeaters.find(el => el.dataset.repeaterKey === key)
    ?? repeaters.find(el => detail.startsWith(el.dataset.repeaterKey!));
  if (!group) return;
  const rows = Array.from(group.querySelectorAll<HTMLElement>('.reception-form-repeater-row'));
  let field = 'name';
  let row: HTMLElement | undefined;
  if (code === 'field_name_invalid') {
    const validName = (el: HTMLElement) => /^[a-z][a-z0-9_]{0,63}$/.test(value(el, 'name'));
    row = rows.filter(el => !validName(el) || !value(el, 'label'))[occurrence];
    if (row && validName(row)) field = 'label';
  } else if (code === 'field_name_duplicate') {
    row = rows.filter((el, i) => rows.slice(0, i).some(prior => value(prior, 'name') === value(el, 'name')))[occurrence];
  } else if (code === 'explicit_window_invalid') {
    row = rows.filter(el => {
      const from = value(el, 'start_minute'), to = value(el, 'end_minute');
      return !from || !to || (to !== '00:00' && from >= to);
    })[occurrence];
    if (row && value(row, 'start_minute')) field = 'end_minute';
    else field = 'start_minute';
  } else {
    row = rows.find(el => detail.includes(`'${value(el, 'name')}'`) && !!value(el, 'name'))
      ?? rows[Number(detail.match(/\[(\d+)\]/)?.[1] ?? occurrence)];
    if (code.includes('enum')) field = 'values';
    if (code.includes('label')) field = 'label';
    if (code.includes('url')) field = 'url';
  }
  return row?.querySelector<Input>(`[data-row-field="${field}"]`)
    ?? row?.querySelector<Input>('[data-row-field]')
    ?? group.querySelector<HTMLElement>('[data-action="reception-form-add-row"]');
}

function reveal(target: HTMLElement) {
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'center', inline: 'nearest' });
}

export function linkIssues(host: HTMLElement, validation: AuthoringValidationSummary<string>) {
  const counts = new Map<string, number>();
  validation.failures.forEach((failure, index) => {
    const issue = host.querySelector<HTMLElement>(`[data-edit-issue="${index}"]`);
    if (!issue) return;
    const occurrence = counts.get(failure.code) ?? 0;
    counts.set(failure.code, occurrence + 1);
    const target = locateIssue(host, failure, occurrence);
    if (!target) return;
    const button = host.ownerDocument.createElement('button');
    button.type = 'button';
    const row = target.closest<HTMLElement>('.reception-form-repeater-row');
    const label = target.getAttribute('aria-label') || 'Review field';
    const noun = rowKeys[target.dataset.repeaterKey ?? ''];
    const destination = row ? `${rowLabel(row).split(' · ')[0]} · ${label}`
      : noun ? noun + ' settings' : label;
    button.textContent = 'Go to ' + destination;
    if (failure.code === 'field_name_invalid' && target.dataset.rowField === 'label') {
      issue.textContent = 'Enter the question visitors will see.';
    }
    const explanation = host.ownerDocument.createElement('span');
    explanation.textContent = issue.textContent;
    explanation.id = 'rx-edit-problem-' + index;
    target.setAttribute('aria-describedby', explanation.id);
    if (target.matches('input,select,textarea')) target.setAttribute('aria-invalid', 'true');
    button.addEventListener('click', () => reveal(target));
    issue.replaceChildren(button, explanation);
  });
}

export function decorateAuthoringRows(host: HTMLElement) {
  const doc = host.ownerDocument;
  for (const row of host.querySelectorAll<HTMLElement>('.reception-form-repeater-row')) {
    const label = doc.createElement('strong');
    label.className = 'rx-edit-row-label';
    row.prepend(label);
    const remove = row.querySelector('button[data-action="reception-form-remove-row"]');
    if (remove) {
      remove.textContent = 'Remove ' + (rowKeys[row.dataset.repeaterKey!] ?? 'row');
      remove.setAttribute('aria-label', `${remove.textContent} ${Number(row.dataset.rowIndex) + 1}`);
    }
  }
  for (const add of host.querySelectorAll<HTMLElement>('[data-action="reception-form-add-row"]')) {
    add.textContent = 'Add ' + (rowKeys[add.dataset.repeaterKey!] ?? 'row');
    add.removeAttribute('aria-label');
  }
}

export function updateRowLabels(host: HTMLElement) {
  for (const row of host.querySelectorAll?.<HTMLElement>('.reception-form-repeater-row') ?? []) {
    const heading = row.querySelector<HTMLElement>('.rx-edit-row-label');
    if (heading) heading.textContent = rowLabel(row);
  }
}

export function focusAuthoringIssue(host: HTMLElement, issue: AuthoringValidationFailure<string>) {
  const target = locateIssue(host, issue, 0);
  if (target) reveal(target);
  return !!target;
}

export function createAuthoringWorkspace(host: HTMLElement) {
  const doc = host.ownerDocument;
  // The route is inserted after the form mounts. Resolve its scroll owner
  // when it is connected, including on the first frame.
  const content = () => host.closest?.<HTMLElement>('[data-recued-webclient-content]');
  let priorScroll = 0;
  let sections: HTMLElement[] = [];
  let jump: HTMLSelectElement | null = null;
  let nav: HTMLElement | null = null;
  let bar: HTMLElement | null = null;
  let last = -1;
  const sync = () => {
    if (!jump || !nav || !bar || !sections.length || !host.isConnected || !sections[0]?.offsetHeight) return;
    const pane = content();
    const top = bar.getBoundingClientRect().bottom + 28;
    let index = 0;
    for (const [i, section] of sections.entries()) {
      if (section.getBoundingClientRect().top <= top) index = i;
    }
    if (pane && pane.scrollTop > 0 && pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2) index = sections.length - 1;
    if (index === last) return;
    last = index;
    jump.selectedIndex = index;
    Array.from(nav.children).forEach((link, i) => {
      if (i === index) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  };
  const scroll = (event: Event) => { if (event.target === content()) sync(); };
  doc?.addEventListener?.('scroll', scroll, true);
  const win = doc?.defaultView;
  win?.addEventListener?.('resize', sync);
  const frame = win?.requestAnimationFrame?.(sync);
  const status = (dirty: boolean) => {
    const state = host.querySelector?.<HTMLElement>('[data-editor-state]');
    const name = host.querySelector?.<HTMLElement>('[data-edit-name]');
    if (state) {
      state.textContent = dirty ? 'Unsaved changes' : 'No changes';
      state.toggleAttribute('data-edited', dirty);
    }
    if (name) name.textContent = host.querySelector<Input>('[data-field-key="display_name"]')?.value ||
      (host.querySelector('[data-action="reception-form-preview"]') ? 'New links start disabled' : 'Public page settings');
    updateRowLabels(host);
  };
  return {
    status,
    rememberPosition() { priorScroll = content()?.scrollTop ?? 0; },
    returnToEditor() {
      const pane = content();
      if (pane) pane.scrollTop = priorScroll;
      sync();
    },
    render(validation: AuthoringValidationSummary<string> | null, dirty: boolean) {
      jump = host.querySelector?.<HTMLSelectElement>('[data-edit-jump]');
      nav = host.querySelector?.<HTMLElement>('.rx-edit-sections');
      bar = host.querySelector?.<HTMLElement>('.rx-edit-bar');
      if (!jump || !nav || !bar) return;
      sections = Array.from(host.querySelectorAll<HTMLElement>('.reception-form-section'));
      const go = (index: number) => {
        const heading = sections[index]?.querySelector<HTMLElement>('.reception-form-section-title');
        if (!heading) return;
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'start', inline: 'nearest' });
        sync();
      };
      jump.onchange = () => go(jump!.selectedIndex);
      for (const [index, section] of sections.entries()) {
        const heading = section.querySelector<HTMLElement>('.reception-form-section-title')!;
        heading.tabIndex = -1;
        const text = heading.textContent!.split('.')[0]!;
        const option = doc.createElement('option');
        option.textContent = text;
        jump.appendChild(option);
        const button = doc.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.dataset.sectionIndex = String(index);
        button.onclick = () => go(index);
        nav.appendChild(button);
      }
      decorateAuthoringRows(host);
      const notice = host.querySelector<HTMLButtonElement>('[data-edit-review]');
      const check = host.querySelector<HTMLElement>('.rx-edit-check');
      if (notice && check) {
        if (check.getAttribute('role') === 'status') {
          notice.textContent = 'Checking…';
          notice.disabled = true;
        } else notice.onclick = () => reveal(check);
      }
      if (validation) linkIssues(host, validation);
      status(dirty);
      last = -1;
      sync();
    },
    dispose() {
      doc?.removeEventListener?.('scroll', scroll, true);
      win?.removeEventListener?.('resize', sync);
      if (frame !== undefined) win?.cancelAnimationFrame?.(frame);
    },
  };
}
