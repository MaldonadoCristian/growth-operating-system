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
