'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Config = require('../lib/config.js');
const { SubtitleState, wordsToText, isSentenceEnd } = require('../lib/subtitle-state.js');

const w = (text, extra) => ({ text, start: 0, end: 1, ...(extra || {}) });
const partial = (open, tail) => ({ type: 'partial', open: open || [], tail: tail || [] });
const commit = words => ({ type: 'commit', words });

test('config: значения по умолчанию проходят sanitize без изменений', () => {
  assert.deepEqual(Config.sanitizeSettings(Config.DEFAULT_SETTINGS), Config.DEFAULT_SETTINGS);
  assert.deepEqual(Config.sanitizeSettings({}), Config.DEFAULT_SETTINGS);
  assert.equal(Config.DEFAULT_SETTINGS.hideDelay, 3);
});

test('config: textLayoutFor учитывает ширину, кегль и число строк', () => {
  const layout = Config.textLayoutFor(Config.DEFAULT_SETTINGS, 1280);
  assert.equal(layout.maxLines, 2);
  assert.ok(layout.charsPerLine >= 20 && layout.charsPerLine <= 80);
  assert.equal(layout.maxChars, layout.charsPerLine * 2);
  const one = Config.textLayoutFor(Config.DEFAULT_SETTINGS, 1280);
  const wider = Config.textLayoutFor(Config.sanitizeSettings({ ...Config.DEFAULT_SETTINGS, fontSize: 60 }), 1280);
  assert.ok(wider.charsPerLine < one.charsPerLine, 'крупный шрифт вмещает меньше символов');
  const three = Config.textLayoutFor(Config.sanitizeSettings({ ...Config.DEFAULT_SETTINGS, maxLines: 3 }), 1280);
  assert.equal(three.maxChars, three.charsPerLine * 3);
});

test('config: некорректные значения обрезаются и заменяются безопасными', () => {
  const s = Config.sanitizeSettings({
    fontSize: 999,
    bgOpacity: -5,
    widgetOpacity: 'abc',
    borderRadius: 500,
    textColor: 'red; background:url(x)',
    bgColor: '#ABCDEF',
    fontFamily: 'evil-font',
    fontWeight: 123,
    textAlign: 'justify',
    maxLines: 9,
    outlineWidth: 100,
    hideDelay: 0,
    customFont: 'Bad<script>Font!',
  });
  assert.equal(s.fontSize, 72);
  assert.equal(s.bgOpacity, 0);
  assert.equal(s.widgetOpacity, Config.DEFAULT_SETTINGS.widgetOpacity);
  assert.equal(s.borderRadius, 40);
  assert.equal(s.textColor, Config.DEFAULT_SETTINGS.textColor);
  assert.equal(s.bgColor, '#abcdef');
  assert.equal(s.fontFamily, Config.DEFAULT_SETTINGS.fontFamily);
  assert.equal(s.fontWeight, Config.DEFAULT_SETTINGS.fontWeight);
  assert.equal(s.textAlign, Config.DEFAULT_SETTINGS.textAlign);
  assert.equal(s.maxLines, 3);
  assert.equal(s.outlineWidth, 5);
  assert.equal(s.hideDelay, 1);
  assert.equal(s.customFont, 'BadscriptFont');
});

test('config: позиция ограничена [0, 1], rgba и шрифт собираются корректно', () => {
  assert.deepEqual(Config.sanitizePosition({ x: -1, y: 3 }), { x: 0, y: 1 });
  assert.deepEqual(Config.sanitizePosition(null), { x: 0.5, y: 0.8 });
  assert.equal(Config.rgba('#0b0f17', 0.5), 'rgba(11, 15, 23, 0.5)');
  assert.match(Config.fontStack(Config.DEFAULT_SETTINGS), /Segoe UI/);
  const custom = Config.sanitizeSettings({ fontFamily: 'custom', customFont: 'Montserrat' });
  assert.match(Config.fontStack(custom), /"Montserrat"/);
  assert.ok(Config.maxCharsFor(Config.DEFAULT_SETTINGS, 1280) >= 24);
});

test('wordsToText: пробелы и флаг join', () => {
  assert.equal(wordsToText([w('Привет,'), w('мир!')]), 'Привет, мир!');
  assert.equal(wordsToText([w('Привет'), w(',', { join: true }), w('мир')]), 'Привет, мир');
  assert.equal(wordsToText([w('слово'), w('\n\n'), w('ещё')]), 'слово ещё');
});

test('isSentenceEnd: знаки конца предложения и сокращения', () => {
  assert.equal(isSentenceEnd('Привет.'), true);
  assert.equal(isSentenceEnd('Как дела?'), true);
  assert.equal(isSentenceEnd('Ура!'), true);
  assert.equal(isSentenceEnd('Ну…'), true);
  assert.equal(isSentenceEnd('«Привет!»'), true);
  assert.equal(isSentenceEnd('т.е.'), false);
  assert.equal(isSentenceEnd('А.'), false);
  assert.equal(isSentenceEnd('слово'), false);
});

test('partial обновляет открытый текст и помечает изменение', () => {
  const s = new SubtitleState();
  let r = s.applyEvents([partial([w('Привет')], [])], 1000, { maxChars: 100 });
  assert.equal(r.changed, true);
  assert.equal(r.text, 'Привет');
  assert.equal(s.lastChangeAt, 1000);

  r = s.applyEvents([partial([w('Привет')], [w('мир')])], 1200, { maxChars: 100 });
  assert.equal(r.changed, true);
  assert.equal(r.text, 'Привет мир');
  assert.equal(s.lastChangeAt, 1200);

  // Тот же текст не должен продлевать таймер скрытия.
  r = s.applyEvents([partial([w('Привет')], [w('мир')])], 5000, { maxChars: 100 });
  assert.equal(r.changed, false);
  assert.equal(s.lastChangeAt, 1200);
});

test('пустой partial не стирает уже показанный текст и не продлевает таймер', () => {
  const s = new SubtitleState();
  s.applyEvents([partial([w('Привет!')], [])], 1000, { maxChars: 100 });
  const r = s.applyEvents([partial([], [])], 2000, { maxChars: 100 });
  assert.equal(r.changed, false);
  assert.equal(r.text, 'Привет!');
  assert.equal(s.lastChangeAt, 1000);

  // Следующий непустой partial по-прежнему обновляет текст.
  const r2 = s.applyEvents([partial([w('Привет')], [w('Как')])], 2500, { maxChars: 100 });
  assert.equal(r2.text, 'Привет Как');
  assert.equal(s.lastChangeAt, 2500);
});

test('commit фиксирует слова, очищает partial и не дублирует текст', () => {
  const s = new SubtitleState();
  s.applyEvents([partial([w('Привет')], [w('мир')])], 100, { maxChars: 100 });
  const r = s.applyEvents([commit([w('Привет,'), w('мир!')])], 200, { maxChars: 100 });
  assert.equal(r.text, 'Привет, мир!');
  assert.equal(r.changed, true);
  // Пустой partial после commit не возвращает старый текст.
  const r2 = s.applyEvents([partial([], [])], 250, { maxChars: 100 });
  assert.equal(r2.text, 'Привет, мир!');
  assert.equal(r2.changed, false);
});

test('старое предложение исчезает, как только начинается новое', () => {
  const s = new SubtitleState();
  s.applyEvents([commit([w('Первое'), w('предложение.')])], 100, { maxChars: 200 });
  assert.equal(s.text, 'Первое предложение.');

  let r = s.applyEvents([partial([w('Второе')], [])], 200, { maxChars: 200 });
  assert.equal(r.text, 'Второе');
  r = s.applyEvents([partial([w('Второе')], [w('предложение')])], 300, { maxChars: 200 });
  assert.equal(r.text, 'Второе предложение');
  assert.ok(!r.text.includes('Первое'));

  r = s.applyEvents([commit([w('Второе'), w('предложение.')])], 400, { maxChars: 200 });
  assert.equal(r.text, 'Второе предложение.');
});

test('несколько предложений в commit: показывается только последнее', () => {
  const s = new SubtitleState();
  const r = s.applyEvents([commit([
    w('Раз.'), w('Два?'), w('Три!'),
  ])], 10, { maxChars: 200 });
  assert.equal(r.text, 'Три!');
});

test('длинное предложение обрезается по словам, свежий текст остаётся', () => {
  const s = new SubtitleState();
  const words = [];
  for (let i = 1; i <= 20; i++) words.push(w(`слово${i}`));
  s.applyEvents([partial(words, [])], 10, { maxChars: 30 });
  const shown = s.text.split(' ');
  assert.equal(shown[shown.length - 1], 'слово20');
  assert.ok(shown.length < 20);
  assert.ok(s.text.length <= 30);
  assert.ok(shown.length >= 1);
});

test('replace заменяет весь зафиксированный текст', () => {
  const s = new SubtitleState();
  s.applyEvents([commit([w('Старый'), w('текст.')])], 10, { maxChars: 200 });
  const r = s.applyEvents([{ type: 'replace', words: [w('Новый'), w('абзац.')] }], 20, { maxChars: 200 });
  assert.equal(r.text, 'Новый абзац.');
});

test('eou не меняет текст и не продлевает показ', () => {
  const s = new SubtitleState();
  s.applyEvents([partial([w('Привет')], [])], 100, { maxChars: 100 });
  const r = s.applyEvents([{ type: 'eou', at: 1.2, p: 0.9 }], 9000, { maxChars: 100 });
  assert.equal(r.changed, false);
  assert.equal(s.lastChangeAt, 100);
});

test('reset и forgetDisplay очищают состояние', () => {
  const s = new SubtitleState();
  s.applyEvents([partial([w('Привет')], [w('мир')])], 100, { maxChars: 100 });
  s.forgetDisplay();
  assert.equal(s.text, '');
  assert.equal(s.getDisplay({ maxChars: 100 }).text, '');
  assert.equal(s.lastChangeAt, 0);
});

test('бегущее окно: при двух строках предыдущее предложение остаётся первой строкой', () => {
  const s = new SubtitleState();
  const L = { charsPerLine: 30, maxLines: 2, maxChars: 60 };
  s.applyEvents([commit([w('Первое'), w('предложение.')])], 100, L);
  assert.equal(s.text, 'Первое предложение.');

  // Началось второе предложение — старое не исчезает, а остаётся строкой выше.
  let r = s.applyEvents([partial([w('Второе')], [])], 200, L);
  assert.equal(r.text, 'Первое предложение.\nВторое');
  assert.equal(r.changed, true);

  r = s.applyEvents([partial([w('Второе')], [w('предложение')])], 300, L);
  assert.equal(r.text, 'Первое предложение.\nВторое предложение');
});

test('бегущее окно: старое вытесняется, когда новое предложение занимает обе строки', () => {
  const s = new SubtitleState();
  const L = { charsPerLine: 15, maxLines: 2, maxChars: 30 };
  s.applyEvents([commit([w('Первое'), w('предложение.')])], 100, L);
  const r = s.applyEvents([partial([w('Второе'), w('предложение'), w('становится'), w('очень'), w('длинным')], [])], 200, L);
  assert.ok(!r.text.includes('Первое'), 'старое предложение вытеснено: ' + JSON.stringify(r.text));
  // Текущее предложение длиннее двух строк — показываем его свежий хвост,
  // а предыдущее предложение полностью уступает ему место.
  assert.equal(r.text, 'становится очень длинным');
  assert.ok(r.text.length <= 30);
});

test('бегущее окно: три строки сохраняют два предыдущих предложения', () => {
  const s = new SubtitleState();
  const L = { charsPerLine: 20, maxLines: 3, maxChars: 60 };
  s.applyEvents([commit([w('Раз.'), w('Два.'), w('Три.')])], 100, L);
  assert.equal(s.text, 'Раз.\nДва.\nТри.');
  const r = s.applyEvents([partial([w('Четыре.')], [])], 200, L);
  // Четыре предложения не влезают в три строки — самое старое уходит.
  assert.equal(r.text, 'Два.\nТри.\nЧетыре.');
  assert.ok(!r.text.includes('Раз.'));
});

test('бегущее окно: при одной строке старое предложение заменяется сразу', () => {
  const s = new SubtitleState();
  const L = { charsPerLine: 40, maxLines: 1, maxChars: 40 };
  s.applyEvents([commit([w('Старое'), w('предложение.')])], 100, L);
  const r = s.applyEvents([partial([w('Новое')], [])], 200, L);
  assert.equal(r.text, 'Новое');
});

test('бегущее окно: хвост предыдущего предложения обрезается по ширине строки', () => {
  const s = new SubtitleState();
  const L = { charsPerLine: 12, maxLines: 2, maxChars: 24 };
  s.applyEvents([commit([w('Очень'), w('длинное'), w('первое'), w('предложение.')])], 100, L);
  const r = s.applyEvents([partial([w('Коротко')], [])], 200, L);
  const lines = r.text.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].length <= 12, 'первая строка в бюджете: ' + lines[0]);
  assert.ok(lines[0].endsWith('предложение.'));
  assert.equal(lines[1], 'Коротко');
});

test('бегущее окно: раскладка по реальной ширине текста (measureWidth)', () => {
  const s = new SubtitleState();
  const measureWidth = text => text.length * 10;
  const L = { lineWidth: 200, maxLines: 2, measureWidth };
  s.applyEvents([commit([w('Первое'), w('предложение.')])], 100, L);
  // 19 символов * 10 = 190px — помещается в одну строку 200px.
  assert.equal(s.text, 'Первое предложение.');

  let r = s.applyEvents([partial([w('Второе')], [])], 200, L);
  assert.equal(r.text, 'Первое предложение.\nВторое');

  // Текущее предложение стало длиннее строки (260px) — занимает две строки, старое уходит.
  r = s.applyEvents([partial([w('Второе')], [w('предложение'), w('целиком')])], 300, L);
  assert.equal(r.text, 'Второе предложение целиком');
});

test('смена maxChars пересчитывает текст без сброса lastChangeAt', () => {
  const s = new SubtitleState();
  s.applyEvents([partial([w('один'), w('два'), w('три'), w('четыре')], [])], 1000, { maxChars: 100 });
  assert.equal(s.text, 'один два три четыре');
  const t = s.refresh({ maxChars: 10 });
  assert.equal(t, 'три четыре');
  assert.equal(s.lastChangeAt, 1000);
});
