/* Каталог моделей tinyasr и русские названия языков.
 * Данные соответствуют https://github.com/dkaraush/tinyasr (models/ и web/index.html). */

export const TINYASR_REPO = 'https://github.com/dkaraush/tinyasr';
export const TINYASR_REF = 'main';
export const MODEL_BASE_URL = `https://raw.githubusercontent.com/dkaraush/tinyasr/${TINYASR_REF}/models/`;

/** file — имя .tzf, langs — коды языков ровно в том виде, в каком их принимает tinyasr. */
export const MODELS = [
  { id: 'en-ru-uk', file: 'en-ru-uk.tzf', name: 'English, Russian, Ukrainian', langs: ['en', 'ru', 'uk'], mb: 33.4 },
  { id: 'en-es-it-pt', file: 'en-es-it-pt.tzf', name: 'Spanish, Italian, Portuguese', langs: ['es', 'it', 'pt'], mb: 32.2 },
  { id: 'uz', file: 'uz.tzf', name: 'Uzbek', langs: ['uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'], mb: 34.2 },
  { id: 'fa', file: 'fa.tzf', name: 'Persian', langs: ['fa'], mb: 35.8 },
  { id: 'en-km', file: 'en-km.tzf', name: 'Khmer', langs: ['km'], mb: 30.1 },
  { id: 'ar', file: 'ar.tzf', name: 'Arabic (standard + 11 dialects)', langs: ['ar', 'ar-EG', 'ar-Levantine', 'ar-Gulf', 'ar-IQ', 'ar-MA', 'ar-DZ', 'ar-TN', 'ar-LY', 'ar-SD', 'ar-YE', 'ar-MR'], mb: 31.3 },
  { id: 'id-ms', file: 'id-ms.tzf', name: 'Indonesian, Malay', langs: ['id', 'ms'], mb: 31.3 },
  { id: 'fr-de', file: 'fr-de.tzf', name: 'French, German', langs: ['fr', 'de'], mb: 32.3 },
  { id: 'zh', file: 'zh.tzf', name: 'Chinese (Simplified, Traditional)', langs: ['zh-Hans', 'zh-Hant'], mb: 37.2 },
  { id: 'tr-az', file: 'tr-az.tzf', name: 'Turkish, Azerbaijani', langs: ['tr', 'az'], mb: 31.3 },
  { id: 'hi-mr-ur', file: 'hi-mr-ur.tzf', name: 'Hindi, Marathi, Urdu', langs: ['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'], mb: 31.8 },
  { id: 'pl-cs-sk', file: 'pl-cs-sk.tzf', name: 'Polish, Czech, Slovak', langs: ['pl', 'cs', 'sk'], mb: 31.8 },
  { id: 'bg-sr-hr-bs-sl-mk', file: 'bg-sr-hr-bs-sl-mk.tzf', name: 'Bulgarian, Serbian, Croatian, Bosnian, Slovenian, Macedonian', langs: ['bg', 'sr', 'sr_latn', 'hr', 'bs', 'sl', 'mk'], mb: 35.8 },
  { id: 'ko', file: 'ko.tzf', name: 'Korean', langs: ['ko'], mb: 36.0 },
  { id: 'vi', file: 'vi.tzf', name: 'Vietnamese', langs: ['vi'], mb: 35.1 },
  { id: 'nl-sv-no-da-is-af', file: 'nl-sv-no-da-is-af.tzf', name: 'Dutch, Swedish, Norwegian, Danish, Icelandic, Afrikaans', langs: ['nl', 'sv', 'no-Bokmål', 'no-Nynorsk', 'da', 'is', 'af'], mb: 36.5 },
  { id: 'ja', file: 'ja.tzf', name: 'Japanese (Standard, Hiragana, Katakana)', langs: ['ja', 'ja-Hira', 'ja-Kana'], mb: 37.0 },
  { id: 'he', file: 'he.tzf', name: 'Hebrew', langs: ['he'], mb: 36.1 },
  { id: 'kk-ky', file: 'kk-ky.tzf', name: 'Kazakh, Kyrgyz', langs: ['kk', 'ky'], mb: 36.0 },
  { id: 'th-lo', file: 'th-lo.tzf', name: 'Thai, Lao', langs: ['th', 'lo'], mb: 35.1 },
  { id: 'my', file: 'my.tzf', name: 'Burmese', langs: ['my'], mb: 34.2 },
  { id: 'gu-bn-pa-si-or-as', file: 'gu-bn-pa-si-or-as.tzf', name: 'Gujarati, Bengali, Punjabi, Sinhala, Odia, Assamese', langs: ['gu', 'bn', 'pa', 'si', 'or', 'as'], mb: 36.5 },
  { id: 'ta-te-kn-ml', file: 'ta-te-kn-ml.tzf', name: 'Tamil, Telugu, Kannada, Malayalam', langs: ['ta', 'te', 'kn', 'ml'], mb: 37.0 },
  { id: 'hu-fi-et', file: 'hu-fi-et.tzf', name: 'Hungarian, Finnish, Estonian', langs: ['hu', 'fi', 'et'], mb: 36.2 },
  { id: 'ro-sq', file: 'ro-sq.tzf', name: 'Romanian, Albanian', langs: ['ro', 'sq'], mb: 35.1 },
  { id: 'el', file: 'el.tzf', name: 'Greek', langs: ['el'], mb: 34.2 },
  { id: 'ka-hy', file: 'ka-hy.tzf', name: 'Georgian, Armenian', langs: ['ka', 'hy'], mb: 35.1 },
  { id: 'yue', file: 'yue.tzf', name: 'Cantonese', langs: ['yue'], mb: 37.9 },
  { id: 'lt-lv', file: 'lt-lv.tzf', name: 'Lithuanian, Latvian', langs: ['lt', 'lv'], mb: 35.1 },
  { id: 'ku', file: 'ku.tzf', name: 'Kurdish (Kurmanji, Sorani)', langs: ['ku-Kurmanji', 'ku-Sorani'], mb: 35.1 },
  { id: 'tt-ba', file: 'tt-ba.tzf', name: 'Tatar, Bashkir', langs: ['tt', 'ba'], mb: 36.0 },
  { id: 'mn', file: 'mn.tzf', name: 'Mongolian', langs: ['mn'], mb: 35.0 },
  { id: 'tg', file: 'tg.tzf', name: 'Tajik', langs: ['tg'], mb: 35.0 },
  { id: 'tk', file: 'tk.tzf', name: 'Turkmen', langs: ['tk'], mb: 35.0 },
  { id: 'am', file: 'am.tzf', name: 'Amharic', langs: ['am'], mb: 35.0 },
  { id: 'be', file: 'be.tzf', name: 'Belarusian', langs: ['be'], mb: 35.1 },
  { id: 'bn', file: 'bn.tzf', name: 'Bengali', langs: ['bn'], mb: 34.2 },
  // Есть в models/ репозитория tinyasr, но не выведена в списке демо-страницы.
  { id: 'en-fa', file: 'en-fa.tzf', name: 'English, Persian', langs: ['en', 'fa'], mb: 30.1 },
];

const LABEL_OVERRIDES = {
  'en': 'Английский',
  'ru': 'Русский',
  'uk': 'Украинский',
  'es': 'Испанский',
  'it': 'Итальянский',
  'pt': 'Португальский',
  'uz-Latn': 'Узбекский (латиница)',
  'uz-Latin-Russian': 'Узбекский (латиница и русский)',
  'uz-Cyrl': 'Узбекский (кириллица)',
  'fa': 'Персидский',
  'km': 'Кхмерский',
  'ar': 'Арабский',
  'ar-EG': 'Арабский (Египет)',
  'ar-Levantine': 'Арабский (Левант)',
  'ar-Gulf': 'Арабский (залив)',
  'ar-IQ': 'Арабский (Ирак)',
  'ar-MA': 'Арабский (Марокко)',
  'ar-DZ': 'Арабский (Алжир)',
  'ar-TN': 'Арабский (Тунис)',
  'ar-LY': 'Арабский (Ливия)',
  'ar-SD': 'Арабский (Судан)',
  'ar-YE': 'Арабский (Йемен)',
  'ar-MR': 'Арабский (Мавритания)',
  'id': 'Индонезийский',
  'ms': 'Малайский',
  'fr': 'Французский',
  'de': 'Немецкий',
  'zh-Hans': 'Китайский (упрощённый)',
  'zh-Hant': 'Китайский (традиционный)',
  'tr': 'Турецкий',
  'az': 'Азербайджанский',
  'hi': 'Хинди',
  'hi-Deva': 'Хинди (деванагари)',
  'mr': 'Маратхи',
  'mr-Deva': 'Маратхи (деванагари)',
  'ur': 'Урду',
  'pl': 'Польский',
  'cs': 'Чешский',
  'sk': 'Словацкий',
  'bg': 'Болгарский',
  'sr': 'Сербский',
  'sr_latn': 'Сербский (латиница)',
  'hr': 'Хорватский',
  'bs': 'Боснийский',
  'sl': 'Словенский',
  'mk': 'Македонский',
  'ko': 'Корейский',
  'vi': 'Вьетнамский',
  'nl': 'Нидерландский',
  'sv': 'Шведский',
  'no-Bokmål': 'Норвежский (букмол)',
  'no-Nynorsk': 'Норвежский (нюнорск)',
  'da': 'Датский',
  'is': 'Исландский',
  'af': 'Африкаанс',
  'ja': 'Японский',
  'ja-Hira': 'Японский (хирагана)',
  'ja-Kana': 'Японский (катакана)',
  'he': 'Иврит',
  'kk': 'Казахский',
  'ky': 'Киргизский',
  'th': 'Тайский',
  'lo': 'Лаосский',
  'my': 'Бирманский',
  'gu': 'Гуджарати',
  'bn': 'Бенгальский',
  'pa': 'Панджаби',
  'si': 'Сингальский',
  'or': 'Одия',
  'as': 'Ассамский',
  'ta': 'Тамильский',
  'te': 'Телугу',
  'kn': 'Каннада',
  'ml': 'Малаялам',
  'hu': 'Венгерский',
  'fi': 'Финский',
  'et': 'Эстонский',
  'ro': 'Румынский',
  'sq': 'Албанский',
  'el': 'Греческий',
  'ka': 'Грузинский',
  'hy': 'Армянский',
  'yue': 'Кантонский',
  'lt': 'Литовский',
  'lv': 'Латышский',
  'ku-Kurmanji': 'Курдский (курманджи)',
  'ku-Sorani': 'Курдский (сорани)',
  'tt': 'Татарский',
  'ba': 'Башкирский',
  'mn': 'Монгольский',
  'tg': 'Таджикский',
  'tk': 'Туркменский',
  'am': 'Амхарский',
  'be': 'Белорусский',
};

const capitalize = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

/** Русское название языка по коду tinyasr (например, "sr_latn" → "Сербский (латиница)"). */
export function languageLabel(code) {
  if (LABEL_OVERRIDES[code]) return LABEL_OVERRIDES[code];
  const base = String(code).split(/[-_]/)[0];
  if (LABEL_OVERRIDES[base]) return `${LABEL_OVERRIDES[base]} (${code})`;
  try {
    const name = new Intl.DisplayNames(['ru'], { type: 'language' }).of(base);
    if (name) return capitalize(name);
  } catch (_) { /* ignore */ }
  return capitalize(String(code));
}

export function findModel(arg) {
  const key = String(arg || '').trim().toLowerCase();
  if (!key) return null;
  return MODELS.find(m => m.id.toLowerCase() === key || m.file.toLowerCase() === key || `${m.id}.tzf.gz`.toLowerCase() === key) || null;
}

export function findModelByLanguage(lang) {
  const key = String(lang || '').trim();
  // Сначала точное совпадение кода (варианты написания — регистр и разделитель).
  const norm = s => String(s).toLowerCase().replace(/_/g, '-');
  for (const m of MODELS) if (m.langs.some(l => l === key || norm(l) === norm(key))) return m;
  for (const m of MODELS) if (m.langs.some(l => norm(l).split('-')[0] === norm(key).split('-')[0])) return m;
  return null;
}

/** Принимает id модели или код языка и возвращает модель. */
export function resolveModelArg(arg) {
  return findModel(arg) || findModelByLanguage(arg);
}

export function modelMeta(model) {
  return {
    id: model.id,
    file: `${model.file}.gz`,
    label: model.name,
    langs: [...model.langs],
    mb: model.mb,
  };
}
