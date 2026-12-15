/** D-410 ruling 17, part 4c's second step (2d) — a reviewed dependency update's apply, cancelled at the warning of
 *  what it would let an AI automation's records start (`automation/record-starts-warning.ts`, which throws `aborted`):
 *  nothing was sent, so the review stays as the owner left it (acknowledged, a pending retry still one) and nothing is
 *  said. The panel is `d-346-update-retry-stage.test.ts`'s, on the kitchen fake DOM. */
import { describe, expect, it, vi } from 'vitest';
import { RpcError, type PackUpdateApply, type PackUpdateApplyResult, type PackUpdateView } from '@recued/contracts';

import { createPackUpdatePanel } from '../settings/pack-update-panel.js';
import type { PackUpdateCaller } from '../settings/pack-update-caller.js';
import { FakeEl, allOf, settle } from '../kitchen/__tests__/kitchen-fake-dom.js';

/** The kitchen fake, with the little more this panel touches. */
class PanelEl extends FakeEl {
  tabIndex = 0;
  checked = false;
  querySelector(): null { return null; }
  focus(): void {}
}
const doc = { createElement: (tag: string) => new PanelEl(tag), createTextNode: (text: string) => text } as unknown as Document;

const HASH = 'a'.repeat(64);
const reviewed = (): PackUpdateView => ({
  pack_slug: 'invoice-book', managed: true, revision: 3, installed_version: 1, applied: false,
  candidate: {
    version: 2, name: 'Invoice Book', manifest_hash: HASH, digest: 'd', source: 'bundled', recipes: [],
    packs: [
      { pack_slug: 'ledger', name: 'Ledger', installed_version: 1, version: 2, dependencies: [] },
      { pack_slug: 'invoice-book', name: 'Invoice Book', installed_version: 1, version: 2, dependencies: ['ledger'] },
    ],
  },
  qualification: { review_id: 'review-1', expires_at: Date.now() + 600_000, passed: 2, suites: [] },
});
const applied = (request: PackUpdateApply): PackUpdateApplyResult => ({
  ...reviewed(), applied: true, qualification: null,
  receipt: { request_id: request.request_id, plan_digest: 'd', applied_at: 1,
    packs: [{ pack_slug: 'ledger', version: 2 }, { pack_slug: 'invoice-book', version: 2 }] },
});
const CANCELLED = new RpcError('aborted', 'Nothing was changed.', undefined, 'packs.update.apply');

type Clickable = FakeEl & { onclick?: () => void; disabled?: boolean };
type Checkbox = FakeEl & { checked: boolean; onchange?: () => void };
const applyButton = (root: FakeEl): Clickable | undefined =>
  allOf(root).find((el) => el.attrs.has('data-pack-update-apply')) as Clickable | undefined;
const ack = (root: FakeEl): Checkbox | undefined =>
  allOf(root).find((el) => el.attrs.has('data-pack-update-ack')) as Checkbox | undefined;
const status = (root: FakeEl): FakeEl => allOf(root).find((el) => el.attrs.has('data-pack-update-status'))!;

const mount = async (apply: (request: PackUpdateApply) => Promise<PackUpdateApplyResult>) => {
  const requests: PackUpdateApply[] = [];
  const caller = {
    get: vi.fn(async () => reviewed()),
    apply: vi.fn(async (request: PackUpdateApply) => { requests.push(structuredClone(request)); return apply(request); }),
  } as unknown as PackUpdateCaller;
  const panel = createPackUpdatePanel({
    document: doc, packSlug: 'invoice-book', manifestHash: HASH, source: 'bundled', managed: true, caller,
    changed: () => {},
  });
  await settle();
  return { root: panel.element as unknown as FakeEl, requests, panel };
};

describe('D-410 ruling 17 — a reviewed dependency update cancelled at the warning (2d)', () => {
  it('keeps the review as the owner left it and says nothing; Apply then applies it', async () => {
    let answer: 'cancel' | 'apply' = 'cancel';
    const { root, requests, panel } = await mount(async (request) => {
      if (answer === 'cancel') throw CANCELLED;
      return applied(request);
    });
    const said = status(root).textContent;
    ack(root)!.checked = true;
    ack(root)!.onchange!();
    applyButton(root)!.onclick!();
    await settle();

    expect(requests).toHaveLength(1);
    expect(status(root).textContent).toBe(said);
    expect(status(root).attrs.get('role')).toBe('status');
    expect(ack(root)!.checked).toBe(true);
    expect(applyButton(root)!.textContent).toBe('Apply reviewed dependency update');
    expect(applyButton(root)!.disabled).toBe(false);

    answer = 'apply';
    applyButton(root)!.onclick!();
    await settle();
    expect(requests).toHaveLength(2);
    expect(status(root).textContent).toContain('Dependency update completed.');
    panel.dispose();
  });

  it('keeps a pending retry one: the request that may have gone is the one recovered', async () => {
    const answers: Array<'lost' | 'cancel' | 'apply'> = ['lost', 'cancel', 'apply'];
    const { root, requests, panel } = await mount(async (request) => {
      const next = answers.shift();
      if (next === 'lost') throw new RpcError('timeout', 'The server did not answer in time.');
      if (next === 'cancel') throw CANCELLED;
      return applied(request);
    });
    ack(root)!.checked = true;
    ack(root)!.onchange!();
    applyButton(root)!.onclick!();
    await settle();
    expect(status(root).textContent).toBe('The server did not answer in time.');
    expect(applyButton(root)!.textContent).toBe('Recover dependency update');

    applyButton(root)!.onclick!();
    await settle();
    expect(requests).toHaveLength(2);
    expect(status(root).textContent).not.toBe('Nothing was changed.');
    expect(applyButton(root)!.textContent).toBe('Recover dependency update');

    applyButton(root)!.onclick!();
    await settle();
    expect(requests).toHaveLength(3);
    expect(requests[2]).toEqual(requests[0]);
    expect(requests[1]).toEqual(requests[0]);
    expect(status(root).textContent).toContain('Dependency update completed.');
    panel.dispose();
  });
});
