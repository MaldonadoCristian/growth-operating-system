# GOS · Fase 1: Auditoría del entorno y arquitectura

Fecha: 10/12/2026 · Estado: **aprobada por Cristian el 10/12/2026.** Decisiones: repo privado en GitHub; Jaman narra con la voz (clonada) de la esposa de Cristian; prioridad BlueMoney (@bluemoney.ind), 1 Reel diario.

---

## 1. Auditoría del entorno

### 1.1 Dónde trabajo hoy (contenedor en la nube de Claude Code)

| Recurso | Estado | Implicancia |
|---|---|---|
| Ubuntu 24.04, 4 CPU, 15 GB RAM, ~60 GB libres | OK | Alcanza para renderizar Reels con FFmpeg |
| FFmpeg 6.1.1 con libx264, AAC, `subtitles`/`ass`, `zoompan`, `xfade`, `drawtext` | OK | Todo lo necesario para el motor de video MVP |
| Node 22 / npm 10, Python 3.13 (Pillow, PyYAML, pydantic, requests) | OK | Stack del MVP: **Python** (orquestación + FFmpeg), Node sólo si adoptamos Remotion |
| Fuentes: Inter, DejaVu, Liberation, JetBrains Mono | OK | Subtítulos y títulos sin descargar fuentes |
| Docker (cliente sí, daemon **no**) | Limitado | No puedo levantar n8n acá; los workflows se exportan en JSON y se prueban en tu n8n local |
| n8n | No instalado | Se instala en tu máquina/VPS (ver §5) |
| Repositorio Git del proyecto | **No hay** | Trabajo en la carpeta compartida del proyecto; propongo crear un repo privado (ver decisiones) |
| Cuenta GitHub vinculada a esta sesión | **No** | Necesaria sólo para crear el repo y hacer push |

### 1.2 Red: qué hosts puedo alcanzar desde la nube

| Host | Estado |
|---|---|
| npm, PyPI, GitHub | Permitido |
| `api.elevenlabs.io` | **Bloqueado** por la política de red del entorno |
| `api.hubapi.com` (HubSpot) | **Bloqueado** |
| Pexels / Wikimedia Commons (bancos de imágenes) | **Bloqueado** |

**Consecuencia:** el MVP se puede construir y probar de punta a punta acá con un *proveedor de voz de prueba* (audio sintético marcado como placeholder, nunca presentado como tu voz). La generación real con tu clon se ejecuta en **tu máquina** con tu `.env` local, o acá si habilitás `api.elevenlabs.io` en *Project settings → Cloud environment → Network access*. Recomiendo tu máquina: la API key nunca sale de tu computadora.

### 1.3 Conectores

- Google Drive: conectado pero **con sesión vencida**. No es necesario para el MVP (salida a carpeta local `output/`); lo reconectamos en la Fase 6.
- No hay conectores de HubSpot, Meta ni Google Sheets en esta sesión. Para el MVP no hacen falta.

## 2. Skills instaladas

| Skill | Origen | ¿Sirve al GOS? |
|---|---|---|
| skill-creator | Anthropic (oficial) | **Sí**: la uso para escribir y evaluar las Skills propias |
| xlsx, docx, pdf, pptx | Anthropic (oficial) | Sí, para reportes y la base editorial exportable |
| docs, google-workspace | Anthropic (oficial) | Sí, para documentación y Sheets en la Fase 6 |
| deep-research | Anthropic (oficial) | Útil para investigación editorial puntual |
| chrome-browser, built-in-browser, computer-use, artifact-emulator, morning, import-memory | Anthropic (oficial) | No aplican al MVP |
| tienda-shopify-v2 | Tuya (subida a tu cuenta) | No aplica al GOS |

No hay ninguna Skill de marketing, video, voz, n8n, CRM o BI instalada. El proyecto todavía no tiene `.claude/skills/`.

## 3. Investigación de Skills confiables

**Repositorio oficial `anthropics/skills`** (instalable con `/plugin marketplace add anthropics/skills`). Contiene: document skills (xlsx/docx/pptx/pdf), `skill-creator`, `mcp-builder`, `frontend-design`, `webapp-testing`, `brand-guidelines` (es la guía de marca **de Anthropic**, no genérica), `theme-factory`, `canvas-design`, `algorithmic-art`, `slack-gif-creator`, `internal-comms`, `doc-coauthoring`, `claude-api`.
Ninguna cubre growth, contenido, voz, n8n, Meta Ads, CRM ni BI.

**Repos de terceros** (marketplaces comunitarios, forks de "awesome skills", skills de ElevenLabs/n8n publicadas por individuos): abundan pero no pude verificar su procedencia desde esta sesión (sin GitHub vinculado) y muchas incluyen scripts que se ejecutarían con tus credenciales. **No recomiendo instalar ninguna.** El costo de escribirlas nosotros es bajo y quedan adaptadas a tus marcas.

## 4. Qué instalar y qué crear

**Instalar: nada nuevo.** Las oficiales que necesitamos (`skill-creator`, `xlsx`, `docs`) ya están disponibles en tu cuenta.

**Crear (en `.claude/skills/` del repo):**

| Skill | Para qué | Fase |
|---|---|---|
| `growth-strategy` | Diagnóstico, objetivos, embudo y plan por marca | 2 |
| `content-factory` | Orquesta tema → guion → aprobación → audio → video | 2–3 |
| `marketing-research` | Investigación de temas con verificación de fuentes | 3 |
| `brand-storytelling` | Guiones documentales 30–50 s con gancho, desarrollo, CTA | 3 |
| `short-form-video` | Reglas de edición 9:16, ritmo, subtítulos, QA visual | 5 |
| `voice-production` | Escritura para voz en off rioplatense, pronunciación, pausas | 4 |
| `elevenlabs-api` | Uso seguro de la API: caché, límites, sin crear voces | 4 |
| `n8n-automation` | Convenciones de workflows: IDs, idempotencia, reintentos, logs | 6 |
| `meta-ads` | Estructura de campañas, naming, UTM; **nunca activa campañas** | 8 |
| `crm-operations` | Pipeline Jaman, propiedades HubSpot, higiene de datos | 8 |
| `analytics-bi` | Modelo de métricas contenido vs. comercial, Looker Studio | 9 |
| `quality-assurance` | Checklist de QA de guion, audio, video, licencias y marca | 3 |

Las cuatro del MVP (`content-factory`, `brand-storytelling`, `voice-production`/`elevenlabs-api`, `quality-assurance`) se escriben primero; el resto en su fase.

## 5. Arquitectura técnica

### 5.1 Principios
1. **Config, no código, por cliente**: cada marca es una carpeta `brands/<slug>/brand.yaml`. Agregar un cliente = copiar una plantilla.
2. **Pipeline por estados** con un registro único por pieza (`content_id`), idempotente: cada etapa lee el estado, produce artefactos con hash y no repite trabajo hecho.
3. **Puerta humana obligatoria** entre guion y voz, y entre video y publicación.
4. **Proveedores intercambiables** (voz, imágenes, LLM) detrás de interfaces simples, con un proveedor "offline" para tests sin gastar.
5. **CLI primero, n8n después**: n8n orquesta llamando a la misma CLI (`gos ...`) vía *Execute Command* o un pequeño servidor HTTP local. Así la lógica vive versionada en Git, no dentro de nodos.

### 5.2 Flujo del MVP
```
gos new --brand bluemoney --topic "Historia de Stone Island"
   └─► content/<id>/brief.yaml                       estado: BRIEF
gos script <id>            (Claude Code + skill brand-storytelling)
   └─► script.md + script.json (escenas, texto, duración estimada)   estado: SCRIPT_DRAFT
gos approve <id> --by cristian       ◄── PUERTA HUMANA
   └─► hash del guion congelado                       estado: SCRIPT_APPROVED
gos voice <id>             (ElevenLabs, caché por hash, tope mensual)
   └─► audio/narration.mp3 + timestamps por palabra   estado: VOICED
gos assets <id>            (imágenes de la marca / licenciadas, con manifiesto de licencias)
gos render <id>            (FFmpeg: Ken Burns, xfade, subtítulos ASS, música con ducking, intro/outro)
   └─► output/<id>.mp4 1080×1920 H.264 30 fps          estado: RENDERED
gos qa <id>                (ffprobe + reglas: duración, loudness, resolución, licencias)  estado: QA_PASSED
gos copy <id>              (caption + hashtags + CTA)      estado: READY_FOR_REVIEW
```
Nada se publica: la Fase 7 agrega la programación con aprobación.

### 5.3 Guiones y el tema de los créditos de Claude
Tu suscripción de Claude **no incluye créditos de API**. Para el MVP propongo que los guiones los escriba **Claude Code** (esta misma herramienta, dentro de tu suscripción) usando la skill `brand-storytelling` y el `brief.yaml`. El módulo deja preparada una interfaz `llm_provider` para cuando quieras automatizarlo 100 % desde n8n con la API de Anthropic (pago por uso, con tope).

### 5.4 Voz (ElevenLabs)
- `ELEVENLABS_API_KEY` y `ELEVENLABS_VOICE_ID` sólo en `.env` local. Si falta el voice_id, el módulo se detiene: **no lista ni crea voces**.
- Sólo genera si el guion está `SCRIPT_APPROVED` y el hash coincide.
- Caché: clave = hash(texto + voice_id + modelo + settings). Misma entrada → no llama a la API.
- Ledger `data/voice_usage.csv` con caracteres por pieza; tope mensual configurable (`ELEVENLABS_MONTHLY_CHAR_LIMIT`) y tope por pieza; antes de llamar estima el costo y aborta si supera.
- Endpoint `with-timestamps` para obtener tiempos por carácter → subtítulos sincronizados sin Whisper.
- Modelo por defecto `eleven_multilingual_v2` (calidad con tu clon); `eleven_flash_v2_5` como opción económica (mitad de créditos) para borradores.

### 5.5 Motor de video
- **FFmpeg** (LGPL/GPL, gratis) como motor del MVP: ya está todo disponible acá.
- **Remotion**: gratis sólo para individuos y empresas de **hasta 3 personas**; por encima requiere licencia (Creators 25 USD/mes por puesto, o Automators con mínimo de 100 USD/mes). Lo evalúo en la Fase 5 para plantillas animadas más ricas; no es necesario para el MVP.
- Plantillas por marca: paleta, tipografías, estilo de subtítulos, intro/outro, logo, música por defecto.

### 5.6 n8n
- n8n Community autohospedado bajo la *Sustainable Use License*: podés usarlo para tu negocio y para construir automatizaciones para clientes, **siempre que los clientes no accedan a tu instancia** ni construyan workflows en ella. Para Jaman eso encaja (vos operás, Jaman recibe leads y reportes).
- Opciones: Docker en tu computadora (gratis) o un VPS chico (≈5–6 USD/mes) cuando necesites que corra 24/7 (webhooks de formularios).

### 5.7 Datos
- MVP: el estado vive en archivos (`content/<id>/state.json`) + un `content_registry.csv` exportable.
- Fase 6–7: Google Sheets como base editorial (sin credenciales en celdas), sincronizada desde el registro.

### 5.8 Estructura del repo
```
growth-operating-system/
  .claude/skills/<skill>/SKILL.md
  brands/{bluemoney,jaman,personal-brand}/brand.yaml (+ assets/)
  gos/                 # paquete Python: cli, pipeline, state, brands
    voice/             # elevenlabs + offline provider + cache + ledger
    video/             # render ffmpeg, subtitles, templates
    qa/
  content/<id>/        # una carpeta por pieza (gitignored salvo meta)
  workflows/n8n/*.json
  crm/  analytics/  assets/  docs/  tests/
  .env.example  README.md  LICENSES.md  COSTS.md
```

## 6. Plan por etapas

| Fase | Entregable verificable | Depende de vos |
|---|---|---|
| 1 Auditoría | Este documento | Aprobación |
| 2 Skills + estructura | Repo, 4 Skills del MVP, `brand.yaml` de las 3 marcas, `.env.example` | Revisar perfiles de marca |
| 3 Content Factory MVP | `gos new/script/approve` con estados y tests | Aprobar el primer guion |
| 4 ElevenLabs | Módulo con caché, ledger y topes; tests offline | Correrlo local con tu `.env` (≈700 caracteres por Reel) |
| 5 Motor de video | Reel 9:16 de 30–50 s renderizado y validado por QA | Logos, fotos propias y música licenciada |
| 6 n8n | Workflows A–J en JSON + guía de importación | Instancia n8n |
| 7 Calendario y distribución | Calendario en Sheets, programación con aprobación | Acceso Meta Business Suite |
| 8 CRM Jaman | Pipeline, propiedades, formulario → HubSpot → aviso | Cuenta HubSpot de Jaman / token privado |
| 9 Analítica | Modelo de datos + dashboards Looker Studio | Accesos de lectura |
| 10 Documentación | Manual de operación, alta de cliente nuevo, roadmap | — |

Fases 2 a 5 forman el MVP que pediste: **tema → guion → aprobación → tu voz → Reel MP4**. Las pruebas acá usan voz de prueba; el render con tu voz lo hacés en tu máquina con un comando.

## 7. Costos potenciales

| Ítem | Tipo | Costo | Nota |
|---|---|---|---|
| FFmpeg, Python, Node | Software libre | 0 | |
| n8n Community | Software (fair-code) | 0 | Uso permitido para tu negocio |
| n8n hosting | Infraestructura | 0 local / ≈5–6 USD/mes VPS | Sólo si necesitás 24/7 |
| HubSpot Free | SaaS free | 0 | Plan free: 1 pipeline de negocios, formularios con marca HubSpot; suficiente para Jaman al inicio |
| Looker Studio, Google Sheets/Drive | SaaS free | 0 | Drive 15 GB gratis; ojo con el peso de los MP4 |
| Meta Business Suite | SaaS free | 0 | |
| Remotion | Licencia | 0 si sos ≤3 personas | 25 USD/mes/puesto o 100 USD/mes mínimo si crecés |
| ElevenLabs Starter | Suscripción | 6 USD/mes · 30.000 créditos | Ya lo pagás |
| ElevenLabs consumo | **Variable** | ≈700 créditos por Reel de 40 s (multilingual v2) | 30 Reels Jaman ≈ 21k créditos. **Starter no alcanza para las 3 marcas a diario** (≈60–65k/mes). Opciones: Flash v2.5 (mitad), voz sólo en algunas piezas, o Creator (22 USD/mes, 121k) |
| API de Anthropic | API paga | 0 en el MVP | Sólo si automatizás guiones sin Claude Code; separada de tu suscripción |
| Imágenes/música de stock | Variable | 0 con bancos libres / fotos propias | Registrar licencia de cada recurso |
| Meta Ads | Inversión publicitaria | Lo define el cliente | **Nunca** se activa desde el sistema |

## 8. Credenciales que vamos a necesitar

**Nunca las pegues en el chat.** Van en un archivo `.env` en tu máquina (gitignored); el repo trae `.env.example` sin valores.

| Variable | Fase | Para qué |
|---|---|---|
| `ELEVENLABS_API_KEY` | 4 | Generar narraciones |
| `ELEVENLABS_VOICE_ID` | 4 | Tu clon existente (lo copiás de *Voices → tu voz → ID*) |
| `ELEVENLABS_MONTHLY_CHAR_LIMIT` | 4 | Tope de seguridad (no es secreto) |
| `PEXELS_API_KEY` (opcional) | 5 | Imágenes de stock con licencia comercial |
| Credencial de servicio Google (OAuth en n8n) | 6 | Sheets/Drive; se guarda en el gestor de credenciales de n8n |
| `HUBSPOT_PRIVATE_APP_TOKEN` (cuenta Jaman) | 8 | CRM, con permisos mínimos |
| Token de Meta (sólo lectura de insights) | 7/9 | Métricas; sin permisos de publicar anuncios |
| `ANTHROPIC_API_KEY` (opcional) | 6+ | Sólo si automatizamos guiones fuera de Claude Code |

## 9. Decisiones que necesito

1. **Aprobación de esta auditoría** para arrancar las Fases 2–5.
2. **Dónde vive el código**: propongo un repo privado en tu GitHub (`growth-operating-system`). Requiere [vincular GitHub](https://claude.ai/connect-github). Mientras tanto trabajo en la carpeta compartida del proyecto.
3. **Voz para Jaman**: tu instrucción es reutilizar tu clon y no crear voces. ¿Los videos de Jaman van con tu voz? Para el MVP asumo que sí, configurable por marca.

## Fuentes
- [Remotion: precios y licencia](https://www.remotion.dev/docs/license/pricing)
- [ElevenLabs: precios](https://elevenlabs.io/es/pricing) · [precios de API](https://elevenlabs.io/pricing/api)
- [n8n: FAQ de licencia](https://docs.n8n.io/n8n-community-license/community-license/license-faq)
- [anthropics/skills](https://github.com/anthropics/skills) · [catálogo](https://deepwiki.com/anthropics/skills/3-skills-catalog)
- [Límites de HubSpot Free](https://www.usecarly.com/blog/hubspot-free-plan-limits/)
