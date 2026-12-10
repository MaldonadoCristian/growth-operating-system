"""Generación de narración: guardias de aprobación, caché por hash, topes y registro de consumo."""
from __future__ import annotations

import csv
import re
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from gos import config
from gos.brands import load_brand
from gos.script import assert_approved, narration_text
from gos.state import Item, sha256_json
from gos.voice.providers import VoiceError, get_provider

LEDGER_FIELDS = ["at", "month", "content_id", "provider", "model", "chars", "billed_chars", "cache_hit"]


def ledger_path() -> Path:
    return config.DATA_DIR / "voice_usage.csv"


def month_usage(provider: str = "elevenlabs", month: str | None = None) -> int:
    month = month or datetime.now(timezone.utc).strftime("%Y-%m")
    path = ledger_path()
    if not path.exists():
        return 0
    with path.open(encoding="utf-8") as f:
        return sum(int(r["billed_chars"]) for r in csv.DictReader(f)
                   if r["month"] == month and r["provider"] == provider and r["cache_hit"] == "0")


def record(row: dict[str, Any]) -> None:
    path = ledger_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    new = not path.exists()
    with path.open("a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=LEDGER_FIELDS)
        if new:
            w.writeheader()
        w.writerow(row)


def generate(item: Item, provider_name: str | None = None, dry_run: bool = False) -> dict[str, Any]:
    item.require_at_least("SCRIPT_APPROVED")
    script = assert_approved(item)
    brand = load_brand(item.brand)
    provider = get_provider(provider_name)
    text = narration_text(script)
    identity = provider.identity(brand["voice"])
    key = sha256_json({"text": text, **identity})
    cache_dir = config.CACHE_DIR / "voice"
    cached_mp3, cached_meta = cache_dir / f"{key}.mp3", cache_dir / f"{key}.json"
    month = datetime.now(timezone.utc).strftime("%Y-%m")
    info = {"provider": provider.name, "chars": len(text), "cache_key": key[:12],
            "cache_hit": cached_mp3.exists() and cached_meta.exists()}

    if provider.billable and not info["cache_hit"]:
        per_item = config.env_int("ELEVENLABS_MAX_CHARS_PER_ITEM", int(brand["voice"].get("max_chars_per_item", 1200)))
        monthly = config.env_int("ELEVENLABS_MONTHLY_CHAR_LIMIT", 25000)
        used = month_usage(provider.name, month)
        info.update(month_used=used, month_limit=monthly)
        if len(text) > per_item:
            raise VoiceError(f"El guion tiene {len(text)} caracteres y el tope por pieza es {per_item}.")
        if used + len(text) > monthly:
            raise VoiceError(f"Superaría el tope mensual: {used}+{len(text)} > {monthly} caracteres.")
    if dry_run:
        info["dry_run"] = True
        return info

    if info["cache_hit"]:
        audio, meta = cached_mp3.read_bytes(), json.loads(cached_meta.read_text(encoding="utf-8"))
        billed = 0
    else:
        res = provider.synthesize(text, brand["voice"])
        audio, billed = res.audio, res.billed_chars
        meta = {"words": res.words, "timing_source": res.timing_source, "identity": {
            k: v for k, v in identity.items() if k != "voice_id"}}
        cache_dir.mkdir(parents=True, exist_ok=True)
        cached_mp3.write_bytes(audio)
        cached_meta.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")

    out_dir = item.path("audio")
    out_dir.mkdir(exist_ok=True)
    (out_dir / "narration.mp3").write_bytes(audio)
    (out_dir / "words.json").write_text(json.dumps(meta["words"], indent=1, ensure_ascii=False), encoding="utf-8")
    record({"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "month": month, "content_id": item.id,
            "provider": provider.name, "model": identity.get("model", identity.get("voice", "")),
            "chars": len(text), "billed_chars": billed, "cache_hit": int(info["cache_hit"])})
    item.data["voice"] = {"provider": provider.name, "approved_hash": item.data["approval"]["hash"],
                          "timing_source": meta["timing_source"], "chars": len(text), "billed_chars": billed,
                          "cache_key": key[:12], "publishable": provider.name != "offline"}
    if item.state != "VOICED":  # re-ejecutar invalida las etapas posteriores
        item.transition("VOICED", note=f"narración {provider.name}{' (caché)' if info['cache_hit'] else ''}")
    else:
        item.save()
    info["billed_chars"] = billed
    return info


def load_transcript_words(path: str, expected: int) -> list[dict[str, Any]]:
    """Lee palabras con tiempos de una transcripción (ElevenLabs Scribe: {"words": [{text,type,start,end}]})."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    raw = data.get("words", data) if isinstance(data, dict) else data
    words = [{"word": w.get("text") or w.get("word"), "start": float(w["start"]), "end": float(w["end"])}
             for w in raw if w.get("type", "word") == "word"
             and not re.fullmatch(r"\[[^\]]*\]", (w.get("text") or w.get("word") or "").strip())]
    if len(words) != expected:
        raise VoiceError(f"La transcripción tiene {len(words)} palabras y el guion {expected}: no coinciden.")
    return words


def import_audio(item: Item, mp3_path: str, billed: int | None = None,
                 words_path: str | None = None) -> dict[str, Any]:
    """Importa una narración generada con el conector de ElevenLabs (u otra vía) para el guion aprobado.

    Mismas guardias que generate(): exige aprobación vigente y registra el consumo en el ledger.
    Los tiempos por palabra se estiman anclando cada frase a los silencios reales del audio.
    """
    import shutil

    from gos.video.ffmpeg import probe_duration
    from gos.voice.alignment import anchored_word_timings, detect_pauses

    item.require_at_least("SCRIPT_APPROVED")
    script = assert_approved(item)
    src = Path(mp3_path)
    if not src.exists():
        raise VoiceError(f"No existe {src}")
    text = narration_text(script)
    out_dir = item.path("audio")
    out_dir.mkdir(exist_ok=True)
    dest = out_dir / "narration.mp3"
    shutil.copyfile(src, dest)
    duration = probe_duration(dest)
    if words_path:   # tiempos reales por palabra (transcripción)
        words = load_transcript_words(words_path, len(text.split()))
        timing = "transcript"
    else:
        words = anchored_word_timings(text, duration, detect_pauses(dest))
        timing = "anchored"
    (out_dir / "words.json").write_text(json.dumps(words, indent=1, ensure_ascii=False), encoding="utf-8")
    month = datetime.now(timezone.utc).strftime("%Y-%m")
    billed = len(text) if billed is None else billed
    record({"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "month": month, "content_id": item.id,
            "provider": "elevenlabs", "model": "import", "chars": len(text), "billed_chars": billed, "cache_hit": 0})
    item.data["voice"] = {"provider": "elevenlabs-import", "approved_hash": item.data["approval"]["hash"],
                          "timing_source": timing, "chars": len(text), "billed_chars": billed,
                          "publishable": True, "duration": round(duration, 2)}
    if item.state != "VOICED":
        item.transition("VOICED", note="narración importada (ElevenLabs)")
    else:
        item.save()
    return {"duration": round(duration, 2), "words": len(words), "billed_chars": billed}
