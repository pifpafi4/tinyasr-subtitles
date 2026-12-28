/* Состояние субтитров: превращает поток событий tinyasr (partial / commit / replace)
 * в одну актуальную плашку. Старые предложения и лишние слова отбрасываются,
 * новая (самая свежая) часть текста всегда остаётся видимой. */
(function (root) {
  'use strict';

  const MAX_COMMITTED_WORDS = 160;

  function normalizeWord(w) {
    if (!w || typeof w.text !== 'string') return null;
    const text = w.text;
    if (!text) return null;
    if (text === '\n' || text === '\n\n') return { text: ' ', newline: true, join: false };
    return { text, join: !!w.join, newline: false };
  }

  function normalizeWords(words) {
    if (!Array.isArray(words)) return [];
    const out = [];
    for (const w of words) {
      const n = normalizeWord(w);
      if (n) out.push(n);
    }
    // Пробелы-разделители в конце/начале ничего не добавляют к тексту.
    while (out.length && out[out.length - 1].newline) out.pop();
    while (out.length && out[0].newline) out.shift();
    return out;
  }

  /** Склеивает слова с учётом флага join (без пробела перед словом). */
  function wordsToText(words) {
    let out = '';
    let prevWasWord = false;
    for (const w of words) {
      if (w.newline) {
        if (out && !out.endsWith(' ')) out += ' ';
        prevWasWord = false;
        continue;
      }
      if (out && prevWasWord && !w.join) out += ' ';
      out += w.text;
      prevWasWord = true;
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  /** Похоже ли слово на конец предложения (., !, ?, … с возможной закрывающей кавычкой/скобкой). */
  function isSentenceEnd(text) {
    const t = String(text || '').trim();
    if (!t) return false;
    if (/[!?…]["»”')\]]*$/.test(t)) return true;
    if (!/\.+["»”')\]]*$/.test(t)) return false;
    const core = t.replace(/["»”')\]]+$/, '');
    // Инициалы и частые сокращения не считаем концом предложения.
    if (/^[A-Za-zА-Яа-яЁё]\.$/.test(core)) return false;
    if (/\p{L}\.\p{L}/u.test(core)) return false;
    if (/^(?:т|д|г|ул|пер|им|см|ср|гг|в|вв|н|э|стр|рис|др|пр|руб|коп)\.$/iu.test(core)) return false;
    return true;
  }

  function charBudget(maxChars) {
    const n = Number(maxChars);
    return Number.isFinite(n) && n > 0 ? Math.max(8, Math.floor(n)) : 160;
  }

  /** Делит поток слов на предложения (по знакам конца предложения и переносам). */
  function splitSentences(all) {
    const groups = [];
    let cur = [];
    let curStart = 0;
    for (let i = 0; i < all.length; i++) {
      const w = all[i];
      if (w.newline) {
        if (cur.length) {
          groups.push({ start: curStart, words: cur });
          cur = [];
        }
        continue;
      }
      if (!cur.length) curStart = i;
      cur.push(w);
      if (isSentenceEnd(w.text)) {
        groups.push({ start: curStart, words: cur });
        cur = [];
      }
    }
    if (cur.length) groups.push({ start: curStart, words: cur });
    return groups;
  }

  class SubtitleState {
    constructor() {
      this.committed = [];
      this.open = [];
      this.tail = [];
      this.text = '';
      this.lastChangeAt = 0;
    }

    _allWords() {
      return this.committed.concat(this.open, this.tail);
    }

    /**
     * Возвращает «бегущее» окно субтитров на maxLines строк:
     *  - текущее (самое свежее) предложение занимает столько строк, сколько ему нужно
     *    (до maxLines), и обрезается только если не помещается целиком;
     *  - оставшиеся строки заполняются предыдущими предложениями (целиком или
     *    хвостом), поэтому при быстрой речи прошлая фраза не пропадает мгновенно,
     *    а вытесняется по мере заполнения окна;
     *  - строки разделяются "\n", чтобы две строки действительно были двумя строками.
     *
     * opts: { charsPerLine, maxLines, maxChars, lineWidth, measureWidth }.
     * Если передан measureWidth(text) (ширина текста в px) и lineWidth (ширина
     * строки в px), раскладка считается по реальным метрикам шрифта; иначе —
     * по символам. Если задан только maxChars, считается одна строка
     * (maxLines = 1) — удобно для простых проверок.
     */
    getDisplay(opts) {
      const o = opts || {};
      const maxLines = Math.max(1, Math.min(6, Math.round(Number(o.maxLines) || 1)));
      const totalBudget = charBudget(o.maxChars);
      const hasMeasure = typeof o.measureWidth === 'function' && Number(o.lineWidth) > 0;
      // 3% запаса на перенос по словам и обводку, чтобы реальных строк было не больше maxLines.
      const capacity = hasMeasure
        ? Math.max(40, Number(o.lineWidth) * 0.97)
        : (Number(o.charsPerLine) > 0 ? Math.max(6, Math.floor(Number(o.charsPerLine))) : Math.max(8, Math.floor(totalBudget / maxLines)));
      const widthOf = hasMeasure ? (text => o.measureWidth(text)) : (text => text.length);

      const all = this._allWords();
      if (!all.length) return { text: '', words: [], lines: [], truncated: false, start: 0 };
      const groups = splitSentences(all);
      if (!groups.length) return { text: '', words: [], lines: [], truncated: false, start: 0 };

      // 1. Самое свежее предложение: обрезаем только если не влезает в отведённые строки.
      const last = groups[groups.length - 1];
      const newestBudget = capacity * maxLines;
      let newestWords = last.words;
      let newestStart = last.start;
      let newestText = wordsToText(newestWords);
      if (widthOf(newestText) > newestBudget) {
        for (let t = 1; t < last.words.length; t++) {
          const cand = wordsToText(last.words.slice(t));
          if (widthOf(cand) <= newestBudget || t === last.words.length - 1) {
            newestWords = last.words.slice(t);
            newestStart = last.start + t;
            newestText = cand;
            break;
          }
        }
      }

      const lines = [{ start: newestStart, words: newestWords, text: newestText }];
      let remaining = maxLines - Math.max(1, Math.ceil(widthOf(newestText) / capacity));

      // 2. Заполняем оставшиеся строки предыдущими предложениями (от свежих к старым).
      for (let gi = groups.length - 2; gi >= 0 && remaining > 0; gi--) {
        const g = groups[gi];
        const allowance = remaining * capacity;
        const fullText = wordsToText(g.words);
        if (widthOf(fullText) <= allowance) {
          const used = Math.max(1, Math.ceil(widthOf(fullText) / capacity));
          lines.unshift({ start: g.start, words: g.words, text: fullText });
          remaining -= used;
          continue;
        }
        // Целиком не влезает — берём самый длинный хвост, который помещается.
        let tailIdx = -1;
        let tailText = '';
        for (let t = 1; t < g.words.length; t++) {
          const cand = wordsToText(g.words.slice(t));
          if (widthOf(cand) <= allowance) {
            tailIdx = t;
            tailText = cand;
            break;
          }
        }
        if (tailIdx < 0) break;
        const used = Math.max(1, Math.ceil(widthOf(tailText) / capacity));
        lines.unshift({ start: g.start + tailIdx, words: g.words.slice(tailIdx), text: tailText });
        remaining -= used;
      }

      const nonEmpty = lines.filter(l => l.text);
      if (!nonEmpty.length) return { text: '', words: [], lines: [], truncated: false, start: all.length };
      const text = nonEmpty.map(l => l.text).join('\n');
      const start = nonEmpty[0].start;
      return { text, words: all.slice(start), lines: nonEmpty, truncated: start > 0, start };
    }

    /**
     * Применяет события tinyasr. changed=true только если изменился видимый текст:
     * именно по нему UI понимает, что пришёл новый текст и нужно продлить показ.
     */
    applyEvents(events, now, opts) {
      const before = this.getDisplay(opts).text;
      const list = Array.isArray(events) ? events : (events ? [events] : []);

      for (const e of list) {
        if (!e || typeof e !== 'object') continue;
        if (e.type === 'commit') {
          const ws = normalizeWords(e.words);
          if (ws.length) {
            this.committed.push(...ws);
            this.open = [];
            this.tail = [];
          }
        } else if (e.type === 'replace') {
          this.committed = normalizeWords(e.words);
          this.open = [];
          this.tail = [];
        } else if (e.type === 'partial') {
          const open = normalizeWords(e.open);
          const tail = normalizeWords(e.tail);
          // tinyasr иногда присылает пустой partial между словами / на границе
          // передекодирования. Не очищаем из-за него экран: иначе субтитры
          // мигают и виджет преждевременно исчезает. Текст уйдёт по таймеру
          // тишины или сменится следующим непустым partial/commit.
          if (open.length || tail.length) {
            this.open = open;
            this.tail = tail;
          }
        }
        // eou не меняет текст
      }

      if (this.committed.length > MAX_COMMITTED_WORDS) {
        this.committed = this.committed.slice(-MAX_COMMITTED_WORDS);
      }

      const after = this.getDisplay(opts).text;
      const changed = after !== before;
      if (changed) {
        this.lastChangeAt = Number.isFinite(now) ? now : Date.now();
      }
      this.text = after;
      return { changed, text: after, before };
    }

    /** Пересчитать видимый текст после смены настроек, не сбрасывая таймер скрытия. */
    refresh(opts) {
      this.text = this.getDisplay(opts).text;
      return this.text;
    }

    /** Полная очистка (пауза, перемотка, смена видео). */
    reset() {
      this.committed = [];
      this.open = [];
      this.tail = [];
      this.text = '';
      this.lastChangeAt = 0;
    }

    /** Забыть показанный текст, не трогая распознавание (вызывается после авто-скрытия). */
    forgetDisplay() {
      this.reset();
    }
  }

  const api = { SubtitleState, wordsToText, isSentenceEnd, normalizeWords };
  root.TinyASRSubtitles = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
