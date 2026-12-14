"""Publica las piezas cuyo turno venció. Pensado para correr cada 15 min (cron / Programador de tareas)."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from gos import config
from gos.publish import calendar
from gos.publish.instagram import PublishError
from gos.state import Item


def video_and_caption(item: Item) -> tuple[Path, str]:
    video = Path((item.data.get("artifacts") or {}).get("video", {}).get("file") or
                 config.OUTPUT_DIR / f"{item.id}.mp4")
    cap = item.path("caption.txt")
    if not video.exists():
        raise PublishError(f"No está el video {video}")
    if not cap.exists():
        raise PublishError("Falta caption.txt (correr `gos copy`).")
    return video, cap.read_text(encoding="utf-8").strip()


def carousel_and_caption(item: Item) -> tuple[list[Path], str]:
    slides = sorted(p for p in item.path("slides").glob("slide-*") if p.suffix.lower() in (".png", ".jpg", ".jpeg"))
    cap = item.path("caption.txt")
    if not slides:
        raise PublishError(f"No hay slides en {item.path('slides')}")
    if not cap.exists():
        raise PublishError("Falta caption.txt del carrusel.")
    return slides, cap.read_text(encoding="utf-8").strip()


def allowed_mode(mode: str) -> str:
    """Modo real sólo si el .env lo habilita explícitamente; si no, siempre prueba."""
    return "live" if mode == "live" and config.env("GOS_PUBLISH_ALLOW_LIVE", "") == "yes" else "test"


def publish_item(item: Item, platform: str, mode: str = "test", dry_run: bool = False) -> dict[str, Any]:
    if item.state not in ("PUBLISH_APPROVED", "PUBLISHED"):
        raise PublishError(f"{item.id} no tiene aprobación para publicar (estado {item.state}).")
    mode = allowed_mode(mode)
    if item.data.get("kind") == "carousel":
        if platform != "instagram":
            raise PublishError(f"Los carruseles sólo se publican en Instagram (no en {platform}).")
        slides, caption = carousel_and_caption(item)
        if dry_run:
            return {"platform": platform, "mode": mode, "kind": "carousel", "slides": len(slides),
                    "caption_chars": len(caption), "dry_run": True}
        from gos.publish import instagram
        return _record(item, platform, mode, instagram.publish_carousel(slides, caption, mode=mode))
    video, caption = video_and_caption(item)
    if dry_run:
        return {"platform": platform, "mode": mode, "video": str(video), "mb": round(video.stat().st_size / 1e6, 1),
                "caption_chars": len(caption), "dry_run": True}
    if platform == "instagram":
        from gos.publish import instagram as mod
    elif platform == "tiktok":
        from gos.publish import tiktok as mod
    else:
        raise PublishError(f"Plataforma desconocida: {platform}")
    return _record(item, platform, mode, mod.publish(video, caption, mode=mode))


def _record(item: Item, platform: str, mode: str, res: dict[str, Any]) -> dict[str, Any]:
    pubs = item.data.setdefault("artifacts", {}).setdefault("published", {})
    pubs[platform] = res
    item.save()
    if item.state != "PUBLISHED":
        item.transition("PUBLISHED", note=f"{platform} ({mode})")
    return res


def run_due(brand: str, dry_run: bool = False) -> list[dict[str, Any]]:
    out = []
    for slot in calendar.due(brand):
        item = Item(slot["id"])
        for platform in slot["pending"]:
            try:
                res = publish_item(item, platform, slot.get("mode", "test"), dry_run=dry_run)
                if not dry_run:
                    calendar.mark_done(brand, item.id, platform, res)
                out.append({"id": item.id, **res})
            except PublishError as exc:
                out.append({"id": item.id, "platform": platform, "error": str(exc)})
    return out
