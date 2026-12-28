import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MODELS, languageLabel, resolveModelArg } from '../scripts/lib/catalog.mjs';
import { makeBuildConfig, normalizeName, parseCli } from '../scripts/lib/build.mjs';
import { zipDirectory } from '../scripts/lib/zip.mjs';

test('каталог: модели и языки корректны', () => {
  assert.ok(MODELS.length >= 38);
  const ids = new Set();
  for (const m of MODELS) {
    assert.match(m.id, /^[a-z0-9-]+$/);
    assert.match(m.file, /\.tzf$/);
    assert.equal(`${m.id}.tzf`, m.file);
    assert.ok(m.langs.length >= 1);
    assert.ok(m.mb > 20);
    assert.ok(!ids.has(m.id), `дубликат модели ${m.id}`);
    ids.add(m.id);
    for (const l of m.langs) {
      const label = languageLabel(l);
      assert.ok(label && label.length >= 3, `нет названия для ${l}`);
      assert.ok(!label.includes(l), `код языка не переведён: ${l} → ${label}`);
    }
  }
  assert.equal(resolveModelArg('ru').id, 'en-ru-uk');
  assert.equal(resolveModelArg('en-ru-uk').id, 'en-ru-uk');
  assert.equal(resolveModelArg('de').id, 'fr-de');
  assert.equal(resolveModelArg('нет-такой'), null);
});

test('build-one: конфигурация с одной моделью и фиксированным языком', () => {
  const model = resolveModelArg('en-ru-uk');
  const cfg = makeBuildConfig({ name: 'tinyasr-subtitles-ru', version: '1.1.0', models: [model], defaultLanguage: 'ru', multiModel: false });
  assert.equal(cfg.multiModel, false);
  assert.equal(cfg.defaultLanguage, 'ru');
  assert.equal(cfg.languages.length, 1);
  assert.deepEqual(cfg.languages[0], {
    code: 'ru',
    label: 'Русский',
    model: 'en-ru-uk',
    modelFile: 'en-ru-uk.tzf.gz',
    modelLabel: 'English, Russian, Ukrainian',
  });
  assert.equal(cfg.models.length, 1);
  assert.equal(cfg.models[0].file, 'en-ru-uk.tzf.gz');
});

test('build-multi: все языки выбранных моделей без дублей', () => {
  const models = [resolveModelArg('en-ru-uk'), resolveModelArg('fr-de'), resolveModelArg('en-es-it-pt')];
  const cfg = makeBuildConfig({ name: 'multi', version: '1.1.0', models, defaultLanguage: 'ru', multiModel: true });
  assert.equal(cfg.multiModel, true);
  const codes = cfg.languages.map(l => l.code);
  assert.deepEqual(codes, ['en', 'ru', 'uk', 'fr', 'de', 'es', 'it', 'pt']);
  assert.equal(new Set(codes).size, codes.length, 'без дублей языков');
  assert.equal(cfg.languages.find(l => l.code === 'en').model, 'en-ru-uk', 'английский берётся из первой модели');
  assert.equal(cfg.languages.find(l => l.code === 'de').modelFile, 'fr-de.tzf.gz');
  assert.equal(cfg.languages.find(l => l.code === 'de').label, 'Немецкий');
  assert.equal(cfg.models.length, 3);
});

test('build-all: конфигурация для всех моделей каталога', () => {
  const cfg = makeBuildConfig({ name: 'all', version: '1.1.0', models: MODELS, defaultLanguage: 'ru', multiModel: true });
  assert.equal(cfg.models.length, MODELS.length);
  const allCodes = new Set(MODELS.flatMap(m => m.langs));
  assert.equal(cfg.languages.length, allCodes.size);
  assert.equal(new Set(cfg.languages.map(l => l.code)).size, cfg.languages.length);
  for (const l of cfg.languages) {
    assert.ok(l.label && l.model && l.modelFile && l.modelFile.endsWith('.gz'));
    assert.ok(cfg.models.some(m => m.id === l.model), `язык ${l.code} ссылается на существующую модель`);
  }
  assert.equal(cfg.languages.find(l => l.code === 'ru').model, 'en-ru-uk');
});

test('CLI: разбор параметров и имя сборки', () => {
  const cli = parseCli(['en-ru-uk', '--lang', 'en', '--name', 'My Build!', '--no-zip', '--models-dir', '../models']);
  assert.deepEqual(cli.positional, ['en-ru-uk']);
  assert.equal(cli.lang, 'en');
  assert.equal(cli.modelsDir, '../models');
  assert.equal(cli.zip, false);
  assert.equal(normalizeName(cli.name), 'my-build');
  assert.equal(normalizeName(''), 'tinyasr-subtitles');
  assert.throws(() => parseCli(['--lang']), /Не указано значение/);
  assert.throws(() => parseCli(['--unknown']), /Неизвестный параметр/);
});

test('zip: создаётся валидный архив с файлами в корне', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tas-zip-'));
  const src = path.join(tmp, 'src');
  fs.mkdirSync(path.join(src, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(src, 'manifest.json'), '{"manifest_version":3}\n');
  fs.writeFileSync(path.join(src, 'lib', 'a.js'), 'console.log("привет");\n'.repeat(20));
  const zipPath = path.join(tmp, 'out.zip');
  const res = zipDirectory(src, zipPath);
  assert.equal(res.files, 2);
  const buf = fs.readFileSync(zipPath);
  assert.equal(buf.readUInt32LE(0), 0x04034b50, 'сигнатура локального заголовка');
  assert.ok(buf.includes(Buffer.from('manifest.json')));
  assert.ok(buf.includes(Buffer.from('lib/a.js')));
  // EOCD в конце архива
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd > 0, 'EOCD найден');
  assert.equal(buf.readUInt16LE(eocd + 10), 2, 'в архиве 2 файла');
  fs.rmSync(tmp, { recursive: true, force: true });
});
