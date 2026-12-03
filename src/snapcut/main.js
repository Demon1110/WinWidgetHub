const t = widget.t;
const $ = (id) => document.getElementById(id);

const DEFAULTS = {
  dir: "%USERPROFILE%\\Pictures\\SnapCut",
  format: "png",
  copyAfter: true,
  revealAfter: false,
  color: "#ff3b30",
  stroke: "4",
};

const COLORS = ["#ff3b30", "#ff9500", "#ffd60a", "#34c759", "#0a84ff", "#ffffff", "#000000"];

let opts = { ...DEFAULTS };
let recentShot = null;

const shootBtn = $("shoot");
const hotkeyLabel = $("hotkey");
const gear = $("gear");
const panel = $("settings");
const toast = $("toast");

function toastSay(text) {
  toast.textContent = text;
  toast.hidden = false;
  clearTimeout(toastSay.timer);
  toastSay.timer = setTimeout(() => { toast.hidden = true; }, 2000);
}

// ── the panel ───────────────────────────────────────────────────────────────

function syncPanel() {
  $("dir").value = opts.dir || "";
  for (const b of $("format").querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === opts.format);
  $("copyAfter").checked = !!opts.copyAfter;
  $("revealAfter").checked = !!opts.revealAfter;
  for (const b of $("stroke").querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === String(opts.stroke));
  for (const s of $("swatches").querySelectorAll(".swatch")) s.classList.toggle("on", s.dataset.color === opts.color);
}

function save(key, value) {
  opts[key] = value;
  widget.settings.set(key, value).catch((e) => toastSay(String(e.message || e)));
  syncPanel();
}

for (const c of COLORS) {
  const b = document.createElement("button");
  b.className = "swatch";
  b.dataset.color = c;
  b.style.background = c;
  b.title = c;
  b.addEventListener("click", () => save("color", c));
  $("swatches").appendChild(b);
}

gear.addEventListener("click", () => {
  const open = panel.hidden;
  panel.hidden = !open;
  gear.classList.toggle("on", open);
});

$("format").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) save("format", b.dataset.v);
});

$("stroke").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) save("stroke", b.dataset.v);
});

$("copyAfter").addEventListener("change", (e) => save("copyAfter", e.target.checked));
$("revealAfter").addEventListener("change", (e) => save("revealAfter", e.target.checked));

$("pickDir").addEventListener("click", async () => {
  try {
    const picked = await widget.files.pick("dir");
    if (picked) save("dir", picked);
  } catch (e) {
    toastSay(String(e.message || e));
  }
});

$("setHotkey").addEventListener("click", () => {
  widget.redirect.hotkey("tool.snapcut").catch(() => {});
});

$("openDir").addEventListener("click", () => {
  const dir = (recentShot && recentShot.dir) || opts.dir;
  if (!dir) return toastSay(t({ "zh-TW": "還沒設定目錄", "zh-CN": "还没设置目录", en: "No folder yet" }));
  widget.shell.launch(dir).catch((e) => toastSay(String(e.message || e)));
});

// ── the global key ──────────────────────────────────────────────────────────

async function refreshHotkey() {
  let keys = "";
  try {
    keys = await widget.redirect.hotkeyGet("tool.snapcut");
  } catch (e) {
    keys = "";
  }
  hotkeyLabel.textContent = keys || t({ "zh-TW": "未設定快捷鍵", "zh-CN": "未设置快捷键", en: "No shortcut" });
  $("hkField").value = keys || "";
}

// ── shooting ────────────────────────────────────────────────────────────────

let displayCache = [];

async function shoot(longMode) {
  let displays = [];
  let cursor = null;
  try {
    displays = await widget.screen.displays();
    cursor = await widget.screen.cursor();
  } catch (e) {
    toastSay(String(e.message || e));
    return;
  }
  displayCache = displays;
  if (!displays.length) {
    toastSay(t({ "zh-TW": "找不到螢幕", "zh-CN": "找不到屏幕", en: "No display found" }));
    return;
  }

  // The screen under the cursor, so the user does not have to pick one first.
  let target = displays.find((d) => d.primary) || displays[0];
  if (cursor) {
    const hit = displays.find((d) => {
      const b = d.bounds || {};
      return cursor.x >= b.x && cursor.x < b.x + b.width && cursor.y >= b.y && cursor.y < b.y + b.height;
    });
    if (hit) target = hit;
  }

  // Hiding the studio first: the overlay must photograph the screen without it.
  await widget.window.hide().catch(() => {});
  await new Promise((r) => setTimeout(r, 160));

  const b = target.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
  let win;
  try {
    win = await widget.windows.open({
      key: "shot",
      reuse: false,
      html: `overlay.html?d=${encodeURIComponent(target.id)}&long=${longMode ? 1 : 0}`,
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height,
      title: "SnapCut",
      frame: false,
      transparent: true,
      rounded: false,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      closeOnEsc: true,
      backgroundColor: "#00000000",
    });
  } catch (e) {
    await widget.window.show().catch(() => {});
    toastSay(String(e.message || e));
    return;
  }

  const back = async () => {
    await widget.window.show().catch(() => {});
    await widget.window.focus().catch(() => {});
  };
  win.on("closed", back);
}

shootBtn.addEventListener("click", () => shoot(false));
$("longShot").addEventListener("click", () => shoot(true));

// the host's global shortcut lands here
if (widget.on) {
  widget.on("capture", () => shoot(false));
}

// the overlay hands its last shot back so this page can show it
if (widget.windows && widget.windows.on) {
  widget.windows.on("message", ({ channel, args }) => {
    if (channel !== "shot") return;
    recentShot = (args && args[0]) || null;
    renderRecent();
  });
}

// ── the last shot ───────────────────────────────────────────────────────────

function renderRecent() {
  const box = $("recentBox");
  if (!recentShot || !recentShot.thumb) {
    box.innerHTML = `<span class="empty">${t({ "zh-TW": "還沒有截過圖", "zh-CN": "还没有截过图", en: "Nothing yet" })}</span>`;
    $("recentMeta").textContent = "";
    return;
  }
  box.innerHTML = "";
  const img = document.createElement("img");
  img.src = recentShot.thumb;
  img.title = recentShot.path || "";
  img.addEventListener("click", () => {
    if (recentShot.path) widget.shell.reveal(recentShot.path).catch(() => {});
  });
  box.appendChild(img);
  $("recentMeta").textContent = recentShot.size ? `${recentShot.size}` : "";
}

// ── boot ────────────────────────────────────────────────────────────────────

opts = { ...DEFAULTS, ...(widget.settings.get() || {}) };
syncPanel();
renderRecent();
refreshHotkey();
if (widget.settings.onChange) {
  widget.settings.onChange((s) => {
    opts = { ...opts, ...(s || {}) };
    syncPanel();
    refreshHotkey();
  });
}
widget.window.onShow && widget.window.onShow(() => refreshHotkey());