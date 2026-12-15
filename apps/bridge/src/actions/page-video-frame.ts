import {
  BRIDGE_SCREENSHOT_MAX_BASE64, BRIDGE_SCREENSHOT_MAX_EDGE, isBridgeVideoFrame, isPatternWithinGrantedOrigins, type BridgeVideoFrame,
} from '@recued/contracts';
import type { ActionExecutorOutcome } from '../queue/dispatcher.js';
import { SCREENSHOTS_OFF, type PageCaptureChrome } from './page-capture.js';
import { formatPageHandle, PAGE_CHANGED, PAGE_GONE, type PageInspectScope } from './page-inspect.js';
import { seekPageMedia } from './page-media.js';
import { pageIdentity } from './page-tabs.js';

/** Runs inside the observed document. Chrome enforces the canvas's origin-clean state. */
export const encodeVideoFrame = (scope: PageInspectScope, expectedUrl: string, png: boolean, maxEdge: number,
  maxBase64: number, prepareOcr = false, sample?: BridgeVideoFrame | null, currentFrame = false) => {
  if (location.href !== expectedUrl || document.documentElement.hasAttribute('data-recued-owner-surface')) return { stale: true };
  const playable = (element: Element): element is HTMLVideoElement => {
    if (!(element instanceof HTMLVideoElement) || !element.isConnected || element.ownerDocument !== document
      || !element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) return false;
    for (let node: Element | null = element; node; node = node.assignedSlot ?? node.parentElement ?? (node.getRootNode() as ShadowRoot).host ?? null) {
      if (node.matches('[aria-hidden="true"], [inert]')) return false;
    }
    return true;
  };
  let videos: HTMLVideoElement[];
  if (scope.ref != null) {
    const ref = (globalThis as typeof globalThis & { recuedPageRefs?: { byRef: Map<string, Element> } }).recuedPageRefs?.byRef.get(scope.ref);
    if (!ref?.isConnected) return { stale: true };
    videos = playable(ref) ? [ref] : [];
  } else if (scope.selector != null) {
    try { videos = Array.from(document.querySelectorAll(scope.selector)).filter(playable); }
    catch { return { unavailable: 'The video selector is not valid CSS.' }; }
  } else {
    return { unavailable: 'Name one observed video element by ref or selector.' };
  }
  const [video, another] = videos;
  if (!video || another) return { unavailable: 'Choose exactly one visible native video element.' };
  const source = video.currentSrc;
  const time = video.currentTime;
  if ((!currentFrame && !video.paused) || video.seeking || video.readyState < video.HAVE_CURRENT_DATA || video.error
    || !video.videoWidth || !video.videoHeight || !Number.isFinite(time) || time < 0) {
    return { unavailable: currentFrame ? 'Wait for a decoded frame at the current playhead.'
      : 'Pause the video and wait for a decoded frame at the requested position.' };
  }
  if (!source || source.length > 8192 || video.mediaKeys || new URL(source).origin !== location.origin) {
    return { unavailable: 'A decoded frame is available for unprotected video from this document’s origin.' };
  }
  if (sample && (source !== sample.source_url || Math.abs(time - sample.time_seconds) > 0.01)) {
    return { unavailable: 'The video source or sampled time changed before capture.' };
  }

  const media = video;
  const scale = Math.min(currentFrame && prepareOcr ? 2 : 1, maxEdge / Math.max(media.videoWidth, media.videoHeight));
  const mime_type = png ? 'image/png' : 'image/jpeg';
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(media.videoWidth * scale));
  canvas.height = Math.max(1, Math.floor(media.videoHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) return { unavailable: 'Chrome could not prepare a canvas for this frame.' };
  const prepareRegions = (frame: HTMLCanvasElement, drawing: CanvasRenderingContext2D) => {
    const { width, height } = frame;
    const pixels = drawing.getImageData(0, 0, width, height).data;
    const light = new Uint8Array(width * height);
    for (let i = 0; i < light.length; i += 1) {
      const p = i * 4;
      light[i] = 299 * pixels[p]! + 587 * pixels[p + 1]! + 114 * pixels[p + 2]! > 160_000 ? 1 : 0;
    }
    // Bright connected panels are candidate backgrounds for dark text. Keep
    // their source pixels, including the characters inside the panel.
    const queue = new Uint32Array(light.length);
    const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (let start = 0; start < light.length; start += 1) {
      if (!light[start]) continue;
      let left = width;
      let right = 0;
      let top = height;
      let bottom = 0;
      let tail = 0;
      const push = (position: number) => {
        if (!light[position]) return;
        light[position] = 0;
        queue[tail++] = position;
      };
      push(start);
      for (let head = 0; head < tail; head += 1) {
        const at = queue[head]!;
        const x = at % width;
        const y = Math.floor(at / width);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        if (x > 0) push(at - 1);
        if (x + 1 < width) push(at + 1);
        if (y > 0) push(at - width);
        if (y + 1 < height) push(at + width);
      }
      const w = right - left + 1;
      const h = bottom - top + 1;
      if (w >= width * 0.07 && h >= height * 0.06 && w * h >= width * height * 0.02 && tail >= w * h * 0.4) {
        boxes.push({ x: left, y: top, w, h });
      }
      // Keep the original frame when the filter cannot produce a useful sheet.
      if (boxes.length > 16) return { image: frame, regions: 0 };
    }
    if (!boxes.length) return { image: frame, regions: 0 };
    boxes.sort((a, b) => a.y - b.y || a.x - b.x);
    const padding = 12;
    const innerWidth = Math.max(...boxes.map(box => box.w));
    const innerHeight = boxes.reduce((total, box) => total + box.h, 0);
    const fit = Math.min(2, (maxEdge - padding * 2) / innerWidth, (maxEdge - (boxes.length + 1) * padding) / innerHeight);
    const sheet = document.createElement('canvas');
    sheet.width = Math.ceil(innerWidth * fit + padding * 2);
    sheet.height = Math.ceil(innerHeight * fit + (boxes.length + 1) * padding);
    const paper = sheet.getContext('2d');
    if (!paper) return { image: frame, regions: 0 };
    paper.fillStyle = 'white';
    paper.fillRect(0, 0, sheet.width, sheet.height);
    paper.filter = 'grayscale(1)';
    paper.imageSmoothingQuality = 'high';
    let y = padding;
    for (const box of boxes) {
      paper.drawImage(frame, box.x, box.y, box.w, box.h, padding, y, box.w * fit, box.h * fit);
      y += box.h * fit + padding;
    }
    return { image: sheet, regions: boxes.length };
  };
  const prefix = 'data:' + mime_type + ';base64,';
  try {
    context.imageSmoothingEnabled = scale <= 1;
    const playbackState = media.ended ? 'ended' : media.paused ? 'paused'
      : media.readyState < media.HAVE_FUTURE_DATA ? 'buffering' : 'playing';
    context.drawImage(media, 0, 0, canvas.width, canvas.height);
    for (const factor of [1, 0.75, 0.5, 0.25]) {
      let frame = canvas;
      let drawing = context;
      if (factor < 1) {
        frame = document.createElement('canvas');
        frame.width = Math.max(1, Math.floor(canvas.width * factor));
        frame.height = Math.max(1, Math.floor(canvas.height * factor));
        const resized = frame.getContext('2d');
        if (!resized) continue;
        drawing = resized;
        drawing.drawImage(canvas, 0, 0, frame.width, frame.height);
      }
      const prepared = prepareOcr ? prepareRegions(frame, drawing) : { image: frame, regions: 0 };
      const encoded = prepared.image.toDataURL(mime_type, 0.92);
      if (encoded.startsWith(prefix) && encoded.length > prefix.length && encoded.length - prefix.length <= maxBase64) {
        if (location.href !== expectedUrl || !media.isConnected || media.currentSrc !== source
          || (!currentFrame && (!media.paused || media.currentTime !== time))
          || media.seeking || media.readyState < media.HAVE_CURRENT_DATA) return { stale: true };
        return { outputs: { url: expectedUrl, title: document.title.slice(0, 200), image: encoded.slice(prefix.length),
          mime_type, width: prepared.image.width, height: prepared.image.height,
          video_frame: { source_url: source, time_seconds: time }, ...(prepareOcr ? { ocr_regions: prepared.regions } : {}),
          ...(currentFrame ? { current_frame: true as const, playback_state: playbackState } : {}) } };
      }
    }
  } catch {
    return { unavailable: 'Chrome could not read the decoded pixels of this video.' };
  }
  return { unavailable: 'Chrome could not encode this frame within the image limit.' };
};

type FrameRequest = {
  page: { tab_id: number; document_id: string };
  scope: PageInspectScope;
  pattern: string;
  blocked: (url: string) => boolean;
  format?: 'png';
  prepareOcr?: boolean;
  sample?: BridgeVideoFrame;
  currentFrame?: true;
  cancel: { readonly signalled: boolean };
};

export async function captureVideoFrame(chrome: PageCaptureChrome, request: FrameRequest): Promise<ActionExecutorOutcome> {
  const { page, scope, cancel, sample } = request;
  const cancelled = (): ActionExecutorOutcome => ({ status: 'cancelled',
    error: { code: 'unknown', message: 'bridge: cooperative cancel observed mid-execution' } });
  if (cancel.signalled) return cancelled();
  const allowed = await chrome.screenshotsAllowed().catch(() => false);
  if (cancel.signalled) return cancelled();
  if (!allowed) return { status: 'error', error: { code: 'capacity_gap_permission_missing', message: SCREENSHOTS_OFF } };
  const identity = await chrome.executeInDocument(page, pageIdentity, []).catch(() => null);
  if (cancel.signalled) return cancelled();
  if (!identity || identity.document_id !== page.document_id) {
    return { status: 'error', error: { code: 'selector_not_found', message: PAGE_GONE } };
  }
  const url = identity.result && typeof identity.result === 'object' && 'url' in identity.result ? identity.result.url : undefined;
  if (typeof url !== 'string' || request.blocked(url) || !isPatternWithinGrantedOrigins(url, [request.pattern])) {
    return { status: 'error', error: { code: 'tab_navigation_blocked', message: 'The video document is outside the permitted page scope.' } };
  }
  if (sample) {
    const seek = await chrome.executeInDocument(page, seekPageMedia,
      [scope.selector ?? '', sample.time_seconds, url, scope.ref ?? null, sample.source_url]).catch(() => null);
    if (cancel.signalled) return cancelled();
    const reply = seek?.result as Awaited<ReturnType<typeof seekPageMedia>> | undefined;
    if (!seek || seek.document_id !== page.document_id || !reply || 'uncertain' in reply) {
      return { status: 'error', error: { code: 'delivery_uncertain', message: 'The browser could not confirm the requested frame seek.' } };
    }
    if (!('outputs' in reply) || reply.outputs.paused !== true || typeof reply.outputs.seeked_to !== 'number'
      || Math.abs(reply.outputs.seeked_to - sample.time_seconds) > 0.01) {
      return { status: 'error', error: { code: 'value_not_applied',
        message: 'not_applied' in reply && typeof reply.not_applied === 'string' ? reply.not_applied
          : 'The paused media could not be sampled at the requested position.' } };
    }
  }
  const ran = await chrome.executeInDocument(page, encodeVideoFrame,
    [scope, url, request.format === 'png', BRIDGE_SCREENSHOT_MAX_EDGE, BRIDGE_SCREENSHOT_MAX_BASE64,
      request.prepareOcr === true, ...(request.currentFrame ? [null, true] : sample ? [sample] : [])]).catch(() => null);
  if (cancel.signalled) return cancelled();
  if (!ran || ran.document_id !== page.document_id) return { status: 'error', error: {
    code: sample ? 'delivery_uncertain' : 'selector_not_found', message: PAGE_GONE,
  } };
  const result = ran.result as ReturnType<typeof encodeVideoFrame> | null | undefined;
  if (result?.stale) return { status: 'error', error: { code: sample ? 'delivery_uncertain' : 'selector_not_found', message: PAGE_CHANGED } };
  const output = result?.outputs;
  if (!output || output.url !== url || typeof output.image !== 'string' || !isBridgeVideoFrame(output.video_frame)
    || (request.currentFrame && output.current_frame !== true)) {
    return { status: 'error', error: { code: sample ? 'delivery_uncertain' : 'value_not_applied', message: typeof result?.unavailable === 'string'
      ? result.unavailable : 'The Browser Bridge could not confirm a decoded video frame.' } };
  }
  if (sample && (output.video_frame.source_url !== sample.source_url
    || Math.abs(output.video_frame.time_seconds - sample.time_seconds) > 0.01)) {
    return { status: 'error', error: { code: 'delivery_uncertain', message: 'The frame did not match the requested source and time.' } };
  }
  const stillAllowed = await chrome.screenshotsAllowed().catch(() => false);
  if (cancel.signalled) return cancelled();
  if (!stillAllowed) return { status: 'error', error: {
    code: sample ? 'delivery_uncertain' : 'capacity_gap_permission_missing', message: SCREENSHOTS_OFF,
  } };
  return { status: 'ok', outputs: { page: formatPageHandle(page), ...output } };
}
