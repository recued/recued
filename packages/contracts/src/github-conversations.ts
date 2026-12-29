/** D-434. Owner decisions are shared vocabulary. Neither workflow can query
 * the other one's records. Public feeds carry no assertion of a reply. */
export type ConversationState = 'needs_reply' | 'waiting' | 'promised' | 'resolved';
export interface ConversationChange {
  state: ConversationState;
  note?: string;
  /** Epoch milliseconds. Only a repository webhook can satisfy a tag. */
  due?: number;
  tag?: string;
}
export interface ConversationFollowUp extends ConversationChange {
  history: (ConversationChange & { at: number })[];
  /** New activity since the last decision. It never replaces a promise. */
  updated?: number;
  released?: number;
}

export interface GithubMessage {
  kind: 'discussion'|'issue';
  project: string;
  number: number;
  title: string;
  url: string;
  author: string;
  /** Based on this delivery and the owner's choices when it arrived. Older records have no classification. */
  actor?: 'owner'|'bot'|'other'|'unknown';
  /** Keep the outstanding incoming event visible even after quieter updates. */
  forReview?: true;
  excerpt: string;
  at: number;
  action: 'opened'|'edited'|'reopened'|'closed'|'answered'|'unanswered'|'deleted'|'comment'|'comment_edited'|'comment_deleted';
  commentId?: number;
}
export type GithubEvent = GithubMessage | {kind:'release';project:string;tag:string;at:number};
/** A quiet first update has no owner decision and no reminder. */
export function githubActivityOnly(follow:ConversationFollowUp):boolean {
  return follow.state==='waiting' && !follow.history.length && follow.due===undefined && follow.updated===undefined;
}
export interface GithubThread extends GithubMessage, ConversationFollowUp {
  id: string;
  ready: boolean;
  recent?: GithubMessage[];
}
export interface GithubSummary { ready:number; total:number; installed:boolean }
export interface GithubView {
  revision: number;
  threads: GithubThread[];
  /** Only in the private repository review. Absent on older servers. */
  ownLogins?: string[];
  now: number;
  installed: boolean;
}
export type GithubCommand =
  | { action:'get' }
  | { action:'identities'; revision:number; logins:string[] }
  | { action:'clear'; revision:number }
  | { action:'change'; revision:number; id:string; change:ConversationChange };

export const GITHUB_CONVERSATIONS_PACK='github-conversations';
export const GITHUB_CONVERSATIONS_RECIPE='track-github-conversations';

/** Only owners and repositories here, never arbitrary URL parts. In particular
 * never let a path segment, query, port or user-info change the feed address. */
export function githubDiscussionProject(raw:string):string|undefined {
  if(typeof raw!=='string') return;
  const match=/^(?:(?:https:\/\/)?(?:www\.)?github\.com\/)?([a-z\d](?:-?[a-z\d]){0,38})\/([\w.-]{1,100})\/?$/i.exec(raw.trim());
  if(!match || match[2]==='.' || match[2]==='..') return;
  return (match[1]+'/'+match[2]).toLowerCase();
}
export function githubDiscussionFeed(project:string):string {
  const name=githubDiscussionProject(project);
  if(!name) throw new Error('Enter a GitHub repository as owner/name.');
  return 'https://github.com/'+name+'/discussions.atom';
}
export function githubDiscussionUrl(raw:string):{project:string;number:number;url:string}|undefined {
  if(typeof raw!=='string') return;
  const match=/^https:\/\/github\.com\/([^/]+\/[^/]+)\/discussions\/([1-9]\d*)\/?$/i.exec(raw);
  if(!match) return;
  const project=githubDiscussionProject(match[1]!);
  const number=Number(match[2]);
  if(!project || !Number.isSafeInteger(number)) return;
  return {project,number,url:'https://github.com/'+project+'/discussions/'+number};
}

export const conversationLabels:Record<ConversationState,string> = {
  needs_reply:'Needs a reply', waiting:'Waiting', promised:'Promised', resolved:'Resolved',
};
export function githubConversation(url:string):boolean {
  try {
    const link=new URL(url);
    return link.origin==='https://github.com' && !link.username && !link.password &&
      !!githubDiscussionUrl(link.origin+link.pathname.replace('/issues/','/discussions/'));
  } catch { return false; }
}
