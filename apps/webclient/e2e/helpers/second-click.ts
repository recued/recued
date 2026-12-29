import type { Page } from '@playwright/test';

/** The time a person needs before a click means something new. Two clicks on one spot within half a second are one act to an
 *  approval, and so is one on the next approval within a second of answering the one before it there
 *  (`answerClickCounts`). A test is faster than that. */
export const untilRead = (page: Page): Promise<void> => page.waitForTimeout(1_100);
