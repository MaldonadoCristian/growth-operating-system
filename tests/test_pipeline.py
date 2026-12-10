import json

import pytest

from gos import script
from gos.state import Item, StateError, slugify


def test_brands_load():
    from gos.brands import list_brands, load_brand
    assert {"bluemoney", "jaman", "personal-brand"} <= set(list_brands())
    assert load_brand("jaman")["voice"]["voice_id_env"] == "ELEVENLABS_VOICE_ID_JAMAN"


def test_slug_cuts_on_word():
    assert slugify("El fundador de The North Face que protegió", 32) == "el-fundador-de-the-north-face"


def test_duplicate_topic_blocked():
    Item.create("bluemoney", "Historia de Stone Island", "historias")
    with pytest.raises(StateError, match="duplicado"):
        Item.create("bluemoney", "historia de STONE island!", "historias")
    assert Item.create("bluemoney", "Historia de Stone Island", "historias", force=True).id.endswith("-v2")


def test_script_validation_errors(item_with_script):
    data = json.loads(item_with_script.path("script.json").read_text())
    data["sources"] = []
    data["pillar"] = "inexistente"
    item_with_script.path("script.json").write_text(json.dumps(data))
    report = script.check(item_with_script)
    assert not report["ok"]
    assert any("Pilar" in e for e in report["errors"])


def test_too_long_script_rejected(item_with_script):
    data = json.loads(item_with_script.path("script.json").read_text())
    data["scenes"][1]["text"] = "palabra " * 120
    item_with_script.path("script.json").write_text(json.dumps(data))
    assert any("Duración" in e for e in script.check(item_with_script)["errors"])


def test_approval_requires_human(item_with_script):
    script.register_draft(item_with_script)
    with pytest.raises(StateError):
        script.approve(item_with_script, "claude")
    script.approve(item_with_script, "Cristian")
    assert item_with_script.state == "SCRIPT_APPROVED"


def test_edit_after_approval_revokes(approved_item):
    data = json.loads(approved_item.path("script.json").read_text())
    data["cta"] = "Otro CTA distinto para la prueba."
    approved_item.path("script.json").write_text(json.dumps(data, ensure_ascii=False))
    with pytest.raises(StateError, match="cambió"):
        script.assert_approved(approved_item)
    report = script.register_draft(approved_item)
    assert "approval" not in approved_item.data and approved_item.state == "SCRIPT_DRAFT"
    assert any("revocó" in w for w in report["warnings"])
