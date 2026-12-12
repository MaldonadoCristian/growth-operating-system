"""Worker del Core: produce solo guiones aprobados en el panel y siempre informa el resultado."""
import json

from gos import core_worker
from gos.state import Item

from conftest import FIXTURE_SCRIPT


def _job(**over):
    script = json.loads(FIXTURE_SCRIPT.read_text(encoding="utf-8"))
    script["content_id"] = ""
    job = {"id": "job-1", "contentPieceId": "piece-1", "brand": "bluemoney",
           "topic": "El fundador de The North Face", "notes": "", "approvedBy": "Cristian", "script": script}
    job.update(over)
    return job


def _steps(calls, passed=True):
    def rec(name, ret=None):
        def fn(item):
            calls.append((name, item.state))
            return ret if ret is not None else {}
        return fn
    qa = {"passed": passed, "publishable": passed, "duration": 41.0,
          "checks": [{"check": "loudness", "ok": passed}]}
    return {"voice": rec("voice"), "images": rec("images"), "assets": rec("assets"), "render": rec("render"), "qa": rec("qa", qa),
            "caption": rec("caption")}


def test_produces_an_approved_script_and_records_who_approved():
    calls = []
    body = core_worker.process_job(_job(), _steps(calls))
    assert body["status"] == "qa_passed", body
    item = Item(body["gosContentId"])
    assert item.data["approval"]["by"] == "Cristian (aprobado en el panel)"
    assert item.data["core_job_id"] == "job-1"
    assert [c[0] for c in calls] == ["voice", "images", "assets", "render", "qa", "caption"]
    assert calls[0][1] == "SCRIPT_APPROVED"


def test_resumes_the_same_piece_after_a_crash():
    first = core_worker.process_job(_job(), _steps([]))
    again = core_worker.process_job(_job(), _steps([]))
    assert again["gosContentId"] == first["gosContentId"]
    assert len(list((Item(first["gosContentId"]).dir.parent).glob("*/state.json"))) == 1


def test_reports_qa_failure_without_caption():
    calls = []
    body = core_worker.process_job(_job(), _steps(calls, passed=False))
    assert body["status"] == "qa_failed"
    assert body["result"]["failed_checks"] == ["loudness"]
    assert "caption" not in [c[0] for c in calls]


def test_invalid_script_is_reported_and_nothing_is_produced():
    calls = []
    job = _job()
    job["script"]["pillar"] = "no-existe"
    body = core_worker.process_job(job, _steps(calls))
    assert body["status"] == "failed"
    assert "no-existe" in body["error"]
    assert calls == []
    assert "approval" not in Item(body["gosContentId"]).data


def test_errors_are_reported_not_raised():
    def boom(item):
        raise RuntimeError("sin ffmpeg")
    steps = _steps([])
    steps["render"] = boom
    body = core_worker.process_job(_job(), steps)
    assert body == {"status": "failed", "error": "RuntimeError: sin ffmpeg", "gosContentId": body["gosContentId"]}


def test_run_once_claims_produces_and_reports():
    class FakeApi:
        def __init__(self):
            self.jobs, self.reports = [_job()], []

        def claim(self, worker):
            assert worker.startswith("gos@")
            return self.jobs.pop() if self.jobs else None

        def report(self, job_id, body):
            self.reports.append((job_id, body["status"]))

    api = FakeApi()
    assert core_worker.run(once=True, api=api, steps=_steps([])) == 1
    assert api.reports == [("job-1", "qa_passed")]
    assert core_worker.run(once=True, api=api, steps=_steps([])) == 0


def test_missing_settings_fail_clearly(monkeypatch):
    for var in ("CORE_API_URL", "CORE_ORG_ID", "CORE_API_TOKEN"):
        monkeypatch.delenv(var, raising=False)
    try:
        core_worker.CoreApi.from_env()
    except core_worker.CoreError as exc:
        assert "CORE_API_URL" in str(exc)
    else:
        raise AssertionError("expected CoreError")


def test_accepts_the_exact_shape_the_core_sends():
    """El Core manda todos los campos del visual (vacíos si no aplican) y voice_direction como mapa."""
    job = _job()
    for scene in job["script"]["scenes"]:
        v = scene["visual"]
        v.setdefault("query", ""), v.setdefault("on_screen", ""), v.setdefault("images", 1), v.setdefault("motion", {})
    job["script"]["voice_direction"] = {"1": "[intrigued]", "cta": "[softly]"}
    body = core_worker.process_job(job, _steps([]))
    assert body["status"] == "qa_passed", body


def test_image_search_failure_does_not_stop_production():
    calls = []
    steps = _steps(calls)

    def boom(item):
        raise RuntimeError("sin red")
    steps["images"] = boom
    body = core_worker.process_job(_job(), steps)
    assert body["status"] == "qa_passed"
    assert "assets" in [c[0] for c in calls]
