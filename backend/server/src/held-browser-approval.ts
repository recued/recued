/** The page and its elements belong to one held call. A ref can name something
 *  else on the next page, and the same text may go into two different fields. */
import {
  heldArgsPreview, summarizeArgsPreview,
  type ApprovalValueLabels, type HeldBrowserStep, type HeldBrowserTarget, type ListedCall, valuesAreCovered,
} from '@recued/contracts';

const pageName = ({ title, site }: { title: string; site: string }) => title ? `“${title}” (${site})` : site;
const elementName = ({ role, label }: { role: string; label: string }) => label ? `${role} “${label}”` : role;
const hiddenTyping = (read: HeldBrowserTarget | HeldBrowserStep | undefined): string | undefined => {
  if (!valuesAreCovered()) return undefined;
  if (read && typeof read === 'object' && 'protected' in read && typeof read.protected === 'boolean') {
    return read.protected ? 'Not shown: the field is for a password, a sign-in code or a card' : undefined;
  }
  return 'Not shown: the field could not be read to tell whether it is for a password';
};

/** The rows and terms of one held action. A click on an unread element needs no label. */
export const heldBrowserValueLabels = (
  target: HeldBrowserTarget | undefined,
  input: unknown,
): ApprovalValueLabels | undefined => {
  if (target === undefined || input === null || typeof input !== 'object') return undefined;
  const args = input as Record<string, unknown>;
  const labels: Record<string, Record<string, string>> = {};
  if (!('unread' in target)) {
    if (typeof args.page === 'string') labels.page = { [args.page]: pageName(target) };
    if (typeof args.ref === 'string') labels.ref = { [args.ref]: elementName(target) };
    if (typeof args.selector === 'string') labels.selector = { [args.selector]: elementName(target) };
  }
  const hidden = hiddenTyping(target);
  if (hidden && typeof args.value === 'string') labels.value = { [args.value]: hidden };
  return Object.keys(labels).length > 0 ? labels : undefined;
};

/** Only for a list. Number the steps so a long first one does not displace the next one's
 *  typing. The Bridge answers by position, including steps it could not read. */
export const listedBrowserSteps = (steps: unknown[], target: HeldBrowserTarget | undefined): Record<string, unknown> => {
  const reads = Array.isArray(target?.steps) && target.steps.length === steps.length ? target.steps : undefined;
  return Object.fromEntries(steps.map((step, index) => {
    const read = reads?.[index];
    const shown = { ...(step as Record<string, unknown>) };
    if (typeof shown.value === 'string') shown.value = hiddenTyping(read) ?? shown.value;
    if (read && typeof read === 'object' && 'role' in read) {
      if (typeof shown.ref === 'string') shown.ref = elementName(read);
      if (typeof shown.selector === 'string') shown.selector = elementName(read);
    }
    if (read?.on && typeof read.on === 'object' && 'site' in read.on && typeof shown.page === 'string') shown.page = pageName(read.on);
    return [index + 1, shown];
  }));
};

/** A display copy, never the call the gate checked or the engine runs. Replace protected typing
 *  BEFORE making either a brief or the fallback line. No typed text is kept as a label key here. */
export const listedBrowserCall = (
  args: Record<string, unknown>,
  target: HeldBrowserTarget | undefined,
  wholeRoom = 0,
): ListedCall => {
  const labels = heldBrowserValueLabels(target, { ...args, value: undefined }) ?? {};
  const hidden = typeof args.value === 'string' ? hiddenTyping(target) : undefined;
  const steps = Array.isArray(args.steps) ? listedBrowserSteps(args.steps, target) : undefined;
  const shown = { ...args, ...(hidden ? { value: hidden } : {}), ...(steps ? { steps } : {}) };
  let preview: ReturnType<typeof heldArgsPreview> = wholeRoom > 0 && JSON.stringify(shown).length <= wholeRoom
    ? { args_preview: shown } : heldArgsPreview(shown, labels);
  // Twenty long steps may not even fit as twenty beginnings. Keep the beginning of
  // the whole sequence then, from the same display copy.
  if (steps && !preview.args_preview && !preview.args_brief) {
    preview = heldArgsPreview({ ...shown, steps: Object.values(steps) }, labels);
  }
  return {
    ...preview, labels, summary: summarizeArgsPreview(preview.args_preview, preview.args_brief, labels),
    ...(hidden ? { per_call: ['value'] } : steps ? { per_call: ['steps'] } : {}),
  };
};
