/* RBI Grade A Prep Studio: library, Hinglish script -> video, MCQ practice.
 * The video renderer is Explainer Studio's app.js, driven through window.explainer.
 */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const LETTERS = ["A", "B", "C", "D", "E"];
  let docs = [];

  // ------------------------------------------------------------------ helpers
  function setStatus(el, msg, error = false) {
    el.textContent = msg;
    el.classList.toggle("error", error);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, opts);
    let data = {};
    try { data = await res.json(); } catch (e) { /* non-JSON error page */ }
    if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
    return data;
  }

  const postJSON = (path, body) => api(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });

  /* Where the work happens. The local app talks to server.py; the online artifact sets
     window.prepBackend (online/backend.js) to do the same in the browser with Claude. */
  const backend = window.prepBackend || {
    status: () => api("/api/status"),
    list: async () => (await api("/api/library")).documents,
    add: async (file) => (await api("/api/library", {
      method: "POST", body: file, headers: { "Content-Type": "application/pdf", "X-Filename": encodeURIComponent(file.name) },
    })).document,
    remove: (id) => api("/api/library/" + id, { method: "DELETE" }),
    script: (req) => postJSON("/api/script", req),
    video: (req) => postJSON("/api/video", req),
    mcq: (req) => postJSON("/api/mcq", req),
    save: async (name, text) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
  };

  /* Two-step button instead of confirm(), which sandboxed pages can't show. */
  function confirmClick(btn, label, action) {
    if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = btn.dataset.label; action(); return; }
    btn.dataset.label = btn.dataset.label || btn.textContent;
    btn.dataset.armed = "1";
    btn.textContent = label;
    setTimeout(() => { if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = btn.dataset.label; } }, 4000);
  }

  /* Cycle a status line through steps while a slow request runs. */
  function progress(el, steps) {
    let n = 0;
    setStatus(el, steps[0]);
    const timer = setInterval(() => setStatus(el, steps[Math.min(++n, steps.length - 1)]), 5000);
    return () => clearInterval(timer);
  }

  function download(name, text, statusEl) {
    Promise.resolve(backend.save(name, text)).catch((e) => setStatus(statusEl, e.message || "Could not save the file.", true));
  }

  const slug = (s) => (String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "notes").slice(0, 60);
  const sourcesLine = (sources) => sources && sources.length
    ? "Based on: " + sources.map((s) => `${s.name} (p. ${compactPages(s.pages)})`).join("; ")
    : "No uploaded material matched; Claude used general knowledge. Verify numbers against latest RBI releases.";

  function compactPages(pages) {
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      let j = i;
      while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
      out.push(i === j ? `${pages[i]}` : `${pages[i]}–${pages[j]}`);
      i = j;
    }
    return out.slice(0, 8).join(", ") + (out.length > 8 ? "…" : "");
  }

  // ------------------------------------------------------------------ tabs
  function showTab(name) {
    document.querySelectorAll("[role=tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
    document.querySelectorAll(".page").forEach((p) => p.classList.toggle("hidden", p.id !== "tab-" + name));
    location.hash = name;
  }
  document.querySelectorAll("[role=tab]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

  // ------------------------------------------------------------------ library
  async function refreshLibrary() {
    try {
      docs = await backend.list();
    } catch (e) {
      setStatus($("uploadStatus"), "Could not load the library: " + e.message, true);
      return;
    }
    $("libCount").textContent = docs.length ? `(${docs.length})` : "";
    const ul = $("docList");
    ul.innerHTML = "";
    if (!docs.length) {
      ul.innerHTML = '<li class="muted empty-lib">No PDFs yet. Upload your notes to ground the videos and MCQs in them.</li>';
    }
    for (const d of docs) {
      const li = document.createElement("li");
      li.innerHTML = '<span class="doc-name"></span><span class="muted doc-meta"></span><button class="del" title="Remove">✕</button>';
      li.querySelector(".doc-name").textContent = "📄 " + d.name;
      li.querySelector(".doc-meta").textContent = `${d.pages} pages · ${Math.round(d.chars / 1000)}k chars`;
      const del = li.querySelector(".del");
      del.addEventListener("click", () => confirmClick(del, "Remove?", async () => {
        try { await backend.remove(d.id); } catch (e) { setStatus($("uploadStatus"), e.message, true); }
        refreshLibrary();
      }));
      ul.appendChild(li);
    }
    document.querySelectorAll(".doc-checks").forEach((box) => {
      const keep = new Set([...box.querySelectorAll("input:checked")].map((c) => c.value));
      box.innerHTML = docs.length ? "" : '<span class="muted">No PDFs uploaded yet.</span>';
      for (const d of docs) {
        const label = document.createElement("label");
        label.innerHTML = '<input type="checkbox"> <span></span>';
        label.querySelector("input").value = d.id;
        label.querySelector("input").checked = keep.has(d.id);
        label.querySelector("span").textContent = d.name;
        box.appendChild(label);
      }
      updatePickCount(box);
    });
  }

  function updatePickCount(box) {
    const n = box.querySelectorAll("input:checked").length;
    box.closest("details").querySelector(".pick-count").textContent = n ? `${n} selected` : "all PDFs";
  }
  document.querySelectorAll(".doc-checks").forEach((box) => box.addEventListener("change", () => updatePickCount(box)));
  const pickedDocs = (which) => [...document.querySelectorAll(`.doc-checks[data-for=${which}] input:checked`)].map((c) => c.value);

  async function uploadFiles(files) {
    const el = $("uploadStatus");
    const pdfs = [...files].filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    if (!pdfs.length) { setStatus(el, "Choose PDF files.", true); return; }
    let ok = 0;
    for (const [i, f] of pdfs.entries()) {
      setStatus(el, `Reading ${f.name} (${i + 1}/${pdfs.length})…`);
      try {
        await backend.add(f, (msg) => setStatus(el, `${f.name}: ${msg}`));
        ok++;
      } catch (e) {
        setStatus(el, `${f.name}: ${e.message}`, true);
        await refreshLibrary();
        return;
      }
    }
    setStatus(el, `Added ${ok} PDF${ok === 1 ? "" : "s"} to your library.`);
    refreshLibrary();
  }

  const drop = $("drop");
  $("pdfInput").addEventListener("change", (e) => { uploadFiles(e.target.files); e.target.value = ""; });
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => uploadFiles(e.dataTransfer.files));

  // ------------------------------------------------------------------ script + video
  let lastTitle = "script";

  async function writeScript() {
    const topic = $("vTopic").value.trim();
    const el = $("vScriptStatus");
    if (!topic) { setStatus(el, "Type a topic first.", true); return; }
    $("vScriptBtn").disabled = true;
    const stop = progress(el, ["Searching your PDFs…", "Writing the Hinglish script…", "Adding key facts and exam tips…", "Almost done…"]);
    try {
      const data = await backend.script({ topic, seconds: Number($("vSeconds").value), docs: pickedDocs("video") });
      lastTitle = data.script.title;
      $("vScript").value = data.text;
      $("vSources").textContent = sourcesLine(data.sources);
      $("vScriptWrap").classList.remove("hidden");
      stop();
      setStatus(el, data.engine === "offline" ? "Offline draft: add an API key for a real Hinglish script." : "Script ready. Edit it if you like, then make the video.");
    } catch (e) {
      stop();
      setStatus(el, e.message, true);
    } finally {
      $("vScriptBtn").disabled = false;
    }
  }

  async function makeVideo() {
    const el = $("status");
    $("vVideoBtn").disabled = true;
    const stop = progress(el, ["Turning the script into scenes…", "Designing animations…", "Timing the subtitles…"]);
    try {
      const data = await backend.video({ script: $("vScript").value, seconds: Number($("vSeconds").value), style: $("vStyle").value });
      stop();
      window.explainer.load(data.storyboard, "hinglish");
      setStatus(el, `${data.storyboard.scenes.length} scenes ready. Press Play, then Render video to download.`);
      if (window.explainer.ttsProvider) await window.explainer.addVoiceOver();  // sets its own status
      document.querySelector(".preview-panel").scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (e) {
      stop();
      setStatus(el, e.message, true);
    } finally {
      $("vVideoBtn").disabled = false;
    }
  }

  $("vScriptBtn").addEventListener("click", writeScript);
  $("vTopic").addEventListener("keydown", (e) => { if (e.key === "Enter") writeScript(); });
  $("vVideoBtn").addEventListener("click", makeVideo);
  $("vCopy").addEventListener("click", () => navigator.clipboard.writeText($("vScript").value).then(() => setStatus($("vScriptStatus"), "Script copied.")));
  $("vSave").addEventListener("click", () => download(slug(lastTitle) + "-script.txt", $("vScript").value, $("vScriptStatus")));

  // ------------------------------------------------------------------ MCQs
  let quiz = null;  // {questions, answers: [], submitted, topic}
  let clock = null;

  async function generateMcqs() {
    const el = $("qStatus");
    $("qBtn").disabled = true;
    const stop = progress(el, ["Searching your PDFs…", "Framing questions…", "Building tricky options…", "Writing explanations…", "Checking answers…"]);
    try {
      const topic = $("qTopic").value.trim();
      const data = await backend.mcq({
        topic, count: Number($("qCount").value), difficulty: $("qDifficulty").value, docs: pickedDocs("mcq"),
      });
      stop();
      quiz = { questions: data.questions, answers: data.questions.map(() => null), submitted: false, topic: topic || "Full material" };
      renderQuiz();
      startClock();
      setStatus(el, sourcesLine(data.sources));
    } catch (e) {
      stop();
      setStatus(el, e.message, true);
    } finally {
      $("qBtn").disabled = false;
    }
  }

  function renderQuiz() {
    const ol = $("quiz");
    ol.innerHTML = "";
    $("result").classList.add("hidden");
    $("quizBar").classList.remove("hidden");
    $("qSubmit").classList.toggle("hidden", quiz.submitted);
    quiz.questions.forEach((q, i) => {
      const li = document.createElement("li");
      li.className = "q";
      li.innerHTML = '<div class="q-head"><span class="q-num"></span><span class="tag"></span></div><div class="q-text"></div><div class="opts"></div><div class="expl hidden"></div>';
      li.querySelector(".q-num").textContent = `Q${i + 1}.`;
      li.querySelector(".tag").textContent = [q.concept, q.style.replace("_", "-")].filter(Boolean).join(" · ");
      li.querySelector(".q-text").textContent = q.question;
      const opts = li.querySelector(".opts");
      q.options.forEach((o, k) => {
        const b = document.createElement("button");
        b.className = "opt";
        b.innerHTML = '<span class="letter"></span><span class="otext"></span>';
        b.querySelector(".letter").textContent = LETTERS[k];
        b.querySelector(".otext").textContent = o;
        b.addEventListener("click", () => {
          if (quiz.submitted) return;
          quiz.answers[i] = quiz.answers[i] === k ? null : k;  // click again to un-mark (no negative marks)
          paint();
        });
        opts.appendChild(b);
      });
      ol.appendChild(li);
    });
    paint();
  }

  function paint() {
    document.querySelectorAll("#quiz .q").forEach((li, i) => {
      const q = quiz.questions[i], a = quiz.answers[i];
      li.querySelectorAll(".opt").forEach((b, k) => {
        b.classList.toggle("chosen", a === k);
        b.classList.toggle("right", quiz.submitted && k === q.answer);
        b.classList.toggle("wrong", quiz.submitted && a === k && k !== q.answer);
        b.disabled = quiz.submitted;
      });
      const ex = li.querySelector(".expl");
      if (quiz.submitted) {
        ex.classList.remove("hidden");
        ex.textContent = `${a === null ? "Not attempted. " : ""}Answer: ${LETTERS[q.answer]}. ${q.explanation}`;
      }
    });
    const done = quiz.answers.filter((a) => a !== null).length;
    $("qProgress").textContent = `${done}/${quiz.questions.length} attempted`;
  }

  function startClock() {
    stopClock();
    const per = Number($("qTimer").value);
    if (!per) { $("qClock").textContent = ""; return; }
    const end = Date.now() + per * quiz.questions.length * 1000;
    const tick = () => {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      $("qClock").textContent = `⏱ ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
      $("qClock").classList.toggle("low", left <= 60);
      if (!left) submit(true);
    };
    tick();
    clock = setInterval(tick, 1000);
  }
  function stopClock() { if (clock) clearInterval(clock); clock = null; }

  function submit(timeUp = false) {
    if (!quiz || quiz.submitted) return;
    stopClock();
    quiz.submitted = true;
    const n = quiz.questions.length;
    let right = 0, wrong = 0;
    quiz.answers.forEach((a, i) => { if (a === null) return; if (a === quiz.questions[i].answer) right++; else wrong++; });
    const score = right - wrong * 0.25;
    const acc = right + wrong ? Math.round((right / (right + wrong)) * 100) : 0;
    const weak = [...new Set(quiz.questions.filter((q, i) => quiz.answers[i] !== q.answer).map((q) => q.concept).filter(Boolean))];
    paint();
    $("qSubmit").classList.add("hidden");
    const r = $("result");
    r.classList.remove("hidden");
    r.innerHTML = `<h2></h2><div class="score-row"></div><p class="weak"></p><div class="controls"><button id="qRetry">Retry same questions</button><button id="qSaveTxt">⬇ Save with answers</button></div>`;
    r.querySelector("h2").textContent = (timeUp ? "⏰ Time up! " : "") + `Score: ${score.toFixed(2)} / ${n}`;
    r.querySelector(".score-row").textContent = `✅ ${right} correct · ❌ ${wrong} wrong (−0.25 each) · ⏭ ${n - right - wrong} skipped · Accuracy ${acc}%`;
    r.querySelector(".weak").textContent = weak.length ? "Revise: " + weak.join(", ") : "Excellent! Sab sahi. 🎯";
    $("qRetry").addEventListener("click", () => {
      quiz.answers = quiz.questions.map(() => null);
      quiz.submitted = false;
      renderQuiz();
      startClock();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    $("qSaveTxt").addEventListener("click", () => download(slug(quiz.topic) + "-mcqs.txt", quizText(), $("qStatus")));
    r.scrollIntoView({ behavior: "smooth" });
  }

  function quizText() {
    const lines = [`MCQs: ${quiz.topic}`, ""];
    quiz.questions.forEach((q, i) => {
      lines.push(`Q${i + 1}. ${q.question}`);
      q.options.forEach((o, k) => lines.push(`  (${LETTERS[k]}) ${o}`));
      lines.push(`Answer: ${LETTERS[q.answer]}`, `Explanation: ${q.explanation}`, "");
    });
    return lines.join("\n");
  }

  $("qBtn").addEventListener("click", generateMcqs);
  $("qTopic").addEventListener("keydown", (e) => { if (e.key === "Enter") generateMcqs(); });
  $("qSubmit").addEventListener("click", () => {
    const left = quiz.answers.filter((a) => a === null).length;
    if (!left) { submit(); return; }
    confirmClick($("qSubmit"), `${left} unattempted: submit anyway?`, () => submit());
  });

  // ------------------------------------------------------------------ init
  Promise.resolve(backend.status()).then((s) => {
    if (!s.pdf) setStatus($("uploadStatus"), s.online ? "The PDF reader didn't load. Check your connection and reload."
      : "The server has no PDF reader. Run: pip install pypdf, then restart.", true);
    else if (s.online && !s.signedIn) setStatus($("uploadStatus"), "Open this page signed in to Claude to keep your PDFs; for now they last until you close it.");
  }).catch(() => {});
  refreshLibrary();
  const start = location.hash.slice(1);
  if (["library", "video", "mcq"].includes(start)) showTab(start);
})();
