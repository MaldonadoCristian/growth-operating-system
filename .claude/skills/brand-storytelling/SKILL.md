---
name: brand-storytelling
description: Escribe guiones documentales/editoriales de 30 a 75 segundos para Reels narrados con voz en off, en español rioplatense, con datos verificados y fuentes. Usar al redactar o corregir content/<id>/script.json o cuando pidan ideas, hooks o guiones para BlueMoney, Jaman o la marca personal.
---

# Brand Storytelling

## Antes de escribir (investigación)
- Investigar el tema, buscar fuentes primarias, contrastar fechas, guardar las URLs.
- Diferenciar hechos de interpretaciones. No inventar citas ni testimonios.
- No reutilizar guiones anteriores: revisá `python -m gos status --brand <slug>`.

## Bluemoney Culture (ver `script_rules` en brands/bluemoney/brand.yaml)
- Premisa: "La cultura detrás de lo que vestimos". Tono documental, intrigante, seguro, cinematográfico.
- Cada guion: 3 hooks alternativos (`hooks`), intro que atrapa, progresión narrativa, datos verificables,
  giro o dato sorprendente, conexión emocional/cultural, llamada a la interacción genuina y
  `visual.proposal` en cada escena.
- Evitar: intros largas, frases genéricas, repeticiones, preguntas vacías, hooks engañosos, lenguaje robótico.

## Estructura (5 a 10 escenas; 80 a 110 palabras para 45 s, hasta ~210 para 75 s)
1. **Hook (0-3 s)**: conflicto, contraste o dato sorprendente. Ej.: "El fundador de The North Face terminó su vida protegiendo la Patagonia."
2. **Contexto**: quién, cuándo, dónde. Un dato por escena.
3. **Giro**: lo que nadie sabe o lo que cambió todo.
4. **Cierre con sentido**: por qué le importa a la audiencia de la marca.
5. **CTA** de `brand.yaml` (cta.default o una variante).

## Visuales: el producto primero (Bluemoney)
- Al menos 3 escenas muestran el modelo del que se habla (zapatilla, prenda, logo), no sólo lugares o personas.
- `visual.motion.type: cutout` = producto recortado sobre color de marca con el nombre del modelo (`lines`).
- `visual.kind: image` + `images: 2` + `motion.type: compare` = antes / ahora (`labels`, `fallback_lines`).
- Toda escena `image` lleva un `motion` de respaldo por si no hay foto con licencia.
- Tono bogoclassics: narrador cercano, 1ra persona, sin susurros ([whispers] prohibido); nombres en inglés
  pronunciados en argentino vía `voice.pronunciations` (misma cantidad de palabras).

## Escribir para la voz
- Frases de 8 a 16 palabras. Una idea por frase. Nada de paréntesis, siglas raras ni emojis.
- Números como se dicen: "en los sesenta", "mil novecientos sesenta y cuatro" si suena mejor que "1964".
- Rioplatense natural ("vos", "arrancó", "acordate") sin forzar lunfardo.

## Verdad y licencias (bloqueante)
- Cada dato histórico, cifra o cita lleva fuente real en `sources` (título, URL, qué respalda). Si no lo podés verificar con una búsqueda, no lo escribas.
- No atribuyas frases inventadas a personas reales.
- `visual.kind: image` describe en `query` lo que se necesita; nunca pidas una imagen generada que parezca foto histórica real.
- Marcas de terceros: se pueden nombrar en contexto editorial; no uses sus logos como si fueran propios.

## Pilares por marca
- BlueMoney: historias, educacion, cultura, producto, comunidad. Tono urbano, cercano.
- Jaman: educativo (10/mes), autoridad (8), inspiracional (6), comercial (6). Tono profesional, claro.
- Marca personal: growth, ia, sistemas, casos. Primera persona.

## Checklist antes de validar
- [ ] Hook = inicio exacto de la escena 1.
- [ ] `on_screen` de 2 a 5 palabras por escena.
- [ ] Caption de 2 a 4 líneas + pregunta para comentarios.
- [ ] `python -m gos script <id>` devuelve `ok: true` y la duración estimada queda entre 35 y 48 s.
