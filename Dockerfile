FROM python:3.11-slim

# WITH_CLIP=1 adds torch + open_clip (~1 GB image) for semantic photo matching.
# Without it the app uses pixel-level photo checks and stays small.
ARG WITH_CLIP=0
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    TRUSTCHECK_ROOT=/app TRUSTCHECK_VISION=clip

WORKDIR /app
COPY pyproject.toml ./
COPY src ./src
RUN pip install --upgrade pip && \
    if [ "$WITH_CLIP" = "1" ]; then \
      pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu && pip install ".[clip]"; \
    else pip install . ; fi

COPY api ./api
COPY web ./web
# Fetch the review sample and build the database at image build time.
RUN python -m trustcheck.data.fetch && python -m trustcheck.pipeline

EXPOSE 8000
CMD ["sh", "-c", "uvicorn api.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
