/** Chromium auto-quote delimiters in outer-open, outer-close, inner-open, inner-close order.
 * Sampled from rendered nested quotes in Chromium 149.0.7827.0 for CLDR 48.2 locale IDs.
 * A default pair is listed only when an exact locale overrides its parent’s pair.
 * https://chromium.googlesource.com/chromium/src/+/149.0.7827.0/third_party/blink/renderer/platform/text/layout_locale.cc
 */
const localeGroups: readonly (readonly [delimiters: string, locales: string])[] = [
  ['«»‹›', 'am am-et az-cyrl az-cyrl-az fa fa-af fa-ir fr-ch'],
  ['”“’‘', 'ar ar-001 ar-ae ar-bh ar-dj ar-dz ar-eg ar-eh ar-er ar-il ar-iq ar-jo ar-km ' +
    'ar-kw ar-lb ar-ly ar-ma ar-mr ar-om ar-ps ar-qa ar-sa ar-sd ar-so ar-ss ar-sy ' +
    'ar-td ar-tn ar-ye ur ur-in ur-pk'],
  ['„“„“', 'bg bg-bg lt lt-lt'],
  ['„“‚‘', 'bs-cyrl bs-cyrl-ba cs cs-cz de de-at de-be de-ch de-de de-it de-li de-lu et ' +
    'et-ee hr hr-ba hr-hr sk sk-sk sl sl-si'],
  ['«»“”', 'ca ca-ad ca-es ca-es-valencia ca-fr ca-it el el-cy el-gr el-polyton es-us it ' +
    'it-ch it-it it-sm it-va pt-ao pt-ch pt-cv pt-gq pt-gw pt-lu pt-mo pt-mz pt-pt ' +
    'pt-st pt-tl'],
  ['””’’', 'fi fi-fi he he-il sv sv-ax sv-fi sv-se'],
  ['«»«»', 'fr fr-be fr-bf fr-bi fr-bj fr-bl fr-cd fr-cf fr-cg fr-ci fr-cm fr-dj fr-dz ' +
    'fr-fr fr-ga fr-gf fr-gn fr-gp fr-gq fr-ht fr-km fr-lu fr-ma fr-mc fr-mf fr-mg ' +
    'fr-ml fr-mq fr-mr fr-mu fr-nc fr-ne fr-pf fr-pm fr-re fr-rw fr-sc fr-sn fr-sy ' +
    'fr-td fr-tg fr-tn fr-vu fr-wf fr-yt'],
  ['«»”“', 'fr-ca'],
  ['„”»«', 'hu hu-hu'],
  ['「」『』', 'ja ja-jp zh-hant zh-hant-hk zh-hant-mo zh-hant-my zh-hant-tw'],
  ['»«›‹', 'kk-arab kk-arab-cn'],
  ['«»‘’', 'nb nb-no nb-sj nn nn-no no'],
  ['‘’‘’', 'nl nl-aw nl-be nl-bq nl-cw nl-nl nl-sr nl-sx ti-er'],
  ['„”«»', 'pl pl-pl ro ro-md ro-ro'],
  ['«»„“', 'ru ru-by ru-kg ru-kz ru-md ru-ru ru-ua uk uk-ua'],
  ['„”’’', 'sr sr-cyrl sr-cyrl-ba sr-cyrl-me sr-cyrl-rs sr-cyrl-xk sr-latn sr-latn-ba ' +
    'sr-latn-me sr-latn-rs sr-latn-xk'],
];

export const chromiumQuoteDelimiters: Readonly<Record<string, string>> = Object.fromEntries(
  localeGroups.flatMap(([marks, locales]) => locales.split(' ').map(locale => [locale, marks])),
);
