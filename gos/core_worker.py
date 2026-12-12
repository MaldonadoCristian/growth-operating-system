"""Worker de producción para Bluemoney Creative OS.

Toma del Core (API en platform/) los guiones que una persona aprobó en el panel, produce el video con
el pipeline de GOS (voz > assets > render > QA > caption) e informa el resultado. No decide nada:
solo produce lo aprobado. Los topes de ElevenLabs de GOS siguen valiendo.

Variables (.env): CORE_API_URL, CORE_ORG_ID, CORE_API_TOKEN (token del usuario de servicio, `admin create-worker`).
"""
from __future__ import annotations

import json
import socket
import time
from typing import Any, Callable

import requests

from gos import config

TIMEOUT = 30


class CoreError(Exception):
    pass


class CoreApi:
    def __init__(self, url: str, org_id: str, token: str):
        self.url = url.rstrip("/")
        self.headers = {"authorization": f"Bearer {token}", "x-organization-id": org_id,
                        "content-type": "application/json"}

    @classmethod
    def from_env(cls) -> "CoreApi":
        url, org, token = config.env("CORE_API_URL"), config.env("CORE_ORG_ID"), config.env("CORE_API_TOKEN")
        if not (url and org and token):
            raise CoreError("Faltan CORE_API_URL, CORE_ORG_ID o CORE_API_TOKEN en el .env.")
        return cls(url, org, token)

    def claim(self, worker: str) -> dict[str, Any] | None:
        r = requests.post(f"{self.url}/production/claim", headers=self.headers,
                          data=json.dumps({"worker": worker}), timeout=TIMEOUT)
        if r.status_code == 204:
            return None
        if r.status_code != 200:
            raise CoreError(f"claim respondió {r.status_code}")
        return r.json()

    def report(self, job_id: str, body: dict[str, Any]) -> None:
        r = requests.post(f"{self.url}/production/{job_id}/result", headers=self.headers,
                          data=json.dumps(body, ensure_ascii=False), timeout=TIMEOUT)
        if r.status_code != 200:
            raise CoreError(f"result respondió {r.status_code}")


def _find_item_for_job(job_id: str):
    """Si el worker se cayó a mitad de camino, retoma la misma pieza en vez de crear otra (la voz queda en caché)."""
    from gos.state import Item
    if not config.CONTENT_DIR.exists():
        return None
    for state in config.CONTENT_DIR.glob("*/state.json"):
        try:
            if json.loads(state.read_text(encoding="utf-8")).get("core_job_id") == job_id:
                return Item(state.parent.name)
        except (OSError, json.JSONDecodeError):
            continue
    return None


def _produce_steps() -> dict[str, Callable]:
    from gos.copywriter import build_caption
    from gos.images.select import auto_select
    from gos.qa import run_qa
    from gos.video.assets import prepare
    from gos.video.render import render
    from gos.voice.engine import generate
    return {"voice": generate, "images": auto_select, "assets": prepare, "render": render, "qa": run_qa, "caption": build_caption}


def process_job(job: dict[str, Any], steps: dict[str, Callable] | None = None) -> dict[str, Any]:
    """Produce un trabajo y devuelve el cuerpo para informar al Core. Nunca lanza: los errores se informan."""
    from gos import script as s
    from gos.state import Item
    steps = steps or _produce_steps()
    item = None
    try:
        item = _find_item_for_job(job["id"])
        if item is None:
            item = Item.create(job["brand"], job["topic"], job["script"].get("pillar"), job.get("notes") or "",
                               force=True)
            item.data["core_job_id"] = job["id"]
            item.data["core_piece_id"] = job.get("contentPieceId")
            item.save()
        if item.state in ("BRIEF", "SCRIPT_DRAFT"):
            body = dict(job["script"], content_id=item.id)
            item.path("script.json").write_text(json.dumps(body, indent=1, ensure_ascii=False), encoding="utf-8")
            report = s.register_draft(item)
            if not report["ok"]:
                return {"status": "failed", "gosContentId": item.id,
                        "error": "El guion no pasa la validación de GOS: " + "; ".join(report["errors"])}
            item = Item(item.id)
        if item.state == "SCRIPT_DRAFT":
            # La aprobación la dio una persona en el Core; GOS registra quién fue.
            s.approve(item, f"{job['approvedBy']} (aprobado en el panel)")
        steps["voice"](Item(item.id))
        if "images" in steps:
            try:   # fotos con licencia comercial (Openverse / Wikimedia); si falla, quedan las de respaldo
                steps["images"](Item(item.id))
            except Exception as exc:  # noqa: BLE001
                print(f"  ! búsqueda de imágenes falló: {exc}", flush=True)
        steps["assets"](Item(item.id))
        steps["render"](Item(item.id))
        qa = steps["qa"](Item(item.id))
        if qa["passed"]:
            steps["caption"](Item(item.id))
        final = Item(item.id)
        result = {"duration": qa.get("duration"), "publishable": qa.get("publishable"),
                  "failed_checks": [c.get("name") or c.get("check") for c in qa.get("checks", []) if not c.get("ok")],
                  "video": (final.data.get("artifacts", {}).get("video") or {}).get("file"),
                  "state": final.state}
        return {"status": "qa_passed" if qa["passed"] else "qa_failed", "gosContentId": item.id, "result": result}
    except Exception as exc:  # noqa: BLE001 - todo error (incluido StateError) se informa al Core
        body = {"status": "failed", "error": f"{type(exc).__name__}: {exc}"[:2000]}
        if item is not None:
            body["gosContentId"] = item.id
        return body


def run(once: bool = False, interval: int = 60, api: CoreApi | None = None,
        steps: dict[str, Callable] | None = None) -> int:
    """Bucle del worker. Con --once procesa a lo sumo un trabajo y termina. Devuelve cuántos procesó."""
    api = api or CoreApi.from_env()
    worker = f"gos@{socket.gethostname()}"
    done = 0
    while True:
        job = api.claim(worker)
        if job:
            print(f"Produciendo {job['topic']} ({job['id'][:8]})…", flush=True)
            body = process_job(job, steps)
            api.report(job["id"], body)
            print(f"  → {body['status']}{' · ' + body['error'] if body.get('error') else ''}", flush=True)
            done += 1
        if once:
            return done
        if not job:
            time.sleep(interval)
