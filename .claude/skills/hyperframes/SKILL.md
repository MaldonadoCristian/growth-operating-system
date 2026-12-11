---
name: hyperframes
description: Edita y anima videos con HyperFrames de HeyGen (efectos sobre clips propios, subtítulos cinéticos, títulos, gráficos animados en HTML renderizados a MP4). Usar cuando pidan efectos o animaciones para un Reel, mejorar el acabado visual, o editar un clip propio de Cristian.
---

# HyperFrames en el GOS

**Qué es:** editor de video con IA de HeyGen; por debajo, framework abierto que convierte HTML/CSS/JS en MP4
determinístico (github.com/heygen-com/hyperframes). Framework **Apache-2.0**; HyperFrames Studio tiene plan gratis.

**Tres formas de usarlo:**
1. **Conector de Claude (instalado por Cristian, 11/12/2026):** efectos prearmados sobre un clip propio
   (banner de llamada entrante, título detrás de la persona, color que se expande, etc.). Flujo: se abre el panel,
   Cristian sube el clip, elige efecto y segundos y toca **Generate**; Claude ajusta textos y renderiza;
   el resultado queda en una página para ver, comentar y descargar el MP4. Sólo sirve con material **propio**
   (no genera imágenes, voz ni música).
2. **CLI local** (PC de Cristian; requiere Node.js 22.19+ y FFmpeg):
   `npx hyperframes init <proyecto>` → `npx hyperframes preview` → `npx hyperframes render`.
3. **Studio** en el navegador o app de escritorio (hyperframes.studio).

## Cómo lo usamos (BlueMoney primero)
- **Acabado del Reel** ("hay que afinarlo más"): subtítulos cinéticos, títulos y gráficos animados (líneas de tiempo,
  contadores, comparativas) en lugar o además de las placas de `gos/video/motion.py`.
- **Clips de Cristian** (grabados con el celu o con Cap): hook a cámara con efecto, cierre con la marca.
- Mantener paleta y tipografía de `brands/bluemoney/brand.yaml` (azul #0B3D91, negro, amarillo #F5C400, Inter).

## Reglas
- Usar sólo clips propios o con licencia; nada de material de terceros sin permiso.
- El render del conector sube el clip a HeyGen: no subir material privado ni de clientes sin OK.
- Nada se publica automáticamente: el MP4 final pasa por QA (`quality-assurance`) y la revisión de Cristian.
- No es reemplazo del pipeline: la voz, el guion aprobado y QA siguen en el GOS.
