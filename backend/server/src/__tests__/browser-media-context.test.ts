import { describe, expect, it } from 'vitest';
import type { ChatPriorToolCall } from '@recued/contracts';
import { browserMediaContext, projectBrowserMediaReceipt, reconcileBrowserPlaybackVerification } from '../browser-media-context.js';

const url = 'https://recordings.example/meeting';
const page = 'bridge:work:17:Meeting';
const transcript = {
  media_kind: 'video', paused: true, source: url + '.webm',
  tracks: [{ label: 'Captions', language: 'en', kind: 'captions', state: 'ready', cue_count: 1 }],
  cues: [{ track: 0, start_seconds: 2, end_seconds: 4, text: 'Welcome slide' }],
  from: 0, available_cues: 1, omitted_cues: 0, tracks_truncated: false, complete: true,
};
const reader = { recipe_slug: 'recued-core/read-video-frame-text', args_schema: { type: 'object' } };
const prompt = 'Read the words on the “Welcome slide”.';
const call = (recipe: string, args: Record<string, unknown>, data: unknown): ChatPriorToolCall => ({
  tool_name: 'recued-core/' + recipe, tier: 2, status: 'ok', args, started_at: 1, completed_at: 2,
  result: { recipe_id: recipe, success: true, output: { render: [{ type: 'json', data }] } },
});

describe('program playback verification', () => {
  const request = 'Does any player play at least 20 continuous seconds of the main program playback? '
    + 'Inspect Main timeline, Advertising spot and Short excerpt. '
    + 'Return JSON with the Boolean verified and the keys timeline, advertising and excerpt explaining each player’s status.';
  const draft = JSON.stringify({ verified: true, timeline: 'Paused at the requested position.',
    advertising: 'Playing for 24 continuous seconds.', excerpt: 'Ended after 4 seconds.' });
  const timeline = { ref: 'e1', label: 'Main timeline', kind: 'video', loaded_source: url + '/show.webm',
    state: 'paused', position_seconds: 25, observed_continuous_playback_seconds: 0, observed_seek: true };
  const ad = { ref: 'e2', label: 'Advertising spot', kind: 'video', loaded_source: url + '/spot.webm',
    state: 'playing', position_seconds: 24, observed_continuous_playback_seconds: 24 };
  const excerpt = { ref: 'e3', label: 'Short excerpt', kind: 'video', loaded_source: url + '/excerpt.webm',
    state: 'ended', position_seconds: 4, observed_continuous_playback_seconds: 4 };
  const observed = (players = [timeline, ad, excerpt], inventory = players) => {
    const targets = players.map(player => ({ ref: player.ref }));
    const steps = [{ do: 'wait', playback_players: targets, playback_seconds: 20, seconds: 30 }, { do: 'read', form: 'outline' }];
    return call('act-on-web-page', { page, steps }, { done: 2, of: 2, tabs: [{ page, url, reads: [
      { step: 1, playback_wait: { minimum_seconds: 20, waited_ms: 30_000, players: players.map((playback, index) => ({
        target: targets[index], outcome: playback.observed_continuous_playback_seconds >= 20 ? 'met' : 'unmet', playback,
      })) } },
      { step: 2, read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, complete: true,
        loading: false, truncated: false, settled: false },
      field_evidence: { scope: 'main', items: [], note: 'Visible players', complete: true, playback: inventory } },
    ] }] });
  };

  it('keeps the duration on its explicitly labeled source and explains its exclusion', () => {
    const receipt = observed();
    const original = JSON.stringify(receipt);
    expect(JSON.parse(reconcileBrowserPlaybackVerification(request, draft, [receipt]))).toEqual({
      verified: false, timeline: 'Seek observed. Paused at the requested position.',
      advertising: 'Advertising spot. Playing for 24 continuous seconds.', excerpt: 'Ended after 4 seconds.',
    });
    expect(JSON.stringify(receipt)).toBe(original);
  });

  it('keeps a verdict when a duration-qualified source has an unclassified label', () => {
    const different = { ...ad, label: 'Main broadcast' };
    const broadcast = request.replace('Advertising spot', 'Main broadcast');
    expect(reconcileBrowserPlaybackVerification(broadcast, draft, [observed([timeline, different, excerpt])])).toBe(draft);
  });

  it('keeps a verdict when the observed group is incomplete or a source changed', () => {
    const extra = { ...ad, ref: 'e4', label: 'Studio feed' };
    const changed = { ...ad, loaded_source: url + '/new-source.webm' };
    for (const inventory of [[timeline, ad, excerpt, extra], [timeline, changed, excerpt]]) {
      expect(reconcileBrowserPlaybackVerification(request, draft, [observed([timeline, ad, excerpt], inventory)])).toBe(draft);
    }
  });

  it('keeps the answer for a request that specifically asks about an advertisement', () => {
    const adRequest = request.replace('the main program playback', 'advertisement playback');
    expect(reconcileBrowserPlaybackVerification(adRequest, draft, [observed()])).toBe(draft);
  });

  it('keeps the answer when the wait did not cover the specified player group', () => {
    const wider = request.replace('Short excerpt.', 'Short excerpt and Second report.');
    const second = { ...timeline, ref: 'e4', label: 'Second report' };
    expect(reconcileBrowserPlaybackVerification(wider, draft, [observed([timeline, ad, excerpt], [timeline, ad, excerpt, second])])).toBe(draft);
  });
});
const dataOf = (call: ChatPriorToolCall) => (call.result as { output: { render: Array<{ data: unknown }> } }).output.render[0]!.data;

describe('caption coverage belongs to the caption track', () => {
  it('offers the same grounded frame read for standalone and batch transcripts', () => {
    const args = { form: 'transcript', ref: 'e2' };
    const expected = { frame_text: { coverage: 'unobserved', next_call: {
      tool: reader.recipe_slug, args: { page, ref: 'e2', caption: 'Welcome slide' },
    } } };
    const direct = call('read-web-element', { page, ...args }, { page, url, transcript });
    const batch = call('act-on-web-page', { page, steps: [{ do: 'read', ...args }] }, {
      done: 1, of: 1, page, url, tabs: [{ page, url, reads: [{ step: 1, transcript }] }],
    });
    const result = (read: ChatPriorToolCall, tools = [reader]) =>
      dataOf(projectBrowserMediaReceipt(read, browserMediaContext([read], tools, prompt)));
    expect(result(direct)).toMatchObject({ ...expected, transcript: { scope: 'caption_track', cue_scan: 'all_accessible_cues' } });
    expect(result(batch)).toMatchObject({ ...expected, batch_steps: { executed: 1, requested: 1 } });
    expect(result(direct, [])).not.toHaveProperty('frame_text');
    expect(result(direct)).not.toHaveProperty('transcript.complete');
    expect(dataOf(direct)).toMatchObject({ transcript: { complete: true } });
    expect(dataOf(batch)).toMatchObject({ done: 1 });
  });

  it('carries both OCR scopes and preserves the text while scoping frame completeness to sampling', () => {
    const raw = call('read-video-frame-text', { page }, { complete: true, samples: [
      { time_seconds: 3, ocr_regions: 1, text: 'Line with a region' },
      { time_seconds: 8, ocr_regions: 0, text: 'Text across the frame' },
    ] });
    const projected = dataOf(projectBrowserMediaReceipt(raw));
    expect(projected).toMatchObject({ sample_coverage: 'all_requested_samples', samples: [
      { text_scope: 'detected_text_regions', text: 'Line with a region' },
      { text_scope: 'whole_frame', text: 'Text across the frame' },
    ] });
    expect(dataOf(raw)).toMatchObject({ complete: true });
  });
});
