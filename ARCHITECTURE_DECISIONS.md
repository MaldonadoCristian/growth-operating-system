# Architecture Decisions · Bluemoney Creative OS

Formato: contexto → decisión → consecuencias. Diagnóstico completo (Fase 0): https://claude.ai/artifact/JztSdJcwzU64FKN57t4er8

## ADR-001 · Core en TypeScript, GOS como Production worker (12/12/2026, aprobada)
- **Contexto:** GOS (Python) ya produce Reels con voz, QA y publicación de prueba. El master prompt pide TS/NestJS/Next.js/PostgreSQL/Redis.
- **Decisión:** monolito modular NestJS en `platform/` como capa de control (estado, permisos, aprobaciones, publicación, auditoría). El paquete Python `gos/` sigue vivo y pasa a ser el *Production worker*, invocado por contrato de jobs. No se reescribe lo que funciona.
- **Consecuencias:** dos lenguajes en el repo; el contrato de jobs (Fase 3) es la frontera. Se porta a TS solo lo que gane algo al portarse.

## ADR-002 · Aislamiento con PostgreSQL RLS + contexto transaccional (12/12/2026)
- **Decisión:** cada consulta de tenant corre en una transacción con `set_config('app.org_id', …, true)`. Políticas RLS con `FORCE ROW LEVEL SECURITY` en todas las tablas de tenant. El rol de runtime `creative_os_app` no es dueño ni `BYPASSRLS`; el rol dueño solo corre migraciones y aprovisionamiento.
- **Consecuencias:** una consulta sin contexto no ve filas. Las tablas hijas referencian `(project_id, organization_id)` para que una fila no pueda apuntar a un proyecto de otra organización. Probado en `platform/apps/api/test/tenancy.spec.ts`.

## ADR-003 · Audit log append-only en la misma transacción (12/12/2026)
- **Decisión:** `audit_events` se escribe dentro de la transacción del cambio; triggers rechazan UPDATE, DELETE y TRUNCATE incluso para el dueño.

## ADR-004 · Publicación: APIs oficiales + fallback manual (12/12/2026, aprobada)
- **Decisión:** adaptadores propios por plataforma detrás de `SocialPlatformAdapter`. Donde la API no permite publicar en público (TikTok y YouTube sin auditoría), el fallback es **publicación manual por el fundador**, con la pieza, el caption y los metadatos listos en el dashboard. Publora queda como adaptador opcional evaluable más adelante.
- **Consecuencias:** sin costo de proveedor al inicio; requiere pedir las auditorías de TikTok y YouTube.

## ADR-005 · n8n orquesta, no decide (12/12/2026)
- **Decisión:** los workflows WF-01…WF-14 llaman a la API del Core. La lógica, el estado, las credenciales de publicación y la idempotencia viven en el Core.

## ADR-006 · Autonomía de lanzamiento L2 (12/12/2026)
- **Decisión:** al lanzar, los agentes producen solos y toda publicación pasa por aprobación humana. L3/L4 se habilitan por proyecto y cuenta con reglas explícitas.
