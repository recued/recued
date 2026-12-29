import { describe, expect, it } from 'vitest';
import { decodeGitHubWebhookPayload } from '../../connections/providers/github-webhook-protocol.js';
import { githubEvent } from '../github-event.js';

const project = 'maker-lab/roster.app';
const repo = { id: 811, full_name: 'Maker-Lab/Roster.App' };
const created = '2026-11-02T09:15:00Z';
const updated = '2026-11-05T13:15:00Z';
const thread = {
  id: 98, number: 42, title: 'Rota changes', body: 'A question', user: { login: 'ana' },
  created_at: created, updated_at: updated, html_url: 'https://example.invalid/misleading',
};
const comment = {
  id: 5_300_000_001, user: { login: 'helper[bot]' }, body: 'A reply',
  created_at: '2026-11-04T13:15:00Z', updated_at: updated,
  html_url: 'https://example.invalid/another-comment',
};
const envelope = { repository: repo, sender: { login: 'editor' }, action: 'opened', issue: thread };

describe('GitHub conversation events', () => {
  it('uses the repository and thread number, never the delivery addresses or database ID', () => {
    const decoded = decodeGitHubWebhookPayload(Buffer.from(JSON.stringify(envelope)));
    expect(githubEvent('issues', decoded, 'MAKER-LAB/roster.app')).toEqual({
      kind: 'issue', project, number: 42, title: 'Rota changes', author: 'editor', actor: 'unknown', excerpt: 'A question',
      action: 'opened', at: Date.parse(created), url: 'https://github.com/maker-lab/roster.app/issues/42',
    });
    expect(githubEvent('discussion', { repository: repo, discussion: thread, action: 'created' }, project))
      .toMatchObject({ kind: 'discussion', number: 42, author: 'ana', action: 'opened', at: Date.parse(created),
        url: 'https://github.com/maker-lab/roster.app/discussions/42' });
  });

  it('keeps the comment identity separate from the thread link and attributes edits to the sender', () => {
    const issue = { repository: repo, issue: thread, action: 'created', comment };
    expect(githubEvent('issue_comment', issue, project)).toEqual({
      kind: 'issue', project, number: 42, title: thread.title, author: 'helper[bot]', actor: 'bot', excerpt: 'A reply',
      action: 'comment', commentId: comment.id, at: Date.parse(comment.created_at),
      url: 'https://github.com/maker-lab/roster.app/issues/42',
    });
    const discussion = { repository: repo, sender: { login: 'moderator' }, action: 'edited', discussion: thread, comment };
    expect(githubEvent('discussion_comment', discussion, project)).toMatchObject({
      kind: 'discussion', action: 'comment_edited', commentId: comment.id, excerpt: 'A reply',
      author: 'moderator', at: Date.parse(updated), url: 'https://github.com/maker-lab/roster.app/discussions/42',
    });
  });

  it('keeps a deleted reply distinct from a deleted thread and uses the thread change time', () => {
    const delivery = { ...envelope, action: 'deleted', comment: { ...comment, updated_at: comment.created_at } };
    expect(githubEvent('issues', delivery, project)).toBeUndefined();
    expect(githubEvent('issue_comment', delivery, project)).toMatchObject({
      action: 'comment_deleted', commentId: comment.id, author: 'editor', excerpt: '', at: Date.parse(updated),
      url: 'https://github.com/maker-lab/roster.app/issues/42',
    });
  });

  it('distinguishes a change from creation, including closing and choosing an answer', () => {
    const changed = '2026-11-05T11:00:00Z';
    const item = { ...thread, closed_at: changed, answer_chosen_at: changed };
    for (const [action, at] of [['closed', changed], ['reopened', updated], ['edited', updated]] as const) {
      expect(githubEvent('issues', { ...envelope, issue: item, action }, project))
        .toMatchObject({ action, author: 'editor', at: Date.parse(at) });
    }
    for (const [action, at] of [['answered', changed], ['unanswered', updated]] as const) {
      expect(githubEvent('discussion', { repository: repo, sender: { login: 'alex' }, discussion: item, action }, project))
        .toMatchObject({ action, author: 'alex', at: Date.parse(at) });
    }
    expect(githubEvent('issues', { ...envelope, action: 'deleted' }, project))
      .toMatchObject({ action: 'deleted', excerpt: '' });
  });

  it('ignores other projects, noncanonical payload names and untrusted path parts', () => {
    for (const full_name of ['other/roster.app', 'maker-lab/other', 'maker-lab/roster.app/',
      'https://github.com/' + project, ' ' + project, project + '?q', undefined]) {
      expect(githubEvent('issues', { ...envelope, repository: { ...repo, full_name } }, project)).toBeUndefined();
    }
    for (const name of ['org/..', 'org/.', 'org/name#other', 'org/x/y', 'org/re%2Fpo', 'org\\owner/repo',
      'a-'.repeat(20) + 'a/name']) {
      expect(githubEvent('issues', { ...envelope, repository: { ...repo, full_name: name } }, name)).toBeUndefined();
    }
  });

  it('rejects pull request threads and comments, mismatched bodies and unrelated actions', () => {
    const pr = { ...envelope, issue: { ...thread, pull_request: {} } };
    expect(githubEvent('issues', pr, project)).toBeUndefined();
    expect(githubEvent('issue_comment', { ...pr, comment, action: 'created' }, project)).toBeUndefined();
    expect(githubEvent('pull_request', envelope, project)).toBeUndefined();
    expect(githubEvent('discussion', { ...envelope, action: 'created' }, project)).toBeUndefined();
    expect(githubEvent('discussion', { ...envelope, action: 'edited', discussion: thread }, project)).toBeUndefined();
    expect(githubEvent('issues', { ...envelope, action: 'answered' }, project)).toBeUndefined();
    expect(githubEvent('issues', { ...envelope, action: 'labeled' }, project)).toBeUndefined();
    expect(githubEvent('issue_comment', { ...envelope, action: 'created' }, project)).toBeUndefined();
    for (const raw of [null, false, '', [], { repository: repo }, Object.create(envelope)]) {
      expect(githubEvent('issues', raw, project)).toBeUndefined();
    }
  });

  it('rejects ambiguous identities and invalid dates instead of assigning a different event', () => {
    for (const bad of [0, -1, 2.5, 2 ** 53, '42', '42/other', null, undefined]) {
      expect(githubEvent('issues', { ...envelope, repository: { ...repo, id: bad } }, project)).toBeUndefined();
      expect(githubEvent('issues', { ...envelope, issue: { ...thread, number: bad } }, project)).toBeUndefined();
      expect(githubEvent('issue_comment', { ...envelope, action: 'created', comment: { ...comment, id: bad } }, project))
        .toBeUndefined();
    }
    for (const created_at of ['yesterday', '1', '2026-02-30T12:30:00Z', '2026-11-05T13:15:00']) {
      expect(githubEvent('issues', { ...envelope, issue: { ...thread, created_at } }, project)).toBeUndefined();
    }
  });

  it('keeps unattributed activity without blaming the opener or the original commenter', () => {
    expect(githubEvent('issues', { repository: repo, issue: thread, action: 'reopened' }, project))
      .toMatchObject({action:'reopened',author:'',actor:'unknown'});
    expect(githubEvent('issue_comment', { repository: repo, issue: thread, action: 'edited', comment }, project))
      .toMatchObject({action:'comment_edited',author:'',actor:'unknown'});
    for (const sender of [null, {}, { login: '@editor' }, { login: 'two names' }, { login: 12 }]) {
      expect(githubEvent('issues', { ...envelope, sender }, project)).toMatchObject({author:'',actor:'unknown'});
    }
    expect(githubEvent('issues', { repository: repo, issue: { ...thread, user: null }, action: 'opened' }, project))
      .toMatchObject({author:'',actor:'unknown'});
  });

  it('uses the acting account, never a display name, a role or words in a message, to identify bots',()=>{
    const payload={...envelope,action:'reopened',issue:{...thread,user:{login:'helper[bot]'},body:'via mirror[bot]'}};
    expect(githubEvent('issues',{...payload,sender:{login:'robOt',name:'helper[bot]',type:'User'},
      author_association:'OWNER'},project)).toMatchObject({actor:'other',author:'robOt'});
    expect(githubEvent('issues',{...payload,sender:{login:'robot',type:'Bot'}},project))
      .toMatchObject({actor:'bot',author:'robot'});
    const creation={...envelope,action:'created',comment};
    expect(githubEvent('issue_comment',{...creation,sender:{login:'editor',type:'Bot'}},project))
      .toMatchObject({actor:'unknown'});
    expect(githubEvent('issue_comment',{...creation,sender:{login:'helper[bot]',id:123},
      comment:{...comment,user:{...comment.user,id:456}}},project)).toMatchObject({actor:'unknown'});
  });

  it('keeps comparisons in plain text and identifies the actor when the post author is absent', () => {
    const issue = { ...thread, body: 'Only when min < 2 and max > 3', user: null };
    expect(githubEvent('issues', { ...envelope, issue }, project)).toMatchObject({ excerpt: issue.body, author: 'editor' });
  });

  it('keeps plain bounded text and never copies hidden markup or extra fields', () => {
    const body = '<!-- notes --> **Look** at [this](https://example.invalid) <b>now</b>\n' + '🚲'.repeat(8_000);
    const issue = { ...thread, title: 'Rota\u0000\n\u202echanges', body, extra: 'unrelated' };
    const event = githubEvent('issues', { ...envelope, issue }, project);
    expect(event?.kind).toBe('issue');
    if (!event || event.kind === 'release') throw Error('missing issue');
    expect(event.title).toBe('Rota changes');
    expect(event.excerpt).toMatch(/^Look at this now 🚲/);
    expect(event.excerpt.length).toBeLessThanOrEqual(350);
    expect(event.excerpt).not.toMatch(/[\uD800-\uDBFF]$/);
    expect(JSON.stringify(event)).not.toMatch(/unrelated|notes|example\.invalid/);
    expect(githubEvent('issues', { ...envelope, issue: { ...thread, body: null } }, project))
      .toMatchObject({ excerpt: '' });
  });

  it('reports only an actual publication and preserves the exact release tag', () => {
    const release = { id: 55, draft: false, tag_name: 'releases/V2.0-rc.3', published_at: updated, created_at: created };
    const event = { repository: repo, release, action: 'published' };
    expect(githubEvent('release', event, project))
      .toEqual({ kind: 'release', project, tag: release.tag_name, at: Date.parse(updated) });
    for (const change of [{ action: 'created' }, { action: 'unpublished' }, { repository: { full_name: 'org/other' } },
      { release: { ...release, draft: true } }, { release: { ...release, published_at: null } },
      ...['', ' v1', 'v1\n', 'tag\u0000name', 'x'.repeat(500)].map(tag_name => ({ release: { ...release, tag_name } }))]) {
      expect(githubEvent('release', { ...event, ...change }, project)).toBeUndefined();
    }
  });
});
