import { e } from '@recued/ui-shared/template';
import type { ReceptionPageGetResult } from '@recued/contracts';

type Draft = Record<string, unknown>;
type Snapshot = { revision: string; settings: Draft; exists: boolean };
export type PageReviewSource = { snapshot: ReceptionPageGetResult; read: () => Promise<ReceptionPageGetResult> };

const labels: Record<string, string> = {
  tz_label: 'Time zone', inbox_fanout_mode: 'Inbox notifications', trust_footer_enabled: 'Trust footer',
  link_buttons: 'Link buttons', custom_links: 'Custom links', avatar_url: 'Avatar URL',
};
const title = (key: string) => labels[key] ?? key.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const describe = (value: unknown): string => {
  if (Array.isArray(value)) return value.map(describe).join(' · ') || 'None';
  if (value && typeof value === 'object') return Object.values(value).filter(Boolean).join(' — ');
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  return String(value ?? '') || 'Empty';
};

// Edit individual contact fields and section switches independently. Keep each
// ordered link list together so a reorder cannot attach a URL to the wrong label.
function compare(base: Draft, draft: Draft, latest: Draft, keepMine: boolean) {
  const merged = structuredClone(draft);
  const changes: Array<{ label: string; saved: string; local: string; conflict: boolean }> = [];
  const groups = ['display_overrides', 'sections_enabled', 'linked_endpoints'];
  for (const group of ['', ...groups]) {
    const part = (v: Draft): Draft => group ? (v[group] ?? {}) as Draft : v;
    const original = part(base), local = part(draft), saved = part(latest), result = part(merged);
    for (const key of new Set([...Object.keys(original), ...Object.keys(saved), ...Object.keys(local)])) {
      if (!group && groups.includes(key)) continue;
      const before = JSON.stringify(original[key]);
      const current = JSON.stringify(saved[key]);
      const mine = JSON.stringify(local[key]);
      if (current === before || current === mine) continue;
      const conflict = mine !== before;
      changes.push({
        label: (group === 'sections_enabled' ? 'Show ' : '') + title(key),
        saved: describe(saved[key]), local: describe(local[key]), conflict,
      });
      if (conflict && keepMine) continue;
      if (saved[key] === undefined) delete result[key];
      else result[key] = structuredClone(saved[key]);
    }
  }
  return { changes, merged };
}

export function createPageReview(source: PageReviewSource, normalize: (config: object | null) => Draft) {
  const snapshot = (value: ReceptionPageGetResult): Snapshot | null =>
    !value.unavailable && typeof value.revision === 'string' && value.revision.length > 0
      ? { revision: value.revision, settings: normalize(value.config), exists: value.config !== null } : null;
  let base = snapshot(source.snapshot);
  let latest: Snapshot | null = null;
  let issue = base ? '' : unavailable(source.snapshot);
  let request = 0;
  let reading = false;
  function unavailable(value: ReceptionPageGetResult) {
    return value.unavailable
      ? 'This page is disabled or unavailable. Check its status in Endpoints before editing.'
      : 'Update the server to check for newer Reception page settings before saving.';
  }
  return {
    get revision() { return !reading && !issue && !latest ? base?.revision : undefined; },
    get exists() { return base?.exists; },
    async check() {
      const id = ++request;
      reading = true;
      try {
        const response = await source.read();
        if (id !== request) return;
        const next = snapshot(response);
        issue = next ? '' : unavailable(response);
        latest = next?.revision === base?.revision ? null : next;
      } catch {
        if (id === request) issue = 'Could not check the latest page. Your draft is still here.';
      } finally {
        if (id === request) reading = false;
      }
    },
    apply(draft: Draft, keepMine: boolean) {
      if (!latest || reading || issue) return;
      const { merged } = compare(base?.settings ?? normalize(null), draft, latest.settings, keepMine);
      base = latest;
      latest = null;
      return { draft: merged, saved: base.settings };
    },
    html(draft: Draft, commit: 'Save' | 'Finish' = 'Save'): string {
      if (reading) return '<p role="status" class="rx-edit-check">Checking saved settings…</p>';
      if (issue) return `<div class="rx-edit-check" role="alert" tabindex="-1">${e(issue)}
        <button class="rx-btn" data-action="reception-form-check-page">Check again</button></div>`;
      if (!latest) return '';
      const { changes } = compare(base?.settings ?? normalize(null), draft, latest.settings, true);
      const conflicts = changes.some(x => x.conflict);
      return `<section class="rx-edit-check" role="alert" tabindex="-1">
        <h3>Reception page changed</h3>
        <p>${conflicts ? 'Choose which version to keep for the settings you both edited.' : 'Review the latest settings. Your other edits will stay in the draft.'} Nothing will be saved until you press ${commit}.</p>
        ${changes.map(x => `<div class="rx-edit-diff"><strong>${e(x.label)}${x.conflict ? ' · Both edited' : ''}</strong>
          <div><small>Saved page</small>${e(x.saved)}</div><div><small>Your draft</small>${e(x.local)}</div></div>`).join('')}
        <div class="rx-edit-choices"><button class="rx-btn" data-action="reception-form-use-saved">${conflicts ? 'Use saved for conflicts' : 'Update draft'}</button>
        ${conflicts ? '<button class="rx-btn" data-action="reception-form-keep-mine">Keep mine for conflicts</button>' : ''}</div>
      </section>`;
    },
  };
}
