#!/usr/bin/env python3
"""RBI Grade A Prep Studio: a small local web server.

    python3 apps/exam-prep/server.py            # then open http://localhost:8770

Endpoints
    GET    /api/status               {"engine", "mp4", "model", "pdf"}
    GET    /api/library              uploaded PDFs
    POST   /api/library              raw PDF body, X-Filename header -> document summary
    DELETE /api/library/<id>
    POST   /api/script   {"topic", "seconds", "docs"}             -> Hinglish script
    POST   /api/video    {"script", "seconds"}                     -> storyboard for the renderer
    POST   /api/mcq      {"topic", "count", "difficulty", "docs"}  -> MCQs
    POST   /api/tts      {"text", "voice"} -> MP3 narration
    POST   /api/mp4      WebM body -> MP4 (needs ffmpeg)
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import shutil
import sys
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATIC = HERE / "static"
EXPLAINER_STATIC = HERE.parent / "explainer" / "static"
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "explainer"))

import library  # noqa: E402
import prep  # noqa: E402
import storyboard  # noqa: E402
import tts  # noqa: E402

def _load_explainer_server():
    import importlib.util

    spec = importlib.util.spec_from_file_location("explainer_server", HERE.parent / "explainer" / "server.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


_explainer = _load_explainer_server()
webm_to_mp4, handle_tts = _explainer.webm_to_mp4, _explainer.handle_tts

MAX_JSON_BYTES = 1_000_000
MAX_VIDEO_BYTES = 500_000_000


def pdf_reader_available() -> bool:
    try:
        import pypdf  # noqa: F401
        return True
    except ImportError:
        return shutil.which("pdftotext") is not None


class Handler(BaseHTTPRequestHandler):
    server_version = "PrepStudio/1.0"
    library: library.Library  # set by make_server

    def log_message(self, fmt, *args):
        sys.stderr.write("  %s\n" % (fmt % args))

    def _send(self, status: int, body: bytes, ctype: str, extra: dict | None = None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, payload):
        self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def _body(self, limit: int) -> bytes | None:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > limit:
            self._json(413 if length > limit else 400, {"error": "Request body is missing or too large."})
            return None
        return self.rfile.read(length)

    def _req(self) -> dict | None:
        body = self._body(MAX_JSON_BYTES)
        if body is None:
            return None
        try:
            req = json.loads(body.decode("utf-8"))
            if not isinstance(req, dict):
                raise ValueError
            return req
        except (ValueError, UnicodeDecodeError):
            self._json(400, {"error": "Send a JSON object."})
            return None

    def _static(self, root: Path, rel: str):
        target = (root / rel).resolve()
        if root.resolve() not in target.parents or not target.is_file():
            self._json(404, {"error": "Not found"})
            return
        ctype = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype == "application/javascript":
            ctype += "; charset=utf-8"
        self._send(200, target.read_bytes(), ctype)

    # ------------------------------------------------------------------ GET / DELETE
    def do_GET(self):
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/status":
            self._json(200, {
                "engine": "claude" if storyboard.has_claude_credentials() else "offline",
                "mp4": shutil.which("ffmpeg") is not None,
                "model": prep.MODEL,
                "pdf": pdf_reader_available(),
                "tts": tts.status(),
            })
        elif path == "/api/library":
            self._json(200, {"documents": self.library.list()})
        elif path.startswith("/explainer/"):
            self._static(EXPLAINER_STATIC, path[len("/explainer/"):])
        else:
            self._static(STATIC, "index.html" if path in ("", "/") else path.lstrip("/"))

    def do_DELETE(self):
        path = urllib.parse.urlsplit(self.path).path
        if path.startswith("/api/library/"):
            try:
                self.library.delete(path.rsplit("/", 1)[-1])
            except library.LibraryError as exc:
                self._json(404, {"error": str(exc)})
                return
            self._json(200, {"ok": True})
            return
        self._json(404, {"error": "Not found"})

    # ------------------------------------------------------------------ POST
    def _material(self, req: dict, query: str, budget: int) -> dict:
        docs = req.get("docs")
        docs = [d for d in docs if isinstance(d, str)] if isinstance(docs, list) else None
        return self.library.context(query, docs, budget=budget)

    def do_POST(self):
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/library":
            body = self._body(library.MAX_PDF_BYTES)
            if body is None:
                return
            name = urllib.parse.unquote(self.headers.get("X-Filename") or "")
            try:
                doc = self.library.add_pdf(name, body)
            except library.LibraryError as exc:
                self._json(422, {"error": str(exc)})
                return
            self._json(200, {"document": doc})
            return
        if path == "/api/tts":
            handle_tts(self)
            return
        if path == "/api/mp4":
            if not shutil.which("ffmpeg"):
                self._json(501, {"error": "ffmpeg is not installed on the server."})
                return
            body = self._body(MAX_VIDEO_BYTES)
            if body is None:
                return
            try:
                mp4 = webm_to_mp4(body)
            except Exception as exc:  # noqa: BLE001
                self._json(500, {"error": f"MP4 conversion failed: {exc}"})
                return
            self._send(200, mp4, "video/mp4", {"Content-Disposition": 'attachment; filename="explainer.mp4"'})
            return
        if path not in ("/api/script", "/api/video", "/api/mcq"):
            self._json(404, {"error": "Not found"})
            return
        req = self._req()
        if req is None:
            return
        use_claude = storyboard.has_claude_credentials()
        try:
            if path == "/api/script":
                topic = str(req.get("topic") or "")
                material = self._material(req, topic, 40_000)
                result = prep.make_script(topic, material["text"], req.get("seconds", 90), use_claude)
                result["sources"] = material["sources"]
            elif path == "/api/video":
                result = prep.make_video(str(req.get("script") or ""), req.get("seconds", 90), use_claude,
                                         style=str(req.get("style") or "cartoon"))
            else:
                topic = str(req.get("topic") or "")
                material = self._material(req, topic, 60_000)
                result = prep.make_mcqs(topic, material["text"], req.get("count", 10),
                                        str(req.get("difficulty") or "mixed"), use_claude)
                result["sources"] = material["sources"]
        except (library.LibraryError, storyboard.StoryboardError) as exc:
            self._json(422, {"error": str(exc)})
            return
        except (TypeError, ValueError):
            self._json(400, {"error": "Some fields in the request have the wrong type."})
            return
        result["engine"] = "claude" if use_claude else "offline"
        self._json(200, result)


def make_server(host: str = "127.0.0.1", port: int = 8770, data_dir: Path | None = None) -> ThreadingHTTPServer:
    data_dir = Path(data_dir or os.environ.get("PREP_DATA_DIR") or HERE / "data" / "library")
    handler = type("BoundHandler", (Handler,), {"library": library.Library(data_dir)})
    return ThreadingHTTPServer((host, port), handler)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run RBI Grade A Prep Studio.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8770)
    parser.add_argument("--data-dir", type=Path, help="where uploaded PDFs are stored (default: apps/exam-prep/data)")
    args = parser.parse_args()
    server = make_server(args.host, args.port, args.data_dir)
    engine = f"Claude ({prep.MODEL})" if storyboard.has_claude_credentials() else \
        "offline (run `ant auth login` or set ANTHROPIC_API_KEY, and `pip install anthropic`)"
    print(f"RBI Grade A Prep Studio → http://{args.host}:{args.port}\nAI engine: {engine}")
    if not pdf_reader_available():
        print("Warning: no PDF reader found. Run: pip install pypdf")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
