FROM python:3.11-slim

WORKDIR /app

ENV FASTEMBED_CACHE_PATH=/models/fastembed

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Pre-download models at build time so container startup is instant and offline-capable.
RUN mkdir -p /models/piper /models/whisper /models/fastembed \
    && curl -fsSL https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx \
        -o /models/piper/en_US-amy-medium.onnx \
    && curl -fsSL https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx.json \
        -o /models/piper/en_US-amy-medium.onnx.json \
    && python3 -c "from faster_whisper import WhisperModel; WhisperModel('tiny.en', device='cpu', compute_type='int8', download_root='/models/whisper')" \
    && python3 -c "from fastembed import TextEmbedding; m = TextEmbedding(model_name='BAAI/bge-small-en-v1.5', cache_dir='/models/fastembed'); list(m.embed(['warmup']))"

COPY app.py /app/app.py

EXPOSE 8001

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8001"]
