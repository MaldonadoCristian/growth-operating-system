"""Subtítulos ASS estilo Reels: grupos de N palabras con la palabra actual resaltada."""
from __future__ import annotations

from pathlib import Path
from typing import Any


def ass_color(hex_color: str, alpha: int = 0) -> str:
    h = hex_color.lstrip("#")
    r, g, b = h[0:2], h[2:4], h[4:6]
    return f"&H{alpha:02X}{b}{g}{r}".upper()


def ts(seconds: float) -> str:
    seconds = max(seconds, 0)
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    return f"{int(h)}:{int(m):02d}:{s:05.2f}"


def _clean(word: str, upper: bool) -> str:
    w = word.replace("{", "").replace("}", "").replace("\\", "")
    return w.upper() if upper else w


def build_ass(words: list[dict[str, Any]], style: dict[str, Any], offset: float, width: int, height: int,
              until: float | None = None) -> str:
    n = int(style.get("words_per_line", 3))
    upper = bool(style.get("uppercase", False))
    margin_v = int(height * (1 - style.get("position_y", 0.7)))
    header = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Reel,{style.get('font', 'Inter Black')},{style.get('size', 76)},{ass_color(style.get('primary', '#FFFFFF'))},&H000000FF,{ass_color(style.get('outline', '#000000'))},&H64000000,{-1 if style.get('bold', True) else 0},0,0,0,100,100,0,0,1,{style.get('outline_width', 6)},{style.get('shadow', 2)},2,80,80,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    hl = ass_color(style.get("highlight", "#FFD400"))
    karaoke = bool(style.get("karaoke", True))       # False: frase entera sin resaltar palabra (estilo documental)
    pop = int(style.get("pop", 108))
    events = []
    max_chars = int(style.get("max_chars", 18 if upper else 22))
    groups, cur = [], []
    for w in words:   # cortar por cantidad de palabras, largo de línea y fin de frase
        if cur and (len(cur) >= n or len(" ".join(x["word"] for x in cur + [w])) > max_chars):
            groups.append(cur)
            cur = []
        cur.append(w)
        if w["word"][-1] in ".?!:":
            groups.append(cur)
            cur = []
    if cur:
        groups.append(cur)
    for gi, group in enumerate(groups):
        next_group_start = groups[gi + 1][0]["start"] if gi + 1 < len(groups) else None
        for wi, w in enumerate(group):
            start = w["start"]
            if wi + 1 < len(group):
                end = group[wi + 1]["start"]
            else:
                end = next_group_start if next_group_start is not None else w["end"] + 0.4
                end = min(end, w["end"] + 0.6)
            if until is not None:
                end = min(end, until)
            if end <= start:
                continue
            parts = []
            for wj, other in enumerate(group):
                txt = _clean(other["word"], upper)
                parts.append(f"{{\\c{hl}\\fscx{pop}\\fscy{pop}}}{txt}{{\\r}}" if wj == wi and karaoke else txt)
            events.append(f"Dialogue: 0,{ts(start + offset)},{ts(end + offset)},Reel,,0,0,0,,{' '.join(parts)}")
    return header + "\n".join(events) + "\n"


def write_ass(path: Path, *args, **kwargs) -> Path:
    path.write_text(build_ass(*args, **kwargs), encoding="utf-8")
    return path
