/** A text without the passwords in its addresses. An address in the wide sense: what programs, services and people write to say
 *  where something is and how to get in.
 *
 *      postgres://shop:•••@db.example.org/shop          https://shop.example/export?user=mia&token=•••
 *      Server=db.example.org;User ID=shop;Password=•••   host=db.example.org user=shop password=•••
 *      cache.example.org:6380,password=•••,ssl=True      shop:•••@tcp(db.example.org:3306)/shop
 *      https://hooks.slack.com/services/T024/B024/•••    https://api.telegram.org/bot4711:•••/sendMessage
 *
 *  The owner, 2026-12-26, asked about `DATABASE_URL=postgres://user:password@host`: "go ahead" with hiding only the password.
 *
 *  ⛔ Nothing else of the text changes: where an address leads is what a yes is given to.
 *  ⛔ Nor may a cover hide what is run. "curl https://u:x;reboot;@h/" runs `reboot`, and a first version showed "https://u:•••@h/".
 *  A text that is more than an address or its settings, or that something runs, shows more of a password sooner than less of a
 *  command: there a cover ends at a space, and before a sign that a command may follow (`COULD_RUN`).
 *  ⛔ A text can be a mail of megabytes that a stranger made to be slow. It is read once from its beginning to its end, and every
 *  look back has a limit: a first version took 36 seconds for one address and 200,000 letters without a space. */

/** How a covered part of a text reads. */
export const COVERED = '•••';

/** Whether a setting of this name can hold what opens something, `password=…` or `AccountKey=…`, and then whether this value does. */
export type Opens = (name: string) => ((value: string) => boolean) | undefined;
type Cover = readonly [from: number, to: number];

// ---- What stands where a password will be put -------------------------------------------------------------------------------

/** `{{config.db_password}}`, `${DB_PASSWORD}`, `$DB_PASSWORD`, `$(cat db.txt)`, `%DB_PASSWORD%`, `<password>`, `[REDACTED]`, `****`: none itself.
 *  Nor is the beginning of one in a program: "?token=${encodeURIComponent(`…`)}". */
const STANDS_FOR_ONE = String.raw`\{\{[^{}]*\}\}|\{[\w .$|:-]*\}|(?:\$\{+[^{}]*\}+[.:_-]?)+|\$\{[\w.$]{1,60}\(|\$\([^()]*\)|<[\w .|-]*>|\[[\w .|-]*\]|\$\w*(?:pass|pwd|secret|token|key)\w*|%\w*(?:pass|pwd|secret|token|key)\w*%|\*{3,}|•+|…|\.{3}|x{3,}`;
const IS_NONE = new RegExp(`^(?:${STANDS_FOR_ONE})$`, 'i');
/** …and the same in the text of a page: `&lt;password&gt;`, `&#123;&#123;password&#125;&#125;`. */
const isNone = (text: string): boolean => IS_NONE.test(text) || (text.includes('&')
  && IS_NONE.test(text.replace(/&#(\d{2,3});/g, (_sign, code: string) => String.fromCharCode(Number(code))).replace(/&lt;/g, '<').replace(/&gt;/g, '>')));
const BEGINS_WITH_NONE = new RegExp(String.raw`(?:${STANDS_FOR_ONE})(?=$|[\s;&,#"'\`<>)/])`, 'iy');

// ---- What a cover must not hide ---------------------------------------------------------------------------------------------

/** Something filled in: `x{{step.mail.body}}`. */
const FILLED_IN = /\{\{|\$\{/;
/** Another setting: "Server=db;Password={x;Server=evil;y}" leads to `evil` in a program that knows no braces. */
const SETS_MORE = /[;,\s][ \t]{0,3}(?:[\w.-]{1,40} ){0,3}[\w.-]{1,60}[ \t]?=/;
/** …or right behind a space: "password= Server=evil". ⛔ Not a value that ends in one: `AccountKey= c2VzYW1l==`. */
const SETS_ONE = /^[\w.-]{1,60}=[^=]/;
/** Behind what a shell or a program runs something or fills it in: `x;reboot`, `x$(reboot)`, "x`reboot`", `x${evil()}`, `x{evil()}`, `x$HOME`. And
 *  a quote, which can be the end of the text that the password is in: `x'+evil()+'`. */
const COULD_RUN = /[&|`(]|[$<>]\(|<[?%]|[$#]\{|\{[^{}]{0,80}\(|\$(?:env:|(?:[A-Z_]{3,40}|[A-Z][A-Z\d]{0,30}_[A-Z\d_]{2,40})(?![A-Za-z\d_]))|%[A-Z_]{4,40}%|(?!^)['"]|^['"](?![\w'"])/;
/** What stands between two quotes, or in braces, and is no value: `f(f'password=' + evil() + '')`, `password={evil()}`. */
const IS_CODE = /\w\(|^.[ \t]{0,3}[+.,)\]}]/;
/** …and without them: `secret = generateSecret()`, `pin=body.rows[0].source`, `pw=start+"*"`. ⛔ Only where something runs, and not `Passw0rd(2027`. */
const BEGINS_AS_CODE = /^(?:(?:await|new) )?(?:[A-Za-z_$]{1,40}\d{0,4}\.){0,6}[A-Za-z_$]{1,40}\d{0,4}(?:[([]| ?\+ ?["'`])/;
const ENDS = /[\s;]/;
/** `evil.example`, before a `:` in a command, is the machine and not a user: "scp shop.zip evil.example:mia@trusted.example:3022". */
const IS_A_MACHINE = /^[\w-]+(?:\.[\w-]+)+\.?$/;
/** …or its number, `3627734734`. */
const IS_A_NUMBER = /^(?:\d+|0x[\da-f]+)$/i;
/** An address or its settings and nothing else, as a variable holds it: "Server=db;User ID=mia;Password=a b&c;", "host=db password = x".
 *  ⛔ Read piece by piece. One pattern for all of it took minutes for "a= a= a= …" with 150 letters. */
const isNothingElse = (text: string): boolean => {
  const one = text.trim();
  if (!/\s/.test(one)) return true;
  if (one.length > 2_000 || /[\r\n]/.test(one)) return false;
  const bare = one.replace(/=[ \t]?(?:\{(?:[^}]|\}\}){0,200}\}|'(?:[^'\\]|\\.){0,200}'|"[^"]{0,200}")(?=[;\s]|$)/g, '=x');
  // `const secret = generateSecret();`
  if (/(?:^|;)[ \t]{0,8}(?:const|let|var) /.test(bare)) return false;
  if (bare.includes(';')) return bare.replace(/;$/, '').split(';').every((setting) => /^[ \t]*[\w.:-]{1,60}(?: [\w.-]{1,60}){0,3}[ \t]?=/.test(setting));
  const words = bare.split(/[ \t]+/);
  for (let at = 0; at < words.length;) {
    if (/^\w{1,60}=/.test(words[at]!)) at += words[at]!.endsWith('=') ? 2 : 1;
    else if (/^\w{1,60}$/.test(words[at]!) && words[at + 1]?.[0] === '=') at += words[at + 1] === '=' ? 3 : 2;
    else return false;
  }
  return true;
};

// ---- `scheme://user:password@host` ------------------------------------------------------------------------------------------

/** What stands before the `//`: the scheme, and a quote that opens there. */
const BEFORE_ADDRESS = /(["'`<(]?)([a-z][a-z\d+.:-]*):$/i;
const CLOSES: Record<string, string> = { '<': '>', '(': ')' };
const ENDS_SIGN_IN = /[\s"/?#\\]/;
/** Where an address ends. ⛔ At a sign of Chinese or Japanese too: a sentence goes on behind it without a space. */
const BEHIND_ADDRESS = /[\s"<>\u3000-\u303f\uff01-\uff0f\uff1a-\uff20]/g;
/** `:8443`, and the hosts of several: `db1:27017,db2:27017`. */
const PORT = /^\d{0,5}(?=$|[^\w.!$%&*+=@^~-])/;
/** `jdbc:sqlserver://db:1433;userName=mia@example.org` */
const SETTINGS_BEHIND_PORT = /^\d{1,5};[\w .-]+=/;
/** A key that signs in without a password, or with one that says nothing: `https://sk_live_51H…:@api.example.org`, `…:x-oauth-basic@`. ⛔ Not
 *  `mysql://root:@localhost`, and not a name: `deploy-bot-production-2026`. */
const A_KEY = /^(?=[^\d]*\d)[\w-]*?[a-z\d]{16,}[\w-]*$/i;
const SAYS_NOTHING = /^(?:|x|unused|blank|none|api_token|x-oauth-basic|x-token-auth|x-api-key)$/i;
/** Where the user is the key: on the web, and in what people pass on to join a network. ⛔ At a database it is a name. */
const KEY_IS_THE_USER = /(?:^|[+:])(?:https?|wss?|nats|trojan|ss|vless|tuic|hy2|hysteria2?)$/i;
/** …and where it is there for everybody: `https://<32 signs>@errors.example.org/42`, where a program reports its errors. */
const FOR_EVERYBODY = /^@[^/\s]+\/\d+(?![\w/-])/;

/** Where the password stands in the address that begins here. What comes before the host ends at the last `@` before the first
 *  `/`, `?` or `#`: what follows is a path, and a path may have an `@` of its own.
 *  ⛔ `\` is a `/` there: "https://evil.example:443\@trusted.example/" leads to evil.example. */
const passwordAt = (text: string, begin: number, scheme: string, quote: string, nextStop: (from: number) => number): Cover | undefined => {
  let end = begin, at = -1, colon = -1;
  for (; end < text.length && text[end] !== quote && !ENDS_SIGN_IN.test(text[end]!); end += 1) {
    if (text[end] === '@') at = end;
    else if (text[end] === ':' && colon < 0 && at < 0) colon = end;
  }
  if (text[begin] === '[') return undefined;
  if (at < 0) {
    // One with such a sign in it. ⛔ Not a port, with a path behind it: `https://shop.example:8443/@mia`. And to some programs
    // "redis://evil.example:x?@trusted.example" leads to evil.example.
    if (colon < 0 || PORT.test(text.slice(colon + 1, colon + 7)) || [IS_A_MACHINE, IS_A_NUMBER].some((machine) => machine.test(text.slice(begin, colon)))) return undefined;
    at = nextStop(end);
    if (text[at] !== '@') return undefined;
    for (let next = at + 1; next < text.length && text[next] !== quote && !ENDS_SIGN_IN.test(text[next]!); next += 1) if (text[next] === '@') at = next;
  }
  // `docker://nginx:1.27@sha256:…` is a version and its mark.
  if (/^@sha\d+:/.test(text.slice(at, at + 8))) return undefined;
  const user = text.slice(begin, colon < 0 ? at : colon), password = colon < 0 ? '' : text.slice(colon + 1, at);
  if (SAYS_NOTHING.test(password) && A_KEY.test(user) && (colon >= 0 || (KEY_IS_THE_USER.test(scheme) && !FOR_EVERYBODY.test(text.slice(at, at + 300))))) return [begin, at];
  return password === '' || isNone(password) || SETTINGS_BEHIND_PORT.test(password) ? undefined : [colon + 1, at];
};

// ---- `user:password@host` without a scheme ----------------------------------------------------------------------------------

/** What stands behind the `@` there: `tcp(db:3306)`, `//db:1521/shop`, `proxy.example.org:3128`, `10.0.0.5:3128`. ⛔ An address
 *  without a port is a mail's: "from:mia@example.org". And `crm:mia@example.org:42` is a record. */
const HOST_BEHIND = /^@(?:[a-z][\w+-]*\([^\s()]*\)|\/\/[\w.-]+|(?:[\w-]*[a-z][\w-]*(?:\.[\w-]+)*|\d+(?:\.\d+){3}|\[[\da-f:.]+\]):(?:80|2[125]|\d{3,5})(?::[a-z]\w*)?(?![\w.:-]))/i;
/** Before it: the user, and `:` or, at Oracle's, `/`. ⛔ Not what is no user: `sip:desk@calls.example.org:5060`. */
const SIGN_IN = /(?:^|[\s"'`=(,[>]|jdbc:\w{1,20}:\w{1,20}:|\bsips?:)(?!(?:jdbc|mailto|sips?|xmpp|acct|tel|im|pres|urn|npm|https?|image):)([\w.%+$#\\-]{1,200})(?::(?!\/\/)|(\/))(?=\S)/i;

const signInBefore = (text: string, at: number, from: number, mayRun: boolean): Cover | undefined => {
  const behind = text.slice(at, at + 300), whole = from === 0 && /^@\/[\w-]*(?:\?\S*)?$/.test(behind);
  const near = text.slice(Math.max(from, at - 600), at);
  // `sip:203:…@calls.example.org`: a telephone, which needs no port.
  if (!whole && !HOST_BEHIND.test(behind) && !/\bsips?:[^\s:]+:\S*$/i.test(near)) return undefined;
  const before = /\S*$/.exec(near)![0], said = SIGN_IN.exec(before);
  // `user/password@…` is a sign-in only where the host says so: a version of an action is `copper/prepare@v4`.
  if (said === null || (said[2] === '/' && !behind.startsWith('@//') && !/jdbc:oracle/i.test(before))) return undefined;
  const password = at - before.length + said.index + said[0].length;
  // ⛔ "evil.example:443/x@trusted.example:443" leads to evil.example.
  if (PORT.test(text.slice(password, password + 6)) || (mayRun && IS_A_MACHINE.test(said[1]!))) return undefined;
  return password >= at || isNone(text.slice(password, at)) ? undefined : [password, at];
};

// ---- Settings: `password=…` -------------------------------------------------------------------------------------------------

/** What says that a line of settings is about a place: `Server=…`, `DB_HOST=…`, `AccountName=…`, `cache.example.org:6380,ssl=True`. */
const NAMES_A_PLACE = /(?:^|[^\w.-])(?:[\w.-]*[_.-])?(?:servers?|hosts?|hostname|hostaddr|data ?source|addr|address|[a-z]*endpoint|account ?name|driver|dsn|dbname|database|initial catalog|brokers?)[ \t]?=|(?:^|[\s"'`=])(?:[\w-]+(?:\.[\w-]+)+(?::\d+)?|[\w-]+:\d+),(?:[\w.:-]+,)*\w+=/i;
/** In a line with this, a setting ends at the semicolon and not at the space. */
const BY_SEMICOLON = /;[ \t]*(?:[\w.:-]+ ){0,3}[\w.:-]+[ \t]?=/;
const NAME = /([\w.%$-]+)\]?[ \t]?$/;
/** `Shared Access Key`. ⛔ Only behind a semicolon or at the beginning: "sslmode=require password=…" says nothing of "require password". */
const NAME_OF_WORDS = /(?:^|[;"'`])[ \t]*((?:[\w.:-]+ ){1,3}[\w.-]+)[ \t]?$/;
/** A value in quotes or braces, with the same sign twice for one of it: `{one}}two}`. */
const IN_QUOTES = /'(?:[^'\\\r\n]|''|\\.){0,1000}'|"(?:[^"\\\r\n]|""|\\.){0,1000}"/y;
const IN_BRACES = /\{(?:[^}\r\n]|\}\}){0,1000}\}/y;
/** Up to the semicolon. ⛔ Not a command behind it: `HOST=db; PASSWORD=x ./empty-the-shop`. */
const UP_TO_SEMICOLON = /^[^\s;]*(?:[ \t]+[^\s;|<>()$`/\\&-][^\s;|<>()$`/\\&]*(?=[\s;]|$))*/;
/** ⛔ A sentence is no password: "Server=a;Password=" must not be a way to keep one from whoever says yes. */
const isSentence = (value: string): boolean => value.length > 100 && /\s/.test(value.trim());
const IN_ANGLES = /<[\w .|-]{1,60}>(?=[:@/])/y;
/** An address in an address, or settings in one, with their signs written as `%3A`. */
const HOLDS_ONE_ENCODED = /%3A%2F%2F|%3D/i;

const matchAt = (pattern: RegExp, text: string, at: number): string | undefined => {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0];
};
/** Where the next of these signs stands. ⛔ Asked from left to right only, so that no part of a text is read twice. */
const nextOf = (signs: RegExp, text: string): ((from: number) => number) => {
  let at = -1;
  return (from) => {
    if (at < from) at = matchAt(signs, text, from) === undefined ? text.length : signs.lastIndex - 1;
    return at;
  };
};
/** `%40` read as `@`, with the place of every sign in the text itself. */
const decoded = (text: string): readonly [text: string, places: readonly number[]] => {
  let out = '';
  const places: number[] = [];
  for (let at = 0; at < text.length; at += 1) {
    const code = text[at] === '%' ? /^[\da-f]{2}/i.exec(text.slice(at + 1, at + 3))?.[0] : undefined;
    places.push(at);
    out += code !== undefined ? String.fromCharCode(parseInt(code, 16)) : text[at] === '+' ? ' ' : text[at];
    if (code !== undefined) at += 2;
  }
  return [out, [...places, text.length]];
};
const decodedName = (name: string): string => name.includes('%') ? decoded(name)[0] : name;

// ---- The address of a webhook: `https://hooks.slack.com/services/T024/B024/…` -----------------------------------------------

/** Whoever has such an address can post there: its key stands in the path. Slack, Discord and Telegram only, in the form that they give it.
 *  ⛔ What says whose it is stays: the workspace, the webhook's number, the bot. At `evil-discord.com` everything stays: there it could be anything that is sent. */
const WEBHOOK = /(?<![\w-])(?:hooks\.slack(?:-gov)?\.com\/(?:(?:services|triggers)(?:\/\w{1,30}){2}|workflows(?:\/\w{1,30}){3})\/|discord(?:app)?\.com\/api\/(?:v\d{1,2}\/)?webhooks\/\d{5,25}\/|api\.telegram\.org\/(?:file\/)?bot\d{4,15}(?::|%3A))([\w-]{20,200})(?![\w-])/gi;
/** A key has a number, or large and small letters and then no hyphen either, unless it is as long as Telegram's. ⛔ `XXXXXXXXXXXXXXXXXXXXXXXX`,
 *  `your-webhook-key-goes-here` and `Disable-ComputerRestore`, which something could run, are none. */
const IS_A_KEY = /\d|^(?=.*[a-z])(?=.*[A-Z])(?:[A-Za-z]+|.{35,})$/;

// ---- The whole text ---------------------------------------------------------------------------------------------------------

const coversIn = (text: string, opens: Opens, isRun: boolean, mayRun: boolean, encoded = false): Cover[] => {
  const covers: Cover[] = [], quotes = new Map<string, number>();
  const nextStop = nextOf(/[\s"@]/g, text), endOfAddress = nextOf(BEHIND_ADDRESS, text), nextQuery = nextOf(/\?/g, text), endOfLine = nextOf(/[\r\n]/g, text);
  /** Up to where everything is settled, and up to where the last address goes. */
  let done = 0, read = 0, address = -1, query = 0, closer = '', line = 0, settings: { readonly place: boolean; readonly bySemicolon: boolean } | undefined;
  const cover = (one: Cover | undefined, ...signs: RegExp[]): void => {
    if (one === undefined) return;
    // ⛔ With what follows: "password=x; Server=evil" is a setting that begins inside of the cover.
    const [from, to] = one, value = text.slice(from, to + 200);
    const end = Math.min(to, ...[FILLED_IN, ...(mayRun ? [COULD_RUN] : []), ...signs].map((sign) => value.search(sign)).filter((at) => at >= 0).map((at) => from + at));
    if (end > from) covers.push([from, end]);
    done = Math.max(done, end);
  };
  const ends = mayRun ? [ENDS] : [];
  const quoted = new Map<string, (from: number) => number>();
  const nextQuote = (quote: string, from: number): number => {
    if (!quoted.has(quote)) quoted.set(quote, nextOf(new RegExp(`\\${quote}`, 'g'), text));
    return quoted.get(quote)!(from);
  };
  /** The quote that is open here, the last one of several. */
  const openQuote = (): string => [...quotes].sort((one, other) => other[1] - one[1])[0]?.[0] ?? '';

  for (const { 0: sign, index: at } of text.matchAll(/\/\/|["'`=@\n]/g)) {
    if (sign === '\n') { quotes.clear(); line = at + 1; settings = undefined; continue; }
    if (sign === '"' || sign === "'" || sign === '`') {
      // ⛔ "Don't" opens nothing.
      if (quotes.has(sign)) quotes.delete(sign);
      else if (at === 0 || !/[\p{L}\d]/u.test(text[at - 1]!)) quotes.set(sign, at);
      continue;
    }
    if (at < done) continue;

    if (sign === '//') {
      const begin = at + 2, [, quote = '', scheme] = BEFORE_ADDRESS.exec(text.slice(Math.max(done, at - 60), at)) ?? [];
      // `//assets.example.org`, by the scheme of the page it stands in. ⛔ Not `path//file`.
      if (scheme === undefined && at > 0 && !/[\s"'`=(<>,@]/.test(text[at - 1]!)) continue;
      if (at >= address) {
        address = endOfAddress(begin);
        query = nextQuery(begin);
        closer = CLOSES[quote] ?? quote;
        // `mysql://shop:<password>@db.example.org`
        for (let none; text[address] === '<' && (none = matchAt(IN_ANGLES, text, address)) !== undefined;) address = endOfAddress(address + none.length);
      }
      cover(passwordAt(text, begin, scheme ?? '', (CLOSES[quote] ?? quote) || openQuote(), nextStop), ...ends);
      continue;
    }

    if (sign === '@') {
      if (at >= address) cover(signInBefore(text, at, done, mayRun), ...ends);
      continue;
    }

    const inAddress = at < address;
    if (!inAddress) {
      if (settings === undefined) {
        const said = text.slice(line, endOfLine(line));
        settings = { place: NAMES_A_PLACE.test(said), bySemicolon: BY_SEMICOLON.test(said) };
      }
      if (!settings.place) continue;
    }
    const head = text.slice(Math.max(line, done, at - 80), at), named = NAME.exec(head);
    if (named === null) continue;
    // A comparison in a program: `user.password === ''`.
    if (/[=>]/.test(text[at + 1] ?? '') && (!inAddress || named[1]!.includes('.'))) continue;
    // ⛔ "HOST=db PASSWORD= reboot" sets nothing and runs `reboot`.
    if (mayRun && !inAddress && /[ \t]/.test(text[at + 1] ?? '') && !/\s$/.test(head)) continue;
    const before = head.slice(0, named.index), words = inAddress ? undefined : NAME_OF_WORDS.exec(head)?.[1];
    const openers = [decodedName(named[1]!), ...(words === undefined ? [] : [words])].flatMap((name) => opens(name) ?? []);
    // A setting ends as it began: `;a=b;`, `(a=b)`, `?a=b&`.
    const began = /(&(?=amp;)|[;,(&?#])(?:amp;)?[ \t]*$/.exec(before)?.[1] ?? '';
    const quote = (inAddress && closer) || openQuote(), begin = at + 1 + (inAddress ? 0 : /^[ \t]?/.exec(text.slice(at + 1, at + 2))![0].length);
    const end = Math.min(inAddress ? address : endOfLine(begin), quote === '' ? text.length : nextQuote(quote, begin));
    const upTo = (signs: string): number => {
      let to = begin;
      while (to < end && !signs.includes(text[to]!)) to += 1;
      return to;
    };
    if (openers.length === 0) {
      // An address in this one, or its settings, with their signs written as `%3A`. ⛔ Read once, however many settings it has.
      if (!inAddress || encoded || at < read) continue;
      read = upTo('&#');
      const value = text.slice(begin, read);
      if (!HOLDS_ONE_ENCODED.test(value)) continue;
      const [plain, places] = decoded(value);
      for (const [from, to] of coversIn(plain, opens, isRun, mayRun, true)) cover([begin + places[from]!, begin + places[to]!], ...ends);
      continue;
    }
    const inBraces = text[begin] === '{' && text[begin + 1] !== '{' && began === ';';
    if (!inBraces && matchAt(BEGINS_WITH_NONE, text, begin) !== undefined) continue;
    const bySemicolon = began === ';' || (began === '' && !inAddress && settings?.bySemicolon === true && (words !== undefined || !/\s$/.test(before) || before.trim() === ''));
    const inQuotes = text[begin] === quote ? undefined : inBraces ? matchAt(IN_BRACES, text, begin) : inAddress ? undefined : matchAt(IN_QUOTES, text, begin);
    let from = begin, to: number;
    if (mayRun && (inQuotes !== undefined ? IS_CODE.test(inQuotes) : isRun && !inAddress && BEGINS_AS_CODE.test(text.slice(begin, begin + 100)))) continue;
    if (inQuotes !== undefined) { from += 1; to = begin + inQuotes.length - 1; }
    else if (began === '(' || began === ',') to = upTo(',) \t');
    else if (inAddress) to = upTo(began !== ';' ? '&#' : query < at ? ';&#' : ';');
    else if (bySemicolon && !mayRun) to = begin + UP_TO_SEMICOLON.exec(text.slice(begin, end))![0].length;
    else to = upTo(' \t');
    done = Math.max(done, to);
    // "…?token=8f2c9d. The link expires in 20 minutes." ⛔ The full stop is the sentence's.
    if (inAddress && to > from + 1 && /[.,]/.test(text[to - 1]!) && /^(?:$|[\s"'`<)])/.test(text.slice(to, to + 1))) to -= 1;
    const value = text.slice(from, to);
    if (/[ \t]/.test(text[from - 1]!) && SETS_ONE.test(value)) { done = Math.min(done, from); continue; }
    if (value !== '' && !isSentence(value) && openers.some((opened) => opened(value))) cover([from, to], SETS_MORE, ...ends);
  }
  // `WIFI:T:WPA;S:Guests;P:…;;`, what a phone reads from the square on the wall.
  if (text.includes('WIFI:')) {
    for (const network of text.matchAll(/WIFI:(?:[A-Z]\d?:(?:\\.|[^;\\\r\n]){0,200};){0,8}?P:((?:\\.|[^;\\\r\n]){1,128})/g)) cover([network.index + network[0].length - network[1]!.length, network.index + network[0].length]);
  }
  for (const hook of text.matchAll(WEBHOOK)) if (IS_A_KEY.test(hook[1]!)) cover([hook.index + hook[0].length - hook[1]!.length, hook.index + hook[0].length]);
  return covers;
};

/** `isRun`: whether this text is a command, a script or a file. */
export const withoutPasswords = (text: string, opens: Opens, isRun = false): string => {
  if (!/[=@]|WIFI:|hooks\.slack|discord|telegram/i.test(text)) return text;
  let out = '', copied = 0;
  for (const [from, to] of coversIn(text, opens, isRun, isRun || !isNothingElse(text)).sort((one, other) => one[0] - other[0])) {
    if (from < copied) continue;
    out += text.slice(copied, from) + COVERED;
    copied = to;
  }
  return copied === 0 ? text : out + text.slice(copied);
};
