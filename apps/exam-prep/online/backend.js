/* RBI Grade A Prep Studio — online backend (Claude artifact).
 *
 * Does in the browser what server.py does locally, through the artifact runtime:
 *   PDF text    pdf.js (cdnjs), split into chunks with page numbers
 *   library     `db`, in the viewer's private data/users/<id>/ subtree (any device)
 *   Claude      `sample`, on the viewer's own claude.ai account (no API key)
 *   voice       `tts`, Claude's voice, live in the preview
 *   files       `downloads`
 * Prompts come from prompts.js, generated from prep.py / storyboard.py by build.py.
 * Sets window.prepBackend (read by prep.js) and window.explainerHost (read by app.js).
 */
(() => {
  "use strict";
  const P = window.PREP_PROMPTS;
  const PART_CHARS = 60000;        // text per stored document; db documents cap at 256 KiB
  const STOP = new Set(P.STOP_WORDS);

  // ------------------------------------------------------------------ runtime capabilities
  let capsPromise = null;
  function caps() {
    if (!capsPromise) {
      capsPromise = (async () => {
        const c = window.claude;
        if (!c || !c.use) return {};
        const use = (n) => c.use(n).catch(() => null);
        const [db, user, sample, tts, downloads] = await Promise.all(["db", "user", "sample", "tts", "downloads"].map(use));
        let uid = null;
        try { uid = user ? await user.id() : null; } catch (e) { uid = null; }
        return { db, sample, tts, downloads, uid };
      })();
    }
    return capsPromise;
  }

  function sampleError(e) {
    const messages = {
      not_granted: "Claude isn't allowed for this page yet. Reload it and choose Allow when Claude asks.",
      sampling_disabled: "Claude isn't available for this account.",
      rate_limited: "You've reached a Claude usage limit for now. Try again in a little while.",
      session_expired: "Your Claude session expired. Sign in again and reload.",
      refused: "Claude declined this request. Try rephrasing the topic.",
      prompt_too_large: "Too much material was selected. Tick fewer PDFs or use a narrower topic.",
      invalid_json: "Claude's answer came back in the wrong format. Please try again.",
      empty_completion: "Claude returned nothing. Please try again.",
      cancelled: "Stopped.",
    };
    return new Error(messages[e && e.code] || "Claude had a problem answering. Please try again.");
  }

  async function askJSON(instructions, schema, tier) {
    const { sample } = await caps();
    if (!sample) throw new Error("Claude is only available when this page is opened inside Claude (claude.ai or the Claude app).");
    const prompt = instructions + "\n\nReply with only one JSON object (no other text) that matches this JSON Schema:\n"
      + JSON.stringify(schema);
    try {
      return await sample.json(prompt, { modelTier: tier });
    } catch (e) {
      throw sampleError(e);
    }
  }

  // ------------------------------------------------------------------ text helpers (ports of library.py / prep.py)
  const clip = (v, n) => {
    const t = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
    return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + "…";
  };

  function cleanPage(text) {
    return text.replace(/­/g, "").replace(/\r/g, "\n").replace(/-\n(?=[a-z])/g, "")
      .replace(/[ \t\f\v]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
  }

  function chunkPages(pages, size = P.CHUNK_CHARS) {
    const chunks = [];
    pages.forEach((page, idx) => {
      const number = idx + 1;
      if (!page.trim()) return;
      let buf = "";
      for (let para of page.split(/\n\n+/)) {
        para = para.trim();
        if (!para) continue;
        const pieces = para.length <= size ? [para] : para.split(/(?<=[.!?।])\s+/);
        for (let piece of pieces) {
          while (piece.length > size) {
            if (buf) { chunks.push({ page: number, text: buf }); buf = ""; }
            chunks.push({ page: number, text: piece.slice(0, size) });
            piece = piece.slice(size);
          }
          if (buf && buf.length + piece.length + 1 > size) { chunks.push({ page: number, text: buf }); buf = ""; }
          buf = buf ? buf + "\n" + piece : piece;
        }
      }
      if (buf) chunks.push({ page: number, text: buf });
    });
    return chunks;
  }

  const tokens = (text) => (text.toLowerCase().match(/[a-z0-9ऀ-ॿ]+/g) || []).filter((w) => w.length > 1 && !STOP.has(w));

  function rankChunks(query, chunks, k1 = 1.4, b = 0.75) {
    const q = [...new Set(tokens(query))];
    if (!q.length || !chunks.length) return [];
    const docs = chunks.map((c) => {
      const m = new Map();
      for (const w of tokens(c.text)) m.set(w, (m.get(w) || 0) + 1);
      let len = 0;
      for (const v of m.values()) len += v;
      return { m, len };
    });
    const avg = docs.reduce((s, d) => s + d.len, 0) / docs.length || 1;
    const df = new Map(q.map((t) => [t, docs.filter((d) => d.m.has(t)).length]));
    const n = docs.length;
    const scored = [];
    docs.forEach((d, i) => {
      let s = 0;
      for (const t of q) {
        const tf = d.m.get(t);
        if (!tf) continue;
        const idf = Math.log(1 + (n - df.get(t) + 0.5) / (df.get(t) + 0.5));
        s += idf * tf * (k1 + 1) / (tf + k1 * (1 - b + b * (d.len || 1) / avg));
      }
      if (s > 0) scored.push([s, i]);
    });
    return scored.sort((a, b2) => b2[0] - a[0]);
  }

  // ------------------------------------------------------------------ library (db, with an in-memory fallback)
  const memory = new Map();       // id -> {meta, chunks} when the db is unavailable
  const chunkCache = new Map();   // id -> chunks

  async function store() {
    const { db, uid } = await caps();
    if (!db || !uid) return null;
    return db.collection("data/users/" + uid);
  }

  async function extractPages(file, progress) {
    if (!window.pdfjsLib) throw new Error("The PDF reader didn't load. Check your connection and reload the page.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (String.fromCharCode(...bytes.slice(0, 4)) !== "%PDF") throw new Error("That file is not a PDF.");
    let pdf;
    try {
      pdf = await window.pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
    } catch (e) {
      if (e && e.name === "PasswordException") throw new Error("This PDF is password-protected. Remove the password and upload again.");
      throw new Error("Could not read this PDF. Is it a valid PDF file?");
    }
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const content = await (await pdf.getPage(i)).getTextContent();
      let text = "";
      for (const item of content.items) text += (item.str || "") + (item.hasEOL ? "\n" : " ");
      pages.push(cleanPage(text));
      if (i % 10 === 0 || i === pdf.numPages) progress(`reading page ${i} of ${pdf.numPages}…`);
    }
    return pages;
  }

  async function list() {
    const col = await store();
    if (!col) return [...memory.values()].map((d) => d.meta).sort((a, b) => b.added - a.added);
    const snap = await col.where("kind", "==", "meta").get();
    return snap.docs.map((d) => d.data()).map((m) => ({ id: m.id, name: m.name, pages: m.pages, chars: m.chars, added: m.added, parts: m.parts }))
      .sort((a, b) => b.added - a.added);
  }

  async function add(file, progress = () => {}) {
    const pages = await extractPages(file, progress);
    const chunks = chunkPages(pages);
    const chars = chunks.reduce((s, c) => s + c.text.length, 0);
    if (chars < 50) {
      throw new Error("No text could be read from this PDF. It is probably scanned images; run it through OCR "
        + "(for example Adobe Scan) and upload again.");
    }
    const id = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()).replace(/-/g, "").slice(0, 12);
    const parts = [];
    let cur = [], size = 0;
    for (const c of chunks) {
      if (size + c.text.length > PART_CHARS && cur.length) { parts.push(cur); cur = []; size = 0; }
      cur.push(c); size += c.text.length;
    }
    if (cur.length) parts.push(cur);
    const meta = { kind: "meta", id, name: clip(file.name.replace(/[\\/]/g, ""), 150) || "study-material.pdf",
      pages: pages.length, chars, added: Date.now(), parts: parts.length };
    const col = await store();
    if (!col) {
      memory.set(id, { meta, chunks });
    } else {
      try {
        for (let k = 0; k < parts.length; k++) {
          progress(`saving ${k + 1} of ${parts.length}…`);
          await col.doc(`p-${id}-${k}`).set({ kind: "part", doc: id, k, chunks: parts[k] });
        }
        await col.doc(`m-${id}`).set(meta);   // written last, so a half-saved PDF never shows up
      } catch (e) {
        throw new Error(e && e.code === "quota_exceeded"
          ? "Your library is full. Remove a PDF you no longer need and try again."
          : "Could not save this PDF to your library. Please try again.");
      }
    }
    chunkCache.set(id, chunks);
    return meta;
  }

  async function remove(id) {
    const col = await store();
    chunkCache.delete(id);
    if (!col) { memory.delete(id); return; }
    const meta = await col.doc(`m-${id}`).get();
    const parts = meta.exists ? meta.data().parts || 0 : 0;
    await col.doc(`m-${id}`).delete();
    for (let k = 0; k < parts; k++) await col.doc(`p-${id}-${k}`).delete();
  }

  async function chunksOf(id) {
    if (chunkCache.has(id)) return chunkCache.get(id);
    if (memory.has(id)) return memory.get(id).chunks;
    const col = await store();
    if (!col) return [];
    const snap = await col.where("doc", "==", id).get();
    const chunks = snap.docs.map((d) => d.data()).sort((a, b) => a.k - b.k).flatMap((p) => p.chunks || []);
    chunkCache.set(id, chunks);
    return chunks;
  }

  /* The passages most relevant to `query` (port of Library.context). */
  async function context(query, docIds, budget) {
    const docs = await list();
    const chosen = docIds && docIds.length ? docs.filter((d) => docIds.includes(d.id)) : docs;
    const pool = [];
    for (const d of chosen) for (const c of await chunksOf(d.id)) pool.push({ doc: d.name, page: c.page, text: c.text });
    if (!pool.length) return { text: "", sources: [] };
    let ranked = rankChunks(query, pool).map(([, i]) => i);
    if (!ranked.length) {
      const step = Math.max(1, Math.floor(pool.length / Math.max(1, Math.floor(budget / P.CHUNK_CHARS))));
      ranked = [];
      for (let i = 0; i < pool.length; i += step) ranked.push(i);
    }
    const picked = [];
    let used = 0;
    for (const i of ranked) {
      if (used + pool[i].text.length > budget && picked.length) break;
      picked.push(i);
      used += pool[i].text.length;
    }
    picked.sort((a, b) => a - b);
    const pages = new Map();
    const parts = picked.map((i) => {
      const c = pool[i];
      if (!pages.has(c.doc)) pages.set(c.doc, new Set());
      pages.get(c.doc).add(c.page);
      return `[${c.doc} · p.${c.page}]\n${c.text}`;
    });
    return {
      text: parts.join("\n\n"),
      sources: [...pages].map(([name, set]) => ({ name, pages: [...set].sort((a, b) => a - b) })),
    };
  }

  // ------------------------------------------------------------------ script, storyboard, MCQs (ports of prep.py)
  const notesBlock = (material, empty) => material ? `<study_material>\n${material}\n</study_material>\n\n` : empty + "\n\n";

  function normalizeScript(raw) {
    const sections = (raw && Array.isArray(raw.sections) ? raw.sections : [])
      .filter((s) => s && clip(s.narration, 10))
      .map((s) => ({ heading: clip(s.heading, 120), narration: clip(s.narration, 1200) })).slice(0, 12);
    if (!sections.length) throw new Error("Claude returned an empty script. Try again or rephrase the topic.");
    const list = (v, n) => (Array.isArray(v) ? v : []).map((f) => clip(f, 300)).filter((f) => f.length >= 5).slice(0, n);
    return { title: clip(raw.title || sections[0].heading, 120), sections, key_facts: list(raw.key_facts, 12), exam_tips: list(raw.exam_tips, 6) };
  }

  function scriptToText(s) {
    const lines = [`# ${s.title}`, ""];
    s.sections.forEach((x, i) => lines.push(`## ${i + 1}. ${x.heading}`, x.narration, ""));
    if (s.key_facts.length) lines.push("## Key facts", ...s.key_facts.map((f) => "- " + f), "");
    if (s.exam_tips.length) lines.push("## Exam tips", ...s.exam_tips.map((f) => "- " + f), "");
    return lines.join("\n").trim() + "\n";
  }

  async function script(req) {
    const topic = String(req.topic || "").trim();
    if (!topic) throw new Error("Type a topic first, e.g. “Liquidity Adjustment Facility”.");
    const seconds = Math.min(300, Math.max(30, Number(req.seconds) || 90));
    const material = await context(topic, req.docs, 40000);
    const words = Math.round(seconds * P.WORDS_PER_SECOND);
    const prompt = P.SCRIPT_SYSTEM + "\n\n" + notesBlock(material.text,
      "No study material was uploaded for this topic; rely on well-established facts only.")
      + `Topic: ${topic}\n\nWrite the explainer-video script. The narration across all sections should total `
      + `roughly ${words} words (about ${seconds} seconds when spoken).`;
    const s = normalizeScript(await askJSON(prompt, P.SCRIPT_SCHEMA, "default"));
    return { script: s, text: scriptToText(s), sources: material.sources, engine: "claude" };
  }

  const cells = (line, n) => { const p = String(line).split("|").map((x) => x.trim()); while (p.length < n) p.push(""); return p.slice(0, n); };

  /* Port of prep.normalize_chalk: clamp a chalkboard storyboard to what chalk.js can draw. */
  function normalizeChalk(raw) {
    const scenesIn = raw && Array.isArray(raw.scenes) ? raw.scenes : [];
    const LIMIT = { points: 6, recap: 6, flow: 5, compare: 5, formula: 4, definition: 3, fact: 2 };
    const scenes = [];
    for (const sc of scenesIn.slice(0, 16)) {
      if (!sc || typeof sc !== "object") continue;
      let kind = P.CHALK_TYPES.includes(sc.type) ? sc.type : "points";
      let text = clip(sc.text, 240);
      const value = clip(sc.value, 16);
      let items = (Array.isArray(sc.items) ? sc.items : []).filter((i) => typeof i === "string" && clip(i, 120))
        .map((i) => clip(i, 120)).slice(0, LIMIT[kind] || 0);
      if (kind === "compare") {
        if (!text.includes("|") || !items.length) kind = items.length ? "points" : "definition";
        else { text = cells(text, 2).join(" | "); items = items.map((i) => cells(i, 3).join(" | ")); }
      }
      if (kind === "flow" && items.length < 2) kind = items.length ? "points" : "definition";
      if (kind === "fact" && !value) kind = text ? "definition" : "points";
      if ((kind === "definition" || kind === "formula") && !text) kind = "points";
      if ((kind === "points" || kind === "recap") && !items.length) {
        if (!text) continue;
        kind = "definition";
      }
      const narration = clip(sc.narration, 400);
      const spoken = narration.split(/\s+/).filter(Boolean).length / 2.3 + 2;
      const written = (String(sc.heading || "").length + text.length + value.length
        + items.reduce((a, i) => a + i.length, 0)) / 30 + 2;
      const duration = Math.min(30, Math.max(6, Number(sc.duration) || 10, spoken, written));
      scenes.push({ type: kind, heading: clip(sc.heading, 80), text, value, items, narration,
        duration: Math.round(duration * 10) / 10 });
    }
    if (!scenes.length) throw new Error("Claude returned an empty storyboard. Try again.");
    return { theme: "chalkboard", title: clip(raw.title || scenes[0].heading, 100), palette: "mono", scenes };
  }

  /* Port of prep.normalize_cartoon: clamp a cartoon storyboard to what cartoon.js can draw. */
  const SEND = /^\s*(\d)\s*(?:->|>|→)\s*(\d)\s*:\s*([^:]+?)\s*(?::\s*(.*))?$/;
  const SAY = /^\s*(\d)\s*(?:says?|asks?)\s*:\s*(.+)$/i;
  const MOVE = /^\s*(\d)\s*(up|down|rises?|falls?)\b\s*:?\s*(.*)$/i;
  const POINT = /^(.*?)[:=]\s*(-?[\d,]*\.?\d+)\s*$/;
  function storyAction(line, n) {
    for (const rx of [SEND, SAY, MOVE]) {
      const m = line.match(rx);
      if (!m) continue;
      const who = [+m[1]].concat(rx === SEND ? [+m[2]] : []);
      return who.every((w) => w >= 1 && w <= n) && !(rx === SEND && who[0] === who[1]);
    }
    return false;
  }
  const withIcon = (line, icon = "idea") => (line.includes("|") ? line : `${icon} | ${line}`);
  function normalizeCartoon(raw) {
    const scenesIn = raw && Array.isArray(raw.scenes) ? raw.scenes : [];
    const LIMIT = { title: 3, story: 5, chain: 5, chart: 8, compare: 4, stat: 3, points: 5, recap: 5 };
    const scenes = [];
    for (const sc of scenesIn.slice(0, 16)) {
      if (!sc || typeof sc !== "object") continue;
      let kind = P.CARTOON_TYPES.includes(sc.type) ? sc.type : "points";
      let text = clip(sc.text, 240);
      const value = clip(sc.value, 16);
      let items = (Array.isArray(sc.items) ? sc.items : []).filter((i) => typeof i === "string" && clip(i, 140))
        .map((i) => clip(i, 140)).slice(0, LIMIT[kind]);
      if (kind === "story") {
        const cast = text.split("|").map((c) => c.trim()).filter(Boolean).slice(0, 4);
        const acts = items.filter((i) => storyAction(i, cast.length));
        if (cast.length < 2 || !acts.length) {
          kind = "points";
          items = items.map((i) => withIcon(i.replace(/^\s*\d\s*(?:->|>|→|says?|up|down)?\s*\d?\s*:\s*/i, "")));
        } else { text = cast.join(" | "); items = acts; }
      }
      if (kind === "chain") { items = items.map((i) => cells(i, 3).join(" | ")); if (items.length < 2) kind = "points"; }
      if (kind === "chart" && items.filter((i) => POINT.test(i)).length < 2) { kind = "points"; items = items.map((i) => withIcon(i, "chart")); }
      if (kind === "compare") {
        if (!text.includes("|") || !items.length) kind = "points";
        else { text = cells(text, 2).join(" | "); items = items.map((i) => cells(i, 3).join(" | ")); }
      }
      if (kind === "stat") {
        if (!value) { kind = "points"; items = text ? [withIcon(text)] : items; }
        else if (!items.length || !P.CARTOON_ICONS.includes(items[0].trim().toLowerCase())) items = ["idea"].concat(items).slice(0, 3);
      }
      if (kind === "points") {
        items = items.map((i) => withIcon(i)).slice(0, 5);
        if (!items.length && text) items = [withIcon(text)];
        if (!items.length) continue;
      }
      if (kind === "recap" && !items.length) {
        if (!text) continue;
        kind = "points"; items = [withIcon(text)];
      }
      const narration = clip(sc.narration, 400);
      const spoken = narration.split(/\s+/).filter(Boolean).length / 2.3 + 2;
      const acted = kind === "story" || kind === "chain" ? items.length * 2.5 + 3 : 0;
      const written = (String(sc.heading || "").length + text.length + items.reduce((a, i) => a + i.length, 0)) / 45 + 3;
      const duration = Math.min(30, Math.max(6, Number(sc.duration) || 10, spoken, acted, written));
      scenes.push({ type: kind, heading: clip(sc.heading, 80), text, value, items, narration,
        duration: Math.round(duration * 10) / 10 });
    }
    if (!scenes.length) throw new Error("Claude returned an empty storyboard. Try again.");
    return { theme: "cartoon", title: clip(raw.title || scenes[0].heading, 100), palette: "mono", scenes };
  }

  async function video(req) {
    const text = String(req.script || "").trim();
    if (text.length < 40) throw new Error("Generate or paste a script first.");
    const seconds = Math.min(300, Math.max(20, Number(req.seconds) || 90));
    const chalk = req.style === "chalkboard";
    const prompt = (chalk ? P.CHALK_SYSTEM : P.CARTOON_SYSTEM) + "\n\n<lesson_script>\n" + text.slice(0, 60000)
      + "\n</lesson_script>\n\n" + (chalk ? "Turn this lesson into chalkboard scenes. " : "Turn this lesson into animated explainer scenes. ")
      + `Aim for a total length of about ${seconds} seconds.`;
    const board = chalk ? normalizeChalk(await askJSON(prompt, P.CHALK_SCHEMA, "default"))
      : normalizeCartoon(await askJSON(prompt, P.CARTOON_SCHEMA, "default"));
    // The live Claude voice needs time to finish each line before the next scene starts.
    for (const s of board.scenes) {
      const words = s.narration.split(/\s+/).filter(Boolean).length;
      s.duration = Math.round(Math.min(30, Math.max(s.duration, words / 2.2 + 1.5)) * 10) / 10;
    }
    return { storyboard: board };
  }

  function normalizeMcqs(raw) {
    const out = [];
    for (const q of (raw && Array.isArray(raw.questions) ? raw.questions : [])) {
      if (!q || typeof q !== "object") continue;
      const options = (Array.isArray(q.options) ? q.options : []).map((o) => clip(o, 300));
      const answer = Number.parseInt(q.answer, 10);
      if (options.length < 4 || options.some((o) => !o) || !(answer >= 0 && answer < options.length)) continue;
      const question = String(q.question || "").replace(/[ \t]+/g, " ").trim().slice(0, 2000);
      if (!question) continue;
      out.push({ style: String(q.style || "direct"), question, options: options.slice(0, 5), answer: answer < 5 ? answer : 0,
        explanation: clip(q.explanation, 900), concept: clip(q.concept, 60) });
    }
    if (!out.length) throw new Error("Claude returned no usable questions. Try again.");
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }

  async function mcq(req) {
    const topic = String(req.topic || "").trim();
    const count = Math.min(25, Math.max(3, Number(req.count) || 10));
    const material = await context(topic, req.docs, 60000);
    if (!topic && !material.text) throw new Error("Type a topic or upload study material first.");
    const focus = topic ? `Topic: ${topic}` : "Topic: cover the most exam-worthy ideas across the study material.";
    const prompt = P.MCQ_SYSTEM + "\n\n" + notesBlock(material.text, "No study material was uploaded; use well-established facts only.")
      + `${focus}\n\nWrite ${count} MCQs. Difficulty: ${P.DIFFICULTY[req.difficulty] || P.DIFFICULTY.mixed}. `
      + "Do not repeat the same fact twice.";
    return { questions: normalizeMcqs(await askJSON(prompt, P.MCQ_SCHEMA, "complex")), sources: material.sources, engine: "claude" };
  }

  async function save(filename, data) {
    const { downloads } = await caps();
    if (!downloads) throw new Error("Saving files isn't available here. Use Copy instead.");
    try {
      await downloads.save({ filename, data });
    } catch (e) {
      if (e && e.code === "declined") return;
      if (e && e.code === "host_unavailable") throw new Error("This app can't save files. Open the page in a browser or on a computer to save it.");
      throw new Error("Could not save the file.");
    }
  }

  // ------------------------------------------------------------------ wiring
  window.prepBackend = {
    status: async () => {
      const c = await caps();
      return { pdf: !!window.pdfjsLib, online: true, signedIn: !!(c.db && c.uid) };
    },
    list, add, remove, script, video, mcq, save,
    _test: { chunkPages, rankChunks, normalizeMcqs, normalizeChalk, normalizeCartoon, normalizeScript, scriptToText },
  };

  window.explainerHost = {
    status: async () => ({ engine: "claude", model: "your claude.ai account", mp4: false, tts: { provider: null, voices: [] } }),
    speak: (text) => {
      caps().then(({ tts }) => {
        if (tts) tts.speak(text).catch(() => {});
        else if ("speechSynthesis" in window) {
          speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(text);
          u.lang = "hi-IN";
          speechSynthesis.speak(u);
        }
      });
    },
    stopSpeaking: () => {
      caps().then(({ tts }) => {
        if (tts) { try { tts.stop(); } catch (e) { /* not speaking */ } }
        else if ("speechSynthesis" in window) speechSynthesis.cancel();
      });
    },
    save: (filename, blob) => save(filename, blob).catch((e) => {
      const el = document.getElementById("status");
      if (el) { el.textContent = e.message; el.classList.add("error"); }
    }),
  };
})();
