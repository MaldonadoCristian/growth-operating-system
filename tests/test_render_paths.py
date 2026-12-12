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
