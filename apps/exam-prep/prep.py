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


def make_video(script_text: str, seconds: int, use_claude: bool, client=None) -> dict:
    """Storyboard for the Explainer Studio renderer, built from a (possibly edited) script."""
    text = (script_text or "").strip()
    if len(text) < 40:
        raise storyboard.StoryboardError("Generate or paste a script first.")
    seconds = int(min(180, max(20, int(seconds or 90))))
    source = {"kind": "text", "label": text.split("\n", 1)[0].lstrip("# ")[:80],
              "content": text[:storyboard.MAX_SOURCE_CHARS]}
    if use_claude:
        board = storyboard.generate_with_claude(source, "hinglish", seconds, client=client)
    else:
        # Offline drafts use the spoken lines only: drop "# heading" lines and list dashes.
        lines = [re.sub(r"^-\s+", "", ln).strip() for ln in text.splitlines() if not ln.lstrip().startswith("#")]
        plain = " ".join(ln if ln.endswith((".", "!", "?", "।")) else ln + "." for ln in lines if ln)
        source = {**source, "label": source["label"], "content": plain[:storyboard.MAX_SOURCE_CHARS]}
        board = storyboard.generate_offline(source, "hinglish", seconds)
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
