/* Content script TinyASR: захват звука играющего видео/аудио, плавающий виджет
 * субтитров в Shadow DOM, drag&drop, настройки стилей и авто-скрытие при тишине. */
(function () {
  'use strict';

  if (globalThis.__tinyasrContentLoaded) return;
  globalThis.__tinyasrContentLoaded = true;

  const Config = globalThis.TinyASRConfig;
  const Subtitles = globalThis.TinyASRSubtitles;
  if (!Config || !Subtitles) return;

  const PREVIEW_TEXT = 'Привет! Так будут выглядеть ваши субтитры.';
  const SAMPLE_RATE = 16000;
  const CHUNK_SAMPLES = 640; // 40 мс — один шаг потокового распознавания
  const SCRIPT_BUFFER = 4096;

  /* ---------- Конфигурация сборки: какие модели и языки включены ---------- */

  const FALLBACK_LANG = Object.freeze({
    code: 'ru',
    label: 'Русский',
    model: 'en-ru-uk',
    modelFile: 'en-ru-uk.tzf.gz',
    modelLabel: 'English, Russian, Ukrainian',
  });

  function safeModelFile(file) {
    const base = String(file || '').split(/[\\/]/).pop();
    return /^[A-Za-z0-9._-]+\.gz$/.test(base) ? base : FALLBACK_LANG.modelFile;
  }

  function normalizeBuildConfig(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const seen = new Set();
    const languages = [];
    if (Array.isArray(src.languages)) {
      for (const l of src.languages) {
        if (!l || typeof l.code !== 'string' || !l.code || typeof l.modelFile !== 'string' || !l.modelFile) continue;
        if (seen.has(l.code)) continue;
        seen.add(l.code);
        languages.push({
          code: l.code,
          label: String(l.label || l.code),
          model: String(l.model || ''),
          modelFile: safeModelFile(l.modelFile),
          modelLabel: String(l.modelLabel || ''),
        });
      }
    }
    if (!languages.length) languages.push({ ...FALLBACK_LANG });
    const defaultLanguage = languages.some(l => l.code === src.defaultLanguage)
      ? src.defaultLanguage
      : languages[0].code;
    return {
      name: String(src.name || 'tinyasr-subtitles'),
      version: String(src.version || '1.0.0'),
      multiModel: !!src.multiModel,
      defaultLanguage,
      languages,
    };
  }

  const BUILD = normalizeBuildConfig(globalThis.TinyASRBuild);
  const LANGUAGES = BUILD.languages;
  const MULTI_MODEL = BUILD.multiModel && LANGUAGES.length > 1;

  function languageEntry(code) {
    return LANGUAGES.find(l => l.code === code) || LANGUAGES.find(l => l.code === BUILD.defaultLanguage) || LANGUAGES[0];
  }

  const engine = {
    worker: null,
    workerUrl: '',
    starting: false,
    loadSeq: 0,
    status: 'idle', // idle | loading | ready | error
    contextKey: '',
    loadedLanguage: '',
    requestedLanguage: '',
    languageSeq: 0,
  };
  let workerSourcePromise = null;

  const app = {
    enabled: false,
    language: BUILD.defaultLanguage,
    languageSwitching: false,
    settings: Config.sanitizeSettings({}),
    position: Config.sanitizePosition({}),
    subtitle: new Subtitles.SubtitleState(),
    settingsOpen: false,
    panelMode: 'hidden',
    statusHint: null, // { kind: 'hint'|'listening', text, since }
    error: null,      // { source: 'engine'|'capture', message }
    failedMedia: null,

    capture: null,
    captureMedia: null,
    captureActive: false,
    captureStarting: false,
    captureToken: 0,
    retryTimer: 0,
    retryCount: 0,

    hideTimer: 0,
    refreshTimer: 0,
    saveSettingsTimer: 0,
    drag: null,

    // Сброс сессии в worker и защита от «опоздавших» событий старой сессии.
    resetSeq: 0,
    pendingResets: new Set(),

    loadingText: '',
    loadProgress: null,
    ui: null,
  };

  /* ======================================================================
   *  Стили Shadow DOM
   * ==================================================================== */

  const CSS = `
    :host { all: initial; }
    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }

    .tas-layer {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483647;
      font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
      color: #fff;
      line-height: 1.35;
      -webkit-font-smoothing: antialiased;
    }

    .tas-widget {
      position: absolute;
      left: 50%;
      top: 80%;
      transform: translate(-50%, -50%);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      pointer-events: auto;
      z-index: 2;
      max-width: calc(100vw - 8px);
    }

    .tas-panel {
      position: relative;
      width: max-content;
      min-width: min(240px, calc(100vw - 24px));
      max-width: min(var(--tas-max-width, 860px), calc(100vw - 24px));
      padding: var(--tas-padding, 14px);
      border-radius: var(--tas-radius, 14px);
      background: var(--tas-bg, rgba(11, 15, 23, 0.72));
      opacity: var(--tas-opacity, 1);
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
      cursor: grab;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
    }
    .tas-panel.tas-dragging { cursor: grabbing; }
    .tas-panel.tas-enter { animation: tas-in 0.18s ease-out; }
    @keyframes tas-in {
      from { opacity: 0; transform: translateY(6px) scale(0.985); }
      to { opacity: var(--tas-opacity, 1); transform: translateY(0) scale(1); }
    }

    .tas-captions {
      font-family: var(--tas-font, system-ui, sans-serif);
      font-size: var(--tas-font-size, 30px);
      font-weight: var(--tas-font-weight, 700);
      line-height: 1.25;
      color: var(--tas-color, #fff);
      text-align: var(--tas-align, center);
      -webkit-text-stroke: var(--tas-stroke, 0 transparent);
      paint-order: stroke fill;
      text-shadow: var(--tas-text-shadow, 0 2px 4px rgba(0,0,0,.9));
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      word-break: normal;
      hyphens: auto;
      unicode-bidi: plaintext;
      max-width: 100%;
    }

    .tas-status {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 2px 4px;
      font: 500 15px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
      color: #edf2ff;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
      max-width: 520px;
    }
    .tas-status-text { flex: 1; overflow-wrap: anywhere; }
    .tas-spinner {
      flex: none;
      width: 16px;
      height: 16px;
      margin-top: 2px;
      border-radius: 50%;
      border: 2px solid rgba(255, 255, 255, 0.28);
      border-top-color: #93c5fd;
      animation: tas-spin 0.8s linear infinite;
    }
    @keyframes tas-spin { to { transform: rotate(360deg); } }
    .tas-status-dot {
      flex: none;
      width: 8px;
      height: 8px;
      margin-top: 7px;
      border-radius: 50%;
      background: #60a5fa;
      box-shadow: 0 0 0 3px rgba(96, 165, 250, 0.22);
    }
    .tas-status.is-error .tas-status-dot { background: #f87171; box-shadow: 0 0 0 3px rgba(248, 113, 113, 0.22); }
    .tas-progress {
      margin-top: 8px;
      height: 4px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.16);
      overflow: hidden;
    }
    .tas-progress > i {
      display: block;
      height: 100%;
      width: 0;
      border-radius: inherit;
      background: linear-gradient(90deg, #60a5fa, #a78bfa);
      transition: width 0.15s linear;
    }

    .tas-toolbar {
      position: absolute;
      top: -12px;
      right: -10px;
      display: flex;
      gap: 4px;
      opacity: 0.72;
      transition: opacity 0.15s ease;
      z-index: 3;
    }
    .tas-panel:hover .tas-toolbar,
    .tas-toolbar:focus-within { opacity: 1; }

    .tas-tool {
      width: 28px;
      height: 28px;
      padding: 0;
      display: grid;
      place-items: center;
      border-radius: 50%;
      border: 1px solid rgba(255, 255, 255, 0.28);
      background: rgba(15, 23, 42, 0.92);
      color: #f8fafc;
      font: 500 14px/1 system-ui, sans-serif;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
    }
    .tas-tool:hover { background: #1d4ed8; border-color: #93c5fd; }
    .tas-tool[data-action="close"]:hover { background: #b91c1c; border-color: #fca5a5; }

    .tas-handle {
      display: flex;
      align-items: center;
      gap: 2px;
      padding: 3px;
      border-radius: 999px;
      background: rgba(11, 15, 23, 0.72);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
      opacity: 0.5;
      transition: opacity 0.18s ease, transform 0.18s ease;
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
    }
    .tas-handle:hover, .tas-handle:focus-within { opacity: 1; }
    .tas-widget.tas-has-panel .tas-handle { display: none; }

    .tas-handle-btn {
      width: 28px;
      height: 28px;
      padding: 0;
      display: grid;
      place-items: center;
      border: 0;
      border-radius: 50%;
      background: transparent;
      color: #f8fafc;
      font: 600 12px/1 system-ui, sans-serif;
      cursor: pointer;
    }
    .tas-handle-btn:hover { background: rgba(255, 255, 255, 0.14); }
    .tas-handle-btn[data-drag] { cursor: grab; touch-action: none; font-size: 15px; }
    .tas-handle-btn[data-drag]:active { cursor: grabbing; }

    /* ---------- Панель настроек ---------- */
    .tas-settings {
      position: fixed;
      top: 16px;
      right: 16px;
      z-index: 6;
      width: min(370px, calc(100vw - 16px));
      max-height: calc(100vh - 32px);
      overflow-y: auto;
      overscroll-behavior: contain;
      pointer-events: auto;
      border-radius: 16px;
      border: 1px solid rgba(148, 163, 184, 0.24);
      background: #0f172a;
      color: #e2e8f0;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55);
      font: 400 13.5px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
      animation: tas-slide 0.16s ease-out;
      color-scheme: dark;
    }
    @keyframes tas-slide {
      from { opacity: 0; transform: translateY(-6px) scale(0.99); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .tas-settings * { box-sizing: border-box; }
    .tas-settings-head {
      position: sticky;
      top: 0;
      z-index: 1;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 13px 14px;
      background: #0f172a;
      border-bottom: 1px solid rgba(148, 163, 184, 0.16);
    }
    .tas-settings-title { display: flex; flex-direction: column; gap: 1px; }
    .tas-settings-title strong { font-size: 15px; font-weight: 700; color: #f8fafc; letter-spacing: 0.01em; }
    .tas-settings-title span { font-size: 11.5px; color: #94a3b8; }
    .tas-x {
      width: 28px;
      height: 28px;
      flex: none;
      border: 1px solid rgba(148, 163, 184, 0.25);
      border-radius: 8px;
      background: #1e293b;
      color: #e2e8f0;
      cursor: pointer;
      font: 500 13px/1 system-ui, sans-serif;
    }
    .tas-x:hover { background: #334155; }
    .tas-settings-body { padding: 4px 14px 14px; }
    .tas-settings section { padding: 12px 0 4px; border-bottom: 1px solid rgba(148, 163, 184, 0.13); }
    .tas-settings section:last-of-type { border-bottom: 0; }
    .tas-settings h3 {
      margin: 0 0 10px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: #7dd3fc;
    }
    .tas-field { margin-bottom: 10px; }
    .tas-field > label, .tas-label-row > label, .tas-label-row > span:first-child {
      display: block;
      margin-bottom: 4px;
      font-size: 12.5px;
      color: #cbd5e1;
    }
    .tas-label-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 4px;
    }
    .tas-label-row > label, .tas-label-row > span:first-child { margin-bottom: 0; }
    .tas-label-row output { font-size: 12px; color: #93c5fd; font-variant-numeric: tabular-nums; }
    .tas-settings select,
    .tas-settings input[type="text"],
    .tas-settings input[type="number"] {
      width: 100%;
      padding: 7px 9px;
      border-radius: 8px;
      border: 1px solid #334155;
      background: #1e293b;
      color: #f8fafc;
      font: 13px/1.3 system-ui, sans-serif;
      outline: none;
    }
    .tas-settings select:focus,
    .tas-settings input[type="text"]:focus,
    .tas-settings input[type="number"]:focus { border-color: #60a5fa; box-shadow: 0 0 0 3px rgba(96, 165, 250, 0.16); }
    .tas-settings input[type="range"] {
      width: 100%;
      height: 18px;
      margin: 0;
      accent-color: #3b82f6;
      cursor: pointer;
    }
    .tas-settings input[type="color"] {
      width: 46px;
      height: 30px;
      padding: 2px;
      border-radius: 8px;
      border: 1px solid #334155;
      background: #1e293b;
      cursor: pointer;
      flex: none;
    }
    .tas-color-field { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .tas-color-field > span { font-size: 12.5px; color: #cbd5e1; }
    .tas-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 10px; }
    .tas-checks { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 2px 0 10px; }
    .tas-check { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: #cbd5e1; cursor: pointer; }
    .tas-check input { width: 15px; height: 15px; accent-color: #3b82f6; cursor: pointer; }
    .tas-inline-box {
      padding: 8px 10px 2px;
      margin-bottom: 10px;
      border-radius: 10px;
      background: rgba(30, 41, 59, 0.65);
      border: 1px solid rgba(148, 163, 184, 0.14);
    }
    .tas-hint { margin: 2px 0 4px; font-size: 11.5px; line-height: 1.45; color: #94a3b8; }
    .tas-settings-foot {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding-top: 14px;
    }
    .tas-btn {
      padding: 8px 11px;
      border-radius: 9px;
      border: 1px solid #334155;
      background: #1e293b;
      color: #e2e8f0;
      font: 500 12.5px/1.2 system-ui, sans-serif;
      cursor: pointer;
    }
    .tas-btn:hover { background: #334155; }
    .tas-btn.tas-primary { background: #2563eb; border-color: #2563eb; color: #fff; margin-left: auto; }
    .tas-btn.tas-primary:hover { background: #1d4ed8; }
    .tas-btn[data-action="retry"] { background: #2563eb; border-color: #2563eb; color: #fff; padding: 4px 9px; margin-top: 6px; }
    .tas-btn[data-action="retry"]:hover { background: #1d4ed8; }

    .tas-settings button:focus-visible,
    .tas-settings input:focus-visible,
    .tas-settings select:focus-visible,
    .tas-panel button:focus-visible,
    .tas-handle button:focus-visible { outline: 2px solid #60a5fa; outline-offset: 2px; }

    @media (max-width: 520px) {
      .tas-settings { top: 8px; right: 8px; width: calc(100vw - 16px); max-height: calc(100vh - 16px); }
      .tas-grid2 { grid-template-columns: 1fr; }
    }
    @media (hover: none) {
      .tas-toolbar { opacity: 0.92; }
    }
  `;

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function buildUI() {
    if (app.ui) return app.ui;

    const host = document.createElement('div');
    host.id = 'tinyasr-subtitles-root';
    host.setAttribute('data-tinyasr', 'root');
    host.style.cssText = 'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; display: none;';
    const shadow = host.attachShadow({ mode: 'open' });

    const fontOptions = Config.FONTS.map(f => `<option value="${escHtml(f.id)}">${escHtml(f.label)}</option>`).join('');
    const weightLabels = { 400: '400 — обычный', 500: '500 — средний', 600: '600 — полужирный', 700: '700 — жирный', 800: '800 — очень жирный', 900: '900 — максимально' };
    const weightOptions = Config.FONT_WEIGHTS.map(w => `<option value="${w}">${weightLabels[w]}</option>`).join('');
    const hideOptions = [[1, '1 секунда'], [1.5, '1,5 секунды'], [2, '2 секунды'], [2.5, '2,5 секунды'], [3, '3 секунды (по умолчанию)'], [4, '4 секунды'], [5, '5 секунд'], [6, '6 секунд']]
      .map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    const linesOptions = [[1, '1 строка'], [2, '2 строки (по умолчанию)'], [3, '3 строки']]
      .map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
    const fontDatalist = ['Montserrat', 'Inter', 'Roboto', 'PT Sans', 'Open Sans', 'Rubik', 'Manrope', 'Comfortaa', 'Lobster', 'Arial', 'Georgia', 'Verdana', 'Tahoma', 'Impact']
      .map(n => `<option value="${escHtml(n)}"></option>`).join('');

    shadow.innerHTML = `
      <style>${CSS}</style>
      <div class="tas-layer" data-role="layer">
        <div class="tas-widget" data-role="widget">
          <div class="tas-panel" data-role="panel" role="region" aria-label="Субтитры TinyASR" hidden>
            <div class="tas-toolbar">
              <button type="button" class="tas-tool" data-action="settings" title="Настройки субтитров" aria-label="Настройки субтитров">⚙</button>
              <button type="button" class="tas-tool" data-action="close" title="Выключить субтитры" aria-label="Выключить субтитры">✕</button>
            </div>
            <div class="tas-captions" data-role="captions" lang="ru" aria-live="polite" aria-atomic="true" hidden></div>
            <div class="tas-status" data-role="status" hidden>
              <span class="tas-spinner" data-role="spinner"></span>
              <span class="tas-status-dot" data-role="dot" hidden></span>
              <div class="tas-status-text" data-role="status-text"></div>
              <button type="button" class="tas-btn" data-action="retry" data-role="retry" hidden>Повторить</button>
            </div>
            <div class="tas-progress" data-role="progress" hidden><i data-role="progress-bar"></i></div>
          </div>
          <div class="tas-handle" data-role="handle" title="TinyASR: субтитры включены">
            <button type="button" class="tas-handle-btn" data-drag="1" title="Перетащить виджет" aria-label="Перетащить виджет">⠿</button>
            <button type="button" class="tas-handle-btn" data-action="settings" title="Настройки субтитров" aria-label="Настройки субтитров">⚙</button>
          </div>
        </div>

        <aside class="tas-settings" data-role="settings" aria-label="Настройки субтитров" hidden>
          <div class="tas-settings-head">
            <div class="tas-settings-title">
              <strong>TinyASR</strong>
              <span>Настройки субтитров</span>
            </div>
            <button type="button" class="tas-x" data-action="close-settings" title="Закрыть настройки" aria-label="Закрыть настройки">✕</button>
          </div>
          <div class="tas-settings-body">
            <section data-role="language-section" hidden>
              <h3>Язык распознавания</h3>
              <div class="tas-field">
                <label for="tas-language">Язык</label>
                <select id="tas-language" data-role="language"></select>
                <p class="tas-hint">В этой сборке несколько моделей. При смене языка нужная модель загрузится из ресурсов расширения, а субтитры продолжатся на выбранном языке.</p>
              </div>
            </section>

            <section>
              <h3>Текст</h3>
              <div class="tas-field">
                <label for="tas-font">Шрифт</label>
                <select id="tas-font" data-setting="fontFamily">${fontOptions}</select>
              </div>
              <div class="tas-field" data-role="custom-font" hidden>
                <label for="tas-custom-font">Название шрифта</label>
                <input id="tas-custom-font" type="text" list="tas-font-list" maxlength="48" spellcheck="false" autocomplete="off" data-setting="customFont" placeholder="Например, Montserrat">
                <datalist id="tas-font-list">${fontDatalist}</datalist>
              </div>
              <div class="tas-field">
                <div class="tas-label-row"><label for="tas-font-size">Размер шрифта</label><output data-out="fontSize"></output></div>
                <input id="tas-font-size" type="range" min="12" max="72" step="1" data-setting="fontSize">
              </div>
              <div class="tas-grid2">
                <div class="tas-field">
                  <label for="tas-weight">Насыщенность</label>
                  <select id="tas-weight" data-setting="fontWeight">${weightOptions}</select>
                </div>
                <div class="tas-field">
                  <label for="tas-align">Выравнивание</label>
                  <select id="tas-align" data-setting="textAlign">
                    <option value="left">По левому краю</option>
                    <option value="center">По центру</option>
                    <option value="right">По правому краю</option>
                  </select>
                </div>
              </div>
              <div class="tas-field tas-color-field">
                <span>Цвет текста</span>
                <input type="color" data-setting="textColor" aria-label="Цвет текста">
              </div>
              <div class="tas-checks">
                <label class="tas-check"><input type="checkbox" data-setting="textShadow"><span>Тень текста</span></label>
                <label class="tas-check"><input type="checkbox" data-setting="textOutline"><span>Обводка текста</span></label>
              </div>
              <div class="tas-inline-box" data-role="outline-options" hidden>
                <div class="tas-field">
                  <div class="tas-label-row"><label for="tas-outline-width">Толщина обводки</label><output data-out="outlineWidth"></output></div>
                  <input id="tas-outline-width" type="range" min="0.5" max="5" step="0.5" data-setting="outlineWidth">
                </div>
                <div class="tas-field tas-color-field">
                  <span>Цвет обводки</span>
                  <input type="color" data-setting="outlineColor" aria-label="Цвет обводки">
                </div>
              </div>
            </section>

            <section>
              <h3>Плашка</h3>
              <div class="tas-field tas-color-field">
                <span>Цвет фона</span>
                <input type="color" data-setting="bgColor" aria-label="Цвет фона">
              </div>
              <div class="tas-field">
                <div class="tas-label-row"><label for="tas-bg-opacity">Прозрачность фона</label><output data-out="bgOpacity"></output></div>
                <input id="tas-bg-opacity" type="range" min="0" max="100" step="1" data-scale="100" data-setting="bgOpacity">
              </div>
              <div class="tas-field">
                <div class="tas-label-row"><label for="tas-widget-opacity">Прозрачность виджета</label><output data-out="widgetOpacity"></output></div>
                <input id="tas-widget-opacity" type="range" min="10" max="100" step="1" data-scale="100" data-setting="widgetOpacity">
              </div>
              <div class="tas-grid2">
                <div class="tas-field">
                  <div class="tas-label-row"><label for="tas-radius">Скругление</label><output data-out="borderRadius"></output></div>
                  <input id="tas-radius" type="range" min="0" max="40" step="1" data-setting="borderRadius">
                </div>
                <div class="tas-field">
                  <div class="tas-label-row"><label for="tas-padding">Отступы</label><output data-out="padding"></output></div>
                  <input id="tas-padding" type="range" min="4" max="36" step="1" data-setting="padding">
                </div>
              </div>
              <div class="tas-field">
                <div class="tas-label-row"><label for="tas-max-width">Максимальная ширина</label><output data-out="maxWidth"></output></div>
                <input id="tas-max-width" type="range" min="320" max="1400" step="20" data-setting="maxWidth">
              </div>
              <div class="tas-field">
                <label for="tas-lines">Строк в субтитрах</label>
                <select id="tas-lines" data-setting="maxLines">${linesOptions}</select>
              </div>
            </section>

            <section>
              <h3>Поведение</h3>
              <div class="tas-field">
                <label for="tas-hide-delay">Скрывать при тишине</label>
                <select id="tas-hide-delay" data-setting="hideDelay">${hideOptions}</select>
              </div>
              <p class="tas-hint">Если новый текст не появляется дольше указанного времени, плашка исчезает, а при следующей речи появляется снова уже без старого текста. Плашку можно перетаскивать мышью или пальцем за любую свободную область.</p>
            </section>

            <div class="tas-settings-foot">
              <button type="button" class="tas-btn" data-action="reset-style">Сбросить стили</button>
              <button type="button" class="tas-btn" data-action="reset-position">Сбросить позицию</button>
              <button type="button" class="tas-btn tas-primary" data-action="close-settings">Готово</button>
            </div>
          </div>
        </aside>
      </div>
    `;

    document.documentElement.appendChild(host);

    const q = sel => shadow.querySelector(sel);
    app.ui = {
      host,
      shadow,
      layer: q('[data-role="layer"]'),
      widget: q('[data-role="widget"]'),
      panel: q('[data-role="panel"]'),
      captions: q('[data-role="captions"]'),
      status: q('[data-role="status"]'),
      statusText: q('[data-role="status-text"]'),
      spinner: q('[data-role="spinner"]'),
      dot: q('[data-role="dot"]'),
      retry: q('[data-role="retry"]'),
      progress: q('[data-role="progress"]'),
      progressBar: q('[data-role="progress-bar"]'),
      handle: q('[data-role="handle"]'),
      settings: q('[data-role="settings"]'),
      languageSection: q('[data-role="language-section"]'),
      languageSelect: q('[data-role="language"]'),
      customFontField: q('[data-role="custom-font"]'),
      outlineOptions: q('[data-role="outline-options"]'),
    };

    setupLanguageUi();
    installShadowListeners();
    return app.ui;
  }

  function setupLanguageUi() {
    if (!app.ui) return;
    app.ui.languageSection.hidden = !MULTI_MODEL;
    app.ui.languageSelect.innerHTML = LANGUAGES
      .map(l => `<option value="${escHtml(l.code)}">${escHtml(l.label)}</option>`)
      .join('');
    app.ui.languageSelect.value = app.language;
  }

  function syncLanguageControl() {
    if (!app.ui) return;
    app.ui.languageSection.hidden = !MULTI_MODEL;
    if (MULTI_MODEL) app.ui.languageSelect.value = app.language;
  }

  function layerWidth() {
    if (app.ui && app.ui.layer) {
      const w = app.ui.layer.getBoundingClientRect().width;
      if (w > 0) return w;
    }
    return window.innerWidth || 1280;
  }

  let measureCtx = null;
  function measureTextWidth(text) {
    if (!measureCtx) {
      try { measureCtx = document.createElement('canvas').getContext('2d'); } catch (_) { measureCtx = null; }
    }
    if (!measureCtx) return String(text).length * app.settings.fontSize * 0.55;
    const s = app.settings;
    measureCtx.font = `${s.fontWeight} ${s.fontSize}px ${Config.fontStack(s)}`;
    return measureCtx.measureText(String(text)).width;
  }

  /** Параметры раскладки субтитров: реальная ширина строки в px + метрики шрифта. */
  function subtitleOptions() {
    const layout = Config.textLayoutFor(app.settings, layerWidth());
    return {
      maxLines: layout.maxLines,
      maxChars: layout.maxChars,
      charsPerLine: layout.charsPerLine,
      lineWidth: layout.lineWidth,
      measureWidth: measureTextWidth,
    };
  }

  /* ======================================================================
   *  Настройки: применение, синхронизация контролов, сохранение
   * ==================================================================== */

  const OUT_FORMAT = {
    fontSize: v => `${v} px`,
    outlineWidth: v => `${v} px`,
    bgOpacity: v => `${Math.round(v * 100)}%`,
    widgetOpacity: v => `${Math.round(v * 100)}%`,
    borderRadius: v => `${v} px`,
    padding: v => `${v} px`,
    maxWidth: v => `${v} px`,
  };

  function applySettings() {
    if (!app.ui) return;
    const s = app.settings;
    const p = app.ui.panel;
    p.style.setProperty('--tas-font', Config.fontStack(s));
    p.style.setProperty('--tas-font-size', `${s.fontSize}px`);
    p.style.setProperty('--tas-font-weight', String(s.fontWeight));
    p.style.setProperty('--tas-color', s.textColor);
    p.style.setProperty('--tas-bg', Config.rgba(s.bgColor, s.bgOpacity));
    p.style.setProperty('--tas-opacity', String(s.widgetOpacity));
    p.style.setProperty('--tas-radius', `${s.borderRadius}px`);
    p.style.setProperty('--tas-padding', `${s.padding}px`);
    p.style.setProperty('--tas-max-width', `${s.maxWidth}px`);
    p.style.setProperty('--tas-align', s.textAlign);
    p.style.setProperty('--tas-stroke', s.textOutline ? `${s.outlineWidth}px ${s.outlineColor}` : '0 transparent');
    p.style.setProperty('--tas-text-shadow', s.textShadow ? '0 2px 4px rgba(0,0,0,.95), 0 0 10px rgba(0,0,0,.6)' : 'none');
    // Обновляем раскладку текста под новые размеры/ширину, не сбрасывая таймер.
    app.subtitle.refresh(subtitleOptions());
  }

  function syncOutputs() {
    if (!app.ui) return;
    app.ui.shadow.querySelectorAll('[data-out]').forEach(el => {
      const key = el.dataset.out;
      const fmt = OUT_FORMAT[key];
      if (fmt) el.textContent = fmt(app.settings[key]);
    });
  }

  function syncVisibility() {
    if (!app.ui) return;
    app.ui.customFontField.hidden = app.settings.fontFamily !== 'custom';
    app.ui.outlineOptions.hidden = !app.settings.textOutline;
  }

  function syncControls() {
    if (!app.ui) return;
    const s = app.settings;
    app.ui.shadow.querySelectorAll('[data-setting]').forEach(el => {
      const key = el.dataset.setting;
      const val = s[key];
      if (el.type === 'checkbox') el.checked = !!val;
      else if (el.type === 'range' || el.type === 'number') el.value = String(Number(val) * (Number(el.dataset.scale) || 1));
      else el.value = String(val);
    });
    syncOutputs();
    syncVisibility();
    syncLanguageControl();
  }

  function saveSettingsSoon() {
    clearTimeout(app.saveSettingsTimer);
    app.saveSettingsTimer = setTimeout(() => {
      app.saveSettingsTimer = 0;
      try { chrome.storage.local.set({ settings: app.settings }); } catch (_) { /* расширение перезагружено */ }
    }, 160);
  }

  function saveSettingsNow() {
    clearTimeout(app.saveSettingsTimer);
    app.saveSettingsTimer = 0;
    try { chrome.storage.local.set({ settings: app.settings }); } catch (_) { /* ignore */ }
  }

  function savePosition() {
    try { chrome.storage.local.set({ position: app.position }); } catch (_) { /* ignore */ }
  }

  function onSettingInput(e) {
    const el = e.target.closest && e.target.closest('[data-setting]');
    if (!el) return;
    const key = el.dataset.setting;
    let value;
    if (el.type === 'checkbox') value = el.checked;
    else if (el.type === 'range' || el.type === 'number') value = Number(el.value) / (Number(el.dataset.scale) || 1);
    else value = el.value;

    app.settings = Config.sanitizeSettings({ ...app.settings, [key]: value });
    applySettings();
    syncOutputs();
    syncVisibility();
    renderPanel();
    layoutWidget();
    scheduleHide();
    saveSettingsSoon();
  }

  function resetStyle() {
    app.settings = Config.sanitizeSettings(Config.DEFAULT_SETTINGS);
    applySettings();
    syncControls();
    renderPanel();
    layoutWidget();
    saveSettingsNow();
  }

  function resetPosition() {
    app.position = { ...Config.DEFAULT_POSITION };
    layoutWidget();
    savePosition();
  }

  /* ======================================================================
   *  Движок распознавания (Web Worker)
   * ==================================================================== */

  function engineUrls() {
    return {
      wasmRelaxed: chrome.runtime.getURL('assets/tinyasr-relaxed.wasm'),
      wasm: chrome.runtime.getURL('assets/tinyasr.wasm'),
      vad: chrome.runtime.getURL('assets/silero_vad.onnx.gz'),
    };
  }

  function modelUrlFor(entry) {
    return chrome.runtime.getURL(`assets/models/${entry.modelFile}`);
  }

  function listeningText() {
    const entry = languageEntry(app.language);
    return MULTI_MODEL ? `Слушаю… (${entry.label})` : 'Слушаю…';
  }

  function engineLoadingVisible() {
    return engine.status === 'loading' && (app.captureActive || app.languageSwitching);
  }

  function loadWorkerSource() {
    if (!workerSourcePromise) {
      workerSourcePromise = fetch(chrome.runtime.getURL('engine/worker.js'))
        .then(res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.text();
        })
        .catch(err => {
          workerSourcePromise = null;
          throw err;
        });
    }
    return workerSourcePromise;
  }

  function ensureEngine() {
    if (engine.worker || engine.starting) return;
    engine.starting = true;
    const seq = ++engine.loadSeq;
    engine.status = 'loading';
    engine.contextKey = '';
    engine.loadedLanguage = '';
    const entry = languageEntry(app.language);
    engine.requestedLanguage = entry.code;
    app.loadingText = 'Загрузка движка tinyasr…';
    app.loadProgress = null;
    if (app.error && app.error.source === 'engine') app.error = null;
    if (app.statusHint && app.statusHint.kind === 'hint') app.statusHint = null;
    renderPanel();

    // Content script не может создать Worker напрямую по chrome-extension:// URL
    // (это запрещено origin'ом страницы). Загружаем исходник воркера и запускаем
    // его через blob: URL; ассеты tinyasr доступны воркеру как web_accessible_resources.
    loadWorkerSource().then(code => {
      if (seq !== engine.loadSeq) return;
      let blobUrl = '';
      let w;
      try {
        blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        w = new Worker(blobUrl);
      } catch (err) {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        throw err;
      }
      engine.starting = false;
      engine.worker = w;
      engine.workerUrl = blobUrl;
      w.onmessage = ev => {
        if (engine.worker !== w) return;
        handleEngineMessage(ev.data || {});
      };
      w.onerror = ev => {
        if (engine.worker !== w) return;
        engine.status = 'error';
        app.languageSwitching = false;
        app.loadingText = '';
        app.loadProgress = null;
        app.pendingResets.clear();
        app.subtitle.reset();
        app.statusHint = null;
        clearHideTimer();
        const detail = (ev && ev.message) || 'неизвестная ошибка';
        app.error = { source: 'engine', message: `Ошибка движка распознавания: ${detail}` };
        renderPanel();
        layoutWidget();
      };
      w.onmessageerror = () => {
        if (engine.worker !== w) return;
        engine.status = 'error';
        app.languageSwitching = false;
        app.pendingResets.clear();
        app.error = { source: 'engine', message: 'Ошибка обмена данными с движком распознавания.' };
        renderPanel();
      };
      w.postMessage({
        type: 'init',
        urls: engineUrls(),
        modelUrl: modelUrlFor(entry),
        lang: entry.code,
        modelId: entry.model,
      });
    }).catch(err => {
      if (seq !== engine.loadSeq) return;
      engine.starting = false;
      engine.status = 'error';
      app.languageSwitching = false;
      app.loadingText = '';
      app.loadProgress = null;
      app.error = { source: 'engine', message: `Не удалось запустить движок: ${(err && err.message) || err}` };
      renderPanel();
      layoutWidget();
    });
  }

  function terminateEngine() {
    engine.loadSeq++;
    engine.languageSeq++;
    engine.starting = false;
    if (engine.worker) {
      try { engine.worker.terminate(); } catch (_) { /* ignore */ }
    }
    if (engine.workerUrl) {
      try { URL.revokeObjectURL(engine.workerUrl); } catch (_) { /* ignore */ }
    }
    engine.worker = null;
    engine.workerUrl = '';
    engine.status = 'idle';
    engine.contextKey = '';
    engine.loadedLanguage = '';
    engine.requestedLanguage = '';
    app.languageSwitching = false;
    app.loadingText = '';
    app.loadProgress = null;
    app.pendingResets.clear();
  }

  function engineSendReset() {
    if (!engine.worker || engine.status !== 'ready') return false;
    const id = ++app.resetSeq;
    app.pendingResets.add(id);
    try {
      engine.worker.postMessage({ type: 'reset', id });
    } catch (_) {
      app.pendingResets.delete(id);
      return false;
    }
    return true;
  }

  function sendAudioChunk(samples) {
    if (!engine.worker || engine.status !== 'ready') return;
    try {
      engine.worker.postMessage({ type: 'audio', samples }, [samples.buffer]);
    } catch (_) { /* worker уже завершён */ }
  }

  function updateContext(force) {
    if (!engine.worker || engine.status !== 'ready') return;
    const meta = document.querySelector('meta[name="description"], meta[property="og:description"]');
    const media = app.captureMedia;
    const payload = {
      title: document.title || '',
      description: (meta && meta.getAttribute('content')) || '',
      caption: media ? (media.getAttribute('aria-label') || media.getAttribute('title') || '') : '',
    };
    const key = `${payload.title}\u0001${payload.description}\u0001${payload.caption}`;
    if (!force && key === engine.contextKey) return;
    engine.contextKey = key;
    try { engine.worker.postMessage({ type: 'context', ...payload }); } catch (_) { /* ignore */ }
  }

  function finishEngineReady() {
    app.languageSwitching = false;
    if (app.captureActive && !app.subtitle.text) {
      app.statusHint = { kind: 'listening', text: listeningText(), since: Date.now() };
    }
    renderPanel();
    layoutWidget();
    scheduleHide();
  }

  function handleEngineMessage(msg) {
    if (msg.type === 'status') {
      if (app.languageSwitching && msg.stage === 'model') {
        app.loadingText = `Загрузка модели: ${languageEntry(app.language).label}…`;
      } else {
        app.loadingText = msg.text || 'Загрузка…';
      }
      if (engine.status !== 'error') app.error = null;
      renderPanel();
      layoutWidget();
    } else if (msg.type === 'download') {
      const p = msg.total > 0 ? Math.min(1, msg.loaded / msg.total) : 0;
      app.loadProgress = p;
      app.loadingText = app.languageSwitching
        ? `Загрузка модели: ${languageEntry(app.language).label}… ${Math.round(p * 100)}%`
        : `Загрузка модели… ${Math.round(p * 100)}%`;
      renderPanel();
    } else if (msg.type === 'ready') {
      engine.status = 'ready';
      engine.loadedLanguage = msg.lang || engine.requestedLanguage || app.language;
      engine.contextKey = '';
      app.loadingText = '';
      app.loadProgress = null;
      app.pendingResets.clear();
      if (app.error && app.error.source === 'engine') app.error = null;
      updateContext(true);
      if (app.language !== engine.loadedLanguage) {
        // Язык сменили, пока движок загружался, — догружаем нужную модель.
        app.languageSwitching = true;
        switchEngineLanguage();
        return;
      }
      finishEngineReady();
    } else if (msg.type === 'language-ready') {
      engine.status = 'ready';
      engine.loadedLanguage = msg.lang || app.language;
      engine.contextKey = '';
      app.loadingText = '';
      app.loadProgress = null;
      app.pendingResets.clear();
      if (app.error && app.error.source === 'engine') app.error = null;
      updateContext(true);
      if (app.language !== engine.loadedLanguage) {
        // Пока грузили один язык, выбрали другой.
        switchEngineLanguage();
        return;
      }
      finishEngineReady();
    } else if (msg.type === 'reset-ok') {
      if (msg.id != null) app.pendingResets.delete(msg.id);
      else app.pendingResets.clear();
    } else if (msg.type === 'events') {
      // События, посчитанные до сброса сессии (пауза/перемотка) или во время
      // смены языка, не должны возвращать старый текст на экран.
      if (engine.status !== 'ready' || app.pendingResets.size > 0) return;
      onSubtitleEvents(msg.events || []);
    } else if (msg.type === 'error') {
      engine.status = 'error';
      app.languageSwitching = false;
      app.loadingText = '';
      app.loadProgress = null;
      app.pendingResets.clear();
      app.subtitle.reset();
      app.statusHint = null;
      clearHideTimer();
      app.error = { source: 'engine', message: msg.message || 'Ошибка распознавания' };
      renderPanel();
      layoutWidget();
    }
  }

  /** Отправляет worker'у запрос на смену языка/модели (если движок уже готов). */
  function switchEngineLanguage() {
    if (!engine.worker || engine.status === 'idle') return;
    if (engine.status === 'loading') return; // начальная загрузка / смена уже идут
    if (engine.status !== 'ready') return;
    if (engine.loadedLanguage === app.language) {
      finishEngineReady();
      return;
    }
    const entry = languageEntry(app.language);
    const id = ++engine.languageSeq;
    engine.status = 'loading';
    engine.requestedLanguage = entry.code;
    app.languageSwitching = true;
    app.loadingText = `Загрузка модели: ${entry.label}…`;
    app.loadProgress = null;
    app.pendingResets.clear();
    app.subtitle.reset();
    app.statusHint = null;
    clearHideTimer();
    try {
      engine.worker.postMessage({
        type: 'set-language',
        id,
        lang: entry.code,
        modelId: entry.model,
        modelUrl: modelUrlFor(entry),
      });
    } catch (err) {
      engine.status = 'error';
      app.languageSwitching = false;
      app.error = { source: 'engine', message: `Не удалось переключить язык: ${(err && err.message) || err}` };
    }
    renderPanel();
    layoutWidget();
  }

  /**
   * Выбор языка в настройках (доступен в сборке с несколькими моделями).
   * Сохраняет язык, сбрасывает старый текст и при необходимости переключает
   * модель в worker'е, не прерывая захват звука.
   */
  function setLanguage(code) {
    const entry = languageEntry(code);
    if (!entry) return;
    if (entry.code !== app.language) {
      app.language = entry.code;
      try { chrome.storage.local.set({ language: app.language }); } catch (_) { /* ignore */ }
      app.subtitle.reset();
      app.statusHint = null;
      clearHideTimer();
      if (app.error) {
        app.error = null;
        app.failedMedia = null;
      }
      if (engine.status === 'error') {
        terminateEngine();
        if (app.captureActive) ensureEngine();
      } else if (!engine.worker) {
        // Движок ещё не запускался — он создастся сразу с нужным языком.
      } else if (engine.status === 'ready') {
        switchEngineLanguage();
      } else if (engine.status === 'loading') {
        // Загрузка уже идёт; когда придёт ready/language-ready, увидим
        // несовпадение языка и переключим модель.
        app.languageSwitching = true;
        app.loadingText = `Загрузка модели: ${entry.label}…`;
      }
    }
    syncLanguageControl();
    renderPanel();
    layoutWidget();
    scheduleHide();
  }

  function onSubtitleEvents(events) {
    const res = app.subtitle.applyEvents(events, Date.now(), subtitleOptions());
    if (!res.changed) return;
    if (app.statusHint && app.statusHint.kind === 'listening') app.statusHint = null;
    renderPanel();
    layoutWidget();
    scheduleHide();
  }

  /* ======================================================================
   *  Захват звука: HTMLMediaElement.captureStream() -> ScriptProcessor -> 16 кГц
   * ==================================================================== */

  class Resampler {
    constructor(inputRate, onChunk) {
      this.ratio = inputRate / SAMPLE_RATE;
      this.t = 0;
      this.prevRaw = 0;
      this.prevSmooth = 0;
      this.out = new Float32Array(CHUNK_SAMPLES);
      this.outLen = 0;
      this.onChunk = onChunk;
    }

    push(input) {
      const n = input.length;
      if (!n) return;
      const r = this.ratio;
      let x = input;
      if (r >= 2) {
        // Усреднение соседних отсчётов перед прореживанием (как в демо tinyasr).
        x = new Float32Array(n);
        for (let j = 0; j < n; j++) {
          const a = j > 0 ? input[j - 1] : this.prevRaw;
          const b = input[j];
          const d = j + 1 < n ? input[j + 1] : input[j];
          x[j] = (a + b + d) / 3;
        }
      }
      let t = this.t;
      while (t < n - 1) {
        const k = Math.floor(t);
        const f = t - k;
        const a = k < 0 ? this.prevSmooth : x[k];
        const val = a + (x[k + 1] - a) * f;
        this.out[this.outLen++] = val;
        if (this.outLen === CHUNK_SAMPLES) {
          const chunk = this.out;
          this.out = new Float32Array(CHUNK_SAMPLES);
          this.outLen = 0;
          this.onChunk(chunk);
        }
        t += r;
      }
      this.t = t - n;
      this.prevRaw = input[n - 1];
      this.prevSmooth = x[n - 1];
    }
  }

  class AudioCapture {
    constructor(media, onChunk, onTrackEnded) {
      this.media = media;
      this.onChunk = onChunk;
      this.onTrackEnded = onTrackEnded;
      this.stopped = false;
      this.stream = null;
      this.audioTracks = [];
      this.ctx = null;
      this.source = null;
      this.processor = null;
      this.sink = null;
      this.resampler = null;
    }

    async start() {
      const media = this.media;
      if (!media || typeof media.captureStream !== 'function') {
        throw Object.assign(new Error('Браузер не поддерживает захват звука с видео.'), { code: 'no-capture-stream' });
      }
      let stream;
      try {
        stream = media.captureStream();
      } catch (err) {
        throw Object.assign(new Error(`Не удалось захватить поток: ${(err && err.message) || err}`), { code: 'capture-failed' });
      }
      if (!stream) throw Object.assign(new Error('Поток захвата пуст.'), { code: 'no-capture-stream' });
      this.stream = stream;

      // Видеодорожка захвата не нужна — останавливаем её, чтобы не тратить ресурсы.
      for (const t of stream.getVideoTracks()) {
        try { t.stop(); } catch (_) { /* ignore */ }
      }
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks.length) {
        this.stop();
        throw Object.assign(new Error('У видео пока нет звуковой дорожки.'), { code: 'no-audio-track' });
      }
      this.audioTracks = audioTracks;
      for (const t of audioTracks) {
        t.addEventListener('ended', () => {
          if (!this.stopped && this.onTrackEnded) this.onTrackEnded();
        });
      }

      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) throw Object.assign(new Error('Web Audio API недоступен.'), { code: 'no-audio-context' });
      const ctx = new Ctx({ latencyHint: 'interactive' });
      this.ctx = ctx;

      const source = ctx.createMediaStreamSource(new MediaStream(audioTracks));
      const processor = ctx.createScriptProcessor(SCRIPT_BUFFER, 1, 1);
      const sink = ctx.createGain();
      sink.gain.value = 0;
      this.source = source;
      this.processor = processor;
      this.sink = sink;

      this.resampler = new Resampler(ctx.sampleRate, chunk => {
        if (!this.stopped && this.onChunk) this.onChunk(chunk);
      });
      processor.onaudioprocess = ev => {
        if (this.stopped) return;
        const input = ev.inputBuffer.getChannelData(0);
        this.resampler.push(input);
      };

      // Источник не подключаем к destination напрямую: видео продолжает играть само,
      // а граф нужен только для работы ScriptProcessor (нулевой gain на выходе).
      source.connect(processor);
      processor.connect(sink);
      sink.connect(ctx.destination);

      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch (_) { /* проверим состояние ниже */ }
      }
      if (this.stopped) return;
      if (ctx.state !== 'running') {
        this.stop();
        throw Object.assign(new Error('Браузер приостановил обработку звука. Нажмите на страницу и повторите.'), { code: 'audio-suspended' });
      }
    }

    stop() {
      if (this.stopped) return;
      this.stopped = true;
      if (this.processor) {
        this.processor.onaudioprocess = null;
        try { this.processor.disconnect(); } catch (_) { /* ignore */ }
      }
      if (this.source) { try { this.source.disconnect(); } catch (_) { /* ignore */ } }
      if (this.sink) { try { this.sink.disconnect(); } catch (_) { /* ignore */ } }
      if (this.stream) {
        for (const t of this.stream.getTracks()) {
          try { t.stop(); } catch (_) { /* ignore */ }
        }
      }
      if (this.ctx) {
        const ctx = this.ctx;
        this.ctx = null;
        try { ctx.close().catch(() => {}); } catch (_) { /* ignore */ }
      }
      this.audioTracks = [];
      this.resampler = null;
    }
  }

  function isPlayable(m) {
    return !!(m && typeof m === 'object' && m.tagName && (m.tagName === 'VIDEO' || m.tagName === 'AUDIO'));
  }

  function isMediaPlaying(m) {
    return isPlayable(m) && !m.paused && !m.ended && m.readyState >= 2;
  }

  function mediaScore(m) {
    if (!isMediaPlaying(m)) return -Infinity;
    let score = 0;
    if (!m.muted && m.volume > 0) score += 1000;
    if (m.tagName === 'VIDEO') {
      const rect = m.getBoundingClientRect();
      let visible = rect.width > 1 && rect.height > 1;
      if (visible) {
        try {
          const cs = getComputedStyle(m);
          visible = cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0;
        } catch (_) { /* ignore */ }
      }
      if (visible) score += 2000 + Math.min(4000, (rect.width * rect.height) / 800);
      else score -= 600;
      if (m.videoWidth > 0) score += 20;
    } else {
      score += 700;
    }
    // Небольшой бонус текущему источнику, чтобы не переключаться на время рекламных вставок.
    if (m === app.captureMedia) score += 350;
    return score;
  }

  function findPlayingMedia() {
    let best = null;
    let bestScore = -Infinity;
    const list = document.querySelectorAll('video, audio');
    for (const m of list) {
      const score = mediaScore(m);
      if (score > bestScore) {
        best = m;
        bestScore = score;
      }
    }
    return best;
  }

  function clearRetryTimer() {
    if (app.retryTimer) {
      clearTimeout(app.retryTimer);
      app.retryTimer = 0;
    }
  }

  function clearHideTimer() {
    if (app.hideTimer) {
      clearTimeout(app.hideTimer);
      app.hideTimer = 0;
    }
  }

  function clearDisplayState() {
    clearHideTimer();
    app.subtitle.reset();
    app.statusHint = null;
  }

  function clearCaptureError() {
    if (app.error && app.error.source === 'capture') {
      app.error = null;
      app.failedMedia = null;
    }
  }

  function setCaptureError(message, media) {
    clearRetryTimer();
    app.error = { source: 'capture', message: message || 'Не удалось захватить звук.' };
    app.failedMedia = media || app.captureMedia || null;
    renderPanel();
    layoutWidget();
  }

  function releaseCapture(resetEngine) {
    app.captureToken++;
    clearRetryTimer();
    if (app.capture) {
      app.capture.stop();
      app.capture = null;
    }
    app.captureActive = false;
    app.captureStarting = false;
    app.captureMedia = null;
    app.retryCount = 0;
    if (resetEngine) engineSendReset();
    clearDisplayState();
    renderPanel();
    layoutWidget();
  }

  function ensureEngineAndStart(media) {
    if (engine.status === 'error') terminateEngine();
    if (!engine.worker) ensureEngine();
    else if (engine.status === 'ready') engineSendReset();
  }

  async function startAudioCapture() {
    const media = app.captureMedia;
    if (!app.enabled || !media) return;
    if (!isMediaPlaying(media)) {
      releaseCapture(true);
      scheduleRefresh(80);
      return;
    }
    const token = ++app.captureToken;
    app.captureStarting = true;
    let cap = null;
    try {
      cap = new AudioCapture(media, chunk => {
        if (token !== app.captureToken || !app.captureActive) return;
        // Во время загрузки модели звук не копим: иначе после готовности движка
        // в очередь выстрелит несколько секунд старого аудио и субтитры отстанут.
        if (engine.status !== 'ready') return;
        sendAudioChunk(chunk);
      }, () => {
        if (token !== app.captureToken) return;
        onCaptureTrackEnded();
      });
      await cap.start();
      if (token !== app.captureToken || !app.enabled || app.captureMedia !== media) {
        cap.stop();
        return;
      }
      app.retryCount = 0;
      app.captureStarting = false;
      app.capture = cap;
      app.captureActive = true;
      clearCaptureError();
      if (app.statusHint && app.statusHint.kind === 'hint') app.statusHint = null;
      ensureEngineAndStart(media);
      if (engine.status === 'ready') {
        if (!app.subtitle.text) app.statusHint = { kind: 'listening', text: listeningText(), since: Date.now() };
      }
      renderPanel();
      layoutWidget();
      scheduleHide();
    } catch (err) {
      if (cap) cap.stop();
      if (token !== app.captureToken) return;
      app.captureStarting = false;
      handleCaptureStartError(err, media);
    }
  }

  function handleCaptureStartError(err, media) {
    const code = err && err.code;
    const message = (err && err.message) || String(err);
    if (code === 'no-audio-track' && app.retryCount < 10 && isMediaPlaying(media)) {
      app.retryCount++;
      clearRetryTimer();
      app.retryTimer = setTimeout(() => {
        app.retryTimer = 0;
        if (!app.enabled || app.captureMedia !== media) return;
        if (isMediaPlaying(media)) startAudioCapture();
        else releaseCapture(true);
      }, 350);
      return;
    }
    if (code === 'audio-suspended' && app.retryCount < 4 && isMediaPlaying(media)) {
      app.retryCount++;
      clearRetryTimer();
      app.retryTimer = setTimeout(() => {
        app.retryTimer = 0;
        if (!app.enabled || app.captureMedia !== media) return;
        if (isMediaPlaying(media)) startAudioCapture();
        else releaseCapture(true);
      }, 600);
      return;
    }
    if (code === 'no-audio-track') {
      setCaptureError('У видео нет доступной звуковой дорожки. Запустите воспроизведение со звуком и нажмите «Повторить».', media);
    } else {
      setCaptureError(`Не удалось захватить звук: ${message}`, media);
    }
    // Освобождаем аудиограф, но оставляем media для кнопки «Повторить».
    app.captureToken++;
    clearRetryTimer();
    if (app.capture) { app.capture.stop(); app.capture = null; }
    app.captureActive = false;
    app.captureMedia = null;
    engineSendReset();
    clearDisplayStateKeepingError();
  }

  function clearDisplayStateKeepingError() {
    clearHideTimer();
    app.subtitle.reset();
    app.statusHint = null;
    renderPanel();
    layoutWidget();
  }

  function onCaptureTrackEnded() {
    // Источник сменился (например, реклама или смена качества) — переподключаемся.
    releaseCapture(true);
    scheduleRefresh(260);
  }

  function beginCapture(media) {
    if (!app.enabled || !media) return;
    if (app.captureMedia === media && (app.capture || app.captureStarting || app.retryTimer)) return;
    if (app.captureMedia && app.captureMedia !== media) releaseCapture(true);
    if (app.error && app.error.source === 'capture') {
      app.error = null;
      app.failedMedia = null;
    }
    app.captureMedia = media;
    app.retryCount = 0;
    startAudioCapture();
  }

  function scheduleRefresh(delay) {
    clearTimeout(app.refreshTimer);
    app.refreshTimer = setTimeout(() => {
      app.refreshTimer = 0;
      refreshMedia();
    }, typeof delay === 'number' ? delay : 50);
  }

  function refreshMedia() {
    if (!app.enabled) return;
    updateFullscreenHost();
    updateContext(false);

    const best = findPlayingMedia();
    if (!best) {
      if (app.capture || app.captureMedia || app.captureStarting) releaseCapture(true);
      return;
    }
    if (app.error && app.error.source === 'capture') {
      if (best === app.failedMedia) return;
      clearCaptureError();
    }
    if (app.captureMedia === best) {
      if (!app.capture && !app.captureStarting && !app.retryTimer && isMediaPlaying(best)) {
        startAudioCapture();
      }
      return;
    }
    if (app.capture || app.captureMedia || app.captureStarting) releaseCapture(true);
    beginCapture(best);
  }

  function onMediaEvent(ev) {
    if (!app.enabled) return;
    const m = ev.target;
    if (!isPlayable(m)) return;
    const type = ev.type;

    if (type === 'seeking') {
      if (m === app.captureMedia) {
        // Перемотка: сбрасываем текст и контекст сессии, захват звука продолжаем.
        clearDisplayState();
        engineSendReset();
        if (app.captureActive && engine.status === 'ready') {
          app.statusHint = { kind: 'listening', text: listeningText(), since: Date.now() };
        }
        renderPanel();
        scheduleHide();
      }
      return;
    }

    if (type === 'pause' || type === 'ended' || type === 'emptied' || type === 'loadstart') {
      if (m === app.failedMedia && app.error && app.error.source === 'capture') {
        clearCaptureError();
        renderPanel();
      }
      if (m === app.captureMedia) {
        releaseCapture(true);
      }
      // Для loadstart/emptied видео может продолжать играть с новым источником,
      // поэтому в любом случае планируем проверку (pause/ended её просто пропустят).
      scheduleRefresh(120);
      return;
    }

    if (type === 'play' || type === 'playing') {
      scheduleRefresh(type === 'play' ? 120 : 100);
    } else if (type === 'volumechange' || type === 'canplay' || type === 'seeked') {
      scheduleRefresh(60);
    }
  }

  /* ======================================================================
   *  Виджет: показ/скрытие, статусы, drag&drop, fullscreen
   * ==================================================================== */

  function computePanelMode() {
    if (!app.enabled) return 'hidden';
    if (!app.ui) return 'hidden';
    const hasText = !!app.subtitle.text;
    const err = app.error;
    const loading = engineLoadingVisible() && !hasText;

    if (hasText && !err) return 'captions';
    if (err) return 'status';
    if (loading) return 'status';
    if (app.settingsOpen) return 'preview';
    if (hasText) return 'captions';
    if (app.statusHint) return 'status';
    return 'hidden';
  }

  function currentStatusModel() {
    if (app.error) {
      return { kind: 'error', text: app.error.message, progress: null, retry: true };
    }
    if (engineLoadingVisible()) {
      return { kind: 'loading', text: app.loadingText || 'Загрузка…', progress: app.loadProgress, retry: false };
    }
    if (app.statusHint) {
      return {
        kind: app.statusHint.kind === 'hint' ? 'hint' : 'listening',
        text: app.statusHint.text,
        progress: null,
        retry: false,
      };
    }
    return { kind: 'info', text: '', progress: null, retry: false };
  }

  function setPanelVisible(visible) {
    if (!app.ui) return;
    const wasHidden = app.ui.panel.hidden;
    app.ui.panel.hidden = !visible;
    app.ui.widget.classList.toggle('tas-has-panel', visible);
    if (visible && wasHidden) {
      app.ui.panel.classList.remove('tas-enter');
      // Перезапуск анимации появления.
      void app.ui.panel.offsetWidth;
      app.ui.panel.classList.add('tas-enter');
    }
  }

  function renderPanel() {
    if (!app.ui) return;
    const mode = computePanelMode();
    const previous = app.panelMode;
    app.panelMode = mode;

    if (mode === 'hidden') {
      setPanelVisible(false);
      app.ui.captions.hidden = true;
      app.ui.captions.textContent = '';
      app.ui.status.hidden = true;
      return;
    }

    setPanelVisible(true);
    const { captions, status, statusText, spinner, dot, retry, progress, progressBar } = app.ui;

    if (mode === 'captions') {
      captions.hidden = false;
      status.hidden = true;
      progress.hidden = true;
      if (captions.textContent !== app.subtitle.text) captions.textContent = app.subtitle.text;
    } else if (mode === 'preview') {
      captions.hidden = false;
      status.hidden = true;
      progress.hidden = true;
      if (captions.textContent !== PREVIEW_TEXT) captions.textContent = PREVIEW_TEXT;
    } else {
      captions.hidden = true;
      const model = currentStatusModel();
      status.hidden = false;
      status.classList.toggle('is-error', model.kind === 'error');
      spinner.hidden = !(model.kind === 'loading');
      dot.hidden = model.kind === 'loading';
      if (statusText.textContent !== model.text) statusText.textContent = model.text;
      retry.hidden = !model.retry;

      const hasProgress = model.kind === 'loading' && typeof model.progress === 'number' && model.progress > 0;
      progress.hidden = !hasProgress;
      if (hasProgress) progressBar.style.width = `${Math.round(model.progress * 100)}%`;
    }

    if (previous !== mode) layoutWidget();
  }

  function scheduleHide() {
    clearHideTimer();
    if (!app.enabled || !app.ui) return;
    if (app.settingsOpen) return;
    if (app.error) return;
    if (engineLoadingVisible() && !app.subtitle.text) return;

    const delayMs = app.settings.hideDelay * 1000;
    const now = Date.now();
    let deadline = 0;
    if (app.subtitle.text) deadline = app.subtitle.lastChangeAt + delayMs;
    else if (app.statusHint) deadline = app.statusHint.since + delayMs;
    if (!deadline) return;

    const wait = deadline - now;
    if (wait <= 0) {
      onHideDeadline();
      return;
    }
    app.hideTimer = setTimeout(onHideDeadline, Math.min(wait + 20, 0x7fffffff));
  }

  function onHideDeadline() {
    app.hideTimer = 0;
    if (!app.enabled || app.settingsOpen) return;
    // Пока пользователь перетаскивает плашку, не прячем её у него под рукой.
    if (app.drag) {
      app.hideTimer = setTimeout(onHideDeadline, 400);
      return;
    }
    if (app.error) return;
    if (engineLoadingVisible() && !app.subtitle.text) return;

    const delayMs = app.settings.hideDelay * 1000;
    const now = Date.now();

    if (app.subtitle.text) {
      if (now - app.subtitle.lastChangeAt < delayMs) {
        scheduleHide();
        return;
      }
      // Старый текст полностью забываем: при следующей речи виджет появится уже с новым.
      app.subtitle.forgetDisplay();
      app.statusHint = null;
      renderPanel();
      return;
    }
    if (app.statusHint) {
      if (now - app.statusHint.since < delayMs) {
        scheduleHide();
        return;
      }
      app.statusHint = null;
      renderPanel();
    }
  }

  function layoutWidget() {
    if (!app.ui || !app.enabled) return;
    const { layer, widget } = app.ui;
    const lr = layer.getBoundingClientRect();
    if (lr.width < 2 || lr.height < 2) return;
    const wr = widget.getBoundingClientRect();
    const w = wr.width || 44;
    const h = wr.height || 44;

    let cx = app.position.x * lr.width;
    let cy = app.position.y * lr.height;
    const margin = 8;
    if (w + margin * 2 >= lr.width) cx = lr.width / 2;
    else cx = Math.min(lr.width - w / 2 - margin, Math.max(w / 2 + margin, cx));
    if (h + margin * 2 >= lr.height) cy = lr.height / 2;
    else cy = Math.min(lr.height - h / 2 - margin, Math.max(h / 2 + margin, cy));

    widget.style.left = `${Math.round(cx)}px`;
    widget.style.top = `${Math.round(cy)}px`;
  }

  function updateFullscreenHost() {
    if (!app.ui) return;
    const fs = document.fullscreenElement;
    const target = fs && fs.tagName !== 'VIDEO' && fs.tagName !== 'AUDIO' ? fs : document.documentElement;
    if (app.ui.host.parentNode !== target) {
      try { target.appendChild(app.ui.host); } catch (_) { /* ignore */ }
    }
    layoutWidget();
  }

  /* ---------- Drag & drop ---------- */

  function startDrag(e) {
    if (!app.enabled || !app.ui) return;
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest('.tas-settings')) return;
    const dragHandle = t.closest('[data-drag]');
    const panel = t.closest('.tas-panel');
    if (!dragHandle && !panel) return;
    if (t.closest('button:not([data-drag]), input, select, label, textarea, a')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (app.drag) return;

    const widget = app.ui.widget;
    const wr = widget.getBoundingClientRect();
    const centerX = wr.left + wr.width / 2;
    const centerY = wr.top + wr.height / 2;
    app.drag = {
      pointerId: e.pointerId,
      target: t,
      dx: e.clientX - centerX,
      dy: e.clientY - centerY,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
    try { t.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    widget.classList.add('tas-dragging');
    if (panel) panel.classList.add('tas-dragging');
    e.preventDefault();
  }

  function moveDrag(e) {
    const d = app.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    const { layer, widget } = app.ui;
    const lr = layer.getBoundingClientRect();
    if (lr.width < 2 || lr.height < 2) return;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 3) return;
    d.moved = true;

    const wr = widget.getBoundingClientRect();
    const w = wr.width || 44;
    const h = wr.height || 44;
    const margin = 8;
    let cx = e.clientX - lr.left - d.dx;
    let cy = e.clientY - lr.top - d.dy;
    if (w + margin * 2 >= lr.width) cx = lr.width / 2;
    else cx = Math.min(lr.width - w / 2 - margin, Math.max(w / 2 + margin, cx));
    if (h + margin * 2 >= lr.height) cy = lr.height / 2;
    else cy = Math.min(lr.height - h / 2 - margin, Math.max(h / 2 + margin, cy));

    app.position = {
      x: Math.min(1, Math.max(0, cx / lr.width)),
      y: Math.min(1, Math.max(0, cy / lr.height)),
    };
    layoutWidget();
  }

  function endDrag(e) {
    const d = app.drag;
    if (!d) return;
    if (e && e.pointerId !== d.pointerId) return;
    app.drag = null;
    try { if (d.target && d.target.hasPointerCapture && d.target.hasPointerCapture(d.pointerId)) d.target.releasePointerCapture(d.pointerId); } catch (_) { /* ignore */ }
    app.ui.widget.classList.remove('tas-dragging');
    const panel = app.ui.panel;
    panel.classList.remove('tas-dragging');
    if (d.moved) savePosition();
  }

  /* ---------- Настройки: открытие/закрытие ---------- */

  function openSettings() {
    if (!app.enabled || !app.ui) return;
    app.settingsOpen = true;
    clearHideTimer();
    syncControls();
    app.ui.settings.hidden = false;
    renderPanel();
    layoutWidget();
  }

  function closeSettings() {
    if (!app.settingsOpen || !app.ui) return;
    app.settingsOpen = false;
    app.ui.settings.hidden = true;
    // Не оставляем «Слушаю…»/подсказку после закрытия настроек.
    if (!app.subtitle.text && app.statusHint) app.statusHint = null;
    renderPanel();
    layoutWidget();
    scheduleHide();
  }

  function disableSubtitles() {
    try {
      chrome.storage.local.set({ enabled: false });
    } catch (_) {
      setEnabled(false);
    }
  }

  function retryAfterError() {
    const source = app.error && app.error.source;
    const failed = app.failedMedia;
    app.error = null;
    app.failedMedia = null;
    app.subtitle.reset();
    app.statusHint = null;
    clearHideTimer();
    if (source === 'engine') terminateEngine();
    if (!app.enabled) { renderPanel(); return; }
    let media = null;
    if (failed && failed.isConnected && isMediaPlaying(failed)) media = failed;
    else media = findPlayingMedia();
    if (media) {
      if (app.captureMedia !== media) releaseCapture(false);
      app.captureMedia = media;
      app.retryCount = 0;
      if (!engine.worker) ensureEngine();
      startAudioCapture();
    } else {
      renderPanel();
      scheduleHide();
    }
  }

  /* ---------- Слушатели Shadow DOM ---------- */

  function installShadowListeners() {
    const { shadow } = app.ui;

    // События внутри виджета не должны доходить до плеера/страницы.
    const swallow = ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'click', 'dblclick', 'keydown', 'keyup', 'keypress', 'wheel', 'input', 'change', 'select', 'submit'];
    for (const type of swallow) {
      shadow.addEventListener(type, e => e.stopPropagation(), { passive: false });
    }

    shadow.addEventListener('pointerdown', startDrag);
    shadow.addEventListener('pointermove', moveDrag);
    shadow.addEventListener('pointerup', endDrag);
    shadow.addEventListener('pointercancel', endDrag);
    shadow.addEventListener('lostpointercapture', () => { if (app.drag) endDrag(null); });

    shadow.addEventListener('input', e => {
      if (e.target && e.target.closest && e.target.closest('[data-setting]')) onSettingInput(e);
    });
    shadow.addEventListener('change', e => {
      if (e.target === app.ui.languageSelect) {
        setLanguage(e.target.value);
        return;
      }
      if (e.target && e.target.closest && e.target.closest('[data-setting]')) onSettingInput(e);
    });

    shadow.addEventListener('click', e => {
      const btn = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      if (action === 'settings') {
        if (app.settingsOpen) closeSettings(); else openSettings();
      } else if (action === 'close-settings') {
        closeSettings();
      } else if (action === 'close') {
        disableSubtitles();
      } else if (action === 'retry') {
        retryAfterError();
      } else if (action === 'reset-style') {
        resetStyle();
      } else if (action === 'reset-position') {
        resetPosition();
      }
    });

    shadow.addEventListener('keydown', e => {
      if (e.key === 'Escape' && app.settingsOpen) {
        closeSettings();
        e.preventDefault();
      }
    });
  }

  /* ======================================================================
   *  Включение / выключение и инициализация
   * ==================================================================== */

  function setEnabled(enabled) {
    enabled = !!enabled;
    if (app.enabled === enabled) return;
    app.enabled = enabled;

    if (enabled) {
      const ui = buildUI();
      ui.host.style.display = '';
      updateFullscreenHost();
      app.error = null;
      app.failedMedia = null;
      app.languageSwitching = false;
      app.settingsOpen = false;
      ui.settings.hidden = true;
      app.subtitle.reset();
      app.statusHint = { kind: 'hint', text: 'Запустите видео со звуком — субтитры появятся автоматически', since: Date.now() };
      applySettings();
      syncControls();
      renderPanel();
      layoutWidget();
      scheduleHide();
      refreshMedia();
    } else {
      app.captureToken++;
      clearRetryTimer();
      if (app.capture) { app.capture.stop(); app.capture = null; }
      app.captureActive = false;
      app.captureStarting = false;
      app.captureMedia = null;
      app.retryCount = 0;
      terminateEngine();
      clearTimeout(app.refreshTimer);
      app.refreshTimer = 0;
      clearTimeout(app.saveSettingsTimer);
      app.saveSettingsTimer = 0;
      clearHideTimer();
      app.subtitle.reset();
      app.statusHint = null;
      app.error = null;
      app.failedMedia = null;
      app.languageSwitching = false;
      app.settingsOpen = false;
      app.panelMode = 'hidden';
      if (app.drag) endDrag(null);
      if (app.ui) {
        app.ui.settings.hidden = true;
        app.ui.panel.hidden = true;
        app.ui.widget.classList.remove('tas-has-panel');
        app.ui.host.style.display = 'none';
      }
    }
  }

  function installGlobalListeners() {
    const mediaEvents = ['play', 'playing', 'pause', 'ended', 'emptied', 'loadstart', 'seeking', 'seeked', 'volumechange', 'canplay'];
    for (const type of mediaEvents) {
      document.addEventListener(type, onMediaEvent, true);
    }

    document.addEventListener('fullscreenchange', () => updateFullscreenHost());

    // Клик по странице вне виджета закрывает настройки; клик по странице также
    // помогает возобновить AudioContext, если он был приостановлен браузером.
    document.addEventListener('pointerdown', e => {
      if (!app.enabled) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      if (app.settingsOpen && app.ui && !path.includes(app.ui.host)) {
        closeSettings();
      }
      scheduleRefresh(60);
    }, true);

    window.addEventListener('resize', () => layoutWidget());
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => layoutWidget());
    }

    // Раз в секунду проверяем активный медиаэлемент и контекст (SPA-навигация, смена видео).
    setInterval(() => {
      if (!app.enabled) return;
      updateFullscreenHost();
      refreshMedia();
    }, 1000);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.enabled) {
        setEnabled(!!changes.enabled.newValue);
      }
      if (changes.settings) {
        const next = Config.sanitizeSettings(changes.settings.newValue);
        if (JSON.stringify(next) !== JSON.stringify(app.settings)) {
          app.settings = next;
          applySettings();
          syncControls();
          renderPanel();
          layoutWidget();
          scheduleHide();
        }
      }
      if (changes.position) {
        const next = Config.sanitizePosition(changes.position.newValue);
        if (next.x !== app.position.x || next.y !== app.position.y) {
          app.position = next;
          layoutWidget();
        }
      }
      if (changes.language) {
        const next = String(changes.language.newValue || '');
        if (next !== app.language && LANGUAGES.some(l => l.code === next)) {
          setLanguage(next);
        }
      }
    });
  }

  async function init() {
    buildUI();
    installGlobalListeners();
    let data = {};
    try {
      data = await chrome.storage.local.get({
        enabled: false,
        settings: Config.DEFAULT_SETTINGS,
        position: Config.DEFAULT_POSITION,
        language: BUILD.defaultLanguage,
      });
    } catch (_) {
      // Контекст расширения недоступен (например, расширение обновили) — работаем с настройками по умолчанию.
    }
    app.settings = Config.sanitizeSettings(data.settings);
    app.position = Config.sanitizePosition(data.position);
    app.language = LANGUAGES.some(l => l.code === data.language) ? data.language : BUILD.defaultLanguage;
    applySettings();
    syncControls();
    layoutWidget();
    if (data.enabled) setEnabled(true);
  }

  init().catch(err => console.warn('TinyASR init:', err));
})();
