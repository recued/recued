/** D-440. One private preview, never part of a saved campaign or staff view. */
export type GrowthProposalChange =
  | { kind: 'description'; description: string }
  | { kind: 'website'; website: string };

export interface GrowthProposedAudience {
  audience: string;
  /** A question to investigate, never a verified fact or an owner instruction. */
  question: string;
  /** The problem is the first public search topic. */
  problem: string;
  topics: string[];
  exclusions: string[];
}

export interface GrowthProposalView {
  /** No address for a description typed by the owner. */
  website?: string;
  evidence: string[];
  uncertainties: string[];
  competitors: string[];
  audiences: [GrowthProposedAudience, GrowthProposedAudience];
}
