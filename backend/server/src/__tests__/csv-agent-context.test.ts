import { describe, expect, it } from 'vitest';
import type { ChatPriorToolCall } from '@recued/contracts';
import { composeChatMainTurnPromptParts } from '../chat-turn-executor.js';

const reconcile = { recipe_slug: 'recued-core/reconcile-csv-files', description: 'Reconcile CSVs' };
const inspect = (source: string, columns: string[]): ChatPriorToolCall => ({
  tool_name: 'recued-core/inspect-csv-file', args: { source }, tier: 2, status: 'ok', started_at: 1, completed_at: 2,
  result: { recipe_id: 'inspect-csv-file', success: true, output: { render: [{ type: 'json', data: {
    source: { file_ref: source }, columns, preview_truncated: true,
  } }] } },
});
const project = (calls: ChatPriorToolCall[], available = true) => {
  const { body } = composeChatMainTurnPromptParts({
    available_tools: available ? [reconcile] : [], prior_tool_calls: calls,
    content: { chat_tail: [], user_message: 'Compare the two reports' },
  });
  return JSON.parse(body).csv_reconciliation;
};

describe('CSV file context in the native chat packet', () => {
  it('supplies the inspection schema for visible uninspected downloads without changing the cached tool index', () => {
    const file_ref = 'file:' + 'a'.repeat(32);
    const file = { record_id: file_ref, filename: 'report.csv', mime_type: 'text/csv', size_bytes: 10, sha256: 'c'.repeat(64) };
    const saved: ChatPriorToolCall = { ...inspect(file_ref, ['id']), tool_name: 'recued-core/act-on-web-page',
      result: { recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'file_artifact', data: [file] }] } } };
    const available_tools = [{ recipe_slug: 'recued-core/inspect-csv-file', description: 'Inspect CSVs' }, reconcile];
    const content = { chat_tail: [], user_message: 'Review the downloaded CSV' };
    const prompt = (calls: ChatPriorToolCall[], available = true) => composeChatMainTurnPromptParts({
      available_tools: available ? available_tools : [reconcile], prior_tool_calls: calls, content,
    });
    const shown = prompt([saved]);
    expect(shown.cacheable_prefix).toBe(prompt([]).cacheable_prefix);
    expect(JSON.parse(shown.body).csv_inspection).toMatchObject({
      tool: 'recued-core/inspect-csv-file', args_schema: { required: ['source'] }, downloaded_file_refs: [file_ref],
    });
    for (const suppressed of [
      prompt([saved, inspect(file_ref, ['id'])]), prompt([saved], false),
      prompt([{ ...saved, status: 'error' }]), prompt([{ ...saved, tool_name: reconcile.recipe_slug }]),
    ]) expect(JSON.parse(suppressed.body).csv_inspection).toBeUndefined();
  });

  it('offers the visible recipe with observed refs and shared headers once both files were read', () => {
    const left = inspect('file:first', ['id', 'day', 'cost']);
    const right = inspect('file:second', ['day', 'id', 'note']);
    expect(project([left, right])).toMatchObject({
      tool: reconcile.recipe_slug, inspected_file_refs: ['file:first', 'file:second'], common_columns: ['id', 'day'],
      args_schema: { required: ['sources', 'keys'], additionalProperties: false },
    });
    expect(project([left, right], false)).toBeUndefined();
  });

  it('omits the action when evidence is missing, mismatched or already used for reconciliation', () => {
    const one = inspect('file:first', ['id']);
    const two = inspect('file:second', ['id']);
    expect(project([one, one])).toBeUndefined();
    expect(project([one, { ...two, args: { source: 'file:different' } }])).toBeUndefined();
    expect(project([one, inspect('file:second', ['date'])])).toBeUndefined();
    const merged: ChatPriorToolCall = { ...two, tool_name: reconcile.recipe_slug, result: { success: true } };
    expect(project([one, two, merged])).toBeUndefined();
  });
});
