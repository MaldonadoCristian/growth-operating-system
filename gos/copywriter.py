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
    text = f"{script.caption.strip()}\n\n{brand['cta']['default']}\n\n{' '.join(tags)}\n"
    item.path("caption.txt").write_text(text, encoding="utf-8")
    if item.state != "READY_FOR_REVIEW":
        item.transition("READY_FOR_REVIEW", note="listo para revisión humana; no se publica automáticamente")
    return text
