"""Study-material library: PDF text extraction, storage and keyword search.

Each uploaded PDF becomes one JSON file in the data directory:
    {"id", "name", "pages", "chars", "added", "chunks": [{"page", "text"}]}

Search is a small BM25 over those chunks, so the app needs no vector database:
the topic you type picks the passages that are sent to Claude.
"""
from __future__ import annotations

import json
import math
import re
import shutil
import subprocess
import tempfile
import time
import uuid
from collections import Counter
from pathlib import Path

CHUNK_CHARS = 1500
MAX_PDF_BYTES = 60_000_000

_WORD_RE = re.compile(r"[a-z0-9ऀ-ॿ]+")
_STOP = set(
    "a an the of and or to in on for by with as at from is are was were be been this that these those it its "
    "which who whom what when where how why can will shall may also than then into about under over such "
    "not no all any each other per their there they them he she we you your our his her".split()
)


class LibraryError(Exception):
    """A user-facing problem with the library (bad PDF, unknown id...)."""


# ----------------------------------------------------------------------------- PDF text


def _pages_with_pypdf(path: Path) -> list[str] | None:
    try:
        from pypdf import PdfReader
    except ImportError:
        return None
    try:
        reader = PdfReader(str(path))
        if reader.is_encrypted:
            try:
                reader.decrypt("")
            except Exception:  # noqa: BLE001
                raise LibraryError("This PDF is password-protected. Remove the password and upload again.")
        return [(page.extract_text() or "") for page in reader.pages]
    except LibraryError:
        raise
    except Exception as exc:  # noqa: BLE001 - any parser failure means "can't read"
        raise LibraryError(f"Could not read this PDF ({exc.__class__.__name__}). Is it a valid PDF file?") from exc


def _pages_with_pdftotext(path: Path) -> list[str] | None:
    if not shutil.which("pdftotext"):
        return None
    result = subprocess.run(["pdftotext", "-layout", "-enc", "UTF-8", str(path), "-"],
                            capture_output=True, timeout=300)
    if result.returncode != 0:
        raise LibraryError("Could not read this PDF. Is it a valid PDF file?")
    return result.stdout.decode("utf-8", errors="replace").split("\f")


def extract_pages(data: bytes) -> list[str]:
    """Return the text of each page of a PDF given as bytes."""
    if not data.startswith(b"%PDF"):
        raise LibraryError("That file is not a PDF.")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "upload.pdf"
        path.write_bytes(data)
        pages = _pages_with_pypdf(path)
        if pages is None:
            pages = _pages_with_pdftotext(path)
    if pages is None:
        raise LibraryError("No PDF reader is installed on the server. Run: pip install pypdf")
    return [_clean(p) for p in pages]


def _clean(text: str) -> str:
    text = text.replace("­", "").replace("\r", "\n")
    text = re.sub(r"-\n(?=[a-z])", "", text)           # re-join hyphenated line breaks
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text)
    return text.strip()


def chunk_pages(pages: list[str], size: int = CHUNK_CHARS) -> list[dict]:
    """Split page texts into ~size-character chunks on paragraph/sentence boundaries."""
    chunks: list[dict] = []
    for number, page in enumerate(pages, start=1):
        if not page.strip():
            continue
        buf = ""
        for para in re.split(r"\n\n+", page):
            para = para.strip()
            if not para:
                continue
            pieces = [para] if len(para) <= size else re.split(r"(?<=[.!?।])\s+", para)
            for piece in pieces:
                while len(piece) > size:              # a single very long "sentence"
                    if buf:
                        chunks.append({"page": number, "text": buf})
                        buf = ""
                    chunks.append({"page": number, "text": piece[:size]})
                    piece = piece[size:]
                if buf and len(buf) + len(piece) + 1 > size:
                    chunks.append({"page": number, "text": buf})
                    buf = ""
                buf = f"{buf}\n{piece}" if buf else piece
        if buf:
            chunks.append({"page": number, "text": buf})
    return chunks


# ----------------------------------------------------------------------------- search


def tokens(text: str) -> list[str]:
    return [w for w in _WORD_RE.findall(text.lower()) if w not in _STOP and len(w) > 1]


def rank_chunks(query: str, chunks: list[dict], k1: float = 1.4, b: float = 0.75) -> list[tuple[float, int]]:
    """BM25 scores for each chunk, best first. Returns [(score, index)] with score > 0."""
    q = set(tokens(query))
    if not q or not chunks:
        return []
    docs = [Counter(tokens(c["text"])) for c in chunks]
    avg = sum(sum(d.values()) for d in docs) / len(docs) or 1
    df = Counter(term for d in docs for term in q if term in d)
    n = len(docs)
    scored = []
    for i, d in enumerate(docs):
        length = sum(d.values()) or 1
        s = 0.0
        for term in q:
            tf = d.get(term)
            if not tf:
                continue
            idf = math.log(1 + (n - df[term] + 0.5) / (df[term] + 0.5))
            s += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * length / avg))
        if s > 0:
            scored.append((s, i))
    scored.sort(reverse=True)
    return scored


# ----------------------------------------------------------------------------- store


class Library:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, doc_id: str) -> Path:
        if not re.fullmatch(r"[a-f0-9]{12}", doc_id or ""):
            raise LibraryError("Unknown document.")
        return self.root / f"{doc_id}.json"

    def add_pdf(self, name: str, data: bytes) -> dict:
        if len(data) > MAX_PDF_BYTES:
            raise LibraryError(f"PDF is larger than {MAX_PDF_BYTES // 1_000_000} MB.")
        pages = extract_pages(data)
        chunks = chunk_pages(pages)
        chars = sum(len(c["text"]) for c in chunks)
        if chars < 50:
            raise LibraryError(
                "No text could be read from this PDF. It is probably scanned images; "
                "run it through OCR (for example Adobe Scan or `ocrmypdf`) and upload again."
            )
        name = re.sub(r"[\\/\x00-\x1f]", "", name or "").strip() or "study-material.pdf"
        doc = {"id": uuid.uuid4().hex[:12], "name": name[:150], "pages": len(pages), "chars": chars,
               "added": int(time.time()), "chunks": chunks}
        self._path(doc["id"]).write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        return self.summary(doc)

    @staticmethod
    def summary(doc: dict) -> dict:
        return {k: doc[k] for k in ("id", "name", "pages", "chars", "added")}

    def get(self, doc_id: str) -> dict:
        path = self._path(doc_id)
        if not path.is_file():
            raise LibraryError("Unknown document.")
        return json.loads(path.read_text(encoding="utf-8"))

    def list(self) -> list[dict]:
        docs = []
        for path in self.root.glob("*.json"):
            try:
                docs.append(self.summary(json.loads(path.read_text(encoding="utf-8"))))
            except (OSError, ValueError, KeyError):
                continue
        return sorted(docs, key=lambda d: d["added"], reverse=True)

    def delete(self, doc_id: str) -> None:
        path = self._path(doc_id)
        if not path.is_file():
            raise LibraryError("Unknown document.")
        path.unlink()

    def context(self, query: str, doc_ids: list[str] | None, budget: int = 40_000) -> dict:
        """Pick the passages most relevant to `query` from the chosen documents.

        Returns {"text": "...", "sources": [{"name", "pages"}], "matched": bool}. With no
        query match (or no query) it samples passages evenly across the documents instead.
        """
        ids = doc_ids if doc_ids else [d["id"] for d in self.list()]
        pool: list[dict] = []
        for doc_id in ids:
            doc = self.get(doc_id)
            pool.extend({"doc": doc["name"], "page": c["page"], "text": c["text"]} for c in doc["chunks"])
        if not pool:
            return {"text": "", "sources": [], "matched": False}
        ranked = [i for _, i in rank_chunks(query, pool)]
        matched = bool(ranked)
        if not ranked:  # spread a sample across the material
            step = max(1, len(pool) // max(1, budget // CHUNK_CHARS))
            ranked = list(range(0, len(pool), step))
        picked, used = [], 0
        for i in ranked:
            if used + len(pool[i]["text"]) > budget and picked:
                break
            picked.append(i)
            used += len(pool[i]["text"])
        picked.sort()  # keep reading order
        parts, pages = [], {}
        for i in picked:
            c = pool[i]
            parts.append(f"[{c['doc']} · p.{c['page']}]\n{c['text']}")
            pages.setdefault(c["doc"], set()).add(c["page"])
        sources = [{"name": name, "pages": sorted(p)} for name, p in pages.items()]
        return {"text": "\n\n".join(parts), "sources": sources, "matched": matched}
