# Сборка расширения TinyASR

В этой папке — три скрипта сборки расширения с разными наборами моделей tinyasr.
Внешние npm-пакеты не нужны: достаточно **Node.js 18+** (проверено на Node 22).
Скрипты сами копируют исходники, генерируют конфигурацию сборки, кладут нужные
модели и упаковывают всё в ZIP.

## Что получится

Для сборки с именем `<name>` (например, `tinyasr-subtitles-ru`):

```
output/
├─ <name>/                         ← распакованное расширение (можно загрузить в Chrome)
│  ├─ manifest.json
│  ├─ background.js
│  ├─ content.js
│  ├─ lib/build-config.js          ← сгенерирован под выбранные модели и языки
│  ├─ engine/worker.js
│  ├─ assets/models/<модели>.tzf.gz
│  └─ ...
└─ <name>-v<версия>.zip            ← архив для распространения / GitHub Releases
```

Папка `output/` исключена из git (`.gitignore`); итоговый архив прикладывается к
релизу или распространяется отдельно. Установка собранного расширения:

1. `chrome://extensions` → включить **Режим разработчика**.
2. **Загрузить распакованное расширение** → выбрать `output/<name>`.
   (Либо распаковать `<name>-v<версия>.zip` в отдельную папку и выбрать её.)

## Быстрый старт

Все команды выполняются из корня проекта (папка, где лежит `package.json`).

```bash
# Каталог моделей и языков
node scripts/build-one.mjs --list

# Одна модель: русская сборка (текущая)
node scripts/build-one.mjs en-ru-uk --lang ru

# Несколько моделей: русский + английский + немецкий + французский + украинский
node scripts/build-multi.mjs en-ru-uk fr-de --default ru --name tinyasr-subtitles-ru-de

# Все модели tinyasr (все языки) — ~1,3 ГБ, лучше заранее скачать модели
node scripts/build-all.mjs --default ru
```

Можно использовать и `npm run` (проброс аргументов через `--`):

```bash
npm run build:one -- en-ru-uk --lang ru
npm run build:multi -- en-ru-uk fr-de --default ru
npm run build:all -- --default ru
```

---

## 1. Одна модель — `build-one.mjs`

```bash
node scripts/build-one.mjs <модель|язык> [--lang <язык>] [--name <имя>] [--models-dir <папка>] [--out <папка>] [--no-zip]
```

Модель tinyasr может поддерживать несколько языков (например, `en-ru-uk` — английский,
русский, украинский). В сборке с одной моделью **язык фиксируется при сборке**
параметром `--lang`, а переключателя языка в настройках плагина нет.

- `<модель|язык>` — id модели (`en-ru-uk`, `fr-de`, `zh`, …) или код языка (`ru`, `de`, `fr`, …).
- `--lang <язык>` — какой язык распознавать. По умолчанию: `ru`, если он есть в модели, иначе первый язык модели.
- `--name <имя>` — имя папки/архива. По умолчанию `tinyasr-subtitles-<язык>`.

Примеры:

```bash
# Русский (модель en-ru-uk) → output/tinyasr-subtitles-ru
node scripts/build-one.mjs en-ru-uk --lang ru

# Английский на той же модели → output/tinyasr-subtitles-en
node scripts/build-one.mjs en-ru-uk --lang en

# Немецкий (модель fr-de, язык de) → output/tinyasr-subtitles-de
node scripts/build-one.mjs de

# Французский, своё имя сборки
node scripts/build-one.mjs fr-de --lang fr --name tinyasr-subtitles-fr

# Испанский/итальянский/португальский — выберите один язык:
node scripts/build-one.mjs en-es-it-pt --lang es
```

## 2. Несколько моделей — `build-multi.mjs`

```bash
node scripts/build-multi.mjs <модель|язык> <модель|язык> [...] [--default <язык>] [--name <имя>] [--models-dir <папка>] [--out <папка>] [--no-zip]
```

В сборку попадают **все языки выбранных моделей** (дубликаты кодов убираются,
остаётся первая модель). В настройках плагина (⚙ → «Язык распознавания») появляется
выпадающий список языков; при переключении нужная модель загружается из ресурсов
расширения без перезапуска вкладки, захват звука продолжается.

- `--default <язык>` — язык по умолчанию. Если не указан: `ru`, если он есть среди
  выбранных моделей, иначе первый язык первой модели.
- `--name <имя>` — по умолчанию `tinyasr-subtitles-multi`.

Примеры:

```bash
# Русский + украинский + английский (en-ru-uk) и французский + немецкий (fr-de)
node scripts/build-multi.mjs en-ru-uk fr-de --default ru --name tinyasr-subtitles-ru-de

# Русский, немецкий, испанский (языки резолвятся в модели автоматически)
node scripts/build-multi.mjs ru de es --name tinyasr-subtitles-ru-de-es

# Несколько моделей из локального клона tinyasr
node scripts/build-multi.mjs en-ru-uk en-es-it-pt fa --models-dir ../tinyasr/models --default ru
```

> Совет: для сборки «русский + ещё несколько языков» удобно взять `en-ru-uk` и
> нужные модели из каталога (`--list`). Помните, что каждая модель добавляет
> ~32–38 МБ к размеру расширения и ZIP.

## 3. Все модели — `build-all.mjs`

```bash
node scripts/build-all.mjs [--default <язык>] [--name <имя>] [--models-dir <папка>] [--out <папка>] [--no-zip]
```

Добавляет **все модели** из каталога tinyasr (все языки, ~94 языка/варианта).
В настройках плагина появится выбор языка по всем языкам.

⚠️ Это большая сборка: около **1,3 ГБ** моделей, столько же занимает ZIP; для
сборки нужно ~3 ГБ свободного места. Недостающие модели скачиваются из GitHub
tinyasr (может занять время). Рекомендуется заранее скачать модели и передать
локальную папку:

```bash
git clone --depth 1 https://github.com/dkaraush/tinyasr.git ../tinyasr
node scripts/build-all.mjs --default ru --models-dir ../tinyasr/models
```

Если ZIP не нужен (например, не хватает места или архив > 4 ГБ в будущем):

```bash
node scripts/build-all.mjs --default ru --no-zip
# папка расширения останется в output/tinyasr-subtitles-all
```

## Общие параметры

| Параметр | Описание |
|---|---|
| `--models-dir <папка>` | Где искать `*.tzf.gz`: папка `models` клона tinyasr, свой кэш или любая папка с моделями. Если файла там нет, он скачается в кэш. |
| `--out <папка>` | Каталог для сборки (по умолчанию `output` в корне проекта). |
| `--name <имя>` | Имя папки и ZIP-архива. Недопустимые символы заменяются на `-`. |
| `--no-zip` | Не создавать ZIP, оставить только папку расширения. |
| `--lang <язык>` | (только `build-one`) язык распознавания внутри модели. |
| `--default <язык>` | (`build-multi`, `build-all`) язык по умолчанию. |
| `--list` | Показать все модели, их размеры и языки. |
| `-h`, `--help` | Справка по конкретному скрипту. |

## Откуда берутся модели

1. Сначала модель ищется локально: в `--models-dir`, в `<проект>/models/` и в
   `<проект>/assets/`.
2. Если файла нет — он скачивается из официального репозитория tinyasr:
   `https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/<имя>.tzf.gz`
   и сохраняется в кэш `<проект>/models/` (или в `--models-dir`, если он указан).
3. Скачанные модели проверяются на gzip-заголовок; повторная сборка берёт их из кэша
   без интернета.

Модели и WASM-сборки tinyasr распространяются под **GPLv3**; см. `LICENSE` и
`THIRD_PARTY_NOTICES.md` в корне проекта.

## Как устроена конфигурация сборки

Скрипт создаёт в собранном расширении файл `lib/build-config.js`:

```js
globalThis.TinyASRBuild = {
  name: "tinyasr-subtitles-multi",
  version: "1.1.0",
  multiModel: true,
  defaultLanguage: "ru",
  languages: [
    { code: "en", label: "Английский", model: "en-ru-uk", modelFile: "en-ru-uk.tzf.gz", modelLabel: "English, Russian, Ukrainian" },
    // ...
  ],
  models: [ /* какие .tzf.gz лежат в assets/models */ ]
};
```

- `multiModel: false` (одна модель) — выбор языка в плагине скрыт, используется `defaultLanguage`.
- `multiModel: true` — в настройках виден список `languages`, выбор сохраняется в
  `chrome.storage.local` (`language`) и переключает модель в Worker.
- Модели копируются в `assets/models/<modelFile>` и доступны Worker'у как
  `web_accessible_resources`.
- В `build-info.json` в корне собранного расширения лежит та же информация для отладки.

## Проверка сборки

```bash
npm test
```

28 unit-тестов проверяют логику субтитров, каталог моделей, генерацию
`build-config` для одной/нескольких/всех моделей, разбор параметров CLI и
ZIP-упаковщик. После сборки целостность архива можно проверить, например, так:

```bash
python -c "import zipfile; z=zipfile.ZipFile('output/tinyasr-subtitles-ru-v1.1.0.zip'); print(z.testzip(), len(z.namelist()))"
```

## Решение проблем

- **`Модель или язык ... не найдены`** — запустите `node scripts/build-one.mjs --list`
  и используйте id модели или код языка из списка.
- **Ошибка скачивания модели** — проверьте интернет/прокси; можно вручную скачать
  `<имя>.tzf.gz` из `models/` репозитория tinyasr в папку `models/` проекта или
  клонировать tinyasr и передать `--models-dir ../tinyasr/models`.
- **`Архив превышает 4 ГБ`** — используйте `--no-zip` и упакуйте папку `output/<name>`
  внешним zip-инструментом (для всех моделей сейчас ~1,3 ГБ, ошибка маловероятна).
- **Chrome не видит расширение** — загружайте именно папку `output/<name>` (где лежит
  `manifest.json`), а не корень проекта: в исходниках модели не копируются.
- **Автоматизация с `--load-extension`** — в новых брендированных Chrome (137+)
  флаг может игнорироваться; для тестов используйте Chrome for Testing или
  загружайте расширение вручную через `chrome://extensions`.
