// Fullscreen lightbox for the Magik Load Image browser UI.
// ES module loaded alongside state.js and browser.js.

import { el, splitRel, viewUrl, fmtSize } from "./state.js";

let lightbox = null;

export function closeLightbox() {
  if (!lightbox) return;
  document.removeEventListener("keydown", lightbox.onKey);
  lightbox.box.remove();
  lightbox = null;
}

// Close the lightbox only if it was opened from the given node
// (used by node.onRemoved so one node's cleanup never closes another's).
export function closeLightboxFor(node) {
  if (lightbox?.node === node) closeLightbox();
}

export function openLightbox(node, rel) {
  const M = node.__magik;
  const list = [...M.grid.querySelectorAll(".magik-cell[data-rel]")].map((c) => c.dataset.rel);
  if (!list.length) return;
  let idx = Math.max(0, list.indexOf(rel));
  closeLightbox();
  const box = el("div", "magik-lightbox", document.body);
  const img = el("img", "", box);
  const bar = el("div", "magik-lb-bar", box);
  const prev = el("button", "magik-lb-btn magik-lb-prev", box, "‹");
  const next = el("button", "magik-lb-btn magik-lb-next", box, "›");
  const close = el("button", "magik-lb-close", box, "✕");
  const show = () => {
    const r = list[idx];
    img.src = viewUrl(r);
    const im = (M.data.images || []).find((x) => x.rel === r);
    bar.textContent = im
      ? `${splitRel(r).filename} — ${im.width} × ${im.height} — ${im.format} — ${fmtSize(im.size)}`
      : splitRel(r).filename;
  };
  prev.addEventListener("click", () => {
    idx = (idx - 1 + list.length) % list.length;
    show();
  });
  next.addEventListener("click", () => {
    idx = (idx + 1) % list.length;
    show();
  });
  close.addEventListener("click", closeLightbox);
  box.addEventListener("click", (e) => {
    if (e.target === box) closeLightbox();
  });
  const onKey = (e) => {
    if (e.key === "Escape") closeLightbox();
    else if (e.key === "ArrowLeft") prev.click();
    else if (e.key === "ArrowRight") next.click();
  };
  document.addEventListener("keydown", onKey);
  lightbox = { box, onKey, node };
  show();
}