const $ = (id) => document.getElementById(id);
const t = widget.t;

const canvas = $("view");
const ctx = canvas.getContext("2d");
const hud = $("hud");
const bar = $("bar");
const palette = $("palette");
const toastBox = $("toast");
const textBox = $("textbox");
const textInput = $("textInput");

const COLOR_TOOLS = ["rect", "ellipse", "arrow", "pen", "highlight", "text", "num"];

let img = null;
let iw = 0;
let ih = 0;
let dpr = 1;
let W = 0;
let H = 0;
let fitScale = 1;
let view = { s: 1, x: 0, y: 0 };
let sel = null;
let annos = [];
let tool = "";
let color = "#ff3b30";
let stroke = 4;
let numNext = 1;
let dragMode = "";
let dragStart = null;
let dragSnap = null;
let drawing = null;
let penColor = 0;
let disp = null;
let settings = {};
let busy = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toast(text) {
  toastBox.textContent = text;
  toastBox.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { toastBox.hidden = true; }, 1600);
}

// ── geometry ────────────────────────────────────────────────────────────────

const toImg = (cx, cy) => ({ x: (cx - view.x) / view.s, y: (cy - view.y) / view.s });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function selScreen() {
  if (!sel) return null;
  return { x: sel.x * view.s + view.x, y: sel.y * view.s + view.y, w: sel.w * view.s, h: sel.h * view.s };
}

function inside(p) {
  return sel && p.x >= sel.x && p.x <= sel.x + sel.w && p.y >= sel.y && p.y <= sel.y + sel.h;
}

// ── boot ────────────────────────────────────────────────────────────────────

async function boot() {
  const q = new URLSearchParams(location.search);
  const wantId = q.get("d");
  settings = widget.settings.get() || {};
  color = settings.color || color;
  stroke = Number(settings.stroke) || stroke;

  let displays = [];
  try {
    displays = await widget.screen.displays();
  } catch (e) {
    displays = [];
  }
  disp = displays.find((d) => String(d.id) === String(wantId)) || displays.find((d) => d.primary) || displays[0] || null;

  if (disp && disp.bounds) {
    try {
      await widget.window.setBounds({
        x: disp.bounds.x,
        y: disp.bounds.y,
        width: disp.bounds.width,
        height: disp.bounds.height,
      });
    } catch (e) {
      /* the host already sized it */
    }
  }

  resize();
  await sleep(90); // let the window settle before photographing the screen

  const url = await widget.screen.captureDisplay(disp ? disp.id : 0);
  img = await loadImage(url);
  iw = img.naturalWidth || img.width;
  ih = img.naturalHeight || img.height;
  fit();

  await widget.window.show().catch(() => {});
  await widget.window.focus().catch(() => {});
  draw();
  if (q.get("long") === "1") toast(t({ "zh-TW": "先框選範圍，再點長截圖", "zh-CN": "先框选范围，再点长截图", en: "Pick a region, then scroll-capture" }));
}


function loadImage(url) {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("image load failed"));
    i.src = url;
  });
}

function resize() {
  dpr = window.devicePixelRatio || 1;
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
}

function fit() {
  fitScale = Math.min(W / iw, H / ih);
  view.s = fitScale;
  view.x = (W - iw * view.s) / 2;
  view.y = (H - ih * view.s) / 2;
}

function clampView() {
  view.x = clamp(view.x, Math.min(0, W - iw * view.s), 0);
  view.y = clamp(view.y, Math.min(0, H - ih * view.s), 0);
}

// ── painting ────────────────────────────────────────────────────────────────

function paint(g, a) {
  g.save();
  g.strokeStyle = a.color;
  g.fillStyle = a.color;
  g.lineWidth = a.w;
  g.lineCap = "round";
  g.lineJoin = "round";

  if (a.type === "rect") {
    g.strokeRect(a.x, a.y, a.w2, a.h2);
  } else if (a.type === "ellipse") {
    g.beginPath();
    g.ellipse(a.x + a.w2 / 2, a.y + a.h2 / 2, Math.abs(a.w2) / 2, Math.abs(a.h2) / 2, 0, 0, Math.PI * 2);
    g.stroke();
  } else if (a.type === "arrow") {
    const dx = a.x2 - a.x1;
    const dy = a.y2 - a.y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    g.beginPath();
    g.moveTo(a.x1, a.y1);
    g.lineTo(a.x2 - ux * a.w * 1.6, a.y2 - uy * a.w * 1.6);
    g.stroke();
    const head = Math.max(a.w * 5, 12);
    const spread = 0.44;
    g.beginPath();
    g.moveTo(a.x2, a.y2);
    g.lineTo(a.x2 - head * Math.cos(Math.atan2(uy, ux) - spread), a.y2 - head * Math.sin(Math.atan2(uy, ux) - spread));
    g.lineTo(a.x2 - head * Math.cos(Math.atan2(uy, ux) + spread), a.y2 - head * Math.sin(Math.atan2(uy, ux) + spread));
    g.closePath();
    g.fill();
  } else if (a.type === "pen" || a.type === "highlight") {
    if (a.type === "highlight") g.globalAlpha = 0.35;
    g.lineWidth = a.type === "highlight" ? a.w * 4 : a.w;
    g.beginPath();
    a.pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    if (a.pts.length === 1) g.lineTo(a.pts[0].x + 0.1, a.pts[0].y + 0.1);
    g.stroke();
  } else if (a.type === "text") {
    g.font = `600 ${a.size}px "Microsoft YaHei UI", "Segoe UI", sans-serif`;
    g.textBaseline = "top";
    a.text.split("\n").forEach((line, i) => g.fillText(line, a.x, a.y + i * a.size * 1.28));
  } else if (a.type === "num") {
    const r = Math.max(11, a.w * 3);
    g.beginPath();
    g.arc(a.x, a.y, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#fff";
    g.font = `700 ${Math.round(r * 1.15)}px "Segoe UI", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(a.n), a.x, a.y + 0.5);
  } else if (a.type === "mosaic") {
    const rx = Math.min(a.x, a.x + a.w2);
    const ry = Math.min(a.y, a.y + a.h2);
    const rw = Math.abs(a.w2);
    const rh = Math.abs(a.h2);
    if (rw > 2 && rh > 2 && img) {
      const cell = Math.max(6, Math.round(a.w * 1.6));
      const tw = Math.max(1, Math.round(rw / cell));
      const th = Math.max(1, Math.round(rh / cell));
      const small = mosaicCanvas(tw, th, rx, ry, rw, rh, a.src);
      g.imageSmoothingEnabled = false;
      g.drawImage(small, 0, 0, tw, th, rx, ry, rw, rh);
      g.imageSmoothingEnabled = true;
    }
  }
  g.restore();
}

function mosaicCanvas(tw, th, rx, ry, rw, rh, src) {
  if (!src) {
    src = document.createElement("canvas");
    src.width = tw;
    src.height = th;
    src.getContext("2d").drawImage(img, rx, ry, rw, rh, 0, 0, tw, th);
  }
  return src;
}

function drawSelectionChrome() {
  const s = selScreen();
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.strokeStyle = "#0a84ff";
  ctx.lineWidth = 1;
  ctx.strokeRect(s.x + 0.5, s.y + 0.5, s.w, s.h);

  const pts = handlePoints(s);
  for (const p of pts) {
    ctx.beginPath();
    ctx.rect(p.x - 3.5, p.y - 3.5, 7, 7);
    ctx.fillStyle = "#fff";
    ctx.fill();
    ctx.strokeStyle = "#0a84ff";
    ctx.stroke();
  }
  ctx.restore();
}

function handlePoints(s) {
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  return [
    { n: "nw", x: s.x, y: s.y },
    { n: "n", x: cx, y: s.y },
    { n: "ne", x: s.x + s.w, y: s.y },
    { n: "e", x: s.x + s.w, y: cy },
    { n: "se", x: s.x + s.w, y: s.y + s.h },
    { n: "s", x: cx, y: s.y + s.h },
    { n: "sw", x: s.x, y: s.y + s.h },
    { n: "w", x: s.x, y: cy },
  ];
}

function draw() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!img) return;

  ctx.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.x, dpr * view.y);
  ctx.drawImage(img, 0, 0);

  if (sel) {
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    const sx = sel.x, sy = sel.y, sw = sel.w, sh = sel.h;
    ctx.fillRect(0, 0, iw, sy);
    ctx.fillRect(0, sy + sh, iw, ih - sy - sh);
    ctx.fillRect(0, sy, sx, sh);
    ctx.fillRect(sx + sw, sy, iw - sx - sw, sh);
    ctx.restore();
  }

  for (const a of annos) paint(ctx, a);
  if (drawing) paint(ctx, drawing);

  if (sel) drawSelectionChrome();
  layoutChrome();
}

// ── chrome ──────────────────────────────────────────────────────────────────

function layoutChrome() {
  if (!sel) {
    hud.hidden = true;
    bar.hidden = true;
    palette.hidden = true;
    return;
  }
  const s = selScreen();
  const w = Math.max(1, Math.round(sel.w));
  const h = Math.max(1, Math.round(sel.h));
  hud.textContent = `${w} × ${h}`;
  hud.hidden = false;
  const hx = clamp(s.x, 6, W - 130);
  const hy = s.y > 30 ? s.y - 26 : s.y + 6;
  hud.style.left = `${hx}px`;
  hud.style.top = `${hy}px`;

  bar.hidden = false;
  const bw = bar.offsetWidth || 400;
  const bh = bar.offsetHeight || 34;
  const bx = clamp(s.x + s.w / 2 - bw / 2, 6, Math.max(6, W - bw - 6));
  let by = s.y + s.h + 12;
  if (by + bh > H - 8) by = Math.max(8, s.y - bh - 12);
  bar.style.left = `${bx}px`;
  bar.style.top = `${by}px`;

  const wantPalette = COLOR_TOOLS.includes(tool);
  palette.hidden = !wantPalette;
  if (!layoutChrome._btns) {
    layoutChrome._btns = 1;
    const rc = [...bar.querySelectorAll("button")].map((b) => {
      const r = b.getBoundingClientRect();
      return `${b.id || b.dataset.tool}=${Math.round(r.left + r.width / 2)},${Math.round(r.top + r.height / 2)}`;
    });
  }
  if (!layoutChrome._probed) {
    layoutChrome._probed = true;
    const de = getComputedStyle(document.documentElement);
    const db = getComputedStyle(document.body);
  }
  {
    const cs = getComputedStyle(bar);
    const r = bar.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + 6, r.top + 6);
  }
  if (wantPalette) {
    const pw = palette.offsetWidth || 300;
    const px = clamp(s.x + s.w / 2 - pw / 2, 6, Math.max(6, W - pw - 6));
    let py = by + bh + 6;
    if (py + 30 > H - 6) py = Math.max(6, by - 36);
    palette.style.left = `${px}px`;
    palette.style.top = `${py}px`;
  }
}

function syncButtons() {
  for (const b of bar.querySelectorAll("button[data-tool]")) b.classList.toggle("on", b.dataset.tool === tool);
  for (const b of palette.querySelectorAll(".dot")) b.classList.toggle("on", b.dataset.color === color);
  for (const b of palette.querySelectorAll(".w")) b.classList.toggle("on", Number(b.dataset.w) === stroke);
  $("customColor").value = /^#[0-9a-f]{6}$/i.test(color) ? color : "#ff3b30";
}

// ── pointer ─────────────────────────────────────────────────────────────────

function hitHandle(cx, cy) {
  if (!sel) return null;
  const s = selScreen();
  for (const p of handlePoints(s)) {
    if (Math.abs(cx - p.x) <= 6 && Math.abs(cy - p.y) <= 6) return p.n;
  }
  return null;
}

canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !img || busy) return;
  if (!textBox.hidden) commitText();
  const p = toImg(e.clientX, e.clientY);
  canvas.setPointerCapture(e.pointerId);

  const h = hitHandle(e.clientX, e.clientY);
  if (h) {
    dragMode = `resize:${h}`;
    dragSnap = { ...sel };
    dragStart = p;
    return;
  }

  if (!sel) {
    dragMode = "new";
    dragStart = p;
    sel = { x: p.x, y: p.y, w: 0, h: 0 };
    draw();
    return;
  }

  if (tool) {
    if (!inside(p)) return;
    startStroke(p);
    return;
  }

  if (inside(p)) {
    dragMode = "move";
    dragStart = p;
    dragSnap = { ...sel };
    return;
  }

  dragMode = "new";
  dragStart = p;
  sel = { x: p.x, y: p.y, w: 0, h: 0 };
  draw();
});

canvas.addEventListener("pointermove", (e) => {
  if (!img) return;
  const p = toImg(e.clientX, e.clientY);
  if (drawing) {
    extendStroke(p);
    draw();
    return;
  }
  if (!dragMode) return;
  if (dragMode === "new") {
    sel = {
      x: Math.min(dragStart.x, p.x),
      y: Math.min(dragStart.y, p.y),
      w: Math.abs(p.x - dragStart.x),
      h: Math.abs(p.y - dragStart.y),
    };
    draw();
  } else if (dragMode === "move") {
    const dx = p.x - dragStart.x;
    const dy = p.y - dragStart.y;
    sel = {
      x: clamp(dragSnap.x + dx, 0, iw - dragSnap.w),
      y: clamp(dragSnap.y + dy, 0, ih - dragSnap.h),
      w: dragSnap.w,
      h: dragSnap.h,
    };
    draw();
  } else if (dragMode.startsWith("resize:")) {
    const n = dragMode.slice(7);
    let x1 = dragSnap.x, y1 = dragSnap.y, x2 = dragSnap.x + dragSnap.w, y2 = dragSnap.y + dragSnap.h;
    if (n.includes("w")) x1 = clamp(p.x, 0, x2 - 8);
    if (n.includes("e")) x2 = clamp(p.x, x1 + 8, iw);
    if (n.includes("n")) y1 = clamp(p.y, 0, y2 - 8);
    if (n.includes("s")) y2 = clamp(p.y, y1 + 8, ih);
    sel = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
    draw();
  }
});

function endDrag(e) {
  if (!img) return;
  const p = toImg(e.clientX, e.clientY);
  if (drawing) {
    finishStroke(p);
    dragMode = "";
    dragSnap = null;
    draw();
    return;
  }
  if (!dragMode) return;
  const wasMode = dragMode;
  dragMode = "";
  dragSnap = null;
  if (wasMode === "new") {
    if (!sel || sel.w < 6 || sel.h < 6) sel = null;
    draw();
  }
}

canvas.addEventListener("pointerup", endDrag);
// 兜底：指针移出窗口或事件被吞时也能正常收尾，避免拖拽状态卡住
addEventListener("pointerup", endDrag);
addEventListener("blur", () => {
  if (!dragMode && !drawing) return;
  dragMode = "";
  dragSnap = null;
  drawing = null;
  draw();
});

canvas.addEventListener("dblclick", (e) => {
  const p = toImg(e.clientX, e.clientY);
  if (sel && inside(p)) copy();
});

canvas.addEventListener("wheel", (e) => {
  if (!img) return;
  e.preventDefault();
  const factor = Math.exp(-e.deltaY * 0.0015);
  const ns = clamp(view.s * factor, fitScale, fitScale * 8);
  if (ns === view.s) return;
  const p = toImg(e.clientX, e.clientY);
  view.s = ns;
  view.x = e.clientX - p.x * ns;
  view.y = e.clientY - p.y * ns;
  clampView();
  draw();
}, { passive: false });

// ── drawing strokes ─────────────────────────────────────────────────────────

function startStroke(p) {
  if (tool === "num") {
    annos.push({ type: "num", x: p.x, y: p.y, n: numNext++, color, w: stroke });
    trim();
    draw();
    return;
  }
  if (tool === "text") {
    openText(p);
    return;
  }
  if (tool === "rect" || tool === "ellipse" || tool === "mosaic" || tool === "arrow") {
    drawing =
      tool === "arrow"
        ? { type: "arrow", x1: p.x, y1: p.y, x2: p.x, y2: p.y, color, w: stroke }
        : { type: tool, x: p.x, y: p.y, w2: 0, h2: 0, color, w: stroke };
    return;
  }
  drawing = { type: tool, pts: [p], color, w: stroke };
}

function extendStroke(p) {
  if (!drawing) return;
  if (drawing.type === "arrow") {
    drawing.x2 = p.x;
    drawing.y2 = p.y;
  } else if (drawing.pts) {
    const last = drawing.pts[drawing.pts.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= 1.2) drawing.pts.push(p);
  } else {
    drawing.w2 = p.x - drawing.x;
    drawing.h2 = p.y - drawing.y;
  }
}

function finishStroke(p) {
  const a = drawing;
  drawing = null;
  if (!a) return;
  if (a.type === "arrow") {
    if (Math.hypot(a.x2 - a.x1, a.y2 - a.y1) < 8) return;
  } else if (a.pts) {
    if (a.pts.length < 2) return;
  } else if (a.type === "mosaic") {
    if (Math.abs(a.w2) < 8 || Math.abs(a.h2) < 8) return;
    draw(); // the region under it is read from the untouched image
  } else if (Math.abs(a.w2) < 6 || Math.abs(a.h2) < 6) {
    return;
  }
  annos.push(a);
  trim();
}

function trim() {
  if (annos.length > 50) annos.splice(0, annos.length - 50);
}

function openText(p) {
  textBox.hidden = false;
  const x = clamp(p.x * view.s + view.x, 6, W - 200);
  const y = clamp(p.y * view.s + view.y, 6, H - 60);
  textBox.style.left = `${x}px`;
  textBox.style.top = `${y}px`;
  textBox.dataset.x = String(p.x);
  textBox.dataset.y = String(p.y);
  textInput.value = "";
  textInput.focus();
}

function commitText() {
  const text = textInput.value.trim();
  textBox.hidden = true;
  if (!text) return;
  const x = Number(textBox.dataset.x);
  const y = Number(textBox.dataset.y);
  annos.push({ type: "text", x, y, text, color, w: stroke, size: Math.max(14, stroke * 6) });
  trim();
  draw();
}

textInput.addEventListener("keydown", (e) => {
  e.stopPropagation();
  if (e.key === "Enter") {
    e.preventDefault();
    commitText();
  } else if (e.key === "Escape") {
    textBox.hidden = true;
  }
});
textInput.addEventListener("blur", () => {
  if (!textBox.hidden) commitText();
});

// ── toolbar ─────────────────────────────────────────────────────────────────

bar.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const name = b.dataset.tool;
  if (name) {
    tool = tool === name ? "" : name;
    commitIfText();
    syncButtons();
    draw();
    return;
  }
  if (b.id === "undoBtn") return undo();
  if (b.id === "copyBtn") return copy();
  if (b.id === "saveBtn") return save();
  if (b.id === "pinBtn") return pin();
  if (b.id === "longBtn") return scrollCapture();
  if (b.id === "closeBtn") return widget.window.close().catch(() => {});
});

palette.addEventListener("click", (e) => {
  const d = e.target.closest(".dot");
  if (d && d.dataset.color) {
    color = d.dataset.color;
    syncButtons();
    draw();
    return;
  }
  const w = e.target.closest(".w");
  if (w) {
    stroke = Number(w.dataset.w);
    syncButtons();
    draw();
  }
});

$("customColor").addEventListener("input", (e) => {
  color = e.target.value;
  syncButtons();
});

function commitIfText() {
  if (!textBox.hidden) commitText();
}

function undo() {
  if (!annos.length) return toast(t({ "zh-TW": "沒有可撤銷的標註", "zh-CN": "没有可撤销的标注", en: "Nothing to undo" }));
  annos.pop();
  if (annos.length === 0) numNext = 1;
  draw();
}

// ── keys ────────────────────────────────────────────────────────────────────

window.addEventListener("keydown", (e) => {
  if (!textBox.hidden) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    undo();
  } else if (mod && e.key.toLowerCase() === "s") {
    e.preventDefault();
    save();
  } else if (e.key === "Enter") {
    e.preventDefault();
    copy();
  } else if (e.key === "Escape") {
    if (tool) {
      tool = "";
      syncButtons();
      draw();
    } else {
      widget.window.close().catch(() => {});
    }
  } else if (!mod && e.key === "1" ) { pickTool("rect"); }
  else if (!mod && e.key === "2") { pickTool("ellipse"); }
  else if (!mod && e.key === "3") { pickTool("arrow"); }
  else if (!mod && e.key === "4") { pickTool("pen"); }
  else if (!mod && e.key === "5") { pickTool("text"); }
  else if (!mod && e.key === "6") { pickTool("num"); }
  else if (!mod && e.key === "7") { pickTool("mosaic"); }
});

function pickTool(name) {
  tool = tool === name ? "" : name;
  syncButtons();
  draw();
}

// ── output ──────────────────────────────────────────────────────────────────

function flatten() {
  if (!sel) return null;
  const x = Math.round(sel.x);
  const y = Math.round(sel.y);
  const w = Math.max(1, Math.round(sel.w));
  const h = Math.max(1, Math.round(sel.h));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  g.drawImage(img, x, y, w, h, 0, 0, w, h);
  g.translate(-x, -y);
  for (const a of annos) paint(g, a);
  return c;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function copy() {
  const c = flatten();
  if (!c) return toast(t({ "zh-TW": "先框選一塊區域", "zh-CN": "先框选一块区域", en: "Select a region first" }));
  try {
    await widget.clipboard.writeImage(c.toDataURL("image/png"));
  } catch (e) {
    return toast(String(e.message || e));
  }
  shot(c, null);
  toast(t({ "zh-TW": "已複製", "zh-CN": "已复制", en: "Copied" }));
  setTimeout(() => widget.window.close().catch(() => {}), 260);
}

async function save() {
  const c = flatten();
  if (!c) return toast(t({ "zh-TW": "先框選一塊區域", "zh-CN": "先框选一块区域", en: "Select a region first" }));
  const jpg = (settings.format || "png") === "jpg";
  const data = jpg ? c.toDataURL("image/jpeg", 0.92) : c.toDataURL("image/png");
  const dir = String(settings.dir || "%USERPROFILE%\\Pictures\\SnapCut").replace(/[\\/]+$/, "");
  const path = `${dir}\\SnapCut-${stamp()}.${jpg ? "jpg" : "png"}`;
  busy = true;
  try {
    await widget.file.write(path, data);
  } catch (e) {
    busy = false;
    return toast(String(e.message || e));
  }
  if (settings.copyAfter) {
    try {
      await widget.clipboard.writeImage(c.toDataURL("image/png"));
    } catch (e) {
      /* the file is already safe */
    }
  }
  if (settings.revealAfter) widget.shell.reveal(path).catch(() => {});
  shot(c, path);
  busy = false;
  toast(t({ "zh-TW": "已存到檔案", "zh-CN": "已存到文件", en: "Saved" }));
  setTimeout(() => widget.window.close().catch(() => {}), 260);
}

/** Hands a small stand-in to the studio so its "last shot" card stays current. */
function shot(sourceCanvas, path) {
  const scale = Math.min(1, 300 / Math.max(1, sourceCanvas.width));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(sourceCanvas.width * scale));
  c.height = Math.max(1, Math.round(sourceCanvas.height * scale));
  c.getContext("2d").drawImage(sourceCanvas, 0, 0, c.width, c.height);
  const thumb = { thumb: c.toDataURL("image/jpeg", 0.8), path: path || "", dir: String(settings.dir || ""), size: `${Math.round(sourceCanvas.width)} × ${Math.round(sourceCanvas.height)}` };
  return widget.windows.broadcast("shot", thumb).catch(() => {});
}

let pinSeq = 0;
let pinPayload = null;

async function pin() {
  const c = flatten();
  if (!c) return toast(t({ "zh-TW": "先框選一塊區域", "zh-CN": "先框选一块区域", en: "Select a region first" }));
  const factor = (disp && disp.scaleFactor) || 1;
  const wDip = Math.round(c.width / factor);
  const hDip = Math.round(c.height / factor);
  const b = (disp && disp.bounds) || { x: 0, y: 0, width: W, height: H };
  const key = `pin-${++pinSeq}-${Date.now()}`;
  const win = widget.windows.open({
    key,
    reuse: false,
    html: "pin.html",
    x: Math.round(b.x + Math.max(24, (b.width - wDip) / 2)),
    y: Math.round(b.y + Math.max(24, (b.height - hDip) / 2)),
    width: Math.max(60, wDip),
    height: Math.max(40, hDip),
    frame: false,
    transparent: true,
    rounded: false,
    resizable: false,
    draggable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    closeOnEsc: true,
    show: true,
    backgroundColor: "#00000000",
  });
  const url = c.toDataURL("image/png");
  pinPayload = { url, w: c.width, h: c.height };
  const hand = () => widget.windows.post(key, "pin", pinPayload).catch(() => {});
  win.on("loaded", hand);
  setTimeout(hand, 350);
  toast(t({ "zh-TW": "已貼到桌面", "zh-CN": "已贴到桌面", en: "Pinned" }));
  setTimeout(() => widget.window.close().catch(() => {}), 260);
}

// ── scroll capture ──────────────────────────────────────────────────────────

const LONG_IDLE_MS = 5000;
const LONG_STEP_MS = 320;
let long = null;

async function scrollCapture() {
  if (!sel) return toast(t({ "zh-TW": "先框選一塊區域", "zh-CN": "先框选一块区域", en: "Select a region first" }));
  const x = Math.round(sel.x);
  const y = Math.round(sel.y);
  const w = Math.round(sel.w);
  const h = Math.round(sel.h);
  if (w < 60 || h < 60) return toast(t({ "zh-TW": "範圍太小，長截圖至少要 60×60", "zh-CN": "范围太小，长截图至少要 60×60", en: "Region too small" }));

  const factor = (disp && disp.scaleFactor) || 1;
  const b = (disp && disp.bounds) || { x: 0, y: 0, width: W, height: H };
  const regionDip = { x: x / factor, w: w / factor };
  const onRight = regionDip.x + regionDip.w < b.width - 240;
  const px = onRight ? Math.round(b.x + b.width - 208) : Math.round(b.x + 8);
  const py = Math.round(b.y + 48);

  long = {
    x, y, w, h,
    cap: null,
    capCtx: null,
    used: 0,
    max: Math.min(16000, h * 22),
    template: null,
    lastGrow: Date.now(),
    stop: false,
    previewKey: `long-${Date.now()}`,
  };

  long.cap = document.createElement("canvas");
  long.cap.width = w;
  long.cap.height = long.max;
  long.capCtx = long.cap.getContext("2d", { willReadFrequently: true });

  await widget.window.hide().catch(() => {});
  await sleep(220);

  const preview = widget.windows.open({
    key: long.previewKey,
    reuse: false,
    html: "long.html",
    x: px,
    y: py,
    width: 200,
    height: 260,
    frame: false,
    transparent: false,
    rounded: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: true,
    backgroundColor: "#181a1f",
  });
  long.preview = preview;
  setTimeout(() => sendLong("hint", {}), 500);

  loopLong();
}

async function grabRegion() {
  const url = await widget.screen.captureDisplay(disp ? disp.id : 0);
  const full = await loadImage(url);
  const c = document.createElement("canvas");
  c.width = long.w;
  c.height = long.h;
  c.getContext("2d").drawImage(full, long.x, long.y, long.w, long.h, 0, 0, long.w, long.h);
  return c;
}

async function loopLong() {
  if (!long || long.stop) return;
  let grew = false;
  try {
    const frame = await grabRegion();
    if (long.used === 0) {
      long.capCtx.drawImage(frame, 0, 0);
      long.used = long.h;
      long.lastGrow = Date.now();
      grew = true;
    } else {
      const dy = matchShift(frame);
      if (dy > 0) {
        const add = long.h - dy;
        if (add > 0 && long.used + add <= long.max) {
          long.capCtx.drawImage(frame, 0, dy, long.w, add, 0, long.used, long.w, add);
          long.used += add;
          long.lastGrow = Date.now();
          grew = true;
        }
      }
    }
    if (grew) refreshTemplate();
  } catch (e) {
    /* a frame that fails to arrive is just a dropped frame */
  }

  if (grew) sendLong("progress", { thumb: previewThumb(), rows: long.used });
  if (Date.now() - long.lastGrow > LONG_IDLE_MS) return finishLong();
  if (long.used >= long.max - 4) return finishLong();
  long.timer = setTimeout(loopLong, LONG_STEP_MS);
}

/** How many rows of `frame` are new, by matching the bottom of what we already have. */
function matchShift(frame) {
  const tplRows = Math.min(120, long.used);
  if (tplRows < 12) return 0;
  const tpl = long.template;
  if (!tpl) return 0;
  const tw = long.w;
  const tctx = tpl.getContext("2d", { willReadFrequently: true });
  const tdata = tctx.getImageData(0, 0, tw, tplRows).data;
  const fctx = frame.getContext("2d", { willReadFrequently: true });
  const fdata = fctx.getImageData(0, 0, tw, long.h).data;

  const cols = [];
  const step = Math.max(4, Math.floor(tw / 24));
  for (let c = 2; c < tw - 2; c += step) cols.push(c);

  let bestDy = 0;
  let bestScore = Infinity;
  const maxDy = Math.min(long.h - 4, 1400);
  for (let dy = Math.max(0, tplRows - 4); dy <= maxDy; dy++) {
    // template row k sits at frame row (dy - tplRows + k)
    let score = 0;
    let samples = 0;
    for (let k = 0; k < tplRows; k += Math.max(1, Math.floor(tplRows / 10))) {
      const fy = dy - tplRows + k;
      if (fy < 0 || fy >= long.h) { score += 999; samples++; continue; }
      for (const cx of cols) {
        const ti = (k * tw + cx) * 4;
        const fi = (fy * tw + cx) * 4;
        score += Math.abs(tdata[ti] - fdata[fi]) + Math.abs(tdata[ti + 1] - fdata[fi + 1]) + Math.abs(tdata[ti + 2] - fdata[fi + 2]);
        samples++;
      }
    }
    const avg = samples ? score / (samples * 3) : 999;
    if (avg < bestScore) {
      bestScore = avg;
      bestDy = dy;
    }
  }
  return bestScore <= 12 ? bestDy : 0;
}

function refreshTemplate() {
  const rows = Math.min(120, long.used);
  const c = document.createElement("canvas");
  c.width = long.w;
  c.height = rows;
  c.getContext("2d").drawImage(long.cap, 0, long.used - rows, long.w, rows, 0, 0, long.w, rows);
  long.template = c;
}

function previewThumb() {
  const c = document.createElement("canvas");
  const scale = Math.min(1, 160 / long.w);
  c.width = Math.max(1, Math.round(long.w * scale));
  c.height = Math.max(1, Math.round(long.used * scale));
  c.getContext("2d").drawImage(long.cap, 0, 0, long.w, long.used, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.7);
}

function sendLong(channel, data) {
  if (!long || !long.previewKey) return;
  widget.windows.post(long.previewKey, channel, data).catch(() => {});
}

async function finishLong(cancelled) {
  if (!long) return;
  const state = long;
  long = null;
  clearTimeout(state.timer);
  if (state.previewKey) widget.windows.close(state.previewKey).catch(() => {});

  await widget.window.show().catch(() => {});
  await widget.window.focus().catch(() => {});

  if (cancelled || state.used < state.h + 8) {
    if (!cancelled) toast(t({ "zh-TW": "沒拼到新內容，保持原樣", "zh-CN": "没拼到新内容，保持原样", en: "Nothing stitched" }));
    draw();
    return;
  }

  const out = document.createElement("canvas");
  out.width = state.w;
  out.height = state.used;
  out.getContext("2d").drawImage(state.cap, 0, 0, state.w, state.used, 0, 0, state.w, state.used);

  img = await loadImage(out.toDataURL("image/png"));
  iw = out.width;
  ih = out.height;
  sel = { x: 0, y: 0, w: iw, h: ih };
  annos = [];
  numNext = 1;
  tool = "";
  fit();
  syncButtons();
  draw();
  toast(
    t({ "zh-TW": `已拼成 ${iw} × ${ih}`, "zh-CN": `已拼成 ${iw} × ${ih}`, en: `Stitched ${iw} × ${ih}` }),
  );
}

if (widget.on) {
  widget.on("message", (msg) => {
    const { from, channel, args } = msg || {};
    if (channel === "longDone") finishLong(false);
    else if (channel === "longCancel") finishLong(true);
    else if (channel === "pinReady" && pinPayload && from) {
      widget.windows.post(from, "pin", pinPayload).catch(() => {});
    }
  });
}

// ── window ──────────────────────────────────────────────────────────────────

window.addEventListener("resize", () => {
  resize();
  clampView();
  draw();
});

syncButtons();
boot().catch((e) => {
  toast(String(e.message || e));
});
