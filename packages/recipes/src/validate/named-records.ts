/** A reference that is empty on every run while no run says so, told with what to write instead:
 *  - one that names a record no recipe reads by name: `{{data.contact.ada@example.com.name}}`, an email, a prepared fact, a
 *    platform's record. The kinds a recipe reads by name, and the engine loads, are `namedRecordKind`'s.
 *  - one with a mistake in it that is no `PLAIN_REF`: `{{step.get-mail.text}}`, `{{step.mails[0].text}}`.
 *  - one with a format Recued does not have, which a run takes for a part of the field's name: `{{step.deal.amount:money}}`.
 *
 *  A warning, not an error: such a recipe ran before, and still does, with nothing in that place. */

import {
  AUDIT_DATA_SUBNAMESPACE, FORMAT_HINTS, RECORDS_ROOT_KINDS, namedRecordKind, parseAnnotationLinkRef, type WrittenRef,
} from '@recued/contracts';
import { ALLOWED_NAMESPACES } from './constants.js';
import type { AddFn } from './helpers.js';

export const REFERENCE_READS_NOTHING = 'reference_reads_nothing';

/** A name the check has always read. `validateReferences` refuses a mistake in one. Any other passed until 2026-12-25, so a
 *  mistake in it is told: recipes with one run. */
export const PLAIN_REF = /^\{\{\s*[a-z_]+\.[a-zA-Z_][a-zA-Z0-9_.]*(?::[a-z]+)?\s*\}\}$/;

/** What a recipe has names for, and whether it keeps nothing between its runs. */
export interface KnownNames { steps: ReadonlySet<string>; settings: ReadonlySet<string>; autoRun: boolean }

const workEntity = (kind: string): string =>
  `a recipe does not read a ${kind} by its id. Read it in a step (core.work-entity.get with kind "${kind}" and its id) and use {{step.<id>.entity}}`;

/** What to write instead, by the reference's first part after `data.`. `named-records-read-something.test.ts` runs each step
 *  named here on the server, but the webhook's, which is how the shipped webhook recipes read their event. */
const INSTEAD: Readonly<Record<string, string>> = {
  contact: 'a recipe does not read a contact by its address. Read it in a step (core.contact.resolve with its email) and use {{step.<id>.contact.name}}',
  mail: 'a recipe does not read an email by its id. Read it in a step (core.mail.get with slug and record_id) and use {{step.<id>.record.hot_fields.subject}}',
  calendar: 'a recipe does not read an appointment by its id. Read it in a step (core.data.calendar.get with slug and source_id) and use {{step.<id>.record.summary}}',
  file: 'a recipe does not read a file by its id. Read it in a step (core.storage.file.get with slug and record_id) and use {{step.<id>.record.hot_fields.filename}}',
  task: workEntity('task'),
  note: workEntity('note'),
  commitment: workEntity('commitment'),
  project: workEntity('project'),
  webhook: 'a recipe does not read a webhook event by its id. The recipe it starts reads it in a step (core.webhook.event.get with event_ref {{context.webhook.event_ref}}) and uses {{step.<id>.payload}}',
  enrichment: 'a recipe does not read a prepared fact by naming it. Read it in a step (core.data.enrichment.list with topic, scope, target_id and limit 1) and use {{step.<id>.entries.0.value}}',
  [AUDIT_DATA_SUBNAMESPACE]: 'no recipe reads the run history. What this recipe\'s last run left is in {{context.recipe.<step id>}}, on manual and scheduled runs',
};

const instead = (ns: string, path: string): string => {
  if (ns === 'shared') {
    return `shared records are kept under data.shared: use {{data.shared${path === '' ? '.<key>' : `.${path}`}}} and save the record under that key`;
  }
  if (ns === 'connection') return 'no recipe reads a connection\'s fields. A step signs in by itself, and which connection it used is in {{context.connections.<name>}}, by its pack\'s name for it';
  if (path === 'shared' || path === 'memory') return `it names no record: use {{data.${path}.<key>}}`;
  if (parseAnnotationLinkRef(path)?.kind === 'rollup') return `only a ${RECORDS_ROOT_KINDS.join(' or a ')} has rollups`;
  const first = path.split('.')[0]!;
  return Object.hasOwn(INSTEAD, first) ? INSTEAD[first]!
    : 'by name a recipe reads only data.shared, data.memory, and a record\'s annotations, links and rollups. Read anything else in a step and use {{step.<id>}}';
};

/** A format Recued does not have, or null. A column may be called that, so this does not say it is empty. */
const unknownFormat = (path: string): string | null => {
  const [, name, format] = /^((?:[\w-]+\.)*[\w-]+):([A-Za-z_]+)$/.exec(path) ?? [];
  return format === undefined ? null : `reads a field called "${name!.split('.').at(-1)}:${format}": Recued has no format "${format}". It has ${[...FORMAT_HINTS].join(', ')}`;
};

/** What is wrong with a reference that names no record, or null. */
const mistake = ({ ns, path, raw }: WrittenRef, { steps, settings, autoRun }: KnownNames): string | null => {
  if (!ALLOWED_NAMESPACES.has(ns)) {
    return /^[a-z_]+$/.test(ns) && path !== '' ? `is never filled in: no name begins with "${ns}". Allowed: ${[...ALLOWED_NAMESPACES].join(', ')}` : null;
  }
  // `item` inside a page's own steps has a grammar of its own (`browser-data.ts`), brackets and all.
  if (ns === 'item' || path === '') return null;
  const dotted = raw.replace(/\[(?:(\d+)|"([^".\]]+)"|'([^'.\]]+)')\]/g, (_all, ...keys: string[]) => `.${keys.slice(0, 3).find(Boolean)}`);
  if (dotted !== raw) return `is always empty: a list's entry and a record's field are named after a dot. Write ${dotted}`;
  if (/\[\s*(?:item|step|config|context|data|meta)\./.test(path)) {
    return 'is always empty: no name is looked up inside another. Put the value on each row in a step first (enrich_by) and name it there';
  }
  if (path.includes('|')) return 'is always empty: nothing is worked out after a "|" here. Do it in a step first (default, to_number) and use {{step.<id>}}';
  const first = path.split('.')[0]!;
  if (ns === 'context' && first === 'recipe' && autoRun) return 'is always empty: nothing is kept between the runs of an auto_run recipe';
  const names = ns === 'step' ? steps : ns === 'config' ? settings : null;
  if (names === null || names.has(first)) return null;
  const meant = first.replace(/\W/g, '_');
  return `is always empty: no ${ns === 'step' ? 'step' : 'setting'} is called "${first}"${names.has(meant) ? `, but one is called "${meant}"` : ''}`;
};

/** One warning for each such place. */
export const validateNamesRead = (refs: readonly WrittenRef[], at: (ref: WrittenRef) => AddFn, known: KnownNames): void => {
  for (const ref of refs) {
    const { ns, path, raw } = ref, plain = PLAIN_REF.test(raw);
    // Errors of their own: the vault, and a pack's records or a connection in a plain name.
    if (ns === 'vault' || (plain && (ns === 'connection' || path.split('.')[0] === 'records'))) continue;
    const record = ns === 'data' || ns === 'shared' || ns === 'connection';
    const told = record && namedRecordKind(ns, path) === null ? `is always empty: ${instead(ns, path)}`
      : (plain ? null : mistake(ref, known)) ?? unknownFormat(path);
    if (told !== null) at(ref)('warn', REFERENCE_READS_NOTHING, '', `${raw} ${told}.`);
  }
};
