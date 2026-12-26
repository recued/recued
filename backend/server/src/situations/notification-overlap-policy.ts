import type { SituationCluster, SituationItem } from '@recued/contracts';

/** An occasion's own reminder that an item carries: its clock, or a contact's birthday or a yearly event the clock was
 * folded into (`query.ts`, `represents`), which keeps it among its evidence. */
export const occasionReminderOf = (item: Pick<SituationItem, 'ref' | 'evidence'>): { occasion_id: string; rule_id: string } | undefined => {
  const refs = item.ref.collection === 'occasion' ? [item.ref] : item.ref.collection === 'contact' || item.ref.collection === 'calendar' ? item.evidence : [];
  const clock = refs.find(ref => ref.collection === 'occasion' && ref.field?.startsWith('rules.') === true && ref.field.length > 'rules.'.length);
  return clock && { occasion_id: clock.id, rule_id: clock.field!.slice('rules.'.length) };
};

/** Clock schedules own their reminders, including when the shared query has
 * replaced a rule fact with its canonical commitment, or with the contact's
 * birthday it stands for. Names and dates never establish that two records are
 * the same obligation. */
export const selectDayOfClusterItems = (
  items: readonly SituationItem[],
  isRuleCommitment: (id: string) => boolean,
): readonly SituationItem[] | null => {
  if (!items.length) return null;
  const ownsReminder = (item: SituationItem): boolean => {
    const { collection, id, field } = item.ref;
    if (collection === 'commitment') return field === undefined && item.kind === 'commitment' && isRuleCommitment(id);
    // 2026-12-25 — "Mia Reyes · birthday · Sat 2 Jan" stood in "Due today" the morning "Mia Reyes’s birthday is today." came.
    if (collection === 'contact' || collection === 'calendar') return occasionReminderOf(item) !== undefined;
    if (!field?.startsWith('rules.') || field.length === 'rules.'.length) return false;
    return collection === 'asset' && item.kind === 'asset_rule'
      || collection === 'occasion' && (item.kind === 'occasion' || item.kind === 'occasion_rule');
  };
  const owned = items.map(ownsReminder);
  if (!owned.some(Boolean)) return items;
  // A related label alone adds no reason to interrupt. A separate due item,
  // collision, missing fact or derived travel check can carry the clock as
  // context. The clock remains available in Today and the overview either way.
  const reason = items.find((item, index) => !owned[index] && (item.kind === 'travel_validity'
    || item.reasons.some(reason => reason === 'due' || reason === 'collides' || reason === 'missing')));
  // Keep the independent reason when high-ranked clocks fill the item cap.
  return reason ? [reason, ...items.filter(item => item !== reason)] : null;
};

export const shouldSendDayOfCluster = (cluster: SituationCluster, isRuleCommitment: (id: string) => boolean): boolean =>
  selectDayOfClusterItems(cluster.items, isRuleCommitment) !== null;
