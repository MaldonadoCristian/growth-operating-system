"""Estado de cada pieza de contenido: IDs únicos, transiciones, historial y registro anti-duplicados."""
from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from gos import config

# Orden lineal del pipeline. Cada etapa exige el estado anterior.
STATES = [
    "BRIEF",
    "SCRIPT_DRAFT",
    "SCRIPT_APPROVED",
    "VOICED",
    "ASSETS_READY",
    "RENDERED",
    "QA_PASSED",
    "READY_FOR_REVIEW",
    "PUBLISH_APPROVED",   # la persona aprobó publicar (tarjeta o `gos approve-publish`)
    "PUBLISHED",          # publicado en al menos una plataforma (modo prueba o real)
]
TERMINAL_OR_SIDE = ["QA_FAILED", "REJECTED"]


class StateError(Exception):
    pass


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def slugify(text: str, max_len: int = 40) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    text = re.sub(r"[^a-zA-Z0-9]+", "-", text.lower()).strip("-")
    if len(text) > max_len:
        cut = text[:max_len + 1]
        text = cut.rsplit("-", 1)[0] if "-" in cut else text[:max_len]
    return text.rstrip("-") or "tema"


def topic_key(brand: str, topic: str) -> str:
    norm = " ".join(slugify(topic, 200).split("-"))
    return hashlib.sha256(f"{brand}|{norm}".encode()).hexdigest()[:16]


def sha256_json(data: Any) -> str:
    return hashlib.sha256(json.dumps(data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def _registry_path() -> Path:
    return config.DATA_DIR / "registry.json"


def load_registry() -> dict[str, Any]:
    path = _registry_path()
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {"items": {}, "topics": {}}


def save_registry(reg: dict[str, Any]) -> None:
    path = _registry_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(reg, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


class Item:
    """Una pieza de contenido: carpeta content/<id>/ con state.json."""

    def __init__(self, content_id: str):
        self.id = content_id
        self.dir = config.CONTENT_DIR / content_id
        self.state_path = self.dir / "state.json"
        if not self.state_path.exists():
            raise StateError(f"No existe la pieza '{content_id}'.")
        self.data = json.loads(self.state_path.read_text(encoding="utf-8"))

    # --- creación -------------------------------------------------------
    @classmethod
    def create(cls, brand: str, topic: str, pillar: str | None, notes: str = "", force: bool = False,
               date: str | None = None) -> "Item":
        reg = load_registry()
        key = topic_key(brand, topic)
        if key in reg["topics"] and not force:
            raise StateError(
                f"Tema duplicado: ya existe {reg['topics'][key]}. Usá --force para crear otra versión."
            )
        day = date or datetime.now(timezone.utc).strftime("%Y%m%d")
        base = f"{brand}-{day}-{slugify(topic, 32)}"
        content_id, n = base, 2
        while (config.CONTENT_DIR / content_id).exists():
            content_id, n = f"{base}-v{n}", n + 1
        folder = config.CONTENT_DIR / content_id
        folder.mkdir(parents=True)
        data = {
            "id": content_id,
            "brand": brand,
            "topic": topic,
            "pillar": pillar,
            "notes": notes,
            "topic_key": key,
            "state": "BRIEF",
            "created_at": now_iso(),
            "history": [{"at": now_iso(), "state": "BRIEF", "by": "system", "note": "creado"}],
            "artifacts": {},
        }
        (folder / "state.json").write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        reg["topics"][key] = content_id
        reg["items"][content_id] = {"brand": brand, "topic": topic, "created_at": data["created_at"]}
        save_registry(reg)
        return cls(content_id)

    # --- helpers --------------------------------------------------------
    @property
    def state(self) -> str:
        return self.data["state"]

    @property
    def brand(self) -> str:
        return self.data["brand"]

    def path(self, *parts: str) -> Path:
        return self.dir.joinpath(*parts)

    def save(self) -> None:
        tmp = self.state_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self.state_path)
        reg = load_registry()
        reg["items"].setdefault(self.id, {})["state"] = self.state
        save_registry(reg)

    def at_least(self, state: str) -> bool:
        if self.state in TERMINAL_OR_SIDE:
            return False
        return STATES.index(self.state) >= STATES.index(state)

    def require(self, *allowed: str) -> None:
        if self.state not in allowed:
            raise StateError(
                f"'{self.id}' está en {self.state}; esta etapa requiere {' o '.join(allowed)}."
            )

    def require_at_least(self, state: str) -> None:
        """Permite re-ejecutar una etapa (idempotencia) desde cualquier estado posterior."""
        if not (self.at_least(state) or self.state == "QA_FAILED"):
            raise StateError(f"'{self.id}' está en {self.state}; esta etapa requiere al menos {state}.")

    def transition(self, new_state: str, by: str = "system", note: str = "") -> None:
        if new_state not in STATES + TERMINAL_OR_SIDE:
            raise StateError(f"Estado desconocido: {new_state}")
        self.data["state"] = new_state
        self.data["history"].append({"at": now_iso(), "state": new_state, "by": by, "note": note})
        self.save()

    def set_artifact(self, name: str, value: Any) -> None:
        self.data["artifacts"][name] = value
        self.save()


def list_items(brand: str | None = None) -> list[dict[str, Any]]:
    rows = []
    for state_file in sorted(config.CONTENT_DIR.glob("*/state.json")):
        data = json.loads(state_file.read_text(encoding="utf-8"))
        if brand and data["brand"] != brand:
            continue
        rows.append(data)
    return rows
