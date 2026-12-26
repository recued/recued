import { formatClientDateTime } from '@recued/ui-shared';
import type { ArchiveRemoteBackup } from '@recued/contracts';

export type BackupView = 'backup-restore' | 'automatic-backups' | 'remote-backups' | 'backup-health';
export interface BackupWorkspace {
  overview: HTMLElement;
  panels: Record<string, HTMLElement>;
  show(id: BackupView): void;
}

const checks = {
  health: ['Backup health', '[data-backup-health]'],
  integrity: ['S3 checks', '[data-backup-integrity]'],
  watchdog: ['Offline alerts', '[data-backup-watchdog]'],
  drills: ['Recovery tests', '[data-restore-drills]'],
} as const;

type Warning = keyof typeof checks | 'schedule' | 'copies';

/** The panels own reads and edits. This summary consumes their confirmed
 * results and only changes the active view on a deliberate review action. */
export const mountBackupOverview = (
  doc: Document, workspace: BackupWorkspace, refresh: HTMLButtonElement,
) => {
  const { overview, panels, show } = workspace;
  const facts = doc.createElement('div');
  const latest = doc.createElement('p');
  latest.setAttribute('data-backup-latest', '');
  latest.setAttribute('role', 'status');
  latest.textContent = 'Checking saved copies…';
  const summary = doc.createElement('p');
  summary.className = 'backup-monitoring';
  facts.append(latest, summary);
  const attention = doc.createElement('div');
  attention.setAttribute('data-backup-tools-attention', '');
  attention.hidden = true;
  overview.append(facts, refresh, attention);

  const reveal = (view: BackupView, selector: string | HTMLElement) => {
    const panel = panels[view];
    if (!panel) return;
    show(view);
    const target = typeof selector === 'string' ? panel.querySelector<HTMLElement>(selector) ?? panel : selector;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
  };
  const addJumps = () => {
    const tools = panels['backup-health'];
    if (!tools) return;
    const nav = doc.createElement('nav');
    nav.setAttribute('aria-label', 'Jump to a backup check');
    for (const [label, selector] of Object.values(checks)) {
      if (!tools.querySelector(selector)) continue;
      const jump = doc.createElement('button');
      jump.type = 'button'; jump.textContent = label;
      jump.addEventListener('click', () => {
        const heading = tools.querySelector<HTMLElement>(selector + ' h3');
        if (!heading) return;
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: 'start' });
      });
      nav.appendChild(jump);
    }
    if (nav.childElementCount > 1) tools.prepend(nav);
  };

  const notices = new Map<Warning, { row: HTMLElement; text: HTMLElement; button: HTMLButtonElement }>();
  const warning = (id: Warning, text: string | undefined, selector: string | HTMLElement) => {
    const existing = notices.get(id);
    if (!text) {
      if (existing) {
        if (existing.button === doc.activeElement) refresh.focus({ preventScroll: true });
        existing.row.remove(); notices.delete(id);
      }
      attention.hidden = !notices.size;
      return;
    }
    const row = existing?.row ?? doc.createElement('div');
    const message = existing?.text ?? doc.createElement('span');
    const button = existing?.button ?? doc.createElement('button');
    if (!existing) {
      message.setAttribute('role', 'status');
      button.type = 'button'; button.textContent = 'Review';
      row.setAttribute('data-backup-warning', id);
      row.append(message, button);
      attention.appendChild(row);
      notices.set(id, { row, text: message, button });
    }
    if (message.textContent !== text) message.textContent = text;
    button.setAttribute('aria-label', id === 'health' ? 'Review backup checks' : 'Review ' + text);
    button.onclick = () => reveal(id === 'schedule' ? 'automatic-backups' : id === 'copies' ? 'remote-backups' : 'backup-health', selector);
    attention.hidden = false;
  };
  let schedule = '', health = '';
  const describe = () => {
    const title = [health, schedule].filter(Boolean).join(' · ');
    if (summary.textContent !== title) summary.textContent = title;
  };
  return {
    warning, addJumps,
    schedule(text: string, issue?: string) {
      schedule = issue ? '' : text;
      describe(); warning('schedule', issue, '[data-unattended-status]');
    },
    health(text: string, issue: boolean, field = 'status') {
      health = issue ? '' : text;
      describe(); warning('health', issue ? text : undefined, '[data-backup-health-' + field + ']');
    },
    history(copies: ArchiveRemoteBackup[] | undefined, checking: boolean, uncertain: boolean, problem?: HTMLElement) {
      // A recent recheck of an old snapshot does not make it the newest one.
      const verified = copies?.filter(copy => copy.state === 'verified' && Number.isFinite(copy.created_at))
        .sort((a, b) => b.created_at - a.created_at)[0];
      const text = checking ? 'Checking stored copies…' : uncertain || !copies ? 'Saved copies unconfirmed'
        : verified ? 'Latest verified copy · ' + formatClientDateTime(verified.created_at)
        : copies.length ? 'No verified copies' : 'No remote backups yet';
      if (latest.textContent !== text) latest.textContent = text;
      warning('copies', !copies || uncertain ? 'Refresh to check saved copies'
        : problem ? 'Saved copies need attention' : undefined, problem && copies && !uncertain ? problem : '[data-remote-backups-status]');
    },
  };
};
