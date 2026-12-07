# services/ml/Dockerfile — multi-stage: install deps into a virtualenv, copy only the venv + code.

FROM python:3.12-slim AS build
RUN python -m venv /venv
COPY requirements.txt .
RUN /venv/bin/pip install --no-cache-dir -r requirements.txt
# Stage 6: download the embedding model (~130 MB) at BUILD time, so containers start offline and
# fast, and every container runs the exact same model files.
ENV EMBED_CACHE_DIR=/models
RUN /venv/bin/python -c "from fastembed import TextEmbedding; TextEmbedding('BAAI/bge-small-en-v1.5', cache_dir='/models')"

FROM python:3.12-slim
# No .pyc files in the image; logs go straight to stdout (no buffering), where Docker collects them.
ENV PATH=/venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 EMBED_CACHE_DIR=/models
RUN useradd --create-home --uid 10001 app
COPY --from=build /venv /venv
COPY --from=build /models /models
WORKDIR /srv
COPY app ./app
COPY data ./data
USER app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
