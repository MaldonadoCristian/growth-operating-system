"""Animaciones de marca (motion graphics) generadas cuadro a cuadro con Pillow y codificadas con FFmpeg.

Tipos: kinetic (frases que entran), counter (número que cuenta), swatches (grilla de colores que aparece),
list (palabras que se suceden), timeline (línea de tiempo que se dibuja). Recurso propio: sin licencias externas.
"""
from __future__ import annotations

import math
import re
import subprocess
from pathlib import Path
from typing import Any, Callable

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from gos.video.cards import _fit, _rgb, font_path

# Paleta de 24 colores tipo "chomba clásica" (genérica, no tomada de ninguna marca).
SWATCH_COLORS = ["#0B1F3A", "#1C3F94", "#4F86C6", "#9CC3E6", "#C8102E", "#7A1F2B", "#E35D6A", "#F4A6B7",
                 "#0F5132", "#2E8B57", "#8FBC8F", "#C5E1A5", "#F2C14E", "#F28C28", "#FFD8A8", "#FFF4D6",
                 "#FFFFFF", "#D9D9D9", "#8C8C8C", "#2B2B2B", "#5B3A29", "#A0522D", "#6A4C93", "#B39DDB"]


def ease_out(t: float) -> float:
    t = min(max(t, 0.0), 1.0)
    return 1 - (1 - t) ** 3


def ease_in_out(t: float) -> float:
    t = min(max(t, 0.0), 1.0)
    return 3 * t * t - 2 * t * t * t


def _photo_background(path: str, w: int, h: int) -> Image.Image:
    """Foto de la misma pieza, desenfocada y oscurecida: el texto se lee y la escena no queda vacía."""
    from PIL import ImageEnhance
    img = Image.open(path).convert("RGB")
    sc = max(w / img.width, h / img.height)
    img = img.resize((int(img.width * sc + 1), int(img.height * sc + 1)))
    l, t = (img.width - w) // 2, (img.height - h) // 2
    img = img.crop((l, t, l + w, t + h)).filter(ImageFilter.GaussianBlur(w // 40))
    return ImageEnhance.Brightness(ImageEnhance.Color(img).enhance(0.6)).enhance(0.32)


def _background(visual: dict, w: int, h: int, variant: int, photo: str | None = None) -> Image.Image:
    if photo and Path(photo).exists():
        return _photo_background(photo, w, h)
    pal = visual["palette"]
    base, accent = _rgb(pal["secondary"]), _rgb(pal["primary"])
    img = Image.new("RGB", (w, h), base)
    glow = Image.new("RGB", (w, h), base)
    d = ImageDraw.Draw(glow)
    cx = int(w * (0.2 + 0.6 * ((variant * 37) % 10) / 10))
    cy = int(h * (0.05 if variant % 2 else 0.95))
    d.ellipse([cx - w * 0.7, cy - w * 0.7, cx + w * 0.7, cy + w * 0.7], fill=accent)
    return Image.blend(img, glow.filter(ImageFilter.GaussianBlur(w // 4)), 0.8)


def _font(family: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(font_path(family), size)


def _alpha_text(base: Image.Image, xy, text, font, fill, alpha: float, spacing: int = 0) -> None:
    if alpha <= 0:
        return
    layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).multiline_text(xy, text, font=font, fill=(*fill, int(255 * min(alpha, 1))),
                                         spacing=spacing)
    base.paste(layer, (0, 0), layer)


def _accent_bar(d: ImageDraw.ImageDraw, visual: dict, x: int, y: int, progress: float, w: int = 110) -> None:
    d.rectangle([x, y, x + int(w * ease_out(progress)), y + 12], fill=_rgb(visual["palette"]["accent"]))


# --- tipos ---------------------------------------------------------------------------------------
def kinetic(params: dict, visual: dict, W: int, H: int) -> Callable[[float, float], Image.Image]:
    lines: list[str] = params.get("lines") or [params.get("text", "")]
    hl = set(params.get("highlight", [len(lines) - 1]))
    bg = _background(visual, W, H, params.get("variant", 1), params.get("bg_image"))
    d0 = ImageDraw.Draw(bg)
    size = 150
    while size > 70:
        f = _font(visual["font_title"], size)
        if all(d0.textlength(l.upper(), font=f) <= W * 0.84 for l in lines) and len(lines) * size * 1.1 < H * 0.42:
            break
        size -= 6
    font = _font(visual["font_title"], size)

    def frame(t: float, dur: float) -> Image.Image:
        img = bg.copy()
        d = ImageDraw.Draw(img)
        _accent_bar(d, visual, int(W * 0.08), int(H * 0.16), t / 0.4)
        step = min(0.45, dur * 0.6 / max(len(lines), 1))
        for i, line in enumerate(lines):
            p = ease_out((t - 0.1 - i * step) / 0.35)
            y = int(H * 0.19 + i * size * 1.08 + (1 - p) * 60)
            color = _rgb(visual["palette"]["accent"] if i in hl else visual["palette"]["text"])
            _alpha_text(img, (int(W * 0.08), y), line.upper(), font, color, p)
        return img
    return frame


def counter(params: dict, visual: dict, W: int, H: int) -> Callable[[float, float], Image.Image]:
    if "to" not in params:
        # Guiones del Core: el número viene en lines[0] ("38" o "38 camisetas") y la etiqueta en el resto.
        lines = [str(x) for x in params.get("lines") or []]
        m = re.fullmatch(r"\s*(\d{1,3}(?:[.,]\d{3})*|\d+)\s*(.*)", lines[0]) if lines else None
        if not m:   # "US$9,3 millones" no es un conteo entero: se muestra como texto animado
            return kinetic({**params, "type": "kinetic", "lines": lines or ["—"]}, visual, W, H)
        params = {**params, "to": int(re.sub(r"[.,]", "", m.group(1))),
                  "label": params.get("label") or " ".join(x for x in [m.group(2), *lines[1:]] if x)}
    start, end = int(params.get("from", 0)), int(params.get("to", 100))
    label = params.get("label", "")
    bg = _background(visual, W, H, params.get("variant", 2))
    big = _font(visual["font_title"], params.get("size", 300))
    small = _font(visual["font_body"], 72)

    def frame(t: float, dur: float) -> Image.Image:
        img = bg.copy()
        d = ImageDraw.Draw(img)
        p = ease_in_out(t / max(min(dur * 0.55, 2.2), 0.3))
        value = round(start + (end - start) * p)
        _accent_bar(d, visual, int(W * 0.08), int(H * 0.16), t / 0.4)
        d.text((int(W * 0.08), int(H * 0.19)), str(value), font=big, fill=_rgb(visual["palette"]["text"]))
        _alpha_text(img, (int(W * 0.08), int(H * 0.19 + big.size * 1.08)), label.upper(), small,
                    _rgb(visual["palette"]["accent"]), ease_out((t - 0.6) / 0.4))
        return img
    return frame


def swatches(params: dict, visual: dict, W: int, H: int) -> Callable[[float, float], Image.Image]:
    n = int(params.get("count", 24))
    colors = (params.get("colors") or SWATCH_COLORS)[:n]
    cols = int(params.get("cols", 6))
    rows = math.ceil(n / cols)
    label = params.get("label", "")
    bg = _background(visual, W, H, params.get("variant", 3))
    gap, left = 18, int(W * 0.08)
    size = 110
    while label and size > 56 and ImageDraw.Draw(bg).textlength(label.upper(), font=_font(visual["font_title"], size)) > W * 0.84:
        size -= 4
    font = _font(visual["font_title"], size)
    cell = int((W - 2 * left - gap * (cols - 1)) / cols)
    top = int(H * 0.17) + (130 if label else 0)

    def frame(t: float, dur: float) -> Image.Image:
        img = bg.copy()
        d = ImageDraw.Draw(img)
        if label:
            _alpha_text(img, (left, int(H * 0.15)), label.upper(), font, _rgb(visual["palette"]["text"]),
                        ease_out(t / 0.4))
        reveal = max(min(dur * 0.6, 2.4), 0.6)
        for i, c in enumerate(colors):
            p = ease_out((t - 0.2 - i * reveal / n) / 0.25)
            if p <= 0:
                continue
            r, col = divmod(i, cols)
            cx, cy = left + col * (cell + gap) + cell / 2, top + r * (cell + gap) + cell / 2
            half = cell / 2 * (0.6 + 0.4 * p)
            d.rounded_rectangle([cx - half, cy - half, cx + half, cy + half], radius=int(cell * 0.12),
                                fill=_rgb(c), outline=(255, 255, 255) if c in ("#0B1F3A", "#2B2B2B") else None)
        return img
    return frame


def word_list(params: dict, visual: dict, W: int, H: int) -> Callable[[float, float], Image.Image]:
    items: list[str] = params.get("items", [])
    bg = _background(visual, W, H, params.get("variant", 4))
    d0 = ImageDraw.Draw(bg)
    size = 200
    while size > 80 and max(d0.textlength(i.upper(), font=_font(visual["font_title"], size)) for i in items) > W * 0.84:
        size -= 8
    font = _font(visual["font_title"], size)
    small = _font(visual["font_title"], 64)

    def frame(t: float, dur: float) -> Image.Image:
        img = bg.copy()
        d = ImageDraw.Draw(img)
        _accent_bar(d, visual, int(W * 0.08), int(H * 0.16), t / 0.4)
        per = dur / max(len(items), 1)
        idx = min(int(t / per), len(items) - 1)
        local = t - idx * per
        p = ease_out(local / 0.25)
        # palabras ya dichas, chicas y tenues, apiladas abajo del título
        for j in range(idx):
            _alpha_text(img, (int(W * 0.08), int(H * 0.36 + j * 74)), items[j].upper(), small,
                        _rgb(visual["palette"]["text"]), 0.35)
        _alpha_text(img, (int(W * 0.08), int(H * 0.19 + (1 - p) * 50)), items[idx].upper(), font,
                    _rgb(visual["palette"]["accent"]), p)
        return img
    return frame


def timeline(params: dict, visual: dict, W: int, H: int) -> Callable[[float, float], Image.Image]:
    a, b = str(params.get("from", "")), str(params.get("to", ""))
    caption = params.get("caption", "")
    bg = _background(visual, W, H, params.get("variant", 5))
    big = _font(visual["font_title"], 130)
    y = int(H * 0.30)
    x0, x1 = int(W * 0.1), int(W * 0.9)

    def frame(t: float, dur: float) -> Image.Image:
        img = bg.copy()
        d = ImageDraw.Draw(img)
        p = ease_in_out((t - 0.3) / max(min(dur * 0.6, 2.5), 0.5))
        acc, txt = _rgb(visual["palette"]["accent"]), _rgb(visual["palette"]["text"])
        d.line([x0, y, x0 + (x1 - x0) * p, y], fill=acc, width=10)
        d.ellipse([x0 - 22, y - 22, x0 + 22, y + 22], fill=acc)
        _alpha_text(img, (x0 - 20, y - 190), a, big, txt, ease_out(t / 0.3))
        if p >= 0.98:
            d.ellipse([x1 - 22, y - 22, x1 + 22, y + 22], fill=acc)
        wb = d.textlength(b, font=big)
        _alpha_text(img, (int(x1 - wb + 20), y - 190), b, big, txt, ease_out((p - 0.85) / 0.15))
        if caption:
            cf, wrapped, _ = _fit(d, caption.upper(), visual["font_title"], int(W * 0.8), 84, min_size=48,
                                  max_h=int(H * 0.2))
            _alpha_text(img, (x0, y + 70), wrapped, cf, txt, ease_out((t - 0.5) / 0.4), spacing=10)
        return img
    return frame


def compare(params: dict, visual: dict, W: int, H: int) -> Callable[[float, float], Image.Image]:
    """Antes / ahora: dos fotos del producto apiladas, entran deslizando, con etiqueta cada una."""
    from PIL import ImageOps
    imgs = params.get("images") or []
    labels = params.get("labels") or ["Antes", "Ahora"]
    gap = 14
    ph = (H - gap) // 2
    tiles = [ImageOps.fit(Image.open(f).convert("RGB"), (W, ph), Image.LANCZOS, centering=(0.5, 0.4)) for f in imgs[:2]]
    bg = Image.new("RGB", (W, H), _rgb(visual["palette"]["secondary"]))
    lf = _font(visual["font_title"], 64)
    acc, txt = _rgb(visual["palette"]["accent"]), _rgb(visual["palette"]["secondary"])

    def frame(t: float, dur: float) -> Image.Image:
        img = bg.copy()
        for k, tile in enumerate(tiles):
            p = ease_out(min(1.0, max(0.0, (t - 0.25 * k) / 0.55)))
            dx = int((1 - p) * W * (-1 if k == 0 else 1))
            y = 0 if k == 0 else ph + gap
            img.paste(tile, (dx, y))
            lab = (labels[k] if k < len(labels) else "").upper()
            if lab and p > 0.6:
                d = ImageDraw.Draw(img)
                tw = d.textlength(lab, font=lf)
                ly = y + (40 if k == 0 else ph - 150)
                d.rectangle([60, ly, 60 + tw + 48, ly + 96], fill=acc)
                d.text((84, ly + 12), lab, font=lf, fill=txt)
        return img
    return frame


def cutout(params: dict, visual: dict, W: int, H: int) -> Callable[[float, float], Image.Image]:
    """Producto recortado (sin fondo) sobre el color de la marca, flotando, con el nombre del modelo en grande."""
    prod = Image.open(params["cutout"]).convert("RGBA")
    bbox = prod.getbbox()
    if bbox:
        prod = prod.crop(bbox)
    sc = min(W * 0.86 / prod.width, H * 0.46 / prod.height)
    prod = prod.resize((max(1, int(prod.width * sc)), max(1, int(prod.height * sc))), Image.LANCZOS)
    shadow = Image.new("RGBA", prod.size, (0, 0, 0, 0))
    shadow.putalpha(prod.getchannel("A").point(lambda a: int(a * 0.55)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(28))
    bg = _background(visual, W, H, params.get("variant", 2))
    lines: list[str] = params.get("lines") or []
    hl = set(params.get("highlight", [len(lines) - 1]))
    acc, txt = _rgb(visual["palette"]["accent"]), _rgb(visual["palette"]["text"])
    size = 150
    while size > 70:
        f = _font(visual["font_title"], size)
        if all(ImageDraw.Draw(bg).textlength(l.upper(), font=f) <= W * 0.84 for l in lines):
            break
        size -= 6
    f = _font(visual["font_title"], size)

    def frame(t: float, dur: float) -> Image.Image:
        img = bg.copy().convert("RGBA")
        p = ease_out(min(1.0, t / 0.6))
        bob = math.sin(t * 2.2) * 14
        cx, cy = W // 2, int(H * 0.56 + (1 - p) * 220 + bob)
        x, y = cx - prod.width // 2, cy - prod.height // 2
        img.alpha_composite(shadow, (x + 26, y + 46))
        pr = prod if p >= 1 else prod.copy()
        if p < 1:
            pr.putalpha(pr.getchannel("A").point(lambda a: int(a * p)))
        img.alpha_composite(pr, (x, y))
        img = img.convert("RGB")
        d = ImageDraw.Draw(img)
        _accent_bar(d, visual, int(W * 0.08), int(H * 0.11), ease_out(min(1.0, t / 0.5)))
        for i, line in enumerate(lines):
            a = ease_out(min(1.0, max(0.0, (t - 0.15 - 0.2 * i) / 0.4)))
            _alpha_text(img, (int(W * 0.08), int(H * 0.13) + i * int(size * 1.05)), line.upper(), f,
                        acc if i in hl else txt, a)
        return img
    return frame


def make_cutout(src: str, cache_dir: Path) -> Path | None:
    """Recorta el fondo con rembg (opcional). Cachea el PNG. Devuelve None si rembg no está instalado."""
    import hashlib
    out = cache_dir / f"cutout-{hashlib.sha1(Path(src).name.encode()).hexdigest()[:12]}.png"
    if out.exists():
        return out
    try:
        from rembg import new_session, remove
    except ImportError:
        return None
    cache_dir.mkdir(parents=True, exist_ok=True)
    remove(Image.open(src), session=new_session("u2net")).save(out)
    return out


TYPES = {"cutout": cutout, "compare": compare, "kinetic": kinetic, "counter": counter, "swatches": swatches, "list": word_list, "timeline": timeline}


def render_motion(spec: dict[str, Any], visual: dict, out: Path, seconds: float, fps: int, W: int, H: int) -> Path:
    kind = spec.get("type", "kinetic")
    if kind not in TYPES:
        raise ValueError(f"Animación desconocida: {kind}. Opciones: {', '.join(TYPES)}")
    make = TYPES[kind](spec, visual, W, H)
    frames = max(int(round(seconds * fps)), 2)
    proc = subprocess.Popen(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt",
                             "rgb24", "-s", f"{W}x{H}", "-r", str(fps), "-i", "-", "-c:v", "libx264", "-preset",
                             "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", str(out)], stdin=subprocess.PIPE)
    zoom = float(spec.get("zoom", 0.04))
    for i in range(frames):
        t = i / fps
        img = make(t, seconds)
        if zoom:   # leve acercamiento continuo para que nunca quede quieto
            z = 1 + zoom * t / seconds
            cw, ch = int(W / z), int(H / z)
            img = img.crop(((W - cw) // 2, (H - ch) // 2, (W - cw) // 2 + cw, (H - ch) // 2 + ch)).resize((W, H))
        proc.stdin.write(img.tobytes())
    proc.stdin.close()
    if proc.wait() != 0:
        raise RuntimeError(f"FFmpeg falló generando la animación {kind}")
    return out
