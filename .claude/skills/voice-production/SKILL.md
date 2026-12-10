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

## Cómo funciona `gos/voice/engine.py`
- Endpoint: `POST /v1/text-to-speech/{voice_id}/with-timestamps` (devuelve audio + tiempos por carácter, usados para subtítulos sincronizados).
- Caché: clave = sha256(texto + voice_id + modelo + settings). Misma entrada ⇒ 0 créditos.
- Ledger: `data/voice_usage.csv` (chars, billed_chars, cache_hit, mes). `python -m gos usage` muestra el consumo del mes; `--remote` consulta la suscripción.
- Topes: `ELEVENLABS_MONTHLY_CHAR_LIMIT` (por defecto 25.000, debajo de los 30.000 del plan Starter) y `ELEVENLABS_MAX_CHARS_PER_ITEM` (1.200).
- Reintentos: hasta 3 ante 429/5xx con espera exponencial; otros errores cortan sin reintentar.
- Modelo: `eleven_multilingual_v2` (calidad). `eleven_flash_v2_5` cuesta la mitad: usar sólo para borradores.

## Presupuesto de referencia
- Reel de 40-48 s ≈ 600-700 caracteres. 1 Reel diario de BlueMoney ≈ 20.000 caracteres/mes ⇒ entra en Starter si no se suman otras marcas.

## Voz de prueba
`--provider offline` usa espeak-ng: sirve para probar sincronía y render, **no es publicable** (QA lo marca).
