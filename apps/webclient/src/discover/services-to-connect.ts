/** A service that a recipe's packs sign in to and that has no connection yet: the recipe can't run until it has one. */

import { signInLabel } from '@recued/contracts';

import type { PackSignInsView } from '../connections/sign-in-grid-controls.js';
import { connectionsEnrollAddress } from '../connections/connections-navigation.js';
import { connectionNeedsFromSignIns } from '../settings/connections-readiness-controls.js';

export interface ServiceToConnect {
  readonly name: string;
  /** Its form in Connections, filled in from the pack. */
  readonly href: string;
}

/** Of `packs`, all installed, in their order: one per sign-in, however many of them use it, since one connection serves them
 *  all. The server doesn't know the service of every pack (one from another publisher, or from the marketplace before
 *  2026-12-24): there the connection's own name says it. */
export const servicesToConnect = (packs: readonly string[], signins: PackSignInsView['signins']): ServiceToConnect[] => {
  const needs = connectionNeedsFromSignIns(signins, []);
  const services = new Map<string, ServiceToConnect>();
  for (const slug of packs) {
    for (const { slot, label, vendor } of signins) {
      if (services.has(slot) || needs.get(slug)?.unset.includes(slot) !== true) continue;
      services.set(slot, {
        name: vendor === undefined ? signInLabel(slot, slot, []) : label,
        href: connectionsEnrollAddress(vendor ?? slot, { slug, slot }).hash,
      });
    }
  }
  return [...services.values()];
};
