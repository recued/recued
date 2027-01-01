/** What an approval hides: a value whose NAME looks like a secret's.
 *
 *  One rule for every writer of an approval: the rows of one call, the list of several, the message a channel carries.
 *  Until 2026-12-26 the rows had it and the lists did not, so a yes to two calls showed the password that a yes to one hid,
 *  in Telegram, Slack and email too.
 *
 *  Since 2026-12-31 also what Recued keeps of a call and its ANSWER (`callWithoutSecrets`, `answerWithoutSecrets`): 217 actions
 *  give back a password or a key, and it stayed in the run log as long as the run did.
 *
 *  Since 2026-12-26 also where the field's own name is an ordinary one: the name BESIDE it is a secret's (`key: STRIPE_SECRET_KEY`,
 *  `value: …`), or the action itself makes a secret, and what goes into it is one. Both need the whole call
 *  (`withoutSecretsOf`).
 *
 *  ⛔ A HIDDEN VALUE KEEPS ITS NAME, so whoever says yes knows that it is there. The match is by name: it keeps a secret off
 *  a screen and out of a message, and is no boundary. */
import { COVERED, withoutPasswords, type Opens } from './address-passwords.js';

export const HIDDEN_SECRET_VALUE = 'Hidden: this looks like a secret';

/** The words of a name, however it is written: `STRIPE_SECRET_KEY`, `stripeSecretKey`, `X-Api-Key`, "API key". */
const wordsOf = (name: string): string[] =>
  name.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');

const lastWords = (...said: string[]): RegExp => new RegExp(`(?:^| )(?:${said.join('|')})$`, 'u');

const SECRET_WORD =
  /(password|passphrase|passwd|passcode|secret|token|api[_-]?key|authori[sz]ation|credential|private[_-]?key|cookie|(?:^|[_-])(?:pin|otp|cvv2?|cvc2?|pwd)$|(?:security|verification)[_-]?code)/i;
/** A field that NAMES or POINTS AT a secret is not one: `secret_name`, `token_id`. */
const NAMES_A_SECRET = /(name|id|ids|type|count|url|uri|hint|expires?(_at)?|expiry)$/i;
/** Nor is what says something ABOUT one, by its last word: `passwordExpiration`, `authorization_method`, `accessTokenScopes`. 2026-12-26:
 *  an approval hid 100 such settings. ⛔ Only words that leave no doubt: `authorization_header` is one, `password_change` may be.
 *  ⛔ Never of a group: a `passwordPolicy` can hold the first password of whoever is new. */
const SAID_OF_A_SECRET = lastWords('algorithm', 'audience', 'caption', 'ceiling', 'choice', 'currency', 'depth', 'descriptions?', 'domains?', 'endpoints?', 'expiration', 'flow', 'format', 'groups?', 'issuer', 'labels?', 'language', 'length', 'lifetime', 'limits?', 'locale',
  'methods?', 'permissions?', 'polic(?:y|ies)', 'prefix', 'provider', 'rates?', 'region', 'roles?', 'schedule', 'scheme', 'scopes?', 'source', 'status', 'strength', 'subject', 'titles?', 'ttl');
/** A secret's word in it, and none is meant: what GitHub looks for in code, a sign-in that needs none, the mark of a retry. */
const NONE_IS_MEANT = /secret[_ -]?(?:scanning|protection)|(?:secret|password|token|credential|cookie)[_ -]?less|idempotency[_ -]?token/gi;
/** A group of one of these names is a record and not a secret: what is pinned where (`ticket_content_pin.content_id`), what a
 *  bank authorised (`bank_authorisations.links`). A secret inside it has a name of its own. ⛔ By name, one by one: these two are
 *  all that 12,585 writing actions of 1,084 packs have (2026-12-26), and a `card_pin` that is a group still holds a PIN. */
const NAMES_A_RECORD = /(?:content[_-]pin|bank[_-]authori[sz]ations?)$/i;

const soundsSecret = (name: string): boolean => isVariableOfASecret(name) || (SECRET_WORD.test(name.replace(NONE_IS_MEANT, '')) && !NAMES_A_SECRET.test(name));
const isSaidOfOne = (name: string): boolean => SAID_OF_A_SECRET.test(wordsOf(name).join(' '));
const looksSecret = (name: string): boolean => soundsSecret(name) && !isSaidOfOne(name);

/** Whether the value at this path is a secret's by its name: by its own (`body.client_secret` is one, `body.secret_name` is the
 *  name of one), or by that of a group it is in (`body.passcodes.adminMenuPin`), where everything counts. */
export const isSecretShapedKey = (key: string): boolean => {
  const groups = key.split('.');
  const own = groups.pop() ?? key;
  return looksSecret(own) || inSecretGroup(groups);
};
const inSecretGroup = (groups: readonly string[]): boolean => groups.some((group) => soundsSecret(group) && !NAMES_A_RECORD.test(group));

/** Nothing in it to hide: unset, or present and blank. */
const isBlank = (value: unknown): boolean => value === null || value === undefined
  || (typeof value === 'string' ? value.trim() === '' : typeof value === 'object' && Object.keys(value).length === 0);

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const isGroup = (value: unknown): boolean => value !== null && typeof value === 'object'
  && (!Array.isArray(value) || value.every((one) => isGroup(one)));

const isRecord = (name: string, value: unknown): boolean => NAMES_A_RECORD.test(name) && isGroup(value);

type NoneThere = (name: string, value: unknown) => boolean;
const isNamed = (names: RegExp, value: (value: unknown) => boolean): NoneThere => (name, one) => names.test(name) && value(one);
const isText = (form: RegExp) => (value: unknown): boolean => typeof value === 'string' && form.test(value);
/** What one service calls by a secret's name, and is none there. ⛔ One by one, with the service and the form of the value:
 *  elsewhere "tokens" are tokens. A secret inside a group has a name of its own. */
const NONE_AT: ReadonlyArray<readonly [service: RegExp, none: NoneThere]> = [
  // The words that fill a contract: whom it is for, and the price.
  [/pandadoc/, isNamed(/^tokens$/, isGroup)],
  // Which payment by card, which card in a phone, which way to ship.
  [/stripe/, isNamed(/^(?:authorization|token|shipping_rate_token)$/, isText(/^(?:iauth|intok|shr)_\w+$/))],
  [/square/, isNamed(/^version_token$/, isText(/./))],
  // The shop's page that it tells of a payment.
  [/klarna/, isNamed(/^authorization$/, isText(/^https:\/\//))],
  // How sign-ins are set up, and what each of them says.
  [/vercel/, isNamed(/^(?:authorizationDetails|oidcTokenConfig|passwordProtection|strictPasswordProtectionSettings|tokenClaims)$/, isGroup)],
  // How much a team may spend, and who sees it.
  [/brex/, isNamed(/^authorization_(?:settings|visibility)$/, (value) => isGroup(value) || isText(/^(?:PUBLIC|PRIVATE)$/)(value))],
  // Which version of a bill is changed.
  [/quickbooks/, isNamed(/^SyncToken$/, (value) => /^\d{1,9}$/.test(String(value)))],
  // What a new key may do, and the settings of an index.
  [/elasticsearch/, isNamed(/^(?:api_key|security-tokens)$/, isGroup)],
];
const noneAt = (action: string | undefined): NoneThere | undefined => {
  const service = action?.split('.').slice(0, 2).join('.');
  return service === undefined ? undefined : NONE_AT.find(([of]) => of.test(service))?.[1];
};

/** Whether a value under this name is a secret, and not a record of that name. */
const isSecret = (name: string, value: unknown): boolean => soundsSecret(name) && !isBlank(value) && !isRecord(name, value) && !cannotBeOne(name, value)
  && !(isSaidOfOne(name) && (Array.isArray(value) ? value : [value]).every((one) => saysSomethingOfOne(name, one)));
/** ⛔ "The full token or token prefix", says a service of its `token_prefix`: a long one stays hidden, and a group too. */
const saysSomethingOfOne = (name: string, value: unknown): boolean => typeof value === 'string'
  ? A_DAY.test(value) || !(A_LONG_ONE.test(value) || (/prefix$/i.test(name) && value.trim().length >= 20)) : value === null || typeof value !== 'object';
/** …or one word of it: "Bearer a1b2…", and a private key of several lines. */
const A_LONG_ONE = /(?:^|\s)(?=\S*\d)(?=\S*[a-z])(?!\S*:\/\/)\S{20,}/i;

/** What a secret's name does not hide, since no secret looks like it: a switch, an amount, a day. ⛔ Read closely: a person's own
 *  password may be "off", a PIN is a number, and so is a code that is called "token". */
const cannotBeOne = (name: string, value: unknown): boolean => {
  if (typeof value === 'boolean') return true;
  const words = bareName(wordsOf(name));
  const typedIn = A_PERSON_CHOOSES_IT.test(words), counts = COUNTS_FIRST.test(words) || (COUNTS.test(words) && !typedIn && (!IS_ONE.test(words) || COUNTS_THEM.test(words)));
  if (typeof value === 'number') return !Number.isInteger(value) || counts || /(?:^| )tokens$/.test(words) || A_TIME.test(words);
  // `OPENAI_MAX_TOKENS: "4096"`: a variable's value is always a text. ⛔ Not `tokens: "482913"`, nor "Password Max": "4821".
  if (typeof value === 'string') return (SWITCH.test(value) && !typedIn) || (A_NUMBER.test(value) && counts) || (A_DAY.test(value) && A_TIME.test(words));
  // Whom a message goes to: `include_email_tokens`.
  if (Array.isArray(value)) return /(?:^| )e ?mail tokens$/.test(words) && value.every(isText(/^[^\s@]+@[^\s@]+$/));
  // How many an AI read and wrote: `{ generationTokens: { input: 812, output: 95 } }`. ⛔ Not `{ tokens: { mia: 482913 } }`.
  return isObject(value) && /(?:^| )tokens(?: |$)/.test(words) && Object.entries(value).every(([what, one]) => typeof one === 'number' && OF_AN_AI.test(wordsOf(what).join(' ')));
};
/** `max_tokens`, `costPerInputToken`, `password_min_length`. ⛔ "PIN used" is that PIN. */
const COUNTS = /(?:^| )(?:age|amount|attempts|balance|bits|budget|bytes|cost|count|days|depth|duration|(?<!after )hours|interval|length|lifetime|limits?|max|maximum|min|minimum|minutes|ms|per|price|quota|rate|remaining|retries|seconds|size|timeout|total|ttl|usage|tokens used)(?: |$)/;
/** "Longueur minimale du mot de passe", "Duración del token". ⛔ Not a number of one: a "Número de PIN" is a PIN. */
const COUNTS_FIRST = /^(?:cantidad|quantit[eéà]|quantidade|longitud|longueur|lunghezza|comprimento|taille|tama[nñ]o|tamanho|dimensione|dur[eé]e|duraci[oó]n|durata|dura[cç][aã]o|l[ií]mite) /;
/** …and a `shipping_rate_token` is a token. */
const IS_ONE = /(?:key|secret|token)$/;
const COUNTS_THEM = /(?:^| )(?:max|min|per|total) /;
const A_NUMBER = /^\s*\d{1,12}(?:\.\d{1,8})?\s*$/;
const OF_AN_AI = /(?:^| )(?:input|output|prompt|completion|total|cached?|reasoning|text|audio|image|prediction)(?: |$)/;
const A_TIME = /(?:^| )(?:at|on|date|time|since|until|expir\w+|changed?|updated?|created|rotated|issued)$/;
const A_DAY = /^\s*\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}\S*)?\s*$/;
const A_PERSON_CHOOSES_IT = /(?:pass(?:words?|wd|phrases?|codes?)?|pwd|pin|otp|cvv|cvc|codes?)\d*(?: (?:again|confirm\w*|max|min|repeat\w*|verif\w*))?$/;

// ---- A name that somebody wrote: of a variable, a header, a setting, a field of their own ----------------------------------

/** What a secret's name says last. ⛔ Whole words: "meeting-secretary" holds no secret, and `max_tokens` is a number of them. */
const SAYS_SECRET = lastWords(
  '(?:access|auth|continuation|decryption|delet(?:e|ion)|encryption|hmac|import|jwt|licen[cs]e|master|pre ?shared|private|secret|service|service (?:account|role)|signing|(?:tls|ssl)(?: client| server)?) ?keys?',
  // What opens a door, an account or a document. ⛔ Not every code: those of a product, a coupon, a country or a company's register.
  '(?:2 ?fa|access|activation|alarm|auth|authentication|door|entry|gate|invitation|invite|lock|locker|lockbox|log ?in|mfa|one ?time|override|pairing|reset|security|sign ?in|tfa|two ?factor|unlock|verification) codes?',
  '(?:door|gate|lock|locker|safe) combination', '(?:card|door|entry|gate|guest)pin', 'kerberos ticket', 'descriptor code',
  '(?:recovery|seed|backup) (?:phrase|codes?)', 'mnemonic', '[^ ]+ pwd', 'psk',
  // The same in other languages. A word of Chinese, Japanese or Thai has no space before it.
  'passwort', 'kennwort', 'zugangsdaten', '(?:zugangs|entsperr)code', 'contrase[nñ]a', 'mot de passe', 'senha', 'wachtwoord', 'toegangscode', 'has[lł]o', 'heslo', 'l[oö]senord', 'passord', 'adgangskode', 'salasana',
  'jelsz[oó]', '[sş]ifre', 'пароль', '[^ ]*(?:密[码碼]|[验驗][证證][码碼]|口令|パスワード|暗証番号|비밀번호|รหัสผ่าน)', 'm[aậ]t kh[aẩ]u', 'kata sandi', 'كلمة (?:المرور|السر)', 'סיסמה', 'पासवर्ड',
  '(?:clave|cl[eé]|chiave|chave) (?:api|priv\\p{L}+|se[cg]r\\p{L}+)', 'c[oó]digo de (?:acces+o|desbloque\\p{L}+|seguridad)', 'code (?:d acc[eè]s|de d[eé]verrouillage|de s[eé]curit[eé])', 'codice (?:\\p{L}+ )?d[i ]*(?:accesso|sblocco|sicurezza)',
);
/** …and what says so only of a value beside it, or in a header: a field of one's own that is called "session_key" is a day at the
 *  counter, one called "account_key" is an account, and "shared_key" is where a recipe keeps a note of its own. */
const SAYS_SECRET_BESIDE = lastWords(
  '[a-z]*passwords?', 'passwd', 'pwd', 'pass ?phrase', 'pass ?code', '[a-z]*secrets?', '[a-z]*token', '(?:api|access|auth|refresh) tokens', 'credentials?', 'cookie', 't?otp', 'cvv', 'cvc',
  '(?:api|app|application|account|admin|deploy|integration|root|rsa|session|shared|ssh|storage|subscription|webhook) ?keys?',
);
/** In these languages the first word is the thing: "Mot de passe wifi", "Contraseña temporal", `CLAVE_API_PAGOS`. ⛔ Not "Mot de
 *  passe oublié". */
const SAYS_SECRET_FIRST = /^(?:contrase[nñ]a|mot de passe|senha) (?:wi ?fi|d[aeiou]l?s?|para|pour|(?:tempor|provis|ini[ct]i)\p{L}+)(?: |$)|^(?:clave|cl[eé]|chiave|chave) (?:api|priv\p{L}+|se[cg]r\p{L}+) |^(?:has[lł]o|heslo|пароль) (?:do|k|od|от|к|для) |^(?:c[oó]digo de (?:acces+o|seguridad)|code (?:d acc[eè]s|de s[eé]curit[eé])|codice d[i ]*(?:accesso|sicurezza)) (?:fuera|para|pour|per|del?|du) /u;
/** `X-Functions-Key`, `Ocp-Apim-Subscription-Key`: a key in a header is one. */
const HEADER = /^[Xx]-|^[A-Z][A-Za-z\d]*(?:-[A-Z][A-Za-z\d]*)+$/;
/** A PIN by its spelling (`entryPin`, `door_pin`, "Guest PIN"), or by what it opens. An "Enamel pin" is worn. */
const PIN = /(?:^|[_-])pin$|[a-z]Pin$|(?:^|[^\p{L}])PIN$/u;
const PIN_OF = /(?:^| )(?:access|alarm|atm|card|door|entry|gate|guest|lock|login|phone|pickup|security|sim|staff|support|unlock|user|visitor|voicemail) pin(?: codes?)?$/;
/** A token of GitHub's, and what signs in at a registry: `deploy-pat`, `npm-auth`. */
const PAT = /(?:^|[_-])(?:pat|PAT)$|[a-z]P(?:at|AT)$|(?:^|[_-])(?:docker|npm|proxy|pypi|registry)[_-]auth$/;
/** `Authorization` is a header's name. "Work authorization" is a fact about a person. */
const AUTHORIZATION = /^(?:(?:x|proxy|http|api|upstream) )*authori[sz]ation$/;
/** Said behind the name, and no part of it: `DB_PASSWORD_PROD`, `API_KEY_2`, "Secret key (live)", `SECRET_KEY_BASE`. */
const BEHIND_A_NAME = /^(?:live|test|prod|production|stage|staging|dev|development|preview|sandbox|qa|old|new|current|previous|next|primary|secondary|backup|main|default|legacy|base|hash|salt|value|text|string|plain|json|b64|base64|pem|encoded|again|confirm|confirmation|digits|entered|input|repeat|repeated|submitted|v?\d+|[a-z])$/;
/** A name that begins so is a switch, a limit or something done with a secret: `ENABLE_PASSWORD`, `reset_password`. */
const NO_SECRET_FIRST = /^(?:enable|disable|allow|require|use|max|min|num|is|has|show|hide|force|skip|no|without|reset|change|forgot|forgotten|lost|enter|confirm|request|rotate|send|invalid|wrong|missing|expired|incorrect) /;

/** Of a code that somebody types in: `cvvInput`, `pinConfirmation`. ⛔ "Enamel pin 2" is worn. */
const TYPED_IN = /^(?:again|confirm|confirmation|digits|entered|input|repeat|repeated|submitted)$/;

const bareName = (words: readonly string[]): string => {
  let length = words.length;
  while (length > 1 && BEHIND_A_NAME.test(words[length - 1]!)) length -= 1;
  return words.slice(0, length).join(' ');
};

/** A variable, as they are written everywhere: `STRIPE_KEY`, `DB_PASS`. */
const VARIABLE = /^[A-Z][A-Z\d]*(?:_+[A-Z\d]+)+$/;
/** What names a secret only in a variable: in a field called "key" or "pass" it would be anything. */
const VARIABLE_SAYS_SECRET = /(?:^| )(?:keys?|pass|pw|pat|auth|salt|pepper)$/;
/** …and not where the key is there for everybody, or is that of a record. */
const KEY_OF_NO_SECRET = /(?:^| )(?:public|publishable|anon|aggregation|correlation|deduplication|site|primary|foreign|partition|sort|cache|project|issue|idempotency|group|object|routing|message|customer|product|row|unique|dedup|dedupe) (?:[a-z]+ )?keys?$/;
const FOR_EVERYBODY = /(?:^| )(?:public|publishable)(?: |$)/;
/** A secret in the middle of a variable's name: `API_KEY_OPENAI`, `TOKEN_GITHUB`, and not what is said about one: `TOKEN_TTL`. */
const SECRET_WITHIN = /(?:^| )(?:[a-z]*password|passphrase|[a-z]*secret|[a-z]*token|(?:api|private|secret|access) ?key|credentials?) /;
const ABOUT_A_SECRET = /(?:^| )(?:names?|ids?|types?|counts?|urls?|uris?|hint|expir\w+|ttl|age|lifetime|duration|timeout|days|hours|minutes|seconds|ms|length|size|limits?|max|min|quota|usage|budget|polic(?:y|ies)|rules?|domain|paths?|dir|files?|header|prefix|suffix|format|alg|algo|algorithm|issuer|audience|scopes?|source|schedule|enabled|disabled|required|allowed|secure|samesite|httponly|strict|mode|status|state|at|on|by|date|time|version|endpoint|host|port|region|provider|store|storage|backend|manager|rotation|reset|change|changed|created|updated|login|signin|method|field|column|table|placeholder|label|title|description|message|error|symbol|address|owner|roles?|permissions?|user|username|email|consent|banner|notice|settings?|options?)$/;

const isVariableOfASecret = (name: string): boolean => {
  if (!VARIABLE.test(name)) return false;
  const bare = bareName(wordsOf(name));
  return VARIABLE_SAYS_SECRET.test(bare) && !KEY_OF_NO_SECRET.test(bare) && !FOR_EVERYBODY.test(bare) && !NO_SECRET_FIRST.test(bare);
};

/** Whether a name says that what it names is a secret, by what it says LAST, however it is written. `own`: a field's own name,
 *  and not one that stands beside a value. */
const isNameOfASecret = (name: string, own: boolean): boolean => {
  const words = wordsOf(name), bare = bareName(words);
  if (bare.includes(' ') && (NO_SECRET_FIRST.test(bare) || COUNTS_FIRST.test(bare))) return false;
  return SAYS_SECRET.test(bare) || (TYPED_IN.test(words.at(-1) ?? '') && /(?:^| )(?:pin|t?otp|cvv|cvc)$/.test(bare)) || SAYS_SECRET_FIRST.test(bare) || PIN.test(name) || PIN_OF.test(bare) || PAT.test(name)
    || (HEADER.test(name) && /(?:^| )(?:keys?|auth)$/.test(bare) && !KEY_OF_NO_SECRET.test(bare))
    || (!own && SAYS_SECRET_BESIDE.test(bare));
};

/** Whether a name that stands beside a value says that the value is a secret. It is anybody's word, a deal's name or a
 *  heading too, so it is read more closely than a field's own. */
const isSecretsName = (name: string): boolean => {
  if (name.length > 80 || /[?!]\s*$/.test(name)) return false;
  // `data.shared.stripe_secret`, `//registry.npmjs.org/:_authToken`: the last part is the name, the others say where it is.
  const parts = name.split(/[./:]+/).filter((part) => part.trim() !== ''), own = parts.pop() ?? '';
  const bare = bareName(wordsOf(own));
  if (bare.includes(' ') && (NO_SECRET_FIRST.test(bare) || COUNTS_FIRST.test(bare))) return false;
  if (VARIABLE.test(own)) {
    // `NEXT_PUBLIC_API_KEY` is in the page that every visitor loads.
    if (FOR_EVERYBODY.test(bare) && !/(?:password|secret|private)/.test(bare)) return false;
    if (isVariableOfASecret(own) || (SECRET_WITHIN.test(`${bare} `) && !ABOUT_A_SECRET.test(bare))) return true;
  }
  return isNameOfASecret(own.trim(), false) || AUTHORIZATION.test(bare)
    || parts.some((part) => /^(?:secrets|passwords|credentials|api keys|tokens)$/.test(wordsOf(part).join(' ')));
};

// ---- What stands beside a value ---------------------------------------------------------------------------------------------

type Fields = ReadonlyArray<readonly [name: string, value: unknown]>;
/** What a call's words say of a value: that it is a secret, or what they say of those inside it. */
type Said = typeof SECRET | Inside;
const SECRET = Symbol('a secret');
interface Inside {
  /** The action makes a secret, and what goes into it has not been met yet. */
  readonly made?: boolean;
  /** A secret's name stands outside: in the call's address (`PUT …/env/STRIPE_SECRET_KEY`), or beside the group (`{ key, data: { value } }`). */
  readonly called?: boolean;
  /** A type or a flag outside says so: `{ type: "sensitive", evs: [{ key, value }] }`. */
  readonly flagged?: boolean;
  /** Inside a value that is a secret: `value: { secure: true, value: … }`. */
  readonly held?: boolean;
  /** Inside a value, whatever its name. */
  readonly valued?: boolean;
  /** Among the action's own arguments, where "integration key" is which one. */
  readonly atTop?: boolean;
  /** What this service calls by a secret's name (`NONE_AT`). */
  readonly none?: NoneThere;
  /** A command, a script or a file: what is run stays readable (`withoutPasswords`). */
  readonly isRun?: boolean;
}
const NOTHING_SAID: Inside = {};

/** A field that holds what the name beside it names. ⛔ Not `content` or `data`: a page whose address is `password-reset` has those. */
const HOLDS_THE_VALUE = /^(?:values?|val|plain_?texts?|default|example|answers?)$|(?:[_-]|[a-z](?=V))[Vv]alues?$/;
/** What else goes into an action that makes a secret. */
const GOES_IN = /^(?:payload|contents?|data|text|string|definition|yaml|pem|blob|material)$/i;
/** A field that says what the value beside it is called. */
const NAMES_THE_VALUE = /^(?:(?:env|environment|tag|config|custom|secret|setting|header|field|param|parameter|property|attribute|variable|var|item|entry|display|column|env_var|config_var)[_-]?)?(?:name|key|label)$|^(?:variable|var|header|field|property|param|parameter|attribute|setting|column|title|question)$/i;
/** …and one that does where what it says is a secret's name: `{ id: "door_code", value }`. */
const MAY_NAME_THE_VALUE = /^(?:id|identifier|slug|handle|tooltip|(?:attribute|field)[_-]?(?:code|id))$/i;
const KIND_OF_VALUE = /^(?:type|kind|format|type[_-]?name|(?:data|input|field|value|variable)[_-]?type)$/i;
const KIND_IS_SECRET = /^(?:secrets?|secret[_ -]?(?:text|key|value|file|string)|passwords?|credentials?|api[_ -]?key|sensitive|concealed|masked|confidential)$/i;
const FLAGS_A_SECRET = /^(?:is[_-]?)?(?:secret|sensitive|secure|masked)$/i;
/** `is_secret` says it of the value beside it. Plain `secret` is a note's own switch too, and needs a name there. */
const FLAGS_THE_VALUE = /^is[_-]?(?:secret|sensitive|masked)$/i;
const CERTIFICATE = /^(?:cert|crt|certificate|ssl_cert|tls_cert|cert_pem|certificate_chain|public_certificate)$/i;
/** What Grafana keeps encrypted: everything in it but the certificates that go out with every connection. */
const KEPT_SECURE = /^secure[_-]?(?:json[_-]?)?(?:data|settings|fields|values)$/i;

/** A switch is no secret, whatever it is called, and a number is one only where a secret can be one. */
const SWITCH = /^\s*(?:true|false|yes|no|on|off|enabled?|disabled?|none|null|required|optional|allowed|not[ _-]?set)\s*$/i;
const CAN_BE_A_NUMBER = /(?:password|pwd|pass|passcode|pin|otp|cvv|cvc|codes?|combination)$/;
const couldBeOne = (value: unknown, names: readonly string[]): boolean => {
  if (isBlank(value) || typeof value === 'boolean') return false;
  if (typeof value === 'number') return names.some((name) => CAN_BE_A_NUMBER.test(bareName(wordsOf(name))));
  // An option of a form: `{ label: "API key", value: "api_key" }`.
  return typeof value !== 'string' || !(SWITCH.test(value) || names.some((name) => wordsOf(name).join('') === wordsOf(value).join('')));
};

const hasOwnValues = (value: unknown): boolean => Array.isArray(value) ? value.length > 0 && value.every((one) => isObject(one) && hasOwnValues(one))
  : isObject(value) && Object.keys(value).some((name) => HOLDS_THE_VALUE.test(name));

/** The words that name what stands in these fields, where they are a secret's. */
const secretNamesIn = (fields: Fields): string[] =>
  fields.flatMap(([name, value]) => typeof value === 'string' && (NAMES_THE_VALUE.test(name) || MAY_NAME_THE_VALUE.test(name)) && isSecretsName(value) ? [value] : []);
/** …and those that a whole group goes by: one word, `DB_PASSWORD`. ⛔ Not a title, and not an id: "Leaked API token" is an issue, and
 *  `{ id: "guest-wifi-password", values: { … } }` a record, and their fields are their own. */
const namesOfGroup = (fields: Fields): string[] => secretNamesIn(fields.filter(([name, value]) => NAMES_THE_VALUE.test(name) && typeof value === 'string' && /^[\w.:-]+$/.test(value)));
/** `values: { status: "Open" }`, `columnValues: "{…}"`: several, each by a name of its own. */
const holdsSeveral = (name: string, value: unknown): boolean => /s$/i.test(name)
  && (typeof value === 'string' ? HOLDS_JSON.test(value) : isObject(value) || (Array.isArray(value) && value.some(isObject)));

/** A field that holds what is run: `startCommand`, `script`, a file's `content`. */
const IS_RUN = /(?:^| )(?:args?|argv|bash|cmd|code|commands?|content|cron\w*|definition|entry ?point|eval|exec\w*|expression|files?|formula|function|handler|health ?check|hooks?|init|lambda|macro|program|query|run|scripts?|shell|source|sql|startup|statements?|steps?|template|terminal|user ?data|ya?ml)(?: |$)/;

/** What the fields of one group say of each other. */
const saidIn = (fields: Fields, around: Inside): ((name: string, value: unknown) => Said) => {
  const holds = fields.filter(([name]) => HOLDS_THE_VALUE.test(name));
  const names = secretNamesIn(fields);
  const named = fields.some(([name, value]) => typeof value === 'string' && NAMES_THE_VALUE.test(name));
  const called = names.length > 0 || (around.called === true && !named);
  const flagged = around.flagged === true || fields.some(([name, value]) => (typeof value === 'string' && KIND_OF_VALUE.test(name) && KIND_IS_SECRET.test(value))
    || (value === true && (FLAGS_THE_VALUE.test(name) || (FLAGS_A_SECRET.test(name) && (named || around.valued === true)))));
  // One change of a JSON Patch: `{ op, path: "/client_secret", value }`, or in one language of several: `/fields/accessCode/en-US`.
  const changed = fields.flatMap(([name, value]) => name === 'path' && typeof value === 'string' && value.startsWith('/') ? [value] : [])[0];
  const patch = changed !== undefined && fields.some(([name]) => name === 'op') ? changed.split('/').filter((part, at) => !/^(?:-|\d*)$/.test(part) && (at < 2 || !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(part))).at(-1) ?? '' : undefined;
  const certified = fields.some(([name, value]) => CERTIFICATE.test(name) && !isBlank(value));
  const goesIn = around.made === true && holds.length === 0;
  // What goes into the action is met once: the tags beside it have values of their own.
  const met = holds.length > 0 || fields.some(([name, value]) => isSecret(name, value) || (GOES_IN.test(name) && typeof value === 'string'));
  const inside: Inside = { ...(around.none !== undefined ? { none: around.none } : {}), ...(around.made === true && !met ? { made: true } : {}), ...(flagged && holds.length === 0 ? { flagged: true } : {}) };
  const group = namesOfGroup(fields);
  // ⛔ Never with a list beside it.
  const beside: Inside = holds.length === 0 && (around.called === true ? called : group.length > 0) ? { ...inside, called: true } : inside;
  const say = (name: string, value: unknown): Said => {
    if (typeof value === 'boolean') return NOTHING_SAID;
    if (around.none?.(name, value) === true) return inside;
    if (isSecret(name, value)) return SECRET;
    if ((isNameOfASecret(name, true) || (around.atTop !== true && /integration[_ -]?key$/i.test(name))) && couldBeOne(value, [name]) && !isRecord(name, value)) return SECRET;
    if (certified && /^key$/i.test(name) && !isBlank(value)) return SECRET;
    if (HOLDS_THE_VALUE.test(name)) {
      const says = patch !== undefined ? (looksSecret(patch) || isNameOfASecret(patch, true) ? [patch] : around.made === true && (HOLDS_THE_VALUE.test(patch) || GOES_IN.test(patch)) ? ['secret'] : [])
        : [...(holdsSeveral(name, value) ? group : names), ...(flagged || around.made === true || (called && names.length === 0) || around.held === true ? ['password'] : [])];
      if (says.length === 0 || !couldBeOne(value, says)) return { ...inside, valued: true };
      return hasOwnValues(value) ? { held: true, valued: true } : SECRET;
    }
    if (around.held === true && holds.length === 0) return isBlank(value) ? NOTHING_SAID : /cert(?:ificate)?$/i.test(name) ? inside : SECRET;
    if ((goesIn || flagged) && GOES_IN.test(name) && typeof value === 'string' && couldBeOne(value, [])) return SECRET;
    // `{ type: "api_key", key: … }`, where no value says that the key is a name. In a secret of several, each variable is one.
    if (flagged && holds.length === 0 && /^key$/i.test(name) && typeof value === 'string' && couldBeOne(value, []) && !isSecretsName(value)) return SECRET;
    if (around.made === true && VARIABLE.test(name) && couldBeOne(value, ['password'])) return SECRET;
    if (KEPT_SECURE.test(name) && isObject(value)) return { held: true };
    return Array.isArray(value) ? inside : beside;
  };
  return (name, value) => {
    const said = say(name, value);
    return said !== SECRET && (around.isRun === true || IS_RUN.test(wordsOf(name).join(' '))) ? { ...said, isRun: true } : said;
  };
};

// ---- What opens an address --------------------------------------------------------------------------------------------------

/** What signs a link, and what is a password only in an address: `?user=mia&pass=…`. */
const ONLY_IN_AN_ADDRESS = /^(?:(?:x-(?:amz|goog)-)?sig(?:nature)?|shared ?access ?signature|pass|pw)$/i;
/** A key where it is one: `?key=SHOP-7` is an order. */
const MAY_OPEN = /^(?:key|code|auth)$/i;
const opensAnAddress: Opens = (name) => {
  const always = ONLY_IN_AN_ADDRESS.test(name) || isNameOfASecret(name, false), long = MAY_OPEN.test(name);
  return always || long || SECRET_WORD.test(name) || isVariableOfASecret(name)
    ? (value) => (always || (long && A_LONG_ONE.test(value)) || isSecret(name, value)) && couldBeOne(value, [name]) : undefined;
};

// ---- The whole call ---------------------------------------------------------------------------------------------------------

/** What an action is about, and what it does with it: "create a secret", "encrypt a value". ⛔ Without its pack's name: every
 *  action of "paypal-vault" would be about one. */
const MAKES_A_SECRET = /(?:^| )(?:secrets?|credentials?|passwords?|passphrases?|encrypt)(?: |$)/;
const DOES_NOT_MAKE_ONE = /(?:^| )(?:delete|remove|revoke|list|get|read|search|validate|verify|scan|scanning|decrypt)(?: |$)|(?:^| )(?:secret|credential|password)s? (?:labels?|tags?|polic\w+|permissions?|roles?|access|acl|rotation|alerts?|types?|rules?|metadata|description|requests?)(?: |$)/;
const wordsOfAction = (action: string): string => {
  const parts = action.split(/[./]/);
  return wordsOf((parts.length > 2 ? parts.slice(2) : parts).join(' ')).join(' ');
};
const makesASecret = (words: string): boolean => MAKES_A_SECRET.test(words) && !DOES_NOT_MAKE_ONE.test(words);
/** An action that runs something: "run_session_command", "sandbox.exec". */
const RUNS_SOMETHING = /(?:^| )(?:bash|cmd|commands?|eval|exec\w*|scripts?|shell|sql|terminal)(?: |$)/;

/** A JSON text's words and signs: a text between quotes, with the colon behind it when it is a name; a sign; a number or a word. */
const JSON_PART = /("[^"\\]*(?:\\.[^"\\]*)*")(\s*:)?|[{}[\],]|[^\s{}[\],:"]+/g;
const HOLDS_JSON = /^\s*[{[]/;

/** A text that holds a JSON object or list, without the secrets in it. ⛔ Only a secret's own letters change: writing the
 *  whole text anew turned 9007199254740993 into …992, and took its spaces. (A text in it of which one part is covered is written
 *  anew: `\/` becomes `/`.) Of any other text, without the passwords in its addresses. */
const withoutSecretsInText = (text: string, around: Inside): string => {
  if (!HOLDS_JSON.test(text)) return withoutPasswords(text, opensAnAddress, around.isRun);
  let whole: unknown;
  try { whole = JSON.parse(text); } catch { return withoutPasswords(text, opensAnAddress, around.isRun); }
  const parts = [...text.matchAll(JSON_PART)], ends = new Map<number, number>(), open: number[] = [];
  parts.forEach(([part], at) => {
    if (part === '{' || part === '[') open.push(at);
    else if (part === '}' || part === ']') ends.set(open.pop()!, at);
  });
  const endOf = (first: number): number => ends.get(first) ?? first;
  const span = (first: number): readonly [from: number, to: number] => {
    const last = parts[endOf(first)]!;
    return [parts[first]!.index, last.index + last[0].length];
  };
  let out = '', copied = 0;
  const put = (first: number, shown: string): void => {
    const [from, to] = span(first);
    out += text.slice(copied, from) + JSON.stringify(shown);
    copied = to;
  };
  // One after the other and not one inside the other: a text can nest deeper than calls can.
  const left: Array<readonly [first: number, value: unknown, said: Said]> = [[0, whole, around]];
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    const [first, value, said] = next;
    if (said === SECRET) put(first, HIDDEN_SECRET_VALUE);
    else if (typeof value === 'string') {
      // A text in it can hold JSON of its own.
      const shown = withoutSecretsInText(value, said);
      if (shown !== value) put(first, shown);
    } else if (value !== null && typeof value === 'object') {
      const inner: Array<readonly [first: number, name: string]> = [];
      for (let at = first + 1; at < endOf(first); at = endOf(at) + 1) {
        const [part, words, colon] = parts[at]!;
        if (part === ',') continue;
        if (colon !== undefined) at += 1;
        inner.push([at, colon === undefined ? String(inner.length) : JSON.parse(words!) as string]);
      }
      // The same name twice: what was read holds the last of them only.
      const twice = inner.length > Object.keys(value).length;
      const fields = inner.map(([at, name]): Fields[number] =>
        [name, twice ? JSON.parse(text.slice(...span(at))) as unknown : (value as Record<string, unknown>)[name]]);
      const say = Array.isArray(value) ? undefined : saidIn(fields, said);
      for (let index = inner.length - 1; index >= 0; index -= 1) {
        const [name, one] = fields[index]!;
        left.push([inner[index]![0], one, say === undefined ? said : say(name, one)]);
      }
    }
  }
  return out + text.slice(copied);
};

const DEEPER_THAN_READ = 200;
/** A value without the secrets inside it: in a list, in a group, in a text that holds JSON. The same value when it has none.
 *  `standsIn`: the lists and groups it stands in. One that holds itself is cut there, and so is one deeper than anybody reads. */
const withoutSecretsInside = (value: unknown, around: Inside, standsIn: ReadonlySet<unknown> = new Set()): unknown => {
  if (typeof value === 'string') return withoutSecretsInText(value, around);
  // Bytes have no names in them, and reading 3 MB of them one by one took two seconds.
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
  if (standsIn.has(value) || standsIn.size > DEEPER_THAN_READ) return '…';
  const within = new Set(standsIn).add(value);
  let changed = false;
  const read = (inner: unknown, said: Said): unknown => {
    const shown = said === SECRET ? HIDDEN_SECRET_VALUE : withoutSecretsInside(inner, said, within);
    changed ||= shown !== inner;
    return shown;
  };
  const say = Array.isArray(value) ? undefined : saidIn(Object.entries(value), around);
  const shown = say === undefined ? (value as unknown[]).map((inner) => read(inner, around))
    // `fromEntries` defines each key as its own, a `__proto__` key included.
    : Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, read(inner, say(key, inner))]));
  return changed ? shown : value;
};

/** The fields of a group. `'body.key'` and `'body.value'` are two fields of the group "body". */
const fieldsOf = (group: unknown): ReadonlyMap<string, unknown> => {
  const fields = new Map<string, unknown>(), parts = new Map<string, Array<[name: string, value: unknown]>>();
  for (const [key, value] of isObject(group) ? Object.entries(group) : []) {
    const cut = key.indexOf('.'), name = cut < 0 ? key : key.slice(0, cut);
    fields.set(name, cut < 0 ? value : fields.get(name));
    if (cut < 0) continue;
    if (!parts.has(name)) parts.set(name, []);
    parts.get(name)!.push([key.slice(cut + 1), value]);
  }
  for (const [name, inner] of parts) {
    const whole = fields.get(name);
    fields.set(name, Object.fromEntries([...(isObject(whole) ? Object.entries(whole) : []), ...inner]));
  }
  return fields;
};
/** Where a call's address says what its body is: `PUT …/env/{key}`. */
const SENT_THERE = /^(?:body|body_raw|query)$/;
/** …by the field that names it, or where none does by a variable's name: `{data_store_record}`. */
const isCalledInTheAddress = (fields: Fields): boolean => {
  const address = fields.filter(([name]) => !SENT_THERE.test(name));
  return secretNamesIn(address).length > 0
    || (!address.some(([name]) => NAMES_THE_VALUE.test(name)) && address.some(([, value]) => typeof value === 'string' && VARIABLE.test(value) && isSecretsName(value)));
};

/** Whether words of an approval cover something: a whole value, a part of one, or what goes into a web page's password field. */
export const hidesAValue = (said: string): boolean =>
  said.includes(HIDDEN_SECRET_VALUE) || said.includes(COVERED) || /not shown(?:: the field| here, because the field)/iu.test(said);
/** … in its text or its rows. ⛔ Without rows there is no more to show: the question about a sign-in code covers it in its text alone. */
export const approvalHides = ({ text, details = [] }: { readonly text: string; readonly details?: ReadonlyArray<{ readonly value: string }> }): boolean =>
  details.length > 0 && (hidesAValue(text) || details.some(({ value }) => hidesAValue(value)));

let covers = true;
export const valuesAreCovered = (): boolean => covers;
/** "Show hidden values", pressed by the owner in Recued: what `read` builds is without covers. ⛔ Only until it returns: whatever it
 *  leaves for later is covered again. */
export const withHiddenValuesShown = <T>(read: () => T): T => {
  covers = false;
  try { return read(); } finally { covers = true; }
};

/** What an approval shows of the values of one call: its own words for a secret, else the value without the secrets inside it.
 *  One that is blank stays so: "empty" gives nothing away, and a hidden nothing would say that something is there.
 *  `args`: all that the call sends, for the names that stand beside a value. `action`: its id, for what it makes. */
export const withoutSecretsOf = (args: Readonly<Record<string, unknown>>, action?: string): ((path: string, value: unknown) => unknown) => {
  interface Group { readonly fields: ReadonlyMap<string, unknown>; readonly say: (name: string, value: unknown) => Said }
  const groups = new Map<string, Group>(), none = noneAt(action), does = action === undefined ? '' : wordsOfAction(action);
  const groupAt = (path: readonly string[]): Group | typeof SECRET => {
    const key = path.join('.'), known = groups.get(key);
    if (known !== undefined) return known;
    let said: Said = { atTop: true, ...(makesASecret(does) ? { made: true } : {}), ...(none !== undefined ? { none } : {}), ...(RUNS_SOMETHING.test(does) ? { isRun: true } : {}) }, inner: unknown = args;
    if (path.length > 0) {
      const outer = groupAt(path.slice(0, -1)), name = path[path.length - 1]!;
      if (outer === SECRET) return SECRET;
      inner = outer.fields.get(name);
      // A group that the call does not have goes by its name alone.
      said = isBlank(inner) && inSecretGroup([name]) ? SECRET : saidOf(outer, path.length === 1, name, inner);
      if (said === SECRET) return SECRET;
    }
    const fields = fieldsOf(inner), group = { fields, say: saidIn([...fields], said) };
    groups.set(key, group);
    return group;
  };
  const saidOf = (group: Group, first: boolean, name: string, value: unknown): Said => {
    const said = group.say(name, value);
    return said !== SECRET && first && SENT_THERE.test(name) ? { ...said, called: isCalledInTheAddress([...group.fields]), atTop: true } : said;
  };
  return (path, value) => {
    if (!covers) return value;
    const groupsOf = path.split('.'), own = groupsOf.pop() ?? path;
    if (isBlank(value) || typeof value === 'boolean') return value;
    if (isSecret(own, value) && none?.(own, value) !== true) return HIDDEN_SECRET_VALUE;
    const group = groupAt(groupsOf);
    const said = group === SECRET ? SECRET : saidOf(group, groupsOf.length === 0, own, group.fields.get(own) ?? value);
    return said === SECRET ? HIDDEN_SECRET_VALUE : withoutSecretsInside(value, said);
  };
};

/** The same of a value alone, where nothing is known of its call. */
export const withoutSecrets = (path: string, value: unknown): unknown => withoutSecretsOf({})(path, value);

/** The same of what an action answered, for what Recued keeps of it (2026-12-31): the key of a new account, a webhook's secret.
 *  `action`: its id, for what it makes. ⛔ Only once nobody works with the answer any more: the steps after it, a run that
 *  waits and an app that asks for it need the value itself. ⛔ And by a name that says nothing: called "answer", all that came back
 *  from an action that makes a secret was one, its id too. */
export const answerWithoutSecrets = (answer: unknown, action?: string): unknown =>
  withoutSecretsOf({ result: answer }, action)('result', answer);
/** …and of all that a call sent. The same fields when none holds one. */
export const callWithoutSecrets = (args: Readonly<Record<string, unknown>>, action?: string): Record<string, unknown> => {
  const hide = withoutSecretsOf(args, action), kept = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, hide(key, value)]));
  return Object.keys(args).some((key) => kept[key] !== args[key]) ? kept : args;
};

/** How long an AI and the owner can still read a password or a key that an action gave back: a day to copy it, and to use it in the
 *  next steps. */
export const NEW_SECRET_SHOWN_MS = 24 * 60 * 60 * 1_000;

/** A value that is Recued's own note for a hidden one. ⛔ Refuse a call with it before anybody is asked: an AI that reads an old
 *  answer copies what stands there, and an approval shows the same note for a real password, so nobody would see the difference.
 *  A longer text may speak of the note. */
export const holdsHiddenNote = (value: unknown, seen: WeakSet<object> = new WeakSet()): boolean => {
  if (typeof value === 'string') return value.length <= 200 && value.includes(HIDDEN_SECRET_VALUE);
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value) || seen.has(value)) return false;
  seen.add(value);
  return Object.values(value).some((inner) => holdsHiddenNote(inner, seen));
};
/** ⚠ Model-facing too. */
export const HIDDEN_NOTE_REFUSAL = `"${HIDDEN_SECRET_VALUE}" is only Recued's note where a password or key is hidden, so nothing was `
  + 'done. The real value has to come from the owner, or be made anew in the service it belongs to.';
