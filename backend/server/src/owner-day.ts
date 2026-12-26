/** What day it is for the owner, in the words an AI is told it in: "Friday, 25 December 2026". */
export const ownerDay = (now: number, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
