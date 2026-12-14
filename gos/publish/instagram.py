"""Instagram Reels vía Graph API (login con Facebook) con subida reanudable: no hace falta hostear el video.

Requisitos (ver docs/PUBLICACION.md): cuenta profesional de Instagram vinculada a una Página de Facebook,
app de Meta con instagram_content_publish, y en el .env local: IG_USER_ID y META_ACCESS_TOKEN.
Modo prueba = Trial Reel con graduación MANUAL (lo ven sólo no seguidores; vos decidís si pasa al perfil).
"""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import requests

from gos import config


class PublishError(Exception):
    pass


def _cfg() -> tuple[str, str, str]:
    ig, token = config.env("IG_USER_ID"), config.env("META_ACCESS_TOKEN")
    if not ig or not token:
        raise PublishError("Faltan IG_USER_ID y/o META_ACCESS_TOKEN en el .env local (ver docs/PUBLICACION.md).")
    return ig, token, config.env("META_GRAPH_VERSION", "v23.0")


def build_container(caption: str, mode: str) -> dict[str, Any]:
    body: dict[str, Any] = {"media_type": "REELS", "upload_type": "resumable", "caption": caption[:2200]}
    if mode == "test":
        body["trial_params"] = {"graduation_strategy": "MANUAL"}
    return body


def publish(video: Path, caption: str, mode: str = "test", wait_s: int = 600) -> dict[str, Any]:
    ig, token, ver = _cfg()
    base = f"https://graph.facebook.com/{ver}"
    auth = {"Authorization": f"OAuth {token}"}
    r = requests.post(f"{base}/{ig}/media", headers={**auth, "Content-Type": "application/json"},
                      data=json.dumps(build_container(caption, mode)), timeout=60)
    if r.status_code >= 400:
        raise PublishError(f"Instagram (crear contenedor) {r.status_code}: {r.text[:300]}")
    cont = r.json()
    cid, uri = cont["id"], cont.get("uri") or f"https://rupload.facebook.com/ig-api-upload/{ver}/{cont['id']}"
    data = video.read_bytes()
    u = requests.post(uri, headers={**auth, "offset": "0", "file_size": str(len(data))}, data=data, timeout=600)
    if u.status_code >= 400:
        raise PublishError(f"Instagram (subida) {u.status_code}: {u.text[:300]}")
    deadline = time.time() + wait_s
    status = ""
    while time.time() < deadline:
        s = requests.get(f"{base}/{cid}", headers=auth, params={"fields": "status_code,status"}, timeout=30).json()
        status = s.get("status_code", "")
        if status == "FINISHED":
            break
        if status in ("ERROR", "EXPIRED"):
            raise PublishError(f"Instagram procesó mal el video: {s}")
        time.sleep(20)
    if status != "FINISHED":
        raise PublishError("Instagram no terminó de procesar el video a tiempo; reintentar más tarde.")
    p = requests.post(f"{base}/{ig}/media_publish", headers=auth, data={"creation_id": cid}, timeout=60)
    if p.status_code >= 400:
        raise PublishError(f"Instagram (publicar) {p.status_code}: {p.text[:300]}")
    return {"platform": "instagram", "mode": mode, "media_id": p.json().get("id"), "container_id": cid}


# ---------------------------------------------------------------------------------------------------------
# Carruseles (2 a 10 imágenes)
#
# La API de Instagram sólo acepta imágenes por URL pública (JPEG). Para no depender de otro hosting, cada slide
# se sube como foto NO publicada a la Página de Facebook vinculada (no aparece en el feed de la página) y se usa
# la URL que devuelve Meta. Requiere FB_PAGE_ID en el .env y el permiso pages_manage_posts en el token.
# Instagram no tiene "modo prueba" para carruseles: sólo se publican en modo live (GOS_PUBLISH_ALLOW_LIVE=yes).
# ---------------------------------------------------------------------------------------------------------
CAROUSEL_MIN, CAROUSEL_MAX = 2, 10


def to_jpeg(src: Path, dest_dir: Path) -> Path:
    """Instagram sólo acepta JPEG en carruseles: convierte PNG/WebP a JPEG 4:5 sin tocar el original."""
    from PIL import Image

    if src.suffix.lower() in (".jpg", ".jpeg"):
        return src
    dest_dir.mkdir(parents=True, exist_ok=True)
    out = dest_dir / f"{src.stem}.jpg"
    with Image.open(src) as im:
        im.convert("RGB").save(out, "JPEG", quality=92)
    return out


def _page_token(base: str, user_token: str) -> tuple[str, str]:
    page = config.env("FB_PAGE_ID")
    if not page:
        raise PublishError("Falta FB_PAGE_ID en el .env local (ver docs/PUBLICACION.md, carruseles).")
    r = requests.get(f"{base}/{page}", params={"fields": "access_token", "access_token": user_token}, timeout=30)
    if r.status_code >= 400 or "access_token" not in r.json():
        raise PublishError(f"No pude obtener el token de la Página {page}: {r.text[:300]}")
    return page, r.json()["access_token"]


def host_image(base: str, page: str, page_token: str, jpg: Path) -> str:
    """Sube la imagen como foto no publicada de la Página y devuelve su URL pública más grande."""
    with jpg.open("rb") as fh:
        r = requests.post(f"{base}/{page}/photos", data={"published": "false", "temporary": "true",
                                                         "access_token": page_token},
                          files={"source": (jpg.name, fh, "image/jpeg")}, timeout=120)
    if r.status_code >= 400:
        raise PublishError(f"Facebook (subir {jpg.name}) {r.status_code}: {r.text[:300]}")
    pid = r.json()["id"]
    g = requests.get(f"{base}/{pid}", params={"fields": "images", "access_token": page_token}, timeout=30)
    images = (g.json() or {}).get("images") or []
    if g.status_code >= 400 or not images:
        raise PublishError(f"Facebook no devolvió la URL de {jpg.name}: {g.text[:300]}")
    return max(images, key=lambda i: i.get("width", 0))["source"]


def _wait_finished(base: str, auth: dict, cid: str, wait_s: int) -> None:
    deadline = time.time() + wait_s
    while True:
        s = requests.get(f"{base}/{cid}", headers=auth, params={"fields": "status_code"}, timeout=30).json()
        code = s.get("status_code", "")
        if code == "FINISHED":
            return
        if code in ("ERROR", "EXPIRED"):
            raise PublishError(f"Instagram rechazó el contenedor {cid}: {s}")
        if time.time() > deadline:
            raise PublishError(f"Instagram no terminó de procesar {cid} a tiempo; reintentar más tarde.")
        time.sleep(5)


def publish_carousel(images: list[Path], caption: str, mode: str = "test", wait_s: int = 300,
                     tmp_dir: Path | None = None) -> dict[str, Any]:
    if mode != "live":
        raise PublishError("Instagram no tiene modo prueba para carruseles: se publican sólo en modo live "
                           "(slot con mode: live y GOS_PUBLISH_ALLOW_LIVE=yes en el .env).")
    if not CAROUSEL_MIN <= len(images) <= CAROUSEL_MAX:
        raise PublishError(f"Un carrusel lleva de {CAROUSEL_MIN} a {CAROUSEL_MAX} imágenes (hay {len(images)}).")
    ig, token, ver = _cfg()
    base = f"https://graph.facebook.com/{ver}"
    auth = {"Authorization": f"OAuth {token}"}
    page, page_token = _page_token(base, token)
    tmp_dir = tmp_dir or config.CACHE_DIR / "carousel_jpg"
    children = []
    for img in images:
        url = host_image(base, page, page_token, to_jpeg(img, tmp_dir))
        r = requests.post(f"{base}/{ig}/media", headers=auth,
                          data={"image_url": url, "is_carousel_item": "true"}, timeout=60)
        if r.status_code >= 400:
            raise PublishError(f"Instagram (slide {img.name}) {r.status_code}: {r.text[:300]}")
        children.append(r.json()["id"])
    for cid in children:
        _wait_finished(base, auth, cid, wait_s)
    r = requests.post(f"{base}/{ig}/media", headers=auth, timeout=60,
                      data={"media_type": "CAROUSEL", "children": ",".join(children), "caption": caption[:2200]})
    if r.status_code >= 400:
        raise PublishError(f"Instagram (crear carrusel) {r.status_code}: {r.text[:300]}")
    cid = r.json()["id"]
    _wait_finished(base, auth, cid, wait_s)
    p = requests.post(f"{base}/{ig}/media_publish", headers=auth, data={"creation_id": cid}, timeout=60)
    if p.status_code >= 400:
        raise PublishError(f"Instagram (publicar carrusel) {p.status_code}: {p.text[:300]}")
    return {"platform": "instagram", "mode": mode, "kind": "carousel", "media_id": p.json().get("id"),
            "container_id": cid, "slides": len(children)}
