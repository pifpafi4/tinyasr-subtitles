/* Общая логика сборки расширения: подготовка моделей, копирование исходников,
 * генерация lib/build-config.js и упаковка в ZIP. Без внешних зависимостей. */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODELS, MODEL_BASE_URL, languageLabel, modelMeta } from './catalog.mjs';
import { zipDirectory } from './zip.mjs';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const STATIC_FILES = [
  'manifest.json',
  'background.js',
  'content.js',
  'lib/config.js',
  'lib/subtitle-state.js',
  'engine/worker.js',
  'icons/icon16.png',
  'icons/icon32.png',
  'icons/icon48.png',
  'icons/icon128.png',
  'assets/tinyasr-relaxed.wasm',
  'assets/tinyasr.wasm',
  'assets/silero_vad.onnx.gz',
  'docs/screenshot-captions.png',
  'docs/screenshot-settings.png',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'README.md',
];

const HELP = `Общие параметры сборки:
  --models-dir <dir>   Каталог с моделями .tzf.gz (кэш или папка models клона tinyasr).
                       Если файла нет, он будет скачан из репозитория tinyasr.
  --out <dir>          Куда положить сборку (по умолчанию: <проект>/output).
  --name <name>        Имя папки/архива сборки (по умолчанию зависит от скрипта).
  --no-zip             Не создавать ZIP-архив (только папка расширения).
  --list               Показать каталог моделей tinyasr и выйти.
  -h, --help           Показать эту справку.

Модели также кэшируются в <проект>/models/ (папка исключена из git).`;

export function parseCli(argv) {
  const opts = { zip: true, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--list') opts.list = true;
    else if (a === '--no-zip') opts.zip = false;
    else if (a === '--name' || a === '--lang' || a === '--default' || a === '--models-dir' || a === '--out') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`Не указано значение для ${a}`);
      if (a === '--name') opts.name = v;
      else if (a === '--lang') opts.lang = v;
      else if (a === '--default') opts.defaultLanguage = v;
      else if (a === '--models-dir') opts.modelsDir = v;
      else if (a === '--out') opts.outDir = v;
    } else if (a.startsWith('-')) {
      throw new Error(`Неизвестный параметр: ${a}`);
    } else {
      opts.positional.push(a);
    }
  }
  return opts;
}

export function printHelp(usage) {
  console.log(usage + '\n\n' + HELP);
}

export function printCatalog() {
  console.log(`Доступные модели tinyasr (${MODELS.length}):\n`);
  for (const m of MODELS) {
    const langs = m.langs.map(l => `${l}: ${languageLabel(l)}`).join(', ');
    console.log(`  ${m.id.padEnd(18)} ${String(m.mb).padStart(5)} МБ  ${langs}`);
  }
  console.log('\nВ качестве аргумента можно указывать id модели (en-ru-uk) или код языка (ru).');
}

export function normalizeName(name) {
  return String(name).trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'tinyasr-subtitles';
}

export function readManifest() {
  return JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'manifest.json'), 'utf8'));
}

function looksLikeGzip(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size < 1_000_000) return false;
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(2);
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    return head[0] === 0x1f && head[1] === 0x8b;
  } catch (_) {
    return false;
  }
}

function resolveCacheDir(modelsDir) {
  if (!modelsDir) return path.join(PROJECT_ROOT, 'models');
  const abs = path.resolve(modelsDir);
  if (path.basename(abs).toLowerCase() === 'models') return abs;
  if (fs.existsSync(path.join(abs, 'models'))) return path.join(abs, 'models');
  return abs;
}

async function downloadFile(url, dest, expectedMb) {
  const res = await fetch(url, { headers: { 'User-Agent': 'tinyasr-subtitles-builder' } });
  if (!res.ok) throw new Error(`Не удалось скачать ${url}: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || Math.round((expectedMb || 35) * 1e6);
  const reader = res.body.getReader();
  const parts = [];
  let loaded = 0;
  let lastPct = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    const pct = Math.floor((loaded / total) * 20) * 5;
    if (pct !== lastPct) {
      lastPct = pct;
      process.stdout.write(`\r    скачано ${pct}% (${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} МБ)`);
    }
  }
  process.stdout.write('\n');
  const buf = Buffer.concat(parts);
  if (buf.length < 1_000_000 || buf[0] !== 0x1f || buf[1] !== 0x8b) {
    throw new Error(`Скачанный файл ${url} не похож на gzip-модель (${buf.length} байт)`);
  }
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  await fsp.writeFile(tmp, buf);
  await fsp.rename(tmp, dest);
}

/** Находит модель локально (в --models-dir, models/ или assets/) либо скачивает в кэш. */
export async function ensureModelFile(model, modelsDir) {
  const gzName = `${model.file}.gz`;
  const cacheDir = resolveCacheDir(modelsDir);
  const dirs = [];
  if (modelsDir) {
    dirs.push(path.resolve(modelsDir), path.join(path.resolve(modelsDir), 'models'));
  }
  dirs.push(path.join(PROJECT_ROOT, 'models'), path.join(PROJECT_ROOT, 'assets'), cacheDir);
  for (const dir of [...new Set(dirs)]) {
    const candidate = path.join(dir, gzName);
    if (looksLikeGzip(candidate)) return candidate;
  }
  const dest = path.join(cacheDir, gzName);
  console.log(`  ↓ ${gzName} (${model.mb} МБ) — нет локально, скачиваю из tinyasr…`);
  await downloadFile(MODEL_BASE_URL + gzName, dest, model.mb);
  console.log(`    сохранено: ${dest}`);
  return dest;
}

export function makeBuildConfig({ name, version, models, defaultLanguage, multiModel }) {
  const languages = [];
  const seen = new Set();
  if (multiModel) {
    for (const m of models) {
      for (const code of m.langs) {
        if (seen.has(code)) continue;
        seen.add(code);
        languages.push({
          code,
          label: languageLabel(code),
          model: m.id,
          modelFile: `${m.file}.gz`,
          modelLabel: m.name,
        });
      }
    }
  } else {
    const m = models[0];
    languages.push({
      code: defaultLanguage,
      label: languageLabel(defaultLanguage),
      model: m.id,
      modelFile: `${m.file}.gz`,
      modelLabel: m.name,
    });
  }
  return {
    name,
    version,
    multiModel: !!multiModel,
    defaultLanguage,
    languages,
    models: models.map(modelMeta),
  };
}

function buildConfigSource(config) {
  return `/* Сгенерировано scripts/lib/build.mjs — не редактируйте вручную.\n` +
    ` * Список моделей и языков этой сборки. */\n` +
    `globalThis.TinyASRBuild = ${JSON.stringify(config, null, 2)};\n`;
}

async function copyFile(rel, targetDir) {
  const src = path.join(PROJECT_ROOT, rel);
  const dst = path.join(targetDir, rel);
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  await fsp.copyFile(src, dst);
}

/**
 * Собирает расширение в outDir/<name> и (опционально) ZIP outDir/<name>-v<version>.zip.
 * @param {{models: object[], defaultLanguage: string, multiModel: boolean, name?: string,
 *          modelsDir?: string, outDir?: string, zip?: boolean}} options
 */
export async function buildExtension(options) {
  const { models, defaultLanguage, multiModel } = options;
  if (!Array.isArray(models) || !models.length) throw new Error('Не выбрана ни одна модель');
  const ids = new Set();
  for (const m of models) {
    if (ids.has(m.id)) throw new Error(`Модель ${m.id} указана дважды`);
    ids.add(m.id);
  }
  const availableLangs = new Set(models.flatMap(m => m.langs));
  if (!availableLangs.has(defaultLanguage)) {
    throw new Error(`Язык "${defaultLanguage}" не входит в выбранные модели. Доступны: ${[...availableLangs].join(', ')}`);
  }
  if (!multiModel && models.length !== 1) throw new Error('Для сборки одной модели должна быть выбрана ровно одна модель');
  if (multiModel && models.length < 2) throw new Error('Для сборки нескольких моделей нужно минимум две модели');

  const manifest = readManifest();
  const version = manifest.version;
  if (!Array.isArray(manifest.content_scripts?.[0]?.js) || !manifest.content_scripts[0].js.includes('lib/build-config.js')) {
    throw new Error('manifest.json: в content_scripts[0].js должен быть lib/build-config.js');
  }
  const name = normalizeName(options.name || (multiModel ? 'tinyasr-subtitles-multi' : `tinyasr-subtitles-${defaultLanguage}`));
  const outDir = path.resolve(options.outDir || path.join(PROJECT_ROOT, 'output'));
  const targetDir = path.resolve(outDir, name);
  if (targetDir !== outDir && !targetDir.startsWith(outDir + path.sep)) {
    throw new Error('Имя сборки выходит за пределы каталога output');
  }

  console.log(`\nСборка «${name}» (версия ${version})`);
  console.log(`  моделей: ${models.length}${multiModel ? ' (выбор языка в плагине включён)' : ' (одна модель)'}`);
  console.log(`  языки: ${multiModel ? models.flatMap(m => m.langs).join(', ') : defaultLanguage}`);

  // 1. Модели: локальный файл или скачивание в кэш.
  const modelPaths = [];
  for (const m of models) {
    const p = await ensureModelFile(m, options.modelsDir);
    const sizeMb = (fs.statSync(p).size / 1e6).toFixed(1);
    console.log(`  ✓ ${m.id}: ${sizeMb} МБ (${path.relative(PROJECT_ROOT, p) || p})`);
    modelPaths.push({ model: m, path: p, gzName: `${m.file}.gz` });
  }

  // 2. Чистим папку сборки и копируем исходники.
  await fsp.rm(targetDir, { recursive: true, force: true });
  await fsp.mkdir(targetDir, { recursive: true });
  for (const rel of STATIC_FILES) await copyFile(rel, targetDir);
  for (const mp of modelPaths) {
    const dst = path.join(targetDir, 'assets', 'models', mp.gzName);
    await fsp.mkdir(path.dirname(dst), { recursive: true });
    await fsp.copyFile(mp.path, dst);
  }

  // 3. Конфигурация сборки для content script.
  const config = makeBuildConfig({
    name,
    version,
    models,
    defaultLanguage,
    multiModel: !!multiModel,
  });
  await fsp.writeFile(path.join(targetDir, 'lib', 'build-config.js'), buildConfigSource(config), 'utf8');
  await fsp.writeFile(path.join(targetDir, 'build-info.json'), JSON.stringify(config, null, 2) + '\n', 'utf8');

  // 4. ZIP.
  let zipPath = null;
  let zipSize = 0;
  if (options.zip !== false) {
    zipPath = path.join(outDir, `${name}-v${version}.zip`);
    await fsp.rm(zipPath, { force: true });
    process.stdout.write('  упаковка ZIP…');
    const z = zipDirectory(targetDir, zipPath);
    zipSize = fs.statSync(zipPath).size;
    process.stdout.write(` ${z.files} файлов, ${(zipSize / 1e6).toFixed(1)} МБ\n`);
  }

  console.log(`\nГотово:`);
  console.log(`  папка расширения: ${targetDir}`);
  if (zipPath) console.log(`  архив:            ${zipPath}`);
  console.log(`\nУстановка: chrome://extensions → «Режим разработчика» → «Загрузить распакованное расширение» → ${targetDir}`);
  if (config.multiModel) {
    console.log(`Выбор языка: в виджете нажмите ⚙ → «Язык распознавания» (доступно ${config.languages.length} языков).`);
  }
  return { name, version, dir: targetDir, zipPath, zipSize, config, models: modelPaths };
}
