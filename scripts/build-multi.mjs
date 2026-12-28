#!/usr/bin/env node
/* Сборка расширения с НЕСКОЛЬКИМИ моделями tinyasr.
 * В такой сборке в настройках плагина появляется выбор языка.
 * Пример: node scripts/build-multi.mjs en-ru-uk fr-de --default ru
 */
import { resolveModelArg } from './lib/catalog.mjs';
import { parseCli, printHelp, printCatalog, buildExtension, normalizeName } from './lib/build.mjs';

const USAGE = `Использование:
  node scripts/build-multi.mjs <модель|язык> <модель|язык> [...] [--default <язык>] [--name <имя>] [--models-dir <папка>] [--out <папка>] [--no-zip]

Примеры:
  node scripts/build-multi.mjs en-ru-uk fr-de --default ru
  node scripts/build-multi.mjs ru de es --name tinyasr-subtitles-ru-de-es
  node scripts/build-multi.mjs en-ru-uk en-es-it-pt fa --models-dir ../tinyasr/models

В сборку попадают все языки выбранных моделей (дубликаты кодов убираются).
В виджете (⚙ → «Язык распознавания») пользователь сможет переключать язык;
модель выбранного языка загружается при переключении.`;

async function main() {
  const cli = parseCli(process.argv.slice(2));
  if (cli.help) { printHelp(USAGE); return; }
  if (cli.list) { printCatalog(); return; }
  if (!cli.positional.length) {
    printHelp(USAGE);
    process.exitCode = 1;
    return;
  }
  const models = [];
  const seen = new Set();
  for (const arg of cli.positional) {
    const model = resolveModelArg(arg);
    if (!model) throw new Error(`Модель или язык «${arg}» не найдены. Запустите с --list, чтобы увидеть каталог.`);
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    models.push(model);
  }
  if (models.length < 2) {
    throw new Error('Нужно минимум две разные модели. Для одной модели используйте scripts/build-one.mjs.');
  }
  const allLangs = [...new Set(models.flatMap(m => m.langs))];
  let defaultLanguage = cli.defaultLanguage;
  if (defaultLanguage) {
    if (!allLangs.includes(defaultLanguage)) {
      throw new Error(`Язык «${defaultLanguage}» не входит в выбранные модели. Доступны: ${allLangs.join(', ')}`);
    }
  } else {
    defaultLanguage = allLangs.includes('ru') ? 'ru' : allLangs[0];
  }
  const name = normalizeName(cli.name || 'tinyasr-subtitles-multi');
  await buildExtension({
    models,
    defaultLanguage,
    multiModel: true,
    name,
    modelsDir: cli.modelsDir,
    outDir: cli.outDir,
    zip: cli.zip,
  });
  console.log(`Язык по умолчанию: ${defaultLanguage}. Доступно языков в сборке: ${allLangs.length}.`);
}

main().catch(err => {
  console.error(`\nОшибка сборки: ${err && err.message ? err.message : err}`);
  process.exit(1);
});
