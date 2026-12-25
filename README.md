# Nexus Ops

**English** · [Русский](#русский)

Nexus Ops is a fullstack service health and incident tracking app built as a small monorepo. The backend runs on Node's built-in `node:http` module and streams updates over Server-Sent Events (SSE). The frontend is a React 19 + TypeScript dashboard that connects to the live stream and falls back to an interactive local simulation when the API is offline.

## Architecture

```text
+-----------------------------------+          REST (JSON)          +--------------------------------+
|  apps/web (React 19 + Vite)       | ----------------------------> |  apps/api (node:http, TS)      |
|  - KPI summary bar                | <---------------------------- |  - Validation & CORS           |
|  - Service grid + SVG sparklines  |     SSE (/api/stream)         |  - HTTP probe (AbortController)|
|  - Incident timeline + EN/RU UI   |     snapshot / update         |  - OpsStore (memory + JSON)    |
|  - Local Demo Mode fallback       |                               |                                |
+-----------------------------------+                               +---------------+----------------+
                 |                                                                  |
                 +-------------------- shared types --------------------------------+
                                packages/shared/src/types.ts
                                                                                    v
                                                                      DATA_FILE (optional JSON)
```

- `packages/shared/src/types.ts` holds the API and UI contracts so both apps share one schema.
- `apps/api` runs directly on Node 22.6+ / 24+ using native TypeScript type-stripping, with no build step or third-party runtime dependencies.
- `apps/web` displays live latency sparklines, status filters, manual probes, service add/remove forms, and incident acknowledge/resolve actions.

## API routes

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Process uptime, active SSE client count, and registered service count |
| `GET` | `/api/snapshot` | Full services list, incidents, and aggregate metrics |
| `GET` | `/api/services` | List services, with optional `?status=operational\|degraded\|outage` |
| `POST` | `/api/services` | Register a service (`name`, `endpoint`, optional `region`, `probeUrl`, `description`) |
| `POST` | `/api/services/:id/check` | Run an HTTP probe (when `probeUrl` is set) or simulated tick, then broadcast |
| `DELETE` | `/api/services/:id` | Remove a service and resolve any open incidents attached to it |
| `GET` | `/api/incidents` | List incidents, with optional `?status=open\|acknowledged\|resolved` |
| `POST` | `/api/incidents` | Create an incident for an existing `serviceId` |
| `PATCH` | `/api/incidents/:id` | Update `status`, `summary`, or `owner`; manages `acknowledgedAt` and `resolvedAt` |
| `GET` | `/api/stream` | SSE stream sending an initial `snapshot`, live `update` events, and heartbeats |

## Quickstart

Requires Node 22+ (Node 24 recommended for native TypeScript execution in `apps/api`).

Start the API:

```bash
node apps/api/src/server.ts
```

Optional environment variables:

- `PORT` (default `4000`)
- `HOST` (default `0.0.0.0`)
- `CORS_ORIGIN` (default `*`)
- `DATA_FILE` (path to a JSON file for persistence across restarts)
- `TICK_INTERVAL_MS` (default `4000`, set `0` to disable background simulation ticks)

In a second terminal, install web dependencies and start Vite:

```bash
cd apps/web
npm install
npm run dev
```

Open `http://localhost:5173`. If you want to point the dashboard at a different API host, set `VITE_API_URL` before running `dev` or `build`. If the API is not running, the UI switches to Local Demo Mode so every control still works.

## Docker Compose

Build and start both containers:

```bash
docker compose up --build
```

The API listens on `http://localhost:4000` with persisted data stored in the `nexus_ops_data` Docker volume. The web dashboard is served by nginx on `http://localhost:8080`.

## Tests and build

Run the API integration tests (`node:test` and `node:assert/strict`):

```bash
node --test apps/api/tests/api.test.ts
```

The suite covers `/health`, `/api/snapshot`, CORS preflight, service CRUD and validation, a real HTTP probe against a local test server, malformed JSON handling, the full incident lifecycle, SSE headers and events, and `DATA_FILE` persistence.

Typecheck and build the frontend:

```bash
cd apps/web
npm run build
```

## License

MIT, 2026 Elliot Alderson.

---

# Русский

[English](#nexus-ops) · **Русский**

Nexus Ops — небольшое fullstack-приложение для мониторинга сервисов и ведения инцидентов, собранное в виде монорепозитория. Бэкенд работает на встроенном модуле `node:http` и отправляет обновления через Server-Sent Events (SSE). Фронтенд на React 19 и TypeScript подключается к живому потоку, а если API недоступен, переходит в локальный демо-режим с симуляцией задержки и рабочими формами.

## Архитектура

- `packages/shared/src/types.ts` содержит общие контракты типов для API и интерфейса.
- `apps/api` запускается напрямую в Node 22.6+ / 24+ без отдельной сборки и без сторонних runtime-зависимостей. Состояние хранится в памяти и при указании `DATA_FILE` записывается в JSON-файл.
- `apps/web` показывает сводные метрики, карточки сервисов с SVG-графиками задержки, фильтры по статусу, ручной запуск проб, добавление и удаление сервисов, а также ленту инцидентов с переключением EN/RU.

Схема взаимодействия приведена в разделе [Architecture](#architecture) выше.

## Основные маршруты API

- `GET /health` возвращает статус процесса, число активных SSE-клиентов и количество сервисов.
- `GET /api/snapshot` отдаёт полный снимок сервисов, инцидентов и агрегированных метрик.
- `GET /api/services`, `POST /api/services`, `POST /api/services/:id/check`, `DELETE /api/services/:id` отвечают за управление сервисами и запуск HTTP-проб.
- `GET /api/incidents`, `POST /api/incidents`, `PATCH /api/incidents/:id` реализуют жизненный цикл инцидента (открытие, принятие в работу, закрытие с фиксацией времени).
- `GET /api/stream` открывает поток SSE с начальным событием `snapshot`, последующими `update` и периодическим `heartbeat`.

## Локальный запуск

Нужен Node 22+ (для прямого запуска `apps/api` лучше использовать Node 24+).

Запуск API:

```bash
node apps/api/src/server.ts
```

Запуск веб-интерфейса в другом терминале:

```bash
cd apps/web
npm install
npm run dev
```

Интерфейс откроется на `http://localhost:5173`. Адрес бэкенда меняется через переменную окружения `VITE_API_URL` (по умолчанию `http://localhost:4000`). Если API не запущен, дашборд сам переключается в локальный демо-режим.

## Docker Compose

```bash
docker compose up --build
```

API будет доступен на `http://localhost:4000` (данные сохраняются в volume `nexus_ops_data`), интерфейс — на `http://localhost:8080`.

## Тесты и сборка

```bash
node --test apps/api/tests/api.test.ts
cd apps/web && npm run build
```

Интеграционные тесты проверяют `/health`, `/api/snapshot`, preflight CORS, валидацию и CRUD сервисов, реальную HTTP-пробу к локальному тестовому серверу, обработку битого JSON, жизненный цикл инцидента, поток SSE и сохранение через `DATA_FILE`.

## Лицензия

MIT, 2026 Elliot Alderson.
