# Publishing Matrix

Política de lanzamiento: nivel L2, toda publicación con aprobación humana (ADR-006). Fallback documentado: publicación manual por el fundador.

| Plataforma | Vía | Público automático hoy | Límite verificado (12/2026) | Fallback |
|---|---|---|---|---|
| Instagram | Graph API oficial | Sí, cuentas profesionales propias | 50 posts API / 24 h | — |
| TikTok | Content Posting API | No (sin auditoría: `SELF_ONLY`) | 6 inicios/min por token | Manual |
| YouTube | Data API `videos.insert` | No (proyecto sin verificar: privado) | 100 llamadas/día por defecto | Manual |
| Facebook | Pages API | Pendiente de verificar | — | Manual |
| Threads | Threads API | Pendiente de verificar | — | Manual |
| LinkedIn | Community Management API | Requiere aprobación | — | Manual |

Fuentes: diagnóstico Fase 0, sección 5.
