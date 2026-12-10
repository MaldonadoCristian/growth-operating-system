# Growth Operating System (GOS)

Infraestructura modular para producir contenido, captar leads y medir resultados para varias marcas con la misma base: **BlueMoney** (@bluemoney.ind), **Jaman** y la **marca personal** de Cristian.

Estado: **MVP de Content Factory funcionando** (fases 1 a 5). Tema → guion → aprobación humana → voz clonada (ElevenLabs) → Reel MP4 9:16 → QA → caption. Nada se publica solo.

## Inicio rápido
```bash
git clone <este repo> && cd growth-operating-system
python3 -m pip install -r requirements.txt     # + ffmpeg (y espeak-ng para la voz de prueba)
cp .env.example .env                           # completar EN TU MÁQUINA, nunca subirlo
python3 -m pytest -q                           # 19 tests, sin gastar créditos
python3 -m gos brands
```
Flujo completo en [docs/MANUAL-OPERACION.md](docs/MANUAL-OPERACION.md).

## Estructura
| Carpeta | Contenido |
|---|---|
| `gos/` | Código: CLI, estados, guiones, `voice/` (ElevenLabs + caché + topes), `video/` (FFmpeg), QA |
| `brands/<slug>/brand.yaml` | Perfil, audiencia, tono, pilares, CTA, voz, identidad visual. **Nuevo cliente = nueva carpeta** |
| `.claude/skills/` | Skills propias de Claude Code (content-factory, brand-storytelling, voice-production, quality-assurance) |
| `content/<id>/` | Una carpeta por pieza: `state.json`, `script.json/md`, audio, QA, caption |
| `output/` | MP4 finales (no versionados) |
| `data/` | `registry.json` (anti-duplicados) y `voice_usage.csv` (consumo) |
| `assets/` | Música y recursos compartidos con licencia registrada |
| `workflows/n8n/` | Workflows exportados (fase 6) |
| `crm/`, `analytics/`, `agents/` | Fases 8-9 |
| `docs/` | Auditoría, manual, roadmap |

## Documentos
- [Auditoría y arquitectura](docs/00-auditoria-fase1.md)
- [Manual de operación](docs/MANUAL-OPERACION.md)
- [Roadmap](docs/ROADMAP.md)
- [Costos](COSTS.md) · [Licencias](LICENSES.md)

## Seguridad
- Secretos sólo en `.env` (gitignored). `.env.example` no tiene valores.
- El sistema no crea voces, no publica, no activa campañas y no envía mensajes a clientes.
- La voz real exige guion aprobado por una persona; cambiar el guion revoca la aprobación.
