/** D-430. The permission to disclose saved files is independent of the
 * permission to operate a page. Both the ask and the lookup use this plan. */
import {
  browserActNamesTabs, browserPassKeyHash, isPatternWithinGrantedOrigins, parseBrowserActSteps,
  type BrowserPassOffer, type BrowserPassRow, type StepMeta,
} from '@recued/contracts';
import { standingBrowserPass, useBrowserPass } from './browser-passes.js';
import type { BrowserPassStore } from './storage/browser-pass-store.js';
import type { BrowserFiles, UploadSelection } from './bridges/browser-files.js';

type Permit = NonNullable<StepMeta['browser_upload']>;
interface UploadPlan {
  offer: BrowserPassOffer;
  page: string;
  files: Permit['files'];
}

export const browserUploadPlan = (
  input: unknown, site: BrowserPassOffer | undefined, files: BrowserFiles | undefined,
  mayRead: (ref: string) => boolean,
): UploadPlan | undefined => {
  if (!input || typeof input !== 'object' || site?.key.principal.kind !== 'ai_app' || !files?.uploadSelection) return undefined;
  const { page, steps, target } = input as Record<string, unknown>;
  if (typeof page !== 'string' || !page || /^https?:/i.test(page) || typeof target !== 'string'
    || !isPatternWithinGrantedOrigins(site.key.site + '/*', [target])) return undefined;
  const batch = parseBrowserActSteps(steps, { page });
  // One transfer, optionally followed by observations on the same document.
  // No cross-tab routing, navigation, submit or writes hidden behind this pass.
  if (!batch.ok || browserActNamesTabs(batch.steps) || batch.steps.slice(1).some(s => s.do !== 'read')) return undefined;
  const first = batch.steps[0];
  if (first?.do !== 'upload') return undefined;
  const refs = first.files ?? [first.file!];
  const selected: Array<UploadSelection & { ref: string }> = [];
  try {
    for (const ref of refs) {
      if (!mayRead(ref)) return undefined;
      const item = files.uploadSelection(ref);
      if (!item) return undefined;
      selected.push({ ref, ...item });
    }
  } catch { return undefined; }
  const folder = selected[0]?.folder;
  const shared = folder && selected.every(({ folder: f }) => f?.source === folder.source
    && f.directory === folder.directory && f.revision === folder.revision);
  const offer: BrowserPassOffer = { ...site, key: { ...site.key, upload: shared ? folder : { kind: 'any' } } };
  return { page, offer, files: selected };
};

export const useBrowserUpload = (
  store: BrowserPassStore | undefined,
  plan: UploadPlan,
  refresh: () => UploadPlan | undefined,
  activeJob: () => string | undefined,
): { pass: BrowserPassRow; permit: Permit } | undefined => {
  const { key, job } = plan.offer;
  const any = { ...key, upload: { kind: 'any' as const } };
  const session = job && job.channel_session_id === activeJob() ? job.channel_session_id : undefined;
  const pass = (key.upload?.kind === 'folder' ? useBrowserPass(store, key, undefined) : undefined)
    ?? useBrowserPass(store, any, session);
  if (!pass) return undefined;
  // Carry the exact selection and a live check down this one dispatch. A
  // later grant for the same scope cannot resurrect a revoked admission.
  const permit: Permit = {
    page: plan.page, site: key.site, files: plan.files,
    stillAllowed() {
      const live = pass.kind === 'session' ? activeJob() : undefined;
      if (pass.kind === 'session' && (!live || live !== session)) return false;
      if (standingBrowserPass(store, pass.key, live)?.pass_id !== pass.pass_id) return false;
      const current = refresh();
      if (!current || current.page !== plan.page || current.files.length !== plan.files.length
        || browserPassKeyHash(current.offer.key) !== browserPassKeyHash(key)) return false;
      return current.files.every((file, i) => {
        const before = plan.files[i]!;
        return before.ref === file.ref && before.hash === file.hash && before.filename === file.filename
          && before.mime_type === file.mime_type && before.size === file.size;
      });
    },
  };
  return { pass, permit };
};
