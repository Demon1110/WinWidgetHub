const img = document.getElementById("thumb");
const meta = document.getElementById("meta");

widget.on("message", ({ channel, args }) => {
  if (channel === "progress") {
    const d = args && args[0];
    if (!d) return;
    if (d.thumb) img.src = d.thumb;
    meta.textContent = `已拼 ${d.rows} 像素`;
  } else if (channel === "hint") {
    meta.textContent = "滚动页面，正在等新内容…";
  }
});

document.getElementById("done").addEventListener("click", () => {
  widget.windows.post("shot", "longDone", {}).catch(() => {});
  widget.window.close().catch(() => {});
});

document.getElementById("cancel").addEventListener("click", () => {
  widget.windows.post("shot", "longCancel", {}).catch(() => {});
  widget.window.close().catch(() => {});
});