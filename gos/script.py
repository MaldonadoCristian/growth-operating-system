"""Guiones: esquema, validación, estimación de duración, prompt para Claude Code y aprobación."""
from __future__ import annotations

import json
import re
from typing import Any, Literal, Optional

import yaml
from pydantic import BaseModel, Field, ValidationError, field_validator

from gos.brands import load_brand, pillar_ids
from gos.state import Item, StateError, sha256_json

FACTUAL_PILLARS = {"historias", "educacion", "educativo", "autoridad", "growth", "ia"}


class Visual(BaseModel):
    kind: Literal["image", "text_card", "motion"] = "text_card"
    motion: dict = {}                     # kind=motion: {"type": kinetic|counter|swatches|list|timeline, ...}
    proposal: str = ""                    # propuesta visual de la escena (qué se ve y por qué)
    query: str = ""                       # qué buscar si kind=image (en inglés rinde más en bancos)
    images: int = Field(default=1, ge=1, le=4)   # cuántas imágenes alternar en la escena
    asset: Optional[str] = None           # ruta relativa a la marca o al repo
    on_screen: str = ""                   # texto grande en pantalla (opcional)


class Scene(BaseModel):
    id: int
    text: str = Field(min_length=3)       # lo que se narra
    visual: Visual = Visual()


class Source(BaseModel):
    title: str
    url: str
    claim: str = ""                       # qué dato respalda


class Script(BaseModel):
    content_id: str
    title: str
    pillar: str
    hook: str                             # hook elegido: debe coincidir con el inicio de la escena 1
    hooks: list[str] = []                 # hooks alternativos (incluye el elegido)
    scenes: list[Scene] = Field(min_length=3, max_length=12)
    cta: str
    caption: str
    hashtags: list[str] = []
    sources: list[Source] = []
    voice_direction: dict[str, str] = {}  # escena -> etiquetas de interpretación para eleven_v4, ej. "[curious]"

    @field_validator("hashtags")
    @classmethod
    def _hash(cls, v: list[str]) -> list[str]:
        return [h if h.startswith("#") else f"#{h}" for h in v]


def words(text: str) -> list[str]:
    return [w for w in re.split(r"\s+", text.strip()) if w]


def narration_text(script: Script) -> str:
    parts = [s.text.strip() for s in script.scenes] + [script.cta.strip()]
    return " ".join(p for p in parts if p)


def apply_pronunciations(text: str, mapping: dict[str, str] | None) -> str:
    """Reescribe nombres en inglés como se dicen en argentino (sólo para el TTS; subtítulos quedan bien escritos).

    Cada reemplazo debe tener la misma cantidad de palabras que el original para no romper la alineación.
    """
    for src, dst in sorted((mapping or {}).items(), key=lambda kv: -len(kv[0])):
        text = re.sub(rf"(?<![\w-]){re.escape(src)}(?![\w-])", dst, text)
    return text


def tts_text(script: "Script", brand: dict[str, Any] | None = None) -> str:
    """Texto para el TTS: narración + etiquetas de interpretación (no se muestran en subtítulos)
    + pronunciaciones de la marca (voice.pronunciations)."""
    pron = ((brand or {}).get("voice") or {}).get("pronunciations")
    parts = []
    for s in script.scenes:
        tag = script.voice_direction.get(str(s.id), "")
        parts.append(f"{tag} {apply_pronunciations(s.text.strip(), pron)}".strip())
    tag = script.voice_direction.get("cta", "")
    parts.append(f"{tag} {apply_pronunciations(script.cta.strip(), pron)}".strip())
    return " ".join(parts)


def estimate_seconds(script: Script, brand: dict[str, Any]) -> float:
    wps = float(brand["voice"].get("words_per_second", 2.6))
    vis = brand["visual"]
    extra = (vis["intro"]["duration"] if vis["intro"]["enabled"] else 0) + (
        vis["outro"]["duration"] if vis["outro"]["enabled"] else 0)
    return round(len(words(narration_text(script))) / wps + extra, 1)


def load_script(item: Item) -> Script:
    path = item.path("script.json")
    if not path.exists():
        raise StateError(f"Falta {path}. Generalo con Claude Code (ver `gos script {item.id} --prompt`).")
    try:
        return Script.model_validate_json(path.read_text(encoding="utf-8"))
    except ValidationError as exc:
        raise StateError(f"script.json inválido:\n{exc}") from exc


def script_hash(script: Script) -> str:
    """Hash de lo que se va a narrar: si cambia, la aprobación deja de valer."""
    # La aprobación cubre lo que se narra (texto + interpretación). Los visuales se pueden ajustar después
    # sin volver a gastar voz; se revisan en QA y en la revisión final del video.
    data = {"narration": [s.text for s in script.scenes], "cta": script.cta}
    if script.voice_direction:
        data["voice_direction"] = script.voice_direction
    return sha256_json(data)


def check(item: Item) -> dict[str, Any]:
    """Valida el guion contra la marca. Devuelve errores (bloquean) y avisos."""
    brand = load_brand(item.brand)
    script = load_script(item)
    errors, warnings = [], []
    if script.content_id != item.id:
        errors.append(f"content_id del guion ({script.content_id}) no coincide con {item.id}.")
    if script.pillar not in pillar_ids(brand):
        errors.append(f"Pilar '{script.pillar}' no existe en {brand['slug']}: {pillar_ids(brand)}")
    if not script.scenes[0].text.strip().startswith(script.hook.strip()[:20]):
        warnings.append("El hook no coincide con el inicio de la primera escena.")
    vcfg = brand.get("voice", {})
    for k, tag in script.voice_direction.items():
        if tag.strip("[] ").lower() in {t.strip("[] ").lower() for t in vcfg.get("avoid_tags", [])}:
            errors.append(f"Etiqueta de voz {tag} (escena {k}) está prohibida por la marca (voice.avoid_tags).")
    for src, dst in (vcfg.get("pronunciations") or {}).items():
        if len(src.split()) != len(dst.split()):
            errors.append(f"Pronunciación '{src}' -> '{dst}' cambia la cantidad de palabras.")
    rules = brand.get("script_rules", {})
    n_hooks = int(rules.get("alt_hooks", 0))
    if n_hooks and len(script.hooks) < n_hooks:
        errors.append(f"La marca pide {n_hooks} hooks alternativos en 'hooks' (hay {len(script.hooks)}).")
    if rules.get("visual_proposal_required"):
        missing = [s.id for s in script.scenes if not s.visual.proposal.strip()]
        if missing:
            errors.append(f"Faltan propuestas visuales ('visual.proposal') en las escenas {missing}.")
    seconds = estimate_seconds(script, brand)
    vmin, vmax = brand["video"]["min_seconds"], brand["video"]["max_seconds"]
    if not vmin <= seconds <= vmax:
        errors.append(f"Duración estimada {seconds}s fuera de rango {vmin}-{vmax}s. Ajustá la cantidad de palabras.")
    if script.pillar in FACTUAL_PILLARS and not script.sources:
        errors.append("Pilar factual sin fuentes: agregá al menos una fuente verificable en 'sources'.")
    for s in script.scenes:
        if s.visual.kind == "motion" and s.visual.motion.get("type") not in (
                "kinetic", "counter", "swatches", "list", "timeline"):
            errors.append(f"Escena {s.id}: animación inválida {s.visual.motion.get('type')!r}.")
        if s.visual.kind == "image" and not (s.visual.asset or s.visual.query):
            errors.append(f"Escena {s.id}: imagen sin 'asset' ni 'query'.")
    if len(set(s.text.strip() for s in script.scenes)) < len(script.scenes):
        errors.append("Hay escenas con texto repetido.")
    if len(script.caption) > 2200:
        errors.append("El caption supera 2.200 caracteres (límite de Instagram).")
    chars = len(narration_text(script))
    return {"ok": not errors, "errors": errors, "warnings": warnings, "estimated_seconds": seconds,
            "words": len(words(narration_text(script))), "characters": chars}


def write_markdown(item: Item, script: Script, report: dict[str, Any]) -> None:
    lines = [f"# {script.title}", "",
             f"- Pieza: `{item.id}` · Marca: {item.brand} · Pilar: {script.pillar}",
             f"- Duración estimada: {report['estimated_seconds']} s · {report['words']} palabras · "
             f"{report['characters']} caracteres de voz", ""]
    if script.hooks:
        lines += ["## Hooks alternativos", ""] + [f"{i}. {h}{'  ← elegido' if h == script.hook else ''}"
                                                  for i, h in enumerate(script.hooks, 1)] + ["", "## Guion", ""]
    for s in script.scenes:
        vis = s.visual
        visual = vis.on_screen or vis.query or vis.asset or ""
        lines += [f"**Escena {s.id}** ({vis.kind}{': ' + visual if visual else ''})", "", f"> {s.text}", ""]
        if vis.proposal:
            lines += [f"_Visual:_ {vis.proposal}", ""]
    lines += [f"**CTA:** {script.cta}", "", "## Caption", "", script.caption, "", " ".join(script.hashtags), ""]
    if script.sources:
        lines += ["## Fuentes", ""] + [f"- [{s.title}]({s.url}){' · ' + s.claim if s.claim else ''}"
                                       for s in script.sources]
    item.path("script.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def register_draft(item: Item) -> dict[str, Any]:
    item.require("BRIEF", "SCRIPT_DRAFT", "REJECTED", "SCRIPT_APPROVED", "VOICED", "ASSETS_READY", "RENDERED",
                 "QA_FAILED", "QA_PASSED", "READY_FOR_REVIEW")
    report = check(item)
    if not report["ok"]:
        return report
    script = load_script(item)
    if "approval" in item.data:
        if item.data["approval"]["hash"] == script_hash(script):
            report["warnings"].append("El guion no cambió: sigue aprobado.")
            return report
        # Editar un guion aprobado revoca la aprobación: hay que volver a aprobarlo.
        item.data.pop("approval")
        report["warnings"].append("El guion cambió: se revocó la aprobación anterior.")
    write_markdown(item, script, report)
    item.data["script"] = {"hash": script_hash(script), **{k: report[k] for k in
                                                         ("estimated_seconds", "words", "characters")}}
    item.transition("SCRIPT_DRAFT", note="guion validado, esperando aprobación humana")
    return report


def approve(item: Item, by: str) -> str:
    item.require("SCRIPT_DRAFT")
    if not by or by.lower() in {"system", "claude", "auto"}:
        raise StateError("La aprobación debe registrar a una persona (--by nombre).")
    script = load_script(item)
    report = check(item)
    if not report["ok"]:
        raise StateError("El guion tiene errores: " + "; ".join(report["errors"]))
    h = script_hash(script)
    if item.data.get("script", {}).get("hash") != h:
        raise StateError("El guion cambió desde que se validó. Corré `gos script --check` de nuevo.")
    item.data["approval"] = {"hash": h, "by": by}
    item.transition("SCRIPT_APPROVED", by=by, note="guion aprobado")
    return h


def reject(item: Item, by: str, reason: str) -> None:
    item.require("SCRIPT_DRAFT")
    item.data["rejection"] = {"by": by, "reason": reason}
    item.transition("REJECTED", by=by, note=reason)


def assert_approved(item: Item) -> Script:
    """Guardia usada por voz y render: el guion actual debe ser exactamente el aprobado."""
    if "approval" not in item.data:
        raise StateError("El guion no está aprobado. No se genera audio sin aprobación.")
    script = load_script(item)
    if script_hash(script) != item.data["approval"]["hash"]:
        raise StateError("El guion cambió después de aprobarse. Volvé a validarlo y aprobarlo.")
    return script


PROMPT = """Sos el guionista de {name}. Escribí el guion de un Reel documental/editorial narrado en voz en off.

## Brief
- Pieza: {content_id}
- Tema: {topic}
- Pilar sugerido: {pillar} (opciones: {pillars})
- Notas: {notes}

## Marca
{brand_yaml}

## Reglas
- Español rioplatense (vos), frases cortas para leer en voz alta, sin emojis ni siglas raras en la narración.
- Entre {wmin} y {wmax} palabras narradas en total (escenas + CTA), para durar {vmin}-{vmax} s con intro y cierre.
- 5 a 10 escenas. La escena 1 abre con el hook (dato sorprendente, contraste o conflicto) en menos de 3 s.
- `hooks`: los hooks alternativos que pida la marca (script_rules.alt_hooks), incluido el elegido en `hook`.
- Cada escena con `visual.proposal`: qué se ve (persona, marca, prenda, lugar, época) y por qué.
- Cada dato verificable debe tener fuente real en `sources` (título, URL, qué respalda). Si no podés verificarlo, no lo digas.
- Visuales: `text_card` con `on_screen` (2 a 5 palabras) o `image` con `query` descriptiva. Nunca presentes una imagen generada como foto histórica real.
- Cerrá con el CTA de la marca. Caption: 2 a 4 líneas + pregunta para comentarios.

## Formato
Guardá SOLO este JSON en content/{content_id}/script.json:
{schema}
Después corré: python -m gos script {content_id} --check
"""

EXAMPLE = {
    "content_id": "<id>", "title": "...", "pillar": "<pilar>", "hook": "<primera frase>",
    "hooks": ["<hook elegido>", "<alternativo 1>", "<alternativo 2>"],
    "scenes": [{"id": 1, "text": "<narración>", "visual": {"kind": "text_card", "on_screen": "...",
                                                              "proposal": "..."}},
               {"id": 2, "text": "...", "visual": {"kind": "image", "query": "...", "images": 2,
                                                   "on_screen": "...", "proposal": "..."}}],
    "cta": "<cta>", "caption": "...", "hashtags": ["#..."],
    "sources": [{"title": "...", "url": "https://...", "claim": "..."}],
}


def build_prompt(item: Item) -> str:
    brand = load_brand(item.brand)
    public = {k: v for k, v in brand.items() if k in ("name", "premise", "market", "audience", "tone", "script_rules",
                                                      "objectives", "north_star", "pillars", "cta", "hashtags")}
    wps = brand["voice"].get("words_per_second", 2.6)
    vis = brand["visual"]
    extra = (vis["intro"]["duration"] if vis["intro"]["enabled"] else 0) + (
        vis["outro"]["duration"] if vis["outro"]["enabled"] else 0)
    vmin, vmax = brand["video"]["min_seconds"], brand["video"]["max_seconds"]
    return PROMPT.format(
        name=brand["name"], content_id=item.id, topic=item.data["topic"], pillar=item.data.get("pillar") or "elegí",
        pillars=", ".join(pillar_ids(brand)), notes=item.data.get("notes") or "-",
        brand_yaml=yaml.safe_dump(public, allow_unicode=True, sort_keys=False),
        wmin=int((vmin + 3 - extra) * wps), wmax=int((vmax - 4 - extra) * wps), vmin=vmin, vmax=vmax,
        schema=json.dumps(EXAMPLE, indent=2, ensure_ascii=False))
