"""Claude-backed study tools: Hinglish explainer scripts and exam-level MCQs.

Both tools ground themselves in passages picked from the user's uploaded PDFs
(see library.Library.context). The video storyboard itself is made by the
Explainer Studio module (apps/explainer/storyboard.py) from the finished script.
"""
from __future__ import annotations

import json
import random
import re
import sys
from pathlib import Path

EXPLAINER = Path(__file__).resolve().parent.parent / "explainer"
sys.path.insert(0, str(EXPLAINER))

import storyboard  # noqa: E402  (Explainer Studio)

MODEL = storyboard.MODEL
EXAMS = {
    "rbi": "RBI Grade B / Grade A officer exam (Phase II: Economic & Social Issues, Finance & Management; "
           "Phase I: General Awareness)",
    "sbi": "SBI PO Mains",
}

EXAM_CONTEXT = """The learner is preparing for the RBI Grade A officer exam in 2026 and practises at \
SBI PO Mains difficulty. Relevant areas: Economic & Social Issues (growth, inflation, monetary and \
fiscal policy, Union Budget, Economic Survey, poverty, employment, inclusive growth, globalisation, \
social sector schemes), Finance & Management (RBI functions and tools, banking regulation, Basel \
norms, financial markets, SEBI/IRDAI/PFRDA, NPAs and IBC, digital payments, risk management; \
management theories, leadership, motivation, communication, ethics, corporate governance) and \
banking/financial General Awareness."""

GROUNDING = """Use the study material provided as your primary source and stay consistent with it. \
You may add well-established background knowledge to explain an idea, but never invent figures. \
Policy numbers change often (repo rate, CRR, SLR, inflation targets, GDP estimates, budget figures): \
when you state one, take it from the study material if it is there, and otherwise say it should be \
checked against the latest RBI or Government release rather than guessing."""

# ----------------------------------------------------------------------------- script

SCRIPT_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "sections": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"heading": {"type": "string"}, "narration": {"type": "string"}},
                "required": ["heading", "narration"],
                "additionalProperties": False,
            },
        },
        "key_facts": {"type": "array", "items": {"type": "string"}},
        "exam_tips": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["title", "sections", "key_facts", "exam_tips"],
    "additionalProperties": False,
}

SCRIPT_SYSTEM = f"""You write explainer-video scripts for Indian competitive-exam aspirants, in the \
friendly Hinglish teaching style of the best Indian exam-prep YouTube educators.

{EXAM_CONTEXT}

Hinglish means Hindi written in Latin (Roman) script, naturally mixed with English. Keep every \
technical term, act, institution and number in English exactly as an exam would print it \
("repo rate", "Monetary Policy Committee", "Section 7 of the RBI Act"); use Hindi for the \
explaining ("Simple bhasha mein samjho, jab RBI repo rate badhata hai to...").

Script structure:
- sections: 5 to 8 short sections, in teaching order: a hook, the core concept/definition, how it \
works (mechanism, steps or a simple example from Indian context), important facts and numbers, \
comparison or related concepts that exams confuse, and a quick recap.
- narration: what the presenter says, 2-4 spoken sentences per section.
- key_facts: 5-8 crisp exam facts in English (definitions, sections of acts, years, committees, \
bodies), each one line.
- exam_tips: 2-4 tips in Hinglish on how this topic is asked (statement-based traps, common \
confusions, linked current-affairs angles).

{GROUNDING}"""

WORDS_PER_SECOND = 2.4


def script_prompt(topic: str, material: str, seconds: int) -> str:
    words = int(seconds * WORDS_PER_SECOND)
    notes = (f"<study_material>\n{material}\n</study_material>\n\n" if material else
             "No study material was uploaded for this topic; rely on well-established facts only.\n\n")
    return (f"{notes}Topic: {topic}\n\nWrite the explainer-video script. The narration across all "
            f"sections should total roughly {words} words (about {seconds} seconds when spoken).")


def normalize_script(raw: dict) -> dict:
    clip = storyboard._clip
    sections = [
        {"heading": clip(s.get("heading"), 120), "narration": clip(s.get("narration"), 1200)}
        for s in (raw.get("sections") or []) if isinstance(s, dict) and clip(s.get("narration"), 10)
    ][:12]
    if not sections:
        raise storyboard.StoryboardError("Claude returned an empty script. Try again or rephrase the topic.")
    return {
        "title": clip(raw.get("title") or sections[0]["heading"], 120),
        "sections": sections,
        "key_facts": [clip(f, 300) for f in raw.get("key_facts") or [] if clip(f, 5)][:12],
        "exam_tips": [clip(f, 300) for f in raw.get("exam_tips") or [] if clip(f, 5)][:6],
    }


def script_to_text(script: dict) -> str:
    """Plain-text form of a script: what the user edits and what the video is built from."""
    lines = [f"# {script['title']}", ""]
    for i, s in enumerate(script["sections"], 1):
        lines += [f"## {i}. {s['heading']}", s["narration"], ""]
    if script["key_facts"]:
        lines += ["## Key facts"] + [f"- {f}" for f in script["key_facts"]] + [""]
    if script["exam_tips"]:
        lines += ["## Exam tips"] + [f"- {f}" for f in script["exam_tips"]] + [""]
    return "\n".join(lines).strip() + "\n"


def offline_script(topic: str, material: str) -> dict:
    """Without an API key: lay the matching passages out as a script skeleton (no new facts)."""
    sentences = [s.strip() for s in re.split(r"(?<=[.!?।])\s+", re.sub(r"\[[^\]]*\]\n", "", material)) if
                 len(s.strip()) > 30][:18]
    sections = [{"heading": f"{topic} — kya hai?",
                 "narration": f"Aaj hum samjhenge {topic}. Yeh RBI Grade A aur banking exams ke liye important hai."}]
    for i in range(0, len(sentences), 3):
        sections.append({"heading": f"Point {len(sections)}", "narration": " ".join(sentences[i:i + 3])})
    sections.append({"heading": "Quick recap", "narration": f"To yeh tha {topic} ka overview. Revise zaroor karna!"})
    return {"title": topic, "sections": sections[:8], "key_facts": sentences[:5],
            "exam_tips": ["Offline mode: add an Anthropic API key for a real Hinglish script."]}


# ----------------------------------------------------------------------------- chalkboard video

CHALK_TYPES = ("title", "definition", "points", "flow", "compare", "fact", "formula", "recap")

CHALK_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "scenes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "type": {"type": "string", "enum": list(CHALK_TYPES)},
                    "heading": {"type": "string"},
                    "text": {"type": "string"},
                    "value": {"type": "string"},
                    "items": {"type": "array", "items": {"type": "string"}},
                    "narration": {"type": "string"},
                    "duration": {"type": "number"},
                },
                "required": ["type", "heading", "text", "value", "items", "narration", "duration"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["title", "scenes"],
    "additionalProperties": False,
}

CHALK_SYSTEM = f"""You are an experienced teacher at a top Indian banking-exam coaching institute, \
recording a chalkboard lecture video. You turn a lesson script into board scenes: what you write \
on the green board, and what you say while writing it.

{EXAM_CONTEXT}

Board scene types and the fields each one uses (fields a type doesn't use are "" or []):
- title: heading = the topic (max 6 words); text = one-line subtitle saying why it matters for the exam. \
Always the first scene.
- definition: heading = the term; text = a precise, exam-ready definition (max 35 words); \
items = 1-3 keywords from that text to underline.
- points: heading; items = 3-6 points, each a complete note of max 14 words (facts, features, \
functions, conditions).
- flow: heading; items = 3-5 short steps of a mechanism or cause-and-effect chain, max 6 words \
each (e.g. "Repo rate up", "Bank loans costlier", "Demand falls", "Inflation eases"); text = a \
one-line takeaway.
- compare: heading; text = "Left | Right" (the two things compared); items = 3-5 rows written \
"Aspect | left value | right value", each cell max 8 words. Use it for pairs exams confuse.
- fact: heading; value = one striking number, year, section or name, max 12 characters \
("4%", "1935", "Sec 7", "6 members"); text = what it means (max 25 words); items = 0-2 related notes.
- formula: heading; text = the formula or identity on one line; items = 2-4 lines "term: meaning".
- recap: heading (e.g. "Quick Revision"); items = 3-6 one-line revision points; text = one \
exam tip (a common trap or how it is asked). Always the last scene.

Rules:
- 6 to 10 scenes (up to 15 for a lesson of 3 minutes or more). Use the scene type that teaches each idea best, and use definition, flow, \
compare, fact and formula wherever they fit, not only points.
- Board text is crisp exam-notes English (Hindi words in Roman script are fine). Never use emoji.
- narration: what you say while writing, in natural Hinglish (Hindi in Roman script with English \
technical terms), 2-4 sentences, max 55 words, explaining the board rather than reading it out.
- duration: seconds on screen, 8 to 20: enough to write the board and speak the narration \
(about 2.3 spoken words per second, plus 2 seconds).
- Cover everything important in the script; keep every number exactly as the script gives it.

{{GROUNDING}}""".replace("{{GROUNDING}}", GROUNDING)


def chalk_prompt(script_text: str, seconds: int) -> str:
    return (f"<lesson_script>\n{script_text}\n</lesson_script>\n\nTurn this lesson into chalkboard scenes. "
            f"Aim for a total length of about {seconds} seconds.")


def _cells(line: str, n: int) -> list[str]:
    parts = [p.strip() for p in str(line).split("|")]
    return (parts + [""] * n)[:n]


def normalize_chalk(raw: dict) -> dict:
    """Clamp a chalkboard storyboard to what chalk.js can draw. Raises on an empty one."""
    clip = storyboard._clip
    scenes_in = raw.get("scenes") if isinstance(raw, dict) else None
    if not isinstance(scenes_in, list) or not scenes_in:
        raise storyboard.StoryboardError("Claude returned an empty storyboard. Try again.")
    scenes = []
    for sc in scenes_in[:16]:
        if not isinstance(sc, dict):
            continue
        kind = sc.get("type") if sc.get("type") in CHALK_TYPES else "points"
        text = clip(sc.get("text"), 240)
        value = clip(sc.get("value"), 16)
        items = [clip(i, 120) for i in (sc.get("items") or []) if isinstance(i, str) and clip(i, 120)]
        limit = {"points": 6, "recap": 6, "flow": 5, "compare": 5, "formula": 4, "definition": 3, "fact": 2}.get(kind, 0)
        items = items[:limit]
        if kind == "compare":
            if "|" not in text or not items:
                kind = "points" if items else "definition"
            else:
                text = " | ".join(_cells(text, 2))
                items = [" | ".join(_cells(i, 3)) for i in items]
        if kind == "flow" and len(items) < 2:
            kind = "points" if items else "definition"
        if kind == "fact" and not value:
            kind = "definition" if text else "points"
        if kind in ("definition", "formula") and not text:
            kind = "points"
        if kind in ("points", "recap") and not items:
            if not text:
                continue
            kind, items = "definition", []
        narration = clip(sc.get("narration"), 400)
        try:
            duration = float(sc.get("duration") or 10)
        except (TypeError, ValueError):
            duration = 10.0
        spoken = len(narration.split()) / 2.3 + 2
        written = (len(sc.get("heading") or "") + len(text) + len(value) + sum(map(len, items))) / 30 + 2
        duration = min(30.0, max(6.0, duration, spoken, written))
        scenes.append({
            "type": kind, "heading": clip(sc.get("heading"), 80), "text": text, "value": value,
            "items": items, "narration": narration, "duration": round(duration, 1),
        })
    if not scenes:
        raise storyboard.StoryboardError("Claude returned an empty storyboard. Try again.")
    return {"theme": "chalkboard", "title": clip(raw.get("title") or scenes[0]["heading"], 100),
            "palette": "mono", "scenes": scenes}


def offline_chalk(script_text: str) -> dict:
    """A chalkboard storyboard laid out from the script itself (no Claude, no new facts)."""
    title, blocks, current = "", [], None
    for line in script_text.splitlines():
        line = line.strip()
        if line.startswith("# "):
            title = line[2:].strip()
        elif line.startswith("## "):
            current = {"heading": re.sub(r"^\d+\.\s*", "", line[3:].strip()), "lines": []}
            blocks.append(current)
        elif line and current is not None:
            current["lines"].append(line[2:] if line.startswith("- ") else line)
    scenes = [{"type": "title", "heading": title or "Lesson", "text": "RBI Grade A · quick lesson", "value": "",
               "items": [], "narration": f"Aaj hum samjhenge {title or 'yeh topic'}.", "duration": 6}]
    for b in blocks:
        if not b["lines"]:
            continue
        is_list = b["heading"].lower() in ("key facts", "exam tips")
        sentences = b["lines"] if is_list else [x for x in re.split(r"(?<=[.!?।])\s+", " ".join(b["lines"])) if x]
        kind = "recap" if b["heading"].lower() == "exam tips" else "points"
        scenes.append({"type": kind, "heading": b["heading"], "text": "", "value": "", "items": sentences[:6],
                       "narration": " ".join(sentences)[:400], "duration": 10})
    return normalize_chalk({"title": title, "scenes": scenes})


# ----------------------------------------------------------------------------- cartoon video

CARTOON_TYPES = ("title", "story", "chain", "chart", "compare", "stat", "points", "recap")
# Must match the icon library in apps/explainer/static/cartoon.js (a test checks).
CARTOON_ICONS = ("person", "woman", "student", "farmer", "worker", "officer", "family", "crowd", "bank", "rbi",
                 "government", "company", "factory", "shop", "house", "coins", "cash", "bond", "document", "gold",
                 "card", "phone", "wallet", "piggybank", "chart", "thermometer", "scale", "lock", "shield", "globe",
                 "ship", "oil", "crop", "clock", "calendar", "percent", "idea", "warning", "check", "cross",
                 "target", "box", "tax")
CARTOON_SCHEMA = json.loads(json.dumps(CHALK_SCHEMA))
CARTOON_SCHEMA["properties"]["scenes"]["items"]["properties"]["type"]["enum"] = list(CARTOON_TYPES)

CARTOON_SYSTEM = f"""You direct a modern animated explainer channel for Indian banking-exam aspirants: \
clean flat illustrations that move, in the style of a good YouTube explainer (grown-up, not childish). \
You turn a lesson script into animated scenes: illustrated characters and objects that act the \
concept out, plus what the narrator says.

{EXAM_CONTEXT}

Scene types and the fields each one uses (fields a type doesn't use are "" or []):
- title: heading = the topic (max 6 words); text = one-line subtitle on why it matters for the exam; \
items = 2-3 icon names for the opening picture. Always the first scene.
- story: THE MAIN ANIMATION. Characters act out a mechanism: money, securities or goods move between \
them, they talk, things go up or down. text = the cast, 2-4 characters written "icon:Label" and \
separated by " | ", e.g. "rbi:RBI | bank:Commercial Bank | family:Borrowers". items = 2-5 actions, in \
order, each in exactly one of these forms (characters are numbered 1-4 in cast order):
    "1 > 2 : coins : ₹ loan at repo rate"   (an icon moves from character 1 to 2; label max 5 words)
    "2 says : Hamein short-term funds chahiye"   (speech bubble, max 10 words, Hinglish is fine)
    "3 up : Loan EMIs rise"   or   "3 down : Demand falls"   (an arrow on that character, label max 5 words)
- chain: a cause-and-effect chain; items = 3-5 nodes "icon | label | up" (last part up, down or none; \
label max 4 words), e.g. "percent | Repo rate | up"; text = a one-line takeaway (max 14 words).
- chart: real numbers over time or across items; items = 2-8 points "Label: number" (plain numbers, \
no units), e.g. "2022: 6.25"; value = the unit ("%", "₹ lakh crore"); text = one-line caption. Use \
only numbers given in the script; never invent data. Skip this type when the script has no such numbers.
- compare: text = "icon:Left | icon:Right"; items = 2-4 rows "Aspect | left | right", each cell max 5 \
words. Use it for pairs that exams confuse.
- stat: value = one key number or short term, max 12 characters ("4%", "1935", "6 members"); text = \
what it means (max 25 words); items = an icon name first, then 0-2 short notes (max 8 words).
- points: items = 3-5 lines "icon | point", each point max 12 words.
- recap: heading (e.g. "Quick Revision"); items = 3-5 revision points, max 12 words; text = one exam \
tip (a common trap or how it is asked). Always the last scene.

Icon names (use only these): {", ".join(CARTOON_ICONS)}.
Pick icons that show the idea: rbi for the central bank, bank for banks, government for the Centre, \
bond for G-Secs/T-bills, coins or cash for money and liquidity, thermometer for inflation, percent \
for rates, piggybank for deposits, family or crowd for households, company or factory for business.

Rules:
- 7 to 11 scenes (up to 15 for a lesson of 3 minutes or more). Show, don't list: use story for every \
mechanism (at least two story scenes when the topic has any flow of money, securities or decisions), \
then chain, chart, compare and stat; use points sparingly.
- On-screen text is crisp exam-notes English (Hindi words in Roman script are fine). Never use emoji.
- narration: natural Hinglish (Hindi in Roman script with English technical terms), 2-4 sentences, \
max 55 words, like a friendly teacher describing what is happening on screen ("Dekho, bank RBI ko \
G-Secs de raha hai...").
- duration: seconds on screen, 8 to 20: enough for the animation and the narration (about 2.3 spoken \
words per second, plus 2 seconds; a story needs about 2.5 seconds per action).
- Cover everything important in the script; keep every number exactly as the script gives it.

{{GROUNDING}}""".replace("{{GROUNDING}}", GROUNDING)

_SEND = re.compile(r"^\s*(\d)\s*(?:->|>|→)\s*(\d)\s*:\s*([^:]+?)\s*(?::\s*(.*))?$")
_SAY = re.compile(r"^\s*(\d)\s*(?:says?|asks?)\s*:\s*(.+)$", re.I)
_MOVE = re.compile(r"^\s*(\d)\s*(up|down|rises?|falls?)\b\s*:?\s*(.*)$", re.I)
_POINT = re.compile(r"^(.*?)[:=]\s*(-?[\d,]*\.?\d+)\s*$")


def _story_action(line: str, n: int) -> bool:
    for rx in (_SEND, _SAY, _MOVE):
        m = rx.match(line)
        if m:
            who = [int(m.group(1))] + ([int(m.group(2))] if rx is _SEND else [])
            return all(1 <= w <= n for w in who) and not (rx is _SEND and who[0] == who[1])
    return False


def _with_icon(line: str, icon: str = "idea") -> str:
    return line if "|" in line else f"{icon} | {line}"


def normalize_cartoon(raw: dict) -> dict:
    """Clamp a cartoon storyboard to what cartoon.js can draw. Raises on an empty one."""
    clip = storyboard._clip
    scenes_in = raw.get("scenes") if isinstance(raw, dict) else None
    if not isinstance(scenes_in, list) or not scenes_in:
        raise storyboard.StoryboardError("Claude returned an empty storyboard. Try again.")
    limits = {"title": 3, "story": 5, "chain": 5, "chart": 8, "compare": 4, "stat": 3, "points": 5, "recap": 5}
    scenes = []
    for sc in scenes_in[:16]:
        if not isinstance(sc, dict):
            continue
        kind = sc.get("type") if sc.get("type") in CARTOON_TYPES else "points"
        text, value = clip(sc.get("text"), 240), clip(sc.get("value"), 16)
        items = [clip(i, 140) for i in (sc.get("items") or []) if isinstance(i, str) and clip(i, 140)]
        items = items[:limits[kind]]
        if kind == "story":
            cast = [c.strip() for c in text.split("|") if c.strip()][:4]
            acts = [i for i in items if _story_action(i, len(cast))]
            if len(cast) < 2 or not acts:
                kind = "points"
                items = [_with_icon(re.sub(r"^\s*\d\s*(?:->|>|→|says?|up|down)?\s*\d?\s*:\s*", "", i)) for i in items]
            else:
                text, items = " | ".join(cast), acts
        if kind == "chain":
            items = [" | ".join(_cells(i, 3)) for i in items]
            if len(items) < 2:
                kind = "points"
        if kind == "chart" and sum(bool(_POINT.match(i)) for i in items) < 2:
            kind = "points"
            items = [_with_icon(i, "chart") for i in items]
        if kind == "compare":
            if "|" not in text or not items:
                kind = "points"
            else:
                text = " | ".join(_cells(text, 2))
                items = [" | ".join(_cells(i, 3)) for i in items]
        if kind == "stat":
            if not value:
                kind = "points"
                items = [_with_icon(text)] if text else items
            elif not items or items[0].strip().lower() not in CARTOON_ICONS:
                items = (["idea"] + items)[:3]
        if kind == "points":
            items = [_with_icon(i) for i in items][:5] or ([_with_icon(text)] if text else [])
            if not items:
                continue
        if kind == "recap" and not items:
            if not text:
                continue
            kind, items = "points", [_with_icon(text)]
        narration = clip(sc.get("narration"), 400)
        try:
            duration = float(sc.get("duration") or 10)
        except (TypeError, ValueError):
            duration = 10.0
        spoken = len(narration.split()) / 2.3 + 2
        acted = (len(items) * 2.5 + 3) if kind in ("story", "chain") else 0
        written = (len(sc.get("heading") or "") + len(text) + sum(map(len, items))) / 45 + 3
        duration = min(30.0, max(6.0, duration, spoken, acted, written))
        scenes.append({
            "type": kind, "heading": clip(sc.get("heading"), 80), "text": text, "value": value,
            "items": items, "narration": narration, "duration": round(duration, 1),
        })
    if not scenes:
        raise storyboard.StoryboardError("Claude returned an empty storyboard. Try again.")
    return {"theme": "cartoon", "title": clip(raw.get("title") or scenes[0]["heading"], 100),
            "palette": "mono", "scenes": scenes}


def offline_cartoon(script_text: str) -> dict:
    """A cartoon storyboard laid out from the script itself (no Claude, no new facts)."""
    board = offline_chalk(script_text)
    icons = ("idea", "document", "target", "check", "calendar", "shield")
    scenes = []
    for sc in board["scenes"]:
        sc = dict(sc)
        if sc["type"] == "title":
            sc["items"] = ["rbi", "bank", "coins"]
        elif sc["type"] == "points":
            sc["items"] = [f"{icons[i % len(icons)]} | {t}" for i, t in enumerate(sc["items"][:5])]
        elif sc["type"] == "recap":
            sc["items"] = sc["items"][:5]
        else:
            sc["type"], sc["items"] = "points", [f"idea | {t}" for t in sc["items"][:5]]
        scenes.append(sc)
    return normalize_cartoon({"title": board["title"], "scenes": scenes})


VIDEO_STYLES = ("cartoon", "chalkboard")


# ----------------------------------------------------------------------------- MCQs

MCQ_SCHEMA = {
    "type": "object",
    "properties": {
        "questions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "style": {"type": "string", "enum": [
                        "statement", "direct", "match", "assertion_reason", "application", "odd_one_out"]},
                    "question": {"type": "string"},
                    "options": {"type": "array", "items": {"type": "string"}},
                    "answer": {"type": "integer"},
                    "explanation": {"type": "string"},
                    "concept": {"type": "string"},
                },
                "required": ["style", "question", "options", "answer", "explanation", "concept"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["questions"],
    "additionalProperties": False,
}

DIFFICULTY = {
    "moderate": "moderate (SBI PO Mains average level)",
    "hard": "hard (upper SBI PO Mains / RBI Grade A Phase II level: multi-concept, close distractors)",
    "mixed": "a mix: about 40% moderate and 60% hard",
}

MCQ_SYSTEM = f"""You are a senior question setter for Indian banking and regulator exams. You write \
original practice MCQs at SBI PO Mains level and above.

{EXAM_CONTEXT}

Format, matching the real exams:
- Exactly 5 options per question (they are shown as A-E); `answer` is the 0-based index of the \
single correct option. Spread correct answers across positions.
- Mix styles: "statement" (Consider the following statements... Which of the above is/are \
correct? with options like "Only I", "Only I and II", "All I, II and III", "None of these"), \
"direct" factual, "match" (match List-I with List-II; put both lists in the question text, one \
pair per line), "assertion_reason", "application" (a short scenario or numerical that tests \
understanding), "odd_one_out". Put line breaks in the question text where an exam paper would.
- Distractors must be plausible: neighbouring numbers, related institutions, swapped terms, \
half-true statements. Avoid "All of the above" as a lazy answer.
- explanation: 2-4 sentences in Hinglish (Hindi in Roman script with English terms) that say why \
the answer is right and why the strongest distractor is wrong.
- concept: the sub-topic tested, 2-5 words in English.
- Every question must have exactly one defensible answer. Never test a fact you are unsure of.

{GROUNDING}"""


def mcq_prompt(topic: str, material: str, count: int, difficulty: str) -> str:
    notes = (f"<study_material>\n{material}\n</study_material>\n\n" if material else
             "No study material was uploaded; use well-established facts only.\n\n")
    focus = f"Topic: {topic}" if topic else "Topic: cover the most exam-worthy ideas across the study material."
    return (f"{notes}{focus}\n\nWrite {count} MCQs. Difficulty: {DIFFICULTY.get(difficulty, DIFFICULTY['mixed'])}. "
            f"Do not repeat the same fact twice.")


def normalize_mcqs(raw: dict) -> list[dict]:
    clip = storyboard._clip
    out = []
    for q in raw.get("questions") or []:
        if not isinstance(q, dict):
            continue
        options = [clip(o, 300) for o in q.get("options") or []]
        try:
            answer = int(q.get("answer"))
        except (TypeError, ValueError):
            continue
        if len(options) < 4 or not all(options) or not 0 <= answer < len(options):
            continue
        question = re.sub(r"[ \t]+", " ", str(q.get("question") or "")).strip()[:2000]
        if not question:
            continue
        out.append({
            "style": q.get("style") or "direct",
            "question": question,
            "options": options[:5],
            "answer": answer if answer < 5 else 0,
            "explanation": clip(q.get("explanation"), 900),
            "concept": clip(q.get("concept"), 60),
        })
    if not out:
        raise storyboard.StoryboardError("Claude returned no usable questions. Try again.")
    return out


# ----------------------------------------------------------------------------- Claude


def ask_claude(system: str, prompt: str, schema: dict, effort: str = "medium", client=None) -> dict:
    """One structured-output request; errors come back as StoryboardError with a readable message."""
    import anthropic

    client = client or anthropic.Anthropic()
    try:
        with client.beta.messages.stream(
            model=MODEL,
            max_tokens=64000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            thinking={"type": "adaptive"},
            output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}},
            system=system,
            messages=[{"role": "user", "content": prompt}],
        ) as stream:
            message = stream.get_final_message()
    except anthropic.AuthenticationError as exc:
        raise storyboard.StoryboardError("The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.") from exc
    except anthropic.RateLimitError as exc:
        raise storyboard.StoryboardError("Claude is rate-limited right now. Wait a minute and try again.") from exc
    except anthropic.BadRequestError as exc:
        raise storyboard.StoryboardError(f"Claude rejected the request: {exc.message}") from exc
    except anthropic.APIStatusError as exc:
        raise storyboard.StoryboardError(f"Claude API error ({exc.status_code}). Try again shortly.") from exc
    except anthropic.APIConnectionError as exc:
        raise storyboard.StoryboardError("Could not reach the Claude API. Check your internet connection.") from exc
    if message.stop_reason == "refusal":
        raise storyboard.StoryboardError("Claude declined this request.")
    if message.stop_reason == "max_tokens":
        raise storyboard.StoryboardError("The answer came back cut off. Ask for fewer questions or a shorter video.")
    text = next((b.text for b in message.content if b.type == "text"), "")
    try:
        return json.loads(text)
    except json.JSONDecodeError as exc:
        raise storyboard.StoryboardError("Claude's reply was not valid JSON. Try again.") from exc


def make_script(topic: str, material: str, seconds: int, use_claude: bool, client=None) -> dict:
    topic = (topic or "").strip()
    if not topic:
        raise storyboard.StoryboardError("Type a topic first, e.g. “Liquidity Adjustment Facility”.")
    seconds = int(min(300, max(30, int(seconds or 90))))
    if use_claude:
        script = normalize_script(ask_claude(SCRIPT_SYSTEM, script_prompt(topic, material, seconds), SCRIPT_SCHEMA,
                                             client=client))
    else:
        script = offline_script(topic, material)
    return {"script": script, "text": script_to_text(script)}


def make_video(script_text: str, seconds: int, use_claude: bool, client=None, style: str = "cartoon") -> dict:
    """Storyboard for the renderer (app.js + cartoon.js or chalk.js), from a (possibly edited) script."""
    text = (script_text or "").strip()
    if len(text) < 40:
        raise storyboard.StoryboardError("Generate or paste a script first.")
    seconds = int(min(300, max(20, int(seconds or 90))))
    source = {"kind": "text", "label": text.split("\n", 1)[0].lstrip("# ")[:80],
              "content": text[:storyboard.MAX_SOURCE_CHARS]}
    if style == "chalkboard":
        if use_claude:
            board = normalize_chalk(ask_claude(CHALK_SYSTEM, chalk_prompt(source["content"], seconds), CHALK_SCHEMA,
                                               client=client))
        else:
            board = offline_chalk(text)
    elif use_claude:
        prompt = (f"<lesson_script>\n{source['content']}\n</lesson_script>\n\nTurn this lesson into animated "
                  f"explainer scenes. Aim for a total length of about {seconds} seconds.")
        board = normalize_cartoon(ask_claude(CARTOON_SYSTEM, prompt, CARTOON_SCHEMA, client=client))
    else:
        board = offline_cartoon(text)
    return {"storyboard": board}


def make_mcqs(topic: str, material: str, count: int, difficulty: str, use_claude: bool, client=None) -> dict:
    count = int(min(25, max(3, int(count or 10))))
    if not use_claude:
        raise storyboard.StoryboardError(
            "Writing exam-level MCQs needs Claude. Run `ant auth login` or set ANTHROPIC_API_KEY, then restart the app.")
    if not topic and not material:
        raise storyboard.StoryboardError("Type a topic or upload study material first.")
    questions = normalize_mcqs(ask_claude(MCQ_SYSTEM, mcq_prompt(topic, material, count, difficulty), MCQ_SCHEMA,
                                          effort="high", client=client))
    random.shuffle(questions)
    return {"questions": questions}
