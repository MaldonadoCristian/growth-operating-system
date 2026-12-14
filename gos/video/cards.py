"""Placas tipográficas de marca (intro, cierre, text_card) con Pillow. Recurso propio, sin licencias externas."""
from __future__ import annotations

import os
import subprocess
import textwrap
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont


_WIN_FONTS = {"inter": ["Inter-Bold.ttf", "Inter.ttf", "segoeuib.ttf"], "dejavu sans mono": ["consola.ttf"]}


@lru_cache(maxsize=None)
def font_path(family: str) -> str:
    """Ruta a la tipografía: fc-match en Linux/macOS; en Windows (sin fontconfig) busca en las carpetas de fuentes."""
    try:
        out = subprocess.run(["fc-match", "-f", "%{file}", family], capture_output=True, text=True).stdout.strip()
    except (FileNotFoundError, OSError):
        out = ""
    if out:
        return out
    dirs = [Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts",
            Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "Windows" / "Fonts"]
    names = _WIN_FONTS.get(family.lower(), []) + [family.replace(" ", "") + ".ttf", family.replace(" ", "") + "-Bold.ttf",
                                                  "arialbd.ttf", "segoeuib.ttf"]
    for name in names:
        for d in dirs:
            if (d / name).is_file():
                return str(d / name)
    return "DejaVuSans-Bold.ttf"


def _rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def _fit(draw: ImageDraw.ImageDraw, text: str, family: str, max_w: int, start: int, min_size: int = 60,
         max_h: int | None = None):
    size = start
    while size >= min_size:
        font = ImageFont.truetype(font_path(family), size)
        wrapped = textwrap.fill(text, width=max(6, int(max_w / (size * 0.55))))
        box = draw.multiline_textbbox((0, 0), wrapped, font=font, spacing=int(size * 0.15), align="center")
        if box[2] - box[0] <= max_w and (max_h is None or box[3] - box[1] <= max_h):
            return font, wrapped, box
        size -= 6
    font = ImageFont.truetype(font_path(family), min_size)
    wrapped = textwrap.fill(text, width=14)
    return font, wrapped, draw.multiline_textbbox((0, 0), wrapped, font=font, align="center")


def text_card(out: Path, text: str, visual: dict, width: int = 1080, height: int = 1920, subtext: str = "",
              variant: int = 0, label: str = "") -> Path:
    """Fondo con degradado de marca + texto principal. Se genera al doble de tamaño para zooms limpios."""
    pal = visual["palette"]
    W, H = width * 2, height * 2
    base, accent = _rgb(pal["secondary"]), _rgb(pal["primary"])
    img = Image.new("RGB", (W, H), base)
    glow = Image.new("RGB", (W, H), base)
    gd = ImageDraw.Draw(glow)
    cx = int(W * (0.2 + 0.6 * ((variant * 37) % 10) / 10))
    cy = int(H * (0.05 if variant % 2 else 0.95))
    gd.ellipse([cx - W * 0.7, cy - W * 0.7, cx + W * 0.7, cy + W * 0.7], fill=accent)
    img = Image.blend(img, glow.filter(ImageFilter.GaussianBlur(W // 4)), 0.8)
    d = ImageDraw.Draw(img)
    # Zona de título: 18%-56% del alto, para no chocar con los subtítulos (zona inferior).
    top = int(H * 0.18)
    d.rectangle([W * 0.1, top, W * 0.1 + 220, top + 22], fill=_rgb(pal["accent"]))
    font, wrapped, box = _fit(d, text.upper(), visual["font_title"], int(W * 0.8), 250, max_h=int(H * 0.30))
    y = top + 60
    d.multiline_text((W * 0.1, y), wrapped, font=font, fill=_rgb(pal["text"]), spacing=int(font.size * 0.12))
    if subtext:
        f2 = ImageFont.truetype(font_path(visual["font_body"]), 96)
        d.text((W * 0.1, y + (box[3] - box[1]) + 90), subtext, font=f2, fill=_rgb(pal["accent"]))
    if label:   # marca visible para recursos de prueba
        f3 = ImageFont.truetype(font_path("DejaVu Sans Mono"), 54)
        d.multiline_text((W * 0.06, H * 0.04), textwrap.fill(label, 60), font=f3, fill=(255, 80, 80))
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out, quality=92)
    return out


def cover_image(src: Path, out: Path, width: int = 1080, height: int = 1920) -> Path:
    """Recorta/escala una imagen a 9:16 (al doble de resolución) para el Ken Burns."""
    img = Image.open(src).convert("RGB")
    W, H = width * 2, height * 2
    scale = max(W / img.width, H / img.height)
    img = img.resize((int(img.width * scale + 1), int(img.height * scale + 1)), Image.LANCZOS)
    left, top = (img.width - W) // 2, (img.height - H) // 2
    img.crop((left, top, left + W, top + H)).save(out, quality=92)
    return out


def image_card(src: Path, out: Path, text: str, visual: dict, width: int = 1080, height: int = 1920,
               credit: str = "") -> Path:
    """Foto a 9:16 con degradado oscuro arriba/abajo, título de escena y crédito pequeño."""
    W, H = width * 2, height * 2
    img = Image.open(src).convert("RGB")
    scale = max(W / img.width, H / img.height)
    img = img.resize((int(img.width * scale + 1), int(img.height * scale + 1)), Image.LANCZOS)
    left, top = (img.width - W) // 2, (img.height - H) // 3     # sesgo hacia arriba: caras suelen estar arriba
    img = img.crop((left, top, left + W, top + H))
    shade = Image.new("L", (1, 256))
    light = visual.get("image_style") == "fullbleed"     # foto a pantalla completa: sólo un degradé suave abajo
    for y in range(256):     # oscuro arriba (título) y abajo (subtítulos), claro al centro
        t = y / 255
        if light:
            v = (0.25 * max(0, 1 - t / 0.2) if text else 0) + 0.55 * max(0, (t - 0.62) / 0.38) ** 1.5
        else:
            v = 0.78 * max(0, 1 - t / 0.42) ** 1.4 + 0.70 * max(0, (t - 0.55) / 0.45) ** 1.2
        shade.putpixel((0, y), int(255 * min(v, 1)))
    mask = shade.resize((W, H))
    img = Image.composite(Image.new("RGB", (W, H), _rgb(visual["palette"]["secondary"])), img, mask)
    d = ImageDraw.Draw(img)
    if text:
        top_y = int(H * 0.12)
        d.rectangle([W * 0.08, top_y, W * 0.08 + 200, top_y + 20], fill=_rgb(visual["palette"]["accent"]))
        font, wrapped, _ = _fit(d, text.upper(), visual["font_title"], int(W * 0.84), 190, max_h=int(H * 0.2))
        d.multiline_text((W * 0.08, top_y + 50), wrapped, font=font, fill=_rgb(visual["palette"]["text"]),
                         spacing=int(font.size * 0.1))
    if credit:
        f = ImageFont.truetype(font_path("Inter"), 34)
        y = H * (0.03 if light else 0.975)       # en fullbleed el crédito va arriba para no tapar subtítulos
        d.text((W * 0.04, y), credit[:150], font=f, fill=(210, 210, 210))
    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out, quality=92)
    return out
