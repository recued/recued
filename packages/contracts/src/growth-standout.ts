/** D-436. Private, hand-entered observations. These never become campaign finds. */
export const growthStandoutMetrics = {likes:'Likes', replies:'Replies', reposts:'Reposts', views:'Views'} as const;
export const growthStandoutLimits = {min:5, max:30, posts:50, lesson:500, ageHours:8760, count:1_000_000_000_000} as const;

export interface GrowthStandoutInput {
  url:string;
  publisher:string;
  /** One metric and observation age for the entire sample, including this post. */
  metric:keyof typeof growthStandoutMetrics;
  ageHours:number;
  count:number;
  prior:number[];
  lesson:string;
}
export interface GrowthStandoutData {
  posts:(GrowthStandoutInput & {id:string})[];
}
export interface GrowthStandoutView {
  posts:(GrowthStandoutInput & {id:string; median:number; lower:number; tied:number})[];
}
export type GrowthStandoutChange =
  | {kind:'save'; id?:string; input:GrowthStandoutInput; comparable:true}
  | {kind:'remove'; id:string};
