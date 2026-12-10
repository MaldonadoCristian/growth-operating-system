# Roadmap

| Fase | Estado | Próximo entregable |
|---|---|---|
| 1 Auditoría | ✅ | — |
| 2 Estructura + Skills | ✅ 4 de 12 skills | Resto de skills en su fase |
| 3 Content Factory MVP | ✅ | — |
| 4 ElevenLabs | ✅ código y tests con API simulada | **Primera prueba real en tu máquina** |
| 5 Motor de video | ✅ FFmpeg | Imágenes reales de BlueMoney, música licenciada, logo, evaluar Remotion |
| 6 n8n | Pendiente | Workflow diario BlueMoney: tema del calendario → guion → aviso de aprobación → producción |
| 7 Calendario y distribución | Pendiente | Calendario en Sheets + publicación en @bluemoney.ind con aprobación |
| 8 CRM Jaman | Pendiente | HubSpot Free: pipeline, propiedades, formulario → lead → aviso |
| 9 Analítica | Pendiente | Métricas de Instagram → Sheets → Looker Studio |
| 10 Documentación | En curso | Manual de alta de clientes |

## Objetivo BlueMoney: 1 Reel diario publicado
Flujo propuesto para las fases 6 y 7:
1. **Semanal**: Claude Code propone 7 temas balanceados por pilar; Cristian los aprueba en el calendario.
2. **Diario (n8n, mañana)**: toma el tema del día, genera el guion y te avisa (WhatsApp/Telegram/email) con el guion para aprobar con un toque.
3. **Al aprobar**: voz con tu clon, render, QA.
4. **Publicación**: Instagram Graph API (Content Publishing, Reels) a la hora programada. Requiere cuenta profesional de Instagram vinculada a una página de Facebook y una app de Meta con permiso de publicación. El video tiene que estar en una URL pública temporal.
5. **Métricas**: a las 24 h y 7 días se leen insights y se registran.

Decisión pendiente: qué tanto queremos automatizar la publicación. Opción segura: se publica sola **sólo** si pasó QA y vos aprobaste el guion y el video. Esto se define antes de la fase 7.

Generar guiones sin intervención (desde n8n) requiere la API de Anthropic (pago por uso, aparte de tu suscripción). Para 30 guiones al mes el costo es bajo, pero es un gasto nuevo y lo vamos a estimar antes de activarlo.

## Riesgos y pendientes
- Starter de ElevenLabs (30k créditos) alcanza para ~1 Reel diario de BlueMoney. Si Jaman usa la misma cuenta, no alcanza.
- Instagram puede limitar el alcance de Reels con música no licenciada; usar biblioteca de audio con licencia comercial.
- Las fotos de prendas propias son el mejor recurso visual (sin riesgo de licencia).
