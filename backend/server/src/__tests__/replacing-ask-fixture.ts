/** The coordinator's `replaceAsk` over a double of the notification block: what `take` raises stands, and only then is
 *  the ask it replaces withdrawn. Nobody answers between the two here; `d-177-batch-answer-race.test.ts` drives the block. */
export const replacingAsk = (cancelAsk: (ask_id: string) => Promise<unknown>) =>
  async (ask_id: string, take: () => Promise<boolean>): Promise<'replaced' | 'kept'> => {
    if (!await take()) return 'kept';
    await cancelAsk(ask_id);
    return 'replaced';
  };
