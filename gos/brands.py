"""Carga y validación de perfiles de marca (brands/<slug>/brand.yaml)."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from gos import config

REQUIRED = ["slug", "name", "audience", "tone", "pillars", "objectives", "cta", "voice", "visual", "video"]


class BrandError(Exception):
    pass


def list_brands() -> list[str]:
    return sorted(p.parent.name for p in config.BRANDS_DIR.glob("*/brand.yaml"))


def load_brand(slug: str) -> dict[str, Any]:
    path = config.BRANDS_DIR / slug / "brand.yaml"
    if not path.exists():
        raise BrandError(f"No existe la marca '{slug}'. Disponibles: {', '.join(list_brands())}")
    brand = yaml.safe_load(path.read_text(encoding="utf-8"))
    missing = [k for k in REQUIRED if k not in brand]
    if missing:
        raise BrandError(f"brand.yaml de '{slug}' incompleto, faltan: {', '.join(missing)}")
    if brand["slug"] != slug:
        raise BrandError(f"El slug de brand.yaml ({brand['slug']}) no coincide con la carpeta ({slug}).")
    brand["_dir"] = str(path.parent)
    return brand


def pillar_ids(brand: dict[str, Any]) -> list[str]:
    return [p["id"] for p in brand["pillars"]]


def resolve_asset(brand: dict[str, Any], rel: str | None) -> Path | None:
    """Busca un recurso relativo primero en la carpeta de la marca y luego en la raíz."""
    if not rel:
        return None
    for base in (Path(brand["_dir"]), config.ROOT):
        candidate = (base / rel).resolve()
        if candidate.exists():
            return candidate
    return None
