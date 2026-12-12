"""Ultrium answer server: question answering for trained agents, called by the public page.

The page (GitHub Pages) lists the agents itself; this server only answers questions.
Each trained agent is one 4-bit GGUF file in MODEL_DIR, named as in agents.json
("weights.repo_file"). Only one model is held in memory at a time and questions are
answered one at a time, in order.

Environment:
  MODEL_DIR       folder holding the .gguf files            (default /models)
  ALLOWED_ORIGINS comma-separated page origins allowed to call (default the GitHub Pages site)
  N_GPU_LAYERS    layers on the GPU; -1 = all (GPU machine), 0 = CPU only   (default -1)
  MOCK=1          no model: stream a canned reply (local testing)
"""
from __future__ import annotations

import asyncio
import json
import os
import threading
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse

ROOT = Path(__file__).resolve().parent
REGISTRY_PATH = next(p for p in (ROOT / "agents.json", ROOT.parent / "agents.json") if p.exists())
REGISTRY = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
AGENTS = {a["id"]: a for a in REGISTRY["agents"]}
MOCK = os.environ.get("MOCK") == "1"
MODEL_DIR = Path(os.environ.get("MODEL_DIR", "/models"))
N_GPU_LAYERS = int(os.environ.get("N_GPU_LAYERS", "-1"))
MAX_NEW_TOKENS = int(os.environ.get("MAX_NEW_TOKENS", "400"))
MAX_QUESTION_CHARS = 1500
ORIGINS = [o.strip() for o in os.environ.get(
    "ALLOWED_ORIGINS", "https://pallavkumariitd.github.io,http://localhost:7861,http://127.0.0.1:7861").split(",") if o.strip()]

ROLE = {"Core clinical": "clinical", "Clinical specialty": "specialty", "Biological foundation": "foundation"}


def system_prompt(a: dict) -> str:
    # Same wording the agents were trained with (pdf2dataset agent profiles).
    return (f"You are the {a['name']} {ROLE.get(a['group'], '')} agent of Ultrium AI. Answer from established "
            "medical knowledge, precisely. Do not give treatment, dosing or a diagnosis to a patient.")


class Runner:
    """Holds at most one model in memory and answers one question at a time."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.loaded_id: str | None = None
        self.llm = None
        self.waiting = 0

    def available(self, agent_id: str) -> bool:
        w = AGENTS.get(agent_id, {}).get("weights")
        return bool(w) and (MOCK or (MODEL_DIR / w["repo_file"]).exists())

    def _load(self, agent_id: str) -> None:
        from llama_cpp import Llama
        self.llm = None
        path = MODEL_DIR / AGENTS[agent_id]["weights"]["repo_file"]
        self.llm = Llama(model_path=str(path), n_ctx=2048, n_gpu_layers=N_GPU_LAYERS,
                         n_threads=os.cpu_count() or 2, verbose=False)
        self.loaded_id = agent_id

    def stream(self, agent_id: str, question: str):
        a = AGENTS[agent_id]
        self.waiting += 1
        entered = False
        try:
            if self.waiting > 1:
                yield {"type": "queue", "ahead": self.waiting - 1}
            with self.lock:
                self.waiting -= 1
                entered = True
                if MOCK:
                    yield from self._mock()
                    return
                if self.loaded_id != agent_id:
                    yield {"type": "status", "text": "Loading the model…"}
                    self._load(agent_id)
                prompt = f"[INST] {system_prompt(a)}\n\n{question} [/INST]"
                start, n = time.time(), 0
                for chunk in self.llm(prompt, max_tokens=MAX_NEW_TOKENS, temperature=a["temperature"],
                                      top_p=0.9, repeat_penalty=1.1, stream=True, stop=["[INST]", "</s>"]):
                    text = chunk["choices"][0]["text"]
                    if text:
                        n += 1
                        yield {"type": "token", "text": text}
                yield {"type": "done", "tokens": n, "seconds": round(time.time() - start, 1)}
        except Exception as e:                       # plain message for the reader, details in the log
            print("generation failed:", repr(e), flush=True)
            yield {"type": "error", "text": "The model could not answer just now. Please try again in a minute."}
        finally:
            if not entered:
                self.waiting -= 1

    def _mock(self):
        yield {"type": "status", "text": "Loading the model…"}
        time.sleep(0.8)
        reply = ("Caseous necrosis is a form of cell death in which the dead tissue keeps a soft, "
                 "cheese-like, friable appearance. It is typical of tuberculous granulomas, where "
                 "macrophages, lymphocytes and multinucleated giant cells surround a central zone of "
                 "amorphous, granular debris. Unlike coagulative necrosis, the tissue architecture is "
                 "completely lost, so outlines of the original cells cannot be made out under the microscope.")
        start = time.time()
        for w in reply.split(" "):
            time.sleep(0.05)
            yield {"type": "token", "text": w + " "}
        yield {"type": "done", "tokens": len(reply.split()), "seconds": round(time.time() - start, 1)}


runner = Runner()
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


@app.get("/api/health")
def health():
    """The page calls this to decide whether to open the Ask box for each agent."""
    return JSONResponse({"ok": True, "mock": MOCK, "loaded": runner.loaded_id,
                         "agents": [i for i in AGENTS if runner.available(i)]})


@app.post("/api/ask")
async def ask(req: Request):
    body = await req.json()
    agent_id, question = body.get("agent"), str(body.get("question", "")).strip()
    if agent_id not in AGENTS:
        raise HTTPException(404, "unknown agent")
    if not runner.available(agent_id):
        raise HTTPException(409, "this agent is not served here yet")
    if not question:
        raise HTTPException(400, "empty question")
    question = question[:MAX_QUESTION_CHARS]

    queue: asyncio.Queue = asyncio.Queue()
    loop = asyncio.get_running_loop()

    def work():
        for ev in runner.stream(agent_id, question):
            loop.call_soon_threadsafe(queue.put_nowait, ev)
        loop.call_soon_threadsafe(queue.put_nowait, None)

    threading.Thread(target=work, daemon=True).start()

    async def events():
        while (ev := await queue.get()) is not None:
            yield f"data: {json.dumps(ev)}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
