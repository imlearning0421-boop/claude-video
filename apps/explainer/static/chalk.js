/* Chalkboard classroom theme for the Explainer renderer (app.js).
 *
 * A storyboard with  theme: "chalkboard"  is drawn here instead of with the
 * motion-graphics scenes: a green board in a wooden frame, chalk text that writes
 * itself on, hand-drawn underlines, boxes, circles and arrows, and a chalk stick
 * that follows the writing. Like app.js, every frame is a pure function of time.
 *
 * Scene types and the fields they use:
 *   title       heading (topic), text (one-line subtitle)
 *   definition  heading (the term), text (the definition), items (keywords to underline)
 *   points      heading, items (3-6 points)
 *   flow        heading, items (3-5 steps, cause -> effect), text (caption)
 *   compare     heading, text ("Left | Right"), items ("Aspect | left | right")
 *   fact        heading, value (big number/term), text (what it means), items (0-2 notes)
 *   formula     heading, text (the formula), items ("term: meaning")
 *   recap       heading, items (3-6 points), text (exam tip)
 */
(() => {
  "use strict";
  const FONT = 'Kalam, "Patrick Hand", "Comic Sans MS", cursive';
  const C = { white: "#f3efe4", yellow: "#f5dd73", pink: "#f4a7b9", blue: "#a8d8f0", green: "#bfe6a8", dim: "rgba(243,239,228,0.55)" };
  const LEFT = 92;
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const ease = (k) => 1 - Math.pow(1 - clamp(k), 2);
  function rand(seed) { const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); }

  // ------------------------------------------------------------------ board + grain (drawn once)
  let boardCanvas = null, grain = null, layer = null;

  function makeBoard(W, H) {
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    // wooden frame
    const wood = g.createLinearGradient(0, 0, 0, H);
    wood.addColorStop(0, "#7a4f2a"); wood.addColorStop(0.5, "#5e3b1d"); wood.addColorStop(1, "#4a2d15");
    g.fillStyle = wood; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 70; i++) {               // wood grain streaks
      g.strokeStyle = `rgba(30,15,5,${0.08 + rand(i) * 0.12})`;
      g.lineWidth = 1 + rand(i + 3) * 2;
      const y = rand(i + 7) * H;
      g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(W * 0.3, y + 6, W * 0.7, y - 6, W, y + 3); g.stroke();
    }
    // slate
    const x0 = 26, y0 = 24, w = W - 52, h = H - 66;
    const slate = g.createRadialGradient(W / 2, H * 0.42, 80, W / 2, H / 2, W * 0.7);
    slate.addColorStop(0, "#335546"); slate.addColorStop(1, "#1f362b");
    g.fillStyle = slate; g.fillRect(x0, y0, w, h);
    g.save();
    g.beginPath(); g.rect(x0, y0, w, h); g.clip();
    for (let i = 0; i < 46; i++) {               // old eraser smudges
      g.save();
      g.translate(x0 + rand(i + 11) * w, y0 + rand(i + 21) * h);
      g.rotate((rand(i + 31) - 0.5) * 0.6);
      g.fillStyle = `rgba(235,240,230,${0.012 + rand(i + 41) * 0.03})`;
      g.beginPath(); g.ellipse(0, 0, 60 + rand(i + 51) * 220, 14 + rand(i + 61) * 40, 0, 0, Math.PI * 2); g.fill();
      g.restore();
    }
    for (let i = 0; i < 9000; i++) {             // chalk dust
      g.fillStyle = `rgba(240,240,230,${rand(i + 101) * 0.05})`;
      g.fillRect(x0 + rand(i + 211) * w, y0 + rand(i + 307) * h, 1.4, 1.4);
    }
    g.restore();
    // inner shadow + chalk ledge
    g.strokeStyle = "rgba(0,0,0,0.45)"; g.lineWidth = 4; g.strokeRect(x0 + 2, y0 + 2, w - 4, h - 4);
    g.fillStyle = "#3d2410"; g.fillRect(x0 - 6, y0 + h, w + 12, 16);
    g.fillStyle = "rgba(255,255,255,0.08)"; g.fillRect(x0 - 6, y0 + h, w + 12, 3);
    [[W - 260, "#f3efe4"], [W - 200, "#f5dd73"], [W - 150, "#f4a7b9"]].forEach(([x, col]) => {   // chalk pieces
      g.fillStyle = col; g.fillRect(x, y0 + h + 3, 38, 9);
    });
    g.fillStyle = "#e9e4d8"; g.fillRect(W - 110, y0 + h - 2, 64, 15);          // duster
    g.fillStyle = "#6b4a2c"; g.fillRect(W - 110, y0 + h - 8, 64, 8);
    return c;
  }

  function makeGrain() {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d");
    const img = g.createImageData(256, 256);
    for (let i = 0; i < 256 * 256; i++) {
      const v = rand(i + 9999);
      img.data[i * 4 + 3] = v > 0.72 ? 150 + v * 100 : v < 0.08 ? 90 : 0;
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  // ------------------------------------------------------------------ layout helpers
  function font(ctx, weight, size) { ctx.font = `${weight} ${size}px ${FONT}`; }

  function wrap(ctx, text, maxW) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    for (const w of words) {
      const t = line ? line + " " + w : w;
      if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  }

  /* Largest size <= size whose wrapped text fits maxLines lines of maxW. */
  function fit(ctx, text, weight, size, maxW, maxLines, min = 22) {
    let s = size, lines = [];
    for (; s >= min; s -= 2) {
      font(ctx, weight, s);
      lines = wrap(ctx, text, maxW);
      if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxW)) break;
    }
    s = Math.max(s, min);
    font(ctx, weight, s);
    return { size: s, lines: lines.length ? lines : wrap(ctx, text, maxW) };
  }

  // ------------------------------------------------------------------ ops: things the teacher writes, in order
  /* Each op draws itself at progress k (0..1) and reports where the chalk tip is. */
  function textOp(x, y, text, weight, size, color, align = "left") {
    return { kind: "text", x, y, text, weight, size, color, align, cost: 0.25 + text.length / 30 };
  }
  function lineOp(pts, color, width = 4, arrow = false) {
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return { kind: "line", pts, color, width, arrow, len, cost: 0.2 + len / 900 };
  }
  const boxOp = (x, y, w, h, color, width = 3) => lineOp([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + 2]], color, width);
  function ellipseOp(cx, cy, rx, ry, color) {
    const pts = [];
    for (let i = 0; i <= 44; i++) {
      const a = -Math.PI * 0.6 + (i / 40) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * rx * (1 + (i > 40 ? 0.04 : 0)), cy + Math.sin(a) * ry]);
    }
    return Object.assign(lineOp(pts, color, 4), { cost: 0.9 });
  }
  const pause = (s) => ({ kind: "pause", cost: s });

  function drawText(ctx, op, k) {
    font(ctx, op.weight, op.size);
    const w = ctx.measureText(op.text).width;
    const x = op.align === "center" ? op.x - w / 2 : op.x;
    const shown = w * k;
    ctx.save();
    ctx.beginPath(); ctx.rect(x - 4, op.y - op.size * 1.1, shown + 4, op.size * 1.6); ctx.clip();
    ctx.fillStyle = op.color;
    ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
    ctx.fillText(op.text, x, op.y);
    ctx.restore();
    return [x + shown, op.y - op.size * 0.3];
  }

  function drawLine(ctx, op, k, seed) {
    const target = op.len * k;
    ctx.save();
    ctx.strokeStyle = op.color; ctx.lineWidth = op.width; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.beginPath();
    let done = 0, tip = op.pts[0];
    ctx.moveTo(op.pts[0][0], op.pts[0][1]);
    for (let i = 1; i < op.pts.length && done < target; i++) {
      const [ax, ay] = op.pts[i - 1], [bx, by] = op.pts[i];
      const seg = Math.hypot(bx - ax, by - ay) || 1;
      const steps = Math.max(2, Math.round(seg / 18));
      const nx = -(by - ay) / seg, ny = (bx - ax) / seg;
      for (let s = 1; s <= steps; s++) {
        const d = (s / steps) * seg;
        if (done + d > target) break;
        const j = (rand(seed * 31 + i * 7 + s) - 0.5) * 2.2;   // hand wobble
        tip = [ax + (bx - ax) * (s / steps) + nx * j, ay + (by - ay) * (s / steps) + ny * j];
        ctx.lineTo(tip[0], tip[1]);
      }
      done += seg;
    }
    ctx.stroke();
    if (op.arrow && k >= 0.999) {
      const [ax, ay] = op.pts[op.pts.length - 2], [bx, by] = op.pts[op.pts.length - 1];
      const a = Math.atan2(by - ay, bx - ax);
      ctx.beginPath();
      ctx.moveTo(bx - Math.cos(a - 0.45) * 18, by - Math.sin(a - 0.45) * 18); ctx.lineTo(bx, by);
      ctx.lineTo(bx - Math.cos(a + 0.45) * 18, by - Math.sin(a + 0.45) * 18);
      ctx.stroke();
    }
    ctx.restore();
    return tip;
  }

  // ------------------------------------------------------------------ scenes -> ops
  const itemsOf = (s) => (s.items || []).map((it) => (typeof it === "string" ? it : it.text || "")).filter(Boolean);
  const cells = (line, n) => { const p = String(line).split("|").map((x) => x.trim()); while (p.length < n) p.push(""); return p.slice(0, n); };

  function heading(ctx, ops, s, W, color = C.yellow) {
    const f = fit(ctx, s.heading, 700, 54, W - LEFT * 2, 1, 34);
    ops.push(textOp(LEFT, 108, f.lines[0] || "", 700, f.size, color));
    const w = ctx.measureText(f.lines[0] || "").width;
    ops.push(lineOp([[LEFT - 4, 126], [LEFT + w * 0.55, 129], [LEFT + w + 8, 125]], color, 3.5));
    return 175;
  }

  function sceneTitle(ctx, s, W, H, bottom) {
    const ops = [];
    font(ctx, 400, 26);
    ops.push(textOp(W / 2, 150, "RBI Grade A · Banking Exams", 400, 26, C.pink, "center"));
    const f = fit(ctx, s.heading, 700, 84, W - 260, 2, 44);
    const top = Math.max(250, (bottom + 120) / 2 - (f.lines.length * f.size * 1.1) / 2);
    f.lines.forEach((l, i) => ops.push(textOp(W / 2, top + i * f.size * 1.12, l, 700, f.size, C.white, "center")));
    const lastY = top + (f.lines.length - 1) * f.size * 1.12;
    font(ctx, 700, f.size);
    const lw = Math.max(...f.lines.map((l) => ctx.measureText(l).width));
    ops.push(lineOp([[W / 2 - lw / 2, lastY + 24], [W / 2 + lw / 2, lastY + 20]], C.yellow, 5));
    ops.push(lineOp([[W / 2 - lw / 2 + 30, lastY + 36], [W / 2 + lw / 2 - 30, lastY + 33]], C.yellow, 3));
    if (s.text) {
      const sf = fit(ctx, s.text, 400, 38, W - 300, 2, 24);
      sf.lines.forEach((l, i) => ops.push(textOp(W / 2, lastY + 96 + i * sf.size * 1.2, l, 400, sf.size, C.blue, "center")));
    }
    return ops;
  }

  function sceneDefinition(ctx, s, W, H, bottom) {
    const ops = [];
    let y = heading(ctx, ops, s, W);
    const boxW = W - LEFT * 2;
    const f = fit(ctx, s.text, 400, 42, boxW - 70, Math.max(2, Math.floor((bottom - y - 70) / 54)), 26);
    const lh = f.size * 1.32;
    const boxH = f.lines.length * lh + 52;
    ops.push(textOp(LEFT + 8, y + 18, "Definition", 700, 26, C.pink));
    ops.push(boxOp(LEFT, y + 32, boxW, boxH, C.white, 3));
    const keys = itemsOf(s).map((k) => k.toLowerCase());
    f.lines.forEach((l, i) => {
      const ly = y + 32 + 34 + f.size * 0.75 + i * lh;
      ops.push(textOp(LEFT + 35, ly, l, 400, f.size, C.white));
      font(ctx, 400, f.size);
      for (const key of keys) {                   // underline the keywords where they appear
        const at = key ? l.toLowerCase().indexOf(key) : -1;
        if (at < 0) continue;
        const x1 = LEFT + 35 + ctx.measureText(l.slice(0, at)).width;
        const x2 = x1 + ctx.measureText(l.slice(at, at + key.length)).width;
        ops.push(lineOp([[x1, ly + 9], [x2, ly + 7]], C.pink, 3.5));
      }
    });
    return ops;
  }

  function bulletList(ctx, ops, items, y, bottom, W, numbered) {
    const n = items.length || 1;
    let size = 38, laid;
    for (; size >= 24; size -= 2) {             // shrink until every point fits
      font(ctx, 400, size);
      laid = items.map((t) => wrap(ctx, t, W - LEFT * 2 - 60));
      const h = laid.reduce((a, ls) => a + ls.length * size * 1.22 + size * 0.55, 0);
      if (h <= bottom - y && laid.every((ls) => ls.length <= 2)) break;
    }
    let cy = y + size * 0.9;
    laid.forEach((ls, i) => {
      ops.push(textOp(LEFT, cy, numbered ? `${i + 1}.` : "→", 700, size, [C.yellow, C.pink, C.blue, C.green][i % 4]));
      ls.forEach((l, j) => ops.push(textOp(LEFT + 52, cy + j * size * 1.22, l, 400, size, C.white)));
      cy += ls.length * size * 1.22 + size * 0.55;
      ops.push(pause(0.25));
    });
    return cy + 10 + 0 * n;
  }

  function scenePoints(ctx, s, W, H, bottom) {
    const ops = [];
    const y = heading(ctx, ops, s, W);
    bulletList(ctx, ops, itemsOf(s), y, bottom, W, false);
    return ops;
  }

  function sceneRecap(ctx, s, W, H, bottom) {
    const ops = [];
    const y = heading(ctx, ops, { heading: s.heading || "Quick Revision" }, W, C.green);
    let tipH = 0, tip = null;
    if (s.text) {
      tip = fit(ctx, "Exam tip: " + s.text, 400, 32, W - LEFT * 2 - 50, 2, 22);
      tipH = tip.lines.length * tip.size * 1.25 + 34;
    }
    const end = bulletList(ctx, ops, itemsOf(s), y, bottom - tipH - 20, W, true);
    if (tip) {
      const ty = Math.min(end + 6, bottom - tipH);
      ops.push(boxOp(LEFT - 10, ty, W - LEFT * 2 + 20, tipH, C.pink, 3));
      tip.lines.forEach((l, i) => ops.push(textOp(LEFT + 15, ty + 18 + tip.size * 0.85 + i * tip.size * 1.25, l, 400, tip.size, C.pink)));
    }
    return ops;
  }

  function sceneFlow(ctx, s, W, H, bottom) {
    const ops = [];
    const y = heading(ctx, ops, s, W);
    const nodes = itemsOf(s).slice(0, 5);
    const n = nodes.length;
    const gap = n > 4 ? 46 : 64;
    const bw = (W - LEFT * 2 - gap * (n - 1)) / n;
    const fits = nodes.map((t) => fit(ctx, t, 400, 34, bw - 26, 4, 22));
    const size = Math.min(...fits.map((f) => f.size));
    font(ctx, 400, size);
    const laid = nodes.map((t) => wrap(ctx, t, bw - 26));
    const bh = Math.max(...laid.map((ls) => ls.length)) * size * 1.25 + 34;
    const capH = s.text ? 90 : 0;
    const by = y + Math.max(20, (bottom - y - bh - capH) / 2);
    laid.forEach((ls, i) => {
      const bx = LEFT + i * (bw + gap);
      ops.push(boxOp(bx, by, bw, bh, [C.yellow, C.blue, C.pink, C.green, C.yellow][i], 3));
      const ty = by + bh / 2 - ((ls.length - 1) * size * 1.25) / 2 + size * 0.35;
      ls.forEach((l, j) => ops.push(textOp(bx + bw / 2, ty + j * size * 1.25, l, 400, size, C.white, "center")));
      if (i < n - 1) ops.push(lineOp([[bx + bw + 6, by + bh / 2], [bx + bw + gap - 8, by + bh / 2]], C.white, 3.5, true));
    });
    if (s.text) {
      const f = fit(ctx, s.text, 400, 32, W - LEFT * 2, 2, 22);
      f.lines.forEach((l, i) => ops.push(textOp(W / 2, by + bh + 58 + i * f.size * 1.2, l, 400, f.size, C.blue, "center")));
    }
    return ops;
  }

  function sceneCompare(ctx, s, W, H, bottom) {
    const ops = [];
    const y = heading(ctx, ops, s, W);
    const head = cells(s.text || "|", 2);
    const rows = itemsOf(s).slice(0, 5).map((r) => cells(r, 3));
    const tw = W - LEFT * 2, c0 = tw * 0.28, c1 = (tw - c0) / 2;
    const xs = [LEFT, LEFT + c0, LEFT + c0 + c1, LEFT + tw];
    let size = 30, heights;
    for (; size >= 20; size -= 2) {
      font(ctx, 400, size);
      heights = rows.map((r) => Math.max(...r.map((c, j) => wrap(ctx, c, (j ? c1 : c0) - 24).length)) * size * 1.2 + 22);
      if (size * 1.6 + 20 + heights.reduce((a, b) => a + b, 0) <= bottom - y - 10) break;
    }
    const headH = size * 1.6 + 20;
    const ys = [y + 10, y + 10 + headH];
    heights.forEach((h) => ys.push(ys[ys.length - 1] + h));
    const tableBottom = ys[ys.length - 1];
    ops.push(lineOp([[xs[1], ys[0]], [xs[1], tableBottom]], C.dim, 3));
    ops.push(lineOp([[xs[2], ys[0]], [xs[2], tableBottom]], C.dim, 3));
    ops.push(lineOp([[LEFT, ys[1]], [LEFT + tw, ys[1]]], C.white, 3.5));
    head.forEach((h, j) => ops.push(textOp(xs[j + 1] + c1 / 2, ys[0] + headH * 0.62, h, 700, Math.round(size * 1.2), [C.yellow, C.pink][j], "center")));
    rows.forEach((r, i) => {
      if (i) ops.push(lineOp([[LEFT, ys[i + 1]], [LEFT + tw, ys[i + 1]]], C.dim, 2));
      r.forEach((c, j) => {
        font(ctx, j ? 400 : 700, size);
        const ls = wrap(ctx, c, (j ? c1 : c0) - 24);
        ls.forEach((l, k) => ops.push(textOp(xs[j] + 14, ys[i + 1] + 14 + size * 0.85 + k * size * 1.2, l, j ? 400 : 700, size, j ? C.white : C.blue)));
      });
      ops.push(pause(0.2));
    });
    return ops;
  }

  function sceneFact(ctx, s, W, H, bottom) {
    const ops = [];
    const y = heading(ctx, ops, s, W);
    const cx = LEFT + 210, cy = y + (bottom - y) / 2;
    const vf = fit(ctx, s.value, 700, 110, 340, 1, 40);
    ops.push(textOp(cx, cy + vf.size * 0.33, vf.lines[0] || "", 700, vf.size, C.yellow, "center"));
    font(ctx, 700, vf.size);
    const vw = ctx.measureText(vf.lines[0] || "").width;
    ops.push(ellipseOp(cx, cy, vw / 2 + 46, vf.size * 0.78, C.pink));
    const tx = LEFT + 470, tw = W - tx - LEFT;
    const notes = itemsOf(s).slice(0, 2);
    const f = fit(ctx, s.text, 400, 38, tw, notes.length ? 3 : 5, 24);
    let ty = cy - ((f.lines.length + notes.length * 1.3) * f.size * 1.25) / 2 + f.size * 0.8;
    ops.push(lineOp([[tx - 70, cy], [tx - 18, cy]], C.white, 3.5, true));
    f.lines.forEach((l) => { ops.push(textOp(tx, ty, l, 400, f.size, C.white)); ty += f.size * 1.25; });
    notes.forEach((nn) => {
      const nf = fit(ctx, "• " + nn, 400, Math.round(f.size * 0.85), tw, 1, 20);
      ty += f.size * 0.35;
      ops.push(textOp(tx, ty, nf.lines[0] || "", 400, nf.size, C.blue));
      ty += f.size * 1.1;
    });
    return ops;
  }

  function sceneFormula(ctx, s, W, H, bottom) {
    const ops = [];
    const y = heading(ctx, ops, s, W);
    // "a = b | c = d" means two equations: one per line, never split mid-expression.
    const parts = String(s.text).split("|").map((p) => p.trim()).filter(Boolean).slice(0, 3);
    const f = parts.length > 1
      ? parts.reduce((acc, p) => { const g = fit(ctx, p, 700, acc.size, W - LEFT * 2 - 80, 1, 22);
          return { size: Math.min(acc.size, g.size), lines: acc.lines.concat(g.lines) }; }, { size: 46, lines: [] })
      : fit(ctx, s.text, 700, 46, W - LEFT * 2 - 80, 2, 26);
    const bh = f.lines.length * f.size * 1.3 + 40;
    ops.push(boxOp(LEFT, y + 10, W - LEFT * 2, bh, C.yellow, 3.5));
    f.lines.forEach((l, i) => ops.push(textOp(W / 2, y + 10 + 20 + f.size * 0.95 + i * f.size * 1.3, l, 700, f.size, C.yellow, "center")));
    let ty = y + 10 + bh + 30;
    const terms = itemsOf(s).slice(0, 5);
    const size = Math.max(22, Math.min(32, Math.floor((bottom - ty) / Math.max(1, terms.length) / 1.45)));
    for (const t of terms) {
      const at = t.indexOf(":");
      const term = at > 0 ? t.slice(0, at).trim() : "";
      const rest = at > 0 ? t.slice(at + 1).trim() : t;
      ty += size * 1.05;
      font(ctx, 700, size);
      const termW = term ? ctx.measureText(term + " = ").width : 0;
      if (term) ops.push(textOp(LEFT + 10, ty, term + " =", 700, size, C.pink));
      const rf = fit(ctx, rest, 400, size, W - LEFT * 2 - termW - 30, 1, 18);
      ops.push(textOp(LEFT + 10 + termW + 8, ty, rf.lines[0] || "", 400, rf.size, C.white));
      ty += size * 0.4;
    }
    return ops;
  }

  const SCENES = { title: sceneTitle, definition: sceneDefinition, points: scenePoints, flow: sceneFlow,
    compare: sceneCompare, fact: sceneFact, formula: sceneFormula, recap: sceneRecap };

  // ------------------------------------------------------------------ the theme object app.js calls
  const theme = {
    progressColor: "#f5dd73",
    background(ctx, time, W, H) {
      if (!boardCanvas || boardCanvas.width !== W) { boardCanvas = makeBoard(W, H); grain = makeGrain(); }
      ctx.drawImage(boardCanvas, 0, 0);
    },
    /* safeBottom: lowest y the writing may use (above the subtitles). */
    scene(ctx, s, lt, d, info) {
      const { W, H, safeBottom, index } = info;
      if (!layer || layer.width !== W) { layer = document.createElement("canvas"); layer.width = W; layer.height = H; }
      const lc = layer.getContext("2d");
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.clearRect(0, 0, W, H);
      // A fixed writing area (room for 3 subtitle lines), so the board never jumps as captions change.
      const bottom = H - 178;
      const ops = (SCENES[s.type] || scenePoints)(lc, s, W, H, bottom);
      // Write everything by 75% of the scene, at natural speed when there is time.
      const start = 0.45, natural = ops.reduce((a, o) => a + o.cost + 0.12, 0);
      const scale = Math.min(1, Math.max(0.5, d * 0.75 - start) / natural);
      let t0 = start, tip = null;
      ops.forEach((op, i) => {
        const dur = op.cost * scale;
        const k = clamp((lt - t0) / dur);
        t0 += dur + 0.12 * scale;
        if (op.kind === "pause" || k <= 0) return;
        const at = op.kind === "text" ? drawText(lc, op, ease(k)) : drawLine(lc, op, ease(k), index * 100 + i);
        if (k < 1) tip = at;
      });
      // chalk texture: knock specks out of the writing
      lc.save();
      lc.globalCompositeOperation = "destination-out";
      lc.globalAlpha = 0.5;
      lc.fillStyle = lc.createPattern(grain, "repeat");
      lc.fillRect(0, 0, W, H);
      lc.restore();
      // the board is wiped clean at the end of each scene except the last
      const fade = info.last ? 1 : 1 - clamp((lt - (d - 0.55)) / 0.5);
      const appear = clamp(lt / 0.25);
      ctx.save();
      ctx.globalAlpha = fade * appear;
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
      if (tip && fade > 0.9) {                     // the chalk stick, writing
        ctx.save();
        ctx.translate(tip[0] + 6, tip[1] + 4);
        ctx.rotate(-0.7);
        ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.fillRect(3, 4, 46, 11);
        ctx.fillStyle = "#f6f3ea"; ctx.fillRect(0, 0, 46, 11);
        ctx.fillStyle = "#d9d4c6"; ctx.fillRect(0, 0, 6, 11);
        ctx.restore();
      }
    },
    /* Fields the storyboard editor shows for each scene type. */
    fields(type) {
      return {
        title: ["heading", "text"], definition: ["heading", "text", "items"], points: ["heading", "items"],
        flow: ["heading", "items", "text"], compare: ["heading", "text", "items"], fact: ["heading", "value", "text", "items"],
        formula: ["heading", "text", "items"], recap: ["heading", "items", "text"],
      }[type] || ["heading", "text", "items"];
    },
  };

  window.explainerThemes = Object.assign(window.explainerThemes || {}, { chalkboard: theme });
})();
