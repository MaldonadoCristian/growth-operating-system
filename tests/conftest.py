import json
import os
import shutil
from pathlib import Path

import pytest

from gos import config

ROOT = Path(__file__).resolve().parent.parent
FIXTURE_SCRIPT = ROOT / "tests" / "fixtures" / "script_bluemoney.json"


@pytest.fixture(autouse=True)
def sandbox(tmp_path, monkeypatch):
    """Cada test corre con content/data/cache/output temporales y sin .env real."""
    for name in ("CONTENT_DIR", "DATA_DIR", "CACHE_DIR", "OUTPUT_DIR"):
        monkeypatch.setattr(config, name, tmp_path / name.lower())
    monkeypatch.setattr(config, "_loaded", True)          # no leer el .env del desarrollador
    for var in list(os.environ):
        if var.startswith(("ELEVENLABS_", "GOS_VOICE")):
            monkeypatch.delenv(var, raising=False)
    return tmp_path


@pytest.fixture
def item_with_script():
    from gos.state import Item
    item = Item.create("bluemoney", "El fundador de The North Face que protegió la Patagonia", "historias")
    data = json.loads(FIXTURE_SCRIPT.read_text(encoding="utf-8"))
    data["content_id"] = item.id
    item.path("script.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return item


@pytest.fixture
def approved_item(item_with_script):
    from gos import script
    assert script.register_draft(item_with_script)["ok"]
    script.approve(item_with_script, "Tester")
    return item_with_script
