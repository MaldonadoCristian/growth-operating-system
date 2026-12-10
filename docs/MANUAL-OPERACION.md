# Manual de operación · Content Factory

## 1. Instalación (tu computadora)
1. Python 3.11 o superior y FFmpeg:
   - macOS: `brew install python ffmpeg espeak-ng`
   - Windows: `winget install Python.Python.3.12 Gyan.FFmpeg` (espeak-ng opcional, sólo para la voz de prueba)
   - Ubuntu: `sudo apt install python3-pip ffmpeg espeak-ng`
2. `python3 -m pip install -r requirements.txt`
3. Fuentes: los perfiles usan **Inter** ([descarga, licencia OFL](https://rsms.me/inter/)). Instalala o cambiá `font_*` en `brand.yaml`.
4. `cp .env.example .env` y completá:
   - `ELEVENLABS_API_KEY`: ElevenLabs > Developers > API Keys. Podés restringir la key a Text to Speech y ponerle límite de créditos.
   - `ELEVENLABS_VOICE_ID`: ElevenLabs > Voices > tu clon > copiar ID.
   - `ELEVENLABS_VOICE_ID_JAMAN`: cuando exista el clon de la narradora de Jaman.
   - `GOS_VOICE_PROVIDER=elevenlabs` cuando quieras voz real por defecto.
5. `python3 -m pytest -q` debe dar todo verde.

## 2. Producir un Reel
```bash
# 1. Tema
python3 -m gos new --brand bluemoney --topic "Cómo reconocer una Levi's 501 vintage" --pillar educacion
# 2. Guion: abrí Claude Code en la carpeta y pedile "escribí el guion de <id>"
#    (usa la skill content-factory; el encargo sale de `python3 -m gos script <id> --prompt`)
python3 -m gos script <id>                 # valida y genera content/<id>/script.md
# 3. Leé script.md y aprobá (o rechazá con --reject "motivo")
python3 -m gos approve <id> --by Cristian
# 4. Revisá cuánto va a gastar
python3 -m gos voice <id> --provider elevenlabs --dry-run
# 5. Producí: voz > visuales > render > QA > caption
python3 -m gos produce <id> --provider elevenlabs
```
Resultado: `output/<id>.mp4`, `content/<id>/caption.txt`, `content/<id>/qa_report.md`.

## 3. Imágenes propias o de stock
1. Guardá la imagen en `brands/<slug>/assets/` (por ejemplo `levis-501-etiqueta.jpg`).
2. Registrá su licencia en `brands/<slug>/assets/licenses.yaml`:
```yaml
levis-501-etiqueta.jpg: {source: "Foto propia BlueMoney", license: "propia", author: "BlueMoney", url: "", ai_generated: false}
patagonia-lago.jpg: {source: "Pexels", license: "Pexels License", author: "Nombre del autor", url: "https://www.pexels.com/photo/...", ai_generated: false}
```
3. En `script.json`, la escena usa `"visual": {"kind": "image", "asset": "assets/levis-501-etiqueta.jpg"}`.
Sin licencia registrada, QA bloquea la pieza. Una escena `image` sin archivo se renderiza como placeholder marcado y QA la declara no publicable.

## 4. Consumo de ElevenLabs
- `python3 -m gos usage` muestra los caracteres del mes según el registro local; `--remote` consulta tu suscripción.
- La caché evita pagar dos veces el mismo guion. Re-renderizar no consume voz.

## 5. Estados y re-ejecuciones
`python3 -m gos status` lista las piezas; `python3 -m gos status <id>` muestra el historial.
Re-ejecutar una etapa invalida las posteriores (por ejemplo, re-renderizar obliga a repetir QA). Editar `script.json` después de aprobarlo revoca la aprobación.

## 6. Agregar una marca o cliente
1. Copiá `brands/bluemoney/` a `brands/<nuevo-slug>/` y editá `brand.yaml` (slug igual a la carpeta).
2. Si narra otra voz, definí `voice.voice_id_env: ELEVENLABS_VOICE_ID_<SLUG>` y cargala en `.env`.
3. `python3 -m gos brands` para validar.
