import { githubDiscussionProject, type GithubEvent, type GithubMessage } from '@recued/contracts';

function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function id(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function account(who:unknown) {
  if (!record(who) || typeof who.login!=='string' ||
      !/^[a-zA-Z0-9][\w.-]{0,99}(?:\[bot\])?$/i.test(who.login)) return;
  return {login:who.login, id:who.id, bot:who.type==='Bot' || /\[bot\]$/i.test(who.login)};
}

// The signed sender acted. A post's author is evidence about that action
// only at creation, never when someone edits, closes or reopens it.
function attribution(sender:unknown, author:unknown, creation:boolean):Pick<GithubMessage,'actor'|'author'> {
  const writer=creation ? account(author) : undefined;
  const who=sender===undefined ? writer : account(sender);
  if (!who) return {author:'',actor:'unknown'};
  // Do not silence a potentially incoming message on conflicting evidence.
  if (writer && (writer.login.toLowerCase()!==who.login.toLowerCase() ||
      (id(writer.id) && id(who.id) && writer.id!==who.id))) return {author:who.login,actor:'unknown'};
  return {author:who.login,actor:who.bot || writer?.bot ? 'bot' : 'other'};
}

function timestamp(value: unknown): number | undefined {
  // Date.parse also accepts local dates, bare numbers and overflowing days.
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return;
  const at = Date.parse(value);
  const day = value.slice(0, 10);
  if (at > 0 && new Date(day).toISOString().startsWith(day)) return at;
}

function plain(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  return value.slice(0, 4096)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<\/?[a-z][\w.-]*(?:\s[^>]*)?\/?>/gi, ' ')
    .replace(/!?\[([^\]]{0,300})\]\([^)\s]{0,600}\)/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}|>)\s+/gm, '').replace(/`|[*]{2}|~~/g, '')
    .replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()
    .slice(0, limit).replace(/[\ud800-\udbff]$/, '').trimEnd();
}

function actionFor(kind: GithubMessage['kind'], comment: boolean, action: unknown): GithubMessage['action'] | undefined {
  if (comment) {
    if (action === 'created') return 'comment';
    if (action === 'edited') return 'comment_edited';
    if (action === 'deleted') return 'comment_deleted';
    return;
  }
  if (action === (kind === 'issue' ? 'opened' : 'created')) return 'opened';
  if (action === 'edited' || action === 'closed' || action === 'reopened' || action === 'deleted') return action;
  if (kind === 'discussion' && (action === 'answered' || action === 'unanswered')) return action;
}

/** D-434. D-201 authenticates the JSON body. The event name comes from a
 * separate header, so check the subject and action together. Only project
 * and numeric identities from this delivery can contribute to the link. */
export function githubEvent(eventType: string, payload: unknown, project: string): GithubEvent | undefined {
  const expected = githubDiscussionProject(project);
  if (!expected || expected.indexOf('/') > 39 || !record(payload) || !record(payload.repository) ||
      'pull_request' in payload) return;
  const { full_name, id: repositoryId } = payload.repository;
  if (!id(repositoryId) || typeof full_name !== 'string' || full_name.toLowerCase() !== expected ||
      githubDiscussionProject(full_name) !== expected) return;

  if (eventType === 'release') {
    if (payload.action !== 'published' || !record(payload.release) ||
        'issue' in payload || 'discussion' in payload || 'comment' in payload) return;
    const { tag_name: tag, draft, published_at } = payload.release;
    const at = timestamp(published_at);
    // Same exact spelling as a promise. Never trim or truncate into a match.
    if (!at || (draft !== undefined && draft !== false) || typeof tag !== 'string' ||
        !tag || tag.length > 128 || /[\s\u0000-\u001f\u007f]/u.test(tag)) return;
    return { kind: 'release', project: expected, tag, at };
  }

  const kind = eventType === 'issues' || eventType === 'issue_comment' ? 'issue'
    : eventType === 'discussion' || eventType === 'discussion_comment' ? 'discussion' : undefined;
  if (!kind || 'release' in payload || ('issue' in payload && 'discussion' in payload)) return;
  const isComment = eventType === 'issue_comment' || eventType === 'discussion_comment';
  if (isComment !== ('comment' in payload)) return;
  const action = actionFor(kind, isComment, payload.action);
  const thread = payload[kind];
  if (!action || !record(thread) || 'pull_request' in thread || !id(thread.number)) return;
  const title = plain(thread.title, 180);
  const message = isComment ? payload.comment : thread;
  if (!title || !record(message)) return;
  let commentId: number | undefined;
  if (isComment) {
    if (!id(message.id)) return;
    commentId = message.id;
  }

  const creation = action === 'opened' || action === 'comment';
  let time = message.updated_at;
  if (creation) time = message.created_at ?? time;
  if (action === 'closed') time = thread.closed_at ?? time;
  if (action === 'answered') time = thread.answer_chosen_at ?? time;
  // A deleted comment's own updated_at may still be the time of its last edit.
  if (action === 'comment_deleted') time = thread.updated_at ?? time;
  const at = timestamp(time);
  if (!at) return;

  const deleted = action === 'deleted' || action === 'comment_deleted';
  const url = 'https://github.com/' + expected + '/' + kind + 's/' + thread.number;
  return {
    kind, project: expected, number: thread.number, title, url, ...attribution(payload.sender,message.user,creation),
    excerpt: deleted ? '' : plain(message.body, 350), at, action,
    ...(commentId !== undefined && { commentId }),
  };
}
