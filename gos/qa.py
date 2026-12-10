"""Control de calidad automático. Bloqueantes (fail) vs. avisos (warn). Publicable sólo sin fails ni warns críticos."""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

from gos.brands import load_brand
from gos.script import FACTUAL_PILLARS, assert_approved
from gos.state import Item
from gos.video.ffmpeg import loudness, probe


def run_qa(item: Item) -> dict[str, Any]:
    item.require_at_least("RENDERED")
    brand = load_brand(item.brand)
    vid = brand["video"]
    script = assert_approved(item)
    video = Path(item.data["artifacts"]["video"]["file"])
    checks: list[dict[str, Any]] = []

    def add(name: str, ok: bool, detail: str, level: str = "fail") -> None:
        checks.append({"check": name, "ok": ok, "level": level, "detail": detail})

    info = probe(video)
    v = next((s for s in info["streams"] if s["codec_type"] == "video"), None)
    a = next((s for s in info["streams"] if s["codec_type"] == "audio"), None)
    dur = float(info["format"]["duration"])
    add("video_stream", v is not None, "stream de video presente")
    if v:
        add("resolucion_9_16", (v["width"], v["height"]) == (vid["width"], vid["height"]),
            f"{v['width']}x{v['height']}")
        num, den = (int(x) for x in v["r_frame_rate"].split("/"))
        add("fps", abs(num / den - vid["fps"]) < 0.1, f"{num / den:.2f} fps")
        add("codec_h264", v["codec_name"] == "h264" and v.get("pix_fmt") == "yuv420p",
            f"{v['codec_name']} {v.get('pix_fmt')}")
    add("audio_stream", a is not None and a["codec_name"] == "aac", a["codec_name"] if a else "sin audio")
    hard_max = vid.get("hard_max_seconds", 180)      # límite de Reels; el rango de la marca es orientativo
    add("duracion", vid["min_seconds"] <= dur <= hard_max, f"{dur:.1f} s (máximo duro {hard_max} s)")
    add("duracion_objetivo", dur <= vid["max_seconds"],
        f"{dur:.1f} s (objetivo de la marca {vid['min_seconds']}-{vid['max_seconds']} s)", level="warn")
    add("peso", video.stat().st_size < 250 * 1024 * 1024, f"{video.stat().st_size / 1e6:.1f} MB")
    loud = loudness(video)
    lufs, tp = loud["integrated_lufs"], loud["true_peak_db"]
    add("loudness", not math.isnan(lufs) and -16.5 <= lufs <= -11.5, f"{lufs} LUFS (objetivo -14)")
    add("true_peak", not math.isnan(tp) and tp <= -0.5, f"{tp} dBFS", level="warn")
    add("guion_aprobado", item.data.get("voice", {}).get("approved_hash") == item.data["approval"]["hash"],
        f"aprobado por {item.data['approval']['by']}")
    manifest = json.loads(item.path("assets_manifest.json").read_text(encoding="utf-8"))
    missing = sorted({m["scene"] for m in manifest if m.get("missing_license")})
    add("licencias", not missing, f"escenas sin licencia: {missing}" if missing else "todas registradas")
    ph = sorted({m["scene"] for m in manifest if m["placeholder"]})
    add("sin_placeholders", not ph, f"escenas con imagen pendiente: {ph}" if ph else "ok", level="warn")
    ai = [m["scene"] for m in manifest if m.get("ai_generated")]
    add("ia_declarada", True, f"escenas con imágenes IA (no presentar como foto real): {ai}" if ai else "ninguna",
        level="info")
    if script.pillar in FACTUAL_PILLARS:
        add("fuentes", bool(script.sources), f"{len(script.sources)} fuentes")
    publishable_voice = item.data.get("voice", {}).get("publishable", False)
    add("voz_real", publishable_voice, "ElevenLabs (clon)" if publishable_voice else
        "voz de PRUEBA offline: no publicable", level="warn")

    fails = [c for c in checks if not c["ok"] and c["level"] == "fail"]
    warns = [c for c in checks if not c["ok"] and c["level"] == "warn"]
    report = {"passed": not fails, "publishable": not fails and not warns, "checks": checks,
              "loudness": loud, "duration": round(dur, 2)}
    item.path("qa_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    lines = [f"# QA · {item.id}", "", f"**Resultado:** {'APROBADO' if report['passed'] else 'RECHAZADO'}"
             f" · Publicable: {'sí' if report['publishable'] else 'no'}", "", "| Check | Estado | Detalle |",
             "|---|---|---|"]
    icon = {True: "✅", False: {"fail": "❌", "warn": "⚠️", "info": "ℹ️"}}
    for c in checks:
        mark = icon[True] if c["ok"] else icon[False][c["level"]]
        lines.append(f"| {c['check']} | {mark} | {c['detail']} |")
    item.path("qa_report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    item.transition("QA_PASSED" if report["passed"] else "QA_FAILED",
                    note=f"{len(fails)} fallas, {len(warns)} avisos")
    return report
