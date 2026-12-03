const $ = (id) => document.getElementById(id);

const IMAGE_EXT = ["jpg", "jpeg", "png", "webp", "bmp", "gif"];

const FONTS = [
  ["Microsoft YaHei UI", "微软雅黑"],
  ["SimHei", "黑体"],
  ["SimSun", "宋体"],
  ["KaiTi", "楷体"],
  ["FangSong", "仿宋"],
  ["Segoe UI", "Segoe UI"],
  ["Arial", "Arial"],
  ["Georgia", "Georgia"],
  ["Courier New", "Courier New"],
];

const COLORS = ["#ffffff", "#000000", "#ff3b30", "#ff9500", "#ffd60a", "#34c759", "#0a84ff"];

/** 界面状态：水印参数存 storage，输出参数（目录/格式/质量/后缀/定位）跟着 widget.json 的 settings 走。 */
const DEFAULTS = {
  kind: "text",
  layout: "single",
  pos: "br",
  text: "WinWidget",
  font: "Microsoft YaHei UI",
  bold: true,
  size: 5,
  scale: 20,
  color: "#ffffff",
  opacity: 60,
  angle: 0,
  gap: 15,
  markPath: "",
  dir: "",
  format: "png",
  quality: 92,
  suffix: "-watermarked",
  reveal: false,
};

let o = { ...DEFAULTS };
// 2.0.0 从卡片改成窗口，旧的一堆水印参数不再通用；带版本号存，认不出的老数据直接忽略
const WM_KEY = "wm";
const WM_VERSION = 2;
let items = [];
let sel = -1;
let markImg = null;
let running = false;
let stopping = false;

const toastEl = $("toast");
const listEl = $("list");
const dropEl = $("drop");
const cv = $("preview");

function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { toastEl.hidden = true; }, 2200);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function baseName(name) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function extOf(path) {
  const dot = path.lastIndexOf(".");
  return dot > 0 ? path.slice(dot + 1).toLowerCase() : "";
}

function mimeFor(name) {
  switch (extOf(name)) {
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "bmp":
      return "image/bmp";
    default:
      return "image/png";
  }
}

function dataUrl(name, base64) {
  return `data:${mimeFor(name)};base64,${base64}`;
}

function decode(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("这张图解不开"));
    img.src = src;
  });
}

function thumbOf(img) {
  const side = 80;
  const s = Math.max(side / img.naturalWidth, side / img.naturalHeight);
  const w = Math.round(img.naturalWidth * s);
  const h = Math.round(img.naturalHeight * s);
  const c = document.createElement("canvas");
  c.width = side;
  c.height = side;
  const ctx = c.getContext("2d");
  ctx.drawImage(img, (side - w) / 2, (side - h) / 2, w, h);
  return c.toDataURL("image/jpeg", 0.72);
}

function humanSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ── 列表 ─────────────────────────────────────────────────────────────────────

function renderList() {
  listEl.innerHTML = "";
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    const row = document.createElement("div");
    row.className = `row${i === sel ? " on" : ""}`;
    row.title = it.path;

    const img = document.createElement("img");
    img.src = it.thumb;
    img.alt = "";
    row.appendChild(img);

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = it.name;
    row.appendChild(name);

    const size = document.createElement("span");
    size.className = "size";
    size.textContent = humanSize(it.size);
    row.appendChild(size);

    const x = document.createElement("button");
    x.className = "x";
    x.textContent = "✕";
    x.title = "移除";
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      items.splice(i, 1);
      if (sel >= items.length) sel = items.length - 1;
      renderList();
      renderPreview();
    });
    row.appendChild(x);

    row.addEventListener("click", () => select(i));
    listEl.appendChild(row);
  }
  const n = items.length;
  $("count").textContent = `${n} 张`;
  dropEl.hidden = n > 0;
  $("run").disabled = n === 0 || running;
  $("clear").disabled = n === 0 || running;
}

async function select(i) {
  sel = i;
  renderList();
  await renderPreview();
}

async function addPaths(paths) {
  const fresh = [];
  for (const path of paths || []) {
    if (!path || typeof path !== "string") continue;
    if (!IMAGE_EXT.includes(extOf(path))) continue;
    if (items.some((it) => it.path.toLowerCase() === path.toLowerCase())) continue;
    try {
      const data = await widget.file.read(path);
      const img = await decode(dataUrl(data.name, data.base64));
      fresh.push({
        path,
        name: data.name,
        size: data.size,
        thumb: thumbOf(img),
        cache: null,
      });
    } catch (e) {
      // 读不了或解不开就跳过，不打断整批
    }
  }
  if (!fresh.length) {
    if (paths && paths.length) toast("没找到能用的图片");
    return;
  }
  const wasEmpty = items.length === 0;
  items = items.concat(fresh);
  renderList();
  if (wasEmpty || sel < 0) await select(0);
  else renderList();
}

// ── 预览 ─────────────────────────────────────────────────────────────────────

async function fullImage(it) {
  if (it.cache) return it.cache;
  const data = await widget.file.read(it.path);
  const img = await decode(dataUrl(data.name, data.base64));
  it.cache = img;
  return img;
}

function fontStack() {
  return `"${o.font}", "Microsoft YaHei UI", "Segoe UI", sans-serif`;
}

function place(w, h, bw, bh, margin) {
  const right = w - margin - bw;
  const bottom = h - margin - bh;
  let x = margin;
  let y = margin;
  if (o.pos[1] === "r") x = right;
  else if (o.pos[1] === "c") x = (w - bw) / 2;
  if (o.pos[0] === "b") y = bottom;
  else if (o.pos[0] === "c") y = (h - bh) / 2;
  return { x, y };
}

/** 把水印(文字或图片)画到 w×h 的画布上；尺寸全部按短边百分比算，预览和导出因此一致。 */
function drawMark(ctx, w, h) {
  const short = Math.min(w, h);
  const alpha = clamp((o.opacity || 60) / 100, 0.05, 1);
  const angle = (o.angle || 0) * Math.PI / 180;
  const gap = short * (o.gap || 15) / 100;

  if (o.kind === "image") {
    if (!markImg) return;
    const mw = Math.max(8, short * (o.scale || 20) / 100);
    const mh = mw * markImg.naturalHeight / markImg.naturalWidth;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (o.layout === "tile") {
      const diag = Math.hypot(w, h);
      ctx.translate(w / 2, h / 2);
      ctx.rotate(angle);
      const stepX = mw + gap;
      const stepY = mh + gap * 0.7;
      let row = 0;
      for (let y = -diag / 2; y < diag / 2; y += stepY) {
        const shift = row % 2 ? stepX / 2 : 0;
        for (let x = -diag / 2 + shift; x < diag / 2; x += stepX) {
          ctx.drawImage(markImg, x, y, mw, mh);
        }
        row += 1;
      }
    } else {
      const p = place(w, h, mw, mh, gap);
      ctx.translate(p.x + mw / 2, p.y + mh / 2);
      ctx.rotate(angle);
      ctx.drawImage(markImg, -mw / 2, -mh / 2, mw, mh);
    }
    ctx.restore();
    return;
  }

  const label = (o.text || "").trim();
  if (!label) return;
  const px = Math.max(8, short * (o.size || 5) / 100);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `${o.bold ? 700 : 500} ${px}px ${fontStack()}`;
  ctx.fillStyle = o.color || "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = Math.max(1, px / 10);
  ctx.shadowOffsetY = Math.max(1, px / 24);

  if (o.layout === "tile") {
    const diag = Math.hypot(w, h);
    const tw = ctx.measureText(label).width + gap;
    const th = px * 1.9 + gap * 0.8;
    ctx.translate(w / 2, h / 2);
    ctx.rotate(angle);
    let row = 0;
    for (let y = -diag / 2; y < diag / 2; y += th) {
      const shift = row % 2 ? tw / 2 : 0;
      for (let x = -diag / 2 + shift; x < diag / 2; x += tw) {
        ctx.fillText(label, x, y);
      }
      row += 1;
    }
  } else {
    const tw = ctx.measureText(label).width;
    const p = place(w, h, tw, px, gap);
    ctx.translate(p.x + tw / 2, p.y + px / 2);
    ctx.rotate(angle);
    ctx.fillText(label, 0, 0);
  }
  ctx.restore();
}

async function renderPreview() {
  const it = items[sel];
  if (!it) {
    cv.classList.remove("on");
    $("stageEmpty").hidden = false;
    $("stageName").textContent = "还没有图片";
    $("stageMeta").textContent = "";
    return;
  }
  $("stageName").textContent = it.name;
  try {
    const img = await fullImage(it);
    const box = $("canvasWrap");
    const maxW = Math.max(80, box.clientWidth - 24);
    const maxH = Math.max(80, box.clientHeight - 24);
    const s = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight, 1);
    cv.width = Math.max(1, Math.round(img.naturalWidth * s));
    cv.height = Math.max(1, Math.round(img.naturalHeight * s));
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    drawMark(ctx, cv.width, cv.height);
    cv.classList.add("on");
    $("stageEmpty").hidden = true;
    $("stageMeta").textContent = `${img.naturalWidth} × ${img.naturalHeight}`;
  } catch (e) {
    cv.classList.remove("on");
    $("stageEmpty").hidden = false;
    $("stageEmpty").textContent = "这张图预览不出来";
  }
}

// ── 面板 ─────────────────────────────────────────────────────────────────────

function paint() {
  for (const b of $("kind").querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === o.kind);
  for (const b of $("layout").querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === o.layout);
  for (const b of $("pos").querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === o.pos);
  for (const b of $("format").querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === o.format);

  $("text").value = o.text;
  $("font").value = o.font;
  $("bold").classList.toggle("on", !!o.bold);
  $("size").value = o.size;
  $("sizeVal").textContent = `${o.size}%`;
  $("scale").value = o.scale;
  $("scaleVal").textContent = `${o.scale}%`;
  $("color").value = o.color;
  for (const chip of $("colors").querySelectorAll(".chip")) chip.classList.toggle("on", chip.dataset.c === o.color);
  $("opacity").value = o.opacity;
  $("opacityVal").textContent = `${o.opacity}%`;
  $("angle").value = o.angle;
  $("angleVal").textContent = `${o.angle}°`;
  $("gap").value = o.gap;
  $("gapVal").textContent = `${o.gap}%`;
  $("dir").value = o.dir || "";
  $("dir").title = o.dir || "";
  $("quality").value = o.quality;
  $("qualityVal").textContent = String(o.quality);
  $("suffix").value = o.suffix;
  $("reveal").checked = !!o.reveal;
  $("markName").textContent = o.markPath ? o.markPath.split(/[\\/]/).pop() : "未选择";

  $("gText").hidden = o.kind !== "text";
  $("gImg").hidden = o.kind !== "image";
  $("gPos").hidden = o.layout !== "single";
  $("gGap").hidden = o.layout !== "tile";
  $("gSize").hidden = o.kind !== "text";
  $("gScale").hidden = o.kind !== "image";
  $("gColor").hidden = o.kind !== "text";
  $("gQuality").hidden = o.format !== "jpg";
}

let saveTimer = 0;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const { dir, format, quality, suffix, reveal, ...rest } = o;
    widget.storage.set(WM_KEY, { ...rest, v: WM_VERSION }).catch(() => {});
  }, 250);
}

function changed(repaint = true) {
  if (repaint) paint();
  persist();
  renderPreview();
  syncMore();
}

// 类型 / 布局 / 方向 / 格式
$("kind").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) { o.kind = b.dataset.v; changed(); }
});
$("layout").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) { o.layout = b.dataset.v; changed(); }
});
$("pos").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) { o.pos = b.dataset.v; changed(); }
});
$("format").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  o.format = b.dataset.v;
  widget.settings.set("format", o.format).catch(() => {});
  changed();
});

$("text").addEventListener("input", (e) => { o.text = e.target.value; changed(false); });
$("font").addEventListener("change", (e) => { o.font = e.target.value; changed(false); });
$("bold").addEventListener("click", () => { o.bold = !o.bold; changed(); });

for (const [key, id] of [["size", "size"], ["scale", "scale"], ["opacity", "opacity"], ["angle", "angle"], ["gap", "gap"], ["quality", "quality"]]) {
  $(id).addEventListener("input", (e) => {
    o[key] = Number(e.target.value);
    changed();
  });
}
$("quality").addEventListener("change", () => {
  widget.settings.set("quality", o.quality).catch(() => {});
});

$("color").addEventListener("input", (e) => { o.color = e.target.value; changed(); });

for (const c of COLORS) {
  const b = document.createElement("button");
  b.className = "chip";
  b.dataset.c = c;
  b.style.background = c;
  b.title = c;
  b.addEventListener("click", () => { o.color = c; changed(); });
  $("colors").appendChild(b);
}

$("suffix").addEventListener("change", (e) => {
  o.suffix = e.target.value;
  widget.settings.set("suffix", o.suffix).catch(() => {});
  paint();
});
$("reveal").addEventListener("change", (e) => {
  o.reveal = e.target.checked;
  widget.settings.set("reveal", o.reveal).catch(() => {});
});

$("pickDir").addEventListener("click", async () => {
  try {
    const dir = await widget.files.pick("dir");
    if (dir) { o.dir = dir; paint(); }
  } catch (e) {
    toast(String(e.message || e));
  }
});

// ── 水印图 ───────────────────────────────────────────────────────────────────

async function loadMark(path) {
  const data = await widget.file.read(path);
  markImg = await decode(dataUrl(data.name, data.base64));
  o.markPath = path;
  changed();
}

$("pickMark").addEventListener("click", async () => {
  try {
    const path = await widget.shell.pick({ type: "file", filter: "images", title: "选一张水印图" });
    if (path) await loadMark(path);
  } catch (e) {
    toast(String(e.message || e));
  }
});

// ── 添加图片 ─────────────────────────────────────────────────────────────────

$("addFiles").addEventListener("click", async () => {
  try {
    const path = await widget.shell.pick({ type: "file", filter: "images", title: "选图片" });
    if (path) await addPaths([path]);
  } catch (e) {
    toast(String(e.message || e));
  }
});

$("addFolder").addEventListener("click", async () => {
  try {
    const dir = await widget.shell.pick({ type: "folder", title: "选一个放图片的文件夹" });
    if (!dir) return;
    const listing = await widget.file.list(dir, { recursive: false });
    const paths = (listing.files || [])
      .filter((f) => !f.isDir && IMAGE_EXT.includes(extOf(f.path || f.name)))
      .map((f) => f.path);
    await addPaths(paths);
    if (!paths.length) toast("这个文件夹里没有图片");
  } catch (e) {
    toast(String(e.message || e));
  }
});

$("clear").addEventListener("click", () => {
  items = [];
  sel = -1;
  renderList();
  renderPreview();
});

// 拖放
document.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropEl.classList.add("hot");
});
document.addEventListener("dragleave", (e) => {
  if (e.relatedTarget) return;
  dropEl.classList.remove("hot");
});
document.addEventListener("drop", async (e) => {
  e.preventDefault();
  dropEl.classList.remove("hot");
  try {
    const paths = await widget.shell.paths(e.dataTransfer.files);
    const files = [];
    for (const p of paths || []) {
      if (IMAGE_EXT.includes(extOf(p))) files.push(p);
      else {
        try {
          const listing = await widget.file.list(p, { recursive: false });
          for (const f of listing.files || []) {
            if (!f.isDir && IMAGE_EXT.includes(extOf(f.path || f.name))) files.push(f.path);
          }
        } catch (err) {
          // 不是文件夹就算了
        }
      }
    }
    await addPaths(files);
  } catch (err) {
    toast(String(err.message || err));
  }
});

// ── 批量输出 ─────────────────────────────────────────────────────────────────

function join(dir, name) {
  return `${dir.replace(/[\\/]+$/, "")}\\${name}`;
}

function safeName(text) {
  return String(text || "").replace(/[\\/:*?"<>|]/g, "_").trim() || "image";
}

async function targetPath(dir, stem, ext) {
  for (let n = 0; n < 50; n += 1) {
    const name = n === 0 ? `${stem}.${ext}` : `${stem}-${n + 1}.${ext}`;
    const path = join(dir, name);
    if (!(await widget.file.exists(path))) return path;
  }
  return join(dir, `${stem}-${Date.now()}.${ext}`);
}

async function run() {
  if (running) {
    stopping = true;
    $("status").textContent = "正在收尾…";
    return;
  }
  if (!items.length) return toast("先添加图片");
  if (!o.dir) return toast("还没选保存目录");

  running = true;
  stopping = false;
  $("run").textContent = "停止";
  $("run").classList.add("ghost");
  $("clear").disabled = true;
  $("addFiles").disabled = true;
  $("addFolder").disabled = true;

  let ok = 0;
  let bad = 0;
  let lastOut = "";
  const total = items.length;

  for (let i = 0; i < total; i += 1) {
    if (stopping) break;
    const it = items[i];
    $("status").textContent = `${i + 1}/${total} · ${it.name}`;
    try {
      const data = await widget.file.read(it.path);
      const img = await decode(dataUrl(data.name, data.base64));
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);
      drawMark(ctx, canvas.width, canvas.height);

      const ext = o.format === "jpg" ? "jpg" : "png";
      const src = ext === "jpg" ? canvas.toDataURL("image/jpeg", clamp(o.quality, 60, 100) / 100) : canvas.toDataURL("image/png");
      const stem = safeName(baseName(it.name)) + (o.suffix || "");
      const out = await targetPath(o.dir, stem, ext);
      await widget.file.write(out, { dataUrl: src });
      ok += 1;
      lastOut = out;
    } catch (err) {
      bad += 1;
    }
    $("bar").style.width = `${Math.round(((i + 1) / total) * 100)}%`;
    await new Promise((r) => setTimeout(r, 0));
  }

  running = false;
  $("run").textContent = "保存到本地";
  $("run").classList.remove("ghost");
  $("addFiles").disabled = false;
  $("addFolder").disabled = false;
  renderList();

  const head = stopping ? "已停止" : "完成";
  $("status").textContent = `${head} ${ok} 张${bad ? `，失败 ${bad} 张` : ""}`;
  toast(`${head} ${ok} 张${bad ? `，失败 ${bad} 张` : ""}`);
  setTimeout(() => { $("bar").style.width = "0"; }, 1500);

  if (o.reveal && lastOut) {
    widget.shell.reveal(lastOut).catch(() => {});
  }
}

$("run").addEventListener("click", run);

// 输入框回车只做失焦，其余回车一律吞掉：系统对话框关掉后焦点回到页面，
// 回车会顺手点亮当时有焦点的按钮，最容易误触「保存到本地」。
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const t = e.target;
  if (t && t.tagName === "INPUT" && t.type !== "checkbox") {
    e.preventDefault();
    t.blur();
    return;
  }
  e.preventDefault();
});

let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    renderPreview();
    syncMore();
  }, 120);
});

// 参数面板放不下时，底部压一道浅影，提示还能往下滚
const sideEl = document.querySelector(".side");
function syncMore() {
  if (!sideEl) return;
  const rest = sideEl.scrollHeight - sideEl.clientHeight - sideEl.scrollTop;
  sideEl.classList.toggle("more", rest > 4);
}
if (sideEl) sideEl.addEventListener("scroll", syncMore);

// ── boot ─────────────────────────────────────────────────────────────────────

// 设置里的默认目录带 %USERPROFILE%，直接显示很别扭；能问到宿主就问一下真实路径
async function expandDir() {
  if (!o.dir || o.dir.indexOf("%") < 0) return;
  try {
    const listing = await widget.file.list(o.dir, { recursive: false });
    if (listing && listing.folder) {
      o.dir = listing.folder;
      paint();
      return;
    }
  } catch (e) {
    // 目录还没建出来之类，接着问设置
  }
  try {
    const listing = await widget.files.list("dir", { recursive: false });
    if (listing && listing.folder) {
      o.dir = listing.folder;
      paint();
    }
  } catch (e) {
    // 默认目录还没被用户选过时宿主会拒绝，保持原样即可
  }
}

async function boot() {
  const select = $("font");
  for (const [value, label] of FONTS) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = label;
    select.appendChild(opt);
  }

  const settings = widget.settings.get() || {};
  let stored = null;
  try {
    stored = await widget.storage.get(WM_KEY);
  } catch (e) {
    stored = null;
  }
  if (!stored || stored.v !== WM_VERSION) stored = null;
  o = { ...DEFAULTS, ...settings, ...(stored || {}) };
  o.dir = settings.dir || o.dir || "";
  paint();
  renderList();
  renderPreview();
  expandDir();
  syncMore();

  if (widget.settings.onChange) {
    widget.settings.onChange((s) => {
      const next = s || {};
      o.dir = next.dir || o.dir;
      if (next.format) o.format = next.format;
      if (next.quality) o.quality = next.quality;
      if (typeof next.suffix === "string") o.suffix = next.suffix;
      if (typeof next.reveal === "boolean") o.reveal = next.reveal;
      paint();
    });
  }

  if (o.markPath) {
    try {
      await loadMark(o.markPath);
    } catch (e) {
      o.markPath = "";
      markImg = null;
      paint();
    }
  }
}

boot();