import { isDeepStrictEqual } from 'node:util';
import type { RecipeDefinition } from '@recued/contracts';

export const githubCommentsId = 'check-audience-issue';
export const commentLimit = 10;
const issueTemplate = 'https://api.github.com/repos/{{step.encoded_project_owner}}/{{step.encoded_project}}/issues/{{step.encoded_number}}';
const commentsTemplate = issueTemplate + '/comments?per_page=' + commentLimit + '&page={{step.encoded_page}}';

export function validIssueRecipe(recipe: RecipeDefinition | null) {
  if (recipe?.recipe_id !== githubCommentsId || recipe.version !== 1 || recipe.prefetch_steps?.length || recipe.trigger_steps?.length) return false;
  const encode = ['project_owner','project','number','page'].map(key => ({
    id: 'encoded_' + key, transform: 'url_encode', input: '{{config.' + key + '}}', form: true,
  }));
  // Install lowers both operations to ingredients. No other target, input or step is allowed.
  const get = (id: string, address: string, installed: boolean) => installed
    ? { id, ingredient: 'http-get', input: { address } }
    : { id, op: 'core.http.get', args: { address } };
  return [false,true].some(installed => isDeepStrictEqual(recipe.steps,
    [...encode, get('issue',issueTemplate,installed), get('results',commentsTemplate,installed)]));
}

/** Accept just a public issue identity. Never request the supplied URL or a pagination link. */
export function githubIssue(url: unknown) {
  if (typeof url !== 'string') return;
  const match = /^https:\/\/github\.com\/([a-z\d](?:-?[a-z\d]){0,38})\/([\w.-]{1,100})\/issues\/([1-9]\d{0,14})$/i.exec(url);
  if (!match) return;
  const [, account, project, number] = match;
  if (account.length > 39 || project === '.' || project === '..') return;
  const address = issueTemplate.replace('{{step.encoded_project_owner}}',account)
    .replace('{{step.encoded_project}}',project).replace('{{step.encoded_number}}',number);
  return { url, address };
}

export const commentCount = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : undefined;

type Get = (address: string) => Promise<{ data: unknown; paginated: boolean }>;

/** GitHub lists an issue's comments oldest first. Read the issue for the opener and
 * page number, then at most two pages, including a short final one. */
export async function readIssueComments(url: string, get: Get) {
  const target = githubIssue(url);
  if (!target) throw new Error('Choose a public GitHub issue.');
  const { data } = await get(target.address);
  const issue = data as { html_url?: string; user?: { login?: string }; comments?: number; locked?: boolean; pull_request?: unknown };
  const count = commentCount(issue?.comments);
  if (count === undefined || issue.locked || issue.pull_request || typeof issue.html_url !== 'string' || issue.html_url.toLowerCase() !== url.toLowerCase())
    throw new Error('Unexpected GitHub issue.');
  const template = commentsTemplate.replace(issueTemplate,target.address);
  async function page(n: number) {
    const result = await get(template.replace('{{step.encoded_page}}',String(n)));
    if (!Array.isArray(result.data) || result.data.length > commentLimit) throw new Error('Unexpected GitHub comments.');
    return { rows: result.data, paginated: result.paginated };
  }
  const last = Math.max(1,Math.ceil(count / commentLimit));
  const end = await page(last);
  const comments = last > 1 && end.rows.length < commentLimit
    ? (await page(last - 1)).rows.concat(end.rows).slice(-commentLimit) : end.rows;
  // A new comment or deletion between reads also prevents a claim of complete coverage.
  return { comments, author: issue.user?.login, partial: last > 1 || end.paginated || count !== comments.length };
}
