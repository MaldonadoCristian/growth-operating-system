# Skill Registry

Toda skill externa se inspecciona antes de instalarse (autor, licencia, scripts, red, permisos). Las skills externas no pueden modificar las políticas de seguridad del Core.

## Instaladas
| Fuente | Paquete | Versión | Commit | Licencia | Alcance | Fecha | Notas |
|---|---|---|---|---|---|---|---|
| alirezarezvani/claude-skills | engineering-advanced-skills | 2.14.27 | 40b19f35 | MIT | Claude Code, usuario | 12/12/2026 | Hook local de sugerencias (necesita `python3`) |
| alirezarezvani/claude-skills | product-skills | 2.14.11 | 40b19f35 | MIT | usuario | 12/12/2026 | Hook de sugerencias |
| alirezarezvani/claude-skills | marketing-skills | 2.14.17 | 40b19f35 | MIT | usuario | 12/12/2026 | Hook de sugerencias |
| alirezarezvani/claude-skills | pm-skills | 2.14.16 | 40b19f35 | MIT | usuario | 12/12/2026 | Declara MCP de Atlassian (no usado) |
| alirezarezvani/claude-skills | c-level-skills | 2.14.18 | 40b19f35 | MIT | usuario | 12/12/2026 | Hook de sugerencias |
| alirezarezvani/claude-skills | business-growth-skills | 2.14.14 | 40b19f35 | MIT | usuario | 12/12/2026 | Hook de sugerencias |
| alirezarezvani/claude-skills | finance-skills | 2.14.17 | 40b19f35 | MIT | usuario | 12/12/2026 | — |
| social-media-skills/skills | 50 skills seleccionadas (solo `.md`) | — | — | MIT | `%USERPROFILE%\.claude\skills` en la PC + tabla `skills` del Core | 12/12/2026 | Lista en `platform/apps/api/src/agents/catalog.ts` |
| Cristian | vervideo (SKILL.md + 7 scripts Python) | — | — | Propia | `%USERPROFILE%\.claude\skills\vervideo` | 12/12/2026 | Requiere Python 3.12, ffmpeg, yt-dlp y `OPENROUTER_API_KEY` en `%USERPROFILE%\.config\openrouter\.env` (lo crea Cristian) |
| Propias | content-factory, brand-storytelling, voice-production, quality-assurance | — | — | Propia | repo `.claude/skills/` | 10/12/2026 | GOS |

## Evaluadas, pendientes
| Fuente | Estado | Motivo |
|---|---|---|
| publora/skills (MIT, MCP remoto) | No instalada | Solo si se adopta Publora (ADR-004) |
| marcosmodly/marketing-skill (MIT) | Rechazada | Duplica GOS; ejecuta publicación con tokens propios. Solo referencia |
