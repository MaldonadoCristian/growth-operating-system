"""Caption final para revisión humana. No publica nada."""
from __future__ import annotations

from gos.brands import load_brand
from gos.script import assert_approved
from gos.state import Item


def build_caption(item: Item) -> str:
    item.require("QA_PASSED", "READY_FOR_REVIEW")
    brand = load_brand(item.brand)
    script = assert_approved(item)
    tags = list(dict.fromkeys(script.hashtags + brand.get("hashtags", [])))[:8]
    import json
    manifest = json.loads(item.path("assets_manifest.json").read_text(encoding="utf-8"))
    credits = list(dict.fromkeys(f"{m.get('title') or 'Imagen'}: {m['author']} ({m['license']})"
                                 for m in manifest if m.get("license") not in (None, "", "propio", "propia")))
    credit_txt = ("\n\nImágenes: " + " · ".join(credits)) if credits else ""
    text = f"{script.caption.strip()}\n\n{brand['cta']['default']}{credit_txt}\n\n{' '.join(tags)}\n"
    item.path("caption.txt").write_text(text, encoding="utf-8")
    if item.state != "READY_FOR_REVIEW":
        item.transition("READY_FOR_REVIEW", note="listo para revisión humana; no se publica automáticamente")
    return text
