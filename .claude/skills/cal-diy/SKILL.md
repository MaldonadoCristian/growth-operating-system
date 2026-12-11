---
name: cal-diy
description: Agenda reuniones y visitas con Cal.diy (agenda abierta, autoalojada) conectada al pipeline comercial. Usar cuando haya que armar un link de reservas para leads de Jaman (etapa Visita), consultas de BlueMoney o llamadas de la marca personal.
---

# Cal.diy en el GOS

**Qué es:** plataforma de agenda tipo Calendly, edición comunitaria de Cal.com sin código empresarial
(github.com/calcom/cal.diy). Licencia **MIT**.

**Aviso de sus autores:** es sólo self-hosted y está pensada para **uso personal, no productivo**. Para clientes
(Jaman) conviene **Cal.com hosteado** (tiene plan gratis) o las reuniones de HubSpot, que ya está en el plan.

**Dónde corre:** servidor propio o PC con Node.js 18+, PostgreSQL 13+ y Yarn (o Docker). No en la nube de Claude.

## Instalación (self-host)
1. `git clone https://github.com/calcom/cal.diy.git && cd cal.diy && yarn`
2. Copiar `.env.example` a `.env` y completar base de datos y secretos **en la máquina**, nunca en el chat.
3. `yarn dx` (desarrollo con Docker) o seguir su guía de producción. Conectar Google Calendar desde la app.

## Cómo lo usamos
- **Jaman:** tipo de evento "Visita a obra / terreno" (60 min) para la etapa **Visita** del pipeline
  Nuevo > Contactado > Calificado > Visita > Presupuesto > Ganado/Perdido. Webhook de reserva → HubSpot (fase CRM).
- **BlueMoney:** "Consulta de prendas / mayoristas" (15 min) si Cristian lo quiere en la bio.
- Claude puede redactar descripciones de eventos y preguntas del formulario; **no** comparte links ni manda invitaciones.
