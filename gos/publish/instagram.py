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
