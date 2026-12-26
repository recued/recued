/** The install Access step lists a recipe under the tier that actually grants
 *  it — the seed's rule (`recipe-grant-seed.ts`: offered, and `installAccessCovers`).
 *
 *  ⛔ Live drive, 2026-10-07: the Calendar Invites pack's Access step offered
 *  only "Read only — Look at things only", with all four recipes under it,
 *  three of which create bookings, events and commitments. None is chat-exposed,
 *  so the install writes all four closed at every tier: no tier grants them. */

import { describe, expect, it } from 'vitest';

import {
  INSTALL_ACCESS_TIERS,
  installAccessCovers,
  installAccessFor,
  installAccessOptions,
  installGrantableOps,
  installRecipeRiskFromPreview,
  isRecipeSwitchDecision,
  recipeOnAfterInstall,
  recipesOnAfterInstall,
  type BulkPackManifest,
} from '../index.js';

const manifest = {
  manifest_version: 1,
  slug: 'calendar-invites',
  publisher: 'recued-core',
  name: 'Calendar Invites',
  description: 'test',
  version: 1,
  recipes: [
    { slug: 'track-booking-from-invite', version: 1 },
    { slug: 'notify-invite-answers-and-cancellations', version: 1 },
  ],
  requires: ['install_bulk_pack'],
  tags: [],
} as BulkPackManifest;

const listed = (recipe_id: string, top_risk: 'read' | 'write' | null) => ({ recipe_id, top_risk });

describe('installRecipeRiskFromPreview + installGrantableOps', () => {
  it('a recipe the resolved preview does not list is closed, so no tier lists it', () => {
    const risk = installRecipeRiskFromPreview({ resolved: true, will_enable: [] });
    expect(installGrantableOps(manifest, risk)).toEqual([]);
    // Nothing to grant ⇒ no Access step at all.
    expect(installAccessOptions(installGrantableOps(manifest, risk))).toEqual([]);
  });

  it('a listed recipe sits at its own tier', () => {
    const risk = installRecipeRiskFromPreview({
      resolved: true,
      will_enable: [listed('track-booking-from-invite', 'write')],
    });
    expect(installGrantableOps(manifest, risk)).toEqual([
      { id: 'recued-core/track-booking-from-invite', risk: 'write' },
    ]);
    expect(installAccessOptions(installGrantableOps(manifest, risk))).toEqual(['read', 'write']);
  });

  it('an underivable tier is listed where the seed grants it — Full access', () => {
    const risk = installRecipeRiskFromPreview({
      resolved: true,
      will_enable: [listed('track-booking-from-invite', null)],
    });
    expect(installGrantableOps(manifest, risk)).toEqual([
      { id: 'recued-core/track-booking-from-invite', risk: 'destructive' },
    ]);
    expect(installAccessOptions(installGrantableOps(manifest, risk))).toContain('all');
  });

  it('without a resolved preview every recipe is read, as before', () => {
    for (const preview of [undefined, { resolved: false, will_enable: [] }]) {
      const risk = installRecipeRiskFromPreview(preview);
      expect(risk).toBeUndefined();
      expect(installGrantableOps(manifest, risk).map((op) => op.risk)).toEqual(['read', 'read']);
    }
  });
});

/** D-247 D15.1 — one rule for the sheet that lists the recipes a level turns on and the install that turns them on. */
describe('what an Access level covers', () => {
  const risks = ['read', 'write', 'admin', 'destructive', null] as const;

  it('reading at "Read only", changes too at "Read + write", the rest and the unknown only at "Full access"', () => {
    expect(INSTALL_ACCESS_TIERS.map((access) => risks.filter((risk) => installAccessCovers(access, risk)))).toEqual([
      ['read'], ['read', 'write'], ['read', 'write', 'admin', 'destructive', null],
    ]);
    expect(risks.map(installAccessFor)).toEqual(['read', 'write', 'all', 'all', 'all']);
  });

  it('says what the owner\'s own AI will have, leaving a switch that stays as it is', () => {
    const at = (owner_switch?: { on: boolean; stays?: 'set' | 'other_pack' }) => (['none', ...INSTALL_ACCESS_TIERS] as const)
      .filter((access) => recipeOnAfterInstall({ top_risk: 'write', ...(owner_switch ? { owner_switch } : {}) }, access));
    expect(at()).toEqual(['write', 'all']);
    expect(at({ on: true })).toEqual(['write', 'all']);
    expect(at({ on: false })).toEqual(['write', 'all']);
    expect(at({ on: true, stays: 'other_pack' })).toEqual(['none', 'read', 'write', 'all']);
    expect(at({ on: false, stays: 'set' })).toEqual([]);
  });

  it('over a pack and the ones it brings in, a recipe that comes in several is on when any of them turns it on', () => {
    const look = { recipe_id: 'look', top_risk: 'read' }, sort = { recipe_id: 'sort', top_risk: 'write' }, send = { recipe_id: 'send', top_risk: 'write' };
    const off = { recipe_id: 'purge', top_risk: 'read', owner_switch: { on: false, stays: 'set' } };
    const on = (own: 'none' | 'read' | 'write', theirs: 'none' | 'read' | 'write') => [...recipesOnAfterInstall([
      { access: own, recipes: [look, sort, off] }, { access: theirs, recipes: [sort, send, off] }] as never)].sort();
    expect(on('read', 'read')).toEqual(['look']);
    expect(on('write', 'read')).toEqual(['look', 'sort']);
    expect(on('read', 'write')).toEqual(['look', 'send', 'sort']);
    expect(on('none', 'none')).toEqual([]);
  });

  it('knows what decided a switch: the owner\'s hand, or the level of each pack that includes the recipe', () => {
    expect(['hand', { a: 'read' }, { a: 'none', b: 'all' }, {}].map(isRecipeSwitchDecision)).toEqual([true, true, true, true]);
    expect(['read', 'none', '', null, undefined, 1, ['read'], { a: 'most' }, { a: 'hand' }, { a: { b: 'read' } }].filter(isRecipeSwitchDecision)).toEqual([]);
  });
});
