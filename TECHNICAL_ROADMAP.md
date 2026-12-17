# Technical Roadmap

> Актуальный план разработки Art Content Planner. Обновлять после каждого завершённого этапа. Не переписывать историю выполненных работ: менять статусы и добавлять новые пункты, сохраняя журнал.

## Текущее состояние

- Рабочая ветка: `chore/architecture-audit-baseline`; `main` не изменялась.
- База: `main` SHA `5c2016da5e16673ffa17bab173dbf7717a49daa6`.
- До текущего этапа: аудит архитектуры и исправление Settings import preview выполнены.
- `TECHNICAL_ROADMAP.md` создан и ведётся по этапам.
- MCP backend, Bearer-токены, базовые tools и экран управления подключениями добавлены в ветку; миграция и production deploy ещё не выполнены. Поддержаны публичные HTTPS image URLs, но не бинарная загрузка из чата.
- Gemini CLI и Claude Code имеют документированные команды подключения. Manus официально поддерживает custom remote MCP по URL; проверка Bearer header и реального подключения ещё впереди. ChatGPT Free не поддерживает добавление собственного удалённого MCP-сервера.
- Текущий backend: Cloudflare Worker + D1; аккаунтная авторизация — HttpOnly session cookie; данные приложения хранятся одним snapshot в D1.
- GitHub Actions: `npm test` и `npm run build` прошли успешно на текущем source snapshot (HEAD `3fe48a36144b3f2e005732821e2166143b427006`).
- Vercel Preview deployment для ветки завершился успешно. Это preview, не production.
- Cloudflare Worker не развёрнут; D1 migration `0002_mcp_tokens.sql` ещё не применена.

## Цель

Пользователь работает с приложением напрямую или через AI-агента. В чате можно подготовить текст и визуал, затем командой отправить материал в Art Content Planner: создать черновик, сохранить идею, назначить дату в календаре, обновить пост и получить подтверждение с ID/ссылкой.

## План разработки

### P0 — MCP transport и security
- [x] Один удалённый endpoint `POST /mcp`, транспорт MCP Streamable HTTP (stateless JSON response).
- [x] Не использовать пароль и session cookie приложения для внешних клиентов.
- [x] Персональные отзываемые Bearer credentials; в D1 хранится SHA-256 hash, секрет показывается один раз.
- [x] На каждый запрос определять владельца credential и ограничивать доступ только его данными.
- [x] Проверять Origin (если передан), размер тела, JSON-RPC, методы и входные схемы; версия MCP согласуется при initialize. Требуется runtime-аудит.
- [ ] Добавить D1 migration, rate limiting/защиту от перебора и тесты изоляции пользователей.
- [ ] Реализовать OAuth 2.1 / MCP authorization discovery для ChatGPT; текущая авторизация через Bearer token предназначена для Claude Code и Gemini CLI.

### P1 — инструменты планнера
- [x] Read: обзор, список постов с фильтрами по дате/статусу/платформе, список идей. Календарь использует те же записи постов.
- [x] Write: создать/обновить пост, сохранить идею, назначить/перенести дату и время, изменить статус.
- [x] Возвращать ID созданной/обновлённой записи и revision snapshot.
- [x] Записывать изменения в существующий snapshot через compare-and-swap; при конфликте не перезаписывать чужую revision.
- [ ] Не предоставлять удаление данных в MVP.

### P2 — изображения и вложения
- [x] Добавить поддержку до трёх публичных HTTPS image URLs у постов и идей через MCP; отображать URL-превью в редакторе поста.
- [ ] Реализовать безопасную передачу бинарных данных из AI-клиента (или управляемую временную загрузку) без публичного URL.
- [x] Использовать существующий snapshot и поля `Idea.images` / `Post.mediaUrls`; отдельное хранилище не создано.
- [ ] Проверить end-to-end: изображение из чата действительно появляется в карточке поста.

### P3 — AI-клиенты и Settings
- [x] Gemini CLI: Streamable HTTP и Bearer; команда подключения добавлена в Settings и MCP_CONNECTOR.md.
- [x] Claude Code: remote HTTP MCP и Bearer header подтверждены официальной документацией; команда добавлена в Settings и MCP_CONNECTOR.md.
- [ ] Проверить реальное подключение Gemini CLI и Claude Code в CLI пользователя.\n- [ ] Manus: проверить конфигурацию custom remote MCP URL + Authorization Bearer header; выполнить tools/list, read и write smoke tests.
- [ ] ChatGPT: OAuth 2.1 и custom MCP connection; Free plan не поддерживает custom remote MCP connection по текущей справке OpenAI.
- [x] Settings: endpoint, создание/отзыв credentials, инструкции подключения, статус последнего доступа.
- [ ] Проверить отдельно каждый клиент; не заявлять совместимость до реального теста.

### P4 — сценарии использования
- [x] «Отправь в планнер» — create_post создаёт черновик.
- [x] «Добавь в календарь» — create_post/update_post с датой и временем создаёт/обновляет календарную запись.
- [x] «Сохрани как идею» — create_idea добавляет запись в Idea Bank.
- [x] «Прикрепи изображение» — сохранить публичные HTTPS-ссылки в `mediaUrls` поста.
- [ ] Передавать бинарное изображение напрямую из чата, без предварительного публичного URL.
- [ ] Перед изменением существующей записи возвращать данные для проверки; destructive actions исключены из MVP.

### P5 — качество и выпуск
- [ ] Добавить `tsc --noEmit` и обязательный CI gate.
- [ ] Тесты Worker/D1, MCP protocol/auth/tools, React Settings, multi-device.
- [ ] Выполнить `npm test`, typecheck, `npm run build` и исправить ошибки.
- [ ] Проверить production deployment и end-to-end каждого клиента.
- [ ] Создать PR; не менять `main` напрямую.

## Текущий этап

**P0/P1 — базовый MCP сервер и инструменты реализованы в коде, но не проверены в runtime и не развернуты.** Следующий шаг — проверить CI, исправить ошибки, применить D1 migration и развернуть Worker. Затем реализовать OAuth для ChatGPT (если доступен подходящий тариф), безопасную передачу изображений и end-to-end проверки клиентов.

## Совместимость клиентов: подтверждённые ограничения

- **Gemini CLI:** официальная документация подтверждает Streamable HTTP и custom HTTP headers, включая Bearer token. Это подходящий первый клиент.
- **ChatGPT:** custom MCP connection поддерживает Streamable HTTP и OAuth; актуальная справка указывает доступность custom MCP connections на Business и Enterprise/Edu. На текущем Free аккаунте пользователя подключение может быть недоступно — не обещать, пока это не проверено в интерфейсе.
- **Claude Code:** поддержка удалённого HTTP MCP и Bearer header подтверждена официальной документацией; реальное подключение пользователя ещё требует проверки.\n- **Manus:** официальная документация подтверждает custom remote MCP server по URL и импорт JSON-конфигурации. Наш Streamable HTTP endpoint подходит по транспортному типу. Однако публичная инструкция Manus не уточняет настройку произвольного HTTP Authorization header; Bearer auth handshake и фактический вызов tools необходимо проверить. До этого Manus считается transport-compatible, но не end-to-end verified.
- Единый сервер может обслуживать клиентов по одному MCP endpoint; различаться может способ настройки auth на стороне клиента.
- Instagram auto-publishing не входит в MVP. MCP сначала управляет контентом внутри планнера.

## Правила для любого агента

### Разрешено
- Работать только в текущей согласованной ветке `chore/architecture-audit-baseline`.
- До изменения читать актуальные файлы и проверять HEAD ветки.
- Добавлять небольшие модули и тесты; переиспользовать существующие типы, D1, API и sync.
- Обновлять этот roadmap и `ARCHITECTURE.md` после архитектурных изменений.
- Делать последовательные коммиты с конкретными сообщениями.

### Запрещено
- Изменять `main`; делать force-push, reset или destructive migration.
- Добавлять обязательные платные API/сервисы или скрытые подписки.
- Хранить пароль, открытые токены и секреты в коде, логах или Git.
- Обходить auth, изоляцию аккаунтов, валидацию и защиту от потери данных.
- Создавать второй источник истины или дублировать бизнес-логику.
- Создавать файлы длинее 1 500 строк; выполнять необоснованный рефакторинг.
- Заявлять о тестах, сборке, деплое или интеграции без фактической проверки.

### Конфликты Git — обязательное правило
При конфликте содержимого файла выбирать **только новую версию**. Не оставлять обе версии, не объединять старую с новой и не восстанавливать старый вариант. Проверить итоговый файл и тесты. Если невозможно достоверно определить новую версию — остановиться и запросить уточнение.

## Архитектурные ограничения

- Frontend: React + TypeScript + Vite; hosting: Vercel.
- Backend: Cloudflare Worker; database: Cloudflare D1.
- Пользовательские данные: локальный snapshot + серверный snapshot/revision.
- MCP работает поверх существующего аккаунта и данных; отдельную базу контента не создавать.
- Исходные файлы должны оставаться менее 1 500 строк.
- Основной транспорт: MCP Streamable HTTP. Ориентир спецификации: https://modelcontextprotocol.io/specification/2025-11-25/basic/transports
- Gemini CLI: https://google-gemini.github.io/gemini-cli/docs/tools/mcp-server.html
- ChatGPT custom MCP: https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt
- ChatGPT MCP authorization: https://developers.openai.com/plugins/build/auth

## Журнал

- 2026-12-17 — roadmap создан; до создания файл отсутствовал.
- 2026-12-17 — проверены Worker, D1 schema, Settings и snapshot-модель.
- 2026-12-17 — добавлены `worker/mcp.ts`, D1 migration `0002_mcp_tokens.sql`, token-management API, Settings UI и tools для чтения/создания/обновления постов и идей. Добавлен `scripts/test-mcp.mjs` в `npm test`.
- 2026-12-17 — добавлен `MCP_CONNECTOR.md` с настройкой Gemini CLI и Claude Code. MCP regression tests, `npm test` и `npm run build` прошли успешно в GitHub Actions. Vercel Preview deployment успешен. Production migration/deploy и реальное подключение клиентов пока не подтверждены.
- 2026-12-17 — выяснено по актуальной справке OpenAI: custom MCP connection доступен Business и Enterprise/Edu, но не Free. OAuth остаётся отдельной задачей; на Free аккаунте пользователя прямое подключение ChatGPT недоступно.

- 2026-12-17 — проверена официальная документация Manus: custom remote MCP server можно добавить по URL или импортировать JSON-конфигурацию. В `MCP_CONNECTOR.md` добавлены шаги подключения и явно отмечено, что настройка Bearer header и end-to-end тест остаются непроверенными.\n- 2026-12-17 — CI прошёл на HEAD `3fe48a36144b3f2e005732821e2166143b427006`: тесты данных, sync, MCP auth/tools/rate-limit/media URL и frontend build успешны. Vercel Preview deployment завершён. Worker production deploy и D1 migration не выполнялись.
