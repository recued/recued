/** Workshop routes are independent of public customer pages. A binding belongs
 * to exactly one hostname, application and installation. The local TLS key
 * is returned once to the paired local installer. */
import type { HostnameSetProgramResponse } from './hostname.js';

export interface StaffProgram {
  hostname: string;
  word: string;
  port: number;
  id: string;
}
export interface StaffProgramSetInput extends StaffProgram {
  public_port: number;
}
export interface StaffProgramRemoveInput {
  word: string;
  hostname: string;
  id: string;
}
export interface StaffProgramListResult {
  programs: StaffProgram[];
  public_port: HostnameSetProgramResponse['public_port'];
}
export type StaffProgramSetResult = Pick<StaffProgramListResult, 'public_port'> & { secret: string };
export interface StaffProgramRemoveResult { removed: boolean }

export const isStaffWord = (word: unknown): word is string =>
  typeof word === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(word);
