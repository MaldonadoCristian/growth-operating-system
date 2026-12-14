"""Elige imágenes para las escenas 'image' de una pieza y las guarda en content/<id>/visuals.json.

visuals.json no forma parte del hash del guion: elegir o cambiar fotos no revoca la aprobación.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from gos.brands import load_brand
from gos.images.search import ImageSearchError, download, register_license, search
from gos.script import load_script
from gos.state import Item


def visuals_path(item: Item) -> Path:
    return item.path("visuals.json")


def load_visuals(item: Item) -> dict[str, list[str]]:
    p = visuals_path(item)
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def auto_select(item: Item, scenes: list[int] | None = None, overwrite: bool = False) -> dict[str, Any]:
    brand = load_brand(item.brand)
    script = load_script(item)
    stock_dir = Path(brand["_dir"]) / "assets" / "stock"
    visuals = load_visuals(item)
    used: set[str] = {a for lst in visuals.values() for a in lst}
    report: dict[str, Any] = {}
    for sc in script.scenes:
        v = sc.visual
        if v.kind != "image" or (scenes and sc.id not in scenes):
            continue
        if str(sc.id) in visuals and not overwrite:
            report[sc.id] = {"kept": visuals[str(sc.id)]}
            continue
        try:
            candidates = search(v.query, brand.get("images", {}).get("providers"))
        except ImageSearchError as exc:
            report[sc.id] = {"error": str(exc)}
            continue
        chosen, failed = [], []
        for c in candidates:
            if len(chosen) >= v.images:
                break
            try:
                f = download(c, stock_dir)
            except ImageSearchError as exc:
                failed.append(str(exc)[:160])
                continue
            rel = f"assets/stock/{f.name}"
            if rel in used:
                continue
            register_license(Path(brand["_dir"]), f, c)
            chosen.append(rel)
            used.add(rel)
        if chosen:
            visuals[str(sc.id)] = chosen
        report[sc.id] = {"query": v.query, "found": len(candidates), "chosen": chosen,
                         **({"download_errors": failed[:3]} if failed and not chosen else {})}
    visuals_path(item).write_text(json.dumps(visuals, indent=2, ensure_ascii=False), encoding="utf-8")
    return report
