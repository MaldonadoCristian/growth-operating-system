---
name: voice-production
description: Genera narraciones con la API oficial de ElevenLabs usando clones de voz existentes, con caché, topes de caracteres y registro de consumo. Usar cuando haya que generar o regenerar audio, revisar consumo/créditos de ElevenLabs, o configurar la voz de una marca.
---

# Voice Production (ElevenLabs)

## Reglas no negociables
- **Nunca crear, clonar, listar ni elegir voces.** El voice_id sale de la variable que indica `brand.yaml > voice.voice_id_env` (BlueMoney y marca personal: `ELEVENLABS_VOICE_ID`, clon de Cristian; Jaman: `ELEVENLABS_VOICE_ID_JAMAN`). Si falta, detenerse y pedir que se cargue en `.env` local. Nunca inventarlo.
- **Nunca pedir la API key en el chat.** Va en `.env` (copiar de `.env.example`).
- Sólo se genera con guion `SCRIPT_APPROVED` cuyo hash coincide con el aprobado (lo valida el código).
- Antes de cada generación real: `python -m gos voice <id> --provider elevenlabs --dry-run` y revisar `month_used` / `month_limit`.

## Voz predeterminada de BlueMoney (aprobada 11/12/2026)
La del Reel Ralph Lauren 45 s (`content/bluemoney-20261210-ralph-lauren-el-hombre-que-v2`): clon "cristian bluemoney" +
modelo expresivo `eleven_v4` + etiquetas por escena. Está fijada en `brands/bluemoney/brand.yaml > voice`. No cambiarla
sin que Cristian lo pida. Si la API directa rechaza `eleven_v4`, usar la vía 2 (conector), no bajar de modelo en silencio.

## Dos vías para generar
1. **API directa** (`gos voice <id> --provider elevenlabs`): key en `.env` local o como Network secret
   (`GOS_ELEVENLABS_AUTH=proxy`). Trae tiempos por carácter (subtítulos exactos).
2. **Conector ElevenLabs de Claude** (`creative_generate_speech`): voz "Voz Cristian Bluemoney"
   (voice_id `tUmbt2EWTij2eQnFHi33`, confirmado con `creative_list_voices`), modelo **`eleven_v4`** con las etiquetas de
   `voice_direction` ([curious], [dramatically], [warmly]),
   `generations_count: 1`. Antes: `account_get_usage` + `estimate_only`. Descargar el MP3 y
   `python -m gos voice <id> --import-audio narration.mp3 --billed <créditos>` (tiempos anclados a silencios).

## Cómo funciona `gos/voice/engine.py`
- Endpoint: `POST /v1/text-to-speech/{voice_id}/with-timestamps` (devuelve audio + tiempos por carácter, usados para subtítulos sincronizados).
- Caché: clave = sha256(texto + voice_id + modelo + settings). Misma entrada ⇒ 0 créditos.
- Ledger: `data/voice_usage.csv` (chars, billed_chars, cache_hit, mes). `python -m gos usage` muestra el consumo del mes; `--remote` consulta la suscripción.
- Topes: `ELEVENLABS_MONTHLY_CHAR_LIMIT` (por defecto 25.000, debajo de los 30.000 del plan Starter) y `ELEVENLABS_MAX_CHARS_PER_ITEM` (1.200).
- Reintentos: hasta 3 ante 429/5xx con espera exponencial; otros errores cortan sin reintentar.
- Modelo: `eleven_v4` (expresivo, predeterminado BlueMoney); `eleven_multilingual_v2` (Jaman, marca personal). `eleven_flash_v2_5` cuesta la mitad: usar sólo para borradores.

## Presupuesto de referencia
- Reel de 45 s ≈ 650 caracteres; de 75 s ≈ 1.300. Plan actual: 40.000 créditos/mes. 1 Reel diario de 75 s ≈ 39.000/mes: justo. Preferir 45-60 s.

## Voz de prueba
`--provider offline` usa espeak-ng: sirve para probar sincronía y render, **no es publicable** (QA lo marca).
