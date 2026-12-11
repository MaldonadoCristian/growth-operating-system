---
name: comfyui
description: Genera o mejora visuales para Reels del GOS con ComfyUI (imágenes, fondos, upscale, recorte, imagen a video) vía su API local. Usar cuando falten imágenes para una escena, haya que mejorar o animar una foto, o pidan "generá un visual/B-roll con IA".
---

# ComfyUI en el GOS

**Qué es:** motor de IA por nodos para imagen, video y audio (github.com/Comfy-Org/ComfyUI). Licencia **GPL-3.0**
(lo usamos como programa aparte, no copiamos su código al GOS: sin obligaciones extra).

**Dónde corre:** en la PC de Cristian o en un servidor con GPU. **No corre en la nube de Claude** (sin GPU, sin Docker).
- Mínimo práctico: GPU NVIDIA con 8 GB de VRAM (funciona con 4 GB, lento) o Mac Apple Silicon.
- Sin GPU: Comfy Cloud (pago) o seguir con fotos con licencia.

## Instalación (en la máquina de Cristian)
1. Más fácil: **Comfy Desktop** desde comfy.org/download (Windows/macOS).
2. Alternativa: `pip install comfy-cli && comfy install && comfy launch` (Python 3.12+).
3. Abrir http://127.0.0.1:8188 y cargar una plantilla del workflow library.
4. Modelos: preferir **licencia comercial abierta** (Wan 2.2, Flux.1 schnell: Apache-2.0; SDXL: OpenRAIL++).
   **No usar** Flux.1 dev ni otros "non-commercial" para contenido de marca. Revisar la licencia de cada modelo antes de bajarlo.

## Cuándo usarlo en BlueMoney
- Fondos, texturas y placas (telas, calles, vestidores) cuando no hay foto CC de lo que se nombra.
- Upscale o limpieza de fotos de archivo con licencia (SUPIR/SeedVR2), recorte de prenda (BiRefNet/SAM).
- Animar una foto propia o con licencia (imagen a video, Wan 2.2) para darle movimiento al B-roll.

## Reglas (no negociables)
- La guía de marca pide **imágenes reales** del tema: la IA es complemento, nunca reemplaza una foto real de una persona,
  prenda o evento histórico. **Nunca** generar rostros de famosos ni logos de marcas reales como si fueran reales.
- Cada archivo generado se registra en `brands/<slug>/assets/licenses.yaml` con `license: propia (IA)`,
  `source: ComfyUI`, el modelo usado y su licencia. Sin eso, QA lo bloquea.
- Los workflows se guardan en el repo (`workflows/comfyui/<nombre>.json`, exportados con "Save (API)") para repetirlos.

## Integración por API (cuando ComfyUI está prendido)
1. `POST http://127.0.0.1:8188/prompt` con `{"prompt": <workflow API JSON>}` → devuelve `prompt_id`.
2. `GET /history/<prompt_id>` hasta que aparezcan los outputs.
3. `GET /view?filename=<archivo>&type=output` y guardar en `content/<id>/assets/`.
4. Seguir con `python -m gos produce <id>` (el render usa lo que haya en assets).
