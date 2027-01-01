/**
 * D-444 §10 — an answer that is one word: "Please reply with one word: Approved or Rejected."
 *
 * ⛔ NOTHING A PERSON WROTE IS PASSED OVER UNSEEN. The word counts only when everything beside it, in their own lines, is
 *   - a greeting, a thank-you, a closing or a plain yes: a phrase of the lists below, which leaves the answer as it is, or
 *   - their own name, or their mail app's footer, or
 *   - what stands under every email of theirs, and only where the owner has seen exactly those lines: a signature, a
 *     disclaimer, their company's warning about mail from outside.
 * Anything else — "Not approved", "Approved once finance agrees", a question mark, a second word of the list — and no answer
 * is read. The owner is asked then (`ask_owner`), so what this misses costs them a click and starts nothing. That is why
 * every doubt here goes to "no answer": a phrase missing from a list is harmless, a wrong one in it is not.
 *
 * Words are compared whole, never searched for. Pure.
 */

import { createHash } from 'node:crypto';

import { FREE_MAIL_DOMAINS } from '@recued/contracts';

export interface WordCase {
  readonly word: string;
  readonly value: string;
}

export type WordAlone =
  /** One of the words, and nothing beside it that could matter. */
  | { readonly kind: 'word'; readonly value: string }
  /** One of the words, with lines of a signature or a disclaimer that the owner has not seen: their digests
   *  (`signatureLineDigest`). It is no answer yet. */
  | { readonly kind: 'signed'; readonly value: string; readonly signature: readonly string[] }
  /** A thank-you, and no more than a greeting or a name beside it. */
  | { readonly kind: 'only_thanks' }
  | { readonly kind: 'other' };

export interface WordAloneSender {
  /** As their mail shows it; empty where it isn't known. */
  readonly name: string;
  readonly address: string;
}

/** Past this, an answer is no one-word answer, whatever its disclaimer is. */
const MAX_TEXT = 20_000;
const MAX_SIGNATURE_LINES = 60;

// ────────────────────────────────────────────────────────────────
// How words are compared
// ────────────────────────────────────────────────────────────────

/** Without case and accents: "Refuse" is "Refusé", "ONAYLANDI" is "Onaylandı" and "Утвержден" is "Утверждён". Only the accents of
 *  Latin, Greek and Cyrillic letters go: elsewhere a mark is part of the letter. */
const fold = (text: string): string =>
  text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/ß/g, 'ss');

/** What may stand around a word and changes nothing. ⛔ Not a question mark, a crossing out or any other sign: those stay, and the
 *  word is then not the word. */
const AROUND = /[*_"“”„«»‹›'‘’`´()[\]¡]/g;
const ENDS = /[\s.,;!。]+$/u;
const spelled = (text: string): string => text.toLowerCase().replace(AROUND, '').replace(/\s+/g, ' ').replace(ENDS, '').trim();
const key = (text: string): string => fold(text).replace(AROUND, '').replace(/\s+/g, ' ').replace(ENDS, '').trim();

/** Signs that say yes to a word or nothing at all. A cross, a thumb down or a question stays in the text. */
const KIND_SIGNS = /(?:👍|👌|🙏|👏|🙂|😊|😀|😃|😄|😁|✅|✔|☑|🎉)[\u{1F3FB}-\u{1F3FF}\uFE0F]*|[:;]-?\)(?!\p{L})/gu;

/** Of those, the ones that say yes: with a thank-you beside them they are an answer, and none of the words. */
const YES_SIGNS = /👍|👌|✅|✔|☑/u;

/** What a mail app writes for a picture, or behind a word that is a link. A link somebody wrote out stays. */
const BEHIND = /\[(?:cid:|https?:\/\/)[^\]]*\]|<(?:https?:|mailto:|tel:)[^>]*>/giu;

/** A title's dot ends no sentence. */
const TITLE_DOT = /(?<!\p{L})(Dr|Prof|Mrs|Mr|Ms|Mx|Hr|Fr|Ing|Dipl|Sra|Sr|Dott|Avv|i|A|V|p|S)\.(?=\s?\p{L})/gu;
const BULLET = /^[\s•·*–—-]+(?=\S)/u;

/** One line as its parts: "Hi Ben, approved. Thanks!" is three. */
const partsOf = (line: string): string[] =>
  line.replace(TITLE_DOT, '$1 ').split(/[.,;!/。、・،۔।]+|\s[-–—]+\s|:\s/u).map((part) => part.replace(/\s+/g, ' ').trim()).filter((part) => key(part) !== '');

// ────────────────────────────────────────────────────────────────
// Phrases that say nothing about an answer
// ────────────────────────────────────────────────────────────────

/** `assent` alone is an answer, and none of the words: "Yes" where Approved was asked for goes to the owner. */
type PhraseKind = 'greeting' | 'thanks' | 'closing' | 'assent';

const GREETINGS = `hi|hello|hey|hi there|hello there|dear|dear all|hi all|hello all|hi everyone|good morning|good afternoon|good evening|good day
hallo|hallo zusammen|guten morgen|guten tag|guten abend|moin|servus|grüezi|liebe|lieber|sehr geehrte|sehr geehrter|sehr geehrte damen und herren
bonjour|bonsoir|salut|cher|chère|hola|buenos días|buenas tardes|buenas noches|buenas|estimado|estimada|ciao|salve|buongiorno|buonasera|gentile|caro|cara
olá|oi|bom dia|boa tarde|boa noite|prezado|prezada|beste|hoi|dag|goedemorgen|goedemiddag|goedenavond|geachte|hej|hejsan|god morgon|god morgen|godmorgen
hei|moi|moikka|hyvää huomenta|cześć|dzień dobry|szanowny panie|szanowna pani|ahoj|dobrý den|dobrý deň|szia|jó napot|bună|bună ziua|zdravo|dobar dan
привет|здравствуйте|добрый день|доброе утро|вітаю|добрий день|γεια|γεια σας|γεια σου|καλημέρα|καλησπέρα|merhaba|günaydın|selam|iyi günler
こんにちは|お世話になっております|お疲れ様です|お疲れさまです|您好|你好|早上好|早安|안녕하세요|สวัสดี|สวัสดีครับ|สวัสดีค่ะ|xin chào|halo|selamat pagi|selamat siang|مرحبا|السلام عليكم|שלום|नमस्ते`;

const THANKS = `thanks|thank you|thx|ty|many thanks|thanks a lot|thanks again|thank you very much|thank you so much|thanks so much|danke|vielen dank|danke schön|dankeschön|danke sehr|danke dir|danke ihnen|besten dank|herzlichen dank
merci|merci beaucoup|merci bien|gracias|muchas gracias|mil gracias|obrigado|obrigada|muito obrigado|muito obrigada|grazie|grazie mille|molte grazie
bedankt|dank je|dank je wel|dankjewel|dank u|dank u wel|hartelijk dank|tack|tack så mycket|tak|mange tak|takk|tusen takk|kiitos|kiitos paljon
dzięki|dziękuję|bardzo dziękuję|děkuji|díky|ďakujem|köszönöm|köszi|mulțumesc|hvala|спасибо|большое спасибо|дякую|ευχαριστώ|ευχαριστώ πολύ|teşekkürler|teşekkür ederim
ありがとうございます|ありがとう|謝謝|谢谢|多谢|감사합니다|고맙습니다|ขอบคุณ|ขอบคุณครับ|ขอบคุณค่ะ|cảm ơn|terima kasih|شكرا|תודה|धन्यवाद
sorry|désolé|désolée|lo siento|desculpe|mi dispiace|tut mir leid|entschuldigung|sorry for the delay|sorry for the late reply|apologies for the delay|sorry für die späte antwort|entschuldigung für die späte antwort|désolé pour le retard|perdón por la demora|disculpa la demora|disculpe la demora`;

const CLOSINGS = `best|best regards|kind regards|warm regards|regards|rgds|best wishes|all the best|sincerely|sincerely yours|yours sincerely|yours faithfully|cheers|br|kr
mit freundlichen grüßen|mit freundlichen gruessen|mit freundlichem gruß|freundliche grüße|viele grüße|beste grüße|liebe grüße|herzliche grüße|schöne grüße|gruß|grüße|lg|mfg|vg
cordialement|bien cordialement|bien à vous|salutations|meilleures salutations|saludos|un saludo|saludos cordiales|atentamente|cordialmente|atenciosamente|cumprimentos|melhores cumprimentos|abraço|abraços
cordiali saluti|distinti saluti|saluti|un saluto|met vriendelijke groet|met vriendelijke groeten|vriendelijke groet|vriendelijke groeten|groet|groeten|mvg
med vänliga hälsningar|vänliga hälsningar|hälsningar|mvh|med venlig hilsen|venlig hilsen|hilsen|med vennlig hilsen|vennlig hilsen|ystävällisin terveisin|terveisin
pozdrawiam|z poważaniem|s pozdravem|s pozdravom|üdvözlettel|cu stimă|s poštovanjem|lijep pozdrav|с уважением|з повагою|με εκτίμηση|saygılarımla|iyi çalışmalar
よろしくお願いします|よろしくお願いいたします|宜しくお願いします|此致|敬礼|敬禮|祝好|trân trọng|hormat saya|مع التحية|בברכה
have a nice day|have a great day|have a good day|have a good weekend|have a nice weekend|have a great weekend|schönen tag|schönen tag noch|schönes wochenende|bonne journée|bonne soirée|bon week-end
buen día|que tengas buen día|buen fin de semana|buona giornata|buon weekend|bom fim de semana|fijne dag|fijn weekend|ha en bra dag|trevlig helg|god weekend|miłego dnia`;

const ASSENTS = 'yes|yep|yeah|ok|okay|ja|jawohl|oui|sí|si|sim|sì|да|так|ναι|evet|はい|是|是的|好|好的|네|예|ใช่|vâng|نعم|כן|हाँ';

const PHRASES: ReadonlyMap<string, PhraseKind> = new Map(([
  ['assent', ASSENTS], ['greeting', GREETINGS], ['thanks', THANKS], ['closing', CLOSINGS],
] as const)
  .flatMap(([kind, list]) => list.split(/[|\n]/).map((phrase): [string, PhraseKind] => [key(phrase), kind])));

/** What joins two of them: "Thanks and best regards". */
const JOINED = / (?:&|\+|and|und|et|y|e|en|och|og|ja|i|a|и|та) /;

const TITLES = new Set(`dr prof mr mrs ms mx miss herr frau hr fr ing dipl mba phd msc bsc ma ba sr sra srta jr m mme mlle dott dottssa avv sig sigra pan pani`.split(' '));
/** A name as one is written, "Ortega" and never "WAIT": whom somebody greets or thanks. */
const NAME_WORD = /^\p{Lu}\p{M}*(?:\p{Ll}|['’-]\p{Lu})[\p{L}\p{M}'’-]*$/u;

/** A phrase of the lists, alone, joined with another, or said to somebody by name: "Dear Ms Ortega", "Thanks Ben". */
const phraseKind = (part: string): PhraseKind | null => {
  const whole = key(part);
  const known = PHRASES.get(whole);
  if (known !== undefined) return known;
  const joined = whole.split(JOINED).map((half) => PHRASES.get(half));
  if (joined.length > 1 && joined.every((kind) => kind !== undefined)) {
    return joined.includes('assent') ? 'assent' : joined.includes('closing') ? 'closing' : joined[0]!;
  }
  const words = part.split(' ');
  for (let named = 1; named <= 4 && named < words.length; named += 1) {
    const kind = PHRASES.get(key(words.slice(0, -named).join(' ')));
    if (kind !== undefined) {
      return words.slice(-named).every((word) => NAME_WORD.test(word.replace(AROUND, '')) || TITLES.has(key(word))) ? kind : null;
    }
  }
  return null;
};

// ────────────────────────────────────────────────────────────────
// How a person signs
// ────────────────────────────────────────────────────────────────

const wordsOf = (text: string): string[] => key(text).split(/[\s.,|/\\@_+-]+/u).filter((word) => word !== '');

const DEVICE = /^(?:iphone|ipad|ipod|ios|android|samsung|galaxy|huawei|xiaomi|pixel|blackberry|outlook|windows|gmail|yahoo|proton|gmx|thunderbird)\p{L}*$/u;
const wordSet = (list: string): ReadonlySet<string> => new Set(fold(list).split(/\s+/));
/** "Sendt fra min iPhone", "Télécharger Outlook pour Android". ⛔ A line is a mail app's own only when it holds the verb, the
 *  device and no word that isn't here: "Sent it to finance first" and "For iPad" are the person's. */
const SENT = wordSet(`sent gesendet envoyé envoyée enviado inviato verstuurd verzonden skickat sendt lähetetty wysłane wysłano odesláno odoslané
trimis poslano отправлено надіслано gönderildi`);
const GET = wordSet(`get download holen herunterladen télécharger obtenir obtener obtén descargar obter scarica ottieni downloaden hämta hent lataa
pobierz edinin`);
const BETWEEN = wordSet(`from my with via on the app for mobile mail email phone tablet von meinem meiner mit der für sie sich handy smartphone
de mon à partir depuis appareil pour desde mi para do meu dispositivo móvil celular o da dal mio per vanaf vanuit mijn voor från min för fra til
z ze programu w systemie dla telefonu smartfona pro pe с из моего для з мого için uygulamasını`);
const SENT_TOGETHER = /から送信|에서 보냄|发自我的|發自我的|来自我的|來自我的|发送|發送|傳送/gu;
const isFooter = (line: string): boolean => {
  const words = wordsOf(key(line).replace(/从我的|從我的|나의/gu, ' ').replace(SENT_TOGETHER, ' sent '));
  return words.length <= 10 && words.some((word) => DEVICE.test(word))
    && (words.some((word) => SENT.has(word)) || (words.includes('outlook') && words.some((word) => GET.has(word))))
    && words.every((word) => DEVICE.test(word) || SENT.has(word) || GET.has(word) || BETWEEN.has(word));
};

/** A line of signs only, as many draw above their signature. */
const isRule = (line: string): boolean => /^[\s\-–—_=*#~•|.]+$/u.test(line);

interface Signer {
  /** The line is their name, with or without a title or an initial. */
  isName(line: string): boolean;
  /** The line names them, their company, a number or an address, beside other words: here they sign. */
  signs(line: string): boolean;
}

const signerOf = ({ name, address }: WordAloneSender): Signer => {
  const at = address.lastIndexOf('@');
  const domain = at < 0 ? '' : address.slice(at + 1).toLowerCase();
  const full = wordsOf(name.includes('@') ? '' : name);
  const own = new Set([...full, ...wordsOf(at < 0 ? '' : address.slice(0, at))].filter((word) => word.length > 1 && !/^\d+$/.test(word)));
  // Written together, as names are in Chinese, Japanese and Korean.
  if (full.length > 1) for (const joined of [full.join(''), [...full].reverse().join('')]) own.add(joined);
  const initials = full.map((word) => word[0]).join('');
  const company = FREE_MAIL_DOMAINS.has(domain) ? [] : domain.split('.').slice(0, -1).map(fold)
    .filter((label) => label.length > 3 && label !== 'mail');
  return {
    isName: (line) => {
      const words = wordsOf(line);
      if (words.length === 0 || words.length > 8) return false;
      if (words.length === 1 && initials.length > 1 && words[0] === initials) return true;
      return words.some((word) => own.has(word))
        && words.every((word) => own.has(word) || TITLES.has(word) || (word.length === 1 && /\p{Script=Latin}/u.test(word)));
    },
    signs: (line) => {
      const words = wordsOf(line);
      return words.some((word) => own.has(word) || DEVICE.test(word) || company.some((label) => word.startsWith(label)))
        || /@\w|(?:\d[\s().+/-]*){7}/.test(line);
    },
  };
};

/** What stands under every email of a company, or above it. No person writes so long a line under a one-word answer, and the
 *  owner sees it once all the same. */
const isNotice = (line: string): boolean => line.length >= 120
  || /^\[?(?:caution|external|warning|attention|achtung|vorsicht|extern|externe|externo|esterno|atenci[oó]n|attenzione|let op)\b/i.test(line);

/** A line of a signature, as it is remembered: never its text. */
export const signatureLineDigest = (line: string): string =>
  createHash('sha256').update('mail-signature-line\u0000').update(key(line)).digest('hex').slice(0, 24);

// ────────────────────────────────────────────────────────────────

/** The one word that `own` — what a person wrote, without what they answer, in canonical text (`canonicalMailFactText`) —
 *  says. `seen`: a line this person has signed with before, by its digest. */
export const readWordAlone = (
  own: string,
  cases: readonly WordCase[],
  sender: WordAloneSender,
  seen: (digest: string) => boolean = () => false,
): WordAlone => {
  if (own.length > MAX_TEXT) return { kind: 'other' };
  const exact = new Map(cases.map((c) => [spelled(c.word), c.value]));
  const folded = new Map<string, Set<string>>();
  for (const c of cases) folded.set(key(c.word), (folded.get(key(c.word)) ?? new Set<string>()).add(c.value));
  /** The value a text is a word of. Two words that only an accent parts are told apart by it. */
  const valueOf = (text: string): string | undefined => {
    const values = folded.get(key(text));
    if (values === undefined) return undefined;
    return values.size === 1 ? [...values][0] : exact.get(spelled(text));
  };
  /** "Thanks Approved" greets nobody of that name. */
  const mentions = (part: string): boolean => [...folded.keys()].some((word) => ` ${key(part)} `.includes(` ${word} `));
  const signer = signerOf(sender);

  let value: string | undefined;
  let signing = false;
  let thanked = false;
  let said = false;
  const unseen: string[] = [];
  for (const raw of own.split(/\r?\n/)) {
    const line = raw.replace(BEHIND, ' ').replace(/\s+/g, ' ').trim();
    said ||= YES_SIGNS.test(line);
    const plain = line.replace(KIND_SIGNS, ' ').replace(/\s+/g, ' ').trim();
    if (plain === '') continue;
    if (isRule(plain)) {
      signing ||= value !== undefined;
      continue;
    }
    // In Greek a semicolon asks.
    const text = plain.replace(BULLET, '').replace(/;/g, /\p{Script=Greek}/u.test(plain) ? '?' : ';');
    const word = valueOf(text);
    if (word !== undefined) {
      if (value !== undefined && value !== word) return { kind: 'other' };
      value = word;
      continue;
    }
    if (isFooter(text) || signer.isName(text)) {
      signing ||= value !== undefined;
      continue;
    }
    // Each part is a word of the list, a phrase or their name, or the line says more than that.
    let more = false;
    let closes = false;
    let found = value;
    for (const part of partsOf(text)) {
      const partWord = valueOf(part);
      const phrase = partWord === undefined && !mentions(part) ? phraseKind(part) : null;
      if (partWord !== undefined) {
        if (found !== undefined && found !== partWord) return { kind: 'other' };
        found = partWord;
      } else if (phrase !== null) {
        closes ||= phrase === 'closing';
        thanked ||= phrase === 'thanks';
        said ||= phrase === 'assent';
      } else if (signer.isName(part)) closes = true;
      else more = true;
    }
    if (!more) {
      value = found;
      signing ||= closes && value !== undefined;
      continue;
    }
    // What they sign with, below the answer, or a notice of their company's: known, or the owner sees it once.
    signing ||= value !== undefined && signer.signs(text);
    if (!signing && !isNotice(text)) return { kind: 'other' };
    const digest = signatureLineDigest(text);
    if (!seen(digest)) unseen.push(digest);
    if (unseen.length > MAX_SIGNATURE_LINES) return { kind: 'other' };
  }
  if (value === undefined) return { kind: thanked && !said ? 'only_thanks' : 'other' };
  return unseen.length === 0 ? { kind: 'word', value } : { kind: 'signed', value, signature: [...new Set(unseen)] };
};
