---
name: plane
description: Gestiona la producción con equipo o clientes en Plane (tareas, ciclos semanales, módulos por cliente). Usar cuando haya que coordinar los 30 videos/mes de Jaman, asignar tareas a editores o seguir entregas por semana.
---

# Plane en el GOS

**Qué es:** gestión de proyectos abierta (alternativa a Jira/Linear): work items, ciclos, módulos, vistas, páginas
(github.com/makeplane/plane). Licencia **AGPL-3.0**.

**Dónde corre:**
- **Plane Cloud** (app.plane.so) con plan gratis: lo más simple, nada que instalar.
- Self-host con Docker en un servidor o la PC de Cristian (recomendado 4 GB de RAM o más). No en la nube de Claude.

## Instalación
- Cloud: crear workspace "Escala" en app.plane.so.
- Self-host: guía oficial developers.plane.so/self-hosting (Docker Compose o All-in-one Docker).

## Estructura sugerida
- Proyecto **BlueMoney**: un work item por Reel (título = tema, descripción = ID del GOS), estados
  Idea > Guion > Aprobado > Producción > Revisión > Publicado.
- Proyecto **Jaman**: **ciclo** semanal (~7-8 videos), **módulos** por tipo de pieza (obra, testimonio, avance).
- Integración por API REST con token personal (header `X-API-Key`): el token lo carga Cristian como variable
  `PLANE_API_TOKEN` en su `.env`, nunca en el chat. Mientras no haya integración, Claude deja el texto listo para copiar.

## Ojo
- Se superpone con AppFlowy. Para una persona sola alcanza AppFlowy; Plane suma cuando entran editores o clientes.
- Claude no crea cuentas ni invita gente: eso lo hace Cristian.
