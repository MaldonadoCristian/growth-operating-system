from gos.video import cards
from gos.video.render import _ff_path


def test_ff_path_escapes_windows_drive():
    assert _ff_path(r"C:\Users\usuario\build\subs.ass") == r"C\:/Users/usuario/build/subs.ass"
    assert _ff_path("/tmp/build/subs.ass") == "/tmp/build/subs.ass"


def test_font_path_without_fontconfig(monkeypatch, tmp_path):
    def missing(*a, **k):
        raise FileNotFoundError("fc-match")
    monkeypatch.setattr(cards.subprocess, "run", missing)
    fonts = tmp_path / "Fonts"
    fonts.mkdir()
    (fonts / "arialbd.ttf").write_bytes(b"x")
    monkeypatch.setenv("WINDIR", str(tmp_path))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "none"))
    cards.font_path.cache_clear()
    assert cards.font_path("Inter") == str(fonts / "arialbd.ttf")
    cards.font_path.cache_clear()


def test_query_variants_shorten_studio_queries():
    from gos.images.search import query_variants
    v = query_variants("brown duck canvas work jacket isolated product photo")
    assert v[0] == "brown duck canvas work jacket isolated product photo"
    assert "brown duck canvas work" in v and "brown duck canvas" in v and "brown duck" not in v


def test_relevance_filter_drops_unrelated_titles():
    from gos.images.search import relevant
    q = "work jacket worn outdoors winter street"
    assert relevant({"provider": "openverse", "title": "Man in work jacket on a winter street", "tags": []}, q)
    assert not relevant({"provider": "openverse", "title": "Bridal costume of wool velvet", "tags": []}, q)
    assert relevant({"provider": "pexels", "title": "anything"}, q)


def test_pixabay_is_tried_first_when_key_present(monkeypatch):
    from gos.images import search as s
    monkeypatch.setattr(s, "_SEARCHERS", {
        "pixabay": lambda q: [{"provider": "pixabay", "title": "work jacket, winter, street", "tags": []}],
        "wikimedia": lambda q: [], "openverse": lambda q: []})
    monkeypatch.setattr("gos.config.env", lambda k, d=None: "x" if k == "PIXABAY_API_KEY" else d)
    assert s.search("work jacket winter street", ["openverse", "wikimedia"])[0]["provider"] == "pixabay"


def test_counter_reads_number_from_core_lines(monkeypatch):
    VIS = {"font_title": "Inter", "font_body": "Inter"}
    from gos.video import motion
    seen = {}
    monkeypatch.setattr(motion, "kinetic", lambda p, *a: seen.setdefault("kinetic", p))
    monkeypatch.setattr(motion, "_background", lambda *a: seen.setdefault("bg", True))
    monkeypatch.setattr(motion, "_font", lambda *a: None)
    motion.counter({"type": "counter", "lines": ["US$9,3 millones", "Sotheby's"]}, VIS, 1080, 1920)
    assert seen["kinetic"]["lines"][0] == "US$9,3 millones"
    frame = motion.counter({"type": "counter", "lines": ["38", "camisetas"]}, VIS, 1080, 1920)
    assert callable(frame) and "bg" in seen
