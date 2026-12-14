from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest

from gos.publish import calendar, instagram, tiktok
from gos.publish.runner import allowed_mode
from gos.script import apply_pronunciations


def test_calendar_schedule_and_due(sandbox):
    calendar.schedule("bluemoney", ["a", "b", "c"], date(2026, 12, 14), "19:00")
    cal = calendar.load("bluemoney")
    assert [s["when"] for s in cal["slots"]] == ["2026-12-14 19:00", "2026-12-15 19:00", "2026-12-16 19:00"]
    now = datetime(2026, 12, 15, 20, 0, tzinfo=ZoneInfo("America/Buenos_Aires"))
    assert [s["id"] for s in calendar.due("bluemoney", now)] == ["a", "b"]
    calendar.mark_done("bluemoney", "a", "instagram", {"ok": 1})
    pend = {s["id"]: s["pending"] for s in calendar.due("bluemoney", now)}
    assert pend["a"] == ["tiktok"]


def test_test_mode_is_default(monkeypatch):
    monkeypatch.delenv("GOS_PUBLISH_ALLOW_LIVE", raising=False)
    assert allowed_mode("live") == "test"
    assert instagram.build_container("hola", "test")["trial_params"] == {"graduation_strategy": "MANUAL"}
    assert "trial_params" not in instagram.build_container("hola", "live")


def test_tiktok_chunks():
    assert tiktok.chunk_plan(50 * 1024 * 1024) == (50 * 1024 * 1024, 1)
    size, n = tiktok.chunk_plan(200 * 1024 * 1024)
    assert size == 10 * 1024 * 1024 and n == 20


def test_missing_credentials(monkeypatch):
    monkeypatch.delenv("IG_USER_ID", raising=False)
    monkeypatch.delenv("META_ACCESS_TOKEN", raising=False)
    with pytest.raises(instagram.PublishError):
        instagram._cfg()


def test_pronunciations_keep_word_count():
    m = {"Ralph Lauren": "Ralf Lóren", "Lauren": "Lóren", "Brooklyn": "Brúklin"}
    out = apply_pronunciations("Ralph Lauren en Brooklyn, Lauren.", m)
    assert out == "Ralf Lóren en Brúklin, Lóren."


def _carousel(tmp_path, n=3):
    from PIL import Image
    from gos.state import Item
    src = tmp_path / "slides_src"
    src.mkdir()
    for k in range(1, n + 1):
        Image.new("RGB", (108, 135), (k * 40, 0, 0)).save(src / f"slide-{k:02d}.png")
    it = Item.create("bluemoney", f"carrusel de prueba {n}", "educacion")
    it.path("slides").mkdir()
    for p in sorted(src.iterdir()):
        (it.path("slides") / p.name).write_bytes(p.read_bytes())
    it.path("caption.txt").write_text("Caption de prueba #BluemoneyCulture", encoding="utf-8")
    it.data["kind"] = "carousel"
    it.transition("PUBLISH_APPROVED", by="Tester")
    return it


def test_calendar_exact_dates_and_live(sandbox):
    calendar.schedule("bluemoney", ["x", "y"], date(2026, 12, 14), "19:00", mode="live",
                      dates=[date(2026, 12, 14), date(2026, 12, 16)])
    slots = calendar.load("bluemoney")["slots"]
    assert [(s["when"], s["mode"]) for s in slots] == [("2026-12-14 19:00", "live"), ("2026-12-16 19:00", "live")]


def test_carousel_dry_run_and_test_mode_refused(sandbox, monkeypatch):
    from gos.publish.runner import publish_item
    it = _carousel(sandbox)
    assert publish_item(it, "instagram", "live", dry_run=True)["slides"] == 3
    with pytest.raises(instagram.PublishError):
        publish_item(it, "tiktok", "live", dry_run=True)
    monkeypatch.delenv("GOS_PUBLISH_ALLOW_LIVE", raising=False)
    with pytest.raises(instagram.PublishError, match="modo prueba"):
        publish_item(it, "instagram", "live")       # sin habilitar live, cae a test y se rechaza


def test_carousel_api_flow(sandbox, monkeypatch):
    """Simula Graph API: sube slides a la Página, crea hijos, carrusel y publica."""
    from gos.publish.runner import publish_item
    it = _carousel(sandbox, 2)
    for k, v in {"IG_USER_ID": "ig1", "META_ACCESS_TOKEN": "tok", "FB_PAGE_ID": "pg1",
                 "GOS_PUBLISH_ALLOW_LIVE": "yes"}.items():
        monkeypatch.setenv(k, v)
    calls = []

    class R:
        def __init__(self, data, code=200):
            self._d, self.status_code, self.text = data, code, str(data)

        def json(self):
            return self._d

    def fake_get(url, params=None, headers=None, timeout=None):
        calls.append(("GET", url))
        if url.endswith("/pg1"):
            return R({"access_token": "pagetok"})
        if "/photo" in url:
            return R({"images": [{"width": 100, "source": "https://cdn/x-small.jpg"},
                                 {"width": 1080, "source": f"https://cdn/{url.rsplit('/', 1)[1]}.jpg"}]})
        return R({"status_code": "FINISHED"})

    n = {"photo": 0, "media": 0}

    def fake_post(url, data=None, files=None, headers=None, timeout=None):
        calls.append(("POST", url, dict(data or {})))
        if url.endswith("/pg1/photos"):
            assert files["source"][2] == "image/jpeg" and data["published"] == "false"
            n["photo"] += 1
            return R({"id": f"photo{n['photo']}"})
        if url.endswith("/ig1/media"):
            n["media"] += 1
            return R({"id": f"c{n['media']}"})
        if url.endswith("/ig1/media_publish"):
            return R({"id": "MEDIA9"})
        raise AssertionError(url)

    monkeypatch.setattr(instagram.requests, "get", fake_get)
    monkeypatch.setattr(instagram.requests, "post", fake_post)
    monkeypatch.setattr(instagram.time, "sleep", lambda s: None)
    res = publish_item(it, "instagram", "live")
    assert res["media_id"] == "MEDIA9" and res["slides"] == 2
    posts = [c for c in calls if c[0] == "POST" and c[1].endswith("/ig1/media")]
    assert posts[0][2] == {"image_url": "https://cdn/photo1.jpg", "is_carousel_item": "true"}
    assert posts[2][2]["media_type"] == "CAROUSEL" and posts[2][2]["children"] == "c1,c2"
    from gos.state import Item
    assert Item(it.id).state == "PUBLISHED"
