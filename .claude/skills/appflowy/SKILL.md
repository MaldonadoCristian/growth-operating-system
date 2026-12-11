---
name: appflowy
description: Organiza el calendario editorial, el banco de ideas y la wiki de marcas en AppFlowy (alternativa abierta a Notion). Usar cuando haya que planificar la semana de contenido, ver qué Reels están en qué estado, o documentar guías de marca para el equipo.
---

# AppFlowy en el GOS

**Qué es:** espacio de trabajo tipo Notion (documentos, bases de datos, kanban, calendario) con IA
(github.com/AppFlowy-IO/AppFlowy). Licencia **AGPL-3.0** (uso libre; sólo obliga si se modifica y se ofrece por red).

**Dónde corre:** app de escritorio/móvil de Cristian, gratis y local. Para compartir con el equipo: AppFlowy Cloud
(planes propios) o self-host con Docker en un servidor. No en la nube de Claude.

## Instalación
- Descargar de github.com/AppFlowy-IO/AppFlowy/releases (macOS, Windows, Linux) o App Store / Play Store.
- Crear el espacio "GOS" con:
  - **Base "Calendario editorial"**: Tema, Marca, Pilar, Estado, Fecha, ID GOS, Link al Reel.
    Estados iguales a los del pipeline: BRIEF, SCRIPT_DRAFT, SCRIPT_APPROVED, VOICED, RENDERED, READY_FOR_REVIEW, PUBLICADO.
  - **Base "Ideas"** (sin fecha, con pilar y fuente).
  - **Docs "Guía BlueMoney", "Guía Jaman"** (resumen de `brands/<slug>/brand.yaml`).

## Cómo lo usamos
- El estado real de cada pieza vive en el GOS (`content/<id>/state.json`, `data/registry.json`); AppFlowy es la vista
  para planificar. Claude puede generar un CSV del registro para importarlo (Import > CSV) cuando Cristian lo pida.
- Planificación semanal BlueMoney: 7 filas, una por día, respetando los pesos de pilares de `brand.yaml`.

## Ojo
- Se superpone con **Plane**: usar AppFlowy para ideas, calendario y wiki; Plane sólo si hace falta gestión de tareas
  de equipo/cliente (Jaman). Si Cristian prefiere una sola herramienta, quedarse con una.
