# GOS · instrucciones para Claude Code

- Idioma: español rioplatense. El dueño es Cristian; BlueMoney es la prioridad (1 Reel diario).
- Usá las skills de `.claude/skills/` (content-factory primero).
- Tests: `python3 -m pytest -q` (el e2e tarda ~1 min, renderiza un Reel con voz de prueba).
- Nunca: aprobar guiones por la persona, crear/elegir voces de ElevenLabs, pedir o escribir credenciales, publicar, activar campañas, enviar mensajes a clientes.
- Antes de gastar créditos de ElevenLabs: `python -m gos voice <id> --provider elevenlabs --dry-run`.
- Código: Python 3.11+, sin dependencias nuevas sin justificar (ver requirements.txt).

## Bluemoney Creative OS (`platform/`)
- Core en TypeScript (NestJS 12, PostgreSQL 16 con RLS, Redis). Decisiones en `ARCHITECTURE_DECISIONS.md`; fases en `ROADMAP.md`.
- Código en inglés; docs para Cristian en español.
- Tests: `cd platform && pnpm install && pnpm test` (necesita PostgreSQL y Redis; `TEST_ADMIN_URL` = superusuario de una base descartable).
- Toda consulta de tenant pasa por `TenantDb.withTenant`; nunca uses el rol dueño en runtime.
- Antes de instalar una skill externa: inspeccionarla y registrarla en `SKILL_REGISTRY.md`.
