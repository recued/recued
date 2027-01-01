import { RpcError, type GrowthCriteria, type GrowthOpportunity, type GrowthPreference } from '@recued/contracts';
import { languageOf } from '../mail-languages.js';

const languages = {
  en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese',
  zh: 'Chinese', ja: 'Japanese', ko: 'Korean',
} as const;
const limits = [
  ['createdDays', 3650, 'age in days'], ['activeHours', 87600, 'hours since the last activity'],
  ['minReplies', 100000, 'minimum number of replies'], ['maxReplies', 100000, 'maximum number of replies'],
  ['maxDaily', 120, 'number of finds per day'],
] as const;
const discussion = { maintainer: 'Maintainer replied', solved: 'Appears solved', contacted: 'You already replied' } as const;
const facts = Object.keys(discussion) as (keyof typeof discussion)[];
const preferences = ['human', 'languageMode', 'ageMode', 'stateMode', 'activityMode', 'repliesMode', ...facts] as const;

function invalid(message: string): never { throw new RpcError('bad_request', message, 400); }

function settings(raw: unknown, names: string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)
    || (Object.getPrototypeOf(raw) !== Object.prototype && Object.getPrototypeOf(raw) !== null)
    || Object.entries(raw).some(([key, value]) => !names.includes(key) || value === undefined))
    return invalid('Check the discovery settings for unsupported fields.');
  return raw as Record<string, unknown>;
}

function preference(value: unknown): GrowthPreference {
  if (value === 'require' || value === 'prefer' || value === 'exclude' || value === 'ignore') return value;
  return invalid('Choose how to use each discovery setting.');
}

function text(value: unknown, max: number, label: string) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(value))
    return invalid('Enter ' + label + ' (up to ' + max + ' characters).');
  return value.trim();
}

// Match entire terms so AI does not match Thai. Punctuation can separate words.
// Keep C# and C++ distinct, and allow phrases in scripts written without spaces.
function phrase(text: string) {
  const normalized = text.normalize('NFKC').toLowerCase()
    .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, ' $& ');
  const words = normalized.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:\+\+?|#)?/gu);
  return words ? ' ' + words.join(' ') + ' ' : '';
}

function keywords(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > 12) return invalid('Choose up to 12 keywords.');
  const modes = new Map<string, GrowthPreference>();
  const result = Array.from(raw, entry => {
    const row = settings(entry, ['text', 'mode']);
    const term = text(row.text, 80, 'a keyword'), mode = preference(row.mode);
    const key = phrase(term);
    if (!key || /[\r\n]/.test(term)) return invalid('Use a word or phrase on one line for each keyword.');
    if (modes.has(key)) return invalid('Choose one setting for each distinct keyword.');
    modes.set(key, mode);
    return { text: term, mode };
  });
  for (const [term, mode] of modes) {
    if (mode === 'require' && [...modes].some(([other, how]) => how === 'exclude' && term.includes(other)))
      return invalid('A required phrase contains an excluded keyword.');
  }
  return result;
}

/** An explicit age limit also applies to podcasts and undated finds. Keep an omitted age absent. */
export function readCriteria(raw: unknown): GrowthCriteria {
  const r = settings(raw, ['state', 'keywords', 'language', 'instructions', 'login', ...preferences, ...limits.map(([key]) => key)]);
  const rules: GrowthCriteria = {};
  for (const [key, max, label] of limits) {
    const value = r[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max)
      return invalid('Choose a whole number between 0 and ' + max + ' for the ' + label + '.');
    rules[key] = value;
  }
  if (rules.minReplies !== undefined && rules.maxReplies !== undefined && rules.minReplies > rules.maxReplies)
    return invalid('The minimum number of replies must be at most the maximum.');
  if (r.state !== undefined) {
    if (r.state !== 'open' && r.state !== 'closed' && r.state !== 'any') return invalid('Choose a GitHub issue state.');
    rules.state = r.state;
  }
  for (const key of preferences) if (r[key] !== undefined) rules[key] = preference(r[key]);
  if (rules.ageMode && !rules.createdDays)
    return invalid('Enter a positive maximum age for this rule.');
  if (rules.activityMode && !rules.activeHours)
    return invalid('Enter the number of hours to check for activity.');
  if (rules.repliesMode && rules.minReplies===undefined && rules.maxReplies===undefined)
    return invalid('Enter a minimum or maximum number of replies.');
  if (rules.stateMode && rules.state==='any')
    return invalid('Choose one issue status for this rule.');
  if (r.login !== undefined) {
    const name = text(r.login, 39, 'a public GitHub username');
    if (!/^[a-z0-9](?:-?[a-z0-9])*$/i.test(name)) return invalid('Enter a public GitHub username without the @ sign.');
    rules.login = name;
  }
  if (rules.contacted && rules.contacted !== 'ignore' && !rules.login)
    return invalid('Enter your public GitHub username to check where you already replied.');
  // Excluding an open-ended range leaves only counts below its minimum.
  const excludeFrom = rules.repliesMode === 'exclude' && rules.maxReplies === undefined ? rules.minReplies : undefined;
  if (excludeFrom === 0) return invalid('This range excludes every possible number of replies.');
  const onlyZero = excludeFrom === 1 || (rules.maxReplies === 0 && (rules.repliesMode ?? 'require') === 'require');
  if (onlyZero && facts.some(key => rules[key] === 'require'))
    return invalid('Allow at least one reply when you require evidence from the comments.');
  if (r.language !== undefined) {
    if (typeof r.language !== 'string' || !Object.hasOwn(languages, r.language)) return invalid('Choose a listed language.');
    rules.language = r.language;
    // The form always sends a mode. Keep a language supplied on its own unambiguous when reopened.
    rules.languageMode ??= 'require';
  }
  if (rules.languageMode && rules.languageMode !== 'ignore' && !rules.language)
    return invalid('Choose a language to use this setting.');
  if (r.keywords !== undefined) rules.keywords = keywords(r.keywords);
  if (r.instructions !== undefined) rules.instructions = text(r.instructions, 1000, 'sorting instructions');
  return rules;
}

// Short public questions often lack the function words the mail detector uses.
// Two distinct cues can fill that gap. Competing readings mean we abstain.
const questions = {
  English: 'how why where does do can this need help looking using should with what please would could cannot find the for to is hello english',
  Spanish: 'cómo puedo puedes puede necesito ayuda ayudarme alguien dónde qué estoy buscando herramienta problema este español hola estás el los las una con',
  French: 'comment puis je mon nous besoin aide pour cette avec quel quelle cherche problème français les une bonjour faire créer utiliser tout vous est des pas',
  German: 'wie kann ich meine unsere hilfe suche brauche welche warum mit für diese deutsch ist ein eine das der und nicht',
  Portuguese: 'posso meu minha preciso ajuda alguém onde estou procurando ferramenta configuração você não português olá fazer quero isso os uma seu com são tenho',
};

function findLanguage(content: string): string | undefined {
  const text = content.normalize('NFKC').replace(/https?:\/\/\S+|`[^`]*`/gi, ' ').toLowerCase();
  const words = new Set(text.match(/[\p{L}\p{M}]+/gu) ?? []);
  const found = languageOf([...words].join(' '));
  const clues = Object.entries(questions).filter(([, list]) => list.split(' ').filter(w => words.has(w)).length >= 2);
  if (clues.length > 1 || (found && clues.length && clues[0][0] !== found)) return;
  if (found === 'Chinese' || found === 'Japanese' || found === 'Korean') {
    const script = found === 'Korean' ? /\p{Script=Hangul}/gu : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
    const count = text.match(script)?.length ?? 0;
    return count >= 4 && count * 2 > (text.match(/\p{L}/gu)?.length ?? 0) ? found : undefined;
  }
  if (words.size < 3 || (found && !Object.hasOwn(questions, found))) return;
  return found ?? clues[0]?.[0];
}

/** The caller handles relevance, comment reads and daily AI budgets. This only tests the supplied evidence. */
export function evaluateCriteria(c: GrowthOpportunity, rules: GrowthCriteria, now: number, preliminary = false, checks?:string[]) {
  const reasons: string[] = [];
  const reject = { accepted: false, bonus: 0, reasons: [] as string[] };
  const matches = (mode: GrowthPreference | undefined, fact: boolean | undefined, reason: string, detail=reason) => {
    if (mode === 'require' || mode === 'exclude') {
      const pass=fact===(mode==='require');
      // Only the owner's discovery report gets the rule trace. Ranking and model input stay unchanged.
      if (checks) {
        const label=mode==='require'?'Required':'Excluded';
        checks.push((pass?'Passed':fact===undefined?'Could not verify':'Filtered')+' · '+label+' · '+detail);
      }
      return pass;
    }
    if (mode === 'prefer' && fact === true) reasons.push(reason);
    return true;
  };
  const hour = 3_600_000;
  const days = rules.createdDays ?? (c.source === 'podcasts' ? 0 : 30);
  if (days > 0) {
    const recent = c.published!==undefined && Number.isFinite(c.published) ? c.published>=now-days*24*hour : undefined;
    if ((recent!==undefined || rules.createdDays!==undefined) &&
      !matches(rules.ageMode??'require',recent,'Published in the last '+days+' days')) return reject;
  }

  if (c.source === 'github') {
    const issue = c.issue, state = rules.state ?? 'open';
    if (state !== 'any') {
      const known = issue?.state === 'open' || issue?.state === 'closed';
      if (!matches(rules.stateMode ?? 'require', known ? issue.state === state : undefined, 'Issue is ' + state))
        return reject;
    }
    const human = typeof issue?.bot === 'boolean' ? !issue.bot : undefined;
    if (!matches(rules.human ?? 'require', human, 'Written by a person')) return reject;
    if (rules.activeHours) {
      const active=issue?.updated!==undefined && Number.isFinite(issue.updated) ? issue.updated>=now-rules.activeHours*hour : undefined;
      if (!matches(rules.activityMode??'require',active,'Active in the last '+rules.activeHours+' hours')) return reject;
    }
    if (rules.minReplies !== undefined || rules.maxReplies !== undefined) {
      const count = issue?.comments;
      const within=count!==undefined && Number.isSafeInteger(count) && count>=0
        ? count>=(rules.minReplies??0) && (rules.maxReplies===undefined || count<=rules.maxReplies) : undefined;
      const range=rules.minReplies===undefined?'at most '+rules.maxReplies
        : rules.maxReplies===undefined?'at least '+rules.minReplies:rules.minReplies+'–'+rules.maxReplies;
      if (!matches(rules.repliesMode??'require',within,'Replies in the range you prefer', 'Replies · '+range)) return reject;
    }
    for (const key of facts) {
      const mode = rules[key];
      if (!mode || mode === 'ignore') continue;
      const replies = issue?.discussion;
      // A visible reply is positive evidence even when some pages are missing.
      const fact = replies?.partial && !replies[key] ? undefined : replies?.[key];
      if (preliminary && fact === undefined) continue;
      if (!matches(mode, fact, discussion[key])) return reject;
    }
  }

  if (rules.language && rules.languageMode !== 'ignore') {
    const expected = languages[rules.language as keyof typeof languages];
    const found = findLanguage(c.title + ' ' + c.excerpt);
    if (!matches(rules.languageMode ?? 'require', found ? found === expected : undefined, 'Language · ' + expected))
      return reject;
  }
  if (rules.keywords?.length) {
    const title = phrase(c.title), excerpt = phrase(c.excerpt);
    for (const { text, mode } of rules.keywords) {
      const term = phrase(text);
      const hit = title || excerpt ? title.includes(term) || excerpt.includes(term) : undefined;
      if (!matches(mode, hit, 'Keyword · ' + text)) return reject;
    }
  }
  return { accepted: true, bonus: 5 * reasons.length, reasons };
}
