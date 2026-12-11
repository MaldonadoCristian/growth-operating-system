"""Prepara los visuales de cada escena y un manifiesto de licencias. Nada sin licencia pasa a render publicable."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import yaml

from gos import config
from gos.brands import load_brand, resolve_asset
from gos.images.search import credit_line
from gos.images.select import load_visuals
from gos.script import assert_approved
from gos.state import Item
from gos.video.cards import image_card, text_card

OWN = {"source": "GOS (generado)", "license": "propio", "author": "GOS", "url": "", "ai_generated": False}


def _license_db(brand: dict[str, Any]) -> dict[str, Any]:
    path = Path(brand["_dir"]) / "assets" / "licenses.yaml"
    return (yaml.safe_load(path.read_text(encoding="utf-8")) or {}) if path.exists() else {}


def prepare(item: Item) -> dict[str, Any]:
    item.require_at_least("VOICED")
    script = assert_approved(item)
    brand = load_brand(item.brand)
    vis, vid = brand["visual"], brand["video"]
    lic_db = _license_db(brand)
    chosen = load_visuals(item)
    build = item.path("build")
    build.mkdir(exist_ok=True)
    for old in [*build.glob("scene_*.jpg"), *build.glob("scene_*.motion.json")]:
        old.unlink()
    manifest: list[dict[str, Any]] = []
    # Fotos de esta pieza para usar desenfocadas detrás de los textos animados (si la marca es fullbleed).
    photos = [str(f) for lst in chosen.values() for f in (resolve_asset(brand, r) for r in lst) if f]
    use_bg = vis.get("image_style") == "fullbleed" and photos

    def motion_spec(m: dict, sid: int) -> dict:
        return {**m, "bg_image": photos[sid % len(photos)]} if use_bg and m.get("type") == "kinetic" else m

    for scene in script.scenes:
        v = scene.visual
        if v.kind == "motion":   # se genera en el render con la duración exacta de la escena
            spec = item.path("build", f"scene_{scene.id:02d}_1.motion.json")
            spec.write_text(json.dumps(motion_spec(v.motion, scene.id), ensure_ascii=False), encoding="utf-8")
            manifest.append({"scene": scene.id, "kind": v.kind, "file": str(spec.relative_to(item.dir)),
                             "placeholder": False, **OWN})
            continue
        if v.kind == "text_card":
            out = build / f"scene_{scene.id:02d}_1.jpg"
            text_card(out, v.on_screen or scene.text[:40], vis, vid["width"], vid["height"], variant=scene.id)
            manifest.append({"scene": scene.id, "kind": v.kind, "file": str(out.relative_to(item.dir)),
                             "placeholder": False, **OWN})
            continue
        sources = chosen.get(str(scene.id)) or ([v.asset] if v.asset else [])
        files = [(rel, resolve_asset(brand, rel)) for rel in sources]
        files = [(rel, f) for rel, f in files if f]
        if v.motion.get("type") == "cutout" and files:   # producto recortado sobre color de marca
            from gos.video.motion import make_cutout
            cut = make_cutout(str(files[0][1]), config.CACHE_DIR / "cutouts")
            if cut:
                spec = item.path("build", f"scene_{scene.id:02d}_1.motion.json")
                spec.write_text(json.dumps({**v.motion, "cutout": str(cut)}, ensure_ascii=False), encoding="utf-8")
                rel = files[0][0]
                lic = lic_db.get(Path(rel).name, {})
                manifest.append({"scene": scene.id, "kind": "motion", "file": str(spec.relative_to(item.dir)),
                                 "placeholder": False, "origin": rel,
                                 **{key: lic.get(key, "") for key in ("source", "license", "author", "url", "title")},
                                 "ai_generated": False, "missing_license": not lic.get("license")})
                continue
        if v.motion.get("type") == "cutout":
            v = v.model_copy(update={"motion": {"type": "kinetic", "lines": v.motion.get("lines", []),
                                                "highlight": v.motion.get("highlight", [1])}} if not files else
                             {"motion": {}})
        if v.motion.get("type") == "compare" and not files:
            v = v.model_copy(update={"motion": {"type": "kinetic", "lines": v.motion.get("fallback_lines") or
                                                [x for x in v.motion.get("labels", [])], "highlight": [1]}})
        if v.motion.get("type") == "compare" and len(files) == 1:
            v = v.model_copy(update={"motion": {}})
        if not files and v.motion:   # sin foto con licencia: motion graphics de respaldo definido en el guion
            spec = item.path("build", f"scene_{scene.id:02d}_1.motion.json")
            spec.write_text(json.dumps(motion_spec(v.motion, scene.id), ensure_ascii=False), encoding="utf-8")
            manifest.append({"scene": scene.id, "kind": "motion", "file": str(spec.relative_to(item.dir)),
                             "placeholder": False, "fallback_for": v.query, **OWN})
            continue
        if not files:
            out = build / f"scene_{scene.id:02d}_1.jpg"
            text_card(out, v.on_screen or "Imagen pendiente", vis, vid["width"], vid["height"], variant=scene.id,
                      label=f"PLACEHOLDER - IMAGEN PENDIENTE: {v.query[:110]}")
            manifest.append({"scene": scene.id, "kind": v.kind, "file": str(out.relative_to(item.dir)),
                             "placeholder": True, "query": v.query, **OWN})
            continue
        if v.motion.get("type") == "compare" and len(files) >= 2:   # antes / ahora del producto
            spec = item.path("build", f"scene_{scene.id:02d}_1.motion.json")
            spec.write_text(json.dumps({**v.motion, "images": [str(f) for _, f in files[:2]]}, ensure_ascii=False),
                            encoding="utf-8")
            for rel, _ in files[:2]:
                lic = lic_db.get(Path(rel).name, {})
                manifest.append({"scene": scene.id, "kind": "motion", "file": str(spec.relative_to(item.dir)),
                                 "placeholder": False, "origin": rel,
                                 **{key: lic.get(key, "") for key in ("source", "license", "author", "url", "title")},
                                 "ai_generated": bool(lic.get("ai_generated", False)),
                                 "missing_license": not lic.get("license")})
            continue
        for k, (rel, src) in enumerate(files, 1):
            lic = lic_db.get(Path(rel).name, {})
            out = build / f"scene_{scene.id:02d}_{k}.jpg"
            # El título de escena sólo en la primera imagen; el crédito en todas.
            image_card(src, out, v.on_screen if k == 1 else "", vis, vid["width"], vid["height"],
                       credit=credit_line(lic) if lic.get("license") not in (None, "", "propia") else "")
            manifest.append({"scene": scene.id, "kind": v.kind, "file": str(out.relative_to(item.dir)),
                             "placeholder": False, "origin": rel,
                             **{key: lic.get(key, "") for key in ("source", "license", "author", "url", "title")},
                             "ai_generated": bool(lic.get("ai_generated", False)),
                             "missing_license": not lic.get("license")})
    item.path("assets_manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    summary = {"images": len(manifest), "placeholders": sum(m["placeholder"] for m in manifest),
               "missing_licenses": sum(bool(m.get("missing_license")) for m in manifest)}
    if item.state != "ASSETS_READY":   # re-ejecutar invalida las etapas posteriores
        item.transition("ASSETS_READY", note=json.dumps(summary))
    return summary
