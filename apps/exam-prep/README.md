# RBI Grade A Prep Studio

A local study app for **RBI Grade A 2026** preparation. It has three sections:

1. **📚 Study material**: upload your PDFs (notes, RBI reports, Economic Survey or Budget
   chapters, Finance & Management books). The app reads the text and keeps a searchable library.
2. **🎬 Explainer video**: type a topic. Claude writes a **Hinglish explainer script** based
   on the matching pages of your PDFs, with sections, key facts and exam tips. You can edit
   the script, then turn it into a video in one of two styles:
   - **Animated cartoon** (default): flat illustrations of the RBI, banks, people, money, bonds
     and charts act the concept out. Coins and securities fly between characters, characters
     talk in speech bubbles, rates go up and down, cause-and-effect chains build up, and charts
     draw themselves.
   - **Chalkboard class**: definitions, flow charts, tables and formulas are written onto a
     green board in chalk.

   Both have Hinglish subtitles, a **recorded voice-over** and optional music. Download the
   video as WebM or MP4.
3. **📝 MCQ practice**: get practice questions at **SBI PO Mains level** on a topic or on
   your whole library. Each question has 5 options, and the set mixes statement-based,
   match-the-following, assertion–reason, application and odd-one-out questions. There is an
   optional timer, and scoring uses SBI PO negative marking (+1 / −0.25). After you submit,
   you see an explanation in Hinglish for each question and the concepts to revise.

## Online version (open from anywhere)

The same app is published as a private Claude artifact, which opens in a browser or in the
Claude app on any device. It runs entirely in the page:

- PDFs are read in your browser (pdf.js) and saved to the artifact's storage, in your own
  private space, so your library is there on every device.
- Scripts, videos and MCQs are written by Claude on **your claude.ai account**, so you don't
  need an API key. The first time, Claude asks you to allow the page.
- The voice-over is Claude's voice and plays live while you watch. It can't be recorded into
  the downloaded video; for that, use the local version below.

To update it after changing the code, run `python3 apps/exam-prep/online/build.py` and publish
`apps/exam-prep/online/dist/` again. The build generates `prompts.js` from `prep.py` and
`storyboard.py`, so both versions use the same prompts. `online/backend.js` does in the browser
what `server.py` does locally.

## Run it locally

```bash
pip install -r apps/exam-prep/requirements.txt
ant auth login                       # or: export ANTHROPIC_API_KEY=sk-ant-...
python3 apps/exam-prep/server.py     # open http://localhost:8770
```

### Voice-over

The narration is recorded into the downloaded video, and the music is turned down under the
voice. Each scene is lengthened to fit its spoken line. Set up one of these two voice engines:

| Engine | Setup | Notes |
|--------|-------|-------|
| **ElevenLabs** (recommended) | `export ELEVENLABS_API_KEY=...` (from elevenlabs.io → Profile → API keys) | Most natural Hinglish. The free tier is about 10,000 characters a month, which is enough for several 1–2 minute videos. |
| **Microsoft Edge voices** (free) | `pip install edge-tts` | Hindi (Swara, Madhur) and Indian English (Neerja, Prabhat) voices. Needs internet, no key. |

With both set up, ElevenLabs is used. Set `EXPLAINER_TTS=edge` to use the Edge voices instead,
or `EXPLAINER_TTS=off` to turn the voice-over off. To use an Indian voice from the ElevenLabs
Voice Library, add it to your account and list it:
`export ELEVENLABS_VOICES="<voice_id>:Priya (Hindi)"`. It then appears first in the voice menu.
Voice clips are cached in `~/.cache/explainer-tts`, so re-rendering a video doesn't use your
credits again.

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
- If you edit a scene's narration, click **Add voice-over** again. Only the changed scenes are
  recorded again.

## How it works

| Piece | What it does |
|-------|--------------|
| `library.py` | PDF → text (pypdf, or `pdftotext` as a fallback), split into ~1,500-character chunks with page numbers, stored as JSON. A small BM25 search picks the passages that match a topic. |
| `prep.py` | Claude prompts and JSON schemas for the Hinglish script and the MCQs (`claude-opus-5-5`, structured output). The cartoon storyboard (title, story, chain, chart, compare, stat, points, recap) is drawn by `apps/explainer/static/cartoon.js`, and the chalkboard one by `chalk.js`, both on top of the shared renderer `app.js`. |
| `../explainer/tts.py` | Voice-over: ElevenLabs (`eleven_multilingual_v2`) or edge-tts, with a disk cache. |
| `server.py` | Standard-library HTTP server. It also serves Explainer Studio's renderer (`/explainer/app.js`). |
| `static/` | The three-tab page (`prep.js`, `prep.css`). |

Tests: `python3 -m pytest -q tests/test_exam_prep.py`
