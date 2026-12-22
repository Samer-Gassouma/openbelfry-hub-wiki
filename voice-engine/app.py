"""Local voice engine: Faster-Whisper STT + Edge-TTS/Piper TTS."""

from __future__ import annotations

import asyncio
import os
import shutil
import subprocess
import sys
import tempfile
from typing import Optional

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from faster_whisper import WhisperModel

WHISPER_MODEL_NAME = "tiny.en"
WHISPER_MODEL_DIR = "/models/whisper"
PIPER_VOICE_NAME = "en_US-amy-medium"
PIPER_MODEL_PATH = f"/models/piper/{PIPER_VOICE_NAME}.onnx"

MAX_STT_BYTES = 15 * 1024 * 1024
MAX_TTS_CHARS = 2000
EDGE_TTS_TIMEOUT_SECONDS = 8.0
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


class TtsRequest(BaseModel):
    text: str


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "stt": "faster-whisper",
        "stt_model": WHISPER_MODEL_NAME,
        "tts": "edge-tts",
        "ttsPrimary": "edge-tts",
        "ttsFallback": "piper",
        "voice": os.getenv("EDGE_TTS_VOICE", DEFAULT_EDGE_TTS_VOICE),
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

        segments, _info = whisper_model.transcribe(
            wav_path,
            language="en",
            beam_size=1,
            vad_filter=False,
        )
        text = " ".join(segment.text.strip() for segment in segments if segment.text).strip()
        return {"text": text}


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


@app.post("/tts")
async def tts(payload: TtsRequest) -> Response:
    text = payload.text.strip() if isinstance(payload.text, str) else ""
    if not text:
        raise HTTPException(status_code=400, detail="empty_text")
    text = text[:MAX_TTS_CHARS]

    voice = os.getenv("EDGE_TTS_VOICE", DEFAULT_EDGE_TTS_VOICE)
    rate = os.getenv("EDGE_TTS_RATE", DEFAULT_EDGE_TTS_RATE)
    try:
        mp3_bytes = await _synthesize_edge_tts(text, voice, rate)
    except Exception:
        mp3_bytes = b""

    if mp3_bytes:
        return Response(
            content=mp3_bytes,
            media_type="audio/mpeg",
            headers={"X-TTS-Provider": "edge-tts"},
        )

    with tempfile.TemporaryDirectory(prefix="voice-tts-") as workdir:
        out_path = os.path.join(workdir, "speech.wav")
        try:
            await asyncio.to_thread(_run_piper, text, out_path)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=503, detail=f"piper_unavailable: {exc}") from exc
        except subprocess.CalledProcessError as exc:
            detail = (exc.stderr or b"").decode("utf-8", errors="ignore").strip()
            raise HTTPException(status_code=500, detail=f"tts_failed: {detail}") from exc

        if not os.path.exists(out_path) or os.path.getsize(out_path) == 0:
            raise HTTPException(status_code=500, detail="empty_audio_output")

        with open(out_path, "rb") as handle:
            wav_bytes = handle.read()
        if not wav_bytes:
            raise HTTPException(status_code=500, detail="empty_audio_output")
        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={"X-TTS-Provider": "piper-local"},
        )
