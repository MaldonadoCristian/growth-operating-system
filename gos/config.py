"""Rutas del proyecto y carga de .env sin dependencias externas."""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(os.environ.get("GOS_ROOT", Path(__file__).resolve().parent.parent))
BRANDS_DIR = ROOT / "brands"
CONTENT_DIR = Path(os.environ.get("GOS_CONTENT_DIR", ROOT / "content"))
DATA_DIR = Path(os.environ.get("GOS_DATA_DIR", ROOT / "data"))
CACHE_DIR = Path(os.environ.get("GOS_CACHE_DIR", ROOT / ".cache"))
OUTPUT_DIR = Path(os.environ.get("GOS_OUTPUT_DIR", ROOT / "output"))
ASSETS_DIR = ROOT / "assets"

_loaded = False


def load_env(path: Path | None = None) -> None:
    """Carga KEY=VALUE de .env sin pisar variables ya definidas. Nunca imprime valores."""
    global _loaded
    if _loaded and path is None:
        return
    env_path = path or ROOT / ".env"
    if env_path.exists():
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            value = value.strip().strip('"').strip("'")
            if value:
                os.environ.setdefault(key.strip(), value)
    _loaded = True


def env(key: str, default: str | None = None) -> str | None:
    load_env()
    value = os.environ.get(key)
    return value if value not in (None, "") else default


def env_int(key: str, default: int) -> int:
    value = env(key)
    try:
        return int(value) if value is not None else default
    except ValueError:
        raise SystemExit(f"La variable {key} debe ser un número entero.")
