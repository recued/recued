/** The read an event asks for: one at a time, and once more for what came in meanwhile.
 *
 *  After a break the web app is handed every event it missed, all at once. A night of devices coming and going is one
 *  list to read, not a hundred reads of it. `read` shows its own errors. */
export const readOnEvent = (read: () => Promise<void>): (() => void) => {
  let reading = false;
  let again = false;
  const run = async (): Promise<void> => {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    try {
      await read();
    } catch {
      /* `read` has shown it */
    }
    reading = false;
    if (!again) return;
    again = false;
    void run();
  };
  return () => { void run(); };
};
