/* Конфигурация сборки. Этот файл генерируется скриптом scripts/lib/build.mjs
 * в папке output/<имя>/lib/build-config.js; здесь — конфигурация по умолчанию
 * для русской сборки (одна модель en-ru-uk, язык ru). */
globalThis.TinyASRBuild = {
  name: 'tinyasr-subtitles-ru',
  version: '1.1.0',
  multiModel: false,
  defaultLanguage: 'ru',
  languages: [
    {
      code: 'ru',
      label: 'Русский',
      model: 'en-ru-uk',
      modelFile: 'en-ru-uk.tzf.gz',
      modelLabel: 'English, Russian, Ukrainian',
    },
  ],
  models: [
    {
      id: 'en-ru-uk',
      file: 'en-ru-uk.tzf.gz',
      label: 'English, Russian, Ukrainian',
      langs: ['en', 'ru', 'uk'],
      mb: 33.4,
    },
  ],
};
