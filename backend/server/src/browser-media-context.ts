import { isBridgeMediaTranscript, isBrowserFieldEvidence, isBrowserPlaybackWaitResult, isBrowserReadState, parseBrowserActSteps,
  type BridgeMediaTranscript, type BrowserPlaybackObservation, type ChatPriorToolCall } from '@recued/contracts';

const frameReader = 'recued-core/read-video-frame-text';
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const normalized = (text: string) => text.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
const programPlaybackQuestion = /\b(?:does|did) any (?:of the )?(?:players?|videos?|streams?) (?:show|play|provide) at least (\d+(?:\.\d+)?) (?:continuous|uninterrupted) seconds? of (?:the )?(?:regular|ordinary|main|full-length) (?:program(?:me)?|report|broadcast|feature|presentation|event) playback\s*\?/iu;
const alternateMediaLabel = /^(?:(?:ad|advertisement|advertising spot|paid promotion|pre[- ]?roll)(?: (?:clip|\d+))?|sponsor (?:message|spot|segment)|(?:sponsored )?(?:preview(?: clip| excerpt)?|trailer|teaser|excerpt|sample clip))(?:[.!])?$/iu;
const booleanField = /\bboolean\s+(?:(?:key|field)\s+)?["'\x60]?([a-z_]\w{0,79})\b/iu;

function sameLoadedMedia(first: string | undefined, second: string | undefined, pageUrl: string): boolean {
  if (!first || !second) return false;
  try { return new URL(first, pageUrl).href === new URL(second, pageUrl).href; } catch { return false; }
}

/** Apply the requested program-duration predicate to one complete group of
 * observed players. Only explicitly labeled alternative material can exclude a
 * source that reaches the time threshold. */
export function reconcileBrowserPlaybackVerification(
  request: string, response: string, calls: readonly ChatPriorToolCall[],
): string {
  const requestText = request.replace(/\s+/gu, ' ');
  const duration = programPlaybackQuestion.exec(requestText)?.[1];
  const verdict = booleanField.exec(requestText)?.[1];
  if (duration === undefined || !verdict || response.length > 16_000) return response;
  let draft: unknown;
  try { draft = JSON.parse(response); } catch { return response; }
  if (!object(draft) || !Object.hasOwn(draft, verdict) || typeof draft[verdict] !== 'boolean') return response;

  const call = calls.at(-1);
  if (call?.tier !== 2 || call.status !== 'ok' || !/^(recued-core|kitchen)\/act-on-web-page$/u.test(call.tool_name)
    || !object(call.args) || !object(call.result) || call.result.recipe_id !== 'act-on-web-page'
    || call.result.success !== true || !object(call.result.output) || !Array.isArray(call.result.output.render)) return response;
  const plan = parseBrowserActSteps(call.args.steps, { page: call.args.page });
  if (!plan.ok) return response;
  const waits = plan.steps.flatMap((step, index) => step.do === 'wait' && step.playback_players?.length
    ? [{ step, index }] : []);
  const [wait, extra] = waits;
  const minimum = Number(duration);
  if (!wait || extra || wait.step.playback_seconds !== minimum || !Number.isFinite(minimum) || minimum <= 0
    || plan.steps.slice(wait.index + 1).some(step => step.do !== 'read')) return response;

  const [section, otherSection] = call.result.output.render.filter(part => object(part) && part.type === 'json');
  if (otherSection || !object(section?.data) || section.data.done !== plan.steps.length
    || !Array.isArray(section.data.tabs) || section.data.tabs.length !== 1) return response;
  const [tab] = section.data.tabs;
  if (!object(tab) || typeof tab.url !== 'string' || !Array.isArray(tab.reads)) return response;
  const [receipt, otherReceipt] = tab.reads.filter(read => object(read) && read.step === wait.index + 1 && object(read.playback_wait));
  const current = tab.reads.at(-1);
  if (!receipt || otherReceipt || !object(current) || !Number.isSafeInteger(current.step) || Number(current.step) <= wait.index + 1
    || !isBrowserReadState(current.read_state) || current.read_state.source !== 'bridge_read'
    || current.read_state.scope.kind !== 'page' || current.read_state.complete !== true
    || current.read_state.loading !== false || current.read_state.truncated !== false
    || !isBrowserFieldEvidence(current.field_evidence) || !current.field_evidence.complete) return response;
  const inventory = current.field_evidence.playback;
  const checked = receipt.playback_wait;
  const targets = wait.step.playback_players!;
  if (checked.minimum_seconds !== minimum || !Array.isArray(checked.players)
    || checked.players.length !== targets.length || inventory?.length !== targets.length
    || new Set(inventory.map(player => player.ref)).size !== targets.length) return response;

  const players: BrowserPlaybackObservation[] = [];
  const qualified: BrowserPlaybackObservation[] = [];
  const words = (text: string) => ' ' + normalized(text.replace(/[^\p{L}\p{N}]+/gu, ' ')) + ' ';
  const namedPlayers = words(request);
  for (const [index, item] of checked.players.entries()) {
    if (!object(item)) return response;
    const { target, ...observed } = item;
    const expected = targets[index]!;
    if (!object(target) || target.ref !== expected.ref || target.selector !== expected.selector
      || !isBrowserPlaybackWaitResult(observed) || !('playback' in observed)) return response;
    const played = observed.playback;
    const observedPlayer = inventory.find(player => player.ref === played.ref);
    if (!played.label || !namedPlayers.includes(words(played.label)) || !observedPlayer
      || observedPlayer.label !== played.label || players.some(player => player.ref === played.ref)) return response;
    players.push(played);
    const thresholdReached = played.observed_continuous_playback_seconds! >= minimum;
    if ((observed.outcome === 'met') !== thresholdReached) return response;
    if (thresholdReached) {
      if (!alternateMediaLabel.test(normalized(played.label))
        || !sameLoadedMedia(played.loaded_source, observedPlayer.loaded_source, tab.url)) return response;
      qualified.push(played);
    }
  }

  const answer: Record<string, unknown> = { ...draft, [verdict]: false };
  if (/\bexplain(?:ing)?\b[^.?!\n]{0,100}\b(?:each|all)\b[^.?!\n]{0,80}\b(?:players?|status|playback)\b/iu.test(request)) {
    for (const player of players) {
      if (!player.label) continue;
      const [field, other] = Object.keys(answer).filter(key => key !== verdict && typeof answer[key] === 'string'
        && words(player.label!).includes(words(key)));
      if (!field || other) continue;
      const value = answer[field] as string;
      if (qualified.includes(player) && !words(value).includes(words(player.label))) answer[field] = player.label + '. ' + value;
      else if (player.observed_seek && !/\b(?:seek\w*|jump\w*|scrub\w*)\b/iu.test(value)) answer[field] = 'Seek observed. ' + value;
    }
  }
  return JSON.stringify(answer);
}
type OfferedTool = { recipe_slug: string; args_schema?: unknown };
export const hasVideoFrameReader = (tools: readonly OfferedTool[]) =>
  tools.some(tool => tool.recipe_slug === frameReader && tool.args_schema !== undefined);
export const BROWSER_MEDIA_EVIDENCE_GUIDANCE =
  'Caption track cues establish caption text and timing. For requested words, symbols or labels visible in a video frame, '
  + 'use frame_text.next_call from the current read when supplied. Cite sampled frame evidence for covered or unreadable fields. '
  + 'Report a capture failure as unverified.';

/** Carry the scope of the last transcript and a bound frame read when the
 * request names a unique observed caption. Tool dispatch remains agent-selected. */
export function browserMediaContext(
  calls: readonly ChatPriorToolCall[],
  tools: readonly OfferedTool[],
  request: string,
) {
  if (!hasVideoFrameReader(tools)) return;
  const call = calls.at(-1);
  if (call?.status !== 'ok' || call.tier !== 2 || !object(call.args) || !object(call.result)
    || call.result.success !== true || !object(call.result.output) || !Array.isArray(call.result.output.render)) return;

  const observations: Array<{ page: string; ref?: string; selector?: string; transcript: BridgeMediaTranscript; step?: number }> = [];
  const add = (page: unknown, url: unknown, args: { form?: unknown; ref?: unknown; selector?: unknown },
    transcript: unknown, step?: number) => {
    if (args.form !== 'transcript' || typeof page !== 'string' || !/^bridge:[^:]+:\d{1,10}:[\w-]{1,128}$/u.test(page)
      || typeof url !== 'string' || !isBridgeMediaTranscript(transcript)
      || transcript.media_kind !== 'video' || transcript.paused !== true || !transcript.source) return;
    try {
      const address = new URL(url);
      if (!['http:', 'https:'].includes(address.protocol) || address.origin !== new URL(transcript.source).origin) return;
    } catch { return; }
    const ref = typeof args.ref === 'string' && /^e\d+$/u.test(args.ref) ? args.ref : undefined;
    const selector = typeof args.selector === 'string' && args.selector.trim() ? args.selector : undefined;
    if ((ref === undefined) === (selector === undefined)) return;
    observations.push({ page, ...(ref ? { ref } : { selector }), transcript, step });
  };

  const data = call.result.output.render.find(part => object(part) && part.type === 'json')?.data;
  if (!object(data)) return;
  if (call.tool_name === 'recued-core/read-web-element' && call.result.recipe_id === 'read-web-element') {
    add(data.page, data.url, call.args, data.transcript);
  } else if (call.tool_name === 'recued-core/act-on-web-page' && call.result.recipe_id === 'act-on-web-page'
    && Array.isArray(data.tabs)) {
    const authored = parseBrowserActSteps(call.args.steps);
    if (!authored.ok || !authored.steps.every(step => step.do === 'read')) return;
    for (const tab of data.tabs) {
      if (!object(tab) || !Array.isArray(tab.reads)) continue;
      for (const read of tab.reads) {
        if (!object(read) || !Number.isSafeInteger(read.step)) continue;
        const step = authored.steps[Number(read.step) - 1];
        if (step) add(tab.page, tab.url, step, read.transcript, Number(read.step));
      }
    }
  }
  if (observations.length !== 1) return;
  const { transcript, step, ...target } = observations[0]!;
  const text = normalized(request);
  const captions = [...new Set(transcript.cues.map(cue => cue.text))].filter(caption => {
    const label = normalized(caption);
    if (!label || label.length > 240) return false;
    const escaped = label.replace(/[.*+?^$(){}|[\]\\]/gu, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(text);
  });
  const caption = captions.length === 1 ? captions[0] : undefined;
  const attempted = calls.some(call => call.tool_name === frameReader && object(call.args) && call.args.page === target.page
    && (target.ref !== undefined ? target.ref === call.args.ref : target.selector === call.args.selector)
    && (caption === undefined || caption === call.args.caption));
  if (attempted) return;
  return {
    page: target.page,
    step,
    ...(caption !== undefined ? {
      read: { tool: frameReader, args: { ...target, caption } },
    } : {}),
  };
}

/** Caption coverage is local to the cue scan. The model sees that scope beside
 * the transcript that supplied it. The tool's result and browser audit stay intact. */
export function projectBrowserMediaReceipt(call: ChatPriorToolCall, current?: ReturnType<typeof browserMediaContext>): ChatPriorToolCall {
  if (call.status !== 'ok' || call.tier !== 2 || !object(call.result) || call.result.success !== true) return call;
  const raw = call.result;
  const output = raw.output;
  if (!object(output) || !Array.isArray(output.render)) return call;
  if (call.tool_name === frameReader && raw.recipe_id === 'read-video-frame-text') {
    let changed = false;
    const render = output.render.map(section => {
      if (!object(section) || section.type !== 'json' || !object(section.data)
        || !Array.isArray(section.data.samples) || typeof section.data.complete !== 'boolean') return section;
      const { complete, samples, ...facts } = section.data;
      const rows = samples.map(sample => object(sample) && typeof sample.text === 'string'
        && typeof sample.ocr_regions === 'number' && Number.isSafeInteger(sample.ocr_regions)
        ? { text_scope: sample.ocr_regions > 0 ? 'detected_text_regions' : 'whole_frame', ...sample } : sample);
      changed = true;
      return { ...section, data: {
        sample_coverage: complete ? 'all_requested_samples' : 'partial',
        text_evidence: 'Whole-frame OCR can include adjacent text. Use words for a requested field when the sample identifies that field.',
        ...facts, samples: rows,
      } };
    });
    return changed ? { ...call, result: { ...raw, output: { ...output, render } } } : call;
  }
  const elementRead = call.tool_name === 'recued-core/read-web-element' && raw.recipe_id === 'read-web-element';
  const actRead = call.tool_name === 'recued-core/act-on-web-page' && raw.recipe_id === 'act-on-web-page';
  if (!elementRead && !actRead) return call;

  let changed = false;
  const project = (read: Record<string, unknown>): Record<string, unknown> => {
    if (!isBridgeMediaTranscript(read.transcript)) return read;
    const { complete, ...track } = read.transcript;
    changed = true;
    return { ...read, transcript: {
      scope: 'caption_track',
      cue_scan: complete ? 'all_accessible_cues' : 'partial',
      ...track,
    } };
  };
  const frameText = (matched: boolean) => current && matched ? {
    frame_text: {
      coverage: 'unobserved',
      ...(current.read ? { next_call: current.read,
        note: 'Use sampled frames to judge requested visual text or decide a field is unreadable.' } : {}),
    },
  } : {};

  const render = output.render.map(section => {
    if (!object(section) || section.type !== 'json' || !object(section.data)) return section;
    const data = section.data;
    if (elementRead) return { ...section, data: {
      ...frameText(data.page === current?.page && isBridgeMediaTranscript(data.transcript)),
      ...project(data),
    } };
    if (!Array.isArray(data.tabs)) return section;
    const matching = current !== undefined && data.tabs.some(tab => object(tab) && tab.page === current.page
      && Array.isArray(tab.reads) && tab.reads.some(read => object(read) && read.step === current.step
        && isBridgeMediaTranscript(read.transcript)));
    const tabs = data.tabs.map(tab => object(tab) && Array.isArray(tab.reads)
      ? { ...tab, reads: tab.reads.map(read => object(read) ? project(read) : read) } : tab);
    if (!matching) return { ...section, data: { ...data, tabs } };
    const { done, of, ...batch } = data;
    return { ...section, data: {
      ...frameText(matching), batch_steps: { executed: done, requested: of }, ...batch, tabs,
    } };
  });
  return changed ? { ...call, result: { ...raw, output: { ...output, render } } } : call;
}
