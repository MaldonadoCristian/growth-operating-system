---
name: voicestudio
description: Usa VoiceStudio (voz con IA local) para transcribir narraciones con tiempos por palabra, hacer borradores de voz y doblajes sin gastar créditos. Usar cuando haya que sacar tiempos de un audio, probar un guion en voz antes de ElevenLabs, o pidan doblar un video a otro idioma.
---

# VoiceStudio en el GOS

**Qué es:** estudio de voz local: TTS, transcripción, doblaje, narración larga (github.com/debpalash/VoiceStudio).
Licencia **AGPL-3.0** (uso interno y comercial gratis; sólo hay obligaciones si modificamos y ofrecemos el programa por red).
Los modelos que baja tienen **licencias propias**: revisar cada uno.

**Dónde corre:** app de escritorio en la máquina de Cristian (macOS Apple Silicon, Windows, Linux; mejor con GPU).
No corre en la nube de Claude. API local en `http://localhost:3900` (OpenAPI en `/openapi.json`, MCP en `/mcp`).

## Instalación
- macOS: `brew tap debpalash/tap && brew install --cask debpalash/tap/voicestudio` (o el DMG de Releases).
- Windows/Linux: instalador de github.com/debpalash/VoiceStudio/releases/latest.
- Abrir la app, en Model Manager bajar sólo un modelo de transcripción (Whisper) y, si se quiere, uno de TTS.

## Para qué lo usamos
1. **Tiempos para subtítulos gratis** (reemplaza a Scribe): transcribir la narración de ElevenLabs con timestamps:
   `curl --fail-with-body -F file=@narration.mp3 -F response_format=verbose_json http://localhost:3900/v1/audio/transcriptions -o words.json`
   y luego `python -m gos voice <id> --import-audio narration.mp3 --words words.json` (revisar que el formato de palabras coincida).
2. **Borradores de voz** para escuchar ritmo y duración de un guion antes de gastar créditos (no publicables).
3. **Doblaje** de un Reel ya aprobado a otro idioma (a futuro, si Cristian lo pide).

## Reglas
- **La voz publicable de BlueMoney sigue siendo ElevenLabs** ("cristian bluemoney", `eleven_v4`, ver `voice-production`).
- Claude **nunca clona ni diseña voces**. Clonar la voz de Cristian (o de la narradora de Jaman) localmente es decisión y acción
  de esa persona, con su consentimiento.
- Verificar el código HTTP y la duración real del archivo antes de dar un audio por bueno.
