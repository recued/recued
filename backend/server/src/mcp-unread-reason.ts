/** Why Recued could not read an MCP server's tools, in words for the owner. `last_error` is what the check recorded;
 *  `command` is set for a local program, which had `programStartMs` to start and list them. */
export const mcpUnreadReason = (last_error: string, command: string | undefined, programStartMs: number): string => {
  // A program that ended is quoted, before its words can be read as ours: it may name a file or a time limit of its own.
  const [ended, said = ''] = /^MCP session closed(?:: (.*?))?(?: \(code \d+\))?$/s.exec(last_error) ?? [];
  if (ended !== undefined) return `It stopped before it listed its tools${said === '' ? '.' : `, and said: "${said.slice(0, 300)}".`}`;
  if (command !== undefined && /^spawn .*\bENOENT\b/.test(last_error)) return `Recued did not find the program ${command} on its computer.`;
  if (/timed?.?out/i.test(last_error)) return `It did not answer within ${command === undefined ? 10 : programStartMs / 1000} seconds.`;
  const [, status] = /^http_status_([45]\d\d)$/.exec(last_error) ?? [];
  if (status !== undefined) return `It answered with error ${status}.`;
  if (/^[\w-]*$/.test(last_error)) return 'It answered, but not with a list of its tools.';
  return `${command === undefined ? 'Recued could not reach it' : 'Recued could not run it'}: ${last_error.slice(0, 300).replace(/[.\s]+$/, '')}.`;
};
