---
name: openwhispr
description: Captura ideas, temas, feedback de guiones y reuniones por voz con OpenWhispr (dictado y transcripción local) y los convierte en briefs del GOS. Usar cuando Cristian dicte ideas, mande notas de voz o transcripciones de reuniones, o pida "pasá esta idea a un Reel".
---

# OpenWhispr en el GOS

**Qué es:** dictado por voz a texto, notas y transcripción de reuniones, local y privado (github.com/OpenWhispr/openwhispr).
Licencia **MIT**. Todo lo local es gratis; la nube tiene un plan gratis limitado y planes pagos (API y MCP son pagos).

**Dónde corre:** app de escritorio de Cristian (macOS, Windows, Linux). No en la nube de Claude.

## Instalación
- Descargar de github.com/OpenWhispr/openwhispr/releases/latest (o `brew install --cask openwhispr` en Mac).
- Elegir un modelo **local** (Whisper/Parakeet) para no depender de la nube. Idioma: español.
- Opcional CLI: `npm install -g @openwhispr/cli` (lee las notas de la app abierta; no pide claves si usa la app local).

## Cómo lo usamos (BlueMoney primero)
1. **Banco de ideas:** Cristian dicta ideas de temas en cualquier momento (carpeta "BlueMoney ideas").
2. **Del dictado al brief:** se pega la nota en el hilo (o `openwhispr notes ...` con la CLI) y Claude arma
   `python -m gos new --brand bluemoney --topic "<tema>" --pillar <pilar>` y sigue con `content-factory`.
3. **Feedback de guiones:** Cristian dicta los cambios ("más corto el hook", "sacá tal dato") y Claude los aplica en `script.json`.
4. **Jaman:** transcribir reuniones con el cliente para sacar temas y datos. Avisar a los participantes que se graba.

## Reglas
- Una transcripción no es una aprobación: el guion se aprueba igual con la tarjeta/`gos approve` por Cristian.
- Datos que salgan de una charla se verifican con fuente antes de ir a un guion (`brand-storytelling`).
