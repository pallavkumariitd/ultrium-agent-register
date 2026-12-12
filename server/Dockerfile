# GPU answer server (NVIDIA T4/A10G on AWS). Build from the repository root:
#   docker build -f server/Dockerfile -t ultrium-answer .
FROM nvidia/cuda:12.4.1-runtime-ubuntu22.04
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-pip && rm -rf /var/lib/apt/lists/*
# Prebuilt CUDA wheel of llama.cpp's Python binding (no compiler needed).
RUN pip3 install --no-cache-dir llama-cpp-python==0.3.4 \
      --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cu124
COPY server/requirements.txt /app/requirements.txt
RUN pip3 install --no-cache-dir -r /app/requirements.txt
WORKDIR /app
COPY server/app.py /app/app.py
COPY agents.json /app/agents.json
ENV MODEL_DIR=/models N_GPU_LAYERS=-1 PYTHONUNBUFFERED=1
EXPOSE 8000
CMD ["python3", "-m", "uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
