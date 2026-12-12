# Integration Registry

Estado de cada integración. "Verificada" = probada con una llamada real; nada se declara conectado sin eso.

| Integración | Uso | Estado | Credencial | Acción humana pendiente |
|---|---|---|---|---|
| ElevenLabs | Voz clonada (GOS) | Código listo, uso real en la PC | `ELEVENLABS_API_KEY` en `.env` local | Plan para 150 piezas/mes |
| Instagram Graph API | Publicación Reels (modo prueba en GOS) | Código listo, sin verificar | `META_ACCESS_TOKEN`, `IG_USER_ID` | Cuentas profesionales y app de Meta |
| TikTok Content Posting API | Publicación | Código listo; sin auditar = solo privado | `TIKTOK_ACCESS_TOKEN` | Pedir auditoría |
| YouTube Data API | Shorts | No implementada | — | Proyecto Google Cloud + auditoría |
| Facebook Pages / Threads / LinkedIn | Publicación | No implementadas | — | Fase 6 |
| PostgreSQL 16 / Redis 7 | Core | Verificadas en tests y CI | `.env` de `platform/` | VPS |
| n8n | Orquestación WF-01…14 | No instalada | — | Fase 3+ |
| Cloudflare R2 | Assets | No implementada | — | Fase 5 |
