"""Local preview: the page plus a stand-in answer server on http://127.0.0.1:7861

    python run_local.py          page as published now (no server configured: AWS notice)
    LIVE=1 python run_local.py   page talking to a stand-in server (canned answer)
"""
import os
import sys

os.environ.setdefault("MOCK", "1")
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "server"))

import uvicorn
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from app import app  # the answer server

if os.environ.get("LIVE") == "1":
    @app.get("/config.js")
    def config():
        return Response('window.ULTRIUM_API = "http://127.0.0.1:7861";', media_type="application/javascript")

app.mount("/", StaticFiles(directory=HERE, html=True), name="site")
uvicorn.run(app, host="127.0.0.1", port=7861)
