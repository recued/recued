/** Named contact addresses saved for composing new mail. */
export const CONTACT_RECIPIENT_GROUP_NAME_MAX = 120;
export const CONTACT_RECIPIENT_GROUP_MEMBER_MAX = 100;

export interface ContactRecipientGroupMember {
  /** Keep the chosen contact ID through merges and splits. */
  contact_id: string;
  email: string;
}

export interface ContactRecipientGroupMemberReview extends ContactRecipientGroupMember {
  name?: string;
  status: 'ready' | 'contact_missing' | 'address_unlinked';
}

export interface ContactRecipientGroupSummary {
  id: string;
  name: string;
  member_count: number;
}

export interface ContactRecipientGroup {
  id: string;
  name: string;
  revision: number;
  members: ContactRecipientGroupMemberReview[];
}

export interface ContactRecipientGroupSave {
  id: string;
  /** Zero creates a new group with this client-generated 128-bit ID. */
  expected_revision: number;
  name: string;
  members: ContactRecipientGroupMember[];
}

export interface ContactRecipientGroupDelete {
  id: string;
  expected_revision: number;
}
