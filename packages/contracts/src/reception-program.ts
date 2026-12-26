/** D-426 §§ 2, 5 — programs under Reception, one per word on this server. */
import type { HostnameSetProgramResponse } from './hostname.js';

/** Already served by Reception. New pages start with an underscore so an
 *  update can never claim a word an owner has chosen. */
export const RECEPTION_OWN_WORDS = [
  'approve', 'booking-intake', 'booking-offer', 'calendar-busy', 'claim', 'correction',
  'download', 'drop', 'intake', 'intake-details', 'lookup', 'manage', 'poll', 'procedure',
  'scheduling', 'session', 'status', 'task-handoff',
] as const;
const ownWords: ReadonlySet<string> = new Set(RECEPTION_OWN_WORDS);

export const RECEPTION_PROGRAM_LIMIT = 20;

export type ReceptionProgramWordError = 'word_invalid' | 'word_is_receptions';
export type ReceptionProgramErrorCode = ReceptionProgramWordError | 'port_is_recueds' | 'too_many';

/** Check the first segment as written, without decoding, folding or trimming. */
export const receptionProgramWordError = (word: unknown): ReceptionProgramWordError | null => {
  if (typeof word !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(word)) return 'word_invalid';
  return ownWords.has(word) ? 'word_is_receptions' : null;
};

export interface ReceptionProgram {
  word: string;
  port: number;
  enabled: boolean;
  created_at: number;
  updated_at: number;
}

export interface ReceptionProgramStatus {
  /** The Exposure switch, even when paused or the listener could not bind. */
  reception_public: boolean;
  /** Actual listener state, after a bind attempt on set. Listing only reads. */
  public_port: HostnameSetProgramResponse['public_port'];
}

export interface ReceptionProgramListResult extends ReceptionProgramStatus {
  programs: ReceptionProgram[];
}

export interface ReceptionProgramSetInput {
  word: string;
  port: number;
  /** Omitted keeps the current setting. A new path starts enabled. */
  enabled?: boolean;
}

export interface ReceptionProgramSetResult extends ReceptionProgramStatus {
  program: ReceptionProgram;
}

export interface ReceptionProgramRemoveInput {
  /** A well-formed word can be removed even if Reception reserves it now. */
  word: string;
}

export interface ReceptionProgramRemoveResult {
  removed: boolean;
}
