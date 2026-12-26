/** Terminal row templates for malformed or empty section data.
 *
 *  Renderers call these when the input fails their shape contract
 *  (e.g. a table block with no columns, or a summary block with a
 *  non-object data value). The output never throws — every
 *  ill-formed block shows up as a readable failure row. */

import { e } from './escape.js';
import { renderBlockLabel } from './label.js';

/** What a person could have acted on is named, so a page never loses it silently. True for a step that was skipped as well. */
const NOT_HERE: Readonly<Record<string, string>> = {
  button: 'no button', link_button: 'no link', copyable: 'nothing to copy', file_artifact: 'no file', 'file preview': 'no file',
};
export const renderBlockEmpty = (kind: string, label?: string): string =>
  `<div class="block block-empty">${renderBlockLabel(label)}${NOT_HERE[kind] === undefined ? 'Nothing here yet.' : `There is ${NOT_HERE[kind]} here.`}</div>`;

/** A collection that came back EMPTY — which is not the same as a block that could not
 *  be drawn.
 *
 *  ⛔⛔ D-282 B3 — `renderBlockEmpty` served both, so a table with no ROWS and a table
 *  with no COLUMNS produced the identical sentence, "No table data." One is a first-run
 *  moment for a business app; the other is a broken block. A reader cannot tell them
 *  apart, and neither can the author debugging it.
 *
 *  ⚠ IT DOES NOT PLURALISE THE ENTITY. `building` → "buildings" is easy and
 *  `company` → "companys", `person` → "persons" are wrong, and the entity keys are the
 *  pack author's, not a vocabulary this file controls. "records" is the plural instead,
 *  which is grammatical after any noun. */
export const renderEmptyCollection = (entity?: string, label?: string, listNote?: string): string => {
  const human = entity === undefined || entity.trim() === ''
    ? undefined
    : entity.replace(/[._]/g, ' ').trim();
  return `<div class="block block-empty">${renderBlockLabel(label, listNote)}${
    human === undefined ? 'Nothing here yet.' : `No ${e(human)} records yet.`
  }</div>`;
};

export const renderBlockError = (kind: string, msg: string): string =>
  `<div class="block block-error">${e(kind)}: ${e(msg)}</div>`;
