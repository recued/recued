import { describeCron, type ServerLlmUsageByWork, type ServerLlmUsageResponse } from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';
import { serializeShellRoute } from '../shell/route.js';

const WORK_LABELS = {
  chat: 'Chat',
  // D-419 — a goal's own turns count with them.
  scheduled_prompt: 'Scheduled prompts and goals',
  recipe: 'Recipe runs',
  housekeeping: 'Housekeeping',
  unattributed: 'Unattributed',
} satisfies Record<keyof ServerLlmUsageByWork['tokens'], string>;

export const renderAiBudgetUsage = (parent: HTMLElement, usage: ServerLlmUsageResponse): void => {
  const doc = parent.ownerDocument;
  const section = doc.createElement('section');
  section.className = 'ai-budget-usage';
  const title = 'What used my AI budget?';
  section.setAttribute('aria-label', title);
  const heading = doc.createElement('h3');
  heading.textContent = title;
  const total = doc.createElement('p');
  const used = usage.server_tokens_today.toLocaleString();
  const limit = usage.server_budget_tokens?.toLocaleString();
  total.textContent = `${limit ? `${used} of ${limit}` : used} tokens used on ${usage.day} (UTC)`;
  section.append(heading, total);
  parent.append(section);

  const work = usage.by_work;
  if (!work) {
    const unavailable = doc.createElement('p');
    unavailable.textContent = 'Usage by work is unavailable on this server.';
    section.append(unavailable);
    return;
  }
  const breakdown = doc.createElement('dl');
  breakdown.setAttribute('aria-label', 'Recorded tokens by work');
  for (const kind of Object.keys(WORK_LABELS) as Array<keyof typeof WORK_LABELS>) {
    const label = doc.createElement('dt');
    label.textContent = WORK_LABELS[kind];
    const count = doc.createElement('dd');
    count.textContent = work.tokens[kind].toLocaleString();
    breakdown.append(label, count);
  }
  section.append(breakdown);
  if (!work.schedules.length) return;

  const schedulesHeading = doc.createElement('h4');
  schedulesHeading.textContent = 'Scheduled recipe usage';
  const ranking = doc.createElement('ol');
  ranking.setAttribute('aria-label', schedulesHeading.textContent);
  for (const row of work.schedules) {
    const item = doc.createElement('li');
    const schedule = row.schedule;
    const label = [row.recipe_name ?? row.recipe_id, schedule?.dish_name].filter(Boolean).join(' · ');
    if (schedule) {
      const link = doc.createElement('a');
      link.href = serializeShellRoute('automation', 'schedules', row.schedule_id);
      const cadence = schedule.run_at !== undefined
        ? `Once · ${formatClientDateTime(schedule.run_at, { includeSeconds: false })}`
        : [describeCron(schedule.cron_expression), schedule.time_zone].filter(Boolean).join(' · ');
      link.textContent = `${label} · ${cadence}`;
      item.append(link);
    } else {
      item.append(`${label} · Schedule settings unavailable`);
    }
    const count = doc.createElement('span');
    count.textContent = ` · ${row.tokens.toLocaleString()} tokens`;
    item.append(count);
    ranking.append(item);
  }
  section.append(schedulesHeading, ranking);
};
