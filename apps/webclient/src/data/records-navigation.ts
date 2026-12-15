import { isRecordsRowIncarnation, type RecordsPackRef } from '@recued/contracts';
import { serializeShellRoute, type ShellRoute } from '../shell/route.js';

export interface RecordsRecordAddress {
  owner: RecordsPackRef;
  entity: string;
  id: string;
  expected_incarnation?: string;
}

export const recordsRecordAddress = ({ owner, entity, id, expected_incarnation }: RecordsRecordAddress): string =>
  serializeShellRoute('data', 'records', owner.publisher, owner.pack_slug, entity, id,
    ...(expected_incarnation === undefined ? [] : ['incarnation', expected_incarnation]));

export const parseRecordsRecordAddress = (route: ShellRoute): RecordsRecordAddress | null => {
  const [tab, publisher, pack_slug, entity, id, marker, incarnation] = route.segments;
  if (route.surface !== 'data' || tab !== 'records' || !publisher?.trim() || !pack_slug?.trim() || !entity?.trim() || !id) return null;
  const address = { owner: { publisher, pack_slug }, entity, id };
  if (route.segments.length === 5) return address;
  return route.segments.length === 7 && marker === 'incarnation' && isRecordsRowIncarnation(incarnation)
    ? { ...address, expected_incarnation: incarnation } : null;
};

export const customerInvoiceRecordAddress = (id: string): string => recordsRecordAddress({ owner: { publisher: 'recued-core', pack_slug: 'invoice-book' }, entity: 'invoice', id });
