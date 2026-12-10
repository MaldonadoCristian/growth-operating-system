---
name: quality-assurance
description: Revisa la calidad de un Reel del GOS (guion, audio, video, licencias, marca) e interpreta content/<id>/qa_report.md. Usar después de renderizar, antes de proponer publicar, o cuando pidan "revisá el video" o "¿está listo para subir?".
---

# Quality Assurance

## Automático (`python -m gos qa <id>`)
| Check | Bloquea | Criterio |
|---|---|---|
| resolucion_9_16, fps, codec_h264, audio_stream | sí | 1080×1920, 30 fps, H.264 yuv420p, AAC |
| duracion | sí | dentro de `video.min_seconds`–`max_seconds` de la marca |
| loudness | sí | -16.5 a -11.5 LUFS (objetivo -14) |
| guion_aprobado | sí | la voz corresponde al hash aprobado |
| licencias | sí | todo recurso externo con licencia registrada |
| fuentes | sí | pilares factuales con al menos una fuente |
| true_peak, sin_placeholders, voz_real | aviso | impiden `publishable: true` |

## Manual (mirar el MP4 completo)
1. Hook claro en los primeros 3 s, sin pantalla vacía.
2. Subtítulos legibles, sin tapar el título, sin errores de ortografía.
3. La voz pronuncia bien nombres propios y marcas (si no, reescribir fonéticamente en el guion y volver a aprobar).
4. Música por debajo de la voz; sin cortes bruscos.
5. Ninguna imagen generada presentada como foto real o histórica.
6. CTA y caption coinciden con `brand.yaml`.

## Salida
Resumí en 3 líneas: estado (APROBADO / RECHAZADO), qué falta para que sea publicable, y la acción siguiente. Nunca publiques: la publicación requiere aprobación humana explícita.
