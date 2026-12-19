// Shared constants, state helpers and URL builders for the Magik Load Image
// browser UI. ES module loaded alongside lightbox.js and browser.js.

export const NODE_CLASS = "MagikLoadImage";
export const RECENT_KEY = "magik.loadImage.recentFolders";
export const MAX_RECENT = 8;
export const BATCH_SEP = "\n";

// Soft thresholds for the large-batch warning. The estimate covers float32
// IMAGE (3 channels) + float32 MASK output bytes.
export const BATCH_WARN_COUNT = 50;
export const BATCH_WARN_BYTES = 1024 ** 3;

const CSS_HREF = new URL("magik.css", import.meta.url).href;
if (!document.querySelector(`link[href="${CSS_HREF}"]`)) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = CSS_HREF;
  document.head.appendChild(link);
}

export const THUMB_WIDTH = { "grid-s": 128, "grid-m": 240, "grid-l": 360, list: 72 };
export const SORTS = {
  "name-asc": { label: "Name ↑", fn: (a, b) => a.name.localeCompare(b.name) },
  "name-desc": { label: "Name ↓", fn: (a, b) => b.name.localeCompare(b.name) },
  "date-desc": { label: "Newest", fn: (a, b) => b.mtime - a.mtime },
  "date-asc": { label: "Oldest", fn: (a, b) => a.mtime - b.mtime },
  "size-desc": { label: "Largest", fn: (a, b) => b.size - a.size },
  "size-asc": { label: "Smallest", fn: (a, b) => a.size - b.size },
  "res-desc": { label: "Resolution ↓", fn: (a, b) => b.width * b.height - a.width * a.height },
  "res-asc": { label: "Resolution ↑", fn: (a, b) => a.width * a.height - b.width * b.height },
};
export const VIEWS = { "grid-s": "Grid S", "grid-m": "Grid M", "grid-l": "Grid L", list: "List" };
export const FILTERS = { all: "All", alpha: "Has alpha", noalpha: "No alpha" };

export function el(tag, cls, parent, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

export function fmtSize(n) {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
  return (n / 1024 / 1024 / 1024).toFixed(2) + " GB";
}

export function gcd(a, b) {
  return b ? gcd(b, a % b) : a;
}

export function ratioText(w, h) {
  const d = gcd(w, h) || 1;
  return `${w / d}:${h / d}`;
}

export function aspectBoxSize(w, h, maxW, maxH) {
  const s = Math.min(maxW / w, maxH / h);
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
}

export function getState(node) {
  const p = (node.properties ??= {});
  const defaults = {
    folder: "",
    sort: "name-asc",
    view: "grid-m",
    search: "",
    filter: "all",
    showPreview: true,
    maskPreview: false,
    selected: [],
  };
  if (!p.magik) p.magik = { ...defaults };
  for (const k of Object.keys(defaults)) if (!(k in p.magik)) p.magik[k] = defaults[k];
  return p.magik;
}

export function getRecents() {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export function pushRecent(folder) {
  const next = [folder, ...getRecents().filter((f) => f !== folder)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {}
}

export function splitRel(rel) {
  const i = rel.lastIndexOf("/");
  return i >= 0
    ? { filename: rel.slice(i + 1), subfolder: rel.slice(0, i) }
    : { filename: rel, subfolder: "" };
}

export function viewUrl(rel, channel) {
  const { filename, subfolder } = splitRel(rel);
  const q = new URLSearchParams({ filename, subfolder, type: "input" });
  if (channel) q.set("channel", channel);
  return "/view?" + q.toString();
}

export function thumbUrl(rel, w) {
  return `/magik/input/thumb?path=${encodeURIComponent(rel)}&w=${w}`;
}