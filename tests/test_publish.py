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
