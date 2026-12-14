"""Búsqueda y descarga de imágenes con licencia compatible con uso comercial (Openverse / Wikimedia Commons).

Sólo acepta CC0, dominio público, CC BY y CC BY-SA (nada NC/ND ni "fair use"). Cada descarga queda
registrada en brands/<slug>/assets/licenses.yaml con autor, licencia y URL de origen para el crédito.
"""
from __future__ import annotations

import hashlib
import json
import re
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yaml

from gos import config

UA = "GOSContentFactory/0.1 (editorial image licensing lookup)"
OPENVERSE = "https://api.openverse.org/v1/images/"
ALLOWED = {"cc0": "CC0", "pdm": "Dominio público", "by": "CC BY", "by-sa": "CC BY-SA"}
DOWNLOAD_HOSTS = {"upload.wikimedia.org", "live.staticflickr.com", "images.pexels.com", "pixabay.com",
                  "cdn.pixabay.com"}


class ImageSearchError(Exception):
    pass


_last_call = [0.0]
MIN_INTERVAL = 1.5   # segundos entre consultas al mismo servicio: evita el bloqueo anti-bots


def _get(url: str, params: dict | None = None, tries: int = 3):
    import requests

    for attempt in range(tries):
        gap = time.monotonic() - _last_call[0]
        if gap < MIN_INTERVAL:
            time.sleep(MIN_INTERVAL - gap)
        r = requests.get(url, params=params, headers={"User-Agent": UA}, timeout=40)
        _last_call[0] = time.monotonic()
        if r.status_code in (403, 429) and attempt < tries - 1:
            wait = 30 if r.status_code == 429 else 10 * (attempt + 1)
            m = re.search(r"(\d+) seconds", r.text)
            if m:
                wait = min(int(m.group(1)) + 2, 200)
            time.sleep(wait)
            continue
        return r
    return r


def search_openverse(query: str, limit: int = 20) -> list[dict[str, Any]]:
    r = _get(OPENVERSE, {"q": query, "license": ",".join(ALLOWED), "page_size": limit, "mature": "false"})
    if r.status_code != 200:
        raise ImageSearchError(f"Openverse respondió {r.status_code}: {r.text[:200]}")
    out = []
    for it in r.json().get("results", []):
        lic = (it.get("license") or "").lower()
        host = urlparse(it.get("url") or "").hostname or ""
        if lic not in ALLOWED:      # el host original no importa: bajamos por el proxy de Openverse
            continue
        w, h = it.get("width") or 0, it.get("height") or 0
        if w and h and min(w, h) < 700:
            continue
        out.append({
            "provider": "openverse", "id": it["id"], "title": it.get("title") or "", "url": it["url"],
            "width": w, "height": h, "source": it.get("source"), "creator": it.get("creator") or "desconocido",
            "license": ALLOWED[lic] + (f" {it['license_version']}" if it.get("license_version") else ""),
            "license_url": it.get("license_url") or "", "landing": it.get("foreign_landing_url") or "",
            "tags": [t.get("name", "") for t in it.get("tags") or [] if isinstance(t, dict)],
        })
    # Preferir verticales y grandes (menos recorte en 9:16).
    out.sort(key=lambda c: ((c["height"] or 1) / (c["width"] or 1) >= 1, (c["width"] or 0) * (c["height"] or 0)),
             reverse=True)
    return out


COMMONS = "https://commons.wikimedia.org/w/api.php"
_LIC_MAP = [("cc0", "CC0"), ("public domain", "Dominio público"), ("pd", "Dominio público"),
            ("cc by-sa", "CC BY-SA"), ("cc-by-sa", "CC BY-SA"), ("cc by", "CC BY"), ("cc-by", "CC BY")]


def _strip_html(text: str) -> str:
    return re.sub(r"<[^>]+>", "", text or "").strip()


def search_wikimedia(query: str, limit: int = 20) -> list[dict[str, Any]]:
    """Wikimedia Commons. Con un token (Network secret en la nube o WIKIMEDIA_TOKEN local) evita el 429."""
    from gos import config as _c
    import requests

    headers = {"User-Agent": UA}
    if _c.env("WIKIMEDIA_TOKEN"):
        headers["Authorization"] = f"Bearer {_c.env('WIKIMEDIA_TOKEN')}"
    r = requests.get(COMMONS, params={
        "action": "query", "format": "json", "generator": "search", "gsrnamespace": 6, "gsrlimit": limit,
        "gsrsearch": f"{query} filetype:bitmap", "prop": "imageinfo", "iiprop": "url|size|mime|extmetadata",
        "iiurlwidth": 1280}, headers=headers, timeout=40)
    if r.status_code != 200:
        raise ImageSearchError(f"Wikimedia respondió {r.status_code}: {r.text[:160]}")
    out = []
    for page in (r.json().get("query", {}).get("pages", {}) or {}).values():
        info = (page.get("imageinfo") or [{}])[0]
        meta = info.get("extmetadata", {})
        short = _strip_html(meta.get("LicenseShortName", {}).get("value", "")).lower()
        lic = next((label for key, label in _LIC_MAP if short.startswith(key)), None)
        nc_nd = any(x in short for x in ("nc", "nd", "fair use", "non-free"))
        if not lic or nc_nd or info.get("mime") not in ("image/jpeg", "image/png"):
            continue
        if min(info.get("width", 0), info.get("height", 0)) < 700:
            continue
        version = re.search(r"(\d\.\d)", short)
        out.append({
            "provider": "wikimedia", "id": page.get("pageid"), "title": page.get("title", "").removeprefix("File:"),
            "url": info.get("thumburl") or info["url"], "width": info.get("width"), "height": info.get("height"),
            "source": "commons", "creator": _strip_html(meta.get("Artist", {}).get("value", "")) or "desconocido",
            "license": lic + (f" {version.group(1)}" if version and lic.startswith("CC BY") else ""),
            "license_url": meta.get("LicenseUrl", {}).get("value", ""), "landing": info.get("descriptionurl", ""),
            "restrictions": meta.get("Restrictions", {}).get("value", ""),
        })
    return out


# Palabras de "foto de estudio" que los bancos libres casi nunca tienen en sus títulos.
_NOISE = {"isolated", "product", "photo", "photograph", "photography", "image", "macro", "close", "up", "closeup",
          "flat", "lay", "studio", "background", "on", "of", "the", "a", "an", "and", "with", "in", "no", "logo",
          "side", "by", "shot", "view", "black", "white", "plain", "detail", "archival"}


def _core_words(query: str) -> list[str]:
    words = query.split()
    return [w for w in words if w.lower().strip(",.") not in _NOISE] or words


def query_variants(query: str) -> list[str]:
    """La query completa y versiones más cortas (mínimo 3 palabras: con 2 aparece cualquier cosa)."""
    core = _core_words(query)
    out: list[str] = []
    for cand in (query, " ".join(core), " ".join(core[:4]), " ".join(core[:3])):
        cand = cand.strip()
        if cand and cand not in out:
            out.append(cand)
    return out


def relevant(candidate: dict[str, Any], query: str) -> bool:
    """El título/etiquetas de la foto tiene que mencionar al menos 2 palabras clave de la escena
    (o la única, si hay una sola). Pexels busca por contenido de la imagen, así que no se filtra."""
    if candidate.get("provider") == "pexels":
        return True
    text = (candidate.get("title", "") + " " + " ".join(candidate.get("tags") or [])).lower()
    keys = {w.lower().strip(",.") for w in _core_words(query) if len(w) > 2}
    hits = sum(1 for k in keys if k in text or k.rstrip("s") in text)
    return hits >= min(2, len(keys))


PEXELS = "https://api.pexels.com/v1/search"


def search_pexels(query: str, limit: int = 15) -> list[dict[str, Any]]:
    """Pexels (licencia Pexels: uso comercial gratis, sin atribución obligatoria). Necesita PEXELS_API_KEY."""
    from gos import config as _c
    import requests

    key = _c.env("PEXELS_API_KEY")
    if not key:
        return []
    r = requests.get(PEXELS, params={"query": query, "per_page": limit, "orientation": "portrait"},
                     headers={"Authorization": key, "User-Agent": UA}, timeout=40)
    if r.status_code != 200:
        raise ImageSearchError(f"Pexels respondió {r.status_code}")
    return [{"provider": "pexels", "id": str(ph["id"]), "title": ph.get("alt") or query,
             "url": ph["src"].get("large2x") or ph["src"]["original"], "width": ph.get("width"),
             "height": ph.get("height"), "source": "pexels", "creator": ph.get("photographer") or "desconocido",
             "license": "Licencia Pexels", "license_url": "https://www.pexels.com/license/",
             "landing": ph.get("url") or ""} for ph in r.json().get("photos", [])]


PIXABAY = "https://pixabay.com/api/"


def search_pixabay(query: str, limit: int = 30) -> list[dict[str, Any]]:
    """Pixabay (Content License: uso comercial gratis, sin atribución obligatoria). Necesita PIXABAY_API_KEY.
    Sus condiciones piden descargar la imagen (no enlazarla): GOS la guarda en assets/stock."""
    from gos import config as _c
    import requests

    key = _c.env("PIXABAY_API_KEY")
    if not key:
        return []
    r = requests.get(PIXABAY, params={"key": key, "q": query[:100], "image_type": "photo", "safesearch": "true",
                                      "per_page": limit, "min_width": 1000},
                     headers={"User-Agent": UA}, timeout=40)
    if r.status_code != 200:
        raise ImageSearchError(f"Pixabay respondió {r.status_code}")
    out = [{"provider": "pixabay", "id": str(h["id"]), "title": h.get("tags") or query,
            "tags": [t.strip() for t in (h.get("tags") or "").split(",")],
            "url": h.get("largeImageURL") or h["webformatURL"], "width": h.get("imageWidth"),
            "height": h.get("imageHeight"), "source": "pixabay", "creator": h.get("user") or "desconocido",
            "license": "Licencia de contenido de Pixabay", "license_url": "https://pixabay.com/service/license-summary/",
            "landing": h.get("pageURL") or ""} for h in r.json().get("hits", [])]
    out.sort(key=lambda c: (c["height"] or 1) / (c["width"] or 1) >= 1, reverse=True)
    return out


_SEARCHERS = {"pixabay": lambda q: search_pixabay(q), "pexels": lambda q: search_pexels(q), "wikimedia": lambda q: search_wikimedia(q),
              "openverse": lambda q: search_openverse(q)}


def search(query: str, providers: list[str] | None = None) -> list[dict[str, Any]]:
    errors = []
    provs = providers or ["wikimedia", "openverse"]
    from gos import config as _c
    for prov, var in (("pexels", "PEXELS_API_KEY"), ("pixabay", "PIXABAY_API_KEY")):
        if prov not in provs and _c.env(var):
            provs = [prov, *provs]
    for q in query_variants(query):
        for prov in provs:
            try:
                found = [c for c in _SEARCHERS[prov](q) if relevant(c, query)]
                if found:
                    return found
            except ImageSearchError as exc:
                errors.append(str(exc))
    if errors:
        raise ImageSearchError(" | ".join(errors[-3:]))
    return []


def allowed_url(url: str) -> str:
    """thumb.wikimedia.org no está permitido en la red de la nube: usar upload.wikimedia.org con un ancho
    estándar (1280px) que Wikimedia cachea, para no disparar el límite de 'robot policy'."""
    url = url.split("?")[0].replace("https://thumb.wikimedia.org/", "https://upload.wikimedia.org/")
    return re.sub(r"/(\d+)px-", "/1280px-", url)


def download(candidate: dict[str, Any], dest_dir: Path) -> Path:
    import requests

    orig_url = candidate["url"]
    if candidate.get("provider") == "openverse" and candidate.get("id"):
        # Flickr y Wikimedia limitan a la IP de la nube; Openverse sirve la imagen (hasta ~1024 px) por su API.
        url = f"https://api.openverse.org/v1/images/{candidate['id']}/thumb/?full_size=true&compressed=false"
    else:
        url = allowed_url(orig_url)
    candidate = {**candidate, "url": url, "orig_url": orig_url}

    ext = Path(urlparse(candidate.get("orig_url") or candidate["url"]).path).suffix.lower() or ".jpg"
    if ext not in {".jpg", ".jpeg", ".png", ".webp"}:
        raise ImageSearchError(f"Formato no soportado: {ext}")
    name = re.sub(r"[^a-z0-9]+", "-", candidate["title"].lower())[:40].strip("-") or "imagen"
    path = dest_dir / f"{name}-{hashlib.sha1(candidate['url'].encode()).hexdigest()[:8]}{ext}"
    if not path.exists():
        urls = [candidate["url"]]
        if orig_url != candidate["url"] and (urlparse(orig_url).hostname or "") in DOWNLOAD_HOSTS:
            urls.append(allowed_url(orig_url))   # si el thumb de Openverse falla (415/424), la original
        r = None
        for url in urls:
            for attempt in range(4):     # upload.wikimedia.org devuelve 429 seguido: reintentar con pausa
                r = requests.get(url, headers={"User-Agent": UA}, timeout=60)
                if r.status_code != 429:
                    break
                time.sleep(20 * (attempt + 1))
            if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/"):
                break
        if r is None or r.status_code != 200 or not r.headers.get("content-type", "").startswith("image/"):
            raise ImageSearchError(f"No pude descargar {candidate['url']} ({r.status_code if r else '-'})")
        dest_dir.mkdir(parents=True, exist_ok=True)
        path.write_bytes(r.content)
    return path


def register_license(brand_dir: Path, file: Path, c: dict[str, Any]) -> None:
    db_path = brand_dir / "assets" / "licenses.yaml"
    db = (yaml.safe_load(db_path.read_text(encoding="utf-8")) or {}) if db_path.exists() else {}
    db[file.name] = {"source": f"{c['provider']}/{c.get('source') or ''}".strip("/"), "license": c["license"],
                     "license_url": c["license_url"], "author": c["creator"], "title": c["title"],
                     "url": c["landing"] or c["url"], "ai_generated": False}
    db_path.parent.mkdir(parents=True, exist_ok=True)
    db_path.write_text("# archivo: {source, license, author, url, ai_generated}\n" +
                       yaml.safe_dump(db, allow_unicode=True, sort_keys=True), encoding="utf-8")


def credit_line(entry: dict[str, Any]) -> str:
    return f"{entry.get('title') or 'Imagen'} · {entry.get('author')} · {entry.get('license')}"
