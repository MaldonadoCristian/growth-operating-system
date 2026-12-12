"""Motor de render FFmpeg: Ken Burns por escena, transiciones, subtítulos, música con ducking, intro y cierre."""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from gos import config
from gos.brands import load_brand, resolve_asset
from gos.script import assert_approved, words as split_words
from gos.state import Item
from gos.video.cards import font_path, text_card
from gos.video.ffmpeg import measure_loudnorm, probe_duration, require_ffmpeg, run
from gos.video.music import generate_bed
from gos.video.subtitles import write_ass

DEFAULT_MUSIC = config.ASSETS_DIR / "music" / "gos_ambient_pulse.m4a"



def _ff_path(path) -> str:
    """Ruta apta para un filtro de ffmpeg: barras normales y el ':' de la unidad de Windows escapado."""
    return str(path).replace("\\", "/").replace(":", "\\:")

def scene_boundaries(scene_texts: list[str], words: list[dict[str, Any]]) -> list[float]:
    """Inicio (s) de cada escena y del CTA, alineado a la narración real por conteo de palabras."""
    starts, idx = [], 0
    for text in scene_texts:
        starts.append(words[min(idx, len(words) - 1)]["start"] if idx else 0.0)
        idx += len(split_words(text))
    starts.append(words[min(idx, len(words) - 1)]["start"])   # inicio del CTA
    return starts


def _kenburns(img: Path, out: Path, seconds: float, fps: int, w: int, h: int, zoom: float, variant: int) -> None:
    frames = max(int(round(seconds * fps)), 2)
    z_in = f"1+{zoom}*on/{frames}"
    z_out = f"1+{zoom}-{zoom}*on/{frames}"
    z = z_in if variant % 2 == 0 else z_out
    x = ["iw/2-(iw/zoom/2)", "(iw-iw/zoom)*on/{f}", "(iw-iw/zoom)*(1-on/{f})"][variant % 3].format(f=frames)
    run(["-i", str(img), "-vf",
         f"zoompan=z='{z}':x='{x}':y='ih/2-(ih/zoom/2)':d={frames}:s={w}x{h}:fps={fps},format=yuv420p",
         "-frames:v", str(frames), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", str(out)])


def render(item: Item) -> dict[str, Any]:
    require_ffmpeg()
    item.require_at_least("ASSETS_READY")
    script = assert_approved(item)
    if item.data.get("voice", {}).get("approved_hash") != item.data["approval"]["hash"]:
        raise RuntimeError("La narración no corresponde al guion aprobado. Regenerá la voz.")
    brand = load_brand(item.brand)
    vis, vid, mus = brand["visual"], brand["video"], brand.get("music", {})
    W, H, fps = vid["width"], vid["height"], vid["fps"]
    build, audio = item.path("build"), item.path("audio", "narration.mp3")
    words = json.loads(item.path("audio", "words.json").read_text(encoding="utf-8"))
    nar_dur = probe_duration(audio)
    intro = vis["intro"]["duration"] if vis["intro"]["enabled"] else 0.0
    outro_tail = vis["outro"]["duration"] if vis["outro"]["enabled"] else 0.6
    T = float(vis["motion"].get("transition_duration", 0.35))
    zoom = float(vis["motion"].get("zoom", 0.1))

    starts = scene_boundaries([s.text for s in script.scenes], words)
    total = intro + nar_dur + outro_tail
    # Segmentos: (imagen, duración visible)
    segments: list[tuple[Path, float]] = []
    if intro:
        segments.append((text_card(build / "intro.jpg", vis["intro"]["text"], vis, W, H), intro))
    for i, scene in enumerate(script.scenes):
        dur = starts[i + 1] - starts[i]
        imgs = sorted([*build.glob(f"scene_{scene.id:02d}_*.jpg"), *build.glob(f"scene_{scene.id:02d}_*.motion.json")])
        if not imgs:
            raise RuntimeError(f"Falta el visual de la escena {scene.id}: corré `gos assets` primero.")
        for img in imgs:     # varias imágenes reparten la duración de la escena
            segments.append((img, dur / len(imgs)))
    if vis["outro"]["enabled"]:
        outro_img = text_card(build / "outro.jpg", vis["outro"]["text"], vis, W, H, subtext=vis["outro"]["subtext"])
        segments.append((outro_img, total - intro - starts[-1]))
    else:   # sin cierre: la última escena se extiende hasta el final
        img, d = segments[-1]
        segments[-1] = (img, d + total - intro - starts[-1])

    clips = []
    for k, (img, dur) in enumerate(segments):
        clip = build / f"clip_{k:02d}.mp4"
        extra = T if k < len(segments) - 1 else 0
        if img.name.endswith(".motion.json"):
            from gos.video.motion import render_motion
            render_motion(json.loads(img.read_text(encoding="utf-8")), vis, clip, dur + extra, fps, W, H)
        else:
            _kenburns(img, clip, dur + extra, fps, W, H, zoom, k)
        clips.append(clip)

    # Cadena de transiciones (offset = suma de duraciones visibles previas).
    args: list[str] = []
    for c in clips:
        args += ["-i", str(c)]
    chain, prev, offset = [], "[0:v]", 0.0
    for k in range(1, len(clips)):
        offset += segments[k - 1][1]
        label = f"[x{k}]"
        chain.append(f"{prev}[{k}:v]xfade=transition={vis['motion'].get('transition', 'fade')}:"
                     f"duration={T}:offset={offset:.3f}{label}")
        prev = label
    silent = build / "video_silent.mp4"
    if chain:
        run(args + ["-filter_complex", ";".join(chain), "-map", prev, "-c:v", "libx264", "-preset", "veryfast",
                    "-crf", "16", "-r", str(fps), str(silent)])
    else:
        clips[0].replace(silent)

    subs = write_ass(build / "subs.ass", words, vis["subtitles"], intro, W, H, until=starts[-1] + 30)
    music = resolve_asset(brand, mus.get("default")) or DEFAULT_MUSIC
    if not music.exists():
        generate_bed(music)
    fonts_dir = str(Path(font_path(vis["subtitles"].get("font", "Inter"))).parent)
    ms = int(intro * 1000)
    vol = mus.get("volume_db", -20)
    # 1) Mezcla narración + música con ducking.
    fc = (f"[0:a]aresample=48000,adelay={ms}|{ms},apad,atrim=0:{total:.3f}[nar];"
          f"[nar]asplit[n1][n2];"
          f"[1:a]aresample=48000,atrim=0:{total:.3f},volume={vol}dB,"
          f"afade=t=in:d=0.8,afade=t=out:st={max(total - 1.5, 0):.3f}:d=1.5[m];")
    if mus.get("duck", True):
        fc += "[m][n2]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350[md];"
    else:
        fc += "[m]anull[md];[n2]anullsink;"
    fc += "[n1][md]amix=inputs=2:duration=first:normalize=0[a]"
    mix = build / "mix.wav"
    run(["-i", str(audio), "-stream_loop", "-1", "-i", str(music), "-filter_complex", fc, "-map", "[a]",
         "-t", f"{total:.3f}", "-ac", "2", str(mix)])
    # 2) Loudness en dos pasadas (objetivo Reels: -14 LUFS, pico -1.5 dBTP).
    m = measure_loudnorm(mix)
    ln = (f"loudnorm=I=-14:TP=-1.5:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:"
          f"measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:offset={m['target_offset']}:"
          f"linear=true,aresample=48000")
    config.OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    final = config.OUTPUT_DIR / f"{item.id}.mp4"
    look = film_look(brand.get("visual", {}).get("look"))
    run(["-i", str(silent), "-i", str(mix), "-filter_complex",
         f"[0:v]{look}subtitles='{_ff_path(subs)}':fontsdir='{_ff_path(fonts_dir)}',"
         f"scale=out_range=tv,format=yuv420p[v];[1:a]{ln}[a]",
         "-map", "[v]", "-map", "[a]", "-t", f"{total:.3f}", "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-maxrate", "10M", "-bufsize", "20M",
         "-profile:v", "high", "-pix_fmt", "yuv420p", "-color_range", "tv", "-r", str(fps), "-c:a", "aac", "-b:a", "192k",
         "-movflags", "+faststart", str(final)])
    for c in clips:
        c.unlink(missing_ok=True)
    info = {"file": str(final), "duration": round(probe_duration(final), 2), "segments": len(segments),
            "music": str(music.relative_to(config.ROOT)) if music.is_relative_to(config.ROOT) else str(music)}
    item.set_artifact("video", info)
    if item.state != "RENDERED":  # re-ejecutar invalida las etapas posteriores
        item.transition("RENDERED", note=f"{info['duration']} s")
    return info


def film_look(look: dict[str, Any] | None) -> str:
    """Filtro ffmpeg de 'look de película' (antes de los subtítulos, para que el texto quede limpio)."""
    if not look:
        return ""
    parts = []
    eq = []
    if "contrast" in look:
        eq.append(f"contrast={look['contrast']}")
    if "saturation" in look:
        eq.append(f"saturation={look['saturation']}")
    if eq:
        parts.append("eq=" + ":".join(eq))
    if look.get("warmth"):
        w = float(look["warmth"])
        parts.append(f"colorbalance=rm={w:.3f}:bm={-w:.3f}:rh={w/2:.3f}:bh={-w/2:.3f}")
    if look.get("vignette"):
        parts.append("vignette=PI/5")
    if look.get("grain"):
        parts.append(f"noise=alls={int(look['grain'])}:allf=t")
    return ",".join(parts) + "," if parts else ""


def safe_name(text: str) -> str:
    return re.sub(r"[^\w.-]", "_", text)
