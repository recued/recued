import { createHash } from 'node:crypto';
import { calendarMeetingEntryHref, chatSourceCitationsOf, type ChatDispatchChannel, type ChatSourceCitation, type ChatPickerTarget } from '@recued/contracts';
import { isProjectionRefresh } from './chat-projection-refresh.js';
import { mailEvidenceMetadata } from './mail-evidence.js';

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const sourceReadVersion = hash;
type Source = Omit<Extract<ChatSourceCitation, { kind: 'asset_projection' }>, 'id' | 'label' | 'read_at' | 'read_version'>
  | { kind: 'asset'; asset_id: string } | { kind: 'file'; file_ref: string; collection_slug: string; content_hash?: string };

export const ASSET_COMPARISON_READ_GUIDANCE =
  'For saved reading/target comparisons, call situation.query with the returned context or reading/rule reference before answering. Use its native comparison fact, even if work.read already returned the inputs. Attribute text is not a rule target. Do not substitute free-form arithmetic for the native calculation.';

/** D-265 (2026-12-24) — an AI app over MCP opens no address of Recued's, so it is given none, and no mark to copy: it
 *  names the source in words. Measured on deepseek-flash as a plain assistant: with the marks, 39 of 40 answers showed the
 *  owner "[source](#source/src_…)" or "#data/mail/record/…". */
export const AI_APP_SOURCE_GUIDANCE = 'Where it matters, say in your own words which record, document or email a claim comes from.';
export const opensRecuedAddresses = (channel: ChatDispatchChannel | undefined): boolean => channel !== 'mcp_wire';

/** `mailEvidenceMetadata` beside an email a tool hands out. An AI app over MCP opens no address of Recued's, so it gets the date alone
 *  (2026-12-24: given `source_url` too, it showed the owner "#data/mail/record/…" as text). */
export const mailEvidenceFor = (channel: ChatDispatchChannel | undefined, ...of: Parameters<typeof mailEvidenceMetadata>):
  { readonly source_url?: string; readonly received_at_iso: string | null } => {
  const { source_url, received_at_iso } = mailEvidenceMetadata(...of);
  return opensRecuedAddresses(channel) ? { source_url, received_at_iso } : { received_at_iso };
};

/** 2026-12-25 — how an email is named in an answer: in words, and the words are its link. Told only to "cite source_url beside the
 *  claim", deepseek-flash showed its owner the bare address in 19 of 23 answers and "record mail:8fa09f…" in 11. With this, in
 *  0 of 34. ⛔ The example shows the brackets with the start of an address: with a word between them ("(source_url)"),
 *  the word was copied. `one`: beside an email that was read. `found`: beside the emails a search found. */
const EMAIL_AS_LINK = "make those words a link to its source_url: [Rosa's email of 4 January](#data/…). A record_id is for your calls; the user reads none";
export const mailSourceGuidance = {
  one: (channel: ChatDispatchChannel | undefined): string => opensRecuedAddresses(channel)
    ? `Say in words which email a claim comes from, such as who wrote it and when, and ${EMAIL_AS_LINK}`
    : `${AI_APP_SOURCE_GUIDANCE} An email by its sender and day`,
  found: (channel: ChatDispatchChannel | undefined): string | undefined => opensRecuedAddresses(channel)
    ? `To tell the user which email something comes from, say in words who wrote it and when, and ${EMAIL_AS_LINK}.` : undefined,
} as const;

// The Data page opens one occurrence by its collection and record, not the provider's event id.
// Escape Markdown delimiters left alone by encodeURIComponent, as for mail.
export const calendarEvidenceFor = (slug: string, record_id: string): { source_url: string } => ({
  source_url: calendarMeetingEntryHref({ slug, record_id })
    .replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase()),
});
export const EVENT_AS_LINK = 'Name an event by its title and day and link those words to its source_url, '
  + 'as in [Team meeting on 4 January](#data/…). Keep record_id and source_id for your calls.';

const ASSET_PROJECTION_SCOPE_GUIDANCE =
  'A field/details projection covers only its returned '
  + 'saved-field view, not a complete asset, document, computed situation dimension or graph relationship. '
  + 'Details views omit declared rules; attributes and labels are not rule configuration. Omitted or shortened values and linked evidence are not complete source contents. '
  + 'read_at is the source-read time. readings.*.as_of and observations.*.as_of are observation times; '
  + 'record/provenance times describe saving. Preserve known dates and their precision; if only time-of-day is missing, say that. '
  + 'Copied evidence is saved text from its stated source, a rule definition is declared configuration, a verdict is computed inference, and an edge describes a relationship. Keep these roles distinct. '
  + 'Use work.read for the complete current asset and document.read for document contents.';
export const ASSET_PROJECTION_CITATION_GUIDANCE =
  'Copy the returned citation Markdown beside each saved-value claim; a bare source_ref or asset id is not a clickable citation. Cite only its exact result_paths. '
  + ASSET_PROJECTION_SCOPE_GUIDANCE;

const ASSET_CONTEXT_COVERS =
  'covers only its returned bounded /fact_context view, including declared rules, copied support, permitted relationships, writer_check and writer field-submission receipts. ';
const ASSET_CONTEXT_SCOPE_GUIDANCE =
  'It is not a complete asset, original evidence contents, computed situation verdict or whole-recipe execution receipt. Respect partial and omitted data; copied support is a saved copy, not a fresh read of its origin. '
  + 'writer_check.manual_priority=true blocks automatic replacement of this manual entry, even when execution is unknown; false removes that block but does not prove execution. writer_check.execution_status=not_checked leaves current running/stopped state and scheduling unknown. A writer.delivery receipt proves only its settled admitted submission for this field, not whole-recipe success or continuous operation. No receipt does not prove never ran: rejected/undispatched calls and older history are outside this ledger. last_submission.at and last_accepted.at are settlement times; observation_at dates the submitted sample. Older acceptance does not establish the source of the current entry. Neither an old observation as_of nor a save/provenance time proves writer activity. '
  + 'read_at is the read time, not an observation time.';
export const ASSET_CONTEXT_CITATION_GUIDANCE =
  'A context citation ' + ASSET_CONTEXT_COVERS + 'Copy its complete relationships Markdown, including the #source URL, beside those claims; bare [source] or [relationships] labels are not citations. A field citation cannot support them. '
  + ASSET_CONTEXT_SCOPE_GUIDANCE;

/** What a situation read says beside its saved facts: how to mark them, for Recued's own chat; how to name them, for an AI
 *  app. What each part covers, and what it does not prove, is the same for both. */
export const situationSourceGuidance = (context: boolean, channel: ChatDispatchChannel | undefined): string => (opensRecuedAddresses(channel)
  ? [ASSET_PROJECTION_CITATION_GUIDANCE, ASSET_COMPARISON_READ_GUIDANCE, ...(context ? [ASSET_CONTEXT_CITATION_GUIDANCE] : [])]
  : [AI_APP_SOURCE_GUIDANCE, ASSET_PROJECTION_SCOPE_GUIDANCE, ASSET_COMPARISON_READ_GUIDANCE,
    ...(context ? [`A context read ${ASSET_CONTEXT_COVERS}${ASSET_CONTEXT_SCOPE_GUIDANCE}`] : [])]).join(' ');

/** How a page of a document is to be named beside what it supports. */
export const documentSourceGuidance = (channel: ChatDispatchChannel | undefined): string => (opensRecuedAddresses(channel)
  ? 'Cite the returned source_ref as a Markdown link, keeping content_hash as the version reference.'
  : 'Name the document by its filename beside what it supports.');

export const MISSING_OBSERVATION_TIME_GUIDANCE =
  'If observation time is unavailable, name that missing time specifically. Do not say there are no timestamps: '
  + 'save/provenance or document-written times may still be present.';

// Schema meanings, not extracted dates or assertions that any field exists.
// Keep this beside both current reads and retained source identities so a fold
// cannot silently turn a written/saved date into an observation date.
const sourceTimeGuidance = (sources: readonly { kind: ChatSourceCitation['kind']; projection?: { kind: 'field' | 'details' | 'context' } }[]): string => {
  const kinds = sources.map(source => source.kind);
  return [
  ...(kinds.includes('asset') || kinds.includes('asset_projection') ? [
    'Asset created_at and updated_at are record timestamps; field_sources.*.at records fact provenance. '
    + 'They do not establish when a measurement was observed. For a structured observation use the relevant '
    + 'readings.*.as_of or observations.*.as_of; preserve an explicit observation time and its precision.',
  ] : []),
  ...(sources.some(source => source.kind === 'asset_projection' && source.projection?.kind !== 'context') ? [ASSET_PROJECTION_CITATION_GUIDANCE] : []),
  ...(sources.some(source => source.projection?.kind === 'context') ? [ASSET_CONTEXT_CITATION_GUIDANCE] : []),
  ...(kinds.includes('file') ? [
    'Keep each document date in its stated role. A written, uploaded or modified date does not establish '
    + 'when a measurement was observed. Do not call a measurement a reading from that date unless the text '
    + 'dates the observation itself. Preserve an explicitly stated observation date separately from the written date.',
  ] : []),
  ...(kinds.includes('asset') || kinds.includes('asset_projection') ? [ASSET_COMPARISON_READ_GUIDANCE] : []),
  MISSING_OBSERVATION_TIME_GUIDANCE,
].join(' ');
};

export const sourceCitation = <T extends Source>(source: T, label: string, version: string, readAt: number): T & {
  id: string; label: string; read_version: string; read_at: number;
} => {
  const read_version = version;
  return { ...source, id: `src_${hash([source, read_version]).slice(0, 24)}`,
    label: label.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim().slice(0, 160) || (source.kind === 'file' ? 'Document' : 'Saved asset'),
    read_at: readAt, read_version };
};
export const sourceCitationHint = (source: ChatSourceCitation, channel: ChatDispatchChannel | undefined): { source_ref?: string; source_kind: ChatSourceCitation['kind']; read_version: string; read_at: number; citation_hint: string } => ({
  ...(opensRecuedAddresses(channel) ? { source_ref: `#source/${source.id}` } : {}), source_kind: source.kind, read_version: source.read_version, read_at: source.read_at,
  citation_hint: `${opensRecuedAddresses(channel) ? `Cite claims supported by this read as [source](#source/${source.id}). Copy that reference exactly. It opens the current source;`
    : AI_APP_SOURCE_GUIDANCE} read_at is the read time, not an observation time. ${sourceTimeGuidance([source])}`,
});

/** Earlier prose contains opaque citation handles. Preserve their source kind
 * and version when that prose survives context fitting. These are identities,
 * never cached fact values or permission to read the target. The caller supplies
 * only the already-loaded provenance from this same owner's conversation. */
export const priorSourceReads = (
  previous: readonly ChatSourceCitation[],
  content: { chat_tail: readonly { content: string }[]; user_message: string },
) => {
  const referenced = new Set([content.user_message, ...content.chat_tail.map(message => message.content)]
    .flatMap(text => text.match(/#source\/src_[a-f0-9]{24}\b/gu) ?? []));
  const sources = chatSourceCitationsOf(previous).filter(source => referenced.has(`#source/${source.id}`)).map(source => ({
    __entity: 'chat_source_reference' as const,
    source_ref: `#source/${source.id}`, kind: source.kind, read_version: source.read_version, read_at: source.read_at,
    ...(source.kind === 'file' ? { file_ref: source.file_ref } : { asset_id: source.asset_id }),
    ...(source.kind === 'asset_projection' ? { projection: source.projection.kind === 'context' ? { kind: 'context' as const } : source.projection } : {}),
  }));
  return sources.length ? {
    guidance: 'These identify earlier reads, not current facts. Earlier assistant answers are claims, not source evidence. Different versions of an asset are still asset reads, not document statements. Re-read the current asset for current values and read the file for document claims. Cite each claim with its own source_ref. read_at is not an observation time. '
      + sourceTimeGuidance(sources),
    sources,
  } : undefined;
};

/** Only first-party read outcomes supply new targets. A model/peer result, held
 * run, metadata-only search hit or lookalike nested in a document body cannot mint one.
 * document.search admits each returned content hit through the source reader.
 * Reused references must already be server-kept in this same conversation. */
export const answerSourceCitations = (
  target: ChatPickerTarget,
  calls: readonly { tool_name: string; result?: unknown }[] | undefined,
  previous: readonly ChatSourceCitation[],
  answer: string,
  nativePrefetch: readonly ChatSourceCitation[] = [],
): ChatSourceCitation[] => {
  if (target !== 'self') return [];
  const current: ChatSourceCitation[] = [];
  for (const call of calls ?? []) {
    if (!['work.read', 'document.read', 'document.search', 'situation.query'].includes(call.tool_name) || !call.result || typeof call.result !== 'object') continue;
    const result = call.result as Record<string, unknown>;
    if (result.ok !== true || result.run_failed || result.run_held) continue;
    current.push(...chatSourceCitationsOf(result.source_citations).filter(source =>
      source.kind === (call.tool_name === 'work.read' ? 'asset' : ['document.read', 'document.search'].includes(call.tool_name) ? 'file' : 'asset_projection')
      && (source.kind !== 'asset_projection' || source.projection.kind !== 'context' || answer.includes(`(#source/${source.id})`))
      && (!isProjectionRefresh(result) || answer.includes(`(#source/${source.id})`))));
  }
  // Only cited, actually exposed native prefetch sources belong to this answer;
  // other matching assets must not appear as sources for unrelated claims.
  const reused = [...nativePrefetch.filter(source => source.kind === 'asset_projection'), ...previous]
    .filter(source => answer.includes(`(#source/${source.id})`));
  return chatSourceCitationsOf([...current.reverse(), ...reused]);
};
