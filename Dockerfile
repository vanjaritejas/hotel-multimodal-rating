FROM python:3.11-slim

# WITH_CLIP=1 adds torch + open_clip (~1 GB image) for semantic photo matching.
# Without it the app uses pixel-level photo checks and stays small.
ARG WITH_CLIP=0

# Run as a non-root user with UID 1000 (required by Hugging Face Spaces, good practice anywhere).
RUN useradd -m -u 1000 app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    TRUSTCHECK_ROOT=/app TRUSTCHECK_VISION=clip \
    HF_HOME=/app/.cache/huggingface PATH=/home/app/.local/bin:$PATH

WORKDIR /app
COPY pyproject.toml ./
COPY src ./src
RUN pip install --upgrade pip && \
    if [ "$WITH_CLIP" = "1" ]; then \
      pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu && pip install ".[clip]"; \
    else pip install . ; fi

COPY api ./api
COPY web ./web
RUN chown -R app:app /app
USER app

# Fetch the review sample, build the database, and (with CLIP) cache the model
# weights at build time so the first photo upload is fast.
RUN python -m trustcheck.data.fetch && python -m trustcheck.pipeline && \
    if [ "$WITH_CLIP" = "1" ]; then python -c "from trustcheck.vision.photos import get_clip; assert get_clip()"; fi

EXPOSE 8000
HEALTHCHECK CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:${PORT:-8000}/api/health')"
CMD ["sh", "-c", "uvicorn api.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
