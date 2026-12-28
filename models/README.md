# Кэш моделей tinyasr

В этой папке скрипты сборки (`scripts/build-*.mjs`) хранят скачанные модели `*.tzf.gz`
из репозитория [dkaraush/tinyasr](https://github.com/dkaraush/tinyasr).

- Сами модели (`*.gz`, `*.tzf`) **не коммитятся** в git — они исключены в `.gitignore`.
- При сборке недостающий файл автоматически скачивается из
  `https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/<имя>.tzf.gz`.
- Если модели уже есть локально (например, вы клонировали tinyasr), передайте папку:

  ```bash
  node scripts/build-one.mjs fr-de --lang de --models-dir ../tinyasr/models
  ```

- Посмотреть все доступные модели и языки:

  ```bash
  node scripts/build-one.mjs --list
  ```

Подробная инструкция по сборке — в [scripts/README.md](../scripts/README.md).
