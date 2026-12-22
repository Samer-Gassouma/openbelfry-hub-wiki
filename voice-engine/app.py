"""Local voice engine: Faster-Whisper STT + local Piper TTS (Edge-TTS opt-in)."""

from __future__ import annotations

import asyncio
import inspect
import io
import math
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import wave
from typing import Optional

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from faster_whisper import WhisperModel

try:
    from fastembed import TextEmbedding as _TextEmbedding
except Exception:  # pragma: no cover - optional in local dev/test envs
    _TextEmbedding = None

try:
    import numpy as _np
except Exception:  # pragma: no cover - numpy ships with fastembed
    _np = None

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
EMBEDDING_MODEL_NAME = "BAAI/bge-small-en-v1.5"
FASTEMBED_CACHE_PATH = os.environ.get("FASTEMBED_CACHE_PATH", "/models/fastembed")

MAX_STT_BYTES = 15 * 1024 * 1024
MAX_TTS_CHARS = 2000
MAX_PITCH_SEMITONES = 6.0
PITCH_SHIFT_THRESHOLD = 0.05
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


def _load_embedding_model():
    """Loads the tiny ONNX embedding model once so classification runs in ms."""
    if _TextEmbedding is None:
        return None
    try:
        return _TextEmbedding(
            model_name=EMBEDDING_MODEL_NAME,
            cache_dir=FASTEMBED_CACHE_PATH,
        )
    except Exception:
        return None


embedding_model = _load_embedding_model()
_embedding_lock = threading.Lock()
_candidate_embedding_cache: dict[tuple[str, str, str], list[float]] = {}
_candidate_cache_lock = threading.Lock()


class TtsRequest(BaseModel):
    text: str
    pitch: float = 0.0


class EmbedRequest(BaseModel):
    texts: list[str] = []


class ClassifyCandidate(BaseModel):
    id: str
    label: str = ""
    description: str = ""


class ClassifyRequest(BaseModel):
    text: str = ""
    candidates: list[ClassifyCandidate] = []
    top_k: int = 3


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
        "embeddings": {
            "ready": embedding_model is not None,
            "model": EMBEDDING_MODEL_NAME,
        },
    }


def _embed_texts(texts: list[str]) -> list[list[float]]:
    if embedding_model is None or _np is None:
        raise HTTPException(status_code=503, detail="embeddings_unavailable")
    if not texts:
        return []
    with _embedding_lock:
        raw_vectors = list(embedding_model.embed(texts))
    normalized: list[list[float]] = []
    for vector in raw_vectors:
        arr = _np.asarray(vector, dtype=_np.float32)
        norm = float(_np.linalg.norm(arr))
        if norm > 0:
            arr = arr / norm
        normalized.append(arr.tolist())
    return normalized


def _candidate_text(candidate: ClassifyCandidate) -> str:
    label = candidate.label.strip()
    description = candidate.description.strip()
    if label and description:
        return f"{label}: {description}"
    return label or description or candidate.id


@app.post("/embed")
def embed(payload: EmbedRequest) -> dict:
    started = time.perf_counter()
    texts = [text for text in payload.texts if isinstance(text, str)]
    embeddings = _embed_texts(texts) if texts else []
    latency_ms = (time.perf_counter() - started) * 1000.0
    return {
        "model": EMBEDDING_MODEL_NAME,
        "embeddings": embeddings,
        "latency_ms": round(latency_ms, 2),
    }


@app.post("/classify")
def classify(payload: ClassifyRequest) -> dict:
    started = time.perf_counter()
    query = payload.text.strip() if isinstance(payload.text, str) else ""
    candidates = payload.candidates
    top_k = payload.top_k if isinstance(payload.top_k, int) and payload.top_k > 0 else 3

    if not query or not candidates:
        latency_ms = (time.perf_counter() - started) * 1000.0
        return {
            "model": EMBEDDING_MODEL_NAME,
            "scores": [],
            "latency_ms": round(latency_ms, 2),
        }

    keys = [(c.id, c.label, c.description) for c in candidates]
    with _candidate_cache_lock:
        missing: dict[tuple[str, str, str], str] = {}
        for candidate, key in zip(candidates, keys):
            if key not in _candidate_embedding_cache and key not in missing:
                missing[key] = _candidate_text(candidate)

    vectors = _embed_texts([query] + list(missing.values()))
    query_vector = vectors[0]
    if missing:
        with _candidate_cache_lock:
            for key, vector in zip(missing.keys(), vectors[1:]):
                _candidate_embedding_cache[key] = vector

    query_arr = _np.asarray(query_vector, dtype=_np.float32)
    scored: list[dict] = []
    with _candidate_cache_lock:
        for candidate, key in zip(candidates, keys):
            vector = _candidate_embedding_cache.get(key)
            score = (
                float(_np.dot(query_arr, _np.asarray(vector, dtype=_np.float32)))
                if vector is not None
                else 0.0
            )
            scored.append(
                {
                    "id": candidate.id,
                    "label": candidate.label,
                    "score": round(score, 6),
                }
            )
    scored.sort(key=lambda entry: entry["score"], reverse=True)
    latency_ms = (time.perf_counter() - started) * 1000.0
    return {
        "model": EMBEDDING_MODEL_NAME,
        "scores": scored[:top_k],
        "latency_ms": round(latency_ms, 2),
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


def _shift_pitch_wav(wav_bytes: bytes, pitch: float) -> bytes:
    """Shifts WAV pitch by ``pitch`` semitones while preserving playback tempo.

    Uses ffmpeg's asetrate/aresample/atempo chain. For the supported -6..6
    semitone range the rate factor stays within ~0.707..1.414, so a single
    atempo filter (valid 0.5..2.0) exactly compensates the speed change. Falls
    back to the original audio if anything fails.
    """
    if not wav_bytes:
        return wav_bytes
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wav_file:
            sample_rate = int(wav_file.getframerate())
    except Exception:
        return wav_bytes
    if sample_rate <= 0:
        return wav_bytes

    clamped = max(-MAX_PITCH_SEMITONES, min(MAX_PITCH_SEMITONES, float(pitch)))
    factor = 2.0 ** (clamped / 12.0)
    tempo = 1.0 / factor
    audio_filter = (
        f"asetrate={sample_rate * factor:.2f},"
        f"aresample={sample_rate},atempo={tempo:.6f}"
    )
    try:
        shifted = subprocess.run(
            [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "wav",
                "-i",
                "pipe:0",
                "-af",
                audio_filter,
                "-f",
                "wav",
                "pipe:1",
            ],
            input=wav_bytes,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
    except Exception:
        return wav_bytes
    if shifted.returncode != 0 or not shifted.stdout:
        return wav_bytes
    return shifted.stdout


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

    raw_pitch = payload.pitch if isinstance(payload.pitch, (int, float)) else 0.0
    pitch = (
        max(-MAX_PITCH_SEMITONES, min(MAX_PITCH_SEMITONES, float(raw_pitch)))
        if math.isfinite(raw_pitch)
        else 0.0
    )
    has_pitch_shift = abs(pitch) >= PITCH_SHIFT_THRESHOLD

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
                if has_pitch_shift:
                    wav_bytes = await asyncio.to_thread(
                        _shift_pitch_wav, wav_bytes, pitch
                    )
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
