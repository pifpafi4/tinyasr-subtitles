#!/usr/bin/env node
/* Сборка расширения СО ВСЕМИ моделями tinyasr (все языки).
 * Внимание: это ~1,3 ГБ загрузки/архива. Рекомендуется заранее скачать модели
 * (кэш models/ или клон tinyasr) и передать --models-dir.
 * Пример: node scripts/build-all.mjs --default ru --models-dir ../tinyasr/models
 */
import { MODELS } from './lib/catalog.mjs';
import { parseCli, printHelp, printCatalog, buildExtension, normalizeName } from './lib/build.mjs';

const USAGE = `Использование:
  node scripts/build-all.mjs [--default <язык>] [--name <имя>] [--models-dir <папка>] [--out <папка>] [--no-zip]

Примеры:
  node scripts/build-all.mjs --default ru
  node scripts/build-all.mjs --default en --models-dir ../tinyasr/models --no-zip
  node scripts/build-all.mjs --name tinyasr-subtitles-full

Скрипт берёт все ${MODELS.length} моделей из каталога tinyasr (все языки).
Недостающие файлы скачиваются из https://github.com/dkaraush/tinyasr в кэш models/.
Итоговый размер: около 1,3 ГБ моделей + ZIP; для сборки нужно ~3 ГБ свободного места.
В настройках плагина появится выбор языка по всем включённым языкам.`;

async function main() {
  const cli = parseCli(process.argv.slice(2));
  if (cli.help) { printHelp(USAGE); return; }
  if (cli.list) { printCatalog(); return; }
  if (cli.positional.length) {
    throw new Error('build-all не принимает список моделей — используйте build-one.mjs или build-multi.mjs.');
  }
  const allLangs = [...new Set(MODELS.flatMap(m => m.langs))];
  const defaultLanguage = cli.defaultLanguage || (allLangs.includes('ru') ? 'ru' : allLangs[0]);
  if (!allLangs.includes(defaultLanguage)) {
    throw new Error(`Язык «${defaultLanguage}» не найден. Доступны: ${allLangs.join(', ')}`);
  }
  console.log(`Всего моделей: ${MODELS.length}, языков: ${allLangs.length}.`);
  console.log('Это большая сборка (~1,3 ГБ); недостающие модели будут скачаны из tinyasr.');
  const name = normalizeName(cli.name || 'tinyasr-subtitles-all');
  await buildExtension({
    models: MODELS,
    defaultLanguage,
    multiModel: true,
    name,
    modelsDir: cli.modelsDir,
    outDir: cli.outDir,
    zip: cli.zip,
  });
}

main().catch(err => {
  console.error(`\nОшибка сборки: ${err && err.message ? err.message : err}`);
  process.exit(1);
});
