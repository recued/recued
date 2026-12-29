/** D-436. A private note about an exchange after the first relevant reply.
 * The reminder is a calendar day in the campaign's time zone. */
export const growthFollowLimit = 100;
interface FollowNote {
  work: string;
  question: string;
  next: string;
  date: string;
}
export interface GrowthFollowEntry extends FollowNote {
  id: string;
  reply: string;
  recorded: number;
  done?: number;
}
export type GrowthFollowData = GrowthFollowEntry[];
export interface GrowthFollowView {
  due: number;
  /** Only eligible conversations have a reply to continue. */
  items: {work:string; reply?:string; open?:string; due?:boolean}[];
}
export type GrowthFollowChange =
  | ({kind:'save'; corrects?:string} & FollowNote)
  | {kind:'done'|'remove'; work:string; id:string};
