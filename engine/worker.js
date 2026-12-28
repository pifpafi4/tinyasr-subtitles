/* Worker распознавания tinyasr (WebAssembly, один поток).
 * Загружает WASM и Silero VAD, затем модель выбранного языка (URL и язык
 * приходят из content script согласно lib/build-config.js). Поддерживает
 * переключение языка на лету: старая модель освобождается, новая загружается
 * из ресурсов расширения, сессия пересоздаётся.
 * Аудио никуда не отправляется: всё считается локально в этом worker. */
'use strict';

const BEAM = 1; // жадный поиск: минимальная задержка для живых субтитров

let x = null;          // exports wasm
let M = 0;             // tinyasr_models* активной модели
let S = 0;             // tinyasr_session*
let vadBytes = null;   // распакованный silero_vad.onnx (для повторной загрузки моделей)
let initPromise = null;
let activeLang = 'ru';
let activeModel = '';
let contextInfo = { title: '', description: '', caption: '' };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function mem() {
  return new Uint8Array(x.memory.buffer);
}

function str(p) {
  if (!p) return '';
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return decoder.decode(m.slice(p, e));
}

function putBytes(bytes) {
  const p = x.tinyasr_alloc(bytes.length);
  if (!p) throw new Error('Недостаточно памяти WebAssembly');
  mem().set(bytes, p);
  return [p, bytes.length];
}

function cstr(s) {
  return putBytes(encoder.encode(String(s == null ? '' : s) + '\0'));
}

function free(pair) {
  if (pair && pair[0]) x.tinyasr_dealloc(pair[0], pair[1]);
}

function withPcm(samples, fn) {
  const p = x.tinyasr_alloc(samples.length * 4);
  if (!p) throw new Error('Недостаточно памяти WebAssembly для аудио');
  // Вид создаём после alloc: память может вырасти, и старый ArrayBuffer станет недоступен.
  new Float32Array(x.memory.buffer, p, samples.length).set(samples);
  try {
    return fn(p);
  } finally {
    x.tinyasr_dealloc(p, samples.length * 4);
  }
}

async function gunzipMaybe(buffer) {
  const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buffer;
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function fetchBuffer(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Не удалось загрузить ${url}: ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !onProgress) return res.arrayBuffer();

  const reader = res.body.getReader();
  const parts = [];
  let loaded = 0;
  let lastReport = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    const now = performance.now();
    if (now - lastReport > 80) {
      lastReport = now;
      onProgress(loaded, total);
    }
  }
  onProgress(loaded, total || loaded);
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const part of parts) {
    out.set(part, off);
    off += part.length;
  }
  return out.buffer;
}

function applyContext() {
  if (!S || !x || !x.tinyasr_session_set_context) return;
  let t = null, d = null, c = null;
  try {
    t = cstr((contextInfo.title || '').slice(0, 240));
    d = cstr((contextInfo.description || '').slice(0, 400));
    c = cstr((contextInfo.caption || '').slice(0, 240));
    x.tinyasr_session_set_context(S, t[0], d[0], c[0], 1.5);
  } catch (_) {
    // Контекст — необязательная подсказка, ошибку игнорируем.
  } finally {
    free(t); free(d); free(c);
  }
}

function freeSession() {
  if (S && x) {
    try { x.tinyasr_session_free(S); } catch (_) { /* ignore */ }
  }
  S = 0;
}

function startSession(lang) {
  freeSession();
  const langPair = cstr(lang);
  const err = x.tinyasr_alloc(512);
  if (!err) { free(langPair); throw new Error('Недостаточно памяти WebAssembly'); }
  mem()[err] = 0;
  let session = 0;
  let message = '';
  try {
    session = x.tinyasr_session_new(M, langPair[0], x.tinyasr_clock(), BEAM, 0, err, 512);
    message = str(err);
  } finally {
    free(langPair);
    x.tinyasr_dealloc(err, 512);
  }
  if (!session) throw new Error(message || 'Не удалось создать сессию распознавания');
  S = session;
  activeLang = lang;
  applyContext();
}

/** Базовый движок: WASM + VAD (один раз на worker). */
async function initBase(urls) {
  if (x && vadBytes) return;
  postMessage({ type: 'status', stage: 'wasm', text: 'Загрузка движка tinyasr…' });

  let wasmBuf = null;
  try {
    wasmBuf = await fetchBuffer(urls.wasmRelaxed);
  } catch (_) {
    wasmBuf = null;
  }
  if (!wasmBuf || !WebAssembly.validate(wasmBuf)) {
    wasmBuf = await fetchBuffer(urls.wasm);
  }
  if (!WebAssembly.validate(wasmBuf)) throw new Error('Браузер не поддерживает WebAssembly');

  const vadGz = await fetchBuffer(urls.vad);
  postMessage({ type: 'status', stage: 'unpack', text: 'Подготовка движка…' });
  const vad = await gunzipMaybe(vadGz);
  vadBytes = new Uint8Array(vad);

  const ex = new WebAssembly.Instance(new WebAssembly.Module(wasmBuf), {
    env: { now: () => performance.now() / 1000 },
  }).exports;
  x = ex;
}

/**
 * Загрузка модели и создание сессии для языка.
 * Если запрошена та же модель (например, переключение ru → en внутри en-ru-uk),
 * повторно скачивать и загружать .tzf не нужно — только пересоздаём сессию.
 */
async function loadModel({ modelUrl, lang, modelId }) {
  if (!x) throw new Error('Движок ещё не инициализирован');
  if (!modelUrl) throw new Error('Не указан файл модели для выбранного языка');
  if (!lang) throw new Error('Не указан язык распознавания');

  const sameModel = !!(M && modelId && activeModel === modelId);
  freeSession();

  if (!sameModel) {
    if (M) {
      try { x.tinyasr_free(M); } catch (_) { /* ignore */ }
      M = 0;
      activeModel = '';
    }
    postMessage({ type: 'status', stage: 'model', text: 'Загрузка модели…' });
    const modelGz = await fetchBuffer(modelUrl, (loaded, total) => {
      postMessage({ type: 'download', stage: 'model', loaded, total: total || 30000000 });
    });

    postMessage({ type: 'status', stage: 'unpack', text: 'Распаковка модели…' });
    const model = await gunzipMaybe(modelGz);

    postMessage({ type: 'status', stage: 'init', text: 'Инициализация модели…' });
    const a = putBytes(new Uint8Array(model));
    const v = putBytes(vadBytes);
    const err = x.tinyasr_alloc(512);
    if (!err) { free(a); free(v); throw new Error('Недостаточно памяти WebAssembly'); }
    mem()[err] = 0;
    let m = 0;
    let message = '';
    try {
      m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 512);
      message = str(err);
    } finally {
      free(a);
      free(v);
      x.tinyasr_dealloc(err, 512);
    }
    if (!m) throw new Error(message || 'tinyasr не смог загрузить модель');
    M = m;
    activeModel = modelId || modelUrl;
  }

  startSession(lang);
}

function handleAudio(samples) {
  if (!x || !S || !samples || !samples.length) return;
  const jsonPtr = withPcm(samples, p => x.tinyasr_session_push(S, p, samples.length));
  if (!jsonPtr) return;
  const raw = str(jsonPtr);
  if (!raw) return;
  let events;
  try { events = JSON.parse(raw); } catch (_) { return; }
  if (Array.isArray(events) && events.length) {
    postMessage({ type: 'events', events });
  }
}

async function handleMessage(msg) {
  if (msg.type === 'init') {
    if (x && M) {
      postMessage({ type: 'ready', lang: activeLang, model: activeModel });
      return;
    }
    if (!initPromise) {
      initPromise = (async () => {
        await initBase(msg.urls);
        await loadModel({ modelUrl: msg.modelUrl, lang: msg.lang || 'ru', modelId: msg.modelId });
        postMessage({ type: 'ready', lang: activeLang, model: activeModel });
      })().catch(err => {
        initPromise = null;
        throw err;
      });
    }
    await initPromise;
    return;
  }

  if (msg.type === 'set-language') {
    await loadModel({ modelUrl: msg.modelUrl, lang: msg.lang, modelId: msg.modelId });
    postMessage({ type: 'language-ready', id: msg.id, lang: activeLang, model: activeModel });
    return;
  }

  if (msg.type === 'audio') {
    handleAudio(msg.samples);
  } else if (msg.type === 'reset') {
    if (x && M) {
      startSession(activeLang);
      postMessage({ type: 'reset-ok', id: msg.id });
    }
  } else if (msg.type === 'context') {
    contextInfo = {
      title: String(msg.title || ''),
      description: String(msg.description || ''),
      caption: String(msg.caption || ''),
    };
    applyContext();
  } else if (msg.type === 'stop') {
    freeSession();
  }
}

// Сообщения обрабатываются строго по очереди: init → set-language → audio → reset...
let queue = Promise.resolve();
onmessage = ev => {
  const msg = ev.data || {};
  queue = queue.then(() => handleMessage(msg)).catch(err => {
    postMessage({ type: 'error', message: String((err && err.message) || err), forType: msg.type, id: msg.id });
  });
};
