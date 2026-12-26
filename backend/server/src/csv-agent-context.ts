import { CSV_INSPECT_ARGUMENTS, CSV_RECONCILE_ARGUMENTS, CSV_TOOLKIT_LIMITS, type ChatPriorToolCall } from '@recued/contracts';
import { outputFileArtifacts } from './chat-output-files.js';

const inspectTool = 'recued-core/inspect-csv-file';
const reconcileTool = 'recued-core/reconcile-csv-files';
const downloadTools = new Set(['recued-core/act-on-web-page', 'recued-core/save-web-file', 'recued-core/download-web-file']);
const { sources, keys, columns: retainedColumns } = CSV_RECONCILE_ARGUMENTS.properties;
const argsSchema = { type: 'object', required: ['sources', 'keys'], additionalProperties: false,
  properties: { sources, keys, columns: retainedColumns } };
const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** The index can omit the schema. Surface it beside the actual saved CSVs. */
export const csvInspectionContext = (calls: readonly ChatPriorToolCall[], tools: readonly { recipe_slug: string }[]) => {
  if (!tools.some(tool => tool.recipe_slug === inspectTool)) return undefined;
  const downloaded = new Set<string>();
  const inspected = new Set<string>();
  for (const call of calls) {
    const result = record(call.result);
    if (call.status !== 'ok' || result?.success !== true) continue;
    if (call.tool_name === inspectTool && result.recipe_id === 'inspect-csv-file') {
      const ref = record(call.args)?.source;
      if (typeof ref === 'string') inspected.add(ref);
    }
    if (!downloadTools.has(call.tool_name)) continue;
    const render = record(result.output)?.render;
    if (!Array.isArray(render)) continue;
    for (const file of outputFileArtifacts(render)) {
      if (file.mime_type.split(';', 1)[0]?.trim().toLowerCase() === 'text/csv') downloaded.add(file.file_ref);
    }
  }
  const pending = [...downloaded].filter(ref => !inspected.has(ref)).slice(-CSV_TOOLKIT_LIMITS.sources);
  if (!pending.length) return undefined;
  return {
    tool: inspectTool, args_schema: CSV_INSPECT_ARGUMENTS, downloaded_file_refs: pending,
    guidance: 'Use the exact saved file reference as source. Set preview_rows to 0 when only headers and counts are needed.',
  };
};

/** A whole-file action grounded in the inspection results still visible this turn. */
export const csvReconciliationContext = (calls: readonly ChatPriorToolCall[], tools: readonly { recipe_slug: string }[]) => {
  if (!tools.some(tool => tool.recipe_slug === reconcileTool)) return undefined;
  const files = new Map<string, string[]>();
  for (const call of calls) {
    if (call.status !== 'ok') continue;
    const result = record(call.result);
    if (result?.success !== true) continue;
    if (call.tool_name === reconcileTool) files.clear();
    if (call.tool_name !== inspectTool || result.recipe_id !== 'inspect-csv-file') continue;
    const render = record(result?.output)?.render;
    if (!Array.isArray(render)) continue;
    const section = render.find(item => record(item)?.type === 'json');
    const inspected = record(record(section)?.data);
    const source = record(inspected?.source);
    const fileRef = source?.file_ref;
    const columns = inspected?.columns;
    if (typeof fileRef !== 'string' || !fileRef.startsWith('file:') || record(call.args)?.source !== fileRef
      || !Array.isArray(columns) || !columns.length || !columns.every(name => typeof name === 'string')) continue;
    files.set(fileRef, columns);
  }
  if (files.size < 2 || files.size > CSV_TOOLKIT_LIMITS.sources) return undefined;
  const [first, ...rest] = [...files.values()];
  const common_columns = first!.filter(column => rest.every(columns => columns.includes(column)));
  if (!common_columns.length) return undefined;
  return {
    tool: reconcileTool,
    args_schema: argsSchema,
    inspected_file_refs: [...files.keys()],
    common_columns,
    guidance: 'Reconcile the requested originals by their exact shared headers regardless of their order. '
      + 'Set each membership label in its source entry. The columns list accepts retained source headers or their full output order with all membership labels at the end in source order. '
      + 'Use the saved result’s file_ref for delivery.',
  };
};
