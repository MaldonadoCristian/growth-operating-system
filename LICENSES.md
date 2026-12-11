# Dependencias y licencias

| Componente | Licencia | Uso |
|---|---|---|
| FFmpeg 6.x | LGPL/GPL (build con libx264: GPL) | Render. Se usa como programa externo, no se distribuye |
| espeak-ng | GPL-3.0 | Voz de prueba offline |
| PyYAML | MIT | Configuración |
| pydantic | MIT | Validación de guiones |
| Pillow | MIT-CMU (HPND) | Placas tipográficas |
| requests | Apache-2.0 | API de ElevenLabs |
| pytest | MIT | Tests |
| Fuente Inter | SIL OFL 1.1 | Títulos y subtítulos |
| `assets/music/gos_ambient_pulse.m4a` | Propia (sintetizada por `gos/video/music.py`) | Cama musical de prueba, reemplazable |
| ElevenLabs | Términos de ElevenLabs; el plan Starter incluye licencia comercial | Narración con clones propios |
| n8n | Sustainable Use License | Orquestación (los clientes no acceden a la instancia) |
| Remotion | Remotion License (gratis hasta 3 personas) | En evaluación |

Recursos visuales: cada imagen externa se registra en `brands/<slug>/assets/licenses.yaml`; QA bloquea las que no tienen licencia.

## Herramientas externas (apps aparte, sin código copiado al repo)

| Herramienta | Licencia | Uso |
|---|---|---|
| HyperFrames (HeyGen) | Apache-2.0 (framework) | Efectos y animación de Reels |
| ComfyUI | GPL-3.0 (cada modelo con su licencia: evitar "non-commercial") | Visuales IA |
| VoiceStudio | AGPL-3.0 (modelos con licencia propia) | Transcripción y borradores de voz |
| OpenWhispr | MIT | Dictado y transcripción |
| Cap | AGPL-3.0 (crates cap-camera*/scap-* MIT) | Grabación de pantalla/cámara |
| Chatwoot | MIT, salvo `enterprise/` (comercial) | Bandeja omnicanal |
| OpenSEO | MIT (datos de DataForSEO, pago) | Investigación SEO |
| AppFlowy | AGPL-3.0 | Calendario editorial y wiki |
| Plane | AGPL-3.0 | Gestión de proyectos |
| Cal.diy | MIT | Agenda |

Detalle y prioridades: `docs/HERRAMIENTAS-OPEN-SOURCE.md`.
