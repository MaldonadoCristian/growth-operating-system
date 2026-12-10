"""Proveedores de voz. offline = prueba local gratis; elevenlabs = clon real de Cristian vía API oficial."""
from __future__ import annotations

import base64
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from gos import config
from gos.video.ffmpeg import probe_duration
from gos.voice.alignment import estimate_word_timings, words_from_char_alignment

ELEVEN_BASE = "https://api.elevenlabs.io/v1"


class VoiceError(Exception):
    pass


@dataclass
class VoiceResult:
    audio: bytes                    # mp3
    words: list[dict[str, Any]]     # [{word, start, end}]
    billed_chars: int
    timing_source: str              # "provider" | "estimated"


class OfflineProvider:
    """espeak-ng: sólo para probar el pipeline. NO es la voz de Cristian y no es publicable."""
    name = "offline"
    billable = False

    def identity(self, voice_cfg: dict[str, Any]) -> dict[str, Any]:
        return {"provider": self.name, "voice": "espeak-ng:es-419"}

    def synthesize(self, text: str, voice_cfg: dict[str, Any]) -> VoiceResult:
        with tempfile.TemporaryDirectory() as tmp:
            wav, mp3 = Path(tmp, "v.wav"), Path(tmp, "v.mp3")
            subprocess.run(["espeak-ng", "-v", "es-419", "-s", "165", "-w", str(wav), text],
                           check=True, capture_output=True)
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-ar", "44100",
                            "-ac", "1", "-b:a", "128k", str(mp3)], check=True)
            duration = probe_duration(mp3)
            return VoiceResult(mp3.read_bytes(), estimate_word_timings(text, duration), 0, "estimated")


class ElevenLabsProvider:
    name = "elevenlabs"
    billable = True

    def __init__(self) -> None:
        self.api_key = config.env("ELEVENLABS_API_KEY")
        # En la nube la key la inyecta el proxy (Network secret): no pasa por el código ni por el disco.
        self.proxy_auth = (config.env("GOS_ELEVENLABS_AUTH", "") or "").lower() == "proxy"
        if not self.api_key and not self.proxy_auth:
            raise VoiceError("Falta ELEVENLABS_API_KEY en tu .env local (ver .env.example), "
                             "o GOS_ELEVENLABS_AUTH=proxy si la key está como Network secret.")

    @property
    def headers(self) -> dict[str, str]:
        return {"xi-api-key": self.api_key} if self.api_key else {}

    def voice_id(self, voice_cfg: dict[str, Any]) -> str:
        """voice_id desde la variable de la marca; si falta, busca el clon EXISTENTE por nombre exacto."""
        var = voice_cfg.get("voice_id_env", "ELEVENLABS_VOICE_ID")
        vid = config.env(var)
        if vid:
            return vid
        name = voice_cfg.get("voice_name")
        if name:
            return self.resolve_voice_name(name)
        raise VoiceError(f"Falta {var} en tu .env local. Copiá el ID de tu clon existente "
                         "(ElevenLabs > Voices). El sistema no crea ni elige voces.")

    def resolve_voice_name(self, name: str) -> str:
        import json as _json
        import requests

        cache = config.DATA_DIR / "voices.json"
        known = _json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
        if name.lower() in known:
            return known[name.lower()]
        r = requests.get(f"{ELEVEN_BASE.replace('/v1', '/v2')}/voices", params={"search": name, "page_size": 100},
                         headers=self.headers, timeout=30)
        if r.status_code != 200:
            raise VoiceError(f"No pude listar tus voces ({r.status_code}): {r.text[:200]}")
        matches = [v for v in r.json().get("voices", []) if v.get("name", "").strip().lower() == name.lower()]
        if len(matches) != 1:
            raise VoiceError(f"Esperaba exactamente 1 voz llamada '{name}' en tu cuenta y encontré {len(matches)}. "
                             f"Definí {'ELEVENLABS_VOICE_ID'} con el ID correcto.")
        known[name.lower()] = matches[0]["voice_id"]
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(_json.dumps(known, indent=2), encoding="utf-8")
        return matches[0]["voice_id"]

    def model(self, voice_cfg: dict[str, Any]) -> str:
        return config.env("ELEVENLABS_MODEL_ID") or voice_cfg.get("model_id", "eleven_multilingual_v2")

    def identity(self, voice_cfg: dict[str, Any]) -> dict[str, Any]:
        return {"provider": self.name, "voice_id": self.voice_id(voice_cfg), "model": self.model(voice_cfg),
                "settings": voice_cfg.get("settings", {})}

    def synthesize(self, text: str, voice_cfg: dict[str, Any]) -> VoiceResult:
        import requests

        url = f"{ELEVEN_BASE}/text-to-speech/{self.voice_id(voice_cfg)}/with-timestamps"
        body = {"text": text, "model_id": self.model(voice_cfg), "voice_settings": voice_cfg.get("settings", {})}
        last_err: Exception | None = None
        for attempt in range(3):     # reintentos sólo ante errores transitorios
            try:
                r = requests.post(url, params={"output_format": "mp3_44100_128"}, json=body, timeout=120,
                                  headers={**self.headers, "Content-Type": "application/json"})
            except requests.RequestException as exc:
                last_err = exc
                continue
            if r.status_code in (429, 500, 502, 503, 504):
                last_err = VoiceError(f"ElevenLabs respondió {r.status_code}")
                import time
                time.sleep(2 ** attempt * 2)
                continue
            if r.status_code != 200:
                raise VoiceError(f"ElevenLabs respondió {r.status_code}: {r.text[:300]}")
            data = r.json()
            align = data.get("alignment") or data.get("normalized_alignment")
            audio = base64.b64decode(data["audio_base64"])
            billed = int(r.headers.get("character-cost") or len(text))
            if align:
                return VoiceResult(audio, words_from_char_alignment(align), billed, "provider")
            with tempfile.NamedTemporaryFile(suffix=".mp3") as f:
                f.write(audio)
                f.flush()
                return VoiceResult(audio, estimate_word_timings(text, probe_duration(Path(f.name))),
                                   billed, "estimated")
        raise VoiceError(f"ElevenLabs falló tras 3 intentos: {last_err}")

    def subscription(self) -> dict[str, Any]:
        import requests

        r = requests.get(f"{ELEVEN_BASE}/user/subscription", headers=self.headers, timeout=30)
        r.raise_for_status()
        d = r.json()
        return {k: d.get(k) for k in ("tier", "character_count", "character_limit", "next_character_count_reset_unix")}


def get_provider(name: str | None = None):
    name = (name or config.env("GOS_VOICE_PROVIDER", "offline")).lower()
    if name == "offline":
        return OfflineProvider()
    if name == "elevenlabs":
        return ElevenLabsProvider()
    raise VoiceError(f"Proveedor de voz desconocido: {name}")
