/** § 7 third slice — the PII posture summary install / save / Kitchen
 *  surfaces render.
 *
 *  One writer for the copy: every surface (the packs install dialog, the
 *  webclient recipes view, the MCP `recued_saveRecipe` tool result) renders
 *  these lines VERBATIM, so the human's modal and the model's tool result
 *  teach the same thing (the § 8 targeting-guard precedent). Messages name
 *  step ids, input paths, and PII KINDS — never data values: everything in
 *  them comes from the recipe's own structure and the static trace, so the
 *  summary is safe on any channel.
 *
 *  In plain words, for whoever owns the server (2026-12-25; until then "wraps
 *  it in a pii-protect/pii-restore bracket"). Every AI step gets stand-ins for
 *  the contacts and for every address and link in all it reads (`hideInCall`);
 *  a line says what one step hides beside that, or what stays as written of
 *  somebody Recued does not know. Only a setting turned off, and a declaration
 *  that hides nothing, are warnings: the rest is as in Chat. Pure +
 *  deterministic like the applicator itself — same recipe + classifier →
 *  identical summary. */

import {
  piiPlaceText,
  type PiiSourceClassifier,
  type RecipePiiPostureLine,
  type RecipePiiPostureSummary,
} from '@recued/contracts';
import { applyAutoPiiProtection, type AppliedPiiBracket, type AutoPiiResidualOutcome } from './apply-pii.js';
import { validateRecipePii } from './validate-pii.js';

export interface SummarizePiiOptions {
  /** False while the owner's `privacy.auto_pii_protection` is off: nothing is
   *  hidden then, and each such step is a warning. Default true. */
  autoProtection?: boolean;
}

/** `path (kind)` pairs, sorted for determinism (object key order is
 *  insertion order upstream; sorting keeps the line stable across
 *  structurally-equal recipes). */
const fieldList = (fields: Readonly<Record<string, string>>): string =>
  Object.entries(fields)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, kind]) => `${path} (${kind.replace(/\w+_id\b/g, 'id')})`)
    .join(', ');

/** What a step's tags hide, in the owner's terms. An identifier tag hides its field's value; a `content` tag hides who the
 *  server knows and every email in the text (D-316 amendment, 2026-10-05), and what the steps in `told` read as a name. */
const hidesPhrase = (stepId: string, fields: Readonly<Record<string, string>>, told: readonly string[] = []): string => {
  const identifiers = Object.fromEntries(Object.entries(fields).filter(([, kind]) => kind !== 'content'));
  const content = Object.entries(fields).filter(([, kind]) => kind === 'content').map(([path]) => path).sort();
  const parts = [
    ...(Object.keys(identifiers).length > 0 ? [`for ${fieldList(identifiers)}`] : []),
    ...(content.length > 0 ? [`in ${content.join(', ')} for your contacts${told.length > 0
      ? `, every email address, and the names, addresses and numbers that ${told.map((id) => `'${id}'`).join(', ')} read` : ' and every email address'}`] : []),
  ];
  return `Step '${stepId}': its AI gets stand-ins ${parts.join('; and ')}.`;
};

/** What the AI may still read beside that (`AppliedPiiBracket.left`). An id is often digits alone, and no number in a text is
 *  looked for unless it is a phone's. */
const leftPhrase = (left: AppliedPiiBracket['left']): string => {
  const kinds = new Set(left.flatMap((place) => place.kinds));
  const ids = [...kinds].some((k) => k === 'external_id' || k === 'account_id'), others = [...kinds].some((k) => k !== 'content' && k !== 'external_id' && k !== 'account_id');
  return `${others ? ' One that is the name of a field, is cut in two, or has a letter, a digit or a sign such as _ right beside it, stays as it is.' : ''}${ids ? ' An id in a text may stay as it is.' : ''}`;
};

/** Why a step's own tags hide nothing more. */
const STAYS_BECAUSE: Record<AutoPiiResidualOutcome, string> = {
  no_bracketable_source: 'the step also decides by it',
  out_of_reach: 'it is the name of a field, is cut in two, or has a letter, a digit or a sign such as _ right beside it',
  unsupported_position: 'the step is not one of the main steps',
  continuity_reference: 'a later run or step reads the answer as it is',
  self_referential_fail_on: 'the step decides by its own answer whether the run fails',
  self_referential_stop_when: 'the step decides by its own answer whether the run ends',
  declaration_conflict: 'what the step is to hide (llm.pii_fields) is only made while it runs',
  verification_failed: 'hiding it could not be checked',
};

/** Build the posture summary one recipe gets at install / save / Kitchen.
 *  Trusts input like the trace itself — run `parseRecipe` first when the
 *  recipe came from outside. The classifier is injected (the server passes
 *  the canonical one); absent → classification-absent sources read clean,
 *  same as the trace. */
export const summarizeRecipePiiPosture = (
  recipe: unknown,
  classifier?: PiiSourceClassifier,
  options?: SummarizePiiOptions,
): RecipePiiPostureSummary => {
  const autoProtection = options?.autoProtection !== false;
  const validation = validateRecipePii(recipe, classifier);

  const application = autoProtection
    ? applyAutoPiiProtection(recipe, classifier)
    : null;

  const autoProtected: RecipePiiPostureLine[] = [];
  const residual = new Map<string, AutoPiiResidualOutcome>();
  if (application) {
    for (const { step_id, fields } of application.injections) autoProtected.push({ step_id, message: hidesPhrase(step_id, fields) });
    for (const { step_id, sources, told, left } of application.brackets) {
      const fields = Object.fromEntries(sources.flatMap(({ ref, fields: of }) =>
        Object.entries(of).map(([path, kind]) => [[ref.replace(/^step\./, ''), path].filter((part) => part !== '').join('.'), kind])));
      autoProtected.push({ step_id, message: `${hidesPhrase(step_id, fields, told)}${leftPhrase(left)}` });
    }
    for (const { step_id, outcome } of application.residual) residual.set(step_id, outcome);
  }
  const covered = new Set(autoProtected.map(({ step_id }) => step_id));

  const warnings: RecipePiiPostureLine[] = [];
  const infos: RecipePiiPostureLine[] = [];
  let named = covered.size > 0;
  for (const { code, step_id, message } of validation.issues) {
    if (code === 'pii_declaration_ineffective' || code === 'pii_declaration_names_content') {
      warnings.push({ step_id, message });
      continue;
    }
    named = true;
    if (code === 'pii_untraced' && autoProtection) {
      infos.push({ step_id, message: `Step '${step_id}': Recued could not follow all that its AI reads, so somebody who is not among your contacts may be named in it.` });
    }
    // A covered step has its own line, and a text is looked through everywhere.
    if (covered.has(step_id) || code !== 'pii_reaches_llm') continue;
    // What its AI reads as written. An address and a link are hidden whoever has them, and a text is looked through.
    const stays = fieldList(Object.fromEntries(validation.trace.findings
      .flatMap((f) => (f.step_id === step_id && f.verdict === 'pii_reaches_llm' ? f.uncovered : []))
      .map(({ input_key, path, kinds }) => [
        [input_key, piiPlaceText(path)].filter((part) => part !== '').join('.'),
        [...kinds].filter((kind) => kind !== 'content' && !(autoProtection && (kind === 'email' || kind === 'url'))).join(', '),
      ]).filter(([, kinds]) => kinds !== '')));
    if (stays === '') continue;
    if (!autoProtection) warnings.push({ step_id, message: `Step '${step_id}': its AI gets ${stays} as written.` });
    else {
      const why = residual.get(step_id);
      infos.push({ step_id, message: `Step '${step_id}': of somebody who is not among your contacts, its AI gets ${stays} as written${why === undefined ? '' : `, because ${STAYS_BECAUSE[why]}`}.` });
    }
  }

  const headline = !named ? ''
    : autoProtection ? 'Its AI gets stand-ins for your contacts and for every email address and link. You see the real ones.'
      : 'Its AI gets names, addresses and numbers as they are: hiding them is turned off in Settings.';

  return { headline, auto_protected: autoProtected, warnings, infos };
};
