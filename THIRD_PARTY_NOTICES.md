# Сторонние компоненты

## tinyasr

- Репозиторий: https://github.com/dkaraush/tinyasr
- Живое демо: https://dkaraush.github.io/tinyasr/web/
- Использованный коммит: `39021c5372df3d311c9968583c60331e03ab097b` (2026-12-23)
- Лицензия: GNU General Public License v3.0 (полный текст — в файле [LICENSE](LICENSE); файл совпадает с `LICENSE` репозитория tinyasr)

Из репозитория tinyasr без изменений скопированы следующие файлы:

| Файл в проекте | Источник в tinyasr | Назначение |
|---|---|---|
| `assets/tinyasr-relaxed.wasm` | `web/tinyasr-relaxed.wasm` | WebAssembly-сборка с Relaxed SIMD; при сборке расширения попадает в `assets/tinyasr-relaxed.wasm` |
| `assets/tinyasr.wasm` | `web/tinyasr.wasm` | WebAssembly-сборка с SIMD128 (fallback); при сборке попадает в `assets/tinyasr.wasm` |
| `assets/silero_vad.onnx.gz` | `models/silero_vad.onnx.gz` | Silero VAD v5/v6 для детекции речи; при сборке попадает в `assets/silero_vad.onnx.gz` |
| `models/<модель>.tzf.gz` (кэш, не коммитится) | `models/<модель>.tzf.gz` | Модели распознавания tinyasr; выбранные скриптами `scripts/build-*.mjs` копируются в `assets/models/` собранного расширения |

`scripts/lib/catalog.mjs` содержит каталог моделей и языков tinyasr (38 моделей, включая `en-fa.tzf.gz`, присутствующую в `models/` репозитория, но не выведенную в списке демо-страницы). Скрипты сборки скачивают недостающие модели из `https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/`.

Исходный код движка и модели распространяются автором tinyasr под GPLv3; расширение использует их как отдельные компоненты и также распространяется под GPLv3. Гарантии отсутствуют, см. LICENSE.

## Тестовые материалы

- `test/assets/sample-ru.mp4` — синтезированная русская речь (Windows SAPI, голос Microsoft Irina) с тестовым видео-паттерном, собранная через FFmpeg. Не содержит записей третьих лиц и используется только для локальной проверки.
- `docs/screenshot-*.png` — скриншоты тестовой страницы расширения.
