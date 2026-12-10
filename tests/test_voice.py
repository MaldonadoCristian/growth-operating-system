import base64
import csv

import pytest

from gos import config
from gos.state import StateError
from gos.voice import engine
from gos.voice.alignment import estimate_word_timings, words_from_char_alignment
from gos.voice.providers import VoiceError


class FakeResponse:
    status_code = 200
    headers = {"character-cost": "0"}

    def __init__(self, text):
        chars = list(text)
        self._json = {
            "audio_base64": base64.b64encode(FAKE_MP3).decode(),
            "alignment": {"characters": chars,
                          "character_start_times_seconds": [i * 0.05 for i in range(len(chars))],
                          "character_end_times_seconds": [i * 0.05 + 0.05 for i in range(len(chars))]}}
        self.headers = {"character-cost": str(len(text))}

    def json(self):
        return self._json


FAKE_MP3 = b"ID3fake-mp3-bytes"


@pytest.fixture
def eleven(monkeypatch):
    calls = []
    monkeypatch.setenv("ELEVENLABS_API_KEY", "test-key-no-real")
    monkeypatch.setenv("ELEVENLABS_VOICE_ID", "voz-de-prueba")

    def fake_post(url, params=None, json=None, headers=None, timeout=None):
        calls.append({"url": url, "json": json, "headers": headers})
        return FakeResponse(json["text"])

    import requests
    monkeypatch.setattr(requests, "post", fake_post)
    return calls


def test_char_alignment_to_words():
    align = {"characters": list("Hola che"), "character_start_times_seconds": [0, .1, .2, .3, .4, .5, .6, .7],
             "character_end_times_seconds": [.1, .2, .3, .4, .5, .6, .7, .8]}
    assert words_from_char_alignment(align) == [{"word": "Hola", "start": 0, "end": .4},
                                                {"word": "che", "start": .5, "end": .8}]


def test_estimated_timings_monotonic():
    w = estimate_word_timings("Hola, esto es una prueba. Fin.", 3.0)
    assert len(w) == 6 and all(a["start"] < b["start"] for a, b in zip(w, w[1:])) and w[-1]["end"] <= 3.0


def test_no_voice_without_approval(item_with_script, eleven):
    with pytest.raises(StateError):
        engine.generate(item_with_script, "elevenlabs")
    assert eleven == []


class FakeVoices:
    status_code = 200
    text = ""

    def __init__(self, names):
        self._names = names

    def json(self):
        return {"voices": [{"name": n, "voice_id": f"id-{i}"} for i, n in enumerate(self._names)]}


def _fake_get(monkeypatch, names):
    import requests
    seen = []

    def fake_get(url, params=None, headers=None, timeout=None):
        seen.append(url)
        return FakeVoices(names)
    monkeypatch.setattr(requests, "get", fake_get)
    return seen


def test_voice_resolved_by_exact_name_only(approved_item, monkeypatch, eleven):
    monkeypatch.delenv("ELEVENLABS_VOICE_ID")
    seen = _fake_get(monkeypatch, ["Cristian BlueMoney", "cristian bluemoney v2", "Otra"])
    engine.generate(approved_item, "elevenlabs")
    assert eleven[0]["url"].endswith("/text-to-speech/id-0/with-timestamps")
    assert len(seen) == 1 and (config.DATA_DIR / "voices.json").exists()


def test_missing_voice_never_guessed(approved_item, monkeypatch, eleven):
    monkeypatch.delenv("ELEVENLABS_VOICE_ID")
    _fake_get(monkeypatch, ["Cristian", "bluemoney"])          # ninguna coincide exacto
    with pytest.raises(VoiceError, match="exactamente 1"):
        engine.generate(approved_item, "elevenlabs")
    assert eleven == []


def test_proxy_auth_sends_no_key(approved_item, monkeypatch, eleven):
    monkeypatch.delenv("ELEVENLABS_API_KEY")
    monkeypatch.setenv("GOS_ELEVENLABS_AUTH", "proxy")
    engine.generate(approved_item, "elevenlabs")
    assert "xi-api-key" not in eleven[0]["headers"]


def test_elevenlabs_call_cache_and_ledger(approved_item, eleven):
    first = engine.generate(approved_item, "elevenlabs")
    assert not first["cache_hit"] and len(eleven) == 1
    assert eleven[0]["url"].endswith("/text-to-speech/voz-de-prueba/with-timestamps")
    assert eleven[0]["headers"]["xi-api-key"] == "test-key-no-real"
    second = engine.generate(approved_item, "elevenlabs")
    assert second["cache_hit"] and len(eleven) == 1            # no se volvió a llamar
    assert approved_item.path("audio", "narration.mp3").read_bytes() == FAKE_MP3
    rows = list(csv.DictReader((config.DATA_DIR / "voice_usage.csv").open()))
    assert [r["cache_hit"] for r in rows] == ["0", "1"]
    assert engine.month_usage() == first["chars"]
    # el ledger nunca guarda la API key
    assert "test-key" not in (config.DATA_DIR / "voice_usage.csv").read_text()


def test_monthly_limit_blocks_call(approved_item, monkeypatch, eleven):
    monkeypatch.setenv("ELEVENLABS_MONTHLY_CHAR_LIMIT", "100")
    with pytest.raises(VoiceError, match="tope mensual"):
        engine.generate(approved_item, "elevenlabs")
    assert eleven == []


def test_per_item_limit(approved_item, monkeypatch, eleven):
    monkeypatch.setenv("ELEVENLABS_MAX_CHARS_PER_ITEM", "50")
    with pytest.raises(VoiceError, match="por pieza"):
        engine.generate(approved_item, "elevenlabs")


def test_dry_run_does_not_call(approved_item, eleven):
    info = engine.generate(approved_item, "elevenlabs", dry_run=True)
    assert info["dry_run"] and eleven == [] and approved_item.state == "SCRIPT_APPROVED"


def test_anchored_timings_follow_pauses():
    from gos.voice.alignment import anchored_word_timings
    text = "Primera frase corta. Segunda frase un poco más larga que la otra."
    words = anchored_word_timings(text, 6.0, [(2.0, 2.6)])
    second = next(w for w in words if w["word"] == "Segunda")
    assert second["start"] >= 2.6 and words[-1]["end"] <= 6.0


def test_import_requires_approval(item_with_script, tmp_path):
    from gos.voice.engine import import_audio
    fake = tmp_path / "x.mp3"
    fake.write_bytes(b"x")
    with pytest.raises(StateError):
        import_audio(item_with_script, str(fake))
