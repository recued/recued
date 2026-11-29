/** Default native input wording from Chromium locale packs. Reset and submit
 * are from Chrome 158. File picker captions and empty status are from Chrome
 * 149's IDS_FORM_FILE_BUTTON_LABEL, IDS_FORM_MULTIPLE_FILES_BUTTON_LABEL and
 * IDS_FORM_FILE_NO_FILE_LABEL.
 * https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/public/strings/blink_strings.grd
 */
export type NativeButtonCaptions = Readonly<Record<'reset' | 'submit', string>>;
export type NativeFilePickerCaptions = Readonly<Record<'single' | 'multiple' | 'empty', string>>;

const captions: Readonly<Record<string, readonly [
  reset: string, submit: string, single: string, multiple: string, empty: string,
]>> = {
  "af": ["Stel terug", "Dien in", "Kies lêer", "Kies lêers", "Geen lêer gekies nie"],
  "am": ["ዳግም አስጀምር", "አስገባ", "ፋይል ምረጥ", "ፋይሎችን ይምረጡ", "ምንም ፋይል አልተመረጠም"],
  "ar": ["إعادة الضبط", "إرسال", "اختيار ملفّ", "اختيار الملفات", "ّلم يتمّ اختيار أيّ ملفّ"],
  "bg": ["Нулиране", "Изпращане", "Избор на файл", "Избор на файлове", "Няма избран файл"],
  "bn": ["রিসেট করুন", "জমা দিন", "ফাইল বেছে নিন", "ফাইল বেছে নিন", "কোনও ফাইল চয়ন করা হয় নি"],
  "ca": ["Restableix", "Envia", "Tria un fitxer", "Tria els fitxers", "No s'ha triat cap fitxer"],
  "cs": ["Resetovat", "Odeslat", "Vybrat soubor", "Zvolit soubory", "Soubor nevybrán"],
  "da": ["Nulstil", "Send", "Vælg fil", "Vælg filer", "Der er ikke valgt nogen fil"],
  "de": ["Zurücksetzen", "Senden", "Datei auswählen", "Dateien auswählen", "Keine ausgewählt"],
  "el": ["Επαναφορά", "Υποβολή", "Επιλογή αρχείου", "Επιλογή αρχείων", "Δεν επιλέχθηκε κανένα αρχείο."],
  "en": ["Reset", "Submit", "Choose File", "Choose Files", "No file chosen"],
  "en-gb": ["Reset", "Submit", "Choose file", "Choose files", "No file chosen"],
  "es": ["Restablecer", "Enviar", "Seleccionar archivo", "Elegir archivos", "Ningún archivo seleccionado"],
  "es-419": ["Restablecer", "Enviar", "Seleccionar archivo", "Elegir archivos", "Sin archivos seleccionados"],
  "et": ["Lähtesta", "Esita", "Vali fail", "Vali failid", "Pole valitud"],
  "fa": ["بازنشانی", "ارسال", "انتخاب فایل", "انتخاب فایل‌ها", "فایلی انتخاب نشده است"],
  "fi": ["Tyhjennä", "Lähetä", "Valitse tiedosto", "Valitse tiedostot", "Ei valittua tiedostoa"],
  "fil": ["I-reset", "Isumite", "Pumili ng File", "Pumili ng Mga File", "Walang napiling file"],
  "fr": ["Réinitialiser", "Envoyer", "Choisir un fichier", "Sélect. fichiers", "Aucun fichier choisi"],
  "gu": ["રીસેટ કરો", "સબમિટ કરો", "ફાઇલ પસંદ કરો", "ફાઇલો પસંદ કરો", "કોઈ ફાઇલ પસંદ કરેલી નથી"],
  "he": ["איפוס", "שליחה", "בחירת קובץ", "יש לבחור קבצים", "לא נבחר קובץ"],
  "hi": ["रीसेट करें", "सबमिट करें", "फ़ाइल चुनें", "फ़ाइलें चुनें", "कोई फ़ाइल नहीं चुनी गई"],
  "hr": ["Ponovno postavi", "Pošalji", "Odaberi datoteku", "Odabir datoteka", "Nije odabrana niti jedna datoteka."],
  "hu": ["Visszaállítás", "Küldés", "Fájl kiválasztása", "Fájlok kiválasztása", "Nincs fájl kiválasztva"],
  "id": ["Reset", "Kirim", "Pilih File", "Pilih File", "Tidak ada file yang dipilih"],
  "it": ["Reimposta", "Invia", "Scegli file", "Scegli file", "Nessun file selezionato"],
  "ja": ["リセット", "送信", "ファイルを選択", "ファイル選択", "選択されていません"],
  "kn": ["ಮರುಹೊಂದಿಸು", "ಸಲ್ಲಿಸಿ", "ಫೈಲ್ ಆಯ್ಕೆ ಮಾಡಿ", "ಫೈಲ್‌ಗಳನ್ನು ಆರಿಸಿ", "ಯಾವುದೇ ಫೈಲ್ ಆಯ್ಕೆ ಮಾಡಿಲ್ಲ"],
  "ko": ["초기화", "제출", "파일 선택", "파일 선택", "선택된 파일 없음"],
  "lt": ["Nustatyti iš naujo", "Pateikti", "Pasirinkti failą", "Pasirinkti failus", "Nepasirinktas joks failas"],
  "lv": ["Atiestatīt", "Iesniegt", "Izvēlēties failu", "Izvēlēties failus", "Nav izvēlēts neviens fails"],
  "ml": ["റീസെറ്റ് ചെയ്യുക", "സമര്‍പ്പിക്കുക", "ഫയല്‍ തിരഞ്ഞെടുക്കൂ", "ഫയലുകൾ തിരഞ്ഞെടുക്കുക", "ഒരു ഫയലും തിരഞ്ഞെടുത്തിട്ടില്ല"],
  "mr": ["रीसेट करा", "सबमिट करा", "फाइल निवडा", "फाइल निवडा", "कोणतीही फाइल निवडलेली नाही"],
  "ms": ["Tetapkan semula", "Serah", "Pilih Fail", "Pilih Fail", "Tiada fail dipilih"],
  "nb": ["Tilbakestill", "Send inn", "Velg fil", "Velg filer", "Ingen fil valgt"],
  "nl": ["Resetten", "Verzenden", "Bestand kiezen", "Bestanden kiezen", "Geen bestand gekozen"],
  "pl": ["Resetuj", "Prześlij", "Wybierz plik", "Wybierz pliki", "Nie wybrano pliku"],
  "pt-br": ["Redefinir", "Enviar", "Escolher arquivo", "Escolher arquivos", "Nenhum arquivo escolhido"],
  "pt-pt": ["Repor", "Enviar", "Escolher ficheiro", "Escolher Ficheiros", "Nenhum ficheiro selecionado"],
  "ro": ["Resetează", "Trimite", "Alege fișierul", "Alege fișierele", "Nu ai ales niciun fișier"],
  "ru": ["Сбросить", "Отправить", "Выберите файл", "Выбрать файлы", "Файл не выбран"],
  "sk": ["Resetovať", "Odoslať", "Vybrať súbor", "Vybrať súbory", "Nie je vybratý žiadny súbor"],
  "sl": ["Ponastavi", "Pošlji", "Izberite datoteko", "Izberi datoteke", "Nobena datoteka ni izbrana"],
  "sr": ["Ресетуј", "Пошаљи", "Одабери фајл", "Избор датотека", "Није одабрано"],
  "sv": ["Återställ", "Skicka", "Välj fil", "Välj filer", "Ingen fil har valts"],
  "sw": ["Weka upya", "Wasilisha", "Chagua Faili", "Chagua Faili", "Hakuna faili iliyochaguliwa"],
  "ta": ["மீட்டமை", "சமர்ப்பி", "ஃபைலைத் தேர்வு செய்க", "ஃபைல்களைத் தேர்வுசெய்க", "எந்த ஃபைலும் தேர்ந்தெடுக்கப்படவில்லை"],
  "te": ["రీసెట్ చేయండి", "సమర్పించు", "ఫైల్‌ను ఎంచుకోండి", "ఫైళ్లను ఎంచుకోండి", "ఫైల్ ఏదీ ఎంచుకోలేదు"],
  "th": ["รีเซ็ต", "ส่ง", "เลือกไฟล์", "เลือกไฟล์", "ไม่ได้เลือกไฟล์ใด"],
  "tr": ["Sıfırla", "Gönder", "Dosya Seç", "Dosyaları Seç", "Dosya seçilmedi"],
  "uk": ["Скинути", "Надіслати", "Вибрати файл", "Вибрати файли", "Файл не вибрано"],
  "ur": ["دوبارہ ترتیب دیں", "جمع کرائیں", "فائل کا انتخاب کریں", "فائلوں کا انتخاب کریں", "کوئی فائل منتخب نہیں کی گئی"],
  "vi": ["Đặt lại", "Gửi", "Chọn tệp", "Chọn tệp", "Không có tệp nào được chọn"],
  "zh-cn": ["重置", "提交", "选择文件", "选择文件", "未选择任何文件"],
  "zh-tw": ["重設", "提交", "選擇檔案", "選擇檔案", "未選擇任何檔案"],
};

const captionsFor = (uiLanguage: string | undefined) => {
  const locale = uiLanguage?.replace(/_/g, '-').toLowerCase();
  if (!locale) return undefined;
  const key = locale === 'en-us' ? 'en' : locale;
  return Object.hasOwn(captions, key) ? captions[key] : undefined;
};

export const chromiumButtonCaptions = (uiLanguage: string | undefined): NativeButtonCaptions | undefined => {
  const row = captionsFor(uiLanguage);
  return row && { reset: row[0], submit: row[1] };
};

export const chromiumFilePickerCaptions = (uiLanguage: string | undefined): NativeFilePickerCaptions | undefined => {
  const row = captionsFor(uiLanguage);
  return row && { single: row[2], multiple: row[3], empty: row[4] };
};
