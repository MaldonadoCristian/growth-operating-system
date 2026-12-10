"""Envoltorios mínimos de ffmpeg/ffprobe."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any


class FFmpegError(Exception):
    pass


def require_ffmpeg() -> None:
    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool):
            raise FFmpegError(f"No encuentro {tool}. Instalalo (ver docs/INSTALACION.md).")


def run(args: list[str]) -> None:
    proc = subprocess.run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args],
                          capture_output=True, text=True)
    if proc.returncode != 0:
        raise FFmpegError(proc.stderr[-2000:])


def probe(path: Path) -> dict[str, Any]:
    out = subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams",
                          str(path)], capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def probe_duration(path: Path) -> float:
    return float(probe(path)["format"]["duration"])


def loudness(path: Path) -> dict[str, float]:
    """Mide loudness integrado (LUFS) y true peak con el filtro ebur128."""
    proc = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-filter_complex",
                           "ebur128=peak=true", "-f", "null", "-"], capture_output=True, text=True)
    summary = proc.stderr.split("Summary:")[-1]
    i = re.search(r"I:\s+(-?[\d.]+) LUFS", summary)
    tp = re.search(r"Peak:\s+(-?[\d.]+) dBFS", summary)
    return {"integrated_lufs": float(i.group(1)) if i else float("nan"),
            "true_peak_db": float(tp.group(1)) if tp else float("nan")}


def measure_loudnorm(path: Path) -> dict[str, str]:
    """Primera pasada de loudnorm: devuelve las mediciones para la pasada lineal."""
    proc = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", str(path), "-af",
                           "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"],
                          capture_output=True, text=True)
    blob = proc.stderr[proc.stderr.rindex("{"):proc.stderr.rindex("}") + 1]
    return json.loads(blob)
