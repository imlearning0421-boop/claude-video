/* Cartoon explainer theme for app.js: flat, clean illustrations that move.
 *
 * Characters and objects (bank, RBI, people, coins, bonds, charts...) are drawn with canvas
 * shapes from the icon library below, so nothing is downloaded and every frame is a pure
 * function of time (seek, preview and recording all agree).
 *
 * Scene types and the fields they use (strings, so the storyboard editor can change them):
 *   title    heading, text (subtitle), items (2-3 icon names for the hero picture)
 *   story    heading, text (cast: "icon:Label | icon:Label", 2-4), items (actions, 2-5):
 *              "1 > 2 : coins : ₹ loan"   something moves from character 1 to character 2
 *              "2 says : Paisa chahiye"   speech bubble
 *              "3 up : Prices rise"       up / down arrow on a character
 *   chain    heading, items ("icon | label | up|down|none", 3-5), text (caption)
 *   chart    heading, items ("Label: number", 2-8), value (unit), text (caption)
 *   compare  heading, text ("icon:Left | icon:Right"), items ("Aspect | left | right", 2-4)
 *   stat     heading, value (the number), text (meaning), items (icon, then 0-2 notes)
 *   points   heading, items ("icon | point", 3-5)
 *   recap    heading, items (3-5 points), text (exam tip)
 */
(() => {
  "use strict";
  const FONT = 'Poppins, "Noto Sans Devanagari", system-ui, sans-serif';
  const C = {
    bg: "#fbf6ee", ink: "#1f2a44", sub: "#5b6478", navy: "#264653", teal: "#2a9d8f", sand: "#e9c46a",
    orange: "#f4a261", coral: "#e76f51", sky: "#8ecae6", mint: "#b7e4c7", pink: "#f4a6b7", gold: "#f2b134",
    goldDark: "#c98a12", green: "#43aa8b", red: "#e63946", grey: "#8d99ae", white: "#ffffff", paper: "#fffdf8",
    skin: "#f2c9a0", skin2: "#c98b5e", hair: "#2b2118",
  };
  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const easeOut = (k) => 1 - Math.pow(1 - clamp(k), 3);
  const easeInOut = (k) => { k = clamp(k); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
  const easeBack = (k) => { k = clamp(k); const c1 = 1.3, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); };
  const prog = (lt, t0, dur) => clamp((lt - t0) / dur);

  // ------------------------------------------------------------------ drawing helpers
  let BASE = 1;                                   // scene-level alpha (fade out between scenes)
  const fade = (g, a) => { g.globalAlpha = BASE * clamp(a); };
  const font = (g, w, s) => { g.font = `${w} ${s}px ${FONT}`; };
  function rr(g, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    g.beginPath(); g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  const circ = (g, x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, TAU); };
  const ell = (g, x, y, rx, ry, rot = 0) => { g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, TAU); };
  const fill = (g, c) => { g.fillStyle = c; g.fill(); };
  function poly(g, pts) { g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); }

  function wrap(g, text, maxW) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = []; let line = "";
    for (const w of words) {
      const next = line ? line + " " + w : w;
      if (line && g.measureText(next).width > maxW) { lines.push(line); line = w; } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  }
  function fit(g, text, weight, size, maxW, maxLines, min = 16) {
    let s = size, lines = [];
    for (; s >= min; s -= 2) {
      font(g, weight, s);
      lines = wrap(g, text, maxW);
      if (lines.length <= maxLines && lines.every((l) => g.measureText(l).width <= maxW)) break;
    }
    s = Math.max(s, min); font(g, weight, s);
    lines = wrap(g, text, maxW);
    if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] += "…"; }
    return { size: s, lines };
  }
  function drawLines(g, f, x, y, color, align = "center", lh = 1.25, weight = 600) {
    font(g, weight, f.size); g.fillStyle = color; g.textAlign = align; g.textBaseline = "alphabetic";
    f.lines.forEach((l, i) => g.fillText(l, x, y + i * f.size * lh));
  }
  /* A rounded label. Returns its width. */
  function pill(g, text, x, y, size, bg, fg, weight = 600, align = "center") {
    font(g, weight, size);
    const w = g.measureText(text).width + size * 1.1, h = size * 1.75;
    const left = align === "center" ? x - w / 2 : align === "left" ? x : x - w;
    rr(g, left, y - h / 2, w, h, h / 2); fill(g, bg);
    g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, left + w / 2, y + 1);
    g.textBaseline = "alphabetic";
    return w;
  }
  function shadowCard(g, x, y, w, h, r, color = C.white) {
    rr(g, x + 3, y + 6, w, h, r); fill(g, "rgba(31,42,68,0.08)");
    rr(g, x, y, w, h, r); fill(g, color);
  }
  function arrowHead(g, x, y, ang, size, color) {
    g.save(); g.translate(x, y); g.rotate(ang);
    poly(g, [0, 0, -size, -size * 0.6, -size * 0.75, 0, -size, size * 0.6]); fill(g, color);
    g.restore();
  }

  // ------------------------------------------------------------------ the icon library (unit box -50..50)
  function human(g, o, { shirt = C.teal, hair = C.hair, skin = C.skin, long = false, tie = false, hat = null,
                          scale = 1, dx = 0, dy = 0 } = {}) {
    g.save(); g.translate(dx, dy); g.scale(scale, scale);
    if (long) { rr(g, -21, -44, 42, 52, 16); fill(g, hair); }
    rr(g, -30, 4, 60, 46, 22); fill(g, shirt);
    g.fillRect(-30, 30, 60, 20);
    if (tie) {
      poly(g, [-11, 4, 0, 17, 11, 4]); fill(g, C.white);
      poly(g, [-3.5, 9, 3.5, 9, 5, 30, 0, 36, -5, 30]); fill(g, C.coral);
    }
    g.fillStyle = skin; g.fillRect(-7, -9, 14, 14);
    circ(g, -18, -23, 4.5); fill(g, skin); circ(g, 18, -23, 4.5); fill(g, skin);
    circ(g, 0, -24, 18); fill(g, skin);
    if (!hat || hat === "cap") {
      g.beginPath(); g.arc(0, -25, 18.8, Math.PI, 0); g.quadraticCurveTo(2, -33, -18.8, -25); g.closePath(); fill(g, hair);
    }
    const blink = ((o.t + o.seed * 1.37) % 4.1) < 0.13;
    g.fillStyle = C.ink;
    if (blink) { g.fillRect(-9, -24, 6, 2); g.fillRect(3, -24, 6, 2); }
    else { circ(g, -6, -23, 2.5); g.fill(); circ(g, 6, -23, 2.5); g.fill(); }
    circ(g, -11, -16, 3.5); fill(g, "rgba(231,111,81,0.22)"); circ(g, 11, -16, 3.5); fill(g, "rgba(231,111,81,0.22)");
    if (o.talk > 0) {
      const m = (0.3 + 0.7 * Math.abs(Math.sin(o.t * 12))) * o.talk;
      ell(g, 0, -13, 4.5, 1 + 4 * m); fill(g, "#7a2e2e");
    } else {
      g.strokeStyle = C.ink; g.lineWidth = 2; g.lineCap = "round";
      g.beginPath(); g.arc(0, -16, 5, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke();
    }
    if (hat === "cap") {
      poly(g, [-28, -41, 0, -52, 28, -41, 0, -31]); fill(g, C.navy);
      g.strokeStyle = C.sand; g.lineWidth = 2; g.beginPath(); g.moveTo(0, -41); g.lineTo(20, -36); g.lineTo(20, -26); g.stroke();
    } else if (hat === "pagri") {
      ell(g, 0, -36, 22, 11); fill(g, C.orange);
      ell(g, 0, -40, 17, 7); fill(g, "#e98b3e");
      g.beginPath(); g.arc(0, -26, 19, Math.PI * 1.05, Math.PI * 1.95); g.lineWidth = 3; g.strokeStyle = "#e98b3e"; g.stroke();
    } else if (hat === "helmet") {
      g.beginPath(); g.arc(0, -29, 20, Math.PI, 0); g.closePath(); fill(g, C.sand);
      rr(g, -25, -31, 50, 6, 3); fill(g, "#d9ae45");
      g.fillStyle = "#d9ae45"; g.fillRect(-2, -48, 4, 17);
    }
    g.restore();
  }

  function building(g, roof, columns, label) {
    rr(g, -46, 30, 92, 8, 2); fill(g, "#b8c0cc");
    rr(g, -50, 36, 100, 8, 2); fill(g, C.grey);
    g.fillStyle = "#e8eef3"; g.fillRect(-42, -18, 84, 50);
    const step = 84 / columns;
    for (let i = 0; i < columns; i++) {
      const x = -42 + step * i + step * 0.22;
      g.fillStyle = C.white; g.fillRect(x, -14, step * 0.56, 44);
      g.fillStyle = "rgba(31,42,68,0.07)"; g.fillRect(x + step * 0.4, -14, step * 0.16, 44);
    }
    g.fillStyle = roof; g.fillRect(-47, -23, 94, 9);
    poly(g, [-52, -23, 0, -50, 52, -23]); fill(g, roof);
    g.fillStyle = C.white; font(g, 700, label.length > 1 ? 13 : 18);
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(label, 0, -32); g.textBaseline = "alphabetic";
  }

  const ICONS = {
    person: (g, o) => human(g, o, { shirt: C.teal }),
    woman: (g, o) => human(g, o, { shirt: C.coral, long: true }),
    student: (g, o) => human(g, o, { shirt: C.sky, hat: "cap" }),
    farmer: (g, o) => human(g, o, { shirt: C.green, skin: C.skin2, hat: "pagri" }),
    worker: (g, o) => human(g, o, { shirt: C.orange, skin: C.skin2, hat: "helmet" }),
    officer: (g, o) => human(g, o, { shirt: C.navy, tie: true }),
    family: (g, o) => {
      human(g, o, { shirt: C.teal, scale: 0.74, dx: -22, dy: 6 });
      human(g, { ...o, seed: o.seed + 2 }, { shirt: C.coral, long: true, scale: 0.68, dx: 22, dy: 10 });
      human(g, { ...o, seed: o.seed + 5, talk: 0 }, { shirt: C.sand, scale: 0.46, dx: 0, dy: 27 });
    },
    crowd: (g, o) => {
      human(g, { ...o, seed: o.seed + 1, talk: 0 }, { shirt: C.sky, scale: 0.6, dx: -28, dy: 2 });
      human(g, { ...o, seed: o.seed + 3, talk: 0 }, { shirt: C.orange, long: true, scale: 0.6, dx: 28, dy: 2 });
      human(g, o, { shirt: C.teal, skin: C.skin2, scale: 0.68, dx: 0, dy: 14 });
    },
    bank: (g) => building(g, C.teal, 4, "₹"),
    rbi: (g) => {
      g.beginPath(); g.arc(0, -50, 13, Math.PI, 0); g.closePath(); fill(g, C.sand);
      g.fillStyle = C.sand; g.fillRect(-1.5, -70, 3, 8);
      building(g, C.navy, 5, "RBI");
    },
    government: (g) => {
      rr(g, -50, 36, 100, 8, 2); fill(g, C.grey);
      g.fillStyle = "#f4ecdf"; g.fillRect(-46, -6, 92, 42);
      for (let i = 0; i < 9; i++) { g.fillStyle = "#e0cfb1"; g.fillRect(-42 + i * 10, -2, 4, 36); }
      g.fillStyle = "#f4ecdf"; g.fillRect(-26, -16, 52, 12);
      g.beginPath(); g.arc(0, -16, 25, Math.PI, 0); g.closePath(); fill(g, C.orange);
      g.fillStyle = C.ink; g.fillRect(-1, -62, 2, 22);
      g.fillStyle = "#ff9933"; g.fillRect(1, -62, 18, 4); g.fillStyle = C.white; g.fillRect(1, -58, 18, 4);
      g.fillStyle = "#138808"; g.fillRect(1, -54, 18, 4);
    },
    company: (g) => {
      g.fillStyle = "#9cc7dd"; g.fillRect(8, -18, 34, 62);
      g.fillStyle = C.sky; g.fillRect(-36, -46, 48, 90);
      g.fillStyle = "rgba(255,255,255,0.75)";
      for (let r = 0; r < 6; r++) for (let c = 0; c < 3; c++) g.fillRect(-30 + c * 14, -40 + r * 13, 9, 8);
      for (let r = 0; r < 4; r++) g.fillRect(18, -10 + r * 13, 16, 7);
      g.fillStyle = C.navy; g.fillRect(-18, 30, 12, 14);
    },
    factory: (g, o) => {
      for (let k = 0; k < 3; k++) {
        const p = ((o.t * 0.35) + k / 3) % 1;
        circ(g, 27 + p * 12, -52 - p * 34, 6 + p * 9); fill(g, `rgba(141,153,174,${(1 - p) * 0.55})`);
      }
      g.fillStyle = C.grey; g.fillRect(20, -50, 14, 50);
      g.fillStyle = "#e9a56a"; g.fillRect(-46, -4, 92, 46);
      for (let i = 0; i < 3; i++) { poly(g, [-46 + i * 22, -4, -46 + i * 22, -24, -24 + i * 22, -4]); fill(g, "#d4884a"); }
      g.fillStyle = "rgba(255,255,255,0.8)";
      for (let i = 0; i < 4; i++) g.fillRect(-38 + i * 20, 8, 12, 10);
      g.fillStyle = C.navy; g.fillRect(-8, 24, 16, 18);
    },
    shop: (g) => {
      g.fillStyle = C.paper; g.fillRect(-40, -20, 80, 62);
      for (let i = 0; i < 6; i++) {
        g.beginPath(); g.moveTo(-46 + i * 15.33, -34); g.lineTo(-46 + (i + 1) * 15.33, -34);
        g.lineTo(-46 + (i + 1) * 15.33, -16); g.arc(-46 + (i + 0.5) * 15.33, -16, 7.66, 0, Math.PI); g.closePath();
        fill(g, i % 2 ? C.white : C.coral);
      }
      rr(g, -30, 0, 34, 24, 3); fill(g, C.sky);
      g.fillStyle = C.navy; g.fillRect(12, 4, 18, 38);
      rr(g, -30, -48, 60, 14, 4); fill(g, C.sand);
    },
    house: (g) => {
      g.fillStyle = "#c9603f"; g.fillRect(18, -40, 10, 20);
      g.fillStyle = C.sand; g.fillRect(-34, -8, 68, 48);
      poly(g, [-46, -6, 0, -46, 46, -6]); fill(g, C.coral);
      g.fillStyle = C.navy; g.fillRect(-8, 14, 16, 26);
      rr(g, -28, 2, 14, 14, 2); fill(g, C.sky); rr(g, 14, 2, 14, 14, 2); fill(g, C.sky);
    },
    coins: (g) => {
      for (let i = 0; i < 4; i++) {
        const y = 30 - i * 11;
        ell(g, 0, y + 5, 30, 10); fill(g, C.goldDark);
        ell(g, 0, y, 30, 10); fill(g, C.gold);
      }
      ell(g, 0, -3, 20, 6); fill(g, "#ffd36b");
      g.fillStyle = C.goldDark; font(g, 700, 13); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("₹", 0, -2);
      g.textBaseline = "alphabetic";
    },
    cash: (g) => {
      const note = (rot, dx, dy) => {
        g.save(); g.translate(dx, dy); g.rotate(rot);
        rr(g, -42, -24, 84, 48, 6); fill(g, "#8cc5a0");
        rr(g, -36, -18, 72, 36, 4); g.strokeStyle = "#4f9a6c"; g.lineWidth = 2; g.stroke();
        circ(g, 0, 0, 12); fill(g, "#4f9a6c");
        g.fillStyle = C.white; font(g, 700, 15); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("₹", 0, 1);
        g.textBaseline = "alphabetic"; g.restore();
      };
      note(0.12, 4, -6); note(-0.1, -2, 6);
    },
    bond: (g) => {
      rr(g, -32, -44, 64, 88, 5); fill(g, C.paper);
      g.strokeStyle = "#d8cdb8"; g.lineWidth = 2; g.stroke();
      g.fillStyle = C.teal; g.fillRect(-32, -44, 64, 18);
      g.fillStyle = C.white; font(g, 700, 11); g.textAlign = "center"; g.fillText("BOND", 0, -31);
      g.fillStyle = "#cfc6b4"; for (let i = 0; i < 4; i++) g.fillRect(-22, -16 + i * 10, i === 3 ? 26 : 44, 4);
      poly(g, [8, 26, 4, 44, 12, 38, 18, 46, 20, 28]); fill(g, C.coral);
      circ(g, 14, 24, 10); fill(g, C.red);
    },
    document: (g) => {
      poly(g, [-30, -44, 16, -44, 30, -30, 30, 44, -30, 44]); fill(g, C.paper);
      g.strokeStyle = "#d8cdb8"; g.lineWidth = 2; g.stroke();
      poly(g, [16, -44, 16, -30, 30, -30]); fill(g, "#e8dfcd");
      g.fillStyle = "#b9c3d3"; for (let i = 0; i < 6; i++) g.fillRect(-20, -26 + i * 11, i === 5 ? 24 : 40, 4);
    },
    gold: (g) => {
      const bar = (x, y) => {
        poly(g, [x - 22, y + 12, x - 14, y - 6, x + 14, y - 6, x + 22, y + 12]); fill(g, C.gold);
        poly(g, [x - 14, y - 6, x - 10, y - 12, x + 10, y - 12, x + 14, y - 6]); fill(g, "#ffd36b");
      };
      bar(-22, 28); bar(22, 28); bar(0, 8);
    },
    card: (g) => {
      rr(g, -44, -28, 88, 56, 8); fill(g, C.navy);
      g.fillStyle = "#1b3440"; g.fillRect(-44, -14, 88, 10);
      rr(g, -32, 4, 18, 13, 3); fill(g, C.sand);
      g.fillStyle = "rgba(255,255,255,0.7)"; for (let i = 0; i < 3; i++) g.fillRect(2 + i * 12, 10, 8, 4);
    },
    phone: (g) => {
      rr(g, -25, -46, 50, 92, 10); fill(g, C.ink);
      rr(g, -20, -38, 40, 72, 5); fill(g, "#d7f0ec");
      circ(g, 0, -8, 13); fill(g, C.green);
      g.strokeStyle = C.white; g.lineWidth = 3.5; g.lineCap = "round"; g.lineJoin = "round";
      g.beginPath(); g.moveTo(-6, -8); g.lineTo(-1, -3); g.lineTo(7, -13); g.stroke();
      g.fillStyle = C.navy; font(g, 700, 12); g.textAlign = "center"; g.fillText("₹ Paid", 0, 20);
    },
    wallet: (g) => {
      rr(g, -42, -26, 84, 56, 9); fill(g, "#8a5a3b");
      rr(g, -42, -26, 84, 14, 7); fill(g, "#74492f");
      rr(g, 12, -8, 34, 24, 7); fill(g, "#a8714d");
      circ(g, 24, 4, 4); fill(g, C.sand);
    },
    piggybank: (g) => {
      g.fillStyle = "#e48aa0"; g.fillRect(-24, 22, 10, 16); g.fillRect(12, 22, 10, 16);
      ell(g, 0, 4, 38, 28); fill(g, C.pink);
      poly(g, [-16, -18, -8, -34, 0, -20]); fill(g, "#e48aa0");
      ell(g, 36, 6, 8, 11); fill(g, "#e48aa0");
      circ(g, 34, 2, 1.8); fill(g, "#a14e63"); circ(g, 38, 9, 1.8); fill(g, "#a14e63");
      circ(g, 18, -6, 3); fill(g, C.ink);
      rr(g, -8, -24, 18, 4, 2); fill(g, "#a14e63");
    },
    chart: (g) => {
      rr(g, -44, -40, 88, 80, 8); fill(g, C.white);
      g.strokeStyle = "#e3dccd"; g.lineWidth = 2; g.stroke();
      [[-32, 14], [-14, 26], [4, 38], [22, 52]].forEach(([x, h]) => { rr(g, x, 30 - h, 12, h, 2); fill(g, C.teal); });
      g.strokeStyle = C.coral; g.lineWidth = 4; g.lineCap = "round"; g.lineJoin = "round";
      g.beginPath(); g.moveTo(-34, 4); g.lineTo(-10, -6); g.lineTo(6, 0); g.lineTo(30, -26); g.stroke();
      arrowHead(g, 34, -30, -0.85, 12, C.coral);
    },
    thermometer: (g, o) => {
      const level = o.level == null ? 0.7 : o.level;
      rr(g, -10, -48, 20, 76, 10); fill(g, C.white);
      g.strokeStyle = "#cfd6e0"; g.lineWidth = 2.5; g.stroke();
      circ(g, 0, 32, 16); fill(g, C.red);
      const top = 26 - 66 * level;
      rr(g, -5, top, 10, 30 - top, 5); fill(g, C.red);
      g.fillStyle = "#cfd6e0"; for (let i = 0; i < 5; i++) g.fillRect(12, -38 + i * 13, 8, 2.5);
    },
    scale: (g, o) => {
      const tilt = Math.sin(o.t * 1.3 + o.seed) * 0.08;
      rr(g, -26, 34, 52, 8, 3); fill(g, C.navy);
      g.fillStyle = C.navy; g.fillRect(-3, -34, 6, 70);
      g.save(); g.translate(0, -32); g.rotate(tilt);
      g.fillStyle = C.navy; g.fillRect(-44, -3, 88, 6);
      for (const x of [-40, 40]) {
        g.save(); g.translate(x, 0); g.rotate(-tilt);
        g.strokeStyle = C.grey; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, 0); g.lineTo(-12, 30); g.moveTo(0, 0); g.lineTo(12, 30); g.stroke();
        g.beginPath(); g.arc(0, 30, 15, 0, Math.PI); g.closePath(); fill(g, C.sand);
        g.restore();
      }
      g.restore();
      circ(g, 0, -32, 5); fill(g, C.sand);
    },
    lock: (g) => {
      g.strokeStyle = C.grey; g.lineWidth = 9; g.beginPath(); g.arc(0, -12, 19, Math.PI, 0); g.stroke();
      rr(g, -30, -14, 60, 50, 9); fill(g, C.sand);
      circ(g, 0, 6, 7); fill(g, C.navy); g.fillStyle = C.navy; g.fillRect(-3, 6, 6, 16);
    },
    shield: (g) => {
      g.beginPath(); g.moveTo(0, -46); g.quadraticCurveTo(22, -34, 40, -34); g.quadraticCurveTo(42, 22, 0, 46);
      g.quadraticCurveTo(-42, 22, -40, -34); g.quadraticCurveTo(-22, -34, 0, -46); g.closePath(); fill(g, C.teal);
      g.strokeStyle = C.white; g.lineWidth = 7; g.lineCap = "round"; g.lineJoin = "round";
      g.beginPath(); g.moveTo(-14, 0); g.lineTo(-3, 12); g.lineTo(17, -12); g.stroke();
    },
    globe: (g, o) => {
      circ(g, 0, 0, 44); fill(g, C.sky);
      g.save(); circ(g, 0, 0, 44); g.clip();
      const off = (o.t * 10) % 120;
      for (const base of [-120, 0]) {
        const x = base + off;
        ell(g, x - 20, -14, 16, 12, 0.4); fill(g, C.mint);
        ell(g, x + 12, 14, 12, 18, -0.3); fill(g, C.mint);
        ell(g, x + 44, -20, 14, 9); fill(g, C.mint);
        ell(g, x + 60, 22, 10, 8); fill(g, C.mint);
      }
      g.restore();
      g.strokeStyle = "rgba(255,255,255,0.6)"; g.lineWidth = 1.5;
      ell(g, 0, 0, 18, 44); g.stroke(); g.beginPath(); g.moveTo(-44, 0); g.lineTo(44, 0); g.stroke();
    },
    ship: (g, o) => {
      [C.coral, C.sand, C.teal, C.sky].forEach((c, i) => { g.fillStyle = c; g.fillRect(-34 + i * 15, -6, 13, 14); });
      g.fillStyle = C.sand; g.fillRect(-19, -20, 13, 13); g.fillStyle = C.coral; g.fillRect(-4, -20, 13, 13);
      g.fillStyle = C.white; g.fillRect(28, -26, 14, 34);
      poly(g, [-48, 8, 48, 8, 36, 30, -40, 30]); fill(g, C.navy);
      g.strokeStyle = C.sky; g.lineWidth = 3; g.beginPath();
      for (let x = -50; x <= 50; x += 2) { const y = 38 + Math.sin(x * 0.2 + o.t * 3) * 2.5; x === -50 ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.stroke();
    },
    oil: (g) => {
      rr(g, -28, -40, 56, 80, 8); fill(g, C.ink);
      g.fillStyle = "#3a4766"; g.fillRect(-28, -20, 56, 6); g.fillRect(-28, 14, 56, 6);
      g.beginPath(); g.moveTo(0, -10); g.quadraticCurveTo(10, 4, 0, 8); g.quadraticCurveTo(-10, 4, 0, -10); fill(g, C.sand);
    },
    crop: (g) => {
      for (const [x, h, r] of [[-18, 70, -0.15], [0, 84, 0], [18, 70, 0.15]]) {
        g.save(); g.translate(x, 44); g.rotate(r);
        g.strokeStyle = C.green; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -h); g.stroke();
        for (let i = 0; i < 4; i++) {
          ell(g, -5, -h + 6 + i * 9, 4.5, 7, -0.5); fill(g, C.gold);
          ell(g, 5, -h + 6 + i * 9, 4.5, 7, 0.5); fill(g, C.gold);
        }
        ell(g, -9, -24, 12, 4, -0.6); fill(g, C.green);
        g.restore();
      }
    },
    clock: (g, o) => {
      circ(g, 0, 0, 44); fill(g, C.navy); circ(g, 0, 0, 37); fill(g, C.white);
      g.fillStyle = C.navy; for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; g.fillRect(Math.cos(a) * 30 - 2, Math.sin(a) * 30 - 2, 4, 4); }
      g.strokeStyle = C.ink; g.lineCap = "round";
      const a1 = o.t * 0.5, a2 = o.t * 3;
      g.lineWidth = 4; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.sin(a1) * 18, -Math.cos(a1) * 18); g.stroke();
      g.lineWidth = 3; g.strokeStyle = C.coral; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.sin(a2) * 27, -Math.cos(a2) * 27); g.stroke();
      circ(g, 0, 0, 4); fill(g, C.ink);
    },
    calendar: (g) => {
      rr(g, -40, -36, 80, 78, 8); fill(g, C.white);
      g.strokeStyle = "#e3dccd"; g.lineWidth = 2; g.stroke();
      rr(g, -40, -36, 80, 20, 8); fill(g, C.coral); g.fillStyle = C.coral; g.fillRect(-40, -24, 80, 8);
      g.fillStyle = C.navy; g.fillRect(-24, -44, 6, 14); g.fillRect(18, -44, 6, 14);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
        rr(g, -30 + c * 16, -8 + r * 15, 11, 10, 2); fill(g, r === 1 && c === 2 ? C.coral : "#e6e9ef");
      }
    },
    percent: (g) => {
      circ(g, 0, 0, 42); fill(g, C.coral);
      g.fillStyle = C.white; font(g, 800, 46); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("%", 0, 3);
      g.textBaseline = "alphabetic";
    },
    idea: (g, o) => {
      circ(g, 0, -8, 40 + Math.sin(o.t * 3) * 3); fill(g, "rgba(233,196,106,0.25)");
      circ(g, 0, -10, 27); fill(g, C.sand);
      rr(g, -12, 14, 24, 8, 2); fill(g, C.grey); rr(g, -10, 24, 20, 8, 3); fill(g, "#6f7a8c");
      g.strokeStyle = C.orange; g.lineWidth = 3; g.beginPath(); g.moveTo(-7, 12); g.lineTo(-7, -6); g.lineTo(0, 2); g.lineTo(7, -6); g.lineTo(7, 12); g.stroke();
    },
    warning: (g) => {
      g.lineJoin = "round"; g.lineWidth = 10; g.strokeStyle = C.sand;
      poly(g, [0, -40, 42, 34, -42, 34]); g.stroke(); fill(g, C.sand);
      g.fillStyle = C.ink; rr(g, -4, -16, 8, 30, 4); g.fill(); circ(g, 0, 24, 5); g.fill();
    },
    check: (g) => {
      circ(g, 0, 0, 40); fill(g, C.green);
      g.strokeStyle = C.white; g.lineWidth = 9; g.lineCap = "round"; g.lineJoin = "round";
      g.beginPath(); g.moveTo(-17, 1); g.lineTo(-5, 14); g.lineTo(19, -12); g.stroke();
    },
    cross: (g) => {
      circ(g, 0, 0, 40); fill(g, C.red);
      g.strokeStyle = C.white; g.lineWidth = 9; g.lineCap = "round";
      g.beginPath(); g.moveTo(-14, -14); g.lineTo(14, 14); g.moveTo(14, -14); g.lineTo(-14, 14); g.stroke();
    },
    target: (g) => {
      circ(g, 0, 0, 42); fill(g, C.coral); circ(g, 0, 0, 31); fill(g, C.white);
      circ(g, 0, 0, 20); fill(g, C.coral); circ(g, 0, 0, 9); fill(g, C.white);
      g.strokeStyle = C.navy; g.lineWidth = 4; g.beginPath(); g.moveTo(0, 0); g.lineTo(38, -38); g.stroke();
      poly(g, [34, -42, 48, -46, 44, -32]); fill(g, C.navy);
    },
    box: (g) => {
      rr(g, -38, -26, 76, 62, 4); fill(g, "#d4a373");
      poly(g, [-38, -26, -28, -40, 28, -40, 38, -26]); fill(g, "#e0b788");
      g.fillStyle = C.sand; g.fillRect(-7, -40, 14, 76);
    },
    tax: (g) => {
      ICONS.document(g);
      circ(g, 12, 22, 16); fill(g, C.coral);
      g.fillStyle = C.white; font(g, 800, 16); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("%", 12, 23);
      g.textBaseline = "alphabetic";
    },
  };

  /* Claude and people write all sorts of names; map them onto the library. */
  const SYNONYMS = {
    man: "person", citizen: "person", customer: "person", borrower: "person", depositor: "person", investor: "person",
    consumer: "person", individual: "person", lady: "woman", girl: "woman", aspirant: "student", banker: "officer",
    manager: "officer", official: "officer", minister: "officer", employee: "worker", labour: "worker", labor: "worker",
    household: "family", households: "family", people: "crowd", public: "crowd", society: "crowd",
    "central bank": "rbi", reserve: "rbi", "commercial bank": "bank", banks: "bank", nbfc: "bank", lender: "bank",
    govt: "government", centre: "government", state: "government", parliament: "government", ministry: "government",
    business: "company", firm: "company", corporate: "company", corporation: "company", msme: "factory", industry: "factory",
    market: "shop", trader: "shop", retailer: "shop", home: "house", money: "cash", notes: "cash", note: "cash",
    currency: "cash", loan: "cash", credit: "cash", funds: "cash", rupee: "coins", coin: "coins", liquidity: "coins",
    deposit: "piggybank", savings: "piggybank", saving: "piggybank", securities: "bond", "g-sec": "bond", gsec: "bond",
    "g-secs": "bond", tbill: "bond", "t-bill": "bond", bonds: "bond", collateral: "bond", paper: "document",
    report: "document", rule: "document", rules: "document", policy: "document", law: "scale", balance: "scale",
    regulation: "scale", inflation: "thermometer", price: "thermometer", prices: "thermometer", growth: "chart",
    gdp: "chart", graph: "chart", trend: "chart", rate: "percent", interest: "percent", repo: "percent",
    upi: "phone", digital: "phone", mobile: "phone", payment: "phone", debit: "card", "credit card": "card",
    goods: "box", product: "box", products: "box", export: "ship", import: "ship", trade: "ship", world: "globe",
    global: "globe", foreign: "globe", agriculture: "crop", farm: "crop", crops: "crop", security: "shield",
    safety: "shield", insurance: "shield", safe: "lock", reserves: "gold", forex: "gold", time: "clock",
    date: "calendar", year: "calendar", goal: "target", bulb: "idea", alert: "warning", risk: "warning",
    yes: "check", correct: "check", no: "cross", wrong: "cross", fuel: "oil", petrol: "oil", gst: "tax", taxes: "tax",
  };
  function iconName(raw) {
    const n = String(raw || "").toLowerCase().replace(/[^a-z\- ]/g, "").trim();
    if (ICONS[n]) return n;
    if (SYNONYMS[n]) return SYNONYMS[n];
    for (const w of n.split(/[\s-]+/)) { if (ICONS[w]) return w; if (SYNONYMS[w]) return SYNONYMS[w]; }
    return "idea";
  }

  function drawIcon(g, name, x, y, size, o = {}) {
    const fn = ICONS[name] || ICONS[iconName(name)];
    g.save(); g.translate(x, y); g.scale(size / 100, size / 100);
    if (o.shadow !== false) { ell(g, 0, 56, 38, 7); fill(g, "rgba(31,42,68,0.10)"); }
    fn(g, { t: o.t || 0, talk: o.talk || 0, seed: o.seed || 0, level: o.level });
    g.restore();
  }

  // ------------------------------------------------------------------ scene pieces
  function heading(g, s, lt, W) {
    if (!s.heading) return 110;
    const k = easeOut(prog(lt, 0.05, 0.55));
    const f = fit(g, s.heading, 700, 40, W - 170, 1, 24);
    fade(g, k);
    drawLines(g, f, 80, 76 + (1 - k) * 12, C.ink, "left", 1.2, 700);
    const w = Math.min(g.measureText(f.lines[0] || "").width, 260);
    rr(g, 80, 92, w * easeOut(prog(lt, 0.3, 0.6)), 7, 3.5); fill(g, C.sand);
    fade(g, 1);
    return 128;
  }
  /* A pop-in transform around (x, y): returns false while hidden. */
  function popAt(g, lt, t0, x, y, dur = 0.5) {
    const k = prog(lt, t0, dur);
    if (k <= 0) return false;
    const sc = 0.5 + 0.5 * easeBack(k);
    g.save(); fade(g, Math.min(1, k * 2.5));
    g.translate(x, y); g.scale(sc, sc); g.translate(-x, -y);
    return true;
  }
  const popEnd = (g) => { g.restore(); fade(g, 1); };
  function bubble(g, text, x, y, k, maxW = 300) {
    const f = fit(g, text, 600, 21, maxW - 30, 3, 15);
    const w = Math.min(maxW, Math.max(...f.lines.map((l) => g.measureText(l).width)) + 32);
    const h = f.lines.length * f.size * 1.3 + 20;
    const sc = 0.6 + 0.4 * easeBack(k);
    g.save(); fade(g, Math.min(1, k * 3)); g.translate(x, y); g.scale(sc, sc);
    rr(g, -w / 2 + 2, -h - 14 + 4, w, h, 16); fill(g, "rgba(31,42,68,0.10)");
    rr(g, -w / 2, -h - 14, w, h, 16); fill(g, C.white);
    poly(g, [-10, -15, 10, -15, -4, 0]); fill(g, C.white);
    drawLines(g, f, 0, -h - 14 + 10 + f.size * 0.95, C.ink, "center", 1.3, 600);
    g.restore(); fade(g, 1);
  }
  function badge(g, up, x, y, lt, k) {
    const bob = k >= 1 ? -Math.abs(Math.sin(lt * 4)) * 5 : 0;
    const sc = easeBack(k);
    g.save(); g.translate(x, y + bob); g.scale(sc, sc);
    circ(g, 0, 0, 21); fill(g, up ? C.teal : C.coral);
    g.rotate(up ? 0 : Math.PI);
    g.strokeStyle = C.white; g.lineWidth = 4.5; g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo(0, 10); g.lineTo(0, -9); g.moveTo(-8, -1); g.lineTo(0, -10); g.lineTo(8, -1); g.stroke();
    g.restore();
  }
  const quad = (a, c, b, k) => [(1 - k) * (1 - k) * a[0] + 2 * (1 - k) * k * c[0] + k * k * b[0],
    (1 - k) * (1 - k) * a[1] + 2 * (1 - k) * k * c[1] + k * k * b[1]];
  function cells(line, n) { const p = String(line).split("|").map((x) => x.trim()); while (p.length < n) p.push(""); return p.slice(0, n); }
  function castOf(text) {
    return String(text || "").split("|").map((p) => p.trim()).filter(Boolean).slice(0, 4).map((p) => {
      const at = p.indexOf(":");
      return at > 0 ? { icon: iconName(p.slice(0, at)), label: p.slice(at + 1).trim() } : { icon: iconName(p), label: p };
    });
  }
  function actOf(line, n) {
    let m = line.match(/^\s*(\d)\s*(?:->|>|→)\s*(\d)\s*:\s*([^:]+?)\s*(?::\s*(.*))?$/);
    const ok = (i) => i >= 0 && i < n;
    if (m && ok(+m[1] - 1) && ok(+m[2] - 1) && m[1] !== m[2]) return { kind: "send", a: +m[1] - 1, b: +m[2] - 1, thing: iconName(m[3]), label: (m[4] || "").trim() };
    m = line.match(/^\s*(\d)\s*(?:says?|asks?)\s*:\s*(.+)$/i);
    if (m && ok(+m[1] - 1)) return { kind: "say", a: +m[1] - 1, text: m[2].trim() };
    m = line.match(/^\s*(\d)\s*(up|down|rises?|falls?)\b\s*:?\s*(.*)$/i);
    if (m && ok(+m[1] - 1)) return { kind: /up|rise/i.test(m[2]) ? "up" : "down", a: +m[1] - 1, text: m[3].trim() };
    return null;
  }

  // ------------------------------------------------------------------ scenes
  function sceneTitle(g, s, lt, d, L) {
    const { W } = L;
    const icons = (s.items || []).map(iconName).slice(0, 3);
    if (!icons.length) icons.push("idea");
    const n = icons.length, cy = 238;
    icons.forEach((ic, j) => {
      const x = W / 2 + (j - (n - 1) / 2) * 190;
      if (!popAt(g, lt, 0.2 + j * 0.25, x, cy)) return;
      circ(g, x, cy + 4, 82); fill(g, ["rgba(142,202,230,0.35)", "rgba(233,196,106,0.35)", "rgba(42,157,143,0.22)"][j % 3]);
      drawIcon(g, ic, x, cy + Math.sin(lt * 2 + j) * 4, 130, { t: lt, seed: j });
      popEnd(g);
    });
    const k = easeOut(prog(lt, 0.6, 0.7));
    const f = fit(g, s.heading, 800, 58, W - 200, 2, 30);
    fade(g, k); drawLines(g, f, W / 2, 400 + (1 - k) * 16, C.ink, "center", 1.15, 800);
    const below = 400 + (f.lines.length - 1) * f.size * 1.15;
    if (s.text) {
      const t = fit(g, s.text, 500, 26, W - 300, 2, 18);
      fade(g, easeOut(prog(lt, 1.0, 0.7))); drawLines(g, t, W / 2, below + 48, C.sub, "center", 1.3, 500);
    }
    fade(g, 1);
  }

  function sceneStory(g, s, lt, d, L) {
    const { W, bottom } = L;
    const top = heading(g, s, lt, W);
    const cast = castOf(s.text);
    if (cast.length < 2) return scenePoints(g, s, lt, d, L);
    const n = cast.length, acts = (s.items || []).map((l) => actOf(l, n)).filter(Boolean);
    const size = n >= 4 ? 118 : n === 3 ? 138 : 150;
    const cy = top + (bottom - top) * 0.5;
    const xs = cast.map((_, j) => W * lerp(0.17, 0.83, j / (n - 1)));
    const appear = cast.map((_, j) => 0.4 + j * 0.25);
    const first = 0.4 + n * 0.25 + 0.4;
    const last = Math.max(first, d * 0.78 - 1.6);
    const at = acts.map((_, i) => (acts.length > 1 ? first + i * (last - first) / (acts.length - 1) : first));
    const bump = cast.map(() => 0), talk = cast.map(() => 0), sayIdx = cast.map(() => -1), dir = cast.map(() => null);
    acts.forEach((a, i) => {
      if (lt < at[i]) return;
      if (a.kind === "send") { const k = prog(lt, at[i] + 1.35, 0.4); if (k > 0 && k < 1) bump[a.b] = Math.max(bump[a.b], Math.sin(k * Math.PI)); }
      if (a.kind === "say") { sayIdx[a.a] = i; if (lt < at[i] + 2.4) talk[a.a] = 1; }
      if (a.kind === "up" || a.kind === "down") dir[a.a] = i;
    });

    // flows first (behind the characters)
    acts.forEach((a, i) => {
      if (a.kind !== "send" || lt < at[i]) return;
      const upper = a.a < a.b, sgn = Math.sign(xs[a.b] - xs[a.a]);
      const A = [xs[a.a] + sgn * size * 0.42, cy + (upper ? -size * 0.12 : size * 0.22)];
      const B = [xs[a.b] - sgn * size * 0.42, A[1]];
      const Cp = [(A[0] + B[0]) / 2, upper ? cy - size * 1.4 : cy + size * 1.35];
      const lead = easeInOut(prog(lt, at[i], 1.35));
      // A later flow along the same path takes over: this one fades back.
      const next = acts.findIndex((b, j) => j > i && b.kind === "send" && b.a === a.a && b.b === a.b);
      const dim = next < 0 ? 1 : 1 - 0.8 * prog(lt, at[next], 0.5);
      g.save(); fade(g, 0.55 * dim);
      g.strokeStyle = upper ? C.teal : C.coral; g.lineWidth = 3; g.setLineDash([9, 9]); g.lineDashOffset = -lt * 24;
      g.beginPath();
      for (let k = 0; k <= 40; k++) { const p = quad(A, Cp, B, lead * k / 40); k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); }
      g.stroke(); g.setLineDash([]);
      if (lead >= 1) { const p = quad(A, Cp, B, 1), q = quad(A, Cp, B, 0.96); arrowHead(g, p[0], p[1], Math.atan2(p[1] - q[1], p[0] - q[0]), 16, upper ? C.teal : C.coral); }
      g.restore(); fade(g, 1);
      const count = ["coins", "cash", "gold", "box"].includes(a.thing) ? 3 : 1;
      for (let c = count - 1; c >= 0; c--) {
        const k = easeInOut(prog(lt, at[i] + c * 0.22, 1.35));
        if (k <= 0 || k >= 1) continue;
        const p = quad(A, Cp, B, k);
        g.save(); g.translate(p[0], p[1]); g.rotate(Math.sin(k * Math.PI * 2) * 0.15);
        drawIcon(g, a.thing, 0, 0, 74, { shadow: false, t: lt });
        g.restore();
      }
      if (a.label) {
        const p = quad(A, Cp, B, 0.5);
        const y = p[1] + (upper ? -30 : 30);
        if (dim > 0.3 && popAt(g, lt, at[i] + 0.3, p[0], y, 0.4)) { fade(g, dim); pill(g, a.label, p[0], y, 19, upper ? "#d8efe9" : "#fbe0d7", C.ink, 600); popEnd(g); }
      }
    });

    // the characters
    cast.forEach((c, j) => {
      if (!popAt(g, lt, appear[j], xs[j], cy)) return;
      const bob = Math.sin(lt * 2.2 + j * 1.7) * 3;
      const sc = 1 + bump[j] * 0.1;
      g.save(); g.translate(xs[j], cy + size * 0.5); g.scale(sc, 2 - sc); g.translate(-xs[j], -(cy + size * 0.5));
      drawIcon(g, c.icon, xs[j], cy + bob, size, { t: lt, seed: j * 3.1, talk: talk[j] });
      g.restore();
      pill(g, c.label, xs[j], cy + size * 0.5 + 30, 21, C.navy, C.white, 600);
      popEnd(g);
    });

    // badges, then speech bubbles on top
    cast.forEach((c, j) => {
      const i = dir[j];
      if (i == null) return;
      const a = acts[i], k = prog(lt, at[i], 0.45);
      badge(g, a.kind === "up", xs[j] + size * 0.4, cy - size * 0.42, lt, k);
      if (a.text && popAt(g, lt, at[i] + 0.15, xs[j], cy + size * 0.5 + 72, 0.4)) {
        pill(g, (a.kind === "up" ? "▲ " : "▼ ") + a.text, xs[j], cy + size * 0.5 + 72, 19, a.kind === "up" ? "#d8efe9" : "#fbe0d7", a.kind === "up" ? "#1d6f65" : "#b4452c", 700);
        popEnd(g);
      }
    });
    cast.forEach((c, j) => {
      const i = sayIdx[j];
      if (i < 0) return;
      bubble(g, acts[i].text, xs[j], cy - size * 0.55, prog(lt, at[i], 0.45), n >= 4 ? 250 : 300);
    });
  }

  function sceneChain(g, s, lt, d, L) {
    const { W, bottom } = L;
    const top = heading(g, s, lt, W);
    const nodes = (s.items || []).slice(0, 5).map((l) => { const [ic, label, dirn] = cells(l, 3); return { icon: iconName(ic), label: label || ic, dir: dirn.toLowerCase() }; });
    const n = nodes.length;
    if (!n) return;
    const gap = 56, cardW = Math.min(205, (W - 150 - gap * (n - 1)) / n), cardH = 200;
    const x0 = (W - (n * cardW + (n - 1) * gap)) / 2;
    const y0 = top + (bottom - top - cardH - (s.text ? 50 : 0)) / 2 + 6;
    const slot = Math.max(0.7, (d * 0.72 - 0.6) / n);
    const at = nodes.map((_, i) => 0.6 + i * slot);
    // arrows with a pulse running along them
    for (let i = 0; i < n - 1; i++) {
      const k = easeOut(prog(lt, at[i + 1] - 0.4, 0.4));
      if (k <= 0) continue;
      const ax = x0 + (i + 1) * cardW + i * gap + 8, bx = ax + gap - 16, y = y0 + cardH / 2;
      g.strokeStyle = C.navy; g.lineWidth = 4; g.lineCap = "round";
      g.beginPath(); g.moveTo(ax, y); g.lineTo(lerp(ax, bx - 6, k), y); g.stroke();
      if (k >= 1) arrowHead(g, bx + 4, y, 0, 15, C.navy);
    }
    if (lt > at[n - 1] + 0.6 && n > 1) {
      const span = (lt - at[n - 1] - 0.6) * 0.9 % 1;
      const total = n * cardW + (n - 1) * gap;
      const x = x0 + span * total;
      circ(g, x, y0 + cardH / 2, 7); fill(g, "rgba(231,111,81,0.85)");
    }
    nodes.forEach((nd, i) => {
      const x = x0 + i * (cardW + gap), cx = x + cardW / 2;
      if (!popAt(g, lt, at[i], cx, y0 + cardH / 2)) return;
      shadowCard(g, x, y0, cardW, cardH, 18);
      drawIcon(g, nd.icon, cx, y0 + 72 + Math.sin(lt * 2 + i) * 2.5, 88, { t: lt, seed: i, shadow: false });
      const f = fit(g, nd.label, 700, 22, cardW - 24, 2, 15);
      drawLines(g, f, cx, y0 + 150, C.ink, "center", 1.2, 700);
      if (nd.dir === "up" || nd.dir === "down") badge(g, nd.dir === "up", x + cardW - 10, y0 + 10, lt, prog(lt, at[i] + 0.3, 0.45));
      popEnd(g);
    });
    if (s.text) {
      const f = fit(g, s.text, 500, 24, W - 240, 2, 16);
      fade(g, easeOut(prog(lt, at[n - 1] + 0.5, 0.6)));
      drawLines(g, f, W / 2, y0 + cardH + 52, C.sub, "center", 1.3, 500);
      fade(g, 1);
    }
  }

  function sceneChart(g, s, lt, d, L) {
    const { W, bottom } = L;
    const top = heading(g, s, lt, W);
    const pts = (s.items || []).map((l) => {
      const m = String(l).match(/^(.*?)[:=]\s*(-?[\d,]*\.?\d+)\s*$/);
      return m ? { label: m[1].trim(), v: parseFloat(m[2].replace(/,/g, "")) } : null;
    }).filter(Boolean).slice(0, 8);
    if (pts.length < 2) return scenePoints(g, s, lt, d, L);
    const unit = s.value || "";
    let y1 = top + 14;
    if (s.text) {
      const f = fit(g, s.text, 500, 23, W - 200, 1, 16);
      fade(g, easeOut(prog(lt, 0.4, 0.5))); drawLines(g, f, 80, top + 14, C.sub, "left", 1.2, 500); fade(g, 1);
      y1 = top + 40;
    }
    const x0 = 140, x1 = W - 140, yb = bottom - 40, yt = y1 + 40;
    const hi = Math.max(...pts.map((p) => p.v)), lo = Math.min(0, ...pts.map((p) => p.v));
    const yOf = (v) => yb - (v - lo) / ((hi - lo) * 1.12 || 1) * (yb - yt);
    const fmt = (v, ref) => { const dec = (String(ref).split(".")[1] || "").length; return v.toFixed(Math.min(2, dec)) + (unit.length <= 2 ? unit : ""); };
    fade(g, easeOut(prog(lt, 0.3, 0.4)));
    g.strokeStyle = "#d9d2c3"; g.lineWidth = 2; g.beginPath(); g.moveTo(x0 - 20, yb); g.lineTo(x1 + 20, yb); g.stroke();
    if (unit.length > 2) { font(g, 600, 17); g.fillStyle = C.sub; g.textAlign = "left"; g.fillText(unit, x0 - 20, yt - 14); }
    fade(g, 1);
    const n = pts.length;
    const xs = pts.map((_, i) => x0 + (n === 1 ? 0.5 : i / (n - 1)) * (x1 - x0));
    font(g, 600, n > 6 ? 16 : 19); g.fillStyle = C.sub; g.textAlign = "center";
    pts.forEach((p, i) => { fade(g, easeOut(prog(lt, 0.4 + i * 0.05, 0.4))); g.fillText(p.label, xs[i], yb + 30); });
    fade(g, 1);
    const colors = [C.teal, C.sky, C.sand, C.orange, C.coral];
    if (n <= 4) {
      const bw = Math.min(130, (x1 - x0) / n * 0.55);
      pts.forEach((p, i) => {
        const k = easeBack(prog(lt, 0.8 + i * 0.6, 0.8));
        if (k <= 0) return;
        const h = (yb - yOf(p.v)) * k;
        rr(g, xs[i] - bw / 2, yb - h, bw, h, 10); fill(g, i === n - 1 ? C.coral : colors[i % colors.length]);
        g.fillStyle = C.white; g.fillRect(xs[i] - bw / 2, yb - 2, bw, 2);
        font(g, 800, 30); g.fillStyle = C.ink; g.textAlign = "center";
        g.fillText(fmt(p.v * clamp(k), p.v), xs[i], yb - h - 14);
      });
    } else {
      const draw = easeInOut(prog(lt, 0.9, Math.min(4.5, d * 0.5)));
      const upto = draw * (n - 1);
      const P = pts.map((p, i) => [xs[i], yOf(p.v)]);
      const head = (() => { const i = Math.min(n - 2, Math.floor(upto)), f = upto - i; return [lerp(P[i][0], P[i + 1][0], f), lerp(P[i][1], P[i + 1][1], f)]; })();
      const grad = g.createLinearGradient(0, yt, 0, yb); grad.addColorStop(0, "rgba(42,157,143,0.28)"); grad.addColorStop(1, "rgba(42,157,143,0)");
      g.beginPath(); g.moveTo(P[0][0], yb);
      for (let i = 0; i <= Math.floor(upto); i++) g.lineTo(P[i][0], P[i][1]);
      g.lineTo(head[0], head[1]); g.lineTo(head[0], yb); g.closePath(); g.fillStyle = grad; g.fill();
      g.strokeStyle = C.teal; g.lineWidth = 5; g.lineJoin = "round"; g.lineCap = "round";
      g.beginPath(); g.moveTo(P[0][0], P[0][1]);
      for (let i = 1; i <= Math.floor(upto); i++) g.lineTo(P[i][0], P[i][1]);
      g.lineTo(head[0], head[1]); g.stroke();
      pts.forEach((p, i) => {
        if (i > upto + 0.001) return;
        const k = easeBack(clamp((upto - i) * 3 + (draw >= 1 ? 1 : 0)));
        circ(g, P[i][0], P[i][1], 7 * Math.max(0.3, k)); fill(g, i === n - 1 ? C.coral : C.teal);
        circ(g, P[i][0], P[i][1], 3); fill(g, C.white);
        font(g, 700, 19); g.fillStyle = C.ink; g.textAlign = "center";
        fade(g, k); g.fillText(fmt(p.v, p.v), P[i][0], P[i][1] - 18); fade(g, 1);
      });
      if (draw < 1) { circ(g, head[0], head[1], 11 + Math.sin(lt * 10) * 2); fill(g, "rgba(231,111,81,0.35)"); circ(g, head[0], head[1], 7); fill(g, C.coral); }
    }
  }

  function sceneCompare(g, s, lt, d, L) {
    const { W, bottom } = L;
    const top = heading(g, s, lt, W);
    const sides = castOf(s.text);
    while (sides.length < 2) sides.push({ icon: "idea", label: "" });
    const rows = (s.items || []).slice(0, 4).map((l) => cells(l, 3));
    const xl = W * 0.27, xr = W * 0.73, iy = top + 52;
    [[xl, sides[0]], [xr, sides[1]]].forEach(([x, sd], j) => {
      if (!popAt(g, lt, 0.4 + j * 0.3, x, iy)) return;
      drawIcon(g, sd.icon, x, iy + Math.sin(lt * 2 + j) * 3, 84, { t: lt, seed: j });
      pill(g, sd.label, x, iy + 72, 22, j ? C.coral : C.teal, C.white, 700);
      popEnd(g);
    });
    const vk = prog(lt, 0.9, 0.5);
    if (vk > 0) {
      g.save(); g.translate(W / 2, iy + 20); g.rotate((1 - easeOut(vk)) * -2); g.scale(easeBack(vk), easeBack(vk));
      circ(g, 0, 0, 28); fill(g, C.navy);
      font(g, 800, 20); g.fillStyle = C.white; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("VS", 0, 1); g.textBaseline = "alphabetic";
      g.restore();
    }
    const ry = iy + 118, rh = Math.min(70, (bottom - ry) / Math.max(1, rows.length));
    const slot = Math.max(0.8, (d * 0.72 - 1.4) / Math.max(1, rows.length));
    rows.forEach(([aspect, l, r], i) => {
      const t0 = 1.4 + i * slot, k = easeOut(prog(lt, t0, 0.55));
      if (k <= 0) return;
      const y = ry + i * rh + rh / 2, cw = W * 0.3, ch = rh - 14;
      fade(g, k);
      g.save(); g.translate(-(1 - k) * 70, 0);
      shadowCard(g, W * 0.1, y - ch / 2, cw, ch, 14);
      const fl = fit(g, l, 600, 21, cw - 30, 2, 14); drawLines(g, fl, W * 0.1 + cw / 2, y + fl.size * 0.35 - (fl.lines.length - 1) * fl.size * 0.6, C.ink, "center", 1.2, 600);
      g.restore(); g.save(); g.translate((1 - k) * 70, 0);
      shadowCard(g, W * 0.9 - cw, y - ch / 2, cw, ch, 14);
      const fr = fit(g, r, 600, 21, cw - 30, 2, 14); drawLines(g, fr, W * 0.9 - cw / 2, y + fr.size * 0.35 - (fr.lines.length - 1) * fr.size * 0.6, C.ink, "center", 1.2, 600);
      g.restore();
      const fa = fit(g, aspect, 700, 18, W * 0.17, 1, 12);
      pill(g, fa.lines[0] || "", W / 2, y, fa.size, C.sand, C.ink, 700);
      fade(g, 1);
    });
  }

  function sceneStat(g, s, lt, d, L) {
    const { W, bottom } = L;
    const top = heading(g, s, lt, W);
    const items = s.items || [];
    const first = String(items[0] || "").trim().toLowerCase();
    const isIcon = !!(ICONS[first] || SYNONYMS[first]);
    const icon = isIcon ? iconName(first) : "idea";
    const notes = items.slice(isIcon ? 1 : 0, 3);
    const cy = top + (bottom - top) * 0.48, ix = W * 0.25;
    if (popAt(g, lt, 0.4, ix, cy)) {
      const ring = (lt * 0.6) % 1;
      circ(g, ix, cy, 120 + ring * 40); fill(g, `rgba(233,196,106,${0.25 * (1 - ring)})`);
      circ(g, ix, cy, 118); fill(g, "rgba(233,196,106,0.3)");
      drawIcon(g, icon, ix, cy + Math.sin(lt * 2) * 4, 160, { t: lt, shadow: false });
      popEnd(g);
    }
    const tx = W * 0.45, maxW = W * 0.5;
    const k = prog(lt, 0.9, 1.4);
    if (k > 0) {
      const m = String(s.value).match(/^([^\d-]*)(-?[\d,]*\.?\d+)(.*)$/);
      let shown = s.value;
      if (m) {
        const num = parseFloat(m[2].replace(/,/g, "")), dec = (m[2].split(".")[1] || "").length;
        const v = num * easeOut(k);
        shown = m[1] + (m[2].includes(",") ? Math.round(v).toLocaleString("en-IN") : v.toFixed(dec)) + m[3];
      }
      const f = fit(g, s.value, 800, 100, maxW, 1, 40);
      fade(g, Math.min(1, k * 3));
      font(g, 800, f.size); g.fillStyle = C.coral; g.textAlign = "left"; g.fillText(shown, tx, cy - 20);
      fade(g, 1);
    }
    if (s.text) {
      const f = fit(g, s.text, 500, 27, maxW, 3, 17);
      fade(g, easeOut(prog(lt, 1.6, 0.6))); drawLines(g, f, tx, cy + 28, C.ink, "left", 1.3, 500); fade(g, 1);
      let y = cy + 28 + f.lines.length * f.size * 1.3 + 14;
      notes.forEach((nt, i) => {
        if (popAt(g, lt, 2.4 + i * 0.5, tx + 120, y)) {
          const fn = fit(g, nt, 600, 19, maxW - 40, 1, 13);
          pill(g, fn.lines[0], tx, y, fn.size, "#d8efe9", "#1d6f65", 600, "left"); popEnd(g);
        }
        y += 46;
      });
    }
  }

  function rows(g, s, lt, d, L, top, list, opts) {
    const { W } = L;
    const n = list.length;
    if (!n) return top;
    const avail = opts.bottom - top;
    const rh = Math.min(84, avail / n);
    const slot = Math.max(0.7, (d * 0.7 - 0.8) / n);
    list.forEach((it, i) => {
      const t0 = 0.8 + i * slot, k = easeOut(prog(lt, t0, 0.5));
      if (k <= 0) return;
      const y = top + i * rh + rh / 2;
      fade(g, k);
      g.save(); g.translate(-(1 - k) * 60, 0);
      shadowCard(g, 80, y - rh / 2 + 6, W - 160, rh - 12, 16);
      opts.mark(it, i, 80 + 46, y, prog(lt, t0 + 0.15, 0.5));
      const f = fit(g, it.text, 600, 25, W - 160 - 130, 2, 15);
      drawLines(g, f, 80 + 96, y + f.size * 0.36 - (f.lines.length - 1) * f.size * 0.62, C.ink, "left", 1.24, 600);
      g.restore(); fade(g, 1);
    });
    return top + n * rh;
  }

  function scenePoints(g, s, lt, d, L) {
    const top = heading(g, s, lt, L.W);
    const list = (s.items || []).slice(0, 5).map((l) => {
      const at = l.indexOf("|");
      return at >= 0 ? { icon: iconName(l.slice(0, at)), text: l.slice(at + 1).trim() } : { icon: "idea", text: l };
    });
    if (!list.length && s.text) list.push({ icon: "idea", text: s.text });
    rows(g, s, lt, d, L, top + 6, list, {
      bottom: L.bottom,
      mark: (it, i, x, y, k) => {
        g.save(); g.translate(x, y); g.scale(easeBack(k), easeBack(k));
        circ(g, 0, 0, 30); fill(g, ["#d8efe9", "#fdf0cf", "#fbe0d7", "#dcecf6"][i % 4]);
        drawIcon(g, it.icon, 0, 0, 42, { t: lt, seed: i, shadow: false });
        g.restore();
      },
    });
  }

  function sceneRecap(g, s, lt, d, L) {
    const top = heading(g, s, lt, L.W);
    const tipH = s.text ? 78 : 0;
    const list = (s.items || []).slice(0, 5).map((t) => ({ text: t.replace(/^[^|]*\|\s*/, "") }));
    rows(g, s, lt, d, L, top + 4, list, {
      bottom: L.bottom - tipH - 12,
      mark: (it, i, x, y, k) => {
        if (k <= 0) return;
        circ(g, x, y, 22 * easeBack(k)); fill(g, C.green);
        g.strokeStyle = C.white; g.lineWidth = 5; g.lineCap = "round"; g.lineJoin = "round";
        const p = clamp(k * 1.6 - 0.4);
        if (p > 0) {
          g.beginPath(); g.moveTo(x - 10, y);
          if (p < 0.4) g.lineTo(x - 10 + 7 * p / 0.4, y + 8 * p / 0.4);
          else { g.lineTo(x - 3, y + 8); g.lineTo(x - 3 + 14 * (p - 0.4) / 0.6, y + 8 - 17 * (p - 0.4) / 0.6); }
          g.stroke();
        }
      },
    });
    if (s.text) {
      const n = Math.max(1, list.length), slot = Math.max(0.7, (d * 0.7 - 0.8) / n);
      const t0 = 0.8 + n * slot, y = L.bottom - tipH;
      if (popAt(g, lt, t0, L.W / 2, y + tipH / 2)) {
        rr(g, 80, y, L.W - 160, tipH - 6, 16); fill(g, "#fdf0cf");
        g.strokeStyle = C.sand; g.lineWidth = 2.5; g.stroke();
        drawIcon(g, "idea", 124, y + tipH / 2 - 2, 52, { t: lt, shadow: false });
        const f = fit(g, "Exam tip: " + s.text, 600, 22, L.W - 160 - 120, 2, 14);
        drawLines(g, f, 166, y + tipH / 2 + f.size * 0.33 - (f.lines.length - 1) * f.size * 0.62, "#7a5a12", "left", 1.24, 600);
        popEnd(g);
      }
    }
  }

  const SCENES = { title: sceneTitle, story: sceneStory, chain: sceneChain, chart: sceneChart, compare: sceneCompare,
    stat: sceneStat, points: scenePoints, recap: sceneRecap };

  // ------------------------------------------------------------------ background (dots drawn once)
  let dots = null;
  function makeDots(W, H) {
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d");
    g.fillStyle = "rgba(31,42,68,0.07)";
    for (let y = 20; y < H; y += 36) for (let x = 20; x < W; x += 36) { g.beginPath(); g.arc(x, y, 1.6, 0, TAU); g.fill(); }
    return c;
  }
  const BLOBS = [[0.08, 0.18, 190, "rgba(142,202,230,0.22)"], [0.92, 0.26, 230, "rgba(233,196,106,0.22)"],
    [0.75, 1.0, 270, "rgba(42,157,143,0.12)"], [0.2, 0.98, 180, "rgba(231,111,81,0.10)"]];

  const theme = {
    progressColor: C.coral,
    background(ctx, time, W, H) {
      ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
      BLOBS.forEach(([x, y, r, c], i) => {
        circ(ctx, x * W + Math.sin(time * 0.17 + i * 2) * 26, y * H + Math.cos(time * 0.13 + i) * 18, r); fill(ctx, c);
      });
      if (!dots || dots.width !== W) dots = makeDots(W, H);
      ctx.drawImage(dots, 0, 0);
    },
    scene(ctx, s, lt, d, info) {
      const { W, H, last } = info;
      const out = last ? 0 : prog(lt, d - 0.45, 0.45);
      BASE = 1 - out;
      ctx.save();
      ctx.globalAlpha = BASE;
      if (out > 0) ctx.translate(-out * 60, 0);
      // A fixed stage (room for 3 subtitle lines) so nothing jumps as captions change.
      (SCENES[s.type] || scenePoints)(ctx, s, lt, d, { W, H, bottom: H - 178 });
      ctx.restore();
      BASE = 1;
    },
    fields(type) {
      return {
        title: ["heading", "text", "items"], story: ["heading", "text", "items"], chain: ["heading", "items", "text"],
        chart: ["heading", "value", "text", "items"], compare: ["heading", "text", "items"],
        stat: ["heading", "value", "text", "items"], points: ["heading", "items"], recap: ["heading", "items", "text"],
      }[type] || ["heading", "text", "items"];
    },
    icons: Object.keys(ICONS),
    iconName,
  };

  window.explainerThemes = Object.assign(window.explainerThemes || {}, { cartoon: theme });
})();
