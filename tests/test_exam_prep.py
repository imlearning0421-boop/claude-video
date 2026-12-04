"""RBI Grade A Prep Studio (apps/exam-prep): PDF library, prompts, and the local server."""
from __future__ import annotations

import importlib.util
import json
import re
import threading
import types
import urllib.error
import urllib.request
from pathlib import Path

import pytest

APP_DIR = Path(__file__).resolve().parent.parent / "apps" / "exam-prep"


def _load(name: str, filename: str):
    spec = importlib.util.spec_from_file_location(name, APP_DIR / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


import sys  # noqa: E402

sys.path.insert(0, str(APP_DIR))
library = _load("library", "library.py")
sys.modules["library"] = library
prep = _load("prep", "prep.py")
sys.modules["prep"] = prep
prep_server = _load("exam_prep_server", "server.py")
storyboard = prep.storyboard


def make_pdf(pages: list[str]) -> bytes:
    """A minimal valid PDF with one line of Helvetica text per page."""
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for text in pages:
        safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        stream = f"BT /F1 11 Tf 40 760 Td ({safe}) Tj ET"
        objs.append(f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream")
        content_id = len(objs)
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                    f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>")
        kids.append(f"{len(objs)} 0 R")
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>"
    out, offsets = b"%PDF-1.4\n", []
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{body}\nendobj\n".encode("latin-1")
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return out


PAGES = [
    "The repo rate is the rate at which RBI lends to banks under the Liquidity Adjustment Facility.",
    "The Standing Deposit Facility absorbs liquidity without collateral and is the floor of the LAF corridor.",
    "Herzberg's two-factor theory separates hygiene factors from motivators in management.",
]


# ----------------------------------------------------------------------------- library


def test_chunking_keeps_page_numbers_and_size():
    chunks = library.chunk_pages(["short page", "", "x. " * 2000])
    assert chunks[0] == {"page": 1, "text": "short page"}
    assert all(c["page"] == 3 for c in chunks[1:])
    assert all(len(c["text"]) <= library.CHUNK_CHARS for c in chunks)


def test_bm25_ranks_matching_chunk_first():
    chunks = [{"text": t} for t in PAGES]
    ranked = library.rank_chunks("standing deposit facility", chunks)
    assert ranked[0][1] == 1
    assert library.rank_chunks("", chunks) == []


def test_library_round_trip(tmp_path):
    pytest.importorskip("pypdf")
    lib = library.Library(tmp_path)
    doc = lib.add_pdf("notes.pdf", make_pdf(PAGES))
    assert doc["pages"] == 3 and doc["name"] == "notes.pdf"
    assert [d["id"] for d in lib.list()] == [doc["id"]]
    ctx = lib.context("Herzberg motivators", None, budget=200)
    assert ctx["matched"] and "Herzberg" in ctx["text"]
    assert ctx["sources"] == [{"name": "notes.pdf", "pages": [3]}]
    lib.delete(doc["id"])
    assert lib.list() == []


def test_library_rejects_bad_input(tmp_path):
    lib = library.Library(tmp_path)
    with pytest.raises(library.LibraryError, match="not a PDF"):
        lib.add_pdf("x.pdf", b"hello")
    with pytest.raises(library.LibraryError):
        lib.get("../../etc/passwd")


# ----------------------------------------------------------------------------- prompts + normalisation


def test_normalize_mcqs_drops_broken_questions():
    good = {"style": "statement", "question": "Q?", "options": list("abcde"), "answer": 2,
            "explanation": "Kyunki...", "concept": "LAF"}
    out = prep.normalize_mcqs({"questions": [good, {**good, "answer": 9}, {**good, "options": ["a", "b"]}]})
    assert len(out) == 1 and out[0]["answer"] == 2 and len(out[0]["options"]) == 5
    with pytest.raises(storyboard.StoryboardError):
        prep.normalize_mcqs({"questions": []})


def test_normalize_chalk_repairs_scenes():
    board = prep.normalize_chalk({"title": "Repo", "scenes": [
        {"type": "compare", "heading": "Repo vs SDF", "text": "Repo | SDF", "items": ["Collateral | Yes | No | extra"],
         "narration": "word " * 60, "duration": 3},
        {"type": "compare", "heading": "Broken", "text": "no pipe", "items": ["a", "b"]},
        {"type": "fact", "heading": "No value", "text": "Six members decide."},
        {"type": "flow", "heading": "One step", "items": ["only"]},
        {"type": "points", "heading": "Empty"},
        {"type": "weird", "heading": "Unknown", "items": ["x"], "duration": 99},
    ]})
    assert board["theme"] == "chalkboard"
    kinds = [s["type"] for s in board["scenes"]]
    assert kinds == ["compare", "points", "definition", "points", "points"]
    first = board["scenes"][0]
    assert first["items"] == ["Collateral | Yes | No"]
    assert first["duration"] >= 60 / 2.3          # long narration gets time to be spoken
    assert all(6 <= s["duration"] <= 30 for s in board["scenes"])
    with pytest.raises(storyboard.StoryboardError):
        prep.normalize_chalk({"scenes": []})


def test_cartoon_icons_match_renderer():
    js = (APP_DIR.parent / "explainer" / "static" / "cartoon.js").read_text(encoding="utf-8")
    library = js[js.index("const ICONS = {"):js.index("const SYNONYMS")]
    drawn = re.findall(r"^    (\w+): \(g", library, re.M)
    assert set(drawn) == set(prep.CARTOON_ICONS)
    assert all(name in prep.CARTOON_SYSTEM for name in prep.CARTOON_ICONS)


def test_normalize_cartoon_repairs_scenes():
    board = prep.normalize_cartoon({"title": "Repo", "scenes": [
        {"type": "story", "heading": "Repo deal", "text": "rbi:RBI | bank:Bank",
         "items": ["2 > 1 : bond : G-Secs", "1 > 2 : coins : Loan", "3 > 1 : cash : bad actor", "1 > 1 : x",
                   "2 says : Funds chahiye", "1 up : Rate hiked"], "narration": "Dekho.", "duration": 4},
        {"type": "story", "heading": "No cast", "text": "rbi:RBI", "items": ["1 > 2 : coins : Loan"]},
        {"type": "chart", "heading": "No numbers", "items": ["Rates rose", "then fell"]},
        {"type": "chart", "heading": "Repo", "value": "%", "items": ["2022: 6.25", "2023: 6.5"]},
        {"type": "stat", "heading": "MPC", "value": "6", "text": "members", "items": ["Section 45ZB"]},
        {"type": "stat", "heading": "No value", "text": "Six members decide."},
        {"type": "points", "heading": "Empty"},
    ]})
    assert board["theme"] == "cartoon"
    kinds = [s["type"] for s in board["scenes"]]
    assert kinds == ["story", "points", "points", "chart", "stat", "points"]
    story = board["scenes"][0]
    assert story["items"] == ["2 > 1 : bond : G-Secs", "1 > 2 : coins : Loan", "2 says : Funds chahiye"]
    assert story["duration"] >= 3 * 2.5 + 3          # time for every action to play
    assert board["scenes"][1]["items"][0].startswith("idea | ")
    assert board["scenes"][2]["items"][0] == "chart | Rates rose"
    assert board["scenes"][4]["items"] == ["idea", "Section 45ZB"]
    assert all(6 <= s["duration"] <= 30 for s in board["scenes"])


def test_offline_chalk_uses_script_sections():
    text = prep.script_to_text(prep.offline_script("Standing Deposit Facility", "SDF absorbs liquidity. No collateral."))
    board = prep.offline_chalk(text)
    assert board["theme"] == "chalkboard"
    cartoon = prep.offline_cartoon(text)
    assert cartoon["theme"] == "cartoon" and cartoon["scenes"][0]["type"] == "title"
    assert all("|" in i for s in cartoon["scenes"] if s["type"] == "points" for i in s["items"])
    assert board["scenes"][0]["type"] == "title" and board["scenes"][-1]["type"] == "recap"


def test_script_text_has_all_parts():
    script = prep.normalize_script({"title": "LAF", "sections": [{"heading": "Hook", "narration": "Aaj hum LAF samjhenge."}],
                                    "key_facts": ["Repo is the LAF ceiling"], "exam_tips": ["Statement traps"]})
    text = prep.script_to_text(script)
    assert text.startswith("# LAF") and "## Key facts" in text and "Statement traps" in text


def test_ask_claude_sends_material_and_schema():
    captured = {}
    reply = {"questions": [{"style": "direct", "question": "Q?", "options": list("abcde"), "answer": 0,
                            "explanation": "e", "concept": "c"}]}

    class Stream:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def get_final_message(self):
            return types.SimpleNamespace(stop_reason="end_turn",
                                         content=[types.SimpleNamespace(type="text", text=json.dumps(reply))])

    def stream(**kwargs):
        captured.update(kwargs)
        return Stream()

    pytest.importorskip("anthropic")
    client = types.SimpleNamespace(beta=types.SimpleNamespace(messages=types.SimpleNamespace(stream=stream)))
    result = prep.make_mcqs("Repo rate", "NOTES-XYZ", 5, "hard", use_claude=True, client=client)
    assert len(result["questions"]) == 1
    assert captured["model"] == prep.MODEL
    assert captured["output_config"]["format"]["schema"] == prep.MCQ_SCHEMA
    assert "NOTES-XYZ" in captured["messages"][0]["content"]
    assert "5 options" in captured["system"]


def test_mcqs_need_claude():
    with pytest.raises(storyboard.StoryboardError, match="needs Claude"):
        prep.make_mcqs("x", "", 5, "mixed", use_claude=False)


# ----------------------------------------------------------------------------- server


@pytest.fixture
def running_server(tmp_path, monkeypatch):
    monkeypatch.setenv("EXPLAINER_OFFLINE", "1")
    httpd = prep_server.make_server("127.0.0.1", 0, tmp_path)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()
    httpd.server_close()


def _req(url, payload=None, method=None, headers=None, raw=None):
    data = raw if raw is not None else (json.dumps(payload).encode() if payload is not None else None)
    req = urllib.request.Request(url, data=data, method=method,
                                 headers=headers or {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.loads(res.read())


def test_server_pages_and_renderer(running_server):
    with urllib.request.urlopen(running_server + "/", timeout=10) as res:
        assert b"RBI Grade A Prep Studio" in res.read()
    with urllib.request.urlopen(running_server + "/explainer/app.js", timeout=10) as res:
        assert b"window.explainer" in res.read()
    assert _req(running_server + "/api/status")["engine"] == "offline"
    with pytest.raises(urllib.error.HTTPError) as err:
        urllib.request.urlopen(running_server + "/explainer/../server.py", timeout=10)
    assert err.value.code == 404


def test_server_upload_script_video_flow(running_server):
    pytest.importorskip("pypdf")
    doc = _req(running_server + "/api/library", raw=make_pdf(PAGES), method="POST",
               headers={"Content-Type": "application/pdf", "X-Filename": "RBI%20notes.pdf"})["document"]
    assert doc["name"] == "RBI notes.pdf"
    assert _req(running_server + "/api/library")["documents"][0]["id"] == doc["id"]

    script = _req(running_server + "/api/script", {"topic": "Standing Deposit Facility", "docs": [doc["id"]]})
    assert script["engine"] == "offline" and "Standing Deposit Facility" in script["text"]
    assert 2 in script["sources"][0]["pages"]

    video = _req(running_server + "/api/video", {"script": script["text"], "seconds": 60})
    assert video["storyboard"]["theme"] == "cartoon" and video["storyboard"]["scenes"]
    chalk = _req(running_server + "/api/video", {"script": script["text"], "seconds": 60, "style": "chalkboard"})
    assert chalk["storyboard"]["theme"] == "chalkboard"

    with pytest.raises(urllib.error.HTTPError) as err:
        _req(running_server + "/api/mcq", {"topic": "repo"})
    assert err.value.code == 422

    assert _req(running_server + f"/api/library/{doc['id']}", method="DELETE")["ok"]
    assert _req(running_server + "/api/library")["documents"] == []


def test_server_rejects_non_pdf(running_server):
    with pytest.raises(urllib.error.HTTPError) as err:
        _req(running_server + "/api/library", raw=b"not a pdf", method="POST",
             headers={"Content-Type": "application/pdf", "X-Filename": "x.pdf"})
    assert err.value.code == 422


def test_online_build_uses_python_prompts(tmp_path, monkeypatch):
    build = _load("online_build", "online/build.py")
    monkeypatch.setattr(build, "DIST", tmp_path / "dist")
    out = build.build()
    names = {p.name for p in out.iterdir()}
    assert names == {"index.html", "prompts.js", "backend.js", "prep.js", "prep.css", "app.js", "style.css", "chalk.js", "cartoon.js"}
    prompts = (out / "prompts.js").read_text(encoding="utf-8")
    payload = json.loads(prompts.split("window.PREP_PROMPTS = ", 1)[1].rstrip().rstrip(";"))
    assert payload["MCQ_SYSTEM"] == prep.MCQ_SYSTEM
    assert payload["SCRIPT_SCHEMA"] == prep.SCRIPT_SCHEMA
    assert payload["CHALK_SCHEMA"] == prep.CHALK_SCHEMA
    assert payload["CARTOON_SYSTEM"] == prep.CARTOON_SYSTEM
    assert "<" not in prompts.split("=", 1)[1]  # safe to inline
    html = (out / "index.html").read_text(encoding="utf-8")
    assert 'src="backend.js"' in html and "/explainer/" not in html and "voice-row" not in html
