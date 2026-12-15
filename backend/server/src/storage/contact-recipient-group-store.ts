import type Database from 'better-sqlite3';
import {
  RpcError,
  type ContactRecipientGroup,
  type ContactRecipientGroupDelete,
  type ContactRecipientGroupMember,
  type ContactRecipientGroupMemberReview,
  type ContactRecipientGroupSave,
  type ContactRecipientGroupSummary,
} from '@recued/contracts';

interface GroupRow {
  id: string;
  name: string;
  revision: number;
  members: string;
  deleted: number;
}

export const createContactRecipientGroupStore = (
  db: Database.Database,
  reviewMember: (member: ContactRecipientGroupMember) => ContactRecipientGroupMemberReview,
) => {
  db.exec(`CREATE TABLE IF NOT EXISTS contact_recipient_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    revision INTEGER NOT NULL,
    members TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  )`);
  const readRow = db.prepare('SELECT * FROM contact_recipient_groups WHERE id = ?');
  const listRows = db.prepare(`SELECT id, name, json_array_length(members) AS member_count
    FROM contact_recipient_groups WHERE deleted = 0 ORDER BY name COLLATE NOCASE, id`);
  const write = db.prepare(`INSERT INTO contact_recipient_groups (id, name, revision, members)
    VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
      name = excluded.name, revision = excluded.revision, members = excluded.members`);
  // Retire the ID so a delayed create retry cannot bring back a deleted group.
  const removeRow = db.prepare(`UPDATE contact_recipient_groups SET deleted = 1,
    name = '', members = '[]', revision = revision + 1 WHERE id = ?`);
  const row = (id: string) => readRow.get(id) as GroupRow | undefined;
  const review = ({ id, name, revision, members }: GroupRow): ContactRecipientGroup => ({
    id, name, revision, members: (JSON.parse(members) as ContactRecipientGroupMember[]).map(reviewMember),
  });
  const conflict = () => new RpcError('conflict', 'This recipient group changed. Reload it and review the current members.', 409);
  const get = db.transaction((id: string): ContactRecipientGroup => {
    const group = row(id);
    if (!group || group.deleted) throw new RpcError('not_found', 'This recipient group is no longer available.', 404);
    return review(group);
  });
  const save = db.transaction((request: ContactRecipientGroupSave): ContactRecipientGroup => {
    const { id, name, expected_revision, members } = request;
    const previous = row(id);
    const serialized = JSON.stringify(members);
    const revision = previous?.revision ?? 0;
    if (previous?.deleted) throw conflict();
    if (previous && previous.name === name && previous.members === serialized
      && (expected_revision === revision || expected_revision === revision - 1)) {
      return review(previous);
    }
    if (expected_revision !== revision) throw conflict();
    const reviewed = members.map(reviewMember);
    const unavailable = reviewed.find(member => member.status !== 'ready');
    if (unavailable) {
      throw new RpcError('bad_request', `Review ${unavailable.email}. That address is no longer linked to the selected contact.`, 400);
    }
    write.run(id, name, revision + 1, serialized);
    return { id, name, revision: revision + 1, members: reviewed };
  });
  const remove = db.transaction(({ id, expected_revision }: ContactRecipientGroupDelete) => {
    const previous = row(id);
    if (!previous || previous.deleted) return { deleted: true };
    if (previous.revision !== expected_revision) throw conflict();
    removeRow.run(id);
    return { deleted: true };
  });
  return {
    list: (): ContactRecipientGroupSummary[] => listRows.all() as ContactRecipientGroupSummary[],
    get: (id: string) => get(id),
    save: save.immediate,
    remove: remove.immediate,
  };
};

export type ContactRecipientGroupStore = ReturnType<typeof createContactRecipientGroupStore>;
