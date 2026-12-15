/** D-261 — an approved run's HTTP or MCP request has its approval checked once more at each write, with
 *  nothing awaited between that check and the request leaving (`PreapprovalIoContext.recheckProvider`).
 *
 *  The service scenarios (`d-261-service.test.ts`, `*_after_check`) drive the real approval through the
 *  connection and MCP paths. These hold the send points themselves: a plain HTTP ingredient's fetch, which
 *  no service scenario reaches, and the fetch every connection request goes through. A refusal there must
 *  pass the transport's network-error mapping unchanged: anything else reads as a write that may have
 *  left ("in doubt"). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IngredientManifest } from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';

import { withConnectionRecoveryFetch } from '../connection-cache-scope.js';
import type { ManifestRegistry } from '../manifest-loader.js';
import { withPreapprovalIo, type PreapprovalIoContext } from '../preapproval-io-context.js';
import { createServerExecutor } from '../server-executor.js';

const unavailable = (): never => { throw new Error('Not part of this request.'); };
const reviewed = (io: Pick<PreapprovalIoContext, 'beforeProvider' | 'recheckProvider'>): PreapprovalIoContext => ({
  prepareDomCommand: unavailable, aiSlot: unavailable, coversAiFileAsk: unavailable, readAiFile: unavailable,
  readHttpFile: unavailable, beforeAiProvider: unavailable, recheckAiProvider: unavailable, markAiProviderEntered: unavailable,
  beforeCliProvider: unavailable, validateProvider: unavailable, coversMailAttachmentAsks: unavailable, validateMail: unavailable,
  readMailAttachment: unavailable, fileAccess: unavailable, beforeMailProvider: unavailable, ...io,
});
const expired = (): never => { throw new IngredientError('preapproval_expired', 'The dispatch window has expired.'); };

const write: IngredientManifest = {
  slug: 'reviewed-http-write', name: 'Reviewed write', description: 'A plain HTTP write.', author: 'recued-core',
  kind: 'http', category: 'action', risk_tier: 'write', input: { url: 'https://api.example.test/items', method: 'POST' }, output: {},
};
const manifests = { get: (slug: string) => (slug === write.slug ? write : undefined) } as unknown as ManifestRegistry;

describe('D-261: each HTTP write rechecks a reviewed approval as it is sent', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it('a plain HTTP ingredient: checked at its handoff, rechecked at the fetch, and the request leaves before a turn queued there', async () => {
    const order: string[] = [];
    globalThis.fetch = vi.fn(async () => { order.push('sent'); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
    const executor = createServerExecutor({ manifests });
    await withPreapprovalIo(reviewed({
      beforeProvider: async () => { order.push('checked'); },
      recheckProvider: () => { order.push('rechecked'); queueMicrotask(() => order.push('a turn later')); },
    }), () => executor(write.slug, { body: { title: 'Reviewed item' } }));
    expect(order).toEqual(['checked', 'rechecked', 'sent', 'a turn later']);
  });

  it('a plain HTTP write refused at the fetch sends nothing, and fails with the refusal, not as a write in doubt', async () => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
    const executor = createServerExecutor({ manifests });
    await expect(withPreapprovalIo(reviewed({ beforeProvider: async () => {}, recheckProvider: expired }),
      () => executor(write.slug, { body: { title: 'Reviewed item' } }))).rejects.toMatchObject({ code: 'preapproval_expired' });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('the connection fetch rechecks a reviewed call before each request, and sends nothing when it refuses', async () => {
    const inner = vi.fn(async () => new Response('{}'));
    const fetchFor = withConnectionRecoveryFetch(inner as unknown as typeof fetch);
    const recheckProvider = vi.fn();
    await withPreapprovalIo(reviewed({ beforeProvider: unavailable, recheckProvider }), async () => {
      await fetchFor('https://api.example.test/a');
      await fetchFor('https://api.example.test/a?page=2');
    });
    expect(recheckProvider).toHaveBeenCalledTimes(2);
    expect(inner).toHaveBeenCalledTimes(2);
    expect(() => withPreapprovalIo(reviewed({ beforeProvider: unavailable, recheckProvider: expired }),
      () => fetchFor('https://api.example.test/b'))).toThrow(expect.objectContaining({ code: 'preapproval_expired' }));
    expect(inner).toHaveBeenCalledTimes(2);
    // Outside a reviewed call there is nothing to recheck.
    await fetchFor('https://api.example.test/c');
    expect(inner).toHaveBeenCalledTimes(3);
  });
});
