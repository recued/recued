import type { AIOutput, ChatMessageAttachment } from '@recued/contracts';

type ObjectValue = Record<string, unknown>;
const object = (v: unknown): ObjectValue | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? v as ObjectValue : null;
export interface OutputFile { file_ref: string; filename: string; sha256: string; size_bytes: number; mime_type: string }
export interface OutputFilePromptContext {
  output_file_candidates: readonly string[];
  output_file_sources: readonly string[];
}

/** File artifacts in the visible render envelope, with their stored identity. */
export const outputFileArtifacts = (render: readonly unknown[]): OutputFile[] => {
  const files: OutputFile[] = [];
  for (const section of render) {
    const part = object(section);
    if (part?.type !== 'file_artifact') continue;
    for (const raw of Array.isArray(part.data) ? part.data : [part.data]) {
      const file = object(raw);
      if (typeof file?.record_id !== 'string' || !/^file:[a-f0-9]{32}$/.test(file.record_id)
        || typeof file.filename !== 'string' || !file.filename.length || file.filename.length > 512
        || typeof file.mime_type !== 'string' || !file.mime_type.length
        || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)
        || !Number.isSafeInteger(file.size_bytes) || Number(file.size_bytes) < 0) continue;
      files.push({ file_ref: file.record_id, filename: file.filename, sha256: file.sha256,
        size_bytes: Number(file.size_bytes), mime_type: file.mime_type });
    }
  }
  return files;
};

/** Only explicit file artifacts from completed recipe results are candidates.
 * Nested document contents, held/failed runs and model URLs cannot mint one. */
export const outputFilesFromResults = (calls: readonly { result?: unknown }[] = []): OutputFile[] => {
  const files = new Map<string, OutputFile>();
  for (const call of calls) {
    const dispatch = object(call.result);
    if (dispatch?.ok !== true || dispatch.run_failed || dispatch.run_held || dispatch.pending) continue;
    const result = object(dispatch.result), output = object(result?.output);
    if (result?.success !== true || !Array.isArray(output?.render)) continue;
    for (const file of outputFileArtifacts(output.render)) files.set(file.file_ref, file);
  }
  return [...files.values()].slice(-20);
};

/** Present newly saved outputs and exact stored versions read for evidence separately. */
export const outputFilePromptContext = (calls: readonly { tool_name: string; result?: unknown }[]): OutputFilePromptContext | undefined => {
  const files = outputFilesFromResults(calls);
  if (!files.length) return;
  const reads = new Set<string>();
  for (const call of calls) {
    if (call.tool_name !== 'document.read') continue;
    const dispatch = object(call.result);
    if (dispatch?.ok !== true || dispatch.run_failed || dispatch.run_held || dispatch.pending) continue;
    const read = object(dispatch.result);
    if (read?.status === 'read' && read.source_kind === 'file' && typeof read.file_ref === 'string'
      && typeof read.content_hash === 'string') reads.add(`${read.file_ref}:${read.content_hash}`);
  }
  const output_file_candidates: string[] = [], output_file_sources: string[] = [];
  for (const file of files) {
    const refs = reads.has(`${file.file_ref}:${file.sha256}`) ? output_file_sources : output_file_candidates;
    refs.push(file.file_ref);
  }
  return { output_file_candidates, output_file_sources };
};

export const RESPONSE_STRING_GUIDANCE = 'The "response" field must be a JSON string. If the user requests JSON, serialize the answer into that string with escaped quotes.';

export const OUTPUT_FILE_GUIDANCE = 'With output_file_candidates, include "output_files" in the final answer as a flat array of quoted file_ref strings. Select the files the user directly asked to receive, attach, or save. Files in output_file_sources were opened for evidence. A request to read, inspect, or quote a source calls for its information in "response" and "output_files": []. Select a ref from output_file_sources only when the user also asks to receive, attach, or save that source as a file. For a text-only request, return "output_files": []. Use the server download controls for file delivery. Give the requested answer in "response" and explain any unfinished work. '
  + RESPONSE_STRING_GUIDANCE;

const saveToMyFiles = /(?:^|[,:]|\b(?:and|then)\b)\s*(?:please\s+)?(?:save|download)\b.{0,180}\b(?:among|in|into|to|under)\s+my\s+(?:files|downloads|library)\b/iu;
const replyRestriction = /\b(?:no attachments?|without attaching|(?:do not|don['’]t|never)\s+attach|(?:return|reply with|respond with|tell me)\s+only|only\s+(?:return|reply|tell me|save)|attach\b.{0,100}\b(?:only after|unless|until))\b/iu;

/** An omitted selection can use the sole verified file from a direct save
 *  request when the answer already acknowledges that exact saved filename. */
export const acknowledgedSavedOutputFile = (request: string, response: string, files: readonly OutputFile[],
  context: OutputFilePromptContext | undefined): string | undefined => {
  const [file, other] = files;
  if (!file || other || context?.output_file_candidates[0] !== file.file_ref || replyRestriction.test(request)
    || !request.split(/[.!?](?=\s|$)|[;\r\n]/u).some(clause => saveToMyFiles.test(clause.trim()))
    || /\b(?:not|never)\s+(?:saved|downloaded)\b/iu.test(response)) return;
  const filename = file.filename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const acknowledgement = new RegExp(`\\b(?:[Ss]aved|[Dd]ownloaded)\\s+(?:as\\s+)?[\\x60"'“]?${filename}(?=$|[\\s\\x60"'”]|[.,;!?)](?=\\s|$))`, 'u');
  if (acknowledgement.test(response)) return file.file_ref;
};

export const outputFileSelectionValid = (output: AIOutput, files: readonly OutputFile[]): boolean =>
  Array.isArray(output.output_files) && output.output_files.length <= 20
  && new Set(output.output_files).size === output.output_files.length
  && output.output_files.every(ref => typeof ref === 'string' && files.some(file => file.file_ref === ref));

/** Invalid selections are never partially delivered. Storage revalidates the
 * hash and retains immutable versions before committing the assistant row. */
export const answerOutputAttachments = (
  target: string, output: AIOutput | undefined, calls: readonly { result?: unknown }[] | undefined,
): ChatMessageAttachment[] => {
  const files = outputFilesFromResults(calls);
  if (target !== 'self' || !output || output.tool_calls.length || !outputFileSelectionValid(output, files)) return [];
  return output.output_files!.map(ref => {
    const file = files.find(candidate => candidate.file_ref === ref)!;
    return { file_id: ref, media_class: 'document', content_hash: file.sha256 };
  });
};
