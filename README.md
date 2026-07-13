# ПОЛИГОН-7

Браузерный мультиплеерный survival (как Rust) в low-poly стиле: советский
испытательный полигон на таёжном острове. Играется по ссылке на ПК и телефоне.

- Концепт и GDD: `/Users/tuc/projects/poligon7-concept/GDD.md`
- Стек: Three.js + Vite (клиент), Node/TS + ws + Fastify (сервер), pnpm-монорепо.
- Сервер авторитарен: движение считается на сервере, клиент предсказывает.
- Общий детерминированный мир в `packages/shared` (рельеф/расстановка/симуляция).

## Запуск
```bash
pnpm install
pnpm build          # shared → server/client
pnpm test           # vitest: shared + server
PORT=8790 node apps/server/dist/index.js   # прод-режим (отдаёт клиент сам)
# или dev: pnpm dev:server + pnpm dev:client (vite :5173 проксирует /ws)
```

## Деплой
Railway, один сервис из Dockerfile. `railway up --ci`.
