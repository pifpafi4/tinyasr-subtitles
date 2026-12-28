#!/usr/bin/env node
/* Сборка расширения с ОДНОЙ моделью tinyasr.
 * Пример: node scripts/build-one.mjs en-ru-uk --lang ru
 *         node scripts/build-one.mjs fr-de --lang de --name tinyasr-subtitles-de
 */
import { resolveModelArg } from './lib/catalog.mjs';
import { parseCli, printHelp, printCatalog, buildExtension, normalizeName } from './lib/build.mjs';

const USAGE = `Использование:
  node scripts/build-one.mjs <модель|язык> [--lang <язык>] [--name <имя>] [--models-dir <папка>] [--out <папка>] [--no-zip]

Примеры:
  node scripts/build-one.mjs en-ru-uk --lang ru        → output/tinyasr-subtitles-ru
  node scripts/build-one.mjs en-ru-uk --lang en        → output/tinyasr-subtitles-en
  node scripts/build-one.mjs fr-de --lang de            → output/tinyasr-subtitles-de
  node scripts/build-one.mjs ru                         → модель en-ru-uk, язык ru

Одна модель может поддерживать несколько языков (например, en-ru-uk: en, ru, uk).
В такой сборке язык фиксируется параметром --lang и выбирается при сборке;
переключателя языка в настройках плагина не будет (он появляется только в
сборке с несколькими моделями — см. build-multi.mjs).`;

async function main() {
  const cli = parseCli(process.argv.slice(2));
  if (cli.help) { printHelp(USAGE); return; }
  if (cli.list) { printCatalog(); return; }
  const arg = cli.positional[0];
  if (!arg || cli.positional.length > 1) {
    printHelp(USAGE);
    process.exitCode = 1;
    return;
  }
  const model = resolveModelArg(arg);
  if (!model) {
    throw new Error(`Модель или язык «${arg}» не найдены. Запустите с --list, чтобы увидеть каталог.`);
  }
  let lang = cli.lang || (model.langs.includes('ru') ? 'ru' : model.langs[0]);
  if (!model.langs.includes(lang)) {
    throw new Error(`Язык «${lang}» не поддерживается моделью ${model.id}. Доступны: ${model.langs.join(', ')}`);
  }
  const name = normalizeName(cli.name || `tinyasr-subtitles-${lang}`);
  await buildExtension({
    models: [model],
    defaultLanguage: lang,
    multiModel: false,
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
