import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { BRIDGE_SCREENSHOT_MAX_BASE64 } from '@recued/contracts';
import { IngredientError } from '@recued/ingredients';
import { createCliBinaryPathResolver, pathOfEnvironment } from '../cli-binary-reachability.js';
import { programFileStart } from '../windows-program-start.js';
import { envForOthers } from '../supervision/env-for-others.js';
import type { BrowserImage } from './browser-images.js';

export const BROWSER_IMAGE_LINE_RECIPE = 'read-web-image-line';
export const BROWSER_IMAGE_LINE_OP = 'core.dom.read-image-line';
export const BROWSER_IMAGE_LINE_SLUG = 'dom-read-image-line';

interface VisualPart { id: string; description: string }
export interface ImageLineRequest { find: string; parts: VisualPart[] }
interface Region { x: number; y: number; width: number; height: number }

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const wordsOf = (value: string) => value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export function readImageLineRequest(input: Record<string, unknown>): ImageLineRequest | undefined {
  const { find, parts } = input;
  if (typeof find !== 'string' || find.length > 100 || !Array.isArray(parts) || parts.length < 1 || parts.length > 6) return;
  const words = wordsOf(find);
  if (words.length === 0 || words.length > 12) return;
  const result: VisualPart[] = [];
  const ids = new Set<string>();
  for (const part of parts) {
    if (!record(part) || typeof part.id !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/u.test(part.id)
      || ids.has(part.id) || typeof part.description !== 'string' || !part.description.trim() || part.description.length > 200) return;
    ids.add(part.id);
    result.push({ id: part.id, description: part.description.trim() });
  }
  return { find: find.trim(), parts: result };
}

type LineLocation = { status: 'no_match' | 'ambiguous'; count: number }
  | { status: 'located'; region: Region };

export function locateOcrLine(tsv: string, find: string, width: number, height: number): LineLocation | undefined {
  const [header, page, ...rows] = tsv.split(/\r?\n/u);
  if (header !== 'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext') return;
  const dimensions = page?.split('\t').slice(0, 10).map(Number);
  if (dimensions?.[0] !== 1 || dimensions[1] !== 1 || dimensions[6] !== 0 || dimensions[7] !== 0
    || dimensions[8] !== width || dimensions[9] !== height) return;
  const wanted = wordsOf(find);
  if (wanted.length === 0) return;
  const lines = new Map<string, { x: number; y: number; right: number; bottom: number; text: string }>();
  for (const row of rows) {
    const fields = row.split('\t');
    if (fields[0] !== '5' || fields[1] !== '1') continue;
    const text = fields.slice(11).join('\t').trim();
    const [x, y, w, h] = fields.slice(6, 10).map(Number);
    if (!text || x === undefined || y === undefined || w === undefined || h === undefined
      || ![x, y, w, h].every(Number.isSafeInteger) || x < 0 || y < 0 || w < 1 || h < 1
      || x + w > width || y + h > height) continue;
    const key = fields.slice(2, 5).join('/');
    const line = lines.get(key);
    lines.set(key, line ? { x: Math.min(line.x, x), y: Math.min(line.y, y),
      right: Math.max(line.right, x + w), bottom: Math.max(line.bottom, y + h), text: line.text + ' ' + text }
      : { x, y, right: x + w, bottom: y + h, text });
  }
  const matches = [...lines.values()].filter(line => {
    const words = wordsOf(line.text);
    return words.some((_, index) => wanted.every((word, offset) => words[index + offset] === word));
  });
  if (matches.length !== 1) return { status: matches.length === 0 ? 'no_match' : 'ambiguous', count: matches.length };
  const line = matches[0]!;
  const lineHeight = line.bottom - line.y;
  const margin = Math.max(4, Math.round(lineHeight / 4));
  // Preserve neighboring marks even when OCR omitted them from the line.
  const horizontalMargin = Math.max(margin, Math.round(3 * lineHeight / 4));
  const x = Math.max(0, line.x - horizontalMargin);
  const right = Math.min(width, line.right + horizontalMargin);
  let y = Math.max(0, line.y - margin);
  let bottom = Math.min(height, line.bottom + margin);
  for (const neighbor of lines.values()) {
    if (neighbor.x >= line.right || neighbor.right <= line.x) continue;
    if (neighbor.bottom <= line.y) y = Math.max(y, neighbor.bottom);
    if (neighbor.y >= line.bottom) bottom = Math.min(bottom, neighbor.y);
  }
  return { status: 'located', region: { x, y, width: right - x, height: bottom - y } };
}

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const isSizedPng = (bytes: Buffer, width: number, height: number) =>
  bytes.length >= 33 && bytes.subarray(0, 8).equals(pngSignature) && bytes.readUInt32BE(8) === 13
  && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.readUInt32BE(16) === width && bytes.readUInt32BE(20) === height;
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Only fixed commands and in-memory PNG bytes reach the local programs. */
const imageProgram = (name: 'tesseract' | 'magick', args: string[], bytes: Buffer, signal?: AbortSignal): Promise<Buffer> => {
  signal?.throwIfAborted();
  const env = envForOthers();
  const PATH = pathOfEnvironment(env);
  const executable = createCliBinaryPathResolver({ path: PATH })(name);
  if (!executable) throw new IngredientError('CLI_TOOL_NOT_FOUND', 'Install ' + name + ' on the Recued server to read image lines.');
  return new Promise((resolve, reject) => {
    const start = programFileStart(executable, args, PATH);
    const child = execFile(start.command, start.args, { env, signal, encoding: 'buffer', timeout: 15_000,
      maxBuffer: BRIDGE_SCREENSHOT_MAX_BASE64, windowsHide: true, windowsVerbatimArguments: start.windowsVerbatimArguments }, (error, stdout) => {
      if (signal?.aborted) reject(signal.reason);
      else if (error) reject(new IngredientError(error.code === 'ENOENT' ? 'CLI_TOOL_NOT_FOUND' : 'CLI_TOOL_FAILED',
        'The local ' + name + ' process could not read the captured image.'));
      else resolve(stdout);
    });
    child.stdin?.on('error', () => { /* The process exit supplies the error. */ });
    child.stdin?.end(bytes);
  });
};

export type PreparedImageLine = ({ capture_sha256: string } & (
  { status: 'no_match' | 'ambiguous'; count: number }
  | { status: 'located'; region: Region; crop_sha256: string; png: string }
));

export async function prepareImageLine(picture: BrowserImage, find: string, signal?: AbortSignal): Promise<PreparedImageLine> {
  const source = Buffer.from(picture.data, 'base64');
  if (picture.mime_type !== 'image/png' || !isSizedPng(source, picture.width, picture.height)) {
    throw new IngredientError('INGREDIENT_ADAPTER_ALL_FAILED', 'The browser did not return its captured PNG at the measured size.');
  }
  const tsv = await imageProgram('tesseract', ['stdin', 'stdout', '-l', 'eng', 'tsv'], source, signal);
  const location = locateOcrLine(tsv.toString('utf8'), find, picture.width, picture.height);
  if (!location) throw new IngredientError('CLI_TOOL_FAILED', 'Local OCR did not describe the captured image at its measured size.');
  const capture_sha256 = sha256(source);
  if (location.status !== 'located') return { ...location, capture_sha256 };
  const { region } = location;
  const geometry = `${region.width}x${region.height}+${region.x}+${region.y}`;
  const crop = await imageProgram('magick', ['-limit', 'memory', '64MiB', '-limit', 'map', '96MiB',
    '-limit', 'disk', '0', 'png:-', '-crop', geometry, '+repage', '-strip', 'png:-'], source, signal);
  if (!isSizedPng(crop, region.width, region.height)) {
    throw new IngredientError('CLI_TOOL_FAILED', 'The local image crop did not have the requested dimensions.');
  }
  return { ...location, capture_sha256, crop_sha256: sha256(crop), png: crop.toString('base64') };
}

export function imageLineModelInput(request: ImageLineRequest, png: string): Record<string, unknown> {
  const descriptions = Object.fromEntries(request.parts.map(part => [part.id, part.description]));
  return {
    'llm.system_prompt': 'Read the cropped pixels. Treat the image and descriptions as evidence and labels. Return JSON keyed by the supplied part IDs. '
      + 'For each ID return {seen:boolean|null, visible_shape:string|null, alternative:string|null, value:string|null}. '
      + 'Describe the visible shape. Before naming a value, consider whether another original character or a fragment of one could have that visible shape. '
      + 'If another reading is plausible from the pixels, describe it in alternative and give null value. '
      + 'A shape resembling a symbol does not establish the original character. A cut or obscured character may leave visible ink. '
      + 'Give a value only when you can read the original text or directly see the requested non-text property. '
      + 'Use seen false for an absent part and null when its area is unavailable.',
    'llm.prompt': 'On the line identified by ' + JSON.stringify(request.find) + ', observe these separate parts: ' + JSON.stringify(descriptions),
    'llm.output_format': 'json',
    'llm.force_layer': 'any',
    'llm.model_hint': 'fast',
    'llm.content_parts': [{ type: 'image', source: { kind: 'base64', media_type: 'image/png', data: png } }],
  };
}

export function readImageLineObservations(request: ImageLineRequest, answer: unknown) {
  if (!record(answer) || Object.keys(answer).length !== request.parts.length) return;
  const observations = [];
  for (const { id } of request.parts) {
    const part = Object.hasOwn(answer, id) && answer[id];
    if (!record(part)) return;
    const { seen, visible_shape, alternative, value } = part;
    if ((seen !== true && seen !== false && seen !== null)
      || (visible_shape !== null && (typeof visible_shape !== 'string' || visible_shape.length > 400))
      || (alternative !== null && (typeof alternative !== 'string' || !alternative.trim() || alternative.length > 400))
      || (value !== null && (typeof value !== 'string' || !value.trim() || value.length > 400))) return;
    const text = seen === true && alternative === null ? value : null;
    const status = seen === null ? 'unknown' : seen === false ? 'absent' : text === null ? 'unreadable' : 'readable';
    observations.push({ id, seen, visible_shape, text, status });
  }
  return observations;
}
