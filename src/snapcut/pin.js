const img = document.getElementById("shot");
let opacity = 1;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

widget.on("message", ({ channel, args }) => {
  if (channel !== "pin") return;
  const data = args && args[0];
  if (!data || !data.url) return;
  img.src = data.url;
});

// Ask the overlay that spawned us for the pixels (it may have sent them before we were ready).
widget.windows.post("shot", "pinReady", {}).catch(() => {});

img.addEventListener("wheel", async (e) => {
  e.preventDefault();
  try {
    if (e.ctrlKey) {
      opacity = clamp(opacity - Math.sign(e.deltaY) * 0.08, 0.15, 1);
      img.style.opacity = String(opacity);
      return;
    }
    const size = await widget.window.getSize();
    const w = Number(size && size.width) || img.clientWidth;
    const h = Number(size && size.height) || img.clientHeight;
    const factor = Math.exp(-e.deltaY * 0.0015);
    const nw = Math.round(clamp(w * factor, 40, 6000));
    const nh = Math.max(20, Math.round((nw * h) / Math.max(1, w)));
    await widget.window.setSize(nw, nh);
  } catch (err) {
    /* the window is gone */
  }
}, { passive: false });

img.addEventListener("dblclick", () => widget.window.close().catch(() => {}));