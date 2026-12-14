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

## ADR-007 · Runtime de agentes (12/12/2026)
- **Decisión:** un solo motor (Claude, Messages API, `claude-opus-5-5`) con roles por prompt. Cada ejecución es una fila en `agent_runs` con idempotency key; la API la encola en BullMQ (`jobId` = id de la ejecución) y un worker la corre. Fallbacks del servidor (`fallbacks: "default"`) activados para que un rechazo del clasificador de seguridad se reintente en otro modelo en la misma llamada.
- **Presupuesto:** antes de llamar al modelo se reserva el tope por ejecución del agente contra el presupuesto mensual del proyecto en una sola sentencia (`spent + reserved + tope <= cap`). Sin fila de presupuesto o sin margen, la ejecución queda `blocked_budget` y no se llama al modelo. Al terminar se libera la reserva y se suma el costo real (con precios de caché). Solo un admin cambia el tope.
- **Skills:** el texto de cada `SKILL.md` se guarda en `skills` y se agrega al prompt después de las reglas operativas, como material de referencia que no puede contradecirlas. Una skill asignada en el catálogo que no está en el registro se informa, no se inventa.
- **Consecuencias:** los agentes solo producen borradores (L1–L2); ninguna acción externa sale del runtime en esta fase. Pendiente: recuperar ejecuciones que queden en `running` si el worker se cae (hoy quedan con la reserva tomada y requieren revisión manual).

## ADR-008 · Pipeline creativo con aprobación humana (12/12/2026)
- **Decisión:** cada pieza avanza un paso por ejecución de agente (`research` → `creative-director` → `scriptwriter` → `quality-control`). El worker, al terminar una ejecución, llama a `CreativePipeline.onRunFinished`, que solo avanza si esa ejecución es el paso actual de la pieza: un aviso duplicado no hace nada. Al final la pieza queda `awaiting_approval`.
- **Aprobación:** solo admin u owner deciden, con su token; la decisión queda en `approvals` (una por versión) y en el audit log. "Pedir cambios" vuelve al guionista con el comentario y el guion anterior, hasta 3 versiones.
- **Panel:** HTML y JS estáticos servidos por la API con CSP estricta; los datos vienen de la API con el token de la persona, guardado solo en su navegador. Sin `innerHTML`.
- **Consecuencias:** el guion sale en texto; convertirlo al `script.json` de GOS es parte de la Fase 5. El pedido diario lo dispara n8n (WF-01) con `POST /pieces/daily`.

## ADR-009 · Puente Core → GOS para producir (12/12/2026)
- **Decisión:** el guionista devuelve el guion con salida estructurada en el formato de `gos/script.py` (sin `content_id`). Al aprobarse una pieza se crea un `production_job` (uno por aprobación). El worker de GOS (`python -m gos core-worker`) lo reclama por la API con un usuario de servicio (rol operator), crea la pieza en GOS, valida el guion contra la marca, registra la aprobación con el nombre de la persona que aprobó en el panel y corre voz → assets → render → QA → caption. Informa `qa_passed`, `qa_failed` o `failed`.
- **Por qué pull por HTTP:** el worker puede correr en la PC o en el VPS sin abrir puertos ni compartir Redis, y no suma dependencias a GOS.
- **Gasto:** los topes de ElevenLabs de GOS (`ELEVENLABS_MAX_CHARS_PER_ITEM`, `ELEVENLABS_MONTHLY_CHAR_LIMIT`) siguen siendo la barrera; la voz queda en caché, así que un reintento no vuelve a cobrar.
- **Recuperación:** un trabajo reclamado hace más de 3 h vuelve a la cola (máximo 3 intentos); el worker retoma la misma pieza de GOS por `core_job_id`.
- **Pendiente:** subir el video a R2 y mostrarlo en el panel; hoy queda en la máquina del worker.

## ADR-010 · Modo una sola PC (12/12/2026)
- **Contexto:** Cristian quiere usar el sistema ya, en su PC con Windows, y contratar el VPS cuando la automatización esté afinada.
- **Decisión:** `QUEUE_DRIVER=db` reemplaza Redis/BullMQ: las ejecuciones ya quedan `queued` en PostgreSQL y la API las toma con un bucle interno para una organización (`LOCAL_WORKER_ORG_ID`). La API escucha solo en `127.0.0.1`. `platform/scripts/windows/iniciar.bat` levanta panel + agentes y el worker de GOS, y abre el panel.
- **Consecuencias:** funciona mientras la PC está prendida; los pedidos diarios se disparan desde el panel. En el VPS se vuelve a `bullmq` sin cambiar código.

## ADR-011 · Fuentes reales y costo por pieza (12/12/2026)
- **Contexto:** la primera pieza real costó US$1,13 y el control de calidad la frenó por falta de fuentes: la investigación no tenía acceso a internet.
- **Decisión:** el agente de investigación usa la búsqueda web del servidor de Claude (`web_search_20260318`, máximo 5 búsquedas, US$0,01 cada una) y el provider agrega al final las URLs citadas. Si el turno se pausa (`pause_turn`), se retoma hasta 4 veces. Investigación, dirección creativa y control de calidad pasan a esfuerzo `medium`; el modelo no cambia. El costo de búsqueda entra en la liquidación del presupuesto.
- **A medir:** costo por pieza después del cambio, con las próximas piezas reales.

## ADR-012 · Inventario y ventas en el Core (14/12/2026)
- **Contexto:** la auditoría del 14/12 encontró que no existe ningún registro de stock, ventas ni cobros. Es el mayor riesgo comercial (doble venta, rentabilidad por fardo desconocida).
- **Decisión:** módulo de inventario en la misma base PostgreSQL del Core (migración 0005), con RLS por organización. Las reglas críticas viven en la base, no solo en la API: índice único parcial para una venta activa por prenda, historial de estados escrito por trigger, pagos/costos/precios append-only, importes de ventas inmutables. El costo del fardo más sus costos asociados se reparte en partes iguales entre las prendas no descartadas.
- **Consecuencias:** una sola fuente de verdad para stock, ventas y finanzas; los futuros agentes de Ventas, Inventario y Finanzas leen de acá. Devoluciones con cobro y gastos generales quedan para la Implementación 5. El reparto en partes iguales es una simplificación: si se necesita costo distinto por prenda, se agrega un peso por prenda sin cambiar el resto.
