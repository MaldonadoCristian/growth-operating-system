# Changelog

## [Unreleased]
### Added
- `platform/`: Core de Bluemoney Creative OS (Fase 1). NestJS 12 + PostgreSQL 16 con RLS forzado, audit log append-only, migraciones SQL, `/health` (DB + Redis), Docker Compose y CI.
- Archivos de control: ARCHITECTURE_DECISIONS, ROADMAP, SKILL_REGISTRY, AGENT_REGISTRY, INTEGRATION_REGISTRY, PUBLISHING_MATRIX, SECURITY_POLICY.
- Fase 2–3 (`platform/`): tokens de API con hash, roles (owner/admin/operator/viewer), endpoints de proyectos, presupuestos mensuales, agentes y ejecuciones (`agent_runs`) idempotentes.
- Agent OS: catálogo de 15 agentes, registro de skills desde `SKILL.md`, runtime con Claude (`claude-opus-5-5`, fallbacks del servidor, caché de prompt), reserva de presupuesto antes de cada ejecución, cola BullMQ y worker.
- CLI `admin`: `provision`, `sync-agents`, `sync-skills`, `issue-token`, `set-brand`.
- Fase 4: piezas de contenido (`content_pieces`) que pasan por investigación → brief → guion → control de calidad con un agente por paso, y esperan la decisión de una persona (aprobar, pedir cambios hasta 3 veces, rechazar). `POST /pieces/daily` crea 1 pieza por unidad por día (idempotente por fecha). Panel de aprobación en `/panel`.
- Fase 5: el guionista entrega el guion en el formato de GOS (salida estructurada), el panel lo muestra legible, y aprobarlo crea un trabajo de producción. `python -m gos core-worker` lo toma, produce el video con los topes de voz de GOS e informa el resultado (QA aprobado, QA con problemas o error). CLI `admin create-worker`.
- Investigación con búsqueda web (máximo 5 búsquedas por pieza) y fuentes citadas al final; menos razonamiento (effort medium) en investigación, dirección creativa y control de calidad para bajar el costo por pieza.
- Modo una sola PC (`QUEUE_DRIVER=db`) e `iniciar.bat` para Windows.
- Inventario y ventas (migración 0005): fardos, costos por fardo, prendas con SKU único, historial de estados automático e inmodificable, precios con historial, clientes, ventas con reserva y vencimiento, cobros parciales idempotentes y bloqueo de doble venta en la base de datos. Vista `bale_profitability` con costo por prenda, % comercializable, margen y recupero de la inversión. Endpoints `/inventory/*` y `/sales/*`. Ver `docs/INVENTARIO.md` y `DATABASE_SCHEMA.md`.
### Fixed
- `docs/PUBLICACION.md`: el límite de Instagram por API es 50 publicaciones cada 24 h, no 100.
