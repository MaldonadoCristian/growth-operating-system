"""TikTok Content Posting API (Direct Post, subida por archivo).

Requisitos (ver docs/PUBLICACION.md): app en TikTok for Developers con Content Posting API y scope
video.publish, y en el .env local: TIKTOK_ACCESS_TOKEN (token del usuario).
Modo prueba = privacidad SELF_ONLY (sólo vos lo ves). Una app sin auditar sólo puede publicar así.
"""
from __future__ import annotations

import math
import time
from pathlib import Path
from typing import Any

import requests

from gos import config
from gos.publish.instagram import PublishError

API = "https://open.tiktokapis.com/v2/post/publish"
CHUNK = 10 * 1024 * 1024


def _headers() -> dict[str, str]:
    token = config.env("TIKTOK_ACCESS_TOKEN")
    if not token:
        raise PublishError("Falta TIKTOK_ACCESS_TOKEN en el .env local (ver docs/PUBLICACION.md).")
    return {"Authorization": f"Bearer {token}", "Content-Type": "application/json; charset=UTF-8"}


def _post(path: str, body: dict[str, Any]) -> dict[str, Any]:
    r = requests.post(f"{API}/{path}", headers=_headers(), json=body, timeout=60)
    j = r.json() if r.content else {}
    if r.status_code >= 400 or (j.get("error") or {}).get("code", "ok") != "ok":
        raise PublishError(f"TikTok {path} {r.status_code}: {str(j)[:300]}")
    return j.get("data") or {}


def chunk_plan(size: int, chunk: int = CHUNK) -> tuple[int, int]:
    """Tamaño y cantidad de partes según TikTok: <5 MB va entero; la última parte absorbe el resto."""
    if size <= 64 * 1024 * 1024:
        return size, 1
    return chunk, max(1, size // chunk)


def publish(video: Path, caption: str, mode: str = "test", wait_s: int = 600) -> dict[str, Any]:
    info = _post("creator_info/query/", {})
    privacy = "SELF_ONLY" if mode == "test" else "PUBLIC_TO_EVERYONE"
    if privacy not in info.get("privacy_level_options", [privacy]):
        raise PublishError(f"La cuenta no permite {privacy}: {info.get('privacy_level_options')}")
    size = video.stat().st_size
    chunk, count = chunk_plan(size)
    init = _post("video/init/", {
        "post_info": {"title": caption[:2200], "privacy_level": privacy, "disable_duet": False,
                      "disable_comment": False, "disable_stitch": False, "video_cover_timestamp_ms": 1000,
                      "brand_content_toggle": False, "brand_organic_toggle": True, "is_aigc": False},
        "source_info": {"source": "FILE_UPLOAD", "video_size": size, "chunk_size": chunk,
                        "total_chunk_count": count}})
    with video.open("rb") as f:
        for i in range(count):
            start = i * chunk
            end = size - 1 if i == count - 1 else start + chunk - 1
            f.seek(start)
            part = f.read(end - start + 1)
            r = requests.put(init["upload_url"], data=part, timeout=600, headers={
                "Content-Type": "video/mp4", "Content-Length": str(len(part)),
                "Content-Range": f"bytes {start}-{end}/{size}"})
            if r.status_code >= 400:
                raise PublishError(f"TikTok subida parte {i + 1}/{count}: {r.status_code} {r.text[:200]}")
    deadline = time.time() + wait_s
    status = ""
    while time.time() < deadline:
        status = _post("status/fetch/", {"publish_id": init["publish_id"]}).get("status", "")
        if status == "PUBLISH_COMPLETE":
            break
        if status == "FAILED":
            raise PublishError("TikTok rechazó el video (status FAILED).")
        time.sleep(15)
    return {"platform": "tiktok", "mode": mode, "privacy": privacy, "publish_id": init["publish_id"],
            "status": status or "PENDING"}
