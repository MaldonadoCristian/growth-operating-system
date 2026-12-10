"""Prepara un visual por escena y un manifiesto de licencias. Nada sin licencia pasa a render publicable."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import yaml

from gos.brands import load_brand, resolve_asset
from gos.script import assert_approved
from gos.state import Item
from gos.video.cards import cover_image, text_card

OWN = {"source": "GOS (generado)", "license": "propio", "author": "GOS", "url": "", "ai_generated": False}


def _license_db(brand: dict[str, Any]) -> dict[str, Any]:
    path = Path(brand["_dir"]) / "assets" / "licenses.yaml"
    return yaml.safe_load(path.read_text(encoding="utf-8")) or {} if path.exists() else {}


def prepare(item: Item) -> dict[str, Any]:
    item.require_at_least("VOICED")
    script = assert_approved(item)
    brand = load_brand(item.brand)
    vis, vid = brand["visual"], brand["video"]
    lic_db = _license_db(brand)
    build = item.path("build")
    build.mkdir(exist_ok=True)
    manifest: list[dict[str, Any]] = []
    for scene in script.scenes:
        v = scene.visual
        out = build / f"scene_{scene.id:02d}.jpg"
        entry: dict[str, Any] = {"scene": scene.id, "kind": v.kind, "file": str(out.relative_to(item.dir)),
                                 "placeholder": False}
        if v.kind == "text_card":
            text_card(out, v.on_screen or scene.text[:40], vis, vid["width"], vid["height"], variant=scene.id)
            entry.update(OWN)
        else:
            src = resolve_asset(brand, v.asset)
            if src:
                cover_image(src, out, vid["width"], vid["height"])
                lic = lic_db.get(Path(v.asset).name, {})
                entry.update({"origin": v.asset, **{k: lic.get(k, "") for k in OWN}})
                entry["ai_generated"] = bool(lic.get("ai_generated", False))
                entry["missing_license"] = not lic.get("license")
            else:
                text_card(out, v.on_screen or "Imagen pendiente", vis, vid["width"], vid["height"],
                          variant=scene.id, label=f"PLACEHOLDER - IMAGEN PENDIENTE: {v.query[:110]}")
                entry.update({**OWN, "placeholder": True, "query": v.query})
        manifest.append(entry)
    (item.path("assets_manifest.json")).write_text(json.dumps(manifest, indent=2, ensure_ascii=False),
                                                   encoding="utf-8")
    summary = {"scenes": len(manifest), "placeholders": sum(m["placeholder"] for m in manifest),
               "missing_licenses": sum(bool(m.get("missing_license")) for m in manifest)}
    if item.state != "ASSETS_READY":  # re-ejecutar invalida las etapas posteriores
        item.transition("ASSETS_READY", note=json.dumps(summary))
    return summary
