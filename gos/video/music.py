"""Genera una cama musical propia (síntesis con ffmpeg) para pruebas y como recurso libre de derechos."""
from __future__ import annotations

from pathlib import Path

from gos.video.ffmpeg import run

# Acordes (Hz) de una progresión menor simple, 4 s cada uno.
CHORDS = [(220.0, 261.63, 329.63), (174.61, 220.0, 261.63), (196.0, 246.94, 293.66), (164.81, 207.65, 246.94)]


def generate_bed(out: Path, seconds: int = 64) -> Path:
    out.parent.mkdir(parents=True, exist_ok=True)
    terms = []
    for i, chord in enumerate(CHORDS):
        gate = f"between(mod(t,16),{i * 4},{i * 4 + 4})"
        tones = "+".join(f"sin(2*PI*{f}*t)+0.4*sin(2*PI*{f * 2}*t)" for f in chord)
        terms.append(f"{gate}*({tones})")
    pad = f"0.05*({'+'.join(terms)})*(0.75+0.25*sin(2*PI*0.25*t))"
    pulse = "0.18*sin(2*PI*55*t)*exp(-12*mod(t,0.5))"
    expr = f"{pad}+{pulse}"
    run(["-f", "lavfi", "-i", f"aevalsrc='{expr}|{expr}':s=44100:d={seconds}",
         "-af", "lowpass=f=2400,afade=t=in:d=2,afade=t=out:st=" + str(seconds - 2) + ":d=2,loudnorm=I=-20",
         "-c:a", "aac", "-b:a", "160k", str(out)])
    return out
