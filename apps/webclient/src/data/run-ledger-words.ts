/** D-410 slice 2 — what a run nobody watched made or changed, in the owner's words, for a record's page and a run's
 *  page (spec §8, §17): "Made by Invoice intake, on a schedule, 3 Nov 2026, 09:00", each linking to the other. One place,
 *  so the two pages say it the same way. */
import type { LedgerRunKind, RunLedgerEntry, RunStartedBy } from '@recued/contracts';
import { formatClientDateTime } from '@recued/ui-shared';

import { serializeChatCasesAddress, serializeShellRoute } from '../shell/route.js';
import { recordsRecordAddress } from './records-navigation.js';

const RUN_KIND_WORDS: Readonly<Record<LedgerRunKind, string>> = {
  schedule: 'on a schedule',
  scheduled_prompt: 'by a scheduled prompt',
  rule: 'by a rule',
  ai_automation: 'by an AI automation',
  goal: 'by a goal',
  webhook: 'by a webhook',
  form: 'by a form',
};

/** "Made by Invoice intake, on a schedule, 3 Nov 2026, 09:00", as a record's page lists it. */
export const ledgerEntryOnRecord = (entry: RunLedgerEntry): string =>
  `${entry.action === 'made' ? 'Made' : 'Changed'} by ${entry.recipe_name ?? entry.recipe_id ?? 'a run'}, `
  + `${RUN_KIND_WORDS[entry.run_kind] ?? 'by a run nobody watched'}, ${formatClientDateTime(entry.at, { invalidText: '' })}`;

/** "Made: invoice inv_3", as a run's page lists it. D-410 slice 4b — a work record by its kind ("task …"). */
export const ledgerEntryOnRun = (entry: RunLedgerEntry): string => {
  const record = entry.record;
  const what = `${record.kind === 'op' ? record.resource : record.entity} ${record.id}`;
  return `${entry.action === 'made' ? 'Made' : 'Changed'}: ${what}`;
};

/** The run's page in Logs. D-410 slice 4b — a work record an AI automation's case made has no run in Logs: its entry
 *  names the case (`RunLedgerEntry.run_id`), so it links to its automation's cases in Chat, where the case is. Only an
 *  automation's own turn stamps a work record; a run's gate stamps Records rows and vendors' records. */
export const ledgerRunHref = (entry: RunLedgerEntry): string =>
  entry.run_kind === 'ai_automation' && entry.record.kind === 'work' && entry.dish_id !== undefined
    ? serializeChatCasesAddress({ automationId: entry.dish_id })
    : serializeShellRoute('logs', entry.run_id);

/** The record's page, when it is one of Recued's own Records, or (D-410 slice 4b) one of its work records: a task,
 *  note, commitment, project or booking on Data, an asset on Yours. A vendor's record has none here. */
export const ledgerRecordHref = (entry: RunLedgerEntry): string | undefined => {
  const record = entry.record;
  if (record.kind === 'records') {
    return recordsRecordAddress({ owner: { publisher: record.publisher, pack_slug: record.pack_slug },
      entity: record.entity, id: record.id });
  }
  if (record.kind !== 'work') return undefined;
  return record.entity === 'asset'
    ? serializeShellRoute('yours', 'asset', record.id)
    : serializeShellRoute('data', record.entity, record.id);
};

/** A link of a run's Why: its words, the page it opens, and what a screen reader says for it when the words alone,
 *  read out of the sentence, would not say which record or automation it opens. */
export interface RunWhyLink {
  readonly text: string;
  readonly href: string;
  readonly label?: string;
}

/** D-410 slice 4b — what started a run, as its Why says it (§17.1, §17.3): "Started by the task “Call Ana back”, which
 *  your AI automation “Front desk” made.", then a link to each: the record's page, and the automation's cases, where
 *  the case that made it is. A record with no title is "a task"; an automation whose dish is gone has no name, and no
 *  link: its cases would open nothing. A record deleted since is said to be, and Data would not open it: a task or a
 *  note links to Recently deleted, where it can be restored, any other kind nowhere. The links follow the sentence, as
 *  the run's other records' "Open it" does. */
export const runStartedByWords = (started: RunStartedBy): { readonly sentence: string; readonly links: readonly RunWhyLink[] } => {
  const record = started.record;
  const kind = record.kind === 'op' ? record.resource : record.entity;
  const { title, automation_name: name } = started;
  const links: RunWhyLink[] = [];
  const href = ledgerRecordHref(started.made);
  if (started.deleted === true) {
    // Recently deleted keeps a task or a note (`DeletedWorkKind`).
    if (record.kind === 'work' && (record.entity === 'task' || record.entity === 'note')) {
      links.push({ text: 'Open Recently deleted', href: serializeShellRoute('data', 'recently-deleted', record.entity, record.id) });
    }
  } else if (href !== undefined) {
    links.push({ text: `Open the ${kind}`, href, ...(title !== undefined ? { label: `Open the ${kind} “${title}”` } : {}) });
  }
  if (name !== undefined) {
    links.push({ text: 'Open the automation’s cases', href: ledgerRunHref(started.made),
      label: `Open the cases of your AI automation “${name}”` });
  }
  return {
    sentence: `Started by ${title !== undefined ? `the ${kind} “${title}”` : `${/^[aeiou]/u.test(kind) ? 'an' : 'a'} ${kind}`}, `
      + `which ${name !== undefined ? `your AI automation “${name}”` : 'an AI automation'} made.`
      + (started.deleted === true ? ` The ${kind} has since been deleted.` : ''),
    links,
  };
};
