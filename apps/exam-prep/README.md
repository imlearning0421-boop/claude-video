# RBI Grade A Prep Studio

A local study app for **RBI Grade A 2026** preparation. It has three sections:

1. **📚 Study material**: upload your PDFs (notes, RBI reports, Economic Survey or Budget
   chapters, Finance & Management books). The app reads the text and keeps a searchable library.
2. **🎬 Explainer video**: type a topic. Claude writes a **Hinglish explainer script** based
   on the matching pages of your PDFs, with sections, key facts and exam tips. You can edit
   the script, then turn it into an animated **motion-graphics video** with Hinglish subtitles
   and music, and download it as WebM or MP4.
3. **📝 MCQ practice**: get practice questions at **SBI PO Mains level** on a topic or on
   your whole library. Each question has 5 options, and the set mixes statement-based,
   match-the-following, assertion–reason, application and odd-one-out questions. There is an
   optional timer, and scoring uses SBI PO negative marking (+1 / −0.25). After you submit,
   you see an explanation in Hinglish for each question and the concepts to revise.

## Run it

```bash
pip install -r apps/exam-prep/requirements.txt
ant auth login                       # or: export ANTHROPIC_API_KEY=sk-ant-...
python3 apps/exam-prep/server.py     # open http://localhost:8770
```

Install `ffmpeg` to get the MP4 download button. Without ffmpeg you can still download WebM.
Without an Anthropic credential, the library still works and the script and video tabs make
rough offline drafts from your PDF text, but MCQs need Claude.

Uploaded PDFs are stored in `apps/exam-prep/data/library/`. Use `--data-dir` to keep them
somewhere else. Scanned PDFs (images only) have no text: run them through OCR first, for
example with `ocrmypdf in.pdf out.pdf`.

## Tips

- Pick specific topics, e.g. *“Standing Deposit Facility vs Reverse Repo”*, *“Basel III
  capital buffers”*, *“Herzberg's two-factor theory”*, *“Fiscal Responsibility and Budget
  Management Act”*. A specific topic finds better passages in your PDFs.
- Under **Use material from…** you can tick particular PDFs. With none ticked, the whole
  library is searched.
- Rates and figures change: Claude takes numbers from your material, and for anything not in
  your notes it tells you to check the latest RBI or Government release instead of guessing.
- The voice-over in the preview is your browser's text-to-speech, and it isn't recorded. The
  downloaded video carries the narration as subtitles.

## How it works

| Piece | What it does |
|-------|--------------|
| `library.py` | PDF → text (pypdf, or `pdftotext` as a fallback), split into ~1,500-character chunks with page numbers, stored as JSON. A small BM25 search picks the passages that match a topic. |
| `prep.py` | Claude prompts and JSON schemas for the Hinglish script and the MCQs (`claude-opus-5-5`, structured output). The video storyboard reuses `apps/explainer/storyboard.py`. |
| `server.py` | Standard-library HTTP server. It also serves Explainer Studio's renderer (`/explainer/app.js`). |
| `static/` | The three-tab page (`prep.js`, `prep.css`). |

Tests: `python3 -m pytest -q tests/test_exam_prep.py`
