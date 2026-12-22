"""Local voice engine: Faster-Whisper STT + local Piper TTS (Edge-TTS opt-in)."""

from __future__ import annotations

import asyncio
import inspect
import io
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import wave
from typing import Optional

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from faster_whisper import WhisperModel

try:
    from piper_tts import PiperVoice as _PiperVoice
except Exception:  # pragma: no cover - depends on installed piper package
    try:
        from piper.voice import PiperVoice as _PiperVoice
    except Exception:
        try:
            from piper import PiperVoice as _PiperVoice
        except Exception:
            _PiperVoice = None

WHISPER_MODEL_NAME = "tiny.en"
WHISPER_MODEL_DIR = "/models/whisper"
PIPER_VOICE_NAME = "en_US-amy-medium"
PIPER_MODEL_PATH = f"/models/piper/{PIPER_VOICE_NAME}.onnx"

MAX_STT_BYTES = 15 * 1024 * 1024
MAX_TTS_CHARS = 2000
DEFAULT_TTS_ENGINE = "piper"
EDGE_TTS_TIMEOUT_SECONDS = 2.2
DEFAULT_EDGE_TTS_VOICE = "en-US-AvaMultilingualNeural"
DEFAULT_EDGE_TTS_RATE = "+12%"

app = FastAPI(title="OpenBelfry Voice Engine")

# Loaded once at startup so requests are fast and offline-capable.
whisper_model = WhisperModel(
    WHISPER_MODEL_NAME,
    device="cpu",
    compute_type="int8",
    download_root=WHISPER_MODEL_DIR,
)


def _load_piper_voice():
    """Loads the Piper voice into memory once at startup for fast local TTS."""
    if _PiperVoice is None:
        return None
    if not os.path.exists(PIPER_MODEL_PATH):
        return None
    try:
        return _PiperVoice.load(PIPER_MODEL_PATH)
    except Exception:
        try:
            return _PiperVoice.load(
                PIPER_MODEL_PATH,
                config_path=f"{PIPER_MODEL_PATH}.json",
            )
        except Exception:
            return None


piper_voice = _load_piper_voice()
# Piper's phonemizer is not safe to call concurrently from multiple threads.
_piper_lock = threading.Lock()


class TtsRequest(BaseModel):
    text: str


def _env_flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in ("1", "true", "yes", "on")


def _tts_engine_order() -> list[str]:
    """Returns TTS engines to try in order.

    Local Piper is the default first engine so short chunks synthesize in-memory
    with sub-second latency. Edge-TTS is only attempted when explicitly opted in
    via ``TTS_ENGINE=edge-tts`` (primary) or ``TTS_EDGE_ENABLED=1`` (fallback).
    """
    preferred = os.getenv("TTS_ENGINE", DEFAULT_TTS_ENGINE).strip().lower()
    edge_fallback = _env_flag("TTS_EDGE_ENABLED") or _env_flag("EDGE_TTS_ENABLED")
    if preferred in ("edge", "edge-tts", "edge_tts"):
        return ["edge-tts", "piper"]
    if edge_fallback:
        return ["piper", "edge-tts"]
    return ["piper"]


@app.get("/health")
def health() -> dict:
    engines = _tts_engine_order()
    edge_enabled = "edge-tts" in engines
    return {
        "ok": True,
        "stt": "faster-whisper",
        "stt_model": WHISPER_MODEL_NAME,
        "tts": engines[0],
        "ttsPrimary": engines[0],
        "ttsFallback": engines[1] if len(engines) > 1 else None,
        "ttsEngineOrder": engines,
        "edgeTtsEnabled": edge_enabled,
        "voice": os.getenv("EDGE_TTS_VOICE", DEFAULT_EDGE_TTS_VOICE)
        if edge_enabled
        else PIPER_VOICE_NAME,
        "fallbackVoice": PIPER_VOICE_NAME,
    }


def _input_suffix(filename: Optional[str]) -> str:
    if not filename:
        return ".webm"
    suffix = os.path.splitext(filename)[1]
    return suffix if suffix and len(suffix) <= 10 else ".webm"


@app.post("/stt")
async def stt(audio: UploadFile = File(...)) -> dict:
    data = await audio.read()
    if not data:
        raise HTTPException(status_code=400, detail="empty_audio")
    if len(data) > MAX_STT_BYTES:
        raise HTTPException(status_code=413, detail="audio_too_large")

    with tempfile.TemporaryDirectory(prefix="voice-stt-") as workdir:
        input_path = os.path.join(workdir, f"input{_input_suffix(audio.filename)}")
        wav_path = os.path.join(workdir, "audio.wav")
        with open(input_path, "wb") as handle:
            handle.write(data)

        conversion = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                input_path,
                "-ar",
                "16000",
                "-ac",
                "1",
                "-c:a",
                "pcm_s16le",
                wav_path,
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        if conversion.returncode != 0 or not os.path.exists(wav_path):
            detail = conversion.stderr.decode("utf-8", errors="ignore").strip()
            raise HTTPException(status_code=400, detail=f"audio_conversion_failed: {detail}")

        segment_stream, info = whisper_model.transcribe(
            wav_path,
            language="en",
            beam_size=1,
            vad_filter=False,
        )
        text_parts = []
        segments_payload = []
        for segment in segment_stream:
            segment_text = (segment.text or "").strip()
            if not segment_text:
                continue
            text_parts.append(segment_text)
            segments_payload.append(
                {
                    "start": float(getattr(segment, "start", 0.0) or 0.0),
                    "end": float(getattr(segment, "end", 0.0) or 0.0),
                    "text": segment_text,
                }
            )
        text = " ".join(text_parts).strip()
        return {
            "text": text,
            "language": getattr(info, "language", None) or "en",
            "segments": segments_payload,
        }


def _piper_config_value(voice, name: str, default):
    config = getattr(voice, "config", None)
    if config is None:
        return default
    value = getattr(config, name, None)
    return default if value is None else value


def _pcm_to_wav(
    pcm: bytes,
    sample_rate: int,
    channels: int = 1,
    sample_width: int = 2,
) -> bytes:
    if not pcm:
        return b""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav_file:
        wav_file.setnchannels(max(1, int(channels)))
        wav_file.setsampwidth(max(1, int(sample_width)))
        wav_file.setframerate(max(1, int(sample_rate)))
        wav_file.writeframes(pcm)
    return buf.getvalue()


def _takes_wav_file(method) -> bool:
    """True when a Piper synthesize method expects a wave.Wave_write argument."""
    try:
        params = list(inspect.signature(method).parameters.values())
    except (TypeError, ValueError):
        return False
    # Bound methods expose parameters after `self`; index 0 is `text`.
    for param in params[1:]:
        if param.name in ("wav_file", "wav", "output_file", "file"):
            return True
    if len(params) >= 2:
        second = params[1]
        if (
            second.default is inspect.Parameter.empty
            and second.kind
            in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
        ):
            return True
    return False


def _write_wav_via(voice, method, text: str) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav_file:
        method(text, wav_file)
    return buf.getvalue()


def _audio_chunks_to_wav(voice, chunks) -> bytes:
    if not chunks:
        return b""
    first = chunks[0]
    sample_rate = int(
        getattr(first, "sample_rate", 0)
        or _piper_config_value(voice, "sample_rate", 22050)
    )
    channels = int(
        getattr(first, "sample_channels", 0)
        or _piper_config_value(voice, "num_channels", 1)
    )
    sample_width = int(
        getattr(first, "sample_width", 0)
        or _piper_config_value(voice, "sample_width", 2)
    )
    pcm = bytearray()
    for chunk in chunks:
        raw = getattr(chunk, "audio_int16_bytes", None)
        if raw is None and isinstance(chunk, (bytes, bytearray)):
            raw = bytes(chunk)
        if raw:
            pcm.extend(raw)
    return _pcm_to_wav(bytes(pcm), sample_rate, channels, sample_width)


def _synthesize_piper_in_memory(text: str) -> bytes:
    """Synthesizes speech with the preloaded PiperVoice without a subprocess."""
    voice = piper_voice
    if voice is None:
        return b""
    with _piper_lock:
        # piper-tts 1.2+/1.3+: synthesize_wav(text, wav_file) writes into a wave object.
        synthesize_wav = getattr(voice, "synthesize_wav", None)
        if callable(synthesize_wav):
            try:
                if _takes_wav_file(synthesize_wav):
                    data = _write_wav_via(voice, synthesize_wav, text)
                else:
                    result = synthesize_wav(text)
                    data = bytes(result) if isinstance(result, (bytes, bytearray)) else b""
                if data:
                    return data
            except Exception:
                pass

        synthesize = getattr(voice, "synthesize", None)
        if callable(synthesize):
            # Older API: synthesize(text, wav_file) writes into a wave object.
            if _takes_wav_file(synthesize):
                try:
                    data = _write_wav_via(voice, synthesize, text)
                    if data:
                        return data
                except Exception:
                    pass
            # Newer API: synthesize(text) yields AudioChunk objects.
            try:
                chunks = list(synthesize(text))
                data = _audio_chunks_to_wav(voice, chunks)
                if data:
                    return data
            except Exception:
                pass
            # Fallback in case the signature check missed a wave-writing variant.
            try:
                data = _write_wav_via(voice, synthesize, text)
                if data:
                    return data
            except Exception:
                pass

        # Streaming raw PCM API (16-bit mono at the voice's configured rate).
        synthesize_stream_raw = getattr(voice, "synthesize_stream_raw", None)
        if callable(synthesize_stream_raw):
            try:
                pcm_parts = []
                for chunk in synthesize_stream_raw(text):
                    if isinstance(chunk, (bytes, bytearray)):
                        pcm_parts.append(bytes(chunk))
                    elif chunk:
                        pcm_parts.append(bytes(chunk))
                sample_rate = int(_piper_config_value(voice, "sample_rate", 22050))
                channels = int(_piper_config_value(voice, "num_channels", 1))
                data = _pcm_to_wav(b"".join(pcm_parts), sample_rate, channels, 2)
                if data:
                    return data
            except Exception:
                pass
    return b""


def _run_piper(text: str, output_path: str) -> None:
    model_args = [
        "--model",
        PIPER_MODEL_PATH,
        "--output_file",
        output_path,
        "--length-scale",
        "0.88",
    ]
    piper_binary = shutil.which("piper")
    if piper_binary:
        command = [piper_binary, *model_args]
    else:
        command = [sys.executable, "-m", "piper", *model_args]
    subprocess.run(
        command,
        input=text.encode("utf-8"),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        check=True,
    )


async def _synthesize_edge_tts(text: str, voice: str, rate: str) -> bytes:
    import edge_tts

    communicate = edge_tts.Communicate(text, voice, rate=rate)
    buf = bytearray()

    async def _collect() -> None:
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio":
                data = chunk.get("data")
                if data:
                    buf.extend(data)

    await asyncio.wait_for(_collect(), timeout=EDGE_TTS_TIMEOUT_SECONDS)
    return bytes(buf)


async def _synthesize_piper(text: str) -> bytes:
    """Synthesizes with preloaded in-memory Piper, then subprocess last resort."""
    wav_bytes = await asyncio.to_thread(_synthesize_piper_in_memory, text)
    if wav_bytes:
        return wav_bytes

    with tempfile.TemporaryDirectory(prefix="voice-tts-") as workdir:
        out_path = os.path.join(workdir, "speech.wav")
        try:
            await asyncio.to_thread(_run_piper, text, out_path)
        except FileNotFoundError as exc:
            raise RuntimeError(f"piper_unavailable: {exc}") from exc
        except subprocess.CalledProcessError as exc:
            detail = (exc.stderr or b"").decode("utf-8", errors="ignore").strip()
            raise RuntimeError(f"tts_failed: {detail}") from exc

        if not os.path.exists(out_path) or os.path.getsize(out_path) == 0:
            raise RuntimeError("empty_audio_output")
        with open(out_path, "rb") as handle:
            wav_bytes = handle.read()
    if not wav_bytes:
        raise RuntimeError("empty_audio_output")
    return wav_bytes


@app.post("/tts")
async def tts(payload: TtsRequest) -> Response:
    text = payload.text.strip() if isinstance(payload.text, str) else ""
    if not text:
        raise HTTPException(status_code=400, detail="empty_text")
    text = text[:MAX_TTS_CHARS]

    voice = os.getenv("EDGE_TTS_VOICE", DEFAULT_EDGE_TTS_VOICE)
    rate = os.getenv("EDGE_TTS_RATE", DEFAULT_EDGE_TTS_RATE)
    errors: list[str] = []

    for engine in _tts_engine_order():
        if engine == "piper":
            try:
                wav_bytes = await _synthesize_piper(text)
            except Exception as exc:
                errors.append(str(exc))
                continue
            if wav_bytes:
                return Response(
                    content=wav_bytes,
                    media_type="audio/wav",
                    headers={"X-TTS-Provider": "piper-local"},
                )
            errors.append("piper_empty_audio")
            continue

        if engine == "edge-tts":
            try:
                mp3_bytes = await _synthesize_edge_tts(text, voice, rate)
            except Exception as exc:
                errors.append(f"edge_tts_failed: {exc}")
                continue
            if mp3_bytes:
                return Response(
                    content=mp3_bytes,
                    media_type="audio/mpeg",
                    headers={"X-TTS-Provider": "edge-tts"},
                )
            errors.append("edge_tts_empty_audio")

    detail = "; ".join(errors) or "tts_unavailable"
    status = 503 if any("piper_unavailable" in error for error in errors) else 500
    raise HTTPException(status_code=status, detail=detail)
