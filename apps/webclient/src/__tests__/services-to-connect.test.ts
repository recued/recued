/** What the recipe dialog offers to connect once a recipe is in (`discover/services-to-connect.ts`). */

import { describe, expect, it } from 'vitest';

import type { PackSignInsView } from '../connections/sign-in-grid-controls.js';
import { servicesToConnect } from '../discover/services-to-connect.js';

type SignIn = PackSignInsView['signins'][number];
/** One sign-in, with a row per pack: the pack, its connections, and the packs that follow its list. The server names the
 *  service when it knows which it is. */
const signIn = (
  slot: string,
  rows: Array<[pack: string, cells?: SignIn['rows'][number]['cells'], members?: string[]]>,
  service?: { vendor: string; label: string },
): SignIn => ({
  slot, label: slot, ...service, connections: [],
  rows: rows.map(([pack_slug, cells = {}, members = []]) => ({
    pack_slug, pack_name: pack_slug, cells, members: members.map((slug) => ({ pack_slug: slug, pack_name: slug })),
  })),
});

describe('servicesToConnect', () => {
  it('names each service with no connection once, in the packs\' order, with its form filled in from the pack', () => {
    const signins = [
      signIn('adobe-sign', [['fleet']], { vendor: 'adobe_sign', label: 'Adobe Acrobat Sign' }),
      signIn('close', [['close-notes'], ['close-tasks']], { vendor: 'close', label: 'Close' }),
    ];
    expect(servicesToConnect(['close-tasks', 'fleet', 'close-notes'], signins)).toEqual([
      { name: 'Close', href: '#connections/others/enroll/close/pack/close-tasks/close' },
      { name: 'Adobe Acrobat Sign', href: '#connections/others/enroll/adobe_sign/pack/fleet/adobe-sign' },
    ]);
  });

  it('leaves out a pack that has one, a pack that signs in to nothing, and a pack that isn\'t the recipe\'s', () => {
    const signins = [signIn('stripe', [['stripe', { work: 'default' }], ['billing']])];
    expect(servicesToConnect(['stripe', 'maths'], signins)).toEqual([]);
  });

  it('counts a pack and the ones it brought in or signs in through once', () => {
    const once = [{ name: 'Acme', href: '#connections/others/enroll/acme/pack/tasks/acme' }];
    expect(servicesToConnect(['tasks', 'core'], [signIn('acme', [['core'], ['tasks']])])).toEqual(once);
    expect(servicesToConnect(['tasks', 'core'], [signIn('acme', [['core', {}, ['tasks']]])])).toEqual(once);
  });

  it('goes by the connection\'s name when the server doesn\'t know the service', () => {
    expect(servicesToConnect(['home'], [signIn('home-assistant', [['home']])])).toEqual([
      { name: 'Home Assistant', href: '#connections/others/enroll/home-assistant/pack/home/home-assistant' },
    ]);
  });
});
