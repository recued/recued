import { describe, expect, it, vi } from 'vitest';
import type { BridgeDispatcher } from '../dispatcher.js';
import { createBridgeDomAdapter } from '../dom-adapter.js';
import { BROWSER_IMAGE_LINE_SLUG, locateOcrLine, readImageLineRequest, type PreparedImageLine } from '../browser-image-line.js';
import { KERNEL_MANIFESTS } from '../../kernel-manifests.js';

const page = 'bridge:fixture:42:source';
const url = 'http://127.0.0.1:51000/archive';
const parts = [{ id: 'digits', description: 'Large displayed digits' }, { id: 'mark', description: 'Small raised mark next to the digits' }];

describe('read a line in a captured browser image', () => {
  it('uses one PNG from the exact document and sends only the crop to the model', async () => {
    const { read, dispatch, prepare, model } = setup();
    await expect(read()).resolves.toMatchObject({ page, url, status: 'observed', region: { x: 100, y: 30, width: 80, height: 20 },
      capture_sha256: 'capture-hash', crop_sha256: 'crop-hash', parts: [
        { id: 'digits', seen: true, text: '42', status: 'readable' },
        { id: 'mark', seen: true, visible_shape: 'partial curve', text: null, status: 'unreadable' },
      ] });
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ action: 'screenshot_page', args: { page, ref: 'e1', format: 'png' } });
    expect(prepare).toHaveBeenCalledWith({ mime_type: 'image/png', data: 'Y2FwdHVyZQ==', width: 320, height: 180 }, 'Premium', undefined);
    expect(model).toHaveBeenCalledWith(expect.objectContaining({ slug: 'core-ai-prompt', input: expect.objectContaining({
      'llm.content_parts': [{ type: 'image', source: { kind: 'base64', media_type: 'image/png', data: 'Y3JvcA==' } }],
    }) }));
  });

  it('returns ambiguous OCR without a model call and refuses a mismatched document before OCR', async () => {
    const multiple = setup({ status: 'ambiguous', count: 2, capture_sha256: 'capture-hash' });
    await expect(multiple.read()).resolves.toMatchObject({ page, url, status: 'ambiguous', matches: 2 });
    expect(multiple.model).not.toHaveBeenCalled();
    const stale = setup(undefined, 'bridge:fixture:42:replacement');
    await expect(stale.read()).rejects.toThrow('did not confirm the requested document');
    expect(stale.prepare).not.toHaveBeenCalled();
  });

  it('does not send another image if the screenshot permission is missing', async () => {
    const { read, dispatch, prepare, model } = setup();
    dispatch.mockResolvedValueOnce({ kind: 'completed', bridge_client_token_id: 'fixture', attempts: 1,
      result: { command_id: 'test', duration_ms: 1, bridge_version: '0.0.16', status: 'error', idempotency_key_seen: false,
        error: { code: 'capacity_gap_permission_missing', message: 'Allow screenshots in the Browser Bridge.' } } });
    await expect(read()).rejects.toThrow('Allow screenshots');
    expect(prepare).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it('rejects duplicate part IDs and pads a unique OCR line without crossing neighboring lines', () => {
    expect(readImageLineRequest({ find: 'Premium', parts: [parts[0], parts[0]] })).toBeUndefined();
    const top = 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext';
    const media = '1\t1\t0\t0\t0\t0\t0\t0\t320\t180\t-1\t';
    const first = '5\t1\t1\t1\t1\t1\t50\t10\t90\t25\t92\tRegular';
    const current = '5\t1\t1\t1\t2\t1\t50\t40\t90\t30\t98\tPremium';
    const next = '5\t1\t1\t1\t3\t1\t50\t75\t90\t20\t93\tFuel';
    const tsv = [top, media, first, current, next].join('\n');
    expect(locateOcrLine(tsv, 'premium', 320, 180)).toEqual({
      status: 'located', region: { x: 27, y: 35, width: 136, height: 40 },
    });
    expect(locateOcrLine(tsv, 'premium', 320, 179)).toBeUndefined();
  });
});

function setup(prepared: PreparedImageLine = { status: 'located', region: { x: 100, y: 30, width: 80, height: 20 },
  capture_sha256: 'capture-hash', crop_sha256: 'crop-hash', png: 'Y3JvcA==' }, answeredPage = page) {
  const dispatch = vi.fn<BridgeDispatcher['dispatch']>(async () => ({ kind: 'completed', bridge_client_token_id: 'fixture', attempts: 1,
    result: { command_id: 'test', duration_ms: 1, bridge_version: '0.0.16', status: 'ok', idempotency_key_seen: false,
      outputs: { page: answeredPage, url, image: 'Y2FwdHVyZQ==', mime_type: 'image/png', width: 320, height: 180 } } }));
  const dispatcher: BridgeDispatcher = { dispatch, cancel: async () => ({ ok: true }), canResolve: () => false };
  const prepare = vi.fn(async () => prepared);
  const model = vi.fn(async () => ({
    digits: { seen: true, visible_shape: 'two digits', alternative: null, value: '42' },
    mark: { seen: true, visible_shape: 'partial curve', alternative: 'part of a larger character', value: ')' },
  }));
  const manifests = { get: (slug: string) => KERNEL_MANIFESTS.find(manifest => manifest.slug === slug) ?? null };
  const adapter = createBridgeDomAdapter({ getDispatcher: () => dispatcher, manifests, prepareImageLine: prepare, askModel: model });
  const read = () => adapter({ slug: BROWSER_IMAGE_LINE_SLUG, risk_tier: 'read',
    output: manifests.get(BROWSER_IMAGE_LINE_SLUG)!.output, input: { target: '*://*/*', page, ref: 'e1', find: 'Premium', parts } });
  return { read, dispatch, prepare, model };
}
