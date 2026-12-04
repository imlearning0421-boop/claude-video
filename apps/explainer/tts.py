"""Text-to-speech for explainer voice-overs.

Two providers, picked automatically:

* ElevenLabs (set ELEVENLABS_API_KEY): natural multilingual voices that handle
  Hinglish well. Model `eleven_multilingual_v2`.
* Microsoft Edge neural voices via the free `edge-tts` package
  (`pip install edge-tts`): Indian Hindi and English voices, no key needed.

Clips are cached on disk by (provider, voice, text), so re-rendering a video or
re-adding the voice-over costs nothing.
"""
from __future__ import annotations

import hashlib
import json
import os
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

ELEVEN_URL = "https://api.elevenlabs.io/v1"
ELEVEN_MODEL = "eleven_multilingual_v2"
# Default (premade) ElevenLabs voices that every account can use.
ELEVEN_VOICES = [
    {"id": "JBFqnCBsd6RMkjVDRZzb", "name": "George (warm male)"},
    {"id": "EXAVITQu4vr4xnSDxMaL", "name": "Sarah (soft female)"},
    {"id": "cgSgspJ2msm6clMCkdW9", "name": "Jessica (bright female)"},
    {"id": "nPczCjzI2devNBz1zQrb", "name": "Brian (deep male)"},
]
EDGE_VOICES = [
    {"id": "hi-IN-SwaraNeural", "name": "Swara (Hindi, female)"},
    {"id": "hi-IN-MadhurNeural", "name": "Madhur (Hindi, male)"},
    {"id": "en-IN-NeerjaNeural", "name": "Neerja (Indian English, female)"},
    {"id": "en-IN-PrabhatNeural", "name": "Prabhat (Indian English, male)"},
]
MAX_CHARS = 1500
CACHE_DIR = Path(os.environ.get("EXPLAINER_TTS_CACHE") or Path.home() / ".cache" / "explainer-tts")


# ElevenLabs plans cap concurrent requests (2 on the free tier): queue them here.
_ELEVEN_SLOTS = threading.BoundedSemaphore(int(os.environ.get("ELEVENLABS_CONCURRENCY") or 2))


class TTSError(Exception):
    """Voice-over could not be made; the message is safe to show the user."""


def _edge_available() -> bool:
    try:
        import edge_tts  # noqa: F401
    except ImportError:
        return False
    return True


def provider() -> str | None:
    """'elevenlabs', 'edge' or None, honouring EXPLAINER_TTS=elevenlabs|edge|off."""
    choice = os.environ.get("EXPLAINER_TTS", "").lower()
    if choice == "off":
        return None
    if choice in ("", "elevenlabs") and os.environ.get("ELEVENLABS_API_KEY"):
        return "elevenlabs"
    if choice in ("", "edge") and _edge_available():
        return "edge"
    return None


def _custom_eleven_voices() -> list[dict]:
    """Extra ElevenLabs voices from ELEVENLABS_VOICES="id:Name,id2:Name 2" (e.g. Indian voices you added)."""
    out = []
    for part in os.environ.get("ELEVENLABS_VOICES", "").split(","):
        vid, _, name = part.strip().partition(":")
        if vid:
            out.append({"id": vid.strip(), "name": (name or vid).strip()})
    return out


def voices() -> list[dict]:
    p = provider()
    if p == "elevenlabs":
        return _custom_eleven_voices() + ELEVEN_VOICES
    if p == "edge":
        return EDGE_VOICES
    return []


def status() -> dict:
    p = provider()
    return {"provider": p, "voices": voices()}


def _eleven(text: str, voice: str, attempts: int = 4) -> bytes:
    for attempt in range(attempts):
        with _ELEVEN_SLOTS:
            try:
                return _eleven_once(text, voice)
            except _RateLimited as exc:
                if attempt == attempts - 1:
                    raise TTSError("ElevenLabs is rate-limiting. Wait a moment and try again.") from exc
        time.sleep(1.0 + 1.5 * attempt)
    raise AssertionError("unreachable")


class _RateLimited(Exception):
    pass


def _eleven_once(text: str, voice: str) -> bytes:
    body = json.dumps({
        "text": text,
        "model_id": ELEVEN_MODEL,
        "voice_settings": {"stability": 0.45, "similarity_boost": 0.8, "style": 0.15, "use_speaker_boost": True},
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{ELEVEN_URL}/text-to-speech/{voice}?output_format=mp3_44100_128", data=body, method="POST",
        headers={"Content-Type": "application/json", "Accept": "audio/mpeg",
                 "xi-api-key": os.environ.get("ELEVENLABS_API_KEY", "")},
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            return res.read()
    except urllib.error.HTTPError as exc:
        detail = exc.read(2000).decode("utf-8", "replace")
        try:
            detail = json.loads(detail)["detail"]
            detail = detail.get("message", detail) if isinstance(detail, dict) else detail
        except (ValueError, KeyError, TypeError):
            pass
        if exc.code == 401:
            raise TTSError(f"ElevenLabs rejected the API key: {detail}") from exc
        if exc.code == 402:
            raise TTSError("ElevenLabs says this voice needs a paid plan, or your credits ran out. "
                           "Pick another voice.") from exc
        if exc.code == 429:
            raise _RateLimited() from exc
        raise TTSError(f"ElevenLabs error {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise TTSError(f"Could not reach ElevenLabs: {exc.reason}") from exc


def _edge(text: str, voice: str) -> bytes:
    import asyncio

    import edge_tts

    async def run() -> bytes:
        audio = bytearray()
        async for chunk in edge_tts.Communicate(text, voice, rate="+4%").stream():
            if chunk.get("type") == "audio":
                audio.extend(chunk["data"])
        return bytes(audio)

    try:
        data = asyncio.run(run())
    except Exception as exc:  # noqa: BLE001 - network / service errors from edge-tts
        raise TTSError(f"Edge voice failed: {exc}") from exc
    if not data:
        raise TTSError("Edge voice returned no audio. Check your internet connection.")
    return data


def synthesize(text: str, voice: str = "") -> bytes:
    """MP3 bytes for `text`. Raises TTSError."""
    text = " ".join(str(text or "").split())
    if not text:
        raise TTSError("Nothing to say.")
    if len(text) > MAX_CHARS:
        raise TTSError(f"Narration is longer than {MAX_CHARS} characters.")
    p = provider()
    if p is None:
        raise TTSError("No voice engine is set up. Set ELEVENLABS_API_KEY, or run `pip install edge-tts`, "
                       "then restart the app.")
    allowed = {v["id"] for v in voices()}
    if voice not in allowed:
        voice = voices()[0]["id"]
    key = hashlib.sha256(f"{p}\0{voice}\0{ELEVEN_MODEL if p == 'elevenlabs' else ''}\0{text}".encode()).hexdigest()
    cached = CACHE_DIR / f"{key}.mp3"
    if cached.is_file() and cached.stat().st_size > 0:
        return cached.read_bytes()
    data = _eleven(text, voice) if p == "elevenlabs" else _edge(text, voice)
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        tmp = cached.with_suffix(".part")
        tmp.write_bytes(data)
        tmp.replace(cached)
    except OSError:
        pass  # caching is best-effort
    return data
