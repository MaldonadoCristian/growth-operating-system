---
name: content-factory
description: Orquesta la producción de un Reel del GOS de punta a punta (tema, guion, aprobación humana, voz, visuales, render, QA, caption). Usar cuando pidan "hacé un video/Reel", "producí el contenido de hoy", "nuevo tema para BlueMoney/Jaman/marca personal" o continuar una pieza existente.
---

# Content Factory (GOS)

Pipeline por estados. Cada comando es idempotente y exige el estado anterior:

`BRIEF → SCRIPT_DRAFT → [aprobación humana] → SCRIPT_APPROVED → VOICED → ASSETS_READY → RENDERED → QA_PASSED → READY_FOR_REVIEW`

## Procedimiento

1. **Brief**: `python -m gos new --brand <slug> --topic "<tema>" --pillar <pilar>`.
   - Si responde "Tema duplicado", proponé otro ángulo; usá `--force` sólo si la persona lo pide.
   - Marcas: `python -m gos brands`. Leé `brands/<slug>/brand.yaml` antes de escribir.
2. **Guion**: `python -m gos script <id> --prompt` imprime el encargo. Aplicá la skill `brand-storytelling`, escribí `content/<id>/script.json` y validá con `python -m gos script <id>`. Corregí hasta `"ok": true`.
3. **Aprobación**: mostrale a la persona `content/<id>/script.md` y **esperá**. Nunca corras `approve` por tu cuenta ni con `--by claude`. La persona aprueba con `python -m gos approve <id> --by <nombre>` (o rechaza con `--reject "motivo"`).
4. **Imágenes**: `python -m gos images <id>` busca fotos CC (Wikimedia/Openverse), las descarga y registra licencia y crédito. Revisá que cada foto sea de lo que se nombra.
5. **Producción** (sólo con guion aprobado): `python -m gos produce <id>` = voz → assets → render → QA → caption. Para voz real: `--provider elevenlabs` (ver skill `voice-production`). Antes, `python -m gos voice <id> --provider elevenlabs --dry-run`.
6. **QA**: leé `content/<id>/qa_report.md` (skill `quality-assurance`). `publishable: false` significa que no se publica.
7. **Entrega**: `output/<id>.mp4` + `content/<id>/caption.txt` para revisión humana. **No publicar** sin aprobación explícita.

## Reglas
- Editar un guion aprobado revoca la aprobación (el hash cambia): hay que volver a aprobar.
- Imágenes: sólo propias de la marca o con licencia registrada en `brands/<slug>/assets/licenses.yaml`.
- Nunca pedir ni escribir credenciales en el chat; van en `.env` local.

## Ejemplo
```
python -m gos new --brand bluemoney --topic "Cómo reconocer una Levi's 501 vintage" --pillar educacion
python -m gos script bluemoney-20261211-como-reconocer-una-levi-s-501 --prompt
# ... escribir script.json ...
python -m gos script bluemoney-20261211-como-reconocer-una-levi-s-501
# persona: python -m gos approve bluemoney-20261211-como-reconocer-una-levi-s-501 --by Cristian
python -m gos produce bluemoney-20261211-como-reconocer-una-levi-s-501 --provider elevenlabs
```

## Herramientas externas
Ver `docs/HERRAMIENTAS-OPEN-SOURCE.md`. Para el acabado visual: `hyperframes` y `comfyui`; ideas dictadas: `openwhispr`;
tiempos de subtítulos sin créditos: `voicestudio`; clips propios: `cap`; elegir temas con datos: `open-seo`;
planificación: `appflowy`/`plane`; leads: `chatwoot`, `cal-diy`.
