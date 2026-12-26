import { receptionEndpointDetailAddress, receptionSectionAddress } from './navigation.js';
import type { ReceptionPageShell } from './page-shell.js';

export interface AbusePosition {
  endpointId: string;
  signal: string;
  filters: { signals: string; banned: string };
  expanded: ReadonlySet<string>;
  scrollTop: number;
}

const listHash = receptionSectionAddress('abuse').hash;

// Both routes remount. Keep the source identity in the paired shell only.
// History carries an opaque marker, never a source hash, filter or ban reason.
const visits = new WeakMap<ReceptionPageShell, { key: string; position: AbusePosition }>();

export const currentAbuseVisit = (shell: ReceptionPageShell, view: Window | null | undefined, page: 'list' | 'detail') => {
  const visit = visits.get(shell);
  if (!visit || !view) return;
  const hash = page === 'list' ? listHash : receptionEndpointDetailAddress(visit.position.endpointId).hash;
  if (view.location.hash === hash && view.history.state?.recuedAbuseVisit === visit.key) return visit.position;
};

// The production shell may remount synchronously on popstate, before the hash
// setter returns. Mark the destination after leave guards and before mounting.
export const rememberInvestigation = (shell: ReceptionPageShell, view: Window | null | undefined,
  position: AbusePosition): ((destination: string) => void) | undefined => {
  if (!view || view.location.hash !== listHash) return;
  const key = view.crypto?.randomUUID?.() ?? String(Math.random());
  const mark = () => {
    try {
      view.history.replaceState({ ...view.history.state, recuedAbuseVisit: key }, '');
      return true;
    } catch {
      // Embedded browsers may only support ordinary hash navigation.
      return false;
    }
  };
  if (!mark()) return;
  visits.set(shell, { key, position });
  return destination => {
    if (destination === receptionEndpointDetailAddress(position.endpointId).hash
        && view.location.hash === destination) mark();
  };
};
