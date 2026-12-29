import { e } from '@recued/ui-shared';
import { when, type Flow, type FlowLink, type FlowStep } from './flow-model.js';

export const flowLink = (link: FlowLink): string => `<a href="${e(link.href)}">${e(link.label)} <span aria-hidden="true">→</span></a>`;

const node = (step: FlowStep, index: number, label: string): string => {
  const mark = step.tone === 'done' ? '✓' : step.tone === 'stop' ? '×' : step.tone === 'waiting' ? '…'
    : step.tone === 'next' ? '→' : label;
  return `<button type="button" class="af-node" data-step="${index}" data-tone="${step.tone ?? ''}"
      aria-pressed="false" aria-controls="af-inspect">
    <span class="af-mark" aria-hidden="true">${e(mark)}</span>
    <span class="af-copy">
      <span class="af-node-top"><strong>${e(step.title)}</strong>${step.tag ? `<small>${e(step.tag)}</small>` : ''}</span>
      <span class="af-description">${e(step.text)}</span>
      ${step.meets?.length ? `<span class="af-meets">${e(step.meets[0]!.text)}${step.meets.length > 1
        ? ` <b>${step.meets.length - 1} more</b>` : ''}</span>` : ''}
      ${step.timing ? `<span class="af-time">${e(step.timing)}</span>` : ''}
      ${step.at === undefined ? '' : `<span class="af-time">${e(when(step.at))}</span>`}
    </span>
    <span class="af-chevron" aria-hidden="true">›</span>
  </button>`;
};

const detail = (step: FlowStep, name: string, tools: string): string => {
  const facts = step.facts?.filter(Boolean) ?? [];
  const links = step.links ?? [];
  return `<small class="af-overline">${e(name)}</small>
    <h2>${e(step.title)}</h2><p>${e(step.text)}</p>
    ${tools ? `<div class="af-step-tools">${tools}</div>` : ''}
    ${step.at === undefined ? '' : `<p>${e(when(step.at))}</p>`}
    ${step.meets?.length ? `<section class="af-meeting" aria-label="Another automation">${step.meets.map(({ text, links }) =>
      `<p class="af-meets">${e(text)}</p><div class="af-links">${links.map(flowLink).join('')}</div>`).join('')}</section>` : ''}
    ${links.length ? `<div class="af-links">${links.map(flowLink).join('')}</div>` : ''}
    ${facts.length ? `<ul class="af-facts">${facts.map(text => `<li>${e(text)}</li>`).join('')}</ul>` : ''}
    ${step.paths?.length ? `<p class="af-hint">Select a path to check its details.</p>` : ''}`;
};

/** One inspector. On small screens it moves next to the selected node, keeping the rest of the path reachable. */
export const flowDiagram = (view: Flow, history: boolean, tools: (step: FlowStep) => string, interactive = false) => {
  const nodes: Array<{ step: FlowStep; name: string; key: string; number?: number }> = [];
  const longPlan = interactive && !history && view.steps.length > 10 && view.steps.some(step => step.tag === 'Recipe');
  const tree = (steps: FlowStep[], parent = '', offset = 0): string => {
    const group = parent ? 'af-fork' : 'af-spine';
    return `<ol class="${group}"${parent ? ' aria-label="Possible paths"' : ''}>${steps.map((step, i) => {
      const n = offset + i + 1;
      const name = parent ? 'Possible path' : history ? 'Recorded activity' : `Step ${n} of ${view.steps.length}`;
      const key = parent + '/' + JSON.stringify(step.key ?? (step.rule ? [step.rule.kind, step.rule.id]
        : [step.role, step.title, step.tag, step.at, step.links?.[0]?.href]));
      const idx = nodes.push({ step, name, key, ...(!parent && { number: n }) }) - 1;
      const body = node(step, idx, parent ? '↳' : String(n));
      return `<li>${body}${step.paths?.length ? tree(step.paths, key) : ''}</li>`;
    }).join('')}</ol>`;
  };
  const grouped = () => {
    const first = view.steps.findIndex(step => step.tag === 'Recipe');
    let body = tree(view.steps.slice(0, first));
    for (let i = first; i < view.steps.length; i += 8) {
      const steps = view.steps.slice(i, i + 8);
      body += `<details class="af-group"${steps.some(step => step.meets?.length) ? ' open' : ''}><summary>
        <span>Steps ${i + 1}${steps.length > 1 ? '–' + (i + steps.length) : ''}</span>
        <strong>${e(steps[0]!.title)}${steps.length > 1 ? ' → ' + e(steps.at(-1)!.title) : ''}</strong>
        </summary>${tree(steps, '', i)}</details>`;
    }
    return body;
  };
  const content = longPlan ? grouped() : tree(view.steps);
  const html = `<div class="af-diagram">
    <div class="af-track">${longPlan ? `<label class="af-jump">${view.steps.length} steps
      <select id="af-jump" aria-label="Jump to step"><option value="">Jump to step…</option>
        ${nodes.map(({ step, number }, index) => number
          ? `<option value="${index}">${number} · ${e(step.title)}</option>` : '').join('')}
      </select></label>` : ''}${content}</div>
    <aside id="af-inspect" aria-label="Step details" aria-live="polite"></aside>
  </div>`;
  let selected = -1;
  // Match the container query's content width, which excludes the page padding.
  const compact = (host: HTMLElement) => (host.querySelector<HTMLElement>('.af-diagram')?.clientWidth ?? host.clientWidth) < 760;
  const select = (host: HTMLElement, index: number, toggle = false) => {
    const info = nodes[index];
    const button = host.querySelector<HTMLButtonElement>(`[data-step="${index}"]`);
    const inspector = host.querySelector<HTMLElement>('#af-inspect');
    if (!button || !info || !inspector) return;
    const mobile = compact(host);
    const close = toggle && mobile && index === selected;
    host.querySelector('[data-step][aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    selected = close ? -1 : index;
    inspector.hidden = close;
    const jump = host.querySelector<HTMLSelectElement>('#af-jump');
    if (jump) jump.value = close || !info.number ? '' : String(index);
    if (close) return;
    const group = button.closest('details');
    if (group) group.open = true;
    button.setAttribute('aria-pressed', 'true');
    if (mobile) button.after(inspector);
    else host.querySelector('.af-diagram')?.append(inspector);
    inspector.innerHTML = detail(info.step, info.name, tools(info.step)) + (interactive && mobile
      ? '<button type="button" class="af-return" id="af-return">Back to step</button>' : '');
    inspector.scrollTop = 0;
    if (mobile && toggle) {
      const available = host.ownerDocument.defaultView?.innerHeight ?? 0;
      if (inspector.getBoundingClientRect().bottom > available) button.scrollIntoView({ block: 'start' });
    }
  };
  const resize = (host: HTMLElement) => {
    const inspector = host.querySelector<HTMLElement>('#af-inspect');
    if (!inspector) return;
    const mobile = compact(host);
    const beside = inspector.parentElement?.classList.contains('af-diagram');
    if (!mobile && (inspector.hidden || !beside)) select(host, selected < 0 ? 0 : selected);
    if (mobile && beside && selected >= 0) select(host, selected);
  };
  const reveal = (host: HTMLElement, index: number) => {
    select(host, index);
    const button = host.querySelector<HTMLButtonElement>(`[data-step="${index}"]`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'start' });
  };
  const ready = (host: HTMLElement, prior?: string, restoreFocus = false) => {
    const index = prior ? nodes.findIndex(row => row.key === prior) : -1;
    const result = view.result && nodes.findIndex(row => row.step.key === 'result');
    if (index >= 0 && !nodes.slice(index + 1).some(row => row.key === prior)) {
      if (restoreFocus) reveal(host, index);
      else select(host, index);
    } else if (!compact(host)) select(host, history ? result ?? (nodes.length - 1) : 0);
    else {
      const aside = host.querySelector<HTMLElement>('#af-inspect');
      if (aside) aside.hidden = true;
    }
  };
  const highlight = (host: HTMLElement, steps: FlowStep[]) => {
    for (const button of host.querySelectorAll<HTMLButtonElement>('[data-step]')) {
      const step = nodes[Number(button.dataset.step)]?.step;
      if (step && steps.includes(step)) {
        const group = button.closest('details');
        if (group) group.open = true;
      }
      button.toggleAttribute('data-example-path', !!step && steps.includes(step));
    }
  };
  return { html, ready, resize, select, reveal, highlight, selectedKey: () => nodes[selected]?.key, selectedIndex: () => selected, selected: () => nodes[selected]?.step };
};
