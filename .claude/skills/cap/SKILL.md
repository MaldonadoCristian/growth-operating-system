---
name: cap
description: Graba pantalla y cámara con Cap (alternativa abierta a Loom) para tutoriales, demos y material propio de Reels. Usar cuando haya que grabar un paso a paso, una demo de producto o tienda, o un clip de Cristian hablando a cámara para sumar al contenido.
---

# Cap en el GOS

**Qué es:** grabador de pantalla + cámara + micrófono con editor (fondos, zooms, recortes, subtítulos) y links para
compartir (github.com/CapSoftware/Cap). Licencia **AGPL-3.0** (algunos crates MIT). Uso local gratis; Cap Cloud/IA son pagos.

**Dónde corre:** app de escritorio de Cristian (macOS, Windows, Linux). El servidor web self-hosted usa Docker
(opcional; no hace falta para grabar). No en la nube de Claude.

## Instalación
- Descargar de cap.so/download. Usar **Studio Mode** (graba local, se edita y se exporta MP4) para material de Reels.
- Para Reels: exportar en vertical 1080x1920 o recortar después; audio a -14 LUFS aprox.

## Cómo lo usamos
- **BlueMoney:** clips de Cristian a cámara (hook o cierre con su cara), recorridos por la tienda online,
  cómo reconocer una prenda original mostrando fotos en pantalla.
- **Marca personal:** tutoriales del propio GOS / automatización.
- **Jaman:** demos para el cliente (reportes, avances), no para publicar.
- El material va a `content/<id>/assets/` y se registra en `licenses.yaml` como `propia (Cap)`.
  Hoy el render del GOS arma escenas con imágenes; usar clips de video como escena es una mejora pendiente
  (mientras tanto, se pueden editar con HyperFrames, ver skill `hyperframes`).

## Reglas
- No grabar datos de clientes, contraseñas ni pantallas con información privada para contenido público.
