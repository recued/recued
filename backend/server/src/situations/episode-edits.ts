import { RpcError, type EpisodeInput, type YoursCommand, type YoursCommandResult, type YoursEpisodeChanges, type YoursEpisodeContext } from '@recued/contracts';
import type { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import type { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { learningDigest } from './learning.js';
import type { YoursServiceDeps } from './yours-service.js';

type History = ReturnType<typeof createProactiveHistoryStore>;
type Proposals = ReturnType<typeof createProactiveProposalStore>;
type Write = Extract<YoursCommand, { action: 'episode.save' | 'episode.edit' }>;
const changed = () => new RpcError('resource_changed', 'This episode or its sources changed. Review the latest record before saving.', 409);
const requestKey = (value: string) => {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(value)) throw new Error('Invalid episode save identity');
  return value;
};

// Only owner-editable facts come from the form. In particular, the directory is
// never authoritative for membership and a missing place field is not a clear.
const apply = (history: History, own: EpisodeInput, patch: YoursEpisodeChanges): EpisodeInput => {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length ||
    Object.keys(patch).some(key => !['title', 'notes', 'from', 'to', 'place', 'people', 'sphere'].includes(key))) throw new Error('Invalid episode changes');
  const next = { ...own, when: { ...own.when } };
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.notes !== undefined) {
    if (typeof patch.notes !== 'string') throw new Error('Invalid episode note');
    if (patch.notes) next.notes = patch.notes;
    else delete next.notes;
  }
  if (patch.from !== undefined) next.when.from = patch.from;
  if (patch.to !== undefined) next.when.to = patch.to;
  if (patch.people !== undefined) next.people = patch.people;
  if (patch.place === null) delete next.where;
  else if (patch.place !== undefined) next.where = history.place(patch.place);
  if (patch.sphere === null) delete next.sphere;
  else if (patch.sphere !== undefined) next.sphere = patch.sphere;
  return next;
};

export const createEpisodeEdits = (deps: YoursServiceDeps, history: History, proposals: Proposals, now: () => number) => {
  const context = (rows: EpisodeInput[]): Record<string, YoursEpisodeContext> => {
    const ids = rows.flatMap(row => row.id ? [row.id] : []);
    const pending = new Map<string, string[]>();
    for (const { episode_id, id } of proposals.pendingRecalls(ids)) {
      const offers = pending.get(episode_id) ?? [];
      offers.push(id); pending.set(episode_id, offers);
    }
    const exclusions = ids.length ? proposals.suppressions() : [];
    const entries: Array<[string, YoursEpisodeContext]> = [];
    for (const row of rows) {
      if (!row.id) continue;
      const excluded = history.suppressed({ ...row, id: row.id }, exclusions);
      const offers = pending.get(row.id) ?? [];
      // A new offer must not disappear on the strength of an earlier review.
      const revision = learningDigest([row, excluded, offers.sort()]);
      entries.push([row.id, { revision, excluded, open_offers: offers.length }]);
    }
    return Object.fromEntries(entries);
  };
  const receipt = (requestId: string) => history.episodeWrite(requestKey(requestId));
  const withdraw = (id: string, at: number) => {
    const pending = proposals.pendingRecalls([id]);
    for (const row of pending) proposals.outcome(row.id, 'retracted', at);
    return pending.length;
  };
  const save = async (input: Write, legacyProposal?: string): Promise<YoursCommandResult> => {
    const editing = input.action === 'episode.edit';
    const id = editing ? input.id : input.episode.id;
    if ((editing || id !== undefined) && (typeof id !== 'string' || !id.trim())) throw new Error('Choose an episode');
    const key = editing || input.request_id !== undefined ? requestKey(input.request_id!) : undefined;
    const digest = key ? learningDigest(input) : '';
    const replay = (): YoursCommandResult | undefined => {
      const done = key && receipt(key);
      if (!done) return;
      if (done.digest !== digest || !history.episode(done.id)) throw changed();
      return { id: done.id, message: 'Episode already saved.' };
    };
    const done = replay();
    if (done) return done;
    // Assembly can yield. Never treat a missing stored row as a new recording.
    const assembled = id && !history.episode(id) ? (await deps.episodeRuntime?.ownerEpisodes())?.find(row => row.id === id) : undefined;
    return deps.db.transaction(() => {
      const retried = replay();
      if (retried) return retried;
      const at = now();
      const stored = id ? history.episode(id) : null;
      const previous = stored ?? assembled;
      if (id && !stored && (!assembled || 'updated_at' in assembled || !deps.episodeRuntime?.episodeInputAllowed(assembled))) throw changed();
      const proposalId = editing ? input.proposal_id : legacyProposal;
      if (proposalId !== undefined) {
        const proposal = proposals.read(proposalId);
        if (!id || proposal?.kind !== 'recall' || proposal.state !== 'proposed' || proposal.payload.episode_id !== id) throw changed();
      }
      let next: EpisodeInput;
      if (editing) {
        if (!previous || context([previous])[input.id]?.revision !== input.expected_revision) throw changed();
        next = apply(history, previous, input.changes);
      } else {
        // Older clients send complete forms. Refuse a lossy participant replacement.
        if (previous && (learningDigest(input.episode.people) !== learningDigest(previous.people) ||
          stored && 'updated_at' in input.episode && input.episode.updated_at !== stored.updated_at)) throw changed();
        next = { ...input.episode, ...(input.episode.where ? { where: history.place(input.episode.where.name) } : {}) };
      }
      const annotation = editing && !proposalId && Object.keys(input.changes).every(field => field === 'notes');
      const episode = history.saveEpisode({ ...next, basis: 'declared',
        storage_reason: !previous ? 'owner_record' : annotation ? 'owner_annotation' : 'owner_correction' }, at);
      if (previous && !annotation && (previous.basis !== 'declared' || proposalId)) {
        history.recordOwnerCorrection(episode.id, at, previous.assembly_rule);
        deps.situations.measure('episode.correction', 1, { basis: previous.basis }, at, `episode-correction:${episode.id}:${at}`);
      }
      if (proposalId) proposals.outcome(proposalId, 'wrong', at);
      const withdrawn = previous ? withdraw(episode.id, at) : 0;
      if (key) history.recordEpisodeWrite(key, digest, episode.id);
      const message = proposalId ? 'Fact corrected and proposal dismissed.' : 'Episode saved from your record.';
      return { id: episode.id, message: withdrawn ? `${message} ${withdrawn} open suggestion${withdrawn === 1 ? '' : 's'} withdrawn.` : message };
    }).immediate();
  };
  return { context, receipt, save, withdraw };
};
