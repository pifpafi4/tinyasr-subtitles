/* Общие настройки расширения: значения по умолчанию, допустимые диапазоны и утилиты.
 * Файл используется и в content script (как обычный скрипт), и в Node-тестах. */
(function (root) {
  'use strict';

  const FONTS = [
    { id: 'system', label: 'Системный (Segoe UI / Roboto)', stack: 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif' },
    { id: 'arial', label: 'Arial', stack: 'Arial, Helvetica, sans-serif' },
    { id: 'verdana', label: 'Verdana', stack: 'Verdana, Geneva, sans-serif' },
    { id: 'tahoma', label: 'Tahoma', stack: 'Tahoma, Geneva, sans-serif' },
    { id: 'georgia', label: 'Georgia', stack: 'Georgia, "Times New Roman", serif' },
    { id: 'times', label: 'Times New Roman', stack: '"Times New Roman", Times, serif' },
    { id: 'courier', label: 'Courier New', stack: '"Courier New", Courier, monospace' },
    { id: 'impact', label: 'Impact', stack: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif' },
    { id: 'comic', label: 'Comic Sans MS', stack: '"Comic Sans MS", "Comic Sans", cursive' },
    { id: 'ptsans', label: 'PT Sans', stack: '"PT Sans", "Segoe UI", Arial, sans-serif' },
    { id: 'montserrat', label: 'Montserrat', stack: 'Montserrat, "Segoe UI", Arial, sans-serif' },
    { id: 'custom', label: 'Другой шрифт…', stack: '' },
  ];

  const FONT_WEIGHTS = [400, 500, 600, 700, 800, 900];
  const TEXT_ALIGNS = ['left', 'center', 'right'];

  const DEFAULT_SETTINGS = Object.freeze({
    fontFamily: 'system',
    customFont: 'Montserrat',
    fontSize: 30,
    fontWeight: 700,
    textColor: '#ffffff',
    bgColor: '#0b0f17',
    bgOpacity: 0.72,
    widgetOpacity: 1,
    borderRadius: 14,
    padding: 14,
    maxWidth: 860,
    textAlign: 'center',
    textShadow: true,
    textOutline: false,
    outlineWidth: 2,
    outlineColor: '#000000',
    hideDelay: 3,
    maxLines: 2,
  });

  const DEFAULT_POSITION = Object.freeze({ x: 0.5, y: 0.8 });

  const LIMITS = Object.freeze({
    fontSize: [12, 72],
    fontWeight: [400, 900],
    bgOpacity: [0, 1],
    widgetOpacity: [0.1, 1],
    borderRadius: [0, 40],
    padding: [4, 36],
    maxWidth: [320, 1400],
    outlineWidth: [0.5, 5],
    hideDelay: [1, 6],
    maxLines: [1, 3],
  });

  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function sanitizeColor(value, fallback) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
  }

  function sanitizeFontName(value, fallback) {
    const name = typeof value === 'string' ? value.trim().replace(/[^\p{L}\p{N} \-]/gu, '').slice(0, 48) : '';
    return name || fallback;
  }

  function sanitizeNumber(value, min, max, fallback) {
    const n = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(n)) return fallback;
    return clamp(n, min, max);
  }

  /** Приводит произвольный объект настроек к полному и безопасному виду. */
  function sanitizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const d = DEFAULT_SETTINGS;
    const fontFamily = FONTS.some(f => f.id === src.fontFamily) ? src.fontFamily : d.fontFamily;
    const fontWeightRaw = Number(src.fontWeight);
    const fontWeight = FONT_WEIGHTS.includes(fontWeightRaw) ? fontWeightRaw : d.fontWeight;
    const maxLines = Math.round(sanitizeNumber(src.maxLines, LIMITS.maxLines[0], LIMITS.maxLines[1], d.maxLines));

    return {
      fontFamily,
      customFont: sanitizeFontName(src.customFont, d.customFont),
      fontSize: Math.round(sanitizeNumber(src.fontSize, LIMITS.fontSize[0], LIMITS.fontSize[1], d.fontSize)),
      fontWeight,
      textColor: sanitizeColor(src.textColor, d.textColor),
      bgColor: sanitizeColor(src.bgColor, d.bgColor),
      bgOpacity: Math.round(sanitizeNumber(src.bgOpacity, LIMITS.bgOpacity[0], LIMITS.bgOpacity[1], d.bgOpacity) * 100) / 100,
      widgetOpacity: Math.round(sanitizeNumber(src.widgetOpacity, LIMITS.widgetOpacity[0], LIMITS.widgetOpacity[1], d.widgetOpacity) * 100) / 100,
      borderRadius: Math.round(sanitizeNumber(src.borderRadius, LIMITS.borderRadius[0], LIMITS.borderRadius[1], d.borderRadius)),
      padding: Math.round(sanitizeNumber(src.padding, LIMITS.padding[0], LIMITS.padding[1], d.padding)),
      maxWidth: Math.round(sanitizeNumber(src.maxWidth, LIMITS.maxWidth[0], LIMITS.maxWidth[1], d.maxWidth)),
      textAlign: TEXT_ALIGNS.includes(src.textAlign) ? src.textAlign : d.textAlign,
      textShadow: typeof src.textShadow === 'boolean' ? src.textShadow : d.textShadow,
      textOutline: typeof src.textOutline === 'boolean' ? src.textOutline : d.textOutline,
      outlineWidth: Math.round(sanitizeNumber(src.outlineWidth, LIMITS.outlineWidth[0], LIMITS.outlineWidth[1], d.outlineWidth) * 10) / 10,
      outlineColor: sanitizeColor(src.outlineColor, d.outlineColor),
      hideDelay: Math.round(sanitizeNumber(src.hideDelay, LIMITS.hideDelay[0], LIMITS.hideDelay[1], d.hideDelay) * 10) / 10,
      maxLines,
    };
  }

  function sanitizePosition(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const x = sanitizeNumber(src.x, 0, 1, DEFAULT_POSITION.x);
    const y = sanitizeNumber(src.y, 0, 1, DEFAULT_POSITION.y);
    return { x, y };
  }

  function fontStack(settings) {
    const family = settings.fontFamily === 'custom'
      ? `"${settings.customFont.replace(/["\\]/g, '')}", "Segoe UI", Arial, sans-serif`
      : (FONTS.find(f => f.id === settings.fontFamily) || FONTS[0]).stack;
    return family;
  }

  function hexToRgb(hex) {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return { r: 0, g: 0, b: 0 };
    return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
  }

  function rgba(hex, alpha) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${clamp(Number(alpha) || 0, 0, 1)})`;
  }

  /**
   * Раскладка текста под текущие размеры плашки: сколько символов помещается
   * в одну строку и сколько строк максимум показывать. Используется для
   * «бегущего» окна субтитров (предыдущая строка + текущая).
   */
  function textLayoutFor(settings, viewportWidth) {
    const vw = Number(viewportWidth) > 0 ? Number(viewportWidth) : 1280;
    const effectiveWidth = Math.min(settings.maxWidth, Math.max(240, vw - 32));
    const innerWidth = Math.max(120, effectiveWidth - settings.padding * 2);
    // Кириллица в среднем шире латиницы, поэтому берём запас 0.6 от кегля.
    const charWidth = Math.max(6, settings.fontSize * 0.6);
    const charsPerLine = Math.max(8, Math.floor(innerWidth / charWidth));
    const maxLines = Math.max(1, Math.min(3, Math.round(Number(settings.maxLines) || 1)));
    return { charsPerLine, maxLines, maxChars: Math.max(24, charsPerLine * maxLines), lineWidth: innerWidth };
  }

  /** Совместимый хелпер: только общий бюджет символов. */
  function maxCharsFor(settings, viewportWidth) {
    return textLayoutFor(settings, viewportWidth).maxChars;
  }

  const api = {
    FONTS,
    FONT_WEIGHTS,
    TEXT_ALIGNS,
    DEFAULT_SETTINGS,
    DEFAULT_POSITION,
    LIMITS,
    sanitizeSettings,
    sanitizePosition,
    fontStack,
    hexToRgb,
    rgba,
    textLayoutFor,
    maxCharsFor,
  };

  root.TinyASRConfig = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
