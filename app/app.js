"use strict";

const root = document.getElementById("root");

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "class") node.className = value;
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat());
  return node;
}

const ICONS = {
  book: "M2 3.5h4.5A1.5 1.5 0 0 1 8 5v8a1.5 1.5 0 0 0-1.5-1.5H2z M14 3.5H9.5A1.5 1.5 0 0 0 8 5v8a1.5 1.5 0 0 1 1.5-1.5H14z",
  check: "M3.5 8.5l3 3 6-6.5",
  circle: "M8 2.5a5.5 5.5 0 1 0 0 11a5.5 5.5 0 1 0 0-11",
  chevron: "M6 4l4 4-4 4",
  flag: "M3.5 14V2.5h8.5l-1.5 3.25L12 9H3.5",
  undo: "M4 6h5.5a3.5 3.5 0 1 1 0 7H6 M6.5 3.5L4 6l2.5 2.5",
  arrowLeft: "M12.5 8H3.5 M7 4.5L3.5 8 7 11.5",
  arrowRight: "M3.5 8h9 M9 4.5L12.5 8 9 11.5",
  mic: "M8 2.5a2 2 0 0 1 2 2v3.5a2 2 0 0 1-4 0V4.5a2 2 0 0 1 2-2z M4.5 8a3.5 3.5 0 0 0 7 0 M8 11.5v2.5 M6 14h4",
  square: "M4.5 4.5h7v7h-7z",
};

function icon(name, extraClass = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", extraClass ? `icon ${extraClass}` : "icon");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name] || "");
  svg.appendChild(path);
  return svg;
}

function plural(n, one, few, many) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 19) return `${n} ${many}`;
  if (last === 1) return `${n} ${one}`;
  if (last >= 2 && last <= 4) return `${n} ${few}`;
  return `${n} ${many}`;
}

function topNav(active, wide = false) {
  const links = [
    ["tasks", "/", "Задания"],
    ["tips", "/?view=tips", "Советы"],
    ["stats", "/?view=stats", "Прогресс"],
  ];
  return el("header", { class: "topnav" },
    el("div", { class: `topnav-inner${wide ? " wide" : ""}` },
      el("a", { class: "brand", href: "/" },
        icon("book"),
        el("span", {}, "IELTS"),
        el("span", { class: "brand-tag" }, "Academic")),
      el("nav", { class: "nav-links", "aria-label": "Разделы" }, links.map(([id, href, label]) =>
        el("a", { href, "aria-current": active === id ? "page" : "false" }, label)))));
}

function renderPage(active, wide, ...children) {
  root.replaceChildren(
    topNav(active, wide),
    el("main", { class: `page${wide ? " wide" : ""}` }, ...children));
}

const stateKey = (id) => `ielts:${id}`;

function loadState(id) {
  try {
    return JSON.parse(localStorage.getItem(stateKey(id))) || { answers: {} };
  } catch {
    return { answers: {} };
  }
}

function saveState(id, state) {
  try {
    localStorage.setItem(stateKey(id), JSON.stringify(state));
  } catch {
    // Черновик не сохранился: задание всё равно можно сдать
  }
}

function clearState(id) {
  try {
    localStorage.removeItem(stateKey(id));
  } catch {
    // Нечего очищать
  }
}

const countWords = (text) => text.trim().split(/\s+/).filter(Boolean).length;

function expandOptions(options) {
  const range = typeof options === "string" && options.match(/^([A-Z])-([A-Z])$/);
  if (!range) return options;
  const result = [];
  for (let c = range[1].charCodeAt(0); c <= range[2].charCodeAt(0); c++) result.push(String.fromCharCode(c));
  return result;
}

function answerKeys(task) {
  return task.groups.flatMap((group) => {
    if (group.type === "essay") return [group.key];
    const keys = [];
    for (let n = group.from; n <= group.to; n++) keys.push(String(n));
    return keys;
  });
}

function formatTime(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

let pdfLibrary = null;
const pdfCache = new Map();
let viewCleanups = [];
const unloadGuards = new Set();

window.addEventListener("beforeunload", (event) => {
  if ([...unloadGuards].some((check) => check())) {
    event.preventDefault();
    event.returnValue = "";
  }
});

function onViewCleanup(fn) {
  viewCleanups.push(fn);
}

function addUnloadGuard(check) {
  unloadGuards.add(check);
  onViewCleanup(() => unloadGuards.delete(check));
}

function runViewCleanups() {
  while (viewCleanups.length) {
    try { viewCleanups.pop()(); } catch {}
  }
}

function isEditableTarget(target) {
  return Boolean(target?.closest?.("input, textarea, select, [contenteditable]"));
}

function loadPdfLibrary() {
  pdfLibrary ||= import("/vendor/pdf.min.mjs").then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
    return lib;
  });
  return pdfLibrary;
}

function openPdfDocument(pdfName) {
  if (!pdfCache.has(pdfName)) {
    const promise = loadPdfLibrary()
      .then((lib) => lib.getDocument({ url: `/books/${encodeURIComponent(pdfName)}` }).promise)
      .catch((error) => {
        pdfCache.delete(pdfName);
        throw error;
      });
    pdfCache.set(pdfName, promise);
  }
  return pdfCache.get(pdfName);
}

// Перетаскиваемый разделитель между PDF и правой панелью
function createSplit(pdfPane, aside, modeKey) {
  const storageKey = `ielts:split:${modeKey}`;
  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (saved >= 280 && saved <= 1000) aside.style.width = `${saved}px`;
  } catch {}

  const handle = el("div", {
    class: "splitter",
    role: "separator",
    "aria-orientation": "vertical",
    "aria-label": "Изменить ширину панели",
    title: "Потяни, чтобы изменить ширину (двойной клик — сбросить)",
    tabindex: 0,
  });
  const split = el("div", { class: "split" }, pdfPane, handle, aside);

  const clampWidth = (px) => {
    const max = Math.max(320, Math.round(split.getBoundingClientRect().width * 0.72));
    return Math.max(280, Math.min(max, Math.round(px)));
  };
  const applyWidth = (px, persist) => {
    const clamped = clampWidth(px);
    aside.style.width = `${clamped}px`;
    if (persist) {
      try { localStorage.setItem(storageKey, String(clamped)); } catch {}
    }
  };

  let dragging = false;
  handle.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    dragging = true;
    handle.classList.add("dragging");
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", (event) => {
    if (!dragging || !event.isPrimary) return;
    const rect = split.getBoundingClientRect();
    applyWidth(rect.right - event.clientX, false);
  });
  const stopDrag = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove("dragging");
    const width = aside.getBoundingClientRect().width;
    if (width >= 280) {
      try { localStorage.setItem(storageKey, String(Math.round(width))); } catch {}
    }
  };
  handle.addEventListener("pointerup", stopDrag);
  handle.addEventListener("lostpointercapture", stopDrag);
  handle.addEventListener("dblclick", () => {
    aside.style.width = "";
    try { localStorage.removeItem(storageKey); } catch {}
  });
  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" ? 30 : -30;
    applyWidth(aside.getBoundingClientRect().width + delta, true);
  });
  return split;
}

// Показывает только страницы задания: до ключей в книге отсюда не долистать
function createPdfPane(task) {
  const [first, last] = task.page_range;
  const pages = el("div", { class: "pdf-pages" });
  const pane = el("div", { class: "pdf" });
  const holders = new Map();
  const drawn = new Set();
  let book = null;
  let zoom = 1;
  let generation = 0;
  let areaMode = false;
  let returnScroll = null;
  let lastPaneWidth = 0;
  let resizeTimer = null;
  let destroyed = false;
  const key = (page) => `ielts:pdf-marks:${task.pdf}:${page}`;
  function marks(page) {
    try { return JSON.parse(localStorage.getItem(key(page))) || []; }
    catch { return []; }
  }

  const notice = el("span", { class: "mark-status", role: "status" });
  function paint(page) {
    const layer = holders.get(page)?.querySelector(".pdf-marks");
    if (!layer) return;
    layer.replaceChildren(...marks(page).flatMap((group) => group.map(([x, y, w, h]) => {
      const mark = el("i");
      Object.assign(mark.style, { left: x + "%", top: y + "%", width: w + "%", height: h + "%" });
      return mark;
    })));
  }

  function storeMarks(page, groups) {
    try {
      localStorage.setItem(key(page), JSON.stringify(groups));
      paint(page);
      return true;
    } catch {
      notice.textContent = "Браузер не сохранил пометку.";
      return false;
    }
  }

  function relativeRect(box, left, top, right, bottom) {
    return [(left - box.left) / box.width, (top - box.top) / box.height,
      (right - left) / box.width, (bottom - top) / box.height].map(n => n * 100);
  }

  function markText() {
    const selection = window.getSelection();
    if (!selection.rangeCount || selection.isCollapsed) {
      notice.textContent = "Выдели слова мышью. Для скана включи «Область».";
      return;
    }
    const range = selection.getRangeAt(0);
    if (!pages.contains(range.startContainer) || !pages.contains(range.endContainer)) return;
    for (const [number, holder] of holders) {
      if (!range.intersectsNode(holder)) continue;
      const box = holder.getBoundingClientRect();
      const rects = [];
      for (const span of holder.querySelectorAll(".pdf-text span")) {
        const node = span.firstChild;
        if (node?.nodeType !== Node.TEXT_NODE || !range.intersectsNode(node)) continue;
        const slice = document.createRange();
        slice.selectNodeContents(node);
        if (range.startContainer === node) slice.setStart(node, range.startOffset);
        if (range.endContainer === node) slice.setEnd(node, range.endOffset);
        for (const r of slice.getClientRects()) {
          if (r.width && r.height) rects.push(relativeRect(box, r.left, r.top, r.right, r.bottom));
        }
      }
      if (rects.length && !storeMarks(number, [...marks(number), rects])) return;
    }
    selection.removeAllRanges();
    notice.textContent = "";
  }

  // Прямоугольник работает и на отсканированных страницах без текстового слоя.
  function enableArea(holder, number) {
    let start;
    let preview;
    function finish() { preview?.remove(); start = preview = null; }
    function bounds(event) {
      const b = holder.getBoundingClientRect();
      const x = Math.max(b.left, Math.min(b.right, event.clientX));
      const y = Math.max(b.top, Math.min(b.bottom, event.clientY));
      return relativeRect(b, Math.min(start.x,x), Math.min(start.y,y), Math.max(start.x,x), Math.max(start.y,y));
    }
    holder.addEventListener("pointerdown", event => {
      if (!areaMode || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      start = { x: event.clientX, y: event.clientY };
      holder.setPointerCapture(event.pointerId);
      preview = el("i", { class: "mark-preview" });
      holder.append(preview);
    });
    holder.addEventListener("pointermove", event => {
      if (!start || !event.isPrimary) return;
      const [x,y,w,h] = bounds(event);
      Object.assign(preview.style, { left: x+"%", top: y+"%", width: w+"%", height: h+"%" });
    });
    holder.addEventListener("pointerup", event => {
      if (!start || !event.isPrimary) return;
      const rect = bounds(event);
      if (rect[2] > 0.2 && rect[3] > 0.2) storeMarks(number, [...marks(number), [rect]]);
      finish();
    });
    holder.addEventListener("lostpointercapture", finish);
  }

  async function draw(number) {
    if (!book || destroyed || drawn.has(number)) return;
    drawn.add(number);
    const version = generation;
    const page = await book.getPage(number);
    if (destroyed || version !== generation) return;
    const width = Math.max(200, (pane.clientWidth - 24) * zoom);
    const base = page.getViewport({ scale: 1 });
    const ratio = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale: (width / base.width) * ratio });
    const canvas = el("canvas", { width: viewport.width, height: viewport.height });
    canvas.style.width = `${width}px`;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    if (destroyed || version !== generation) return;
    const holder = holders.get(number);
    const text = el("div", { class: "pdf-text" });
    const cssViewport = page.getViewport({ scale: width / base.width });
    text.style.setProperty("--scale-factor", cssViewport.scale);
    holder.replaceChildren(canvas, el("div", { class: "pdf-marks" }), text);
    paint(number);
    const lib = await loadPdfLibrary();
    try {
      await new lib.TextLayer({ container: text, viewport: cssViewport,
        textContentSource: page.streamTextContent() }).render();
    } catch { text.replaceChildren(); }
    holders.get(number).style.aspectRatio = `${viewport.width} / ${viewport.height}`;
  }

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) draw(Number(entry.target.dataset.page));
    }
  }, { root: pane, rootMargin: "400px" });

  function resize() {
    const width = Math.max(200, (pane.clientWidth - 24) * zoom);
    for (const holder of holders.values()) holder.style.width = `${width}px`;
  }

  function rerender(preserveScroll = false) {
    const ratio = preserveScroll && pane.scrollHeight ? pane.scrollTop / pane.scrollHeight : null;
    generation++;
    drawn.clear();
    resize();
    for (const holder of holders.values()) {
      observer.unobserve(holder);
      observer.observe(holder);
    }
    if (ratio !== null && pane.scrollHeight) pane.scrollTop = ratio * pane.scrollHeight;
  }

  function setZoom(next) {
    zoom = Math.min(2.5, Math.max(0.6, next));
    rerender(true);
  }

  const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
    const width = pane.clientWidth;
    if (!book || destroyed || !width || Math.abs(width - lastPaneWidth) < 8) return;
    lastPaneWidth = width;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (!destroyed) rerender(true); }, 120);
  }) : null;

  const onKeydown = (event) => {
    if (destroyed || !pane.isConnected) return;
    if (event.code !== "KeyH" || event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)) return;
    const selection = window.getSelection();
    if (!selection.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!pages.contains(range.startContainer) || !pages.contains(range.endContainer)) return;
    event.preventDefault();
    markText();
  };
  document.addEventListener("keydown", onKeydown);

  for (let number = first; number <= last; number++) {
    const holder = el("div", { class: "pdf-page", "data-page": String(number) }, "Страница загружается…");
    enableArea(holder, number);
    holder.addEventListener("click", (event) => {
      if (!event.altKey) return;
      const list = marks(number);
      if (!list.length) return;
      const box = holder.getBoundingClientRect();
      const px = ((event.clientX - box.left) / box.width) * 100;
      const py = ((event.clientY - box.top) / box.height) * 100;
      for (let i = list.length - 1; i >= 0; i--) {
        const hit = list[i].some(([x, y, w, h]) => px >= x && px <= x + w && py >= y && py <= y + h);
        if (hit) {
          event.preventDefault();
          storeMarks(number, [...list.slice(0, i), ...list.slice(i + 1)]);
          notice.textContent = "Пометка снята";
          return;
        }
      }
    });
    holders.set(number, holder);
    pages.append(holder);
  }

  const backBtn = el("button", {
    type: "button",
    hidden: true,
    title: "Вернуться к месту чтения, откуда перешёл по ссылке",
    onclick() {
      if (returnScroll === null) return;
      const current = pane.scrollTop;
      pane.scrollTop = returnScroll;
      returnScroll = current;
    },
  }, icon("undo"), "Назад");

  pane.append(
    el("div", { class: "pdf-zoom" }, notice, backBtn,
      el("button", { type: "button", title: "Выделить выбранные слова (клавиша H)", onmousedown: e => e.preventDefault(), onclick: markText },
        "Выделить", el("kbd", {}, "H")),
      el("button", { type: "button", "aria-pressed": "false", onclick(event) {
        areaMode = !areaMode;
        pane.classList.toggle("area-mode", areaMode);
        event.currentTarget.setAttribute("aria-pressed", String(areaMode));
        notice.textContent = areaMode ? "Обведи фрагмент мышью" : "";
      } }, "Область"),
      el("button", { type: "button", title: "Снять последнюю пометку (Alt+клик по пометке — удалить конкретную)", onclick() {
        const top = pane.getBoundingClientRect().top;
        const bottom = pane.getBoundingClientRect().bottom;
        const visible = [...holders].map(([n,h]) => {
          const r = h.getBoundingClientRect();
          return [n, Math.min(bottom,r.bottom) - Math.max(top,r.top)];
        }).filter(([n,height]) => height > 0 && marks(n).length).sort((a,b) => b[1]-a[1]);
        if (visible.length) {
          const page = visible[0][0];
          storeMarks(page, marks(page).slice(0,-1));
        }
      } }, "Снять"),
      el("button", { type: "button", "aria-label": "Уменьшить", onclick: () => setZoom(zoom - 0.2) }, "−"),
      el("button", { type: "button", "aria-label": "Увеличить", onclick: () => setZoom(zoom + 0.2) }, "+")),
    pages);

  async function open() {
    try {
      book = await openPdfDocument(task.pdf);
      if (destroyed) return;
      lastPaneWidth = pane.clientWidth;
      resize();
      holders.forEach((holder) => observer.observe(holder));
      resizeObserver?.observe(pane);
    } catch {
      if (!destroyed) {
        pages.replaceChildren(el("p", { class: "pdf-error" }, `Не удалось открыть ${task.pdf}. Проверь, что файл лежит в resources/books/.`));
      }
    }
  }

  function show(number) {
    const holder = holders.get(number);
    if (!holder) return;
    const prev = pane.scrollTop;
    holder.scrollIntoView({ block: "start" });
    if (Math.abs(pane.scrollTop - prev) > 80) {
      returnScroll = prev;
      backBtn.hidden = false;
    }
  }

  function destroy() {
    destroyed = true;
    clearTimeout(resizeTimer);
    observer.disconnect();
    resizeObserver?.disconnect();
    document.removeEventListener("keydown", onKeydown);
  }

  return { pane, open, show, destroy };
}

async function showIndex() {
  runViewCleanups();
  document.title = "Задания · IELTS";
  const tasks = await (await fetch("/api/tasks")).json();
  const packs = new Map();
  for (const task of tasks) {
    if (!packs.has(task.pack)) packs.set(task.pack, []);
    packs.get(task.pack).push(task);
  }
  const studyTasks = tasks.filter((t) => !t.id.startsWith("demo-"));
  const totalPending = studyTasks.filter((t) => !t.done.length).length;
  let filter = "all";
  try {
    if (localStorage.getItem("ielts:index-filter") === "pending") filter = "pending";
  } catch {}

  const listWrap = el("div");
  const renderRow = (task) => {
    const latest = task.done[task.done.length - 1];
    return el("div", { class: "task-row" },
      el("a", { href: `/?id=${task.id}` }, task.title),
      el("span", { class: "muted task-meta" },
        task.kind === "lesson" ? `${task.minutes || 55} мин · ` : "",
        latest
          ? el("a", { href: `/?view=answer&file=${encodeURIComponent(latest)}`, title: "Открыть сохранённые ответы" }, `сдано: ${task.done.length}`)
          : "не сдано"));
  };

  function renderList() {
    const cards = [];
    let packIdx = 0;
    for (const [pack, allRows] of packs) {
      const isDemo = allRows.every((t) => t.id.startsWith("demo-"));
      const rows = filter === "pending" ? allRows.filter((t) => !t.done.length && !isDemo) : allRows;
      if (!rows.length) {
        packIdx++;
        continue;
      }
      const doneCount = allRows.filter((t) => t.done.length).length;
      const allDone = doneCount === allRows.length;
      if (filter === "all" && ((allDone && packIdx > 0) || isDemo)) {
        cards.push(el("details", { class: "card pack-details" },
          el("summary", { class: "pack-summary" },
            el("span", { class: "pack-title" }, icon("chevron", "pack-chevron"), pack),
            el("span", { class: "pack-status" },
              allDone ? icon("check") : "",
              isDemo ? "демо" : `${doneCount} из ${allRows.length} сдано`)),
          el("div", { class: "pack-body" }, rows.map(renderRow))));
      } else {
        cards.push(el("section", { class: "card" }, el("h2", {}, pack), rows.map(renderRow)));
      }
      packIdx++;
    }
    if (!cards.length) {
      cards.push(el("p", { class: "muted" }, "Все задания сданы"));
    }
    listWrap.replaceChildren(...cards);
  }

  const filterButtons = [
    ["all", `Все (${tasks.length})`],
    ["pending", `Несданные (${totalPending})`],
  ].map(([mode, label]) => el("button", {
    type: "button",
    "aria-pressed": String(filter === mode),
    onclick() {
      filter = mode;
      try { localStorage.setItem("ielts:index-filter", mode); } catch {}
      filterButtons.forEach((btn, i) => btn.setAttribute("aria-pressed", String((i === 0 ? "all" : "pending") === filter)));
      renderList();
    },
  }, label));

  renderList();
  renderPage("tasks", false,
    el("div", { class: "page-head" },
      el("h1", {}, "Задания"),
      el("div", { class: "options filter-bar" }, filterButtons)),
    listWrap);
}

function formatDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function showAnswer() {
  runViewCleanups();
  document.title = "Сохранённые ответы · IELTS";
  const params = new URLSearchParams(location.search);
  const fileParam = params.get("file");
  const taskParam = params.get("task");
  const query = fileParam ? `file=${encodeURIComponent(fileParam)}` : taskParam ? `task=${encodeURIComponent(taskParam)}` : "";
  const emptyHead = el("div", { class: "page-head" }, el("h1", {}, "Сохранённые ответы"));
  if (!query) {
    renderPage("tasks", false, emptyHead, el("p", { class: "muted" }, "Не указан файл ответа"));
    return;
  }
  const response = await fetch(`/api/answer?${query}`);
  if (!response.ok) {
    renderPage("tasks", false, emptyHead, el("p", { class: "muted" }, "Файл ответа не найден"));
    return;
  }
  const { file, data, attempts = [] } = await response.json();
  if (!file || !data) {
    renderPage("tasks", false, emptyHead, el("p", { class: "muted" }, "По этому заданию ещё нет сданных ответов"));
    return;
  }

  document.title = `Ответы: ${data.title || file}`;
  const attemptTabs = attempts.length > 1
    ? el("nav", { class: "tabs" }, attempts.map((name, i) =>
      el("a", {
        href: `/?view=answer&file=${encodeURIComponent(name)}`,
        "aria-current": name === file ? "page" : "false",
      }, `Попытка ${i + 1} · ${ru(name.slice(0, 10))}`)))
    : "";

  const metaParts = [];
  if (data.finished_at) metaParts.push(`сдано ${formatDateTime(data.finished_at)}`);
  if (data.minutes) {
    metaParts.push(`${data.minutes} мин`);
  } else if (data.started_at && data.finished_at) {
    const mins = Math.max(1, Math.round((new Date(data.finished_at) - new Date(data.started_at)) / 60000));
    if (mins < 600) metaParts.push(`~${mins} мин`);
  }
  if (data.timed_out) metaParts.push("автосдача по таймеру");

  const blocks = [];
  if (data.kind === "lesson") {
    for (const step of data.steps || []) {
      const items = (step.fields || []).map((field) => {
        const val = field.value;
        let rendered;
        if (typeof val === "boolean") {
          rendered = val
            ? el("span", { class: "linked-done" }, icon("check"), "Сделано")
            : el("span", { class: "muted" }, icon("circle"), " Не отмечено");
        } else if (typeof val === "string" && /\.(webm|m4a|ogg|mp3|wav)$/i.test(val)) {
          rendered = el("div", {},
            el("div", { class: "muted mono" }, `speaking/audio/${val}`),
            el("audio", { controls: true, preload: "metadata", src: `/audio/${encodeURIComponent(val)}` }));
        } else if (typeof val === "string" && (val.includes("\n") || val.length > 80)) {
          rendered = el("div", {},
            el("pre", { class: "essay-text" }, val),
            el("div", { class: "count" }, `Слов: ${countWords(val)}`));
        } else {
          rendered = el("div", { class: "answer-value" }, String(val ?? "").trim() || el("span", { class: "muted" }, "—"));
        }

        const extra = [];
        if (field.suggested !== undefined) {
          if (field.confirmed === true) extra.push(el("span", { class: "badge badge-confirmed" }, "подтверждено"));
          else if (field.confirmed === false && field.suggested) extra.push(el("span", { class: "badge badge-suggested" }, "предположение агента"));
          if (field.suggested && field.suggested !== val) {
            extra.push(el("span", { class: "muted" }, ` (было предложено: ${field.suggested})`));
          }
        }
        return el("div", { class: "answer-item" },
          el("div", { class: "field-label" },
            el("strong", {}, field.label || field.key), " ", ...extra,
            field.note ? el("span", { class: "muted" }, ` · ${field.note}`) : ""),
          rendered,
          field.comment ? el("div", { class: "muted" }, `Комментарий: ${field.comment}`) : "");
      });
      blocks.push(el("section", { class: "card" },
        el("h2", { class: "answer-card-title" }, step.title),
        items.length ? items : el("p", { class: "muted" }, "На этом шаге не было полей")));
    }
  } else {
    const flaggedSet = new Set(data.flagged || []);
    if (flaggedSet.size) {
      blocks.push(el("div", { class: "flagged-bar" },
        icon("flag"),
        el("span", { class: "muted" }, "Сомнительные:"),
        el("span", { class: "mono" }, [...flaggedSet].join(", "))));
    }
    const wordKeys = new Set(Object.keys(data.words || {}));
    for (const [key, count] of Object.entries(data.words || {})) {
      blocks.push(el("section", { class: "card" },
        el("div", { class: "group-head" }, el("h2", {}, key), el("span", { class: "muted mono" }, `Слов: ${count}`)),
        el("pre", { class: "essay-text" }, data.answers?.[key] || "")));
    }
    const shortRows = Object.entries(data.answers || {})
      .filter(([key]) => !wordKeys.has(key))
      .map(([key, val]) => [
        el("span", { class: "mono muted" }, key),
        String(val || "").trim() || "—",
        flaggedSet.has(key) ? el("span", { class: "badge badge-suggested" }, "сомневаюсь") : "",
      ]);
    if (shortRows.length) {
      const hasFlags = flaggedSet.size > 0;
      blocks.push(el("section", { class: "card" },
        el("h2", { class: "answer-card-title" }, "Ответы"),
        table(
          hasFlags ? ["№", "Ответ", "Пометка"] : ["№", "Ответ"],
          hasFlags ? shortRows : shortRows.map(([k, v]) => [k, v]),
        )));
    }
  }

  renderPage("tasks", false,
    el("div", { class: "page-head" },
      el("h1", {}, data.title || file),
      data.id ? el("nav", { class: "head-links" }, el("a", { href: `/?id=${encodeURIComponent(data.id)}` }, "Открыть задание", icon("arrowRight"))) : ""),
    el("p", { class: "page-subtitle" },
      el("span", { class: "mono" }, `answers/${file}`),
      " · только чтение",
      data.source ? ` · ${data.source}` : "",
      metaParts.length ? ` · ${metaParts.join(" · ")}` : ""),
    attemptTabs,
    blocks);
}

const ru = (iso) => iso ? iso.slice(8, 10) + "." + iso.slice(5, 7) : "";
const daysUntil = (iso, today) => Math.round((new Date(iso) - new Date(today)) / 86400000);
const STATUS = { "план": "идёт", "выполнено": "выполнено", "частично": "частично", "пропуск": "пропуск" };

function tile(label, value, { sub, note } = {}) {
  return el("div", { class: "tile" },
    el("div", { class: "tile-label" }, label),
    el("div", { class: "tile-value" }, value, sub ? el("span", { class: "tile-sub" }, sub) : ""),
    note ? el("div", { class: "tile-note" }, note) : "");
}

function table(head, rows) {
  return el("div", { class: "table-wrap" }, el("table", {},
    el("thead", {}, el("tr", {}, head.map((cell) => el("th", {}, cell)))),
    el("tbody", {}, rows.map((row) => el("tr", {}, row.map((cell) => el("td", {}, cell)))))));
}

function attachTip(node, text, tip) {
  const show = (event) => {
    tip.textContent = text;
    tip.hidden = false;
    const box = node.closest(".chart").getBoundingClientRect();
    tip.style.left = `${Math.min(event.clientX - box.left + 12, box.width - 240)}px`;
    tip.style.top = `${event.clientY - box.top - 40}px`;
  };
  node.addEventListener("mousemove", show);
  node.addEventListener("focus", (event) => {
    const rect = node.getBoundingClientRect();
    show({ clientX: rect.left + rect.width / 2, clientY: rect.top });
  });
  node.addEventListener("mouseleave", () => { tip.hidden = true; });
  node.addEventListener("blur", () => { tip.hidden = true; });
}

// Столбики: сколько занятий из трёх сделано в каждой неделе
function weekChart(weeks) {
  const tip = el("div", { class: "chart-tip", hidden: true });
  const bars = weeks.map((week) => {
    const status = week.closed ? STATUS[week.status] || week.status : "идёт";
    const text = `Неделя ${week.week} (${ru(week.start)}–${ru(week.end)}): ${week.done} из 3, ${status}`;
    const colClass = [
      "column",
      week.closed && week.done >= 3 ? "full" : "",
      !week.closed ? "open" : "",
      week.done === 0 ? "empty" : "",
    ].filter(Boolean).join(" ");
    const bar = el("div", { class: `bar-slot${week.closed ? "" : " current"}`, tabindex: 0, "aria-label": text },
      el("div", { class: "column-area" },
        el("div", { class: colClass, style: `height: ${week.done / 3 * 100}%` })),
      el("div", { class: "bar-label" }, String(week.week)));
    attachTip(bar, text, tip);
    return bar;
  });
  return el("div", { class: "chart" },
    el("div", { class: "chart-axis" }, ["3", "2", "1", "0"].map((n) => el("span", {}, n))),
    el("div", { class: "chart-plot" }, el("div", { class: "chart-grid" }, [0, 1, 2, 3].map(() => el("i"))), el("div", { class: "bars" }, bars)),
    tip);
}

// Горизонтальные полосы: один акцент (топ-критерий или активный фильтр), остальные спокойные
function criterionChart(errors, onPick) {
  const counts = new Map();
  for (const error of errors) counts.set(error.criterion, (counts.get(error.criterion) || 0) + 1);
  const rows = [...counts].sort((a, b) => b[1] - a[1]);
  const max = Math.max(...rows.map((row) => row[1]), 1);
  const tip = el("div", { class: "chart-tip", hidden: true });
  const rowNodes = new Map();
  const rootChart = el("div", { class: "chart hbars" }, rows.map(([criterion, count], idx) => {
    const barEl = el("span", { class: `hbar${idx === 0 ? " lead" : ""}`, style: `width: ${count / max * 100}%` });
    const row = el("div", {
      class: `hbar-row${onPick ? " clickable" : ""}`,
      tabindex: 0,
      "aria-label": `${criterion}: ${count}`,
      ...(onPick ? {
        onclick: () => onPick(criterion),
        onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(criterion); } },
      } : {}),
    },
      el("span", { class: "hbar-name" }, criterion),
      el("span", { class: "hbar-track" }, barEl),
      el("span", { class: "hbar-value" }, String(count)));
    attachTip(row, `${criterion}: ${plural(count, "ошибка", "ошибки", "ошибок")}${onPick ? " · клик — фильтр" : ""}`, tip);
    rowNodes.set(criterion, { row, barEl, isLead: idx === 0 });
    return row;
  }), tip);
  rootChart.setActive = (selected) => {
    for (const [criterion, { row, barEl, isLead }] of rowNodes) {
      const isActive = selected === criterion;
      row.classList.toggle("active", isActive);
      barEl.classList.toggle("lead", selected === "all" ? isLead : isActive);
    }
  };
  return rootChart;
}

function buildErrorsSection(allErrors, legend) {
  if (!allErrors.length) return [el("p", { class: "muted" }, "Ошибок пока не записано")];
  const sorted = [...allErrors].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last));
  const counts = new Map();
  for (const error of sorted) counts.set(error.criterion, (counts.get(error.criterion) || 0) + 1);
  const criteria = [...counts.entries()].sort((a, b) => b[1] - a[1]);

  let selected = "all";
  let query = "";
  let showAll = false;

  const tableWrap = el("div");
  const moreBtn = el("button", {
    type: "button",
    class: "link-button errors-more",
    onclick() {
      showAll = !showAll;
      render();
    },
  });

  const chart = criterionChart(sorted, (criterion) => selectCriterion(criterion));

  const filterButtons = [
    ["all", `Все (${sorted.length})`],
    ...criteria.map(([c, n]) => [c, `${c} (${n})`]),
  ].map(([value, label]) => el("button", {
    type: "button",
    "aria-pressed": String(value === selected),
    onclick: () => selectCriterion(value),
  }, label));

  function selectCriterion(value) {
    selected = selected === value && value !== "all" ? "all" : value;
    filterButtons.forEach((btn, i) => {
      const btnVal = i === 0 ? "all" : criteria[i - 1][0];
      btn.setAttribute("aria-pressed", String(btnVal === selected));
    });
    chart.setActive(selected);
    render();
  }

  const search = el("input", {
    type: "search",
    class: "errors-search",
    placeholder: "Поиск ошибок и правил",
    "aria-label": "Поиск ошибок и правил",
    oninput(event) {
      query = event.target.value.trim().toLowerCase();
      render();
    },
  });

  function render() {
    const filtered = sorted.filter((e) => {
      if (selected !== "all" && e.criterion !== selected) return false;
      if (!query) return true;
      return `${e.criterion} ${e.wrote} ${e.right} ${e.rule}`.toLowerCase().includes(query);
    });
    const limit = selected === "all" && !query && !showAll ? 10 : filtered.length;
    const shown = filtered.slice(0, limit);
    if (!shown.length) {
      tableWrap.replaceChildren(el("p", { class: "muted" }, "Ничего не найдено"));
      moreBtn.hidden = true;
      return;
    }
    tableWrap.replaceChildren(table(
      ["Критерий", "Как было", "Как правильно", "Правило", "Раз"],
      shown.map((e) => [
        el("span", { class: "mono muted" }, e.criterion),
        e.wrote,
        e.right,
        e.rule || "—",
        el("span", { class: "mono" }, String(e.count)),
      ]),
    ));
    if (selected === "all" && !query && filtered.length > 10) {
      moreBtn.hidden = false;
      moreBtn.textContent = showAll ? "Свернуть до топ-10" : `Показать все (${filtered.length})`;
    } else {
      moreBtn.hidden = true;
    }
  }

  render();
  return [
    chart,
    el("details", { class: "legend-box" }, el("summary", {}, "Что значат TA, CC, LR, GRA"), legend),
    el("h3", {}, "Журнал ошибок"),
    el("div", { class: "errors-toolbar" },
      el("div", { class: "options" }, filterButtons),
      search),
    tableWrap,
    moreBtn,
  ];
}

async function showStats() {
  runViewCleanups();
  document.title = "Прогресс · IELTS";
  const s = await (await fetch("/api/stats")).json();
  const t = s.totals;
  const planEnded = !s.current && t.weeks_closed === t.weeks_total;
  const week = s.current || s.first_week;
  const weekTitle = s.current
    ? `Неделя ${week.week} из ${t.weeks_total} · ${week.phase}${week.mock ? " · пробник" : ""}`
    : planEnded ? "План завершён" : `План начнётся ${week.start}`;

  const tiles = el("div", { class: "tiles" },
    tile("Недель пройдено", String(t.weeks_closed), { sub: `из ${t.weeks_total}` }),
    tile("Занятий по плану", String(t.sessions_done)),
    tile("Минут за 4 недели", String(t.minutes_4w), {
      note: t.minutes_unknown
        ? `ещё ${plural(t.minutes_unknown, "занятие", "занятия", "занятий")} без времени`
        : plural(t.sessions_4w, "занятие", "занятия", "занятий"),
    }),
    tile("Недель без пропуска", String(t.streak)),
    tile("Карточек Anki", String(s.anki_cards)));

  const tasks = el("ul", { class: "tasks" }, week.tasks.map((task, i) =>
    el("li", { class: task.done ? "done" : "" },
      el("span", { class: "mark" }, icon(task.done ? "check" : "circle")),
      el("span", {}, `Занятие ${i + 1}: ${task.task}`, task.done ? el("span", { class: "muted mono" }, ` · ${task.done}`) : ""))));
  if (week.tutor) {
    tasks.append(el("li", { class: week.tutor_done ? "done" : "" },
      el("span", { class: "mark" }, icon(week.tutor_done ? "check" : "circle")),
      el("span", {}, `Репетитор: ${week.tutor}`)));
  }

  const scores = s.scores.length ? table(s.scores[0], s.scores.slice(1)) : el("p", { class: "muted" }, "Нет данных");
  const mocks = s.mocks.length
    ? table(["Дата", "Пробник", "Listening", "Reading", "Writing", "Speaking", "Overall"],
      s.mocks.map((m) => [
        el("span", { class: "mono muted" }, m.date),
        m.label,
        el("span", { class: "mono" }, m.listening_raw ? `${m.listening_raw}/40 · ${m.listening}` : "—"),
        el("span", { class: "mono" }, m.reading_raw ? `${m.reading_raw}/40 · ${m.reading}` : "—"),
        el("span", { class: "mono" }, m.writing || "—"),
        el("span", { class: "mono" }, m.speaking || "—"),
        el("span", { class: "mono" }, m.overall || "—"),
      ]))
    : el("p", { class: "muted" }, "Пробников ещё не было");
  const nextDays = s.next_mock ? daysUntil(s.next_mock.date, s.today) : null;
  const next = s.next_mock
    ? el("p", { class: "muted" },
      `Следующий пробник: ${s.next_mock.label} · `,
      el("span", { class: "mono" }, s.next_mock.date),
      ` (${nextDays <= 0 ? "сегодня" : `через ${plural(nextDays, "день", "дня", "дней")}`})`)
    : "";

  const legend = el("dl", { class: "legend" }, [
    ["TA", "Task Achievement (в Task 2 — Task Response): выполнено ли задание полностью и точно, есть ли overview, верны ли цифры"],
    ["CC", "Coherence & Cohesion: логика, абзацы, связки, понятно ли, к чему относятся it и this"],
    ["LR", "Lexical Resource: точность и разнообразие слов, устойчивые сочетания"],
    ["GRA", "Grammatical Range & Accuracy: времена, артикли, предлоги, сложные предложения"],
    ["Оформление", "запись чисел и опечатки, в балл отдельно не идёт"],
  ].map(([term, text]) => el("div", {}, el("dt", {}, term), el("dd", {}, text))));

  const errors = buildErrorsSection(s.errors, legend);

  const sessions = s.sessions.length
    ? table(["Дата", "Слот", "Что делал", "Мин", "Результат"],
      s.sessions.map((row) => [
        el("span", { class: "mono muted" }, row.date),
        el("span", { class: "mono muted" }, row.session === "extra" ? "доп" : row.session),
        row.task,
        el("span", { class: "mono" }, row.minutes || "—"),
        row.result || "—",
      ]))
    : el("p", { class: "muted" }, "Занятий пока нет");

  renderPage("stats", true,
    el("div", { class: "page-head" }, el("h1", {}, "Прогресс")),
    el("p", { class: "page-subtitle" },
      "На ", el("span", { class: "mono" }, s.today), " · данные из progress/, plan/ и vocab/"),
    s.warnings.length ? el("div", { class: "notice" }, s.warnings.map((w) => el("div", {}, w))) : "",
    tiles,
    el("section", { class: "card" }, el("h2", {}, weekTitle),
      planEnded ? el("p", { class: "muted" }, "Следующую неделю можно добавить в plan/schedule.csv") : tasks),
    el("section", { class: "card" }, el("h2", {}, "Занятия по неделям"),
      el("p", { class: "muted" }, "Цель — 3 занятия в неделю · акцент — текущая неделя"),
      weekChart(s.weeks)),
    el("section", { class: "card" }, el("h2", {}, "Баллы и цели"), scores, el("h3", {}, "Пробники"), mocks, next),
    el("section", { class: "card" }, el("h2", {}, `Ошибки · ${s.errors.length} в журнале`),
      el("p", { class: "muted" }, "Распределение разных ошибок по критериям"), errors),
    el("section", { class: "card" }, el("h2", {}, "Последние занятия"), sessions),
    el("p", { class: "muted mono" }, `Сданных ответов на сайте: ${s.answers}`));
}

// Небольшой markdown для tips/*.md: заголовки, абзацы, списки, цитаты, таблицы, код
function inline(text) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/).filter(Boolean).map((part) => {
    if (part.startsWith("**")) return el("strong", {}, part.slice(2, -2));
    if (part.startsWith("`")) return el("code", {}, part.slice(1, -1));
    if (part.startsWith("*") && part.length > 2) return el("em", {}, part.slice(1, -1));
    return part;
  });
}

const LIST_ITEM = /^(?:[-*]|\d+\.)\s+(.*)$/;
const isBlockStart = (line) => /^(#{1,3} |>|\||```)/.test(line) || LIST_ITEM.test(line);

function markdown(text) {
  const lines = text.split("\n");
  const blocks = [];
  let i = 0;
  const takeWhile = (test) => {
    const taken = [];
    while (i < lines.length && test(lines[i])) taken.push(lines[i++]);
    return taken;
  };
  while (i < lines.length) {
    const line = lines[i];
    const heading = line.match(/^(#{1,3}) (.*)$/);
    if (!line.trim()) {
      i++;
    } else if (heading) {
      // # файла — заголовок статьи, ## — разделы
      blocks.push(el(`h${heading[1].length + 1}`, {}, inline(heading[2])));
      i++;
    } else if (line.startsWith("```")) {
      i++;
      const code = takeWhile((l) => !l.startsWith("```"));
      i++;
      blocks.push(el("pre", {}, el("code", {}, code.join("\n"))));
    } else if (line.startsWith(">")) {
      const inner = takeWhile((l) => l.startsWith(">")).map((l) => l.replace(/^>\s?/, "")).join("\n");
      blocks.push(el("blockquote", { class: inner.includes("Лично мне") ? "mine" : "" }, markdown(inner)));
    } else if (line.startsWith("|")) {
      const rows = takeWhile((l) => l.startsWith("|"))
        .map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()))
        .filter((cells) => !cells.every((cell) => /^:?-+:?$/.test(cell)));
      blocks.push(table(rows[0].map(inline), rows.slice(1).map((row) => row.map(inline))));
    } else if (LIST_ITEM.test(line)) {
      const ordered = /^\d/.test(line);
      const items = [];
      while (i < lines.length && (LIST_ITEM.test(lines[i]) || (/^\s+\S/.test(lines[i]) && items.length))) {
        const item = lines[i].match(LIST_ITEM);
        if (item) items.push(item[1]);
        else items[items.length - 1] += " " + lines[i].trim();
        i++;
      }
      blocks.push(el(ordered ? "ol" : "ul", {}, items.map((item) => el("li", {}, inline(item)))));
    } else {
      const paragraph = [line];
      i++;
      paragraph.push(...takeWhile((l) => l.trim() && !isBlockStart(l)));
      blocks.push(el("p", {}, inline(paragraph.join(" "))));
    }
  }
  return blocks;
}

async function showTips() {
  runViewCleanups();
  document.title = "Советы · IELTS";
  const tips = await (await fetch("/api/tips")).json();
  const wanted = new URLSearchParams(location.search).get("f");
  const current = tips.find((tip) => tip.id === wanted) || tips[0];
  const head = el("div", { class: "page-head" }, el("h1", {}, "Советы"));
  if (!current) {
    renderPage("tips", false, head, el("p", { class: "muted" }, "В папке tips/ пока нет файлов"));
    return;
  }

  const tabs = el("nav", { class: "tabs" }, tips.map((tip) =>
    el("a", { href: `/?view=tips&f=${tip.id}`, "aria-current": tip.id === current.id ? "page" : "false" }, tip.title)));
  const article = el("article", { class: "tips" }, markdown(current.text));
  const sections = [...article.querySelectorAll("h3")];
  sections.forEach((section, n) => { section.id = `part-${n + 1}`; });
  const contents = el("nav", { class: "contents" },
    el("div", { class: "muted" }, "Разделы"),
    el("ol", {}, sections.map((section) => el("li", {}, el("a", { href: `#${section.id}` }, section.textContent)))));

  renderPage("tips", false,
    head,
    el("p", { class: "page-subtitle" },
      el("span", { class: "mono" }, `tips/${current.id}.md`),
      " · пометка «Лично мне» обновляется после разборов"),
    tabs,
    sections.length > 2 ? contents : "",
    article);
}

function tipsLinks(task) {
  const files = task.skill === "writing" ? [["writing-task1", "Task 1"], ["writing-task2", "Task 2"]] : [[task.skill, ""]];
  return el("p", {}, "Перед началом: ", files.flatMap(([id, label], n) => [
    n ? " · " : "",
    el("a", { href: `/?view=tips&f=${id}`, target: "_blank" }, `советы${label ? " " + label : ""}`),
  ]));
}

function rules(task) {
  if (task.skill === "listening") {
    return [
      "Запись играет один раз, без паузы и перемотки.",
      `После конца записи будет ${task.after_audio_minutes} мин. на проверку, затем ответы сдадутся сами.`,
      "Не перезагружай страницу: запись остановится.",
    ];
  }
  const common = [`Время на задание: ${task.minutes} мин.`, "Когда время выйдет, ответы сдадутся сами."];
  return task.skill === "writing" ? [...common, "Автопроверка в полях выключена."] : common;
}

function showStart(task, state) {
  runViewCleanups();
  const presetAudio = task.skill === "listening" && Array.isArray(task.audio) && task.audio.length ? task.audio : [];
  let sources = presetAudio.map((name) => ({ label: name.split("/").pop(), url: `/audio/${encodeURIComponent(name)}` }));
  const start = el("button", {
    class: "primary",
    disabled: task.skill === "listening" && !sources.length,
    onclick() {
      state.startedAt = new Date().toISOString();
      if (task.skill === "listening") state.audioStarted = true;
      else state.deadline = Date.now() + task.minutes * 60000;
      saveState(task.id, state);
      showWork(task, state, sources);
    },
  }, "Начать");

  const audioStatus = el("p", { class: "muted", hidden: true });
  const list = el("ol", { class: "muted" }, sources.map((s) => el("li", {}, s.label)));
  const fileInput = el("input", {
    type: "file",
    accept: "audio/*",
    multiple: true,
    onchange(event) {
      const picked = [...event.target.files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      sources = picked.map((file) => ({ label: file.name, file }));
      list.replaceChildren(...sources.map((s) => el("li", {}, s.label)));
      audioStatus.hidden = true;
      start.disabled = !sources.length;
    },
  });

  let audioBlock = "";
  if (task.skill === "listening") {
    if (presetAudio.length) {
      const fallback = el("details", { class: "audio-fallback" },
        el("summary", {}, "Выбрать файлы вручную"),
        el("p", {}, el("label", {}, "Файлы записи: ", fileInput)));
      audioBlock = el("div", { class: "card" },
        el("p", {}, "Запись подключена автоматически из resources/books/:"),
        list,
        audioStatus,
        fallback);
      Promise.all(presetAudio.map((name) =>
        fetch(`/audio/${encodeURIComponent(name)}`, { method: "HEAD" }).then((r) => r.ok).catch(() => false),
      )).then((checks) => {
        const missing = presetAudio.filter((_, i) => !checks[i]);
        if (missing.length && !sources.some((s) => s.file)) {
          audioStatus.textContent = `Не найдено в resources/books/: ${missing.join(", ")}. Выбери файлы вручную ниже.`;
          audioStatus.className = "notice";
          audioStatus.hidden = false;
          fallback.open = true;
          start.disabled = true;
        }
      });
    } else {
      audioBlock = el("div", {},
        el("p", {}, el("label", {}, "Выбери файлы записи этого теста: ", fileInput)),
        list);
    }
  }

  renderPage("tasks", false,
    el("div", { class: "page-head" }, el("h1", {}, task.title)),
    el("p", { class: "page-subtitle" }, task.source),
    el("div", { class: "card" }, el("ul", {}, rules(task).map((rule) => el("li", {}, rule)))),
    tipsLinks(task),
    audioBlock, start);
}

function showDone(task, state) {
  runViewCleanups();
  renderPage("tasks", false,
    el("div", { class: "page-head" }, el("h1", {}, "Ответы сохранены")),
    el("div", { class: "card" },
      el("p", { class: "mono" }, `answers/${state.file}`),
      el("p", { class: "secondary" }, "Напиши в чате «проверь»"),
      state.file ? el("p", {}, el("a", { href: `/?view=answer&file=${encodeURIComponent(state.file)}` }, "Посмотреть сохранённые ответы ", icon("arrowRight"))) : ""),
    el("div", { class: "options" },
      el("button", {
        onclick() {
          if (!confirm("Начать это задание заново? Сохранённые ответы останутся в папке answers.")) return;
          clearState(task.id);
          showTask(task);
        },
      }, "Пройти заново")));
}

function showWork(task, state, sources = []) {
  runViewCleanups();
  document.title = task.title;
  state.flagged ||= {};
  const timer = el("div", { class: "timer" }, "--:--");
  const notice = el("div", { class: "notice", hidden: true });
  const pdf = createPdfPane(task);
  const controls = [];
  const questionRows = new Map();
  let finished = false;
  let audio = null;
  let audioPlaying = false;
  let ticker = null;

  const showNotice = (text) => { notice.textContent = text; notice.hidden = false; };
  const flaggedKeys = () => answerKeys(task).filter((key) => Boolean(state.flagged[key]));

  function setAnswer(key, value) {
    state.answers[key] = value;
    saveState(task.id, state);
  }

  async function send(timedOut) {
    const finishedAt = state.finishedAt || new Date().toISOString();
    state.finishedAt = finishedAt;
    state.timedOut = timedOut;
    saveState(task.id, state);
    const words = {};
    for (const group of task.groups) {
      if (group.type === "essay") words[group.key] = countWords(state.answers[group.key] || "");
    }
    const flagged = flaggedKeys();
    const payload = {
      id: task.id,
      title: task.title,
      source: task.source,
      started_at: state.startedAt,
      finished_at: finishedAt,
      timed_out: timedOut,
      answers: Object.fromEntries(answerKeys(task).map((key) => [key, state.answers[key] || ""])),
      words,
      ...(flagged.length ? { flagged } : {}),
    };
    try {
      const response = await fetch("/api/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(String(response.status));
      state.submitted = true;
      state.file = (await response.json()).file;
      saveState(task.id, state);
      showDone(task, state);
    } catch {
      submit.disabled = false;
      submit.textContent = "Повторить отправку";
      showNotice("Ответы не отправились, но остались на этой странице. Проверь, что сервер запущен, и нажми «Повторить отправку».");
    }
  }

  function finish(timedOut) {
    finished = true;
    audioPlaying = false;
    clearInterval(ticker);
    if (audio) audio.pause();
    controls.forEach((control) => { control.disabled = true; });
    timer.textContent = "00:00";
    submit.disabled = true;
    send(timedOut);
  }

  const submit = el("button", {
    class: "primary",
    onclick() {
      if (finished) {
        submit.disabled = true;
        send(Boolean(state.timedOut));
        return;
      }
      const blank = answerKeys(task).filter((key) => !String(state.answers[key] || "").trim()).length;
      const flagged = flaggedKeys().length;
      const notes = [];
      if (blank) notes.push(`без ответа: ${blank}`);
      if (flagged) notes.push(`сомнительных: ${flagged}`);
      const question = notes.length ? `Сдать? (${notes.join(", ")}).` : "Сдать?";
      if (confirm(question)) finish(false);
    },
  }, "Сдать");

  function tick() {
    if (!state.deadline) return;
    const left = state.deadline - Date.now();
    timer.textContent = formatTime(left);
    timer.classList.toggle("low", left < 5 * 60000);
    if (left <= 0) finish(true);
  }

  function field(key, group) {
    if (group.type === "text") {
      const input = el("input", {
        type: "text",
        value: state.answers[key] || "",
        spellcheck: false,
        autocomplete: "off",
        "aria-label": `Вопрос ${key}`,
        oninput: (event) => setAnswer(key, event.target.value),
      });
      controls.push(input);
      return input;
    }
    const buttons = expandOptions(group.options).map((option) => {
      const button = el("button", {
        type: "button",
        "aria-pressed": String(state.answers[key] === option),
        "aria-label": `Вопрос ${key}: ${option}`,
        onclick() {
          const next = state.answers[key] === option ? "" : option;
          setAnswer(key, next);
          buttons.forEach((other) => other.setAttribute("aria-pressed", String(other.textContent === next)));
        },
      }, option);
      controls.push(button);
      return button;
    });
    return el("div", { class: "options" }, buttons);
  }

  function essay(group) {
    const count = el("div", { class: "count" });
    let hidden = false;
    const update = (text) => {
      count.textContent = hidden ? "" : `Слов: ${countWords(text)} (минимум ${group.min_words})`;
    };
    const area = el("textarea", {
      value: state.answers[group.key] || "",
      spellcheck: false,
      autocomplete: "off",
      autocorrect: "off",
      autocapitalize: "off",
      "data-gramm": "false",
      "aria-label": group.label,
      oninput(event) {
        setAnswer(group.key, event.target.value);
        update(event.target.value);
      },
    });
    const toggle = el("button", {
      type: "button",
      class: "link-button",
      onclick() {
        hidden = !hidden;
        toggle.textContent = hidden ? "Показать счётчик" : "Скрыть счётчик";
        update(area.value);
      },
    }, "Скрыть счётчик");
    controls.push(area);
    update(area.value);
    return [area, el("div", { class: "group-head" }, count, toggle)];
  }

  const flaggedBar = el("div", { class: "flagged-bar", hidden: true });
  function renderFlaggedBar() {
    const list = flaggedKeys();
    flaggedBar.hidden = !list.length;
    if (!list.length) return;
    flaggedBar.replaceChildren(
      el("span", { class: "muted" }, "Сомневаюсь:"),
      ...list.map((qKey) => el("button", {
        type: "button",
        class: "flag-pill",
        onclick() {
          const row = questionRows.get(qKey);
          row?.scrollIntoView({ block: "center" });
          row?.querySelector("input, button:not(.flag-btn)")?.focus();
        },
      }, qKey)),
    );
  }

  const groups = task.groups.map((group) => {
    const body = group.type === "essay" ? essay(group) : [];
    if (group.type !== "essay") {
      for (let n = group.from; n <= group.to; n++) {
        const qKey = String(n);
        const flagged = Boolean(state.flagged[qKey]);
        let row;
        const flagBtn = el("button", {
          type: "button",
          class: "flag-btn",
          "aria-pressed": String(flagged),
          "aria-label": `Отметить вопрос ${qKey} как сомнительный`,
          title: "Отметить «сомневаюсь»",
          onclick() {
            if (state.flagged[qKey]) delete state.flagged[qKey];
            else state.flagged[qKey] = true;
            saveState(task.id, state);
            const on = Boolean(state.flagged[qKey]);
            flagBtn.setAttribute("aria-pressed", String(on));
            row.classList.toggle("flagged", on);
            renderFlaggedBar();
          },
        }, icon("flag"));
        controls.push(flagBtn);
        row = el("div", { class: `question${flagged ? " flagged" : ""}` },
          el("span", { class: "number" }, qKey),
          field(qKey, group),
          flagBtn);
        questionRows.set(qKey, row);
        body.push(row);
      }
    }
    return el("section", { class: "group" },
      el("div", { class: "group-head" },
        el("h2", {}, group.label),
        el("button", { type: "button", class: "link-button", onclick: () => pdf.show(group.page) }, `стр. ${group.page}`)),
      body);
  });
  renderFlaggedBar();

  const jumps = (task.jumps || []).map((jump) =>
    el("button", { type: "button", class: "link-button", onclick: () => pdf.show(jump.page) }, jump.label));

  const bar = el("div", { class: "bar" },
    el("div", { class: "title" }, task.title));

  if (task.skill === "listening" && sources.length) {
    audio = new Audio();
    audioPlaying = true;
    let index = 0;
    let currentObjectUrl = null;
    const revokeCurrent = () => {
      if (currentObjectUrl) {
        URL.revokeObjectURL(currentObjectUrl);
        currentObjectUrl = null;
      }
    };
    const play = () => {
      revokeCurrent();
      const source = sources[index];
      if (source.file) {
        currentObjectUrl = URL.createObjectURL(source.file);
        audio.src = currentObjectUrl;
      } else {
        audio.src = source.url;
      }
      audio.play().catch(() => {
        audioPlaying = false;
        showNotice("Браузер не запустил запись. Проверь файл и начни задание заново.");
      });
    };
    audio.addEventListener("ended", () => {
      revokeCurrent();
      index += 1;
      if (index < sources.length) return play();
      audioPlaying = false;
      state.deadline = Date.now() + task.after_audio_minutes * 60000;
      saveState(task.id, state);
    });
    audio.addEventListener("error", () => {
      audioPlaying = false;
      showNotice(`Не удалось воспроизвести файл ${sources[index]?.label || ""}.`);
    });
    const volume = el("input", {
      type: "range", min: 0, max: 1, step: 0.05, value: 1,
      "aria-label": "Громкость",
      oninput: (event) => { audio.volume = Number(event.target.value); },
    });
    bar.append(el("label", { class: "volume" }, "Громкость", volume));
    timer.textContent = "Запись";
    addUnloadGuard(() => !finished && audioPlaying);
    onViewCleanup(() => { revokeCurrent(); audio.pause(); });
    play();
  } else if (task.skill === "listening" && !state.deadline) {
    timer.textContent = "Запись";
    showNotice("Страница перезагружалась, поэтому запись остановилась. Заполни, что успел, и сдай ответы.");
  }

  bar.append(timer, submit);
  const aside = el("aside", { class: `answers${task.skill === "writing" ? " wide" : ""}` },
    jumps.length ? el("p", { class: "group-head" }, jumps) : "",
    flaggedBar,
    groups);
  root.replaceChildren(el("div", { class: "work" }, bar, notice,
    createSplit(pdf.pane, aside, task.skill === "writing" ? "writing" : "test")));
  onViewCleanup(() => { clearInterval(ticker); pdf.destroy(); });
  pdf.open();

  if (state.finishedAt && !state.submitted) {
    finished = true;
    controls.forEach((control) => { control.disabled = true; });
    submit.textContent = "Повторить отправку";
    return;
  }
  ticker = setInterval(tick, 1000);
  tick();
}

// Занятие: шаги с материалами, таймерами и полями, без автосдачи
const CAUSES = ["не расслышал", "ловушка", "перефраз", "орфография", "потерял место", "не успел"];

function beep() {
  try {
    const context = new AudioContext();
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.frequency.value = 880;
    gain.gain.value = 0.15;
    tone.connect(gain).connect(context.destination);
    tone.onended = () => context.close();
    tone.start();
    tone.stop(context.currentTime + 0.5);
  } catch {
    // Без звука: таймер всё равно покажет 00:00
  }
}

// Обратный отсчёт со звуком в конце; ничего не сдаёт, переживает переключение шагов
function countdown(label, seconds, timerKey, state, taskId) {
  state.timers ||= {};
  const saved = state.timers[timerKey];
  const fullMs = seconds * 1000;
  let left = saved?.left ?? fullMs;
  let end = saved?.end ?? null;
  let done = Boolean(saved?.done);
  let ticker = null;

  const persist = () => {
    state.timers[timerKey] = { left, end, done };
    saveState(taskId, state);
  };

  const face = el("span", { class: "countdown-face" }, formatTime(left));
  const button = el("button", { type: "button" }, "Старт");
  const reset = el("button", { type: "button", class: "link-button", hidden: true }, "сбросить");

  const markDone = (withBeep) => {
    clearInterval(ticker);
    ticker = null;
    left = 0;
    end = null;
    done = true;
    face.textContent = "00:00";
    face.classList.add("over");
    button.textContent = "Время вышло";
    button.disabled = true;
    reset.hidden = false;
    persist();
    if (withBeep) beep();
  };

  const tick = () => {
    const now = end - Date.now();
    face.textContent = formatTime(now);
    if (now <= 0) markDone(true);
  };

  if (end) {
    const remaining = end - Date.now();
    if (remaining <= 0) {
      markDone(false);
    } else {
      left = remaining;
      face.textContent = formatTime(remaining);
      button.textContent = "Пауза";
      reset.hidden = false;
      ticker = setInterval(tick, 250);
    }
  } else if (done) {
    markDone(false);
  } else if (left < fullMs) {
    face.textContent = formatTime(left);
    button.textContent = "Дальше";
    reset.hidden = false;
  }

  button.addEventListener("click", () => {
    if (ticker) {
      clearInterval(ticker);
      ticker = null;
      left = Math.max(0, end - Date.now());
      end = null;
      button.textContent = "Дальше";
      persist();
      return;
    }
    end = Date.now() + left;
    done = false;
    ticker = setInterval(tick, 250);
    button.textContent = "Пауза";
    reset.hidden = false;
    persist();
  });

  reset.addEventListener("click", () => {
    clearInterval(ticker);
    ticker = null;
    left = fullMs;
    end = null;
    done = false;
    face.textContent = formatTime(left);
    face.classList.remove("over");
    button.textContent = "Старт";
    button.disabled = false;
    reset.hidden = true;
    delete state.timers[timerKey];
    saveState(taskId, state);
  });

  onViewCleanup(() => { if (ticker) clearInterval(ticker); });
  return el("div", { class: "countdown" }, el("span", { class: "countdown-label" }, label), face, button, reset);
}

// Плеер для разбора: нативный Range-стриминг, пауза, перемотка ±5 с, замедление и хоткеи
function audioPlayer(name, onRegister) {
  const url = `/audio/${encodeURIComponent(name)}`;
  const audio = el("audio", { controls: true, preload: "metadata", src: url });
  const status = el("span", { class: "muted" }, "");
  fetch(url, { method: "HEAD" })
    .then((response) => { if (!response.ok) status.textContent = "нет файла в resources/books/"; })
    .catch(() => { status.textContent = "нет файла в resources/books/"; });
  audio.addEventListener("error", () => { status.textContent = "нет файла в resources/books/"; });
  onViewCleanup(() => { audio.pause(); });
  onRegister?.(audio);

  const speeds = [1, 0.85, 0.7].map((rate) => el("button", {
    type: "button",
    "aria-pressed": String(rate === 1),
    onclick(event) {
      audio.playbackRate = rate;
      speeds.forEach((other) => other.setAttribute("aria-pressed", String(other === event.currentTarget)));
    },
  }, `×${rate}`));
  const jump = (delta) => {
    const target = audio.currentTime + delta;
    audio.currentTime = Math.max(0, Number.isFinite(audio.duration) ? Math.min(audio.duration, target) : target);
  };
  return el("div", { class: "player" },
    el("div", { class: "player-name" }, name.split("/").pop(), " ", status),
    audio,
    el("div", { class: "options player-controls" },
      el("button", { type: "button", onclick: () => jump(-5) }, "−5 с"),
      el("button", { type: "button", onclick: () => jump(5) }, "+5 с"),
      speeds,
      el("span", { class: "muted player-hint" },
        el("kbd", {}, "Пробел"), "пауза",
        el("kbd", {}, "←"), el("kbd", {}, "→"), "±5 с")));
}

function lessonFields(task) {
  return task.steps.flatMap((step) => step.fields || []).filter((field) => field.key);
}

// Страницы книги поверх занятия: открыть вопросы и вернуться к транскрипту на том же месте
function showPages(pdfName, range, title) {
  const pdf = createPdfPane({ pdf: pdfName, page_range: range });
  const dialog = el("dialog", { class: "pages-dialog", onclose: () => { pdf.destroy(); dialog.remove(); } },
    el("div", { class: "group-head" },
      el("strong", {}, title),
      el("button", { type: "button", onclick: () => dialog.close() }, "Закрыть", el("kbd", {}, "Esc"))),
    pdf.pane);
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  document.body.append(dialog);
  dialog.showModal();
  pdf.open();
}

// Запись голоса: файл уходит на сервер в speaking/audio/, в поле — его имя
function recorder(field, taskId, state, save, recorders) {
  const saved = state.answers[field.key];
  const status = el("span", { class: "muted mono" }, saved ? `speaking/audio/${saved}` : "");
  const face = el("span", { class: "countdown-face" }, "00:00");
  const player = el("audio", { controls: true, hidden: !saved });
  if (saved) player.src = `/audio/${encodeURIComponent(saved)}`;
  const button = el("button", { type: "button", class: "primary" },
    icon("mic"), saved ? "Записать заново" : "Записать");
  let media = null;
  let activeStream = null;
  let recTicker = null;
  let aborted = false;

  const abort = () => {
    aborted = true;
    clearInterval(recTicker);
    if (media && media.state !== "inactive") {
      try { media.stop(); } catch {}
    }
    if (activeStream) {
      activeStream.getTracks().forEach((track) => track.stop());
      activeStream = null;
    }
    media = null;
  };
  recorders?.push({ isRecording: () => Boolean(media), abort });
  addUnloadGuard(() => Boolean(media));
  onViewCleanup(() => { abort(); player.pause(); });

  async function upload(blob, mime) {
    status.textContent = "сохраняю…";
    try {
      const response = await fetch(`/api/recording?task=${encodeURIComponent(taskId)}&key=${encodeURIComponent(field.key)}`, {
        method: "POST", headers: { "Content-Type": mime }, body: blob,
      });
      if (!response.ok) throw new Error(String(response.status));
      const { file } = await response.json();
      save(field.key, file);
      status.textContent = `speaking/audio/${file}`;
    } catch {
      // Запись не должна пропасть: её можно скачать и положить в папку руками
      status.replaceChildren("не сохранилось на сервер — ",
        el("a", { href: player.src, download: `${field.key}${mime.includes("mp4") ? ".m4a" : ".webm"}` }, "скачай запись"),
        " и положи в speaking/audio/");
    }
  }

  button.addEventListener("click", async () => {
    if (media) return media.stop();
    if (state.answers[field.key] && !confirm("Записать заново? Прошлая запись останется в speaking/audio/.")) return;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      status.textContent = "Нет доступа к микрофону: разреши его в настройках браузера для localhost.";
      return;
    }
    aborted = false;
    activeStream = stream;
    const type = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
    media = new MediaRecorder(stream, type ? { mimeType: type } : {});
    const chunks = [];
    const started = Date.now();
    recTicker = setInterval(() => { face.textContent = formatTime(Date.now() - started); }, 250);
    media.addEventListener("dataavailable", (event) => chunks.push(event.data));
    media.addEventListener("stop", () => {
      clearInterval(recTicker);
      stream.getTracks().forEach((track) => track.stop());
      if (activeStream === stream) activeStream = null;
      const mime = (media?.mimeType || type || "audio/webm").split(";")[0];
      media = null;
      if (aborted) return;
      const blob = new Blob(chunks, { type: mime });
      button.replaceChildren(icon("mic"), "Записать заново");
      face.classList.remove("over");
      player.src = URL.createObjectURL(blob);
      player.hidden = false;
      upload(blob, mime);
    });
    media.start(1000);
    button.replaceChildren(icon("square"), "Стоп");
    face.classList.add("over");
    status.textContent = "идёт запись";
  });

  return el("div", { class: "field" },
    el("div", { class: "field-label" }, el("strong", {}, field.label), field.note ? el("span", { class: "muted" }, ` · ${field.note}`) : ""),
    el("div", { class: "countdown" }, button, face, status),
    player);
}

function lessonField(field, state, save, openPages, taskId, ctx = {}) {
  const hasAnswer = Object.prototype.hasOwnProperty.call(state.answers, field.key);
  const value = hasAnswer ? state.answers[field.key] : (field.value ?? "");
  const pagesLink = field.page && openPages
    ? el("button", { type: "button", class: "link-button", onclick: () => openPages([field.page, field.page], `Вопрос ${field.label}`) }, "вопрос")
    : "";
  if (field.type === "heading") return el("h3", { class: "field-heading" }, field.label);
  if (field.type === "record") return recorder(field, taskId, state, save, ctx.recorders);
  if (field.type === "check") {
    const input = el("input", { type: "checkbox", checked: Boolean(value), onchange: (event) => save(field.key, event.target.checked) });
    ctx.checks?.set(field.key, input);
    return el("label", { class: "check" }, input, field.label);
  }
  if (field.type === "choice") {
    const options = field.options || CAUSES;
    const hasSuggestion = Boolean(field.value);
    let confirmed = hasAnswer;
    let selected = value;
    const badge = hasSuggestion
      ? el("span", { class: `badge ${confirmed ? "badge-confirmed" : "badge-suggested"}` },
        confirmed ? "подтверждено" : "предположение агента")
      : "";
    const confirmBtn = hasSuggestion && !confirmed
      ? el("button", { type: "button", class: "link-button confirm-btn", onclick: () => choose(field.value) }, "Подтвердить")
      : null;

    const buttons = options.map((option) => el("button", {
      type: "button",
      class: !confirmed && hasSuggestion && option === field.value ? "suggested" : "",
      "aria-pressed": String(confirmed && selected === option),
      onclick: () => choose(option),
    }, option));

    function choose(option) {
      confirmed = true;
      selected = option;
      save(field.key, option);
      buttons.forEach((other) => {
        other.classList.remove("suggested");
        other.setAttribute("aria-pressed", String(other.textContent === option));
      });
      if (badge) {
        badge.className = "badge badge-confirmed";
        badge.textContent = "подтверждено";
      }
      if (confirmBtn) confirmBtn.hidden = true;
    }

    const commentKey = `${field.key}_comment`;
    return el("div", { class: "field" },
      el("div", { class: "field-label" },
        el("strong", {}, field.label), " ", pagesLink, " ", badge, " ", confirmBtn || "",
        field.note ? el("span", { class: "muted" }, ` · ${field.note}`) : ""),
      el("div", { class: "options" }, buttons),
      field.comment ? el("input", {
        type: "text",
        placeholder: "что было на самом деле (если не так)",
        value: state.answers[commentKey] || "",
        "aria-label": `${field.label}: комментарий`,
        oninput: (event) => save(commentKey, event.target.value),
      }) : "");
  }
  const multiline = field.type === "textarea";
  const input = el(multiline ? "textarea" : "input", {
    value,
    rows: field.rows || 6,
    spellcheck: false,
    autocomplete: "off",
    placeholder: field.placeholder || "",
    "aria-label": field.label,
  });
  if (!multiline) input.type = "text";
  const count = el("div", { class: "count" });
  const update = () => { if (multiline) count.textContent = `Слов: ${countWords(input.value)}`; };
  input.addEventListener("input", () => { save(field.key, input.value); update(); });
  update();
  return el("label", { class: `field${multiline ? " long" : ""}` },
    el("div", { class: "field-label" }, el("strong", {}, field.label), " ", pagesLink, field.note ? el("span", { class: "muted" }, ` · ${field.note}`) : ""),
    input, multiline ? count : "");
}

function summarizeTestAnswer(data) {
  const words = Object.entries(data?.words || {});
  if (words.length) {
    return words.map(([k, n]) => `${words.length > 1 ? `${k}: ` : ""}${n} слов`).join(", ");
  }
  const entries = Object.entries(data?.answers || {});
  const filled = entries.filter(([, v]) => String(v).trim()).length;
  return `${filled} из ${entries.length} ответов`;
}

function showLessonStart(task, state) {
  runViewCleanups();
  const total = task.steps.reduce((sum, step) => sum + (step.minutes || 0), 0);
  renderPage("tasks", false,
    el("div", { class: "page-head" }, el("h1", {}, task.title)),
    el("p", { class: "page-subtitle" }, `${task.pack} · около ${total} мин`),
    task.intro ? el("div", { class: "tips" }, markdown(task.intro)) : "",
    el("div", { class: "card" }, el("ol", { class: "steps-overview" }, task.steps.map((step) =>
      el("li", {}, step.title, step.minutes ? el("span", { class: "muted mono" }, ` · ${step.minutes} мин`) : "")))),
    el("ul", { class: "muted" },
      el("li", {}, "Таймеры шагов — подсказка: по нулю прозвучит сигнал, но ничего не сдастся"),
      el("li", {}, "Всё, что вписываешь, сохраняется в браузере"),
      el("li", {}, "В конце нажми «Отправить» и напиши в чате «проверь»")),
    el("button", {
      class: "primary",
      onclick() {
        state.startedAt = new Date().toISOString();
        state.step = 0;
        saveState(task.id, state);
        showLesson(task, state);
      },
    }, "Начать"));
}

function showLesson(task, state) {
  runViewCleanups();
  document.title = task.title;
  const index = Math.min(state.step || 0, task.steps.length - 1);
  const step = task.steps[index];
  const last = index === task.steps.length - 1;
  const notice = el("div", { class: "notice", hidden: true });
  const recorders = [];
  const checks = new Map();
  const players = [];
  let activeAudio = null;

  const save = (key, value) => {
    state.answers[key] = value;
    saveState(task.id, state);
  };
  const go = (next) => {
    if (recorders.some((r) => r.isRecording())) {
      if (!confirm("Идёт запись голоса. Остановить и перейти на другой шаг? Несохранённая запись пропадёт.")) return;
      recorders.forEach((r) => r.abort());
    }
    state.step = next;
    saveState(task.id, state);
    showLesson(task, state);
    window.scrollTo(0, 0);
  };

  const elapsed = Math.round((Date.now() - new Date(state.startedAt)) / 60000);
  const minutesField = last && el("label", { class: "field" },
    el("div", { class: "field-label" }, el("strong", {}, "Сколько минут ушло на занятие"),
      el("span", { class: "muted" }, " · без перерывов, примерно")),
    el("input", {
      type: "text",
      inputMode: "numeric",
      // Если занятие растянулось на дни, время по часам бессмысленно: пусть впишет сам
      value: state.answers._minutes ?? (elapsed <= (task.minutes || 55) * 2 ? String(elapsed) : ""),
      oninput: (event) => save("_minutes", event.target.value),
    }));

  async function send() {
    if (recorders.some((r) => r.isRecording())) {
      alert("Сначала останови запись голоса и дождись сохранения файла.");
      return;
    }
    const fields = lessonFields(task);
    const hasAnswer = (field) => Object.prototype.hasOwnProperty.call(state.answers, field.key);
    const value = (field) => (hasAnswer(field) ? state.answers[field.key] : (field.value ?? ""));
    const payload = {
      id: task.id,
      title: task.title,
      kind: "lesson",
      started_at: state.startedAt,
      finished_at: new Date().toISOString(),
      minutes: Number(state.answers._minutes ?? minutesField.querySelector("input").value) || null,
      steps: task.steps.map((s) => ({
        title: s.title,
        fields: (s.fields || []).filter((field) => field.key).map((field) => ({
          key: field.key,
          label: field.label,
          ...(field.note ? { note: field.note } : {}),
          ...(field.type === "choice" ? { suggested: field.value ?? "", confirmed: hasAnswer(field) } : {}),
          value: value(field),
          ...(field.comment ? { comment: state.answers[`${field.key}_comment`] || "" } : {}),
        })),
      })),
    };
    const blank = fields.filter((field) => field.type !== "check" && !String(value(field)).trim()).map((field) => field.label);
    const unconfirmed = fields.filter((field) => field.type === "choice" && field.value && !hasAnswer(field)).map((field) => field.label);
    const notes = [];
    if (blank.length) notes.push(`пустые поля: ${blank.join(", ")}`);
    if (unconfirmed.length) notes.push(`не подтверждены причины: ${unconfirmed.join(", ")}`);
    if (!confirm(notes.length ? `Отправить? (${notes.join("; ")}).` : "Отправить?")) return;
    try {
      const response = await fetch("/api/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error(String(response.status));
      state.submitted = true;
      state.file = (await response.json()).file;
      saveState(task.id, state);
      showDone(task, state);
    } catch {
      notice.textContent = "Не отправилось, но всё осталось на странице. Проверь, что сервер запущен, и нажми ещё раз.";
      notice.hidden = false;
    }
  }

  const tabs = el("nav", { class: "step-tabs" }, task.steps.map((s, n) =>
    el("button", { type: "button", "aria-current": n === index ? "step" : "false", onclick: () => go(n) }, `${n + 1}. ${s.title}`)));
  const timers = [
    step.minutes ? countdown("Шаг", step.minutes * 60, `s${index}:step`, state, task.id) : null,
    ...(step.timers || []).map((timer, i) => countdown(timer.label, timer.seconds, `s${index}:t${i}`, state, task.id)),
  ].filter(Boolean);
  const tipsLink = step.tips && el("a", { href: `/?view=tips&f=${step.tips}`, target: "_blank" }, "советы →");
  const openPages = (range, title) => showPages(step.pdf || task.pdf, range, title);
  const questionLinks = (step.questions || []).map((q) =>
    el("button", { type: "button", onclick: () => openPages(q.pages, q.label) }, q.label));

  const registerPlayer = (audio) => {
    players.push(audio);
    if (!activeAudio) activeAudio = audio;
    const setActive = () => { activeAudio = audio; };
    audio.addEventListener("play", setActive);
    audio.addEventListener("focus", setActive);
    audio.addEventListener("click", setActive);
  };

  if ((step.audio || []).length) {
    const onPlayerKey = (event) => {
      if (!activeAudio || isEditableTarget(event.target)) return;
      if (event.target?.closest?.("dialog[open], .splitter")) return;
      if (event.code === "Space") {
        if (event.target?.closest?.("button, a, summary")) return;
        event.preventDefault();
        if (activeAudio.paused) activeAudio.play().catch(() => {});
        else activeAudio.pause();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const delta = event.key === "ArrowLeft" ? -5 : 5;
        const target = activeAudio.currentTime + delta;
        activeAudio.currentTime = Math.max(0, Number.isFinite(activeAudio.duration) ? Math.min(activeAudio.duration, target) : target);
      }
    };
    document.addEventListener("keydown", onPlayerKey);
    onViewCleanup(() => document.removeEventListener("keydown", onPlayerKey));
  }

  let linkedTaskBlock = "";
  const prevStepTask = !step.task ? [...task.steps.slice(0, index)].reverse().find((s) => s.task)?.task : null;
  const watchedTaskId = step.task || prevStepTask;
  if (watchedTaskId) {
    const statusBox = el("div", { class: "linked-task" });
    if (step.task) {
      linkedTaskBlock = el("div", { class: "linked-wrap" },
        el("p", {}, el("a", { href: `/?id=${step.task}`, target: "_blank" }, "Открыть задание на время →")),
        statusBox);
    } else {
      linkedTaskBlock = statusBox;
    }

    let alive = true;
    let lastRendered = null;
    onViewCleanup(() => { alive = false; });

    const refreshLinked = async () => {
      try {
        const res = await fetch(`/api/answer?task=${encodeURIComponent(watchedTaskId)}`);
        if (!alive || !res.ok) return;
        const { file, data } = await res.json();
        if (!alive) return;
        if (!file || !data) {
          lastRendered = null;
          if (step.task) statusBox.replaceChildren(el("p", { class: "muted" }, "Пока не сдано — статус обновится, когда вернёшься с теста."));
          else statusBox.replaceChildren();
          return;
        }
        const renderKey = `${file}:${data.finished_at || ""}`;
        const summary = summarizeTestAnswer(data);
        const recent = Boolean(state.startedAt && data.finished_at && data.finished_at >= state.startedAt);
        const viewLink = el("a", { href: `/?view=answer&file=${encodeURIComponent(file)}`, target: "_blank" }, "Открыть в новой вкладке →");
        if (step.task) {
          statusBox.replaceChildren(el("p", { class: recent ? "linked-done" : "muted" },
            recent ? icon("check") : "",
            recent ? `Сдано в этом занятии (${summary}) · ` : `Последняя сдача: ${file.slice(0, 10)} (${summary}) · `,
            viewLink));
          if (recent && checks.size === 1) {
            const [[checkKey, checkbox]] = checks;
            if (!Object.prototype.hasOwnProperty.call(state.answers, checkKey)) {
              checkbox.checked = true;
              save(checkKey, true);
            }
          }
        } else {
          if (lastRendered === renderKey) return;
          const wasOpen = Boolean(statusBox.querySelector("details")?.open);
          lastRendered = renderKey;
          const flaggedSet = new Set(data.flagged || []);
          const wordKeys = new Set(Object.keys(data.words || {}));
          const flaggedBlock = flaggedSet.size
            ? el("div", { class: "flagged-bar linked-flagged" },
              icon("flag"),
              el("span", { class: "muted" }, "Сомнительные:"),
              el("span", { class: "mono" }, [...flaggedSet].join(", ")))
            : "";
          const essays = Object.entries(data.words || {}).map(([k, count]) =>
            el("div", { class: "essay-preview" },
              el("div", { class: "muted" }, `${k} (${count} слов):`),
              el("pre", { class: "essay-text" }, data.answers?.[k] || "")));
          const shortRows = Object.entries(data.answers || {})
            .filter(([key]) => !wordKeys.has(key))
            .map(([key, val]) => [
              el("span", { class: "mono muted" }, key),
              String(val || "").trim() || "—",
              flaggedSet.has(key) ? el("span", { class: "badge badge-suggested" }, "сомневаюсь") : "",
            ]);
          const answersBlock = shortRows.length
            ? el("div", { class: "linked-answers" },
              table(
                flaggedSet.size ? ["№", "Ответ", "Пометка"] : ["№", "Ответ"],
                flaggedSet.size ? shortRows : shortRows.map(([k, v]) => [k, v]),
              ))
            : "";
          statusBox.replaceChildren(el("details", { class: "card linked-preview", open: wasOpen },
            el("summary", {}, `Мой сданный тест (${summary})`),
            el("p", { class: "muted linked-meta" }, el("span", { class: "mono" }, `answers/${file}`), " · ", viewLink),
            flaggedBlock,
            answersBlock,
            ...essays));
        }
      } catch {}
    };

    const onFocus = () => { if (document.visibilityState !== "hidden") refreshLinked(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    onViewCleanup(() => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    });
    // Вызовем после сборки полей, чтобы checks уже был заполнен
    queueMicrotask(refreshLinked);
  }

  const fieldCtx = { recorders, checks };
  const panel = el("section", { class: "lesson-step" },
    tabs,
    el("div", { class: "group-head" },
      el("h2", {}, `Шаг ${index + 1} из ${task.steps.length}: ${step.title}`),
      tipsLink || ""),
    timers.length ? el("div", { class: "timers" }, timers) : "",
    step.text ? el("div", { class: "tips" }, markdown(step.text)) : "",
    questionLinks.length ? el("div", { class: "options" }, questionLinks) : "",
    (step.audio || []).map((name) => audioPlayer(name, registerPlayer)),
    linkedTaskBlock,
    (step.fields || []).map((field) => lessonField(field, state, save, openPages, task.id, fieldCtx)),
    minutesField || "",
    el("div", { class: "step-nav" },
      index ? el("button", { type: "button", onclick: () => go(index - 1) }, icon("arrowLeft"), "Назад") : el("span"),
      last
        ? el("button", { type: "button", class: "primary", onclick: send }, "Отправить")
        : el("button", { type: "button", class: "primary", onclick: () => go(index + 1) }, "Дальше", icon("arrowRight"))));

  const bar = el("div", { class: "bar" },
    el("a", { href: "/" }, icon("arrowLeft"), "Задания"),
    el("div", { class: "title" }, task.title));
  if (step.pages) {
    const pdf = createPdfPane({ pdf: step.pdf || task.pdf, page_range: step.pages });
    const aside = el("aside", { class: "answers wide" }, panel);
    root.replaceChildren(el("div", { class: "work" }, bar, notice, createSplit(pdf.pane, aside, "lesson")));
    onViewCleanup(() => pdf.destroy());
    pdf.open();
  } else {
    root.replaceChildren(el("div", { class: "lesson-plain" }, bar, notice, el("main", { class: "page" }, panel)));
  }
}

function showTask(task) {
  const state = loadState(task.id);
  document.title = task.title;
  if (state.submitted) showDone(task, state);
  else if (task.kind === "lesson") (state.startedAt ? showLesson : showLessonStart)(task, state);
  else if (state.startedAt) showWork(task, state);
  else showStart(task, state);
}

async function main() {
  const params = new URLSearchParams(location.search);
  if (params.get("view") === "stats") return showStats();
  if (params.get("view") === "tips") return showTips();
  if (params.get("view") === "answer") return showAnswer();
  const id = params.get("id");
  if (!id) return showIndex();
  const response = await fetch(`/api/task?id=${encodeURIComponent(id)}`);
  if (!response.ok) {
    renderPage("tasks", false, el("p", { class: "muted" }, "Задание не найдено"));
    return;
  }
  showTask(await response.json());
}

main();
