/**
 * Languages to try when a word is missing from a mail or calendar search.
 *
 * A search matches words, so "dentist" never finds the Dutch dentist's "tandarts", and an AI told only that an email "may be in
 * another language" leaves it there or guesses its way through five of them. Told which ones there are, it asks for the word
 * in each at once.
 *
 * By the small words every text is full of, or by the script. Best effort: a language not listed here, or an email of a few
 * words, is not named, so nobody may read the answer as "all of them", and a wrong name costs one more search. Only names of
 * languages leave this file, never a word of an email or event.
 */

import type { Collection } from './collections/types.js';

/** The small words of a language, those its neighbours do not share first, then those people write to each other with: without
 *  "am" and "tu es" there, "I am in at 9 am" read as German and "Tu es libre ?" as Spanish. */
const SMALL_WORDS: Readonly<Record<string, string>> = {
  English: 'the and you your for with this that are have from will our please is of to we be was has can not it on in at by an if any all my but hello dear thanks regards am i do me so there they what when she he his her were which would about just know get see time let up out',
  German: 'der die das und nicht sie ist für mit auf wir ihre ihr eine einen den dem von zu bitte auch am im sich haben wird sind in guten hallo liebe grüße danke ich du wie hat oder aber noch wenn nur kann haben bei uns mir dir',
  French: 'le les des vous votre est une pour dans nous et pas sur avec que du au vos merci cette être ce il ne à la de bonjour madame monsieur cordialement je tu es on qui sont plus mais si ma mon ton ta où',
  Spanish: 'el los las para por con una su que del es está usted puede hasta y gracias en se sus le tu esta no al la de buenos días hola estimado saludo saludos yo mi me te como más pero si ya muy es sin este cuando cuenta nuestro nuestra hemos nos ser desde favor',
  Portuguese: 'os uma para com não você seu sua do da em por está obrigado são ao no na se dos mais foi e o de olá bom dia prezado cumprimentos eu mas mais como já se é um',
  Italian: 'il gli di che per non una con della sono è grazie nel alla si le del ha lo i la tuo suo questo dal un buongiorno gentile cordiali saluti ciao ho hai mi ti ci sei come più anche sul alle ma o se',
  Dutch: 'het een van uw niet voor op met wij zijn bij aan ons dat kunt u je en is te deze wordt naar jouw om de in beste geachte groet groeten hallo ik jij heb heeft maar nog als dan ook naar bent',
  Swedish: 'och att det är för inte som din ditt med vi på har du kan till av en ett den dig om från i hej hälsningar tack',
  Danish: 'og at det er ikke til din jeg vi på med har af kan du som dig den for en et fra hvis i hej venlig hilsen tak',
  Norwegian: 'og å det er ikke til din jeg vi på med har av kan du som deg den for en et fra hvis dette i hei vennlig hilsen takk',
  Finnish: 'ja on ei että se voit sinun kanssa tai ovat mutta kiitos meidän olet jos sen tämä ole hei terveisin hyvää päivää ystävällisin tästä sitä älä kun viimeistään sinulle alla olevaa voimassa klo saat koko',
  Polish: 'i w nie na do się z jest że to dla oraz prosimy twoje dziękujemy jeśli od twój tego jej za ten dzień dobry szanowni pani pan pozdrawiam',
  Czech: 'a je v na se že pro jsme vás vaše váš děkujeme není nebo který s si tento do pokud prosím jste dobrý den vážený pozdravem',
  Slovak: 'a je v na sa že pre sme vás vaše váš ďakujeme nie alebo ktorý s si tento do ak prosím ste dobrý deň vážený pozdravom',
  Hungarian: 'a az és nem hogy egy van meg köszönjük ön kérjük vagy ha ez ezt el önnek volt is kedves tisztelt üdvözlettel jó napot',
  Romanian: 'și în nu este pentru cu din vă dumneavoastră mulțumim la de sunt care dacă acest să pe al o bună ziua stimate cu',
  Turkish: 've bir için bu ile de da sizin teşekkürler olarak lütfen değil eğer mı mi siz merhaba sayın saygılarımızla iyi günler',
  Indonesian: 'dan yang anda untuk dengan ini di tidak kami dari akan terima kasih atau adalah jika pada ke halo selamat hormat salam',
  Vietnamese: 'và của không cho bạn là có được với các một những xin cảm ơn này để trong vui lòng quý chào trân trọng kính',
  Catalan: 'el els les amb per que és una i gràcies del seva nostre són al la no de vostre aquest si teu hola bon dia salutacions',
  Croatian: 'i u je na se da za ne vaš vaše od su ako ili hvala s ovaj smo to nije što molimo dobar dan poštovani pozdrav',
  Serbian: 'и у је на се да за не ваш ваше од су ако или хвала овај смо то није што молимо добар дан поштовани поздрав',
  Russian: 'и не на что вы для это с ваш в если ваша по от мы как никому к вас его до за из у о или но все будет здравствуйте добрый день уважением спасибо пожалуйста',
  Ukrainian: 'і та не що ви для це ваш у в якщо на ваша від ми як нікому до вас його з цей за із про або але вітаємо добрий день повагою дякуємо будь ласка',
  Bulgarian: 'и на за не да от се ви ще с това ако вашият вашата в е сме към или здравейте уважаеми поздрави благодарим моля',
  Arabic: 'في من على إلى أن هذا التي مع لا هو أو هذه تم عن إذا لم مرحبا عزيزي شكرا تحياتنا السلام عليكم يرجى',
  Persian: 'و در به از که این را شما است با برای نیست می خود آن هر سلام گرامی متشکریم لطفا',
};
/** Each small word with the languages it is in: one that is in five of them says a fifth of what one of its own does. */
const LANGUAGES_OF = new Map<string, string[]>();
for (const [name, words] of Object.entries(SMALL_WORDS)) {
  for (const word of new Set(words.split(' '))) LANGUAGES_OF.set(word, [...(LANGUAGES_OF.get(word) ?? []), name]);
}

/** Japanese is written in Chinese characters with its own between them, in a subject line often a single one. */
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const HAN = /\p{Script=Han}/gu;
/** Scripts one language is written in. Before the words: these hold no spaces to find words by, or no other language uses them. */
const SCRIPTS: ReadonlyArray<readonly [string, RegExp]> = [
  ['Korean', /\p{Script=Hangul}/gu], ['Thai', /\p{Script=Thai}/gu], ['Greek', /\p{Script=Greek}/gu], ['Hebrew', /\p{Script=Hebrew}/gu], ['Hindi', /\p{Script=Devanagari}/gu],
];

/** The language one text is written in, or none when it is too short or too mixed to say. */
export const languageOf = (text: string): string | undefined => {
  const count = (letters: RegExp): number => text.match(letters)?.length ?? 0;
  const enough = count(/\p{L}/gu) * 0.2, kana = count(KANA), han = count(HAN);
  if (kana + han > enough) return kana > (kana + han) * 0.05 ? 'Japanese' : 'Chinese';
  for (const [name, script] of SCRIPTS) if (count(script) > enough) return name;
  const score = new Map<string, number>();
  for (const word of text.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? []) {
    const languages = LANGUAGES_OF.get(word) ?? [];
    for (const name of languages) score.set(name, (score.get(name) ?? 0) + 1 / languages.length);
  }
  const [best, next] = [...score].sort((a, b) => b[1] - a[1]);
  return best !== undefined && best[1] >= 1.5 && best[1] >= 1.4 * (next?.[1] ?? 0) ? best[0] : undefined;
};

/** How many of the newest emails are looked at, and how much of each: about a hundredth of a second for a full mailbox. */
const EMAILS_READ = 400;
const LETTERS_READ = 1_500;
const MOST_NAMED = 5;

/** Keep the samples separate so each email or event has one vote, however long it is. */
export const frequentLanguages = (samples: Iterable<string>): string[] => {
  const counts = new Map<string, number>();
  for (const text of samples) {
    const language = languageOf(text);
    if (language !== undefined) counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, MOST_NAMED).map(([language]) => language);
};

function* mailSamples(mailboxes: readonly Collection[]): Iterable<string> {
  for (const box of mailboxes) {
    for (const row of box.list({ platform: box.platform, slug: box.slug, limit: EMAILS_READ })) {
      yield `${String(row.hot_fields.subject ?? '').slice(0, LETTERS_READ)}\n${(row.body_inline ?? '').slice(0, LETTERS_READ)}`;
    }
  }
}

export const mailLanguages = (mailboxes: readonly Collection[]): string[] => frequentLanguages(mailSamples(mailboxes));
