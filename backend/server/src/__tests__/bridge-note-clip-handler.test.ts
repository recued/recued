import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeBridgeNoteClipHandlers } from '../bridge-note-clip-handler.js';
import type { WsClient } from '../ws-server.js';

const client = (client_kind: WsClient['client_kind'], { owner, token = 'paired', paired = true }: {
  owner?: string;
  token?: string;
  paired?: boolean;
} = {}) => ({
  ws: null,
  realm: 'connection-' + client_kind,
  instance_id: null,
  token_instance_id: paired ? 'instance-' + client_kind : null,
  display_name: 'Test client',
  connected_at: 0,
  user_id: owner,
  client_kind,
  client_token_id: token || undefined,
} satisfies WsClient);

const passage = {
  text: 'The warranty covers the first two years.\nKeep proof of purchase.',
  title: 'Warranty terms',
  url: 'https://operator:secret@supplier.example/warranty?access=secret#token',
};

const setup = () => {
  const { handlers } = makeBridgeNoteClipHandlers();
  return { stage: handlers['bridge.noteClip.stage'], take: handlers['bridge.noteClip.take'] };
};

afterEach(() => vi.useRealTimers());

describe('Browser selection handoff', () => {
  it('lets a paired webclient of the same owner take a sanitized passage exactly once', async () => {
    const { stage, take } = setup();
    const { id } = await stage(passage, client('bridge'));
    await expect(take({ id }, client('webclient', { owner: 'another-owner' }))).rejects.toMatchObject({ code: 'not_found' });
    await expect(take({ id }, client('bridge'))).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(take({ id }, client('webclient', { token: '' }))).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(take({ id }, client('webclient', { paired: false }))).rejects.toMatchObject({ code: 'unauthorized' });
    const [winner, replay] = await Promise.allSettled([take({ id }, client('webclient')), take({ id }, client('webclient'))]);
    expect(winner).toEqual({ status: 'fulfilled', value: { clip: { ...passage, url: 'https://supplier.example/warranty' } } });
    expect(replay).toMatchObject({ status: 'rejected', reason: { code: 'not_found' } });
  });

  it('refuses clips without a paired Bridge, oversized text, and non-web addresses', async () => {
    const { stage } = setup();
    await expect(stage(passage, client('webclient'))).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(stage({ ...passage, text: 'x'.repeat(4_001) }, client('bridge'))).rejects.toMatchObject({ code: 'invalid_argument' });
    await expect(stage({ ...passage, url: 'file:///private.txt' }, client('bridge'))).rejects.toMatchObject({ code: 'invalid_argument' });
  });

  it('expires an unopened handoff', async () => {
    vi.useFakeTimers();
    const { stage, take } = setup();
    const { id } = await stage(passage, client('bridge'));
    await vi.advanceTimersByTimeAsync(5 * 60 * 1_000);
    await expect(take({ id }, client('webclient'))).rejects.toMatchObject({ code: 'not_found' });
  });
});
