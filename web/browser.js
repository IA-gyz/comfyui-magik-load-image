// Magik Load Image browser UI + ComfyUI extension registration.
// ES module loaded alongside state.js and lightbox.js.

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import {
  NODE_CLASS,
  BATCH_SEP,
  BATCH_WARN_COUNT,
  BATCH_WARN_BYTES,
  THUMB_WIDTH,
  SORTS,
  VIEWS,
  FILTERS,
  el,
  fmtSize,
  ratioText,
  aspectBoxSize,
  getState,
  getRecents,
  pushRecent,
  splitRel,
  viewUrl,
  thumbUrl,
} from "./state.js";
import { openLightbox, closeLightboxFor } from "./lightbox.js";

function buildBrowser(node) {
  const imageWidget = node.widgets?.find((w) => w.name === "image");
  if (imageWidget) imageWidget.computeSize = () => [0, -4];

  const state = getState(node);
  const M = (node.__magik = {
    state,
    imageWidget,
    data: { images: [], folders: [] },
    cursor: -1,
    anchorRel: "",
  });

  const root = el("div", "magik-browser");
  root.tabIndex = 0;

  const toolbar = el("div", "magik-toolbar", root);
  const search = el("input", "magik-search", toolbar);
  search.type = "search";
  search.placeholder = "Search…";
  search.value = state.search;

  const filterSel = el("select", "magik-filter", toolbar);
  for (const [v, label] of Object.entries(FILTERS)) {
    const o = el("option", "", filterSel, label);
    o.value = v;
  }
  filterSel.value = state.filter;
  filterSel.title = "Filter by alpha channel";

  const sortSel = el("select", "magik-sort", toolbar);
  for (const [v, s] of Object.entries(SORTS)) {
    const o = el("option", "", sortSel, s.label);
    o.value = v;
  }
  sortSel.value = state.sort;
  sortSel.title = "Sort";

  const viewSel = el("select", "magik-view", toolbar);
  for (const [v, label] of Object.entries(VIEWS)) {
    const o = el("option", "", viewSel, label);
    o.value = v;
  }
  viewSel.value = state.view;
  viewSel.title = "View";

  const refreshBtn = el("button", "magik-btn", toolbar, "⟳");
  refreshBtn.title = "Refresh";
  const uploadBtn = el("button", "magik-btn", toolbar, "⬆");
  uploadBtn.title = "Upload image(s) into the current folder";
  const randomBtn = el("button", "magik-btn", toolbar, "🎲");
  randomBtn.title = "Select a random image";
  const previewBtn = el("button", "magik-btn", toolbar, "👁");
  previewBtn.title = "Toggle preview";
  const maskBtn = el("button", "magik-btn", toolbar, "α");
  maskBtn.title = "Toggle mask (alpha channel) preview";

  const fileInput = el("input", "magik-file", toolbar);
  fileInput.type = "file";
  fileInput.accept = "image/*";
  fileInput.multiple = true;
  fileInput.style.display = "none";

  const folderBar = el("div", "magik-folders", root);
  const crumbs = el("div", "magik-crumbs", folderBar);
  const recentWrap = el("div", "magik-recent", folderBar);

  const grid = el("div", `magik-grid ${state.view}`, root);
  M.grid = grid;

  const status = el("div", "magik-status", root);
  const count = el("span", "magik-count", status);
  const selLabel = el("span", "magik-sel", status);
  M.count = count;
  M.selLabel = selLabel;

  const preview = el("div", "magik-preview", root);
  const pimg = el("img", "magik-pimg", preview);
  pimg.alt = "preview";
  const pres = el("span", "magik-res", preview);
  const pname = el("span", "magik-pname", preview);
  M.preview = preview;
  M.pimg = pimg;
  M.pres = pres;
  M.pname = pname;
  preview.style.display = state.showPreview ? "" : "none";

  node.addDOMWidget("magik_browser", "div", root, {
    hideOnZoom: false,
    getValue: () => "",
    setValue: () => {},
  });

  const origComputeSize = node.computeSize?.bind(node);
  node.computeSize = function (out) {
    const size = origComputeSize ? origComputeSize(out) : [460, 520];
    size[0] = Math.max(size[0], 460);
    return size;
  };
  node.setSize(node.computeSize());

  const visibleImages = () => {
    const q = state.search.trim().toLowerCase();
    const list = (M.data.images || []).filter((im) => {
      if (q && !im.name.toLowerCase().includes(q)) return false;
      if (state.filter === "alpha" && !im.has_alpha) return false;
      if (state.filter === "noalpha" && im.has_alpha) return false;
      return true;
    });
    const sorter = SORTS[state.sort] ?? SORTS["name-asc"];
    return [...list].sort(sorter.fn);
  };

  // Rough RAM estimate for the selected batch: float32 IMAGE (3 channels)
  // plus float32 MASK per pixel. Based on current-folder metadata only, so
  // it underestimates animated files and selections from other folders.
  function batchWarning() {
    let bytes = 0;
    for (const rel of state.selected) {
      const im = (M.data.images || []).find((x) => x.rel === rel);
      if (im) bytes += im.width * im.height * 3 * 4 + im.width * im.height * 4;
    }
    const parts = [];
    if (state.selected.length > BATCH_WARN_COUNT) parts.push(`${state.selected.length} images`);
    if (bytes > BATCH_WARN_BYTES) parts.push(`≈ ${fmtSize(bytes)} RAM`);
    return parts.length ? `⚠ large batch: ${parts.join(", ")}` : null;
  }

  function updateStatus() {
    const total = (M.data.images || []).length;
    const shown = grid.querySelectorAll(".magik-cell[data-rel]").length;
    count.textContent = M.data.error ? "error" : `${shown}/${total} images`;
    // The warning applies to any selection size: a single very large image
    // can produce the same output footprint as a big batch.
    const warn = batchWarning();
    if (state.selected.length === 1) {
      const im = (M.data.images || []).find((x) => x.rel === state.selected[0]);
      selLabel.textContent = im ? `${im.name} — ${im.width} × ${im.height}` : state.selected[0];
      if (warn) selLabel.textContent += ` — ${warn}`;
      selLabel.classList.toggle("magik-warn", !!warn);
    } else if (state.selected.length > 1) {
      selLabel.textContent = `${state.selected.length} selected (batch)`;
      if (warn) selLabel.textContent += ` — ${warn}`;
      selLabel.classList.toggle("magik-warn", !!warn);
    } else {
      selLabel.textContent = "nothing selected";
      selLabel.classList.remove("magik-warn");
    }
  }

  function updatePreview() {
    const rel = state.selected[0];
    if (!rel) {
      preview.style.display = "none";
      return;
    }
    preview.style.display = state.showPreview ? "" : "none";
    const im = (M.data.images || []).find((x) => x.rel === rel);
    pimg.src = viewUrl(rel, state.maskPreview ? "a" : "rgb");
    pres.textContent = im ? `${im.width} × ${im.height}` : "";
    pname.textContent =
      (state.maskPreview ? "mask: " : "") +
      splitRel(rel).filename +
      (state.selected.length > 1 ? ` (+${state.selected.length - 1})` : "");
  }

  function applySelection() {
    const rels = state.selected;
    if (imageWidget) {
      const value = rels.join(BATCH_SEP);
      imageWidget.value = value;
      const values = imageWidget.options?.values;
      if (Array.isArray(values) && value && !values.includes(value)) values.push(value);
      imageWidget.callback?.(value);
    }
    for (const c of grid.querySelectorAll(".magik-cell[data-rel]")) {
      c.classList.toggle("magik-selected", rels.includes(c.dataset.rel));
    }
    updateStatus();
    updatePreview();
    app.canvas?.setDirty(true, true);
  }

  function renderGrid() {
    grid.innerHTML = "";
    M.cursor = -1;
    for (const f of M.data.folders || []) {
      const tile = el("div", "magik-cell magik-folder-tile", grid);
      el("span", "magik-folder-icon", tile, "📁");
      el("span", "magik-name", tile, f.split("/").pop());
      tile.title = f;
      tile.addEventListener("click", () => loadFolder(f));
    }
    const images = visibleImages();
    if (!(M.data.folders || []).length && !images.length) {
      el("div", "magik-empty", grid, M.data.error ? `Error: ${M.data.error}` : "No images in this folder");
    }
    for (const im of images) {
      const cell = el("div", "magik-cell", grid);
      cell.dataset.rel = im.rel;
      const tw = el("div", "magik-thumb", cell);
      const img = el("img", "", tw);
      img.loading = "lazy";
      img.draggable = false;
      img.alt = im.name;
      img.src = thumbUrl(im.rel, THUMB_WIDTH[state.view] ?? 240);
      img.onerror = () => {
        img.onerror = null;
        img.src = viewUrl(im.rel) + "&preview=webp;60";
      };
      el("span", "magik-res", tw, `${im.width} × ${im.height}`);
      if (im.has_alpha) el("span", "magik-alpha", tw, "α");
      const ar = el("span", "magik-ar", tw);
      ar.title = `${ratioText(im.width, im.height)} (${im.width}×${im.height})`;
      const arBox = el("i", "magik-ar-box", ar);
      const [arW, arH] = aspectBoxSize(im.width, im.height, 22, 14);
      arBox.style.width = arW + "px";
      arBox.style.height = arH + "px";
      el("span", "magik-name", cell, im.name);
      cell.title = `${im.name} — ${im.width}×${im.height}, ${im.format}, ${fmtSize(im.size)}`;
      cell.addEventListener("click", (e) => {
        const images = visibleImages();
        const idx = images.findIndex((x) => x.rel === im.rel);
        const anchorIdx = images.findIndex((x) => x.rel === M.anchorRel);
        if (e.shiftKey && anchorIdx >= 0 && idx >= 0) {
          const [lo, hi] = anchorIdx < idx ? [anchorIdx, idx] : [idx, anchorIdx];
          const range = images.slice(lo, hi + 1).map((x) => x.rel);
          if (e.ctrlKey || e.metaKey) {
            state.selected = [...new Set([...state.selected, ...range])];
          } else {
            state.selected = range;
          }
        } else if (e.ctrlKey || e.metaKey) {
          const i = state.selected.indexOf(im.rel);
          if (i >= 0) state.selected.splice(i, 1);
          else state.selected.push(im.rel);
          M.anchorRel = im.rel;
        } else {
          state.selected = [im.rel];
          M.anchorRel = im.rel;
        }
        applySelection();
      });
      cell.addEventListener("dblclick", () => openLightbox(node, im.rel));
    }
    updateStatus();
  }

  // --- drag marquee multi-selection ---
  // mousedown anywhere in the grid arms a drag; past a small threshold it
  // becomes a marquee that selects every intersecting cell on release.
  let drag = null;
  let suppressClick = false;

  function marqueeRect() {
    return {
      x: Math.min(drag.startX, drag.curX),
      y: Math.min(drag.startY, drag.curY),
      w: Math.abs(drag.curX - drag.startX),
      h: Math.abs(drag.curY - drag.startY),
    };
  }

  function onDragMove(e) {
    if (!drag) return;
    const gRect = grid.getBoundingClientRect();
    drag.curX = e.clientX - gRect.left + grid.scrollLeft;
    drag.curY = e.clientY - gRect.top + grid.scrollTop;
    if (!drag.active) {
      if (Math.abs(drag.curX - drag.startX) < 4 && Math.abs(drag.curY - drag.startY) < 4) return;
      drag.active = true;
      drag.overlay = el("div", "magik-marquee", grid);
    }
    const r = marqueeRect();
    drag.overlay.style.left = r.x + "px";
    drag.overlay.style.top = r.y + "px";
    drag.overlay.style.width = r.w + "px";
    drag.overlay.style.height = r.h + "px";
    e.preventDefault();
  }

  function onDragEnd() {
    window.removeEventListener("mousemove", onDragMove);
    window.removeEventListener("mouseup", onDragEnd);
    if (drag?.active) {
      const r = marqueeRect();
      const gRect = grid.getBoundingClientRect();
      const vx = r.x - grid.scrollLeft + gRect.left;
      const vy = r.y - grid.scrollTop + gRect.top;
      const vx2 = vx + r.w;
      const vy2 = vy + r.h;
      const hits = [];
      for (const c of grid.querySelectorAll(".magik-cell[data-rel]")) {
        const cr = c.getBoundingClientRect();
        if (cr.right >= vx && cr.left <= vx2 && cr.bottom >= vy && cr.top <= vy2) hits.push(c.dataset.rel);
      }
      state.selected = drag.additive ? [...new Set([...state.selected, ...hits])] : hits;
      drag.overlay.remove();
      suppressClick = true;
      applySelection();
    }
    drag = null;
  }

  grid.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    const gRect = grid.getBoundingClientRect();
    drag = {
      startX: e.clientX - gRect.left + grid.scrollLeft,
      startY: e.clientY - gRect.top + grid.scrollTop,
      curX: e.clientX - gRect.left + grid.scrollLeft,
      curY: e.clientY - gRect.top + grid.scrollTop,
      additive: e.ctrlKey || e.metaKey,
      active: false,
      overlay: null,
    };
    window.addEventListener("mousemove", onDragMove);
    window.addEventListener("mouseup", onDragEnd);
  });
  // Swallow the click that follows a marquee drag so it does not re-select
  // the single cell under the cursor.
  grid.addEventListener(
    "click",
    (e) => {
      if (suppressClick) {
        e.stopPropagation();
        e.preventDefault();
        suppressClick = false;
      }
    },
    true
  );

  function renderCrumbs() {
    crumbs.innerHTML = "";
    const rootBtn = el("button", "magik-crumb", crumbs, "input");
    rootBtn.addEventListener("click", () => loadFolder(""));
    const parts = state.folder ? state.folder.split("/") : [];
    parts.forEach((p, i) => {
      el("span", "magik-crumb-sep", crumbs, "/");
      const b = el("button", "magik-crumb", crumbs, p);
      const prefix = parts.slice(0, i + 1).join("/");
      b.addEventListener("click", () => loadFolder(prefix));
    });
  }

  function renderRecents() {
    recentWrap.innerHTML = "";
    const recents = getRecents();
    if (!recents.length) return;
    el("span", "magik-recent-label", recentWrap, "Recent:");
    for (const f of recents) {
      const chip = el("button", "magik-recent-chip", recentWrap, f === "" ? "input" : f);
      chip.title = f === "" ? "input (root folder)" : f;
      chip.addEventListener("click", () => loadFolder(f));
    }
  }

  async function loadFolder(folder) {
    state.folder = folder;
    pushRecent(folder);
    renderCrumbs();
    renderRecents();
    M.data.error = null;
    updateStatus();
    try {
      const res = await api.fetchApi(`/magik/input/list?folder=${encodeURIComponent(folder)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      M.data = await res.json();
      M.data.error = null;
    } catch (err) {
      M.data = { images: [], folders: [], error: String(err) };
    }
    renderGrid();
  }

  async function uploadFiles(files) {
    let last = null;
    const failed = [];
    for (const file of files) {
      selLabel.textContent = `Uploading ${file.name}…`;
      try {
        const fd = new FormData();
        fd.append("image", file, file.name);
        fd.append("type", "input");
        fd.append("subfolder", state.folder);
        // No "overwrite" field: ComfyUI core's collision protection applies.
        // An identical-hash re-upload is a no-op; different content is saved
        // as "name (1).ext". UX tradeoff: re-uploading an edited same-name
        // file now creates a suffixed copy instead of replacing the original.
        // This restores core's protected behavior.
        const res = await api.fetchApi("/upload/image", { method: "POST", body: fd });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        last = data.subfolder ? `${data.subfolder}/${data.name}` : data.name;
      } catch (err) {
        failed.push(`${file.name} (${err})`);
      }
    }
    await loadFolder(state.folder);
    if (last) {
      state.selected = [last];
      M.anchorRel = last;
      applySelection();
    }
    if (failed.length) {
      // loadFolder -> renderGrid -> updateStatus (and applySelection) rewrite
      // selLabel, so restore the failure summary last: partial upload failures
      // stay visible after the grid finishes reloading instead of vanishing.
      selLabel.textContent = `Upload failed: ${failed.join(", ")}`;
      selLabel.classList.add("magik-warn");
    }
  }

  function onKeyDown(e) {
    if (e.key === "/" && document.activeElement !== search) {
      e.preventDefault();
      search.focus();
      return;
    }
    const cells = [...grid.querySelectorAll(".magik-cell[data-rel]")];
    if (!cells.length) return;
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const cols = Math.max(1, Math.floor(grid.clientWidth / 140));
      if (M.cursor < 0) M.cursor = 0;
      else if (e.key === "ArrowRight") M.cursor = Math.min(cells.length - 1, M.cursor + 1);
      else if (e.key === "ArrowLeft") M.cursor = Math.max(0, M.cursor - 1);
      else if (e.key === "ArrowDown") M.cursor = Math.min(cells.length - 1, M.cursor + cols);
      else if (e.key === "ArrowUp") M.cursor = Math.max(0, M.cursor - cols);
      cells.forEach((c, i) => c.classList.toggle("magik-cursor", i === M.cursor));
      cells[M.cursor].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && M.cursor >= 0) {
      e.preventDefault();
      const rel = cells[M.cursor].dataset.rel;
      if (e.ctrlKey || e.metaKey) {
        const i = state.selected.indexOf(rel);
        if (i >= 0) state.selected.splice(i, 1);
        else state.selected.push(rel);
      } else {
        state.selected = [rel];
        M.anchorRel = rel;
      }
      applySelection();
    }
  }

  let searchTimer = null;
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = search.value;
      renderGrid();
    }, 150);
  });
  filterSel.addEventListener("change", () => {
    state.filter = filterSel.value;
    renderGrid();
  });
  sortSel.addEventListener("change", () => {
    state.sort = sortSel.value;
    renderGrid();
  });
  viewSel.addEventListener("change", () => {
    state.view = viewSel.value;
    grid.className = `magik-grid ${state.view}`;
    renderGrid();
  });
  refreshBtn.addEventListener("click", () => loadFolder(state.folder));
  uploadBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    uploadFiles([...fileInput.files]);
    fileInput.value = "";
  });
  randomBtn.addEventListener("click", () => {
    const list = visibleImages();
    if (list.length) {
      state.selected = [list[Math.floor(Math.random() * list.length)].rel];
      M.anchorRel = state.selected[0];
      applySelection();
    }
  });
  previewBtn.addEventListener("click", () => {
    state.showPreview = !state.showPreview;
    updatePreview();
  });
  maskBtn.addEventListener("click", () => {
    state.maskPreview = !state.maskPreview;
    updatePreview();
  });

  root.addEventListener("dragover", (e) => {
    e.preventDefault();
    root.classList.add("magik-dragover");
  });
  root.addEventListener("dragleave", () => root.classList.remove("magik-dragover"));
  root.addEventListener("drop", (e) => {
    e.preventDefault();
    root.classList.remove("magik-dragover");
    const fs = [...(e.dataTransfer?.files ?? [])];
    if (fs.length) uploadFiles(fs);
  });
  root.addEventListener("paste", (e) => {
    const fs = [...(e.clipboardData?.files ?? [])];
    if (fs.length) {
      e.preventDefault();
      uploadFiles(fs);
    }
  });
  root.addEventListener("keydown", onKeyDown);

  const prevOnRemoved = node.onRemoved?.bind(node);
  node.onRemoved = function (...args) {
    prevOnRemoved?.(...args);
    closeLightboxFor(node);
  };

  M.loadFolder = loadFolder;
  M.applySelection = applySelection;
  M.renderGrid = renderGrid;
  renderCrumbs();
  renderRecents();
}

function initMagik(node) {
  if (node.__magik || !node.graph) return false;
  buildBrowser(node);
  const state = getState(node);
  const w = node.widgets?.find((x) => x.name === "image");
  const v = String(w?.value ?? "");
  if (v) state.selected = v.split(BATCH_SEP).map((s) => s.trim()).filter(Boolean);
  node.__magik.loadFolder(state.folder).then(() => node.__magik.applySelection());
  return true;
}

app.registerExtension({
  name: "magik.loadImage",
  // Frontend >= 1.61 (ComfyUI 0.49.x) invokes this hook as
  // (nodeType, nodeData): nodeType is the ComfyNode-derived class (its
  // .name is the shared base-class name, NOT the node type), nodeData is
  // the node def. Same convention as the other Magik packs.
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== NODE_CLASS) return;

    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      onNodeCreated?.apply(this, arguments);
      const node = this;
      queueMicrotask(() => {
        if (!initMagik(node)) node.__magikPending = true;
      });
    };

    const onConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function (...args) {
      onConfigure?.apply(this, args);
      if (this.__magikPending) {
        this.__magikPending = false;
        const node = this;
        queueMicrotask(() => initMagik(node));
      }
    };
  },
});