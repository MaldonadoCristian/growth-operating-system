# Roadmap · Bluemoney Creative OS

Cada fase cierra con un *gate* verificable. Roadmap del MVP de GOS: [docs/ROADMAP.md](docs/ROADMAP.md).

| Fase | Contenido | Gate | Estado |
|---|---|---|---|
| 0 | Inspección, arquitectura, especificaciones | Decisiones aprobadas | ✅ 12/12/2026 |
| 1 | Core Infrastructure: monorepo TS, NestJS, PostgreSQL + RLS, Redis, Docker Compose, CI, Audit Log | Tests de aislamiento entre organizaciones en verde | 🔄 en revisión (PR #2) |
| 2 | Organization & Project Management: auth, usuarios, roles, proyectos, 5 unidades, migración de `brand.yaml` | Dos proyectos que no ven datos del otro vía API | 🔄 en revisión: auth por token, roles, proyectos, 5 unidades, presupuestos. Falta migrar `brand.yaml` |
| 3 | Agent OS y Skills: Agent/Skill Registry, runtime con Claude API, presupuestos, `agent_runs`, contrato de jobs | Un agente corre con tope de gasto y traza completa | 🔄 en revisión: 15 agentes, 51 skills, runtime Claude, cola BullMQ |
| 4 | Creative Department: research → brief → guion como jobs, aprobación en dashboard | 5 guiones/día aprobables | 🔄 en revisión: piezas con investigación → brief → guion → QC, aprobación humana, pedido diario y panel `/panel` |
| 5 | Production Engine: GOS como worker, adaptadores imagen/video/voz, R2 | 5 videos/día con QA | 🔄 en revisión: guion estructurado, cola de producción en el Core y `gos core-worker`. Falta R2 y despliegue |
| 6 | Media & Distribution: adaptadores IG, FB, Threads, YouTube, TikTok; políticas L1–L4; verificación | 30 días sin duplicados ni posts sin verificar | Pendiente |
| 7 | Performance Intelligence: métricas 24 h / 7 d, experimentos, aprendizaje | Informe semanal automático | Pendiente |
| 8 | Agency Mode: clientes externos, App Review de Meta, facturación | Primer cliente externo | Pendiente |

| C1 | Inventario y ventas: fardos, prendas, ventas, cobros, rentabilidad por fardo | Doble venta imposible y rentabilidad del fardo de referencia calculada en tests | 🔄 en revisión: API y tests. Falta pantalla en el panel e importación |

Acciones humanas en paralelo: auditoría de TikTok, auditoría de la API de YouTube, cuentas profesionales de Instagram, VPS, plan de ElevenLabs para 150 piezas/mes, Python 3.12 en la PC.
