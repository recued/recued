/** What the page that installs or updates a pack calls the things the pack brings: a recipe by its name, an action and a
 *  permission in words.
 *
 *  ⛔ The page listed what the manifest calls them: "reconcile-meeting-outcomes-minutes (v3)", "install_bulk_pack",
 *  "Adds: recued-core/mail-meeting-minutes" (a story, 2026-12-22). A manifest knows a recipe by its slug alone, so the
 *  names come with the server's preview of the install; the slugs, versions and codes stay on the page, folded. */

import { describeCatalogOperation, humanizeAskField, permissionWords, type BulkPackBodyVisibilityGrantKey } from '@recued/contracts';

/** What `packs.install_preview` says the recipes are called. An older server names only those an AI may call. */
export interface NamedRecipes {
  readonly will_enable: ReadonlyArray<{ readonly recipe_id: string; readonly name: string }>;
  readonly recipe_names?: ReadonlyArray<{ readonly slug: string; readonly name: string }>;
}

/** "weekly-client-report" as "Weekly client report": a recipe's name until the server has said it. */
export const slugInWords = (slug: string): string => {
  const words = slug.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A recipe's name, by its slug. */
export const recipeNamer = (preview: NamedRecipes | undefined): ((slug: string) => string) => {
  const names = new Map<string, string>([
    ...(preview?.will_enable ?? []).map(({ recipe_id, name }) => [recipe_id, name] as const),
    ...(preview?.recipe_names ?? []).map(({ slug, name }) => [slug, name] as const),
  ]);
  return (slug) => names.get(slug) ?? slugInWords(slug);
};

/** An action's id in words: "deal.update" and "acme/crm.deal.update" are "Update deal". */
export const operationInWords = (id: string): string => describeCatalogOperation({
  operation_key: /^[^/]+\/[^/.]+\.(.+)$/u.exec(id)?.[1] ?? id.split('.').slice(-2).join('.'),
});

/** The same with its id behind it, where the id decides something: a rule the owner set stays with it. */
export const operationNamed = (id: string): string => `${operationInWords(id)} (${id})`;

/** An action's name in a list that prints its id under it, by its key in the pack. */
export const actionName = (operation_key: string): string => describeCatalogOperation({ operation_key });

/** Decision numbers stay searchable in the catalog. Product names such as D1 are ordinary tags. */
export const isDecisionTag = (tag: string): boolean => /^d-\d+$/iu.test(tag);

/** A tag in words, as the text beside it writes it: "account-details" is "Account details", and "github" on the page of
 *  "Issues - GitHub" is "GitHub". */
export const tagInWords = (tag: string, beside = ''): string => {
  if (isDecisionTag(tag)) return 'Internal tag'; // A saved filter can still be removed.
  const pattern = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[-_]+/g, '[ -]');
  const written = new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'iu').exec(beside)?.[0];
  return written === undefined ? humanizeAskField(tag) : written.charAt(0).toUpperCase() + written.slice(1);
};

/** Tags that say how a pack is built. With its slug ("pack:wise") and "v3" they are for programs and for the search. */
const BUILD_TAGS = new Set(['api', 'cli', 'closed-loop', 'closure', 'composition', 'deterministic', 'local-first', 'local-service',
  'recipe', 'vendor_neutral', 'workflow']);
/** What a pack is about, for its page: its tags in words, each once, without the ones for programs. */
export const packTopics = (tags: readonly string[], beside: string): string[] => [...new Set(tags
  .filter((tag) => !isDecisionTag(tag) && !tag.includes(':') && !/^v\d+$/.test(tag) && !BUILD_TAGS.has(tag)).map((tag) => tagInWords(tag, beside)))];

/** What a level of access adds: `<publisher>/<recipe>` is a recipe of the pack, anything else an action of it. */
export const grantNamer = (preview: NamedRecipes | undefined): ((id: string) => string) => {
  const recipe = recipeNamer(preview);
  return (id) => id.includes('/') && !id.includes('.') ? recipe(id.slice(id.indexOf('/') + 1)) : operationInWords(id);
};

/** What a pack that reads the body text of the owner's records will read: a closed list
 *  (`BULK_PACK_BODY_VISIBILITY_GRANT_KEYS`), so every key has its words. */
const BODY_GRANT_WORDS: Readonly<Record<BulkPackBodyVisibilityGrantKey, string>> = {
  'data.contact.engagements.body_content': 'What your emails, meeting notes and call notes with your contacts say',
};
export const bodyGrantInWords = (key: string): string =>
  Object.hasOwn(BODY_GRANT_WORDS, key) ? BODY_GRANT_WORDS[key as BulkPackBodyVisibilityGrantKey] : key;

/** The permissions among these codes that say something to a person, in words. */
export const permissionsInWords = (codes: readonly string[]): string[] =>
  codes.flatMap((code) => permissionWords(code) ?? []);
