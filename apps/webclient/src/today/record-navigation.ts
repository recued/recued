import type { TaskBlockerTodayOrigin } from '../data/task-blocker-navigation.js';

export interface TodayRecordOrigin extends Omit<TaskBlockerTodayOrigin, 'owner' | 'dependency'> {
  href: string;
  row?: string;
  clientWork?: boolean;
  dueChoices: readonly string[];
  onHoldOpen?: boolean;
  reminderActions?: string;
}

/** An ordinary record link owns this return for the lifetime of one paired app boot. */
export const createTodayRecordNavigation = () => {
  let visit: { origin: TodayRecordOrigin; opened: boolean } | undefined;
  return {
    remember(origin: TodayRecordOrigin) {
      visit = { origin: { ...origin, expanded: [...origin.expanded], dueChoices: [...origin.dueChoices] }, opened: false };
    },
    route(hash: string) {
      if (!visit) return;
      if (hash === visit.origin.href) visit.opened = true;
      else if (hash !== '#today' && hash !== '#data/today') visit = undefined;
    },
    restoreToday() {
      const origin = visit?.opened ? visit.origin : undefined;
      visit = undefined;
      return origin;
    },
  };
};

export type TodayRecordNavigation = ReturnType<typeof createTodayRecordNavigation>;
