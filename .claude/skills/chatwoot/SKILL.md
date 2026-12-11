---
name: chatwoot
description: Centraliza mensajes de Instagram, WhatsApp, web y email en Chatwoot para responder leads que generan los Reels. Usar cuando haya que ordenar DMs/comentarios, armar respuestas guardadas, etiquetar leads de BlueMoney o Jaman, o medir qué Reel trae conversaciones.
---

# Chatwoot en el GOS

**Qué es:** bandeja de atención omnicanal (alternativa a Intercom/Zendesk): Instagram, WhatsApp, Facebook, web, email,
Telegram; etiquetas, respuestas guardadas, automatizaciones, reportes (github.com/chatwoot/chatwoot).
Licencia **MIT**, salvo la carpeta `enterprise/` (licencia comercial). El agente de IA "Captain" es de pago.

**Dónde corre:**
- **Chatwoot Cloud** (pago, con prueba) o
- self-host con Docker en un servidor (recomendado 4 GB de RAM; Postgres + Redis). No en la nube de Claude.

## Instalación (self-host)
- Guía oficial: chatwoot.com/docs/self-hosted (Docker Compose o Linux VM). Dominio con HTTPS para los webhooks.
- **Instagram:** requiere cuenta profesional vinculada a una página de Facebook y una app de Meta.
- **WhatsApp:** WhatsApp Cloud API de Meta (número dedicado) o proveedor. Las claves se cargan en Chatwoot, nunca en el chat.

## Cómo lo usamos
- **BlueMoney:** bandeja de Instagram @bluemoney.ind + WhatsApp. Etiquetas por Reel (ID del GOS) para saber qué
  video trae conversaciones; respuestas guardadas para preguntas repetidas (talles, envíos, grupo de WhatsApp).
- **Jaman:** leads de Meta Ads → contacto con atributos de la etapa del pipeline; luego sincronizar con HubSpot.
- Claude redacta respuestas guardadas y reglas de automatización para que Cristian las cargue.

## Reglas
- **Claude no envía mensajes a clientes** ni activa respuestas automáticas: propone, Cristian aprueba y publica.
- Datos personales de leads no se copian al repo ni a la memoria del proyecto.
