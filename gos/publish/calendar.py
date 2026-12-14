"""Calendario de publicación por marca en data/calendar/<marca>.yaml."""
from __future__ import annotations

from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import yaml

from gos import config

PLATFORMS = ("instagram", "tiktok")


def path(brand: str) -> Path:
    return config.DATA_DIR / "calendar" / f"{brand}.yaml"


def load(brand: str) -> dict[str, Any]:
    p = path(brand)
    data = yaml.safe_load(p.read_text(encoding="utf-8")) if p.exists() else None
    return data or {"brand": brand, "timezone": "America/Buenos_Aires", "slots": []}


def save(cal: dict[str, Any]) -> Path:
    p = path(cal["brand"])
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(yaml.safe_dump(cal, allow_unicode=True, sort_keys=False), encoding="utf-8")
    return p


def schedule(brand: str, ids: list[str], start: date, at: str = "19:00", every_days: int = 1,
             platforms: tuple[str, ...] = PLATFORMS, mode: str = "test",
             dates: list[date] | None = None) -> dict[str, Any]:
    """Asigna un horario a cada pieza (una por día por defecto, o las fechas de `dates` en orden).
    Re-programar una pieza reemplaza su turno."""
    if dates and len(dates) != len(ids):
        raise ValueError("Tiene que haber una fecha por pieza.")
    cal = load(brand)
    slots = [s for s in cal["slots"] if s["id"] not in ids]
    for n, cid in enumerate(ids):
        d = dates[n] if dates else start + timedelta(days=n * every_days)
        slots.append({"id": cid, "when": f"{d.isoformat()} {at}", "platforms": list(platforms),
                      "mode": mode, "done": {}})
    cal["slots"] = sorted(slots, key=lambda s: s["when"])
    save(cal)
    return cal


def due(brand: str, now: datetime | None = None) -> list[dict[str, Any]]:
    """Turnos vencidos con alguna plataforma pendiente."""
    cal = load(brand)
    tz = ZoneInfo(cal.get("timezone", "America/Buenos_Aires"))
    now = now or datetime.now(tz)
    out = []
    for s in cal["slots"]:
        when = datetime.strptime(s["when"], "%Y-%m-%d %H:%M").replace(tzinfo=tz)
        pending = [p for p in s["platforms"] if p not in (s.get("done") or {})]
        if when <= now and pending:
            out.append({**s, "pending": pending})
    return out


def mark_done(brand: str, cid: str, platform: str, result: dict[str, Any]) -> None:
    cal = load(brand)
    for s in cal["slots"]:
        if s["id"] == cid:
            s.setdefault("done", {})[platform] = result
    save(cal)
