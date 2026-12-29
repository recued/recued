import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  GITHUB_CONVERSATIONS_PACK as pack, GITHUB_CONVERSATIONS_RECIPE as recipe,
  RpcError, githubActivityOnly, githubDiscussionProject, type ConversationFollowUp, type GithubCommand, type GithubEvent,
  type GithubMessage, type GithubSummary, type GithubView,
} from '@recued/contracts';
import type { ContractStore } from '../storage/contract-store.js';
import type { RecipeStore } from '../recipe-store.js';
import type { ScopedWebhookEventReader } from '../webhook-recipe-consumer.js';
import { decryptSync, encryptSync } from '../storage/secret-text.js';
import { fields } from './resolve-request.js';
import { decideFollowUp, needsFollowUp } from './conversation-follow-up.js';
import { githubEvent } from './github-event.js';

export function githubInstalled(contracts:Pick<ContractStore,'get'>,recipes:Pick<RecipeStore,'getStored'>) {
  return () => {
    const row=contracts.get('installed_pack',[pack])?.value as Record<string,unknown>|undefined;
    const stored=recipes.getStored(recipe);
    return row?.pack_slug===pack && row.publisher==='recued-core' && row.version==='1' &&
      stored?.publisher_id==='recued-core' && stored.pack_slug===pack;
  };
}

interface Thread {
  id:string;
  repository:number;
  latest:GithubMessage;
  recent:GithubMessage[];
  follow:ConversationFollowUp;
  tagChosenAt?:number;
}
interface Book {
  revision:number;
  threads:Thread[];
  seen:string[];
  cleared?:number;
  ownLogins?:string[];
}
interface Options {
  db:Database.Database;
  workspace:string;
  key:()=>Uint8Array|null;
  installed:()=>boolean;
  now?:()=>number;
}
function blocked():never {
  throw new RpcError('forbidden','GitHub Conversations needs the installed pack, an unlocked server and an authorized repository webhook.',403);
}
function stale():never {
  throw new RpcError('conflict','The conversation changed. Reload to see the latest reply.',409);
}

function readLogins(raw:unknown):string[] {
  if (!Array.isArray(raw) || raw.length>10) throw new RpcError('bad_request','Enter up to 10 GitHub usernames.',400);
  const names=new Set<string>();
  for (const value of raw) {
    const name=typeof value==='string'?value.trim().replace(/^@/,''):'';
    if (name.length>39 || !/^[a-z\d](?:-?[a-z\d])*$/i.test(name))
      throw new RpcError('bad_request','Enter GitHub usernames, one per line or separated by commas.',400);
    names.add(name.toLowerCase());
  }
  return [...names];
}

function incoming(message:GithubMessage) {
  if (message.actor==='owner' || message.actor==='bot') return false;
  return message.action==='opened' || message.action==='comment' ||
    message.action==='reopened' || message.action==='unanswered';
}

function update(book:Book,repository:number,message:GithubEvent,received:number):boolean {
  if (message.kind==='release') {
    let changed=false;
    for (const t of book.threads) {
      const f=t.follow;
      if (t.repository!==repository || t.latest.project!==message.project || f.state!=='promised' ||
          f.tag!==message.tag || f.released!==undefined) continue;
      // GitHub publication times have second precision. Never fulfill a new
      // promise with an older tag replayed from a previous delivery.
      const promised=t.tagChosenAt??f.history[0]!.at;
      if (received<promised || message.at<Math.floor(promised/1000)*1000) continue;
      f.released=message.at;
      changed=true;
    }
    return changed;
  }

  const thread=book.threads.find(t=>t.repository===repository && t.latest.project===message.project &&
    t.latest.kind===message.kind && t.latest.number===message.number);
  if (message.actor==='other' && book.ownLogins?.includes(message.author.toLowerCase())) message.actor='owner';
  const review=incoming(message);
  const deletion=message.action==='comment_deleted'||message.action==='deleted';
  if (!thread) {
    if (deletion) return false;
    if (book.threads.length>=100) {
      // Prefer a history-only thread. Quiet traffic cannot displace a
      // decision or crowd an incoming question out of the review.
      let settled=book.threads.findLastIndex(t=>githubActivityOnly(t.follow));
      if (settled<0 && !review) return false;
      if (settled<0) settled=book.threads.findLastIndex(t=>t.follow.state==='resolved' && !t.follow.updated);
      if (settled<0) throw new RpcError('conflict','Resolve a GitHub conversation to make room, then retry this delivery.',409);
      book.threads.splice(settled,1);
    }
    if (review) message.forReview=true;
    book.threads.unshift({id:randomUUID(),repository,latest:message,recent:[],follow:{state:review?'needs_reply':'waiting',history:[]}});
    return true;
  }
  const previous=[thread.latest,...thread.recent];
  const sameComment=(m:GithubMessage)=>message.commentId!==undefined && m.commentId===message.commentId;
  if (previous.some(m=>m.action===message.action && m.at===message.at && m.commentId===message.commentId &&
    m.author===message.author && m.excerpt===message.excerpt && m.title===message.title)) return false;
  // A newer bot update can arrive before the actual question. Keep that
  // question without replacing a later reply or undoing an owner decision.
  if (message.at<thread.latest.at) {
    if (message.action==='comment_deleted' && thread.recent.some(sameComment)) {
      thread.recent=thread.recent.filter(m=>!sameComment(m));
      return true;
    }
    if (!review || message.at<=(thread.follow.history[0]?.at??0) ||
        previous.some(m=>m.at>=message.at && (incoming(m)||m.action==='deleted'))) return false;
  }
  if (message.action==='comment' && previous.some(sameComment)) return false;
  if (review) {
    for (const m of previous) delete m.forReview;
    message.forReview=true;
    // Only a new decision may remove a reminder. A dated wait or promise
    // comes back for review with its original date, note and tag intact.
    const follow=thread.follow;
    if (follow.state==='resolved' || (follow.state==='waiting' && follow.due===undefined)) follow.state='needs_reply';
    follow.updated=received;
  }
  const messages=message.action==='deleted'?[message]:[message,...previous.filter(m=>!sameComment(m))];
  messages.sort((a,b)=>b.at-a.at);
  thread.latest=messages[0]!;
  thread.recent=messages.slice(1,5);
  // Keep the latest outstanding question within the existing five excerpts.
  const pending=messages[5];
  if (pending?.forReview) thread.recent[3]=pending;
  book.threads.splice(book.threads.indexOf(thread),1);
  book.threads.unshift(thread);
  return true;
}

/** D-434. Only the paired owner's RPC can read this projection. A dispatch
 * can append its own verified event and gets no thread, count or owner data. */
export function createGithubConversations(options:Options) {
  const {db,workspace,installed}=options;
  const clock=options.now??Date.now;
  db.exec(`CREATE TABLE IF NOT EXISTS automation_github_conversations (
    workspace TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL
  )`);
  const select=db.prepare('SELECT revision,payload FROM automation_github_conversations WHERE workspace=?');
  const save=db.prepare(`INSERT INTO automation_github_conversations (workspace,revision,payload) VALUES (?,?,?)
    ON CONFLICT(workspace) DO UPDATE SET revision=excluded.revision,payload=excluded.payload`);
  const aad=(revision:number)=>JSON.stringify(['github-conversations-v1',workspace,revision]);
  function read(key:Uint8Array):Book {
    const row=select.get(workspace) as {revision:number;payload:string}|undefined;
    if (!row) return {revision:0,threads:[],seen:[]};
    return JSON.parse(decryptSync(row.payload,key,aad(row.revision))) as Book;
  }
  function write(book:Book,key:Uint8Array) {
    book.revision++;
    save.run(workspace,book.revision,encryptSync(JSON.stringify(book),key,aad(book.revision)));
  }
  function summary():GithubSummary|undefined {
    const key=options.key();
    if (!key) return;
    const {threads,ownLogins}=read(key);
    const present=installed();
    if (!present && !threads.length && !ownLogins?.length) return;
    const now=clock();
    return {installed:present,total:threads.length,ready:threads.filter(t=>needsFollowUp(t.follow,now)).length};
  }
  function view(book:Book,now:number):GithubView {
    return {installed:installed(),revision:book.revision,now,ownLogins:book.ownLogins??[],
      threads:book.threads.map(({id,latest,recent,follow})=>({
        id,...latest,...follow,recent,ready:needsFollowUp(follow,now),
      })).sort((a,b)=>Number(b.ready)-Number(a.ready)||b.at-a.at)};
  }
  function command(raw:GithubCommand):GithubView {
    const key=options.key()??blocked();
    fields(raw,raw?.action==='get'?['action']:raw?.action==='clear'?['action','revision']:
      raw?.action==='identities'?['action','revision','logins']:['action','revision','id','change']);
    if (raw.action==='get') return view(read(key),clock());
    if (raw.action!=='change' && raw.action!=='clear' && raw.action!=='identities')
      throw new RpcError('bad_request','Choose a GitHub review action.',400);
    return db.transaction(()=>{
      const book=read(key);
      if (raw.revision!==book.revision) return stale();
      const now=clock();
      if (raw.action==='clear') {
        book.threads=[];
        book.seen=[];
        delete book.ownLogins;
        book.cleared=now;
      } else if (raw.action==='identities') {
        book.ownLogins=readLogins(raw.logins);
      } else {
        const t=book.threads.find(t=>t.id===raw.id);
        if (!t) return stale();
        const next=decideFollowUp(t.follow,raw.change,now,true);
        // Editing the note is still the same promise, even if approval of
        // the release delivery is pending or its reminder is already due.
        if (!next.tag) delete t.tagChosenAt;
        else if (next.tag!==t.follow.tag) t.tagChosenAt=now;
        else {
          t.tagChosenAt??=t.follow.history[0]!.at;
          if (t.follow.released!==undefined) next.released=t.follow.released;
        }
        for (const m of [t.latest,...t.recent]) delete m.forReview;
        t.follow=next;
      }
      write(book,key);
      return view(book,now);
    }).immediate();
  }
  async function track(reader:ScopedWebhookEventReader,scope:Parameters<ScopedWebhookEventReader['read']>[0],project:string) {
    const expected=githubDiscussionProject(project);
    if (!expected || scope.recipe_id!==recipe || !installed() || !options.key()) return blocked();
    // The D-201 reader checks current dispatch, binding and payload grant
    // both before and after decryption, including retries after an uninstall.
    const {event,delivery,payload}=await reader.read(scope);
    if (!installed() || event.event_id!==scope.event_ref || event.delivery_id!==delivery.delivery_id ||
        event.ingress_id!==delivery.ingress_id || delivery.profile_id!=='github.webhook.v1' ||
        delivery.transport_assurance!=='authenticated' || delivery.environment!=='live' ||
        delivery.minimum_source_truth_policy!=='delivery_payload_allowed') return blocked();
    const key=options.key()??blocked();
    const repository=(payload as {repository?:{id?:unknown}}|null)?.repository?.id;
    const message=githubEvent(event.provider_event_type,payload,expected);
    if (!message || typeof repository!=='number' || !Number.isSafeInteger(repository) || repository<=0)
      return {accepted:false};
    db.transaction(()=>{
      const book=read(key);
      if (book.seen.includes(event.event_id) || (book.cleared!==undefined && delivery.received_at<=book.cleared)) return;
      if (!update(book,repository,message,delivery.received_at)) return;
      book.seen=[event.event_id,...book.seen].slice(0,512);
      write(book,key);
    }).immediate();
    return {accepted:true};
  }
  return {summary,command,track};
}
export type GithubConversations=ReturnType<typeof createGithubConversations>;
