import { yoursDisclosure, yoursNode } from './yours-view.js';

const pursuitDisclosure = (parent: HTMLElement, assetId: string, key: string, label: string) => {
  const disclosure = yoursDisclosure(parent, label);
  disclosure.dataset.yoursDisclosure = JSON.stringify([key, assetId]);
  disclosure.querySelector('summary')!.dataset.yoursFocus = key;
  return disclosure;
};

/** Keep the actual reading, actions and both forms mounted. Resizing changes
 * the columns without rebuilding a field or closing an open reading menu. */
export const mountPursuitOverviewLayout = (input: {
  workspace: HTMLElement; about: HTMLElement; assetId: string; media: MediaQueryList;
  tasks?: HTMLElement; progress?: HTMLElement;
}): (() => void) => {
  const { workspace, about, assetId, media, tasks, progress } = input;
  const path = workspace.querySelector<HTMLElement>('[data-yours-pursuit-path]');
  const facts = about.querySelector<HTMLElement>(':scope > .yours-facts');
  about.setAttribute('aria-label', 'Pursuit summary');
  if (progress) about.prepend(progress);
  if (!tasks && !path) return () => {};

  workspace.dataset.yoursPursuitWork = '';
  const lines = Array.from(facts?.children ?? []);
  const primary = new Set(['Target date', 'Pace', 'Goal', 'Ended']);
  if (!progress?.querySelector('progress')) primary.add('Target');
  if (!path) primary.add('Next step');
  if (primary.has('Target')) primary.add('Where I am');
  const details = lines.filter(row => !primary.has(row.querySelector('dt')?.textContent ?? ''));
  const source = progress?.querySelector<HTMLElement>('.yours-progress-source');
  const planning = details.length || source ? pursuitDisclosure(about, assetId, 'pursuit-details', 'Pursuit details') : undefined;
  if (planning) {
    planning.dataset.yoursPursuitDetails = '';
    if (details.length) yoursNode(planning, 'dl', 'yours-facts').append(...details);
    if (source) {
      source.prepend(yoursNode(source, 'h4', '', 'Progress source'));
      planning.append(source);
    }
  }
  if (facts) facts.hidden = !facts.children.length;

  const list = tasks?.querySelector<HTMLElement>(':scope > .yours-pursuit-tasks');
  const done = Array.from(list?.children ?? []).filter(row => row.getAttribute('data-done') === 'true');
  const completed = tasks && done.length ? pursuitDisclosure(tasks, assetId, 'pursuit-completed-tasks',
    `${done.length} completed ${done.length === 1 ? 'task' : 'tasks'}`) : undefined;
  if (completed && list) {
    completed.dataset.yoursPursuitCompleted = '';
    yoursNode(completed, 'ul', 'yours-pursuit-tasks').append(...done);
    list.hidden = !list.children.length;
    list.after(completed);
  }
  // Without a path, keep the compact desktop task entry beside the latest history.
  const form = tasks?.querySelector<HTMLFormElement>(':scope > .yours-pursuit-task-add');
  if (!path && form) tasks?.querySelector(':scope > h3')?.after(form);
  const layout = () => {
    if (path) return;
    for (const disclosure of [planning, completed]) {
      if (disclosure && !disclosure.contains(workspace.ownerDocument.activeElement)) disclosure.open = !media.matches;
    }
  };
  if (path && completed && list?.hidden && tasks?.querySelector('.yours-task-pages')) completed.open = true;
  layout();
  return layout;
};
