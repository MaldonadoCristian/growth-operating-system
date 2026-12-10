import shutil

import pytest

from gos.video.render import scene_boundaries
from gos.video.subtitles import ass_color, build_ass

needs_ffmpeg = pytest.mark.skipif(not (shutil.which("ffmpeg") and shutil.which("espeak-ng")),
                                  reason="requiere ffmpeg y espeak-ng")


def test_ass_color_bgr():
    assert ass_color("#F5C400") == "&H0000C4F5"


def test_scene_boundaries():
    words = [{"word": w, "start": i * 0.5, "end": i * 0.5 + 0.4} for i, w in enumerate("a b c d e f".split())]
    assert scene_boundaries(["a b", "c d e"], words) == [0.0, 1.0, 2.5]


def test_ass_highlights_each_word():
    words = [{"word": w, "start": i, "end": i + 0.8} for i, w in enumerate(["hola", "che", "qué", "tal"])]
    ass = build_ass(words, {"words_per_line": 2, "highlight": "#FF0000"}, 1.0, 1080, 1920)
    assert ass.count("Dialogue:") == 4 and "0:00:01.00" in ass


@needs_ffmpeg
def test_end_to_end_offline_reel(approved_item):
    """Tema > guion > aprobación > voz (offline) > assets > render > QA > caption."""
    from gos.copywriter import build_caption
    from gos.qa import run_qa
    from gos.state import Item
    from gos.video.assets import prepare
    from gos.video.ffmpeg import probe
    from gos.video.render import render
    from gos.voice.engine import generate

    generate(approved_item, "offline")
    prepare(Item(approved_item.id))
    info = render(Item(approved_item.id))
    report = run_qa(Item(approved_item.id))
    v = next(s for s in probe(__import__("pathlib").Path(info["file"]))["streams"] if s["codec_type"] == "video")
    assert (v["width"], v["height"]) == (1080, 1920)
    assert report["passed"], [c for c in report["checks"] if not c["ok"]]
    assert not report["publishable"]           # voz de prueba + placeholder => no publicable
    assert "#BluemoneyCulture" in build_caption(Item(approved_item.id))
    assert Item(approved_item.id).state == "READY_FOR_REVIEW"


def test_subtitle_groups_break_on_sentence_and_length():
    words = [{"word": w, "start": i, "end": i + 0.8} for i, w in
             enumerate(["que", "vendés.", "Se", "trata", "extraordinariamente", "bien"])]
    ass = build_ass(words, {"words_per_line": 3, "uppercase": True}, 0, 1080, 1920)
    lines = [l.split(",,0,0,0,,")[1] for l in ass.splitlines() if l.startswith("Dialogue")]
    assert not any("VENDÉS." in l and "SE" in l.replace("VENDÉS.", "") for l in lines)
    assert all(len(l.replace("{\\\\r}", "")) < 120 for l in lines)
