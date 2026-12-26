/**
 * D-423 P3 — what an email brings that lets somebody in: a sign-in code, or a
 * link that signs in or sets a password.
 *
 * By words, best effort, and generous: a wrong guess costs one needless line
 * under an email (`mail-sign-in-line.ts`), never the email itself. The rule reads the
 * subject and the opening, where such an email says what it is. It wants three
 * things together: something short that could be a code, a word for it, and what
 * it is for or what to do with it. A discount, a parcel locker, an order or a
 * front door has a code too, so words for those answer no.
 *
 * Measured on 1,196 made-up emails in 36 languages, written by other models
 * (`__tests__/fixtures/mail-sign-in.json`). Where the words of a language are
 * missing, the line is missing and nothing else: what is typed into a page is
 * compared with the emails themselves (`mail-typed-source.ts`), in any language.
 */

import { canonicalMailFactText } from '@recued/contracts';
import { typedCode } from './typed-text.js';

/** A code to type, or a link to open. The code as it stands in the email. */
export type MailSignIn = { readonly kind: 'code'; readonly code: string } | { readonly kind: 'link' };

/** What stands between words. A list of its own: with `\\p{L}` a rule this long takes seconds to build. */
const GAP = '\\s!-/:-@\\[-`{-¿×÷‐-⁯';
/** One rule from a list over several lines, for text in small letters (`small`).
 *  In a list, `~` stands for the rest of the word. */
const rule = (list: string): RegExp => new RegExp(list.replace(/\s*\n\s*/g, '').replaceAll('~', `[^${GAP}\\d]*`));
/** Whole words: no letter or digit may touch either end. */
const words = (list: string): RegExp => rule(`(?<![^${GAP}])(?:${list})(?![^${GAP}])`);
/** Anywhere: for scripts that write without spaces, or join small words on. */
const parts = rule;
const either = (...rules: readonly RegExp[]) => (text: string): boolean => rules.some((one) => one.test(text));

/** Something short enough to type: 4 to 8 digits, in groups too, or a short mix
 *  of letters and digits, or capitals that make no word. Not a price, a time, a
 *  date or part of a longer number. */
const SHORT_CODE = new RegExp([
  /(?<![\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}.,:/£$€¥₹₩#-])(?:\p{Nd}[ \-–·]?){3,7}\p{Nd}(?![\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]|[.,:/-]\p{Nd}|\s?[%\p{Sc}]|\s(?:грн|руб|лв|kr|zł|Kč|Ft|lei|[A-Z]{3})(?!\p{L}))/u,
  /(?<![\p{L}\p{N}-])(?!\d{1,3}-[a-z]{2,}(?![\p{L}\p{N}-]))(?=[\p{L}\d-]*\d)(?=[\p{L}\d-]*\p{L})[A-Za-z\p{Lu}0-9]{1,6}(?:-[A-Za-z\p{Lu}0-9]{2,6}){1,3}(?![\p{L}\p{N}-])/u,
  /(?<![\p{L}\p{N}-])(?=[\p{Lu}0-9]*\p{Lu})(?=[\p{Lu}0-9]*\d[\p{Lu}]*\d|[\p{Lu}0-9]{5})(?=[\p{Lu}0-9]*\d)[\p{Lu}0-9]{4,10}(?![\p{L}\p{N}-])/u,
  /(?<![\p{L}\p{N}-])(?=[A-Z0-9]{0,2}(?:[A-Z]\d|\d[A-Z]))[A-Z0-9]{3,4} [A-Z0-9]{3,4}(?![\p{L}\p{N}-])/u,
  /(?<![\p{L}\p{N}-])[A-Z]{3,5}-[A-Z]{3,5}(?![\p{L}\p{N}-])/u,
  /(?<![\p{L}\p{N}-])[B-DF-HJ-NP-TV-XZ]{5,8}(?![\p{L}\p{N}-])/u,
].map((one) => one.source).join('|'), 'gu');

/** Words for the code itself. */
const NAMES_IT = either(
  words(`pass ?codes?|~codes?|passwords?|pins?|otp|m?tan|tokens?|magic number|digits
    |kennwort|einmal~|ziffernfolge|zahlenfolge|c[oó]digos?|algarismos|clave|codic[ei]|cijfers|wachtwoord
    |mot de passe|contraseña|contrasenya|codi~|senha|palavra-passe|kod~|kód~|számsor~|~kod(?:en|e|a|u)?|cyfr~|has[lł]~|hesl~|şifre~|~koodi~|kertakäyttö~|tunnusluku~
    |engångslösenord|adgangskode|engangs~|cod(?:ul|uri)?|jelsz~|mã|kode~|kata sandi|κωδικ~
    |код~|пин~|пароль|парол~|лозинк~`),
  parts(`验证码|校验码|驗證碼|动态码|动态密码|口令|コード|番号|パスコード|ワンタイム|코드|인증번호|인증 번호|비밀번호|번호
    |رمز|كود|کد|كلمة مرور لمرة|קוד|חד[ -]פעמי|कोड|ओटीपी|पासकोड|รหัส|โค้ด`),
);
/** What to do with it. */
const SAYS_TYPE_IT = either(
  words(`enter|type|paste|copy|use|pop|submit|key in|gib|geben|eingeben|tippen|saisi~|entrez|tapez|introdu~|ingres~|escrib~
    |inseri~|digit[aei]~|insira|voer|vul|typ|wpisz|podaj|wprowadź|gir~|yaz~|kullan~
    |ange|skriv|använd|knappa in|syötä~|kirjoit~|käytä|anna|indtast|brug|bruk|tast|zadejte|zadej|zadajte|použijte|použite|opište|vložte|unesite|upišite
    |adja meg|add meg|írja be|írd be|használ~|fes servir|escriu|introdueix|folose~|tasta~|scrie~|nhập|dùng|sử dụng|điền|masukkan|gunakan|ketik|salin
    |εισ[αά]γ~|πληκτρολογ~|χρησιμοποι~|βάλτε|введ~|впиш~|введіть|укаж~|вкажіть|использ~|використ~|вставьте|скопируйте|въвед~`),
  parts(`输入|輸入|填写|入力|입력|أدخل|ادخل|إدخال|استخدم|اكتب|وارد کنید|הזן|הזינו|הזיני|להזין|הקלד|הקליד|להקליד|השתמש|दर्ज|डालें|उपयोग कर|टाइप कर|กรอก|ป้อน|ใส่|ใช้`),
);
/** What it is good for: getting in, or making a payment real. */
const LETS_IN = either(
  words(`verif~|confirm (?:your|that|this|it)|authori[sz]~|authenticat~|identity|sign(?:ing)?[ -]?in|log(?:ging|in)?[ -]?in|login~|log on|get (?:back )?in(?:to)?|access|approve|activat~
    |your account|new account|checkout|payment|anmeld~|bestätig~|konto~|überweisung|zahlung|einlogg~|freigabe
    |connexion|connect~|vérifi~|valid(?:er|ez|ation)|confirme~|comptes?|sessió|pagament|paiement|identité|verific~|inici~ (?:de )?sesión|acce~|cuenta|pago|identidad
    |conferm~|account|pagamento|identità|conta|iniciar sessão|entrar|inlog~|bevestig~|betaling~|weryfikac~|potwierd~|logowani~|zalog~|konta|płatno~
    |doğrula~|giriş~|hesab~|ödeme~|onayla~
    |verifier~|bekräft~|logga in|inloggning~|betalning~|godkänn~|bekræft~|bekreft~|log ind|logg inn|vahvist~|kirjau~|tili(?!a)~|tunnistau~|maksu~|hyväksy~
    |ověř~|over(?:enie|enia|ovac~|iť|te)|potvr~|přihl[áa]~|prihl[áa]~|účt~|účet|platb~|prijav~
    |ellenőrz~|(?:meg)?erősít~|hitelesít~|bejelentkez~|belép~|fiók~|fizetés~|jóváhagy~
    |confirm~|autentific~|conect~|contul~|plat[ăa]|plății|xác minh|xác nhận|xác thực|đăng nhập|tài khoản|thanh toán|verifikasi|konfirmasi|masuk|akun|pembayaran|otorisasi
    |επαλήθευσ~|επαληθεύσ~|επιβεβα~|σύνδεσ~|συνδεθ~|λογαριασμ~|πληρωμ~|ταυτότητ~
    |подтвер~|вход~|войти|войдите|авториз~|аккаунт~|учетн~|учётн~|оплат~|плат[её]ж~|підтвер~|вхід|увійти|увійд~|акаунт~|обліков~|платіж~|потвър~`),
  parts(`验证|驗證|登录|登入|账户|帐户|帳戶|支付|付款|注册|認証|ログイン|確認|アカウント|支払|인증|로그인|계정|결제|본인|تحقق|تأكيد|لتأكيد|الدخول|حساب|الدفع|دفعت|ورود|تأیید|پرداخت
    |אימות|לאמת|לאשר|אישור|כניסה|להתחבר|התחבר|חשבון|תשלום|सत्याप|पुष्टि|लॉगिन|लॉग इन|साइन इन|साइन-इन|खाता|खाते|भुगतान|ยืนยัน|เข้าสู่ระบบ|ลงชื่อเข้า|บัญชี|ชำระ`),
);
/** Names that only a sign-in code has: beside one of these, an order or a booking may be named too. */
const SURELY = parts(`(?:verification|security|sign-?in|log-?in|authenti[cs]ation|one[- ]?time) (?:pass)?(?:code|password|pin)|\\b(?:otp|2fa|m?tan)\\b|einmal(?:code|passwort|kennwort)|(?:bestätigungs|sicherheits|anmelde)code|code de (?:vérification|sécurité|connexion)|código de (?:verificación|seguridad|acceso|verificação|segurança)|codice di (?:verifica|sicurezza|accesso)
  |verificatiecode|beveiligingscode|kod (?:weryfikacyjny|bezpieczeństwa)|doğrulama kodu|güvenlik kodu|验证码|驗證碼|認証コード|確認コード|인증번호|인증 번호|код (?:подтверждения|підтвердження)`);
/** Codes and numbers that let nobody in. */
const OTHER_NUMBER = either(
  words(`discount|promo~|voucher|coupon|gutschein~|rabatt?~|descompte~|diskaun|remise|réduction|descuento|sconto|desconto|korting~|indirim~|sort[ -]?code|post ?code|zip code|postleitzahl|code postal|código postal|codice postale|kod pocztowy|posta kodu
    |offers?|offre~|angebot~|oferta~|offerta~|aanbieding~|refer(?:ral)?s? (?:a friend|code|link)|gift ?cards?|meter reading|customer number|account number is|wi-?fi|wlan|parking|parkhaus|parkplatz~|pysäköin~|parkering~|gym|fitness|sala de sport|gimnasi~|palestra
    |flights?|hotel~|tickets?|webinar~|workshop~|check[ -]?in|rastre~|seguimiento|numéro de suivi|(?:seu|teu|su|tu) pedido|encomenda~|qr|locker|pick-?up|abhol~|retrait|recog~|ritir~|levantamento|ophaal~|afhaal~|odbior~|teslim~|dress ?code|booking~|buchung~|réservation|reserva|prenotazione|boeking~|rezerwac~|rezervasyon~
    |order (?:no|num~)|order #\\S*|bestellnummer|commande n\\S*|pedido n\\S*|numero ordine|invoice|rechnung~|facture|factura|fattura|fatura~|factuur|faktur~|error code|source code|code review|pull request|tracking|sendungs~
    |kupong?~|postnummer|pakke~|afhent~|hentekode~|pošiljk~|preuzim~|zásielk~|výdajn~|v[yý]zdvih~|vyzvedn~|balík~|popust~|kontrol~ kódu|ulasan kode|cod~ de client|contract~|bungkusan|pengambilan|tempahan|poskod|paquets?|recollida|codi postal|beställning~|bokning~|utlämning~|hämt~|paketet|pukukoodi~|alennus~|alekoodi~|kuponki~|postinumero~|tilau~|varau~|nouto~|noud~|lasku~|slev~|zľav~|psč|objednáv~|rezervac~|zásilk~|výdej~
    |kedvezmény~|irányítószám~|rendelés~|foglalás~|csomag~|átvétel~|átvev~|számla~|reducer~|cod poștal|comand~|comenzi~|rezervar~|colet~|giảm(?: giá)?|ưu đãi|khuyến mãi|mã bưu chính|đơn hàng|đặt phòng|đặt chỗ|bưu kiện|tủ khóa|hóa đơn
    |car ?park|garage|alarm|padlock|copier|printer|shed|elevator|swimming pool|toilets?|bike~|scooter~
    |meeting[ -]?(?:id|number|link)|join (?:the |our |a )?(?:zoom|teams|meeting|call|webex)|conference (?:id|call|code)|dial[ -]?in|webex|besprechungs-?id|meeting-?kennnummer|einwahl~
    |id de (?:la )?(?:réunion|reunión)|id (?:della )?riunione|id da reunião|vergadering[s-]?-?id|id spotkania|toplantı kimliği|id schůzky|mötes-?id|møde-?id|møte-?id|kokouksen tunnus|идентификатор (?:конференции|собрания)|ідентифікатор (?:конференції|наради)
    |diskon|kupon|voucher|kode pos|pesanan|pemesanan|reservasi|loker|έκπτωσ~|κουπόνι~|ταχυδρομικ~|παραγγελί~|κράτησ~|δέμα~|θυρίδα~|τιμολόγι~
    |промокод~|скидк~|купон~|индекс~|заказ~|бронир~|посылк~|ячейк~|накладн~|знижк~|індекс~|замовлен~|бронюв~|посилк~|поштомат~|рахунок-фактур~|фактур~|пратк~|пощенск~|пошиљ~|преузим~|поштанск~|попуст~|отстъпк~`),
  parts(`\\d{1,2} ?%|优惠|折扣|取件|发票|订单|クーポン|割引|郵便|注文|請求|受取|受け取|荷物|予約|包裹|郵遞|折價|할인|쿠폰|우편번호|주문|예약|배송|택배|보관함|송장|خصم|قسيمة|كوبون|البريدي|بسته|مرسوله|تخفیف|کد پستی|طلبك|طلبية|حجز|شحن|طرد|خزانة|فاتورة|הנחה|קופון|מיקוד|הזמנ[הות]|חניון|חניה|משלוח|חבילה|לוקר|חשבונית
    |会议号|会议 ?id|會議 ?id|ミーティング ?id|会議 ?id|회의 ?id|معرف الاجتماع|מזהה (?:ה)?פגישה|मीटिंग आईडी|รหัสการประชุม
    |छूट|कूपन|प्रोमो|ऑर्डर|बुकिंग|पार्सल|लॉकर|चालान|ส่วนลด|คูปอง|ไปรษณีย์|คำสั่งซื้อ|การจอง|พัสดุ|ล็อกเกอร์|ใบแจ้งหนี้`),
);
/** A house, a holiday flat, a gate or a key box: its code opens a door, not an account. */
const A_DOOR = either(
  words(`doors?|front ?door|holiday (?:home|flat|let)|cottage|chalets?|apartm~|appart~|ferienwohnung~|ferienhaus~|vakantie~|ferielejlighed~|sommerhus~|hytt[ae]~|chat[ay]|gîte|lägenhet~|gate|entrance|key ?box|lock ?box|key ?safe|haustür~|türcode|schlüssel~|eingangs?~|porte|portail|boîte à clés|puerta|(?:código|clave) del portal|portone|cancello|cassetta|porta|portão|cofre|voordeur|deurcode|sleutel~|digicode~|immeuble|interphone|portero|drzwi~|furtk~|bram(?:a|y|ie|ę|ą|ka|ki|kę|ce)|kapı~
    |dörr~|dør~|inngang~|leilighet~|feriebolig~|vrat[ai]~|ulazn~|dver~|vstupn~|portkod~|grind~|ovikoodi~|oven|portti~|dveř~|vchod~|brán~|ajtó~|kapu~|uș[aăi]~|poart~|cửa|cổng|pintu|gerbang|πόρτα~|θύρ~|двер~|врат~|зград~|етаж~|зал~|квартир~|апартамент~|подъезд~|домофон~|під.їзд~|хвіртк~`),
  parts(`לבניין|הבניין|לדירה|הדירה|출입|숙소|大门|大門|門鎖|門禁|公寓|درب|در ورودی|قفل|门锁|门禁|ドア|玄関|鍵|キーボックス|현관|도어|출입문|الباب|المدخل|البوابة|דלת|שער|दरवाज|गेट|ประตู`),
);
const PASSWORD = `password~|passwort~|kennwort~|mots? de passe|contraseñas?|palavras?-passe|senhas?|wachtwoord~|has[lł][aoe]~|şifre~|parol~|lösenord~|adgangskode~|passord~|salasana~|hesl[oa]~|jelsz~
  |mật khẩu|(?:kata )?sandi|κωδικ~ (?:πρόσβασης|σας)|κωδικ~|парол~|лозинк~`;
const RESETS = `reset~|forg[eo]t~|chang~|choos~|chose|create|set(?:ting)?|set up|new|zurücksetz~|zurück|neues?|ändern|festlegen|vergessen|réinitialis~|nouveau|oublié|choisi~|créer|défini~|restablec~|restaur~|nueva|cambi~|olvid~|crear?|(?:re)?impost~|nuova|dimentica~
  |redefini~|repor|reposi~|nova|esquec~|alterar|opnieuw|nieuwe?|vergeten|herstel~|instellen|stel|maak~|kies~|zresetuj~|resetow~|nowe~|zmie~|zmian~|ustaw~|sıfırla~|yeni~|unuttu~|belirle~|oluştur~
  |återställ~|nytt|byt~|glömt|välj|nulstil~|nyt|glemt|tilbakestill~|nollaa~|palaut~|vaih~|uusi|uuden|unohd~|aset~|obnov~|změn~|změň~|nové~|nastav~|zapomn~
  |visszaállít~|módosít~|új|beállít~|elfelejt~|schimb~|nou[ăa]?|seta~|uitat~|đặt lại|mới|đổi|quên|tạo|atur ulang|setel ulang|ganti|ubah|baru|buat|lupa|επαναφ~|αλλ[αά]~|νέο~|ορίσ~|ξεχ[αά]~|δημιουργ~
  |сброс~|сбросить|нов~|смен~|измен~|восстан~|забыл~|скин~|скид~|змін~|віднов~|забул~|створ~|созда~|установ~|встанов~|нулир~`;
/** A link that signs in, or that sets a password. */
const LINK_IN = either(
  rule(`(?<![^${GAP}])(?:(?:${RESETS})(?![^${GAP}])[^\\n]{0,40}(?<![^${GAP}])(?:${PASSWORD})|(?:${PASSWORD})(?![^${GAP}])[^\\n]{0,40}(?<![^${GAP}])(?:${RESETS}))(?![^${GAP}])`),
  parts(`(?:sign|log)(?:ging|ing)?[ -]?(?:back )?in\\b[^\\n]{0,60}\\b(?:link|button|click|tap|below)|\\b(?:link|button|click|tap)\\b[^\\n]{0,60}\\b(?:(?:sign|log)(?:ging|ing)?[ -]?(?:back )?in|get back in|access your)\\b
    |magic link|no password needed|without a password|anmelde-?link|login-?link|ohne (?:passwort|kennwort)|sans mot de passe|sin (?:clave|contraseña)|senza password|sem (?:palavra-passe|senha)|zonder wachtwoord|bez has[lł]a|şifresiz|utan lösenord|uden adgangskode|uten passord|ilman salasanaa|bez hesla|bez lozink[ei]|без лозинк[аеи]|tanpa kata laluan|sense contrasenya|jelszó nélkül|fără parolă|không cần mật khẩu|tanpa (?:kata )?sandi|χωρίς κωδικό|без парол~
    |connexion[^\\n]{0,40}lien|lien[^\\n]{0,40}(?:connexion|connecter)|enlace[^\\n]{0,50}(?:acceder|sesión|entrar|acceso)|link[^\\n]{0,40}(?:accedere|accesso|acesso|entrar|inloggen)|inloglink|link~[^\\n]{0,40}(?:logowani~|zalogow~)|giriş[^\\n]{0,30}(?:bağlant~|link)
    |inloggningslänk~|länk~[^\\n]{0,40}logga in|logga in[^\\n]{0,40}länk~|kirjautumislin~|lin[k]~[^\\n]{0,40}kirjau~|kirjau~[^\\n]{0,40}link~|odkaz~[^\\n]{0,40}přihl~|přihl~[^\\n]{0,40}odkaz~
    |(?:bejelentkezési|belépési) (?:link|hivatkozás)~|(?:link|hivatkozás)~[^\\n]{0,40}(?:bejelentkez|belép)~|link~[^\\n]{0,40}(?:conect|autentific)~|(?:conect|autentific)~[^\\n]{0,40}link~|liên kết[^\\n]{0,40}đăng nhập|đăng nhập[^\\n]{0,40}liên kết|tautan[^\\n]{0,40}(?:masuk|login)|pautan[^\\n]{0,40}log masuk|enllaç[^\\n]{0,40}sessió|poveznic~[^\\n]{0,40}prijav~|(?:masuk|login)[^\\n]{0,40}tautan
    |σύνδεσμ~[^\\n]{0,40}(?:σύνδεσ(?!μ)|συνδεθ)~|(?:σύνδεσ(?!μ)|συνδεθ)~[^\\n]{0,40}σύνδεσμ~|ссылк~[^\\n]{0,40}(?:вход|войти|войд)~|(?:вход|войти|войд)~[^\\n]{0,40}ссылк~|посиланн~[^\\n]{0,40}(?:вход|увій|вхід)~|(?:вход|увій|вхід)~[^\\n]{0,40}посиланн~
    |密码|密碼|パスワード|ログイン(?:リンク|用)|登录链接|登入連結|비밀번호[^\\n]{0,20}(?:재설정|변경|설정|없이|초기화)|로그인 ?링크|링크[^\\n]{0,30}로그인|كلمة (?:المرور|السر|مرور)|رابط[^\\n]{0,30}الدخول|الدخول[^\\n]{0,30}رابط|رمز عبور|گذرواژه|(?:איפוס|לאפס|חדשה|בלי|ללא|לבחור)[^\\n]{0,30}סיסמ|סיסמ[^\\n]{0,30}(?:חדשה|איפוס)|קישור[^\\n]{0,30}(?:כניסה|התחבר)|(?:כניסה|התחבר)[^\\n]{0,30}קישור
    |पासवर्ड|(?:लॉगिन|साइन[ -]इन|लॉग इन)[^\\n]{0,30}लिंक|लिंक[^\\n]{0,30}(?:लॉगिन|साइन[ -]इन|लॉग इन)|รหัสผ่าน|ลิงก์[^\\n]{0,30}(?:เข้าสู่ระบบ|ลงชื่อเข้า)|(?:เข้าสู่ระบบ|ลงชื่อเข้า)[^\\n]{0,30}ลิงก์`),
);

/** A notice that the password is already changed: nothing in it is a key. */
const WAS_CHANGED = words(`(?:was|has been|were|wurde|a été|ha sido|se ha|fue|è stat[ao]|foi|is|został~)[^\\n]{0,20}(?:changed|updated|geändert|modifi~|cambiad~|cambiat~|alterad~|gewijzigd|zmienion~)|değiştirildi`);

/** How much of an email's text the rule reads: such an email says it early. */
const OPENING = 1_200;
/** A link is what such an email is about: it says so at once. */
const LINK_OPENING = 500;
/** How far from the code its words may stand, before and after it. */
const BEFORE = 130, AFTER = 110;
/** An email this short needs no more than a code and a word for it. */
const VERY_SHORT = 220;
/** Numbers looked at in one email. */
const MOST = 12;
/** Stands for an empty line, which is lost where white space is made one. No word ends or starts with it. */
const PARAGRAPH = ' ¶ ';
const NOT_WORDS: readonly RegExp[] = [/<[^<>]{0,2000}>/g, /\b(?:https?:\/\/|www\.)\S+/gi, /[^\s@]{1,64}@[^\s@]{1,190}/g];
const YEAR = /^(?:19|20)\d\d$/;
/** One form for reading words: as it looks, in small letters. */
const small = (text: string): string => canonicalMailFactText(text).toLowerCase();
/** The end of an address: a state and its zip code. */
const STATE = /(?<![\p{L}\p{N}])[A-Z]{2},? $/u;

/** Is it called the code right there: "your code is 482915", "482915 is your code"?
 *  No other number may stand between, nor, before a name after it, the end of its
 *  sentence or paragraph (`PARAGRAPH`). */
const isCalledIt = (text: string, at: number, end: number): boolean =>
  NAMES_IT(small(text.slice(Math.max(0, at - BEFORE), at).replace(/^.*\p{Nd}{3}/su, '')))
  || NAMES_IT(small(/^(?:(?!\p{Nd}{3}|[.!?。！？¶](?:\s|$)).)*/su.exec(text.slice(end, end + AFTER))?.[0] ?? ''));

/** The number in this text that stands where a sign-in code stands: beside a word
 *  for it, and what it is for or what to do with it. The subject counts as beside.
 *  `called`: only one that is called the code right there. */
const codeIn = (subject: string, text: string, wanted: (code: string) => boolean, called: boolean): string | undefined => {
  let looked = 0;
  for (const found of text.matchAll(SHORT_CODE)) {
    const [code] = found, at = found.index, before = text.slice(Math.max(0, at - BEFORE), at);
    if (!wanted(code)) continue;
    if (++looked > MOST) break;
    if (/^\d{5}$/.test(code) && STATE.test(before)) continue;
    if (YEAR.test(code) && !NAMES_IT(small(before.slice(-30)))) continue;
    const near = small(`${subject}\n${before}${code}${text.slice(at + code.length, at + code.length + AFTER)}`);
    if (A_DOOR(near) || (OTHER_NUMBER(near) && !SURELY.test(near))) continue;
    if (called && !isCalledIt(text, at, at + code.length)) continue;
    const named = NAMES_IT(near), typed = SAYS_TYPE_IT(near), lets = LETS_IN(near);
    if ((named && (lets || typed)) || (typed && lets) || (named && subject.length + text.length < VERY_SHORT)) return code;
  }
  return undefined;
};

/** The same in both forms of a text. The code can stand in the subject alone. And
 *  the text is read as it came, too: made plain, a full-width comma joins the code
 *  to the number after it. */
const codeInEither = (subject: string, text: string, wanted: (code: string) => boolean, called = false): string | undefined => {
  const raw = `${subject}\n${text}`, plain = canonicalMailFactText(raw);
  return codeIn(subject, raw, wanted, called) ?? (plain === raw ? undefined : codeIn(canonicalMailFactText(subject), plain, wanted, called));
};

/** An email's text on one line, without its tags, links and addresses. */
export const withoutAddresses = (text: string): string =>
  NOT_WORDS.reduce((out, one) => out.replace(one, ' '), text).replace(/\s+/g, ' ').trim();

/** What this email lets somebody do, as far as its words say; null for any other email. */
export const mailSignIn = (subject: string, text: string): MailSignIn | null => {
  const opening = withoutAddresses(text.slice(0, 8_000)).slice(0, OPENING);
  const code = codeInEither(subject, opening, () => true);
  if (code !== undefined) return { kind: 'code', code };
  const start = small(`${subject}\n${opening.slice(0, LINK_OPENING)}`);
  return LINK_IN(start) && !WAS_CHANGED.test(start) && !OTHER_NUMBER(start) && !A_DOOR(start) ? { kind: 'link' } : null;
};

/** Is it a sign-in code where it stands in this text? Any text: an email, or a page
 *  that shows one. `same` says which number is meant (`typed-text.ts`). */
export const standsAsSignInCode = (subject: string, text: string, same: (code: string) => boolean): boolean => {
  const read = withoutAddresses(text.replace(/\n\s*\n/g, PARAGRAPH));
  if (codeInEither(subject, read, same) === undefined) return false;
  // A bank's email names the payment beside the code: with another number called the code there, the payment's own are not it.
  return codeInEither(subject, read, same, true) !== undefined || codeInEither(subject, read, (code) => !same(code), true) === undefined;
};

/** The one code to type from this email, as it is written there; undefined when it brings none, or more than one that
 *  could be meant. The number that is called the code comes before one that only stands near a word for it. */
export const theSignInCode = (subject: string, text: string): string | undefined => {
  const read = withoutAddresses(text.replace(/\n\s*\n/g, PARAGRAPH));
  for (const called of [true, false]) {
    const code = codeInEither(subject, read, () => true, called);
    if (code === undefined) continue;
    const typed = typedCode(code);
    const another = (written: string): boolean => { const other = typedCode(written); return other !== undefined && typed?.includes(other) !== true; };
    return typed === undefined || codeInEither(subject, read, another, called) !== undefined ? undefined : code;
  }
  return undefined;
};
