/** D-410 slice 10, step 2d — when a call held for its time must have gone by (spec §4.1: "An action whose deadline
 *  falls before its message asks at once instead: a booking for this afternoon cannot wait for the evening").
 *
 *  The owner's ruling (2026-12-08): booking times only, the ones Recued already holds, so nothing the model writes
 *  sets one. A booking made or moved: its own start. A cancel, a move, or any other call of a booking case, a reply
 *  among them: the start of the booking the case keeps. The earliest still ahead counts: a booking already past is
 *  no deadline, since a call after it is about something else. A call of any other case has none. */
import { AI_AUTOMATION_BOOK_TOOL, bookingInstant, type AiAutomationBookingKept, type Checkpoint } from '@recued/contracts';

export const notifyFirstDeadlineOf = (input: {
  /** The held call, as its hold keeps it: a booking call's own start is in its arguments. */
  readonly raw_op: Checkpoint['raw_op'];
  /** The booking its case keeps, when its case is a booking case. */
  readonly booking: AiAutomationBookingKept | undefined;
  readonly now: number;
}): number | undefined => {
  const times: number[] = [];
  if (input.booking !== undefined) times.push(input.booking.start);
  const raw = input.raw_op;
  if (raw?.tier1_tool === AI_AUTOMATION_BOOK_TOOL) {
    const args = raw.op_args;
    const start = args.action === 'book' || args.action === 'move' ? bookingInstant(args.start) : undefined;
    if (start !== undefined) times.push(start);
  }
  const ahead = times.filter((at) => Number.isFinite(at) && at > input.now);
  return ahead.length > 0 ? Math.min(...ahead) : undefined;
};
