"""Convierte alineaciones por carácter en tiempos por palabra, o los estima."""
from __future__ import annotations

import re
from typing import Any


def words_from_char_alignment(alignment: dict[str, Any]) -> list[dict[str, Any]]:
    chars = alignment["characters"]
    starts = alignment["character_start_times_seconds"]
    ends = alignment["character_end_times_seconds"]
    out, buf, w_start, w_end = [], "", None, None
    for ch, s, e in zip(chars, starts, ends):
        if ch.isspace():
            if buf:
                out.append({"word": buf, "start": w_start, "end": w_end})
            buf, w_start = "", None
            continue
        if not buf:
            w_start = s
        buf += ch
        w_end = e
    if buf:
        out.append({"word": buf, "start": w_start, "end": w_end})
    return out


def estimate_word_timings(text: str, duration: float, lead: float = 0.05) -> list[dict[str, Any]]:
    """Reparte la duración según largo de palabra y pausas de puntuación (para la voz de prueba)."""
    tokens = [t for t in re.split(r"\s+", text.strip()) if t]
    weights = []
    for t in tokens:
        w = 0.35 + 0.08 * len(re.sub(r"\W", "", t))
        if t[-1] in ".!?":
            w += 0.45
        elif t[-1] in ",;:":
            w += 0.2
        weights.append(w)
    usable = max(duration - lead * 2, 0.1)
    scale = usable / sum(weights)
    out, t0 = [], lead
    for tok, w in zip(tokens, weights):
        out.append({"word": tok, "start": round(t0, 3), "end": round(t0 + w * scale * 0.85, 3)})
        t0 += w * scale
    return out


def detect_pauses(audio_path, noise_db: int = -32, min_len: float = 0.18) -> list[tuple[float, float]]:
    """Silencios de la narración (inicio, fin) con ffmpeg silencedetect."""
    import subprocess

    proc = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(audio_path), "-af",
                           f"silencedetect=noise={noise_db}dB:d={min_len}", "-f", "null", "-"],
                          capture_output=True, text=True)
    starts = [float(x) for x in re.findall(r"silence_start: (-?[\d.]+)", proc.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end: (-?[\d.]+)", proc.stderr)]
    return list(zip(starts, ends))


def anchored_word_timings(text: str, duration: float, pauses: list[tuple[float, float]]) -> list[dict[str, Any]]:
    """Estimación por frase: cada fin de frase se ancla al silencio real más cercano a su posición esperada."""
    tokens = [t for t in re.split(r"\s+", text.strip()) if t]
    sentences, cur = [], []
    for t in tokens:
        cur.append(t)
        if t[-1] in ".!?:":
            sentences.append(cur)
            cur = []
    if cur:
        sentences.append(cur)
    inner = [p for p in pauses if 0.05 < p[0] < duration - 0.1]
    lead = pauses[0][1] if pauses and pauses[0][0] <= 0.02 else 0.0
    total_chars = sum(len(" ".join(s)) for s in sentences)
    bounds, acc, last_idx = [], 0, -1
    for s in sentences[:-1]:
        acc += len(" ".join(s))
        expected = lead + (duration - lead) * acc / total_chars
        best = None
        for i, p in enumerate(inner):
            if i <= last_idx:
                continue
            mid = (p[0] + p[1]) / 2
            if best is None or abs(mid - expected) < abs((inner[best][0] + inner[best][1]) / 2 - expected):
                best = i
        if best is not None and abs((inner[best][0] + inner[best][1]) / 2 - expected) < 2.5:
            bounds.append(inner[best])
            last_idx = best
        else:
            bounds.append((expected, expected))
    out, seg_start = [], lead
    for i, s in enumerate(sentences):
        seg_end = bounds[i][0] if i < len(bounds) else duration
        span = max(seg_end - seg_start, 0.2)
        for w in estimate_word_timings(" ".join(s), span, lead=0.0):
            out.append({"word": w["word"], "start": round(seg_start + w["start"], 3),
                        "end": round(seg_start + w["end"], 3)})
        if i < len(bounds):
            seg_start = bounds[i][1]
    return out
