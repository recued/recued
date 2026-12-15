import { yoursDisclosure } from './yours-view.js';

const summaryFacts = new Set(['Where I am', 'Target', 'Target date', 'Next step', 'Goal', 'Ended']);

const pursuitDisclosure = (parent: HTMLElement, assetId: string, key: string, label: string) => {
  const disclosure = yoursDisclosure(parent, label);
  disclosure.dataset.yoursDisclosure = JSON.stringify([key, assetId]);
  disclosure.querySelector('summary')!.dataset.yoursFocus = key;
  disclosure.hidden = true;
  return disclosure;
};

/** Both layouts use the same readings, fact rows and task form. Keep their
 * controls mounted when the owner crosses the desktop breakpoint. */
export const mountPursuitOverviewLayout = (input: {
  workspace: HTMLElement; about: HTMLElement; assetId: string; media: MediaQueryList;
  tasks?: HTMLElement; progress?: HTMLElement;
}): (() => void) => {
  const { workspace, about, assetId, media, tasks, progress } = input;
  const doc = workspace.ownerDocument;
  const progressSlot = progress ? doc.createComment('Pursuit progress') : undefined;
  if (progress && progressSlot) progress.before(progressSlot);

  const facts = tasks ? about.querySelector<HTMLElement>(':scope > .yours-facts') : null;
  const factRows = Array.from(facts?.children ?? []);
  const detailRows = factRows.filter(row => !summaryFacts.has(row.querySelector('dt')?.textContent ?? ''));
  const planning = detailRows.length ? pursuitDisclosure(about, assetId, 'pursuit-details', 'Pursuit details') : undefined;
  const planningFacts = planning?.appendChild(doc.createElement('dl'));
  if (planning) planning.dataset.yoursPursuitDetails = '';
  if (planningFacts) planningFacts.className = 'yours-facts';

  const taskList = tasks?.querySelector<HTMLElement>(':scope > .yours-pursuit-tasks');
  const taskRows = Array.from(taskList?.children ?? []);
  const doneRows = taskRows.filter(row => row.getAttribute('data-done') === 'true');
  const completed = tasks && doneRows.length ? pursuitDisclosure(tasks, assetId, 'pursuit-completed-tasks',
    `${doneRows.length} completed ${doneRows.length === 1 ? 'task' : 'tasks'}`) : undefined;
  const completedList = completed?.appendChild(doc.createElement('ul'));
  if (completed) completed.dataset.yoursPursuitCompleted = '';
  if (completedList) completedList.className = 'yours-pursuit-tasks';
  const form = tasks?.querySelector<HTMLFormElement>(':scope > .yours-pursuit-task-add');
  const add = form?.querySelector('button');
  const taskHeading = tasks?.querySelector<HTMLElement>(':scope > h3');
  const aboutHeading = about.querySelector<HTMLElement>(':scope > h3');
  if (tasks) about.setAttribute('aria-label', 'Pursuit summary');

  let desktopLayout = false;
  const layout = () => {
    const desktop = media.matches;
    if (desktop === desktopLayout) return;
    desktopLayout = desktop;
    const active = doc.activeElement as HTMLElement | null;
    const focused = active && (workspace.contains(active) || progress?.contains(active)) ? active : undefined;

    workspace.toggleAttribute('data-yours-pursuit-overview-desktop', desktop && !!tasks);
    if (progress) {
      if (desktop) about.insertBefore(progress, planning ?? null);
      else progressSlot?.after(progress);
    }
    if (planning && facts) {
      if (desktop) planningFacts?.append(...detailRows);
      else facts.append(...factRows);
      facts.hidden = facts.children.length === 0;
      planning.hidden = !desktop;
    }
    if (completed && taskList) {
      if (desktop) completedList?.append(...doneRows);
      else taskList.append(...taskRows);
      taskList.hidden = taskList.children.length === 0;
      completed.hidden = !desktop;
    }
    if (form) {
      if (desktop) taskHeading?.after(form);
      else tasks?.insertBefore(form, completed ?? null);
      add?.classList.toggle('yours-primary', desktop);
    }

    if (focused) {
      const disclosure = [planning, completed].find(group => group?.contains(focused));
      if (desktop && disclosure && disclosure.firstElementChild !== focused) disclosure.open = true;
      const target = disclosure?.hidden ? (disclosure === planning ? aboutHeading : taskHeading) : focused;
      if (target && doc.activeElement !== target) {
        if (target !== focused) target.tabIndex = -1;
        target.focus({ preventScroll: true });
        target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    }
  };
  layout();
  return layout;
};
