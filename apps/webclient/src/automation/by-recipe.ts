/** D-319 §5.4 — Automation as one list: grouped by recipe, then by dish.
 *
 *  Each dish is a line — its state, what starts it, its last run — with its
 *  own switch, Settings and Details, and its triggers, schedules and timer
 *  under it, each with its own last and next run and its own actions (the
 *  page's rule rows, rendered by the page). A recipe that starts on its own
 *  and has no dish says "Not switched on", with Switch on. Filters: On, Off,
 *  Needs you, Failing. Beside it, "Coming up": the next runs by time.
 *
 *  Pure markup from a snapshot. The page owns state, rpc and the rule rows;
 *  the controls here speak the page's own actions (`AUTOMATION_ACTION_ATTR`
 *  with `AUTOMATION_RULE_ID_ATTR`), so a dish's switch here is the same
 *  switch as on its Dishes row. */

import type { Dish } from '@recued/contracts';
import { e, formatClientDateTime, type DishStatus } from '@recued/ui-shared';
import { NOT_INSTALLED_TEXT } from '../recipes/running-as.js';
import { serializeShellRoute } from '../shell/route.js';
// D-410 slice 4a, part 2 — an AI automation's block under its dish's line.
import { AI_AUTOMATION_LINE_STYLES, renderAiAutomationLine, type AiAutomationLineView } from './ai-automation-line.js';

/** A control's action (`toggle:dish:on`, `configure:dish`, `detail:dish`,
 *  `switch-on:recipe`, `chip:<filter>`). Shared with the page's delegated
 *  click handler. */
export const AUTOMATION_ACTION_ATTR = 'data-recued-automation-action';
/** The id a control acts on (a dish id; a recipe id for Switch on). */
export const AUTOMATION_RULE_ID_ATTR = 'data-rule-id';
/** A recipe's group. Value = recipe_id. */
export const AUTOMATION_RECIPE_GROUP_ATTR = 'data-recued-automation-recipe';
/** A dish's line. Value = dish_id. */
export const AUTOMATION_DISH_LINE_ATTR = 'data-recued-automation-dish';
/** A filter chip. Value = the filter. */
export const AUTOMATION_CHIP_ATTR = 'data-recued-automation-chip';
export const AUTOMATION_OVERVIEW_MENU_ATTR = 'data-recued-automation-overview-menu';
/** The note on a recipe whose pack is not installed. Value = recipe_id. */
export const AUTOMATION_NOT_INSTALLED_ATTR = 'data-recued-automation-not-installed';
/** The "Coming up" list. */
export const AUTOMATION_COMING_UP_ATTR = 'data-recued-automation-coming-up';

export type AutomationChip = 'on' | 'off' | 'needs-you' | 'failing';
export const AUTOMATION_CHIPS: readonly AutomationChip[] = ['on', 'off', 'needs-you', 'failing'];
const CHIP_LABEL: Readonly<Record<AutomationChip, string>> = {
  on: 'On',
  off: 'Off',
  'needs-you': 'Needs you',
  failing: 'Failing',
};

export const isAutomationChip = (value: string): value is AutomationChip =>
  (AUTOMATION_CHIPS as readonly string[]).includes(value);

export interface ByRecipeDishLine {
  readonly dish: Dish;
  /** Its name; a recipe's only unnamed dish has none ("On" / "Off" shows). */
  readonly name: string | null;
  readonly status: DishStatus;
  /** A row of it holds for the owner (a missed run to answer). */
  readonly needsYou: boolean;
  readonly startsLine: string;
  readonly lastRun: string;
  /** Its triggers, schedules and timer, as the page renders a rule row. */
  readonly rows: readonly string[];
  readonly busy: boolean;
  /** D-410 slice 4a — its AI automation, when its recipe declares support (`ai-automation-line.ts`). */
  readonly aiAutomation?: AiAutomationLineView;
}

export interface ByRecipeGroup {
  readonly recipe_id: string;
  readonly name: string;
  readonly href: string;
  readonly lines: readonly ByRecipeDishLine[];
  /** Rows of this recipe that belong to no dish (made before D-319). */
  readonly strayRows: readonly { readonly html: string; readonly chip: AutomationChip }[];
  /** It starts on its own, and nobody switched it on. */
  readonly notSwitchedOn: boolean;
  /** It starts on its own, and the server only ships it: its pack is not
   *  installed, so it cannot be switched on (the group shows only for rows
   *  of its own). */
  readonly notInstalled: boolean;
  /** What would start it, as a sentence ("It runs every 15 minutes."). */
  readonly lead: string;
  readonly switchOnBusy: boolean;
}

export interface ByRecipeView {
  readonly groups: readonly ByRecipeGroup[];
  readonly chip: AutomationChip | null;
  readonly can: {
    readonly switchDish: boolean;
    readonly settings: boolean;
    readonly switchOn: boolean;
  };
}

/** The filter a dish line answers to. */
export const chipOf = (line: ByRecipeDishLine): AutomationChip =>
  line.status.kind === 'off'
    ? 'off'
    : line.needsYou || line.status.kind === 'waiting'
      ? 'needs-you'
      : line.status.kind === 'failing' ? 'failing' : 'on';

/** How many items each filter would show; a recipe nobody switched on is Off. */
export const chipCounts = (groups: readonly ByRecipeGroup[]): Record<AutomationChip, number> => {
  const counts: Record<AutomationChip, number> = { on: 0, off: 0, 'needs-you': 0, failing: 0 };
  for (const group of groups) {
    if (group.notSwitchedOn) counts.off += 1;
    for (const line of group.lines) counts[chipOf(line)] += 1;
    for (const row of group.strayRows) counts[row.chip] += 1;
  }
  return counts;
};

export const renderChips = (
  counts: Readonly<Record<AutomationChip, number>>,
  active: AutomationChip | null,
  showCounts = true,
  /** D-410 ruling 22, step 3c — a link beside the filters, outside their group (the overview's "Waiting on others"). */
  trailing?: string,
): string => {
  const group = `
  <div class="automation-chips" role="group" aria-label="Show only">
    ${AUTOMATION_CHIPS.map((chip) => `<button type="button" class="automation-chip"
      ${AUTOMATION_ACTION_ATTR}="chip:${chip}" ${AUTOMATION_CHIP_ATTR}="${chip}"
      aria-pressed="${active === chip ? 'true' : 'false'}">${e(CHIP_LABEL[chip])}${showCounts ? ` <span class="automation-chip-count">${counts[chip]}</span>` : ''}</button>`).join('')}
  </div>`;
  return trailing === undefined ? group : `<div class="automation-chips-row">${group}${trailing}</div>`;
};

const button = (action: string, id: string, label: string, extra = ''): string =>
  `<button type="button" class="automation-button" ${AUTOMATION_ACTION_ATTR}="${e(action)}"
    ${AUTOMATION_RULE_ID_ATTR}="${e(id)}"${extra}>${e(label)}</button>`;

/** Native disclosures keep the secondary commands keyboard-accessible beside their rule. */
export const renderOverviewMenu = (
  key: string,
  label: string,
  items: string,
  appearance: 'plain' | 'primary' | 'row' = 'plain',
): string => items === '' ? '' : `
  <details name="automation-overview-actions" ${AUTOMATION_OVERVIEW_MENU_ATTR}="${e(key)}">
    <summary class="automation-button${appearance === 'primary' ? ' automation-button--primary' : ''}"
      ${appearance === 'row' ? `aria-label="${e(label)}" title="${e(label)}"` : ''}>
      ${appearance === 'row' ? '<span aria-hidden="true">⋯</span>' : e(label)}
    </summary>
    <div class="automation-menu-items">${items}</div>
  </details>`;

const renderLine = (view: ByRecipeView, recipeName: string, line: ByRecipeDishLine): string => {
  const { dish, status } = line;
  const called = line.name ?? recipeName;
  const busyAttrs = line.busy ? ' aria-disabled="true" aria-busy="true"' : '';
  const chip = chipOf(line);
  const actions = (view.can.switchDish
    ? button(`toggle:dish:${dish.enabled ? 'off' : 'on'}`, dish.dish_id,
      line.busy ? 'Switching…' : dish.enabled ? 'On' : 'Off',
      ` role="switch" aria-checked="${dish.enabled ? 'true' : 'false'}" aria-label="${e(called)}"${busyAttrs}`)
    : '') + (view.can.settings
    ? button('configure:dish', dish.dish_id, 'Settings', ` aria-label="${e(`Settings of ${called}`)}"${busyAttrs}`)
    : '');
  return `<li ${AUTOMATION_DISH_LINE_ATTR}="${e(dish.dish_id)}" data-status="${e(status.kind)}">
    <div class="automation-dish-line">
      <div class="automation-dish-copy">
        <div class="automation-overview-row-title">
          <span class="automation-dish-dot automation-dish-dot--${e(status.kind)}" aria-hidden="true"></span>
          ${line.name !== null ? `<strong class="automation-dish-name">${e(line.name)}</strong>` : ''}
          ${dish.is_default && line.name !== null ? '<span class="automation-dish-main">Main</span>' : ''}
          <span class="automation-dish-status automation-dish-status--${chip}">${CHIP_LABEL[chip]}</span>
        </div>
        <div class="automation-dish-timing">
          <span>${e(line.startsLine)}</span>
          <span>${e(line.lastRun)}</span>
        </div>
      </div>
      <div class="automation-overview-row-actions">
        ${button('detail:dish', dish.dish_id, 'Details', ` aria-label="${e(`Details of ${called}`)}"`)}
        ${renderOverviewMenu(`rule:dish:${dish.dish_id}`, `Actions for ${called}`, actions, 'row')}
      </div>
    </div>
    ${status.kind === 'failing'
      ? `<p class="automation-dish-reason">${e(status.reason)}${status.stopped && view.can.switchDish
        // The server stopped a row of it: switching the dish on again
        // restarts it, as on the recipe page.
        ? ` ${button('toggle:dish:on', dish.dish_id, line.busy ? 'Starting…' : 'Start again',
          ` aria-label="${e(`Start ${called} again`)}"${busyAttrs}`)}`
        : ''}</p>`
      : ''}
    ${line.aiAutomation !== undefined ? renderAiAutomationLine(line.aiAutomation) : ''}
    ${line.rows.length > 0 ? `<ul class="automation-list automation-dish-rows">${line.rows.join('')}</ul>` : ''}
  </li>`;
};

/** The grouped list, filtered by the chip. `''` when nothing is left. */
export const renderByRecipe = (view: ByRecipeView): string => {
  const shown = view.groups.flatMap((group) => {
    const lines = view.chip === null ? group.lines : group.lines.filter((line) => chipOf(line) === view.chip);
    const notSwitchedOn = group.notSwitchedOn && (view.chip === null || view.chip === 'off');
    const strays = view.chip === null ? group.strayRows : group.strayRows.filter((row) => row.chip === view.chip);
    return lines.length === 0 && !notSwitchedOn && strays.length === 0 ? [] : [{ group, lines, notSwitchedOn, strays }];
  });
  return shown.map(({ group, lines, notSwitchedOn, strays }) => {
    const on = group.lines.filter((line) => line.dish.enabled).length;
    const off = group.lines.length - on;
    const summary = group.lines.length < 2 ? '' : [on > 0 ? `${on} on` : '', off > 0 ? `${off} off` : '']
      .filter((part) => part !== '').join(' · ');
    return `<section class="automation-recipe" ${AUTOMATION_RECIPE_GROUP_ATTR}="${e(group.recipe_id)}">
      <h2 class="automation-recipe-title"><a href="${e(group.href)}">${e(group.name)}</a>${summary !== ''
        ? ` <span class="automation-recipe-summary">· ${e(summary)}</span>` : ''}</h2>
      ${lines.length > 0 ? `<ul class="automation-dishes">${lines.map((line) => renderLine(view, group.name, line)).join('')}</ul>` : ''}
      ${notSwitchedOn
        ? `<div class="automation-not-on">
            <span class="automation-dish-dot automation-dish-dot--off" aria-hidden="true"></span>
            <span>Not switched on. ${e(group.lead)}</span>
            ${view.can.switchOn
              ? button('switch-on:recipe', group.recipe_id, group.switchOnBusy ? 'Switching on…' : 'Switch on',
                group.switchOnBusy ? ' aria-disabled="true" aria-busy="true"' : '')
              : ''}
          </div>`
        : ''}
      ${group.notInstalled && view.chip === null
        ? `<div class="automation-not-on" ${AUTOMATION_NOT_INSTALLED_ATTR}="${e(group.recipe_id)}">
            <span class="automation-dish-dot automation-dish-dot--off" aria-hidden="true"></span>
            <span>${e(NOT_INSTALLED_TEXT)} <a href="${e(serializeShellRoute('packs'))}">Install it from Packs</a> to switch it on.</span>
          </div>`
        : ''}
      ${strays.length > 0 ? `<ul class="automation-list">${strays.map((row) => row.html).join('')}</ul>` : ''}
    </section>`;
  }).join('');
};

/** One run coming up. */
export interface ComingUpEntry {
  readonly id: string;
  readonly at: number;
  /** A recipe's name or a saved prompt's title. */
  readonly recipe_name: string;
  readonly href: string;
  /** A prompt has separate destinations for its saved schedule and its chat. */
  readonly conversationHref?: string;
  /** Its dish's name, when the recipe has more than one. */
  readonly dish_name: string | null;
  /** What it is: "Weekdays at 9:00 AM", "Every 15 minutes". */
  readonly what: string;
}

const comingUpPromptLinks = (entry: ComingUpEntry, conversationHref: string): string => `
  <a href="${e(entry.href)}" data-coming-up-prompt="${e(entry.id)}" aria-label="Schedule details for ${e(entry.recipe_name)}">Schedule details</a>
  <a href="${e(conversationHref)}" data-coming-up-conversation="${e(entry.id)}" aria-label="Open conversation for ${e(entry.recipe_name)}">Open conversation</a>`;

const localDayKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const renderComingUpAgenda = (sorted: readonly ComingUpEntry[], now: number): string => {
  const tomorrow = new Date(now);
  const todayKey = localDayKey(tomorrow);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowKey = localDayKey(tomorrow);
  const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' });
  const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const days = new Map<string, ComingUpEntry[]>();
  for (const entry of sorted) {
    const key = localDayKey(new Date(entry.at));
    const group = days.get(key);
    if (group) group.push(entry);
    else days.set(key, [entry]);
  }
  return `<div class="automation-agenda" ${AUTOMATION_COMING_UP_ATTR}>
    ${Array.from(days, ([key, runs]) => {
      const firstDate = new Date(runs[0]!.at);
      const heading = key === todayKey ? 'Today' : key === tomorrowKey ? 'Tomorrow' : dayLabel.format(firstDate);
      const headingId = `automation-agenda-day-${key}`;
      return `<section class="automation-agenda-day" aria-labelledby="${headingId}">
        <h2 id="${headingId}">${e(heading)}</h2>
        <ol class="automation-agenda-rows" role="list">
          ${runs.map((entry) => {
            const date = new Date(entry.at);
            return `<li>
              <time datetime="${e(date.toISOString())}">${e(clock.format(date))}</time>
              <div class="automation-agenda-entry">
                <p><strong class="automation-coming-up-name">${e(entry.recipe_name)}</strong>${entry.dish_name !== null
                  ? ` <span class="automation-agenda-dish">· ${e(entry.dish_name)}</span>` : ''}</p>
                <span class="automation-coming-up-what">${e(entry.what)}</span>
              </div>
              <div class="automation-agenda-actions">
                ${entry.conversationHref !== undefined ? comingUpPromptLinks(entry, entry.conversationHref)
                  : `<a href="${e(entry.href)}" data-coming-up-recipe="${e(entry.id)}" aria-label="Open recipe for ${e(entry.recipe_name)}">Open recipe</a>`}
              </div>
            </li>`;
          }).join('')}
        </ol>
      </section>`;
    }).join('')}
  </div>`;
};

/** "Coming up": the next runs, soonest first. */
export const renderComingUp = (
  entries: readonly ComingUpEntry[],
  emptyText = 'Nothing is due to run on its own.',
  agendaNow?: number,
): string => {
  const sorted = [...entries].sort((a, b) => a.at - b.at);
  if (sorted.length === 0) {
    return `<p class="automation-section-hint" ${AUTOMATION_COMING_UP_ATTR}>${e(emptyText)}</p>`;
  }
  if (agendaNow !== undefined) return renderComingUpAgenda(sorted, agendaNow);
  return `<ol class="automation-coming-up" ${AUTOMATION_COMING_UP_ATTR}>
    ${sorted.map((entry) => `<li>
      <time datetime="${e(new Date(entry.at).toISOString())}">${e(formatClientDateTime(entry.at, { includeSeconds: false }))}</time>
      ${entry.conversationHref !== undefined ? `<span class="automation-coming-up-prompt"><strong class="automation-coming-up-name">${e(entry.recipe_name)}</strong>
        <span class="automation-coming-up-actions">${comingUpPromptLinks(entry, entry.conversationHref)}</span></span>`
        : `<a class="automation-coming-up-name" href="${e(entry.href)}" data-coming-up-recipe="${e(entry.id)}">${e(entry.recipe_name)}</a>`}${entry.dish_name !== null ? ` · ${e(entry.dish_name)}` : ''}
      <span class="automation-coming-up-what">${e(entry.what)}</span>
    </li>`).join('')}
  </ol>`;
};

/** Styles for the grouped list and "Coming up", beside the page's own. */
export const BY_RECIPE_STYLES = `
.automation-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 14px 0 12px; }
.automation-chip {
  border: 1px solid var(--border); border-radius: 999px; background: var(--surface);
  color: var(--fg); padding: 5px 10px; font: inherit; font-size: 13px; cursor: pointer; min-height: 32px;
}
.automation-chip[aria-pressed="true"] { border-color: var(--accent); background: var(--accent-weak); color: var(--accent); }
.automation-chips-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; margin: 14px 0 12px; }
.automation-chips-row > .automation-chips { margin: 0; }
.automation-chip-count { color: var(--fg-muted); margin-left: 2px; }
/* A finger's height on a phone. ⛔ 32px. */
@media (max-width: 640px) {
  .automation-chip { min-height: 44px; }
}
.automation-recipe { border: 1px solid var(--border); border-radius: var(--wc-radius-lg, 12px); background: var(--surface); padding: 0 14px 6px; margin: 0 0 10px; min-width: 0; }
.automation-recipe-title { margin: 0; font-size: 14px; font-weight: 650; overflow-wrap: anywhere; }
.automation-recipe-title a { color: inherit; text-decoration: none; }
.automation-recipe-title a:hover { text-decoration: underline; }
.automation-recipe-summary { color: var(--fg-muted); font-weight: 400; font-size: 13px; }
.automation-dishes { list-style: none; margin: 0; padding: 0; }
.automation-dish-line {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px;
  padding: 8px 0; border-top: 1px solid var(--border); min-width: 0;
}
.automation-dish-copy { display: grid; gap: 3px; min-width: 0; }
.automation-overview-row-title { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 6px; margin: 0; min-width: 0; font-size: 13px; }
.automation-dish-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); flex: none; }
.automation-dish-dot--off { background: var(--border-strong, var(--border)); }
.automation-dish-dot--failing { background: var(--danger); }
.automation-dish-name { font-weight: 600; font-size: 13px; overflow-wrap: anywhere; }
.automation-dish-main, .automation-dish-status {
  border: 1px solid var(--border); border-radius: 999px; padding: 0 7px; font-size: 11px; color: var(--fg-muted);
}
.automation-dish-status--failing { border-color: var(--danger); color: var(--danger); }
.automation-dish-timing {
  display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: 12px; color: var(--fg-muted); overflow-wrap: anywhere;
}
.automation-dish-reason { margin: 2px 0 0 16px; font-size: 12px; color: var(--danger); }
.automation-dish-rows { margin: 0 0 0 12px; }
.automation-not-on { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; font-size: 13px; color: var(--fg-muted); }
.automation-coming-up { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
.automation-coming-up li { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: baseline; font-size: 13px; padding: 16px 20px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface); }
.automation-coming-up time { font-variant-numeric: tabular-nums; min-width: 11em; }
.automation-coming-up li>a { min-width: 0; overflow-wrap: anywhere; }
.automation-coming-up-prompt { min-width: 0; display: grid; gap: 6px; overflow-wrap: anywhere; }
.automation-coming-up-actions { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.automation-coming-up-actions a { display: inline-flex; align-items: center; min-height: 36px; }
.automation-coming-up-what { color: var(--fg-muted); min-width: 0; overflow-wrap: anywhere; }
.automation-agenda { display: grid; gap: var(--wc-space-lg, 24px); min-width: 0; }
.automation-agenda-day { min-width: 0; }
.automation-agenda-day > h2 { margin: 0 0 8px; font-size: 15px; font-weight: 650; }
.automation-agenda-rows {
  list-style: none; margin: 0; padding: 0; border: 1px solid var(--border);
  border-radius: var(--wc-radius-lg, 12px); background: var(--surface);
}
.automation-agenda-rows > li {
  display: grid; grid-template-columns: 9rem minmax(0, 1fr) minmax(0, 16rem); align-items: center;
  gap: 12px 20px; padding: 10px 16px; min-width: 0; font-size: 13px;
}
.automation-agenda-rows > li + li { border-top: 1px solid var(--border); }
.automation-agenda-rows time { min-width: 0; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.automation-agenda-entry { display: grid; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
.automation-agenda-entry p { margin: 0; }
.automation-agenda-dish { color: var(--fg-muted); }
.automation-agenda-actions { display: flex; flex-wrap: wrap; justify-content: end; gap: 4px 16px; min-width: 0; }
.automation-agenda-actions a { display: inline-flex; align-items: center; min-height: var(--wc-control-h, 40px); overflow-wrap: anywhere; }
@media (max-width: 640px) {
  .automation-coming-up-actions a { min-height: 44px; }
  .automation-recipe { padding-inline: 10px; }
  .automation-dish-rows { margin-left: 0; }
}
${AI_AUTOMATION_LINE_STYLES}`;
