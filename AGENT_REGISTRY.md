# Agent Registry

Un solo motor (Claude) con roles diferenciados por prompt, skills, herramientas y permisos. Matriz completa Agente → Skills → Tools → Permisos → Entregables: sección 4 del diagnóstico (https://claude.ai/artifact/JztSdJcwzU64FKN57t4er8). El registro ejecutable vive en las tablas `agents` y `skill_assignments`; la fuente es `platform/apps/api/src/agents/catalog.ts`.

| Departamento | Agentes de runtime |
|---|---|
| Dirección | AI Operating Director |
| Strategy & Intelligence | Research (incluye Market Intelligence y Competitor Analysis), Strategy |
| Creative | Creative Director, Copywriter, Scriptwriter, Art Director, Designer |
| Production Studio | Producer, Video Editor (incluye Motion) |
| Media & Growth | Social Media Strategist, Distribution/Publishing, Performance Analyst, Community Manager (Fase 7) |
| Business Operations | Project Manager, Quality Control, Budget Manager, Knowledge Manager, Security & Compliance |

Reglas comunes: ningún agente modifica sus permisos, excede presupuesto, lee credenciales, publica fuera de política ni declara una publicación sin verificarla.

## Catálogo ejecutable (Fase 3)
Modelo por defecto `claude-opus-5-5`. Tope = reserva máxima por ejecución contra el presupuesto mensual del proyecto.

| Key | Agente | Esfuerzo | Autonomía | Tope USD | Skills |
|---|---|---|---|---|---|
| `operating-director` | AI Operating Director | high | L2 | 1.5 | social-strategy, goals-and-kpis, campaign-and-launch-planning |
| `research` | Research & Market Intelligence (con búsqueda web, máx. 5) | medium | L2 | 1.5 | audience-research, competitor-analysis, content-research-and-sourcing, trend-jacking, viral-reverse-engineering |
| `strategy` | Content Strategist | high | L2 | 1.5 | content-pillars, brand-profile, social-strategy, goals-and-kpis |
| `creative-director` | Creative Director | medium | L2 | 1.5 | idea-generation-and-ideation, storytelling-and-narrative, brand-profile, voice-builder |
| `copywriter` | Copywriter | medium | L2 | 0.6 | caption-writer, hook-writer, hashtag-strategy, writing-style-and-tone |
| `scriptwriter` | Scriptwriter | medium | L2 | 0.8 | short-form-video-script, reels-script, tiktok-script, scripting-and-storyboarding |
| `art-director` | Art Director | medium | L2 | 0.8 | image-prompt, thumbnail-design, design-and-templates, quote-cards-and-text-graphics |
| `producer` | Producer | medium | L2 | 0.8 | ai-video, ai-voiceover, veo-3, kling, runway |
| `video-editor` | Video Editor | medium | L2 | 0.8 | captions-and-clipping, cross-platform-repurposing, vervideo |
| `social-strategist` | Social Media Strategist | medium | L2 | 0.8 | content-calendar, instagram-growth, tiktok-growth, youtube-shorts, threads-growth |
| `distribution` | Distribution & Publishing | low | L1 | 0.4 | platform-specs-and-validation, scheduling-and-queue, instagram-reels-publishing, tiktok-video-publishing, youtube-publishing-and-metadata |
| `performance-analyst` | Performance Analyst | medium | L2 | 0.8 | analytics-and-reporting, experimentation-and-ab-testing, content-audit |
| `project-manager` | Project Manager | low | L2 | 0.4 | content-calendar |
| `quality-control` | Quality Control | medium | L1 | 0.8 | platform-specs-and-validation, writing-style-and-tone, vervideo |
| `budget-manager` | Budget Manager | low | L1 | 0.4 | — |
