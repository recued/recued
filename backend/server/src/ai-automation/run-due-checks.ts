/** Each check owns its transaction. If one rolls back, leave it due for
 * the next tick, continue the batch and surface the failure to the scheduler. */
export function runDueChecks(ids: readonly string[], stop: () => boolean, run: (id: string) => void) {
  const errors: unknown[] = [];
  for (const id of ids) {
    if (stop()) break;
    try { run(id); }
    catch (err) {
      errors.push(err);
      // A database-wide failure such as a lock or full disk affects the
      // remaining writes too. Avoid paying the busy timeout for every row.
      const code = err && typeof err === 'object' && 'code' in err ? err.code : undefined;
      if (typeof code === 'string' && code.startsWith('SQLITE_') && !code.startsWith('SQLITE_CONSTRAINT')) break;
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Several private checks could not finish.');
}
