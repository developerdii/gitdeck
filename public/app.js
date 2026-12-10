"use strict";
// ---------------- helpers ----------------
const $ = (s, r = document) => r.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const base = (p) => p.split("/").pop();
const dirOf = (p) => { const i = p.lastIndexOf("/"); return i < 0 ? "" : p.slice(0, i); };
function ago(t) {
  const s = Date.now() / 1000 - t;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  const d = new Date(t * 1000);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
const fullDate = (t) => new Date(t * 1000).toLocaleString();

async function api(path, body) {
  const opts = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json", "X-Gitdeck": "1" }, body: JSON.stringify(body) };
  let r;
  try {
    r = await fetch(path, opts);
  } catch {
    throw new Error("Can't reach the gitdeck server. Is it still running in the terminal?");
  }
  const text = await r.text().catch(() => "");
  let j;
  try { j = JSON.parse(text); } catch { j = { error: text.trim() ? `HTTP ${r.status}` : "Lost connection to the gitdeck server" }; }
  if (!r.ok || j.error) { const e = new Error(j.error || `HTTP ${r.status}`); e.status = r.status; throw e; }
  return j;
}
const qs = (o) => "?" + new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== "")).toString();

function toast(msg, kind = "") {
  const t = h("div", { class: `toast ${kind}` }, msg);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), kind === "err" ? 9000 : 3500);
  t.onclick = () => t.remove();
}

let busyCount = 0;
async function op(label, fn, { quiet = false } = {}) {
  busyCount++;
  $("#opState").classList.add("busy");
  $("#opText").textContent = label + "…";
  try {
    const r = await fn();
    if (!quiet) toast(`${label}: done`, "ok");
    return r;
  } catch (e) {
    toast(`${label} failed:\n${e.message}`, "err");
    throw e;
  } finally {
    if (--busyCount === 0) { $("#opState").classList.remove("busy"); $("#opText").textContent = ""; }
  }
}

// modal: { title, body, code, input, value, checks:[{id,label,checked}], ok, danger, cancel }
function modal(o) {
  return new Promise((resolve) => {
    const m = $("#modal");
    m.innerHTML = "";
    const input = o.input ? h("input", { type: "text", placeholder: o.input, value: o.value || "" }) : null;
    const checks = (o.checks || []).map((c) => ({ ...c, el: h("input", { type: "checkbox", checked: c.checked }) }));
    const close = (v) => { $("#modalWrap").style.display = "none"; document.removeEventListener("keydown", key, true); resolve(v); };
    const okBtn = h("button", { class: `btn ${o.danger ? "danger" : "primary"}` }, o.ok || "OK");
    const ret = () => close({ value: input ? input.value.trim() : true, ...Object.fromEntries(checks.map((c) => [c.id, c.el.checked])) });
    okBtn.onclick = ret;
    const key = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); close(null); }
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); ret(); }
    };
    document.addEventListener("keydown", key, true);
    m.append(...[
      h("h3", {}, o.title),
      o.body ? h("div", { class: `body ${o.code ? "code" : ""}` }, o.body) : null,
      input,
      checks.length ? h("div", { class: "opts" }, checks.map((c) => h("label", {}, c.el, c.label))) : null,
      h("div", { class: "btns" }, o.cancel === false ? null : h("button", { class: "btn", onclick: () => close(null) }, o.cancel || "Cancel"), okBtn),
    ].filter(Boolean));
    $("#modalWrap").style.display = "flex";
    (input || okBtn).focus();
    if (input) input.select();
  });
}

let openPopup = null;
function closePopup() { if (openPopup) { openPopup.remove(); openPopup = null; } }
document.addEventListener("mousedown", (e) => { if (openPopup && !openPopup.contains(e.target)) closePopup(); });
function contextMenu(e, items) {
  e.preventDefault();
  closePopup();
  const m = h("div", { class: "popup menu" });
  for (const it of items) {
    if (!it) continue;
    if (it === "-") { m.append(h("div", { class: "msep" })); continue; }
    m.append(h("div", { class: `mi ${it.danger ? "danger" : ""}`, onclick: () => { closePopup(); it.fn(); } }, it.label));
  }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(e.clientX, innerWidth - r.width - 8) + "px";
  m.style.top = Math.min(e.clientY, innerHeight - r.height - 8) + "px";
  openPopup = m;
}

const KIND_LABEL = { modified: "Modified", added: "Added", deleted: "Deleted", renamed: "Renamed", unversioned: "Unversioned", conflict: "Conflict" };
const fileIcon = () => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("class", "ficon");
  s.innerHTML = '<path d="M4 1.5h5.5L13 5v9.5H4z" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M9.5 1.5V5H13" fill="none" stroke="currentColor" stroke-width="1.1"/>';
  return s;
};
const folderIcon = () => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("class", "ficon");
  s.innerHTML = '<path d="M1.5 3.5h4.5l1.5 1.5h7v8.5h-13z" fill="#8a7d5b55" stroke="#c9b37a" stroke-width="1"/>';
  return s;
};

// ---------------- state ----------------
const S = {
  status: null,
  checked: new Set(),
  seen: new Set(),
  collapsed: new Set(),
  groupByDir: localStorage.getItem("gd-group") !== "0",
  selectedChange: null,
  tab: localStorage.getItem("gd-tab") || "commit",
  tree: null,
  projOpen: new Set(JSON.parse(localStorage.getItem("gd-proj-open") || "[]")),
  log: { ref: "HEAD", items: [], selected: null, done: false },
  stashes: [],
  stashSel: null,
  view: localStorage.getItem("gd-view") || (innerWidth < 1100 ? "modal" : "panel"),
  changeOrder: [],
  commitFiles: {},
  open: null, // { type: 'work'|'commit'|'file', path, orig, hash }
};

// ---------------- toolbar ----------------
async function refreshStatus() {
  const st = await api("/api/status");
  S.status = st;
  document.title = `${st.repo} · ${st.branch || "detached"} — gitdeck`;
  $("#repoName").textContent = st.repo;
  $("#repoName").title = st.root;
  $("#branchName").textContent = st.branch || `HEAD (${(st.oid || "").slice(0, 7)})`;
  $("#ahead").textContent = st.ahead ? `↑${st.ahead}` : "";
  $("#behind").textContent = st.behind ? `↓${st.behind}` : "";
  const ip = $("#inProgress");
  if (st.inProgress) {
    ip.style.display = "inline-block";
    ip.innerHTML = "";
    ip.append(`${st.inProgress} in progress`, h("button", { onclick: () => op("Abort", () => api("/api/abort", {})).then(refreshAll) }, "Abort"));
  } else ip.style.display = "none";
  // check newly seen changes by default (except unversioned files)
  const now = new Set();
  for (const f of st.files) {
    now.add(f.path);
    if (!S.seen.has(f.path)) {
      S.seen.add(f.path);
      if (f.kind !== "unversioned") S.checked.add(f.path);
    }
  }
  for (const p of [...S.checked]) if (!now.has(p)) S.checked.delete(p);
  for (const p of [...S.seen]) if (!now.has(p)) S.seen.delete(p);
  $("#changeCount").textContent = st.files.length ? st.files.length : "";
  renderChanges();
  if (S.tree) renderProject();
}

$("#pullBtn").onclick = () => op("Pull", () => api("/api/pull", {})).then(refreshAll);
$("#pushBtn").onclick = async (e) => {
  if (e.altKey) {
    const r = await modal({ title: "Force push", body: "This will push with --force-with-lease. Are you sure?", ok: "Force Push", danger: true });
    if (!r) return;
  }
  op("Push", () => api("/api/push", { force: e.altKey })).then(refreshAll);
};
$("#fetchBtn").onclick = () => op("Fetch", () => api("/api/fetch", {})).then(refreshAll);

// ---------------- Commit pane ----------------
function groupFiles(files) {
  return {
    conflict: files.filter((f) => f.kind === "conflict"),
    changes: files.filter((f) => f.kind !== "unversioned" && f.kind !== "conflict"),
    unversioned: files.filter((f) => f.kind === "unversioned"),
  };
}

function renderChanges() {
  const tree = $("#changeTree");
  const scroll = tree.scrollTop;
  tree.innerHTML = "";
  const st = S.status;
  if (!st) return;
  const filter = $("#changeFilter").value.trim().toLowerCase();
  const files = filter ? st.files.filter((f) => f.path.toLowerCase().includes(filter)) : st.files;
  const g = groupFiles(files);
  const frag = document.createDocumentFragment();
  S.changeOrder = [];
  const section = (key, title, list) => {
    if (!list.length) return;
    const id = "grp:" + key;
    S.changeOrder.push(...(S.groupByDir ? [...list].sort((a, b) => dirOf(a.path).localeCompare(dirOf(b.path))) : list));
    frag.append(groupRow(id, title, list, 0));
    if (S.collapsed.has(id)) return;
    if (S.groupByDir) {
      const byDir = new Map();
      for (const f of list) { const d = dirOf(f.path); if (!byDir.has(d)) byDir.set(d, []); byDir.get(d).push(f); }
      for (const [d, fl] of [...byDir].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (d) {
          const did = id + "/" + d;
          frag.append(groupRow(did, d, fl, 1, true));
          if (S.collapsed.has(did)) continue;
          for (const f of fl) frag.append(fileRow(f, 2, false));
        } else for (const f of fl) frag.append(fileRow(f, 1, false));
      }
    } else for (const f of list) frag.append(fileRow(f, 1, true));
  };
  section("conflict", "Merge Conflicts", g.conflict);
  section("changes", "Changes", g.changes);
  section("unversioned", "Unversioned Files", g.unversioned);
  if (!st.files.length) frag.append(h("div", { class: "hint" }, "No changes. Working tree clean ✓"));
  tree.append(frag);
  tree.scrollTop = scroll;
  updateSelInfo();
}

function groupRow(id, title, list, depth, isDir) {
  const n = list.filter((f) => S.checked.has(f.path)).length;
  const cb = h("input", { type: "checkbox" });
  cb.checked = n === list.length && n > 0;
  cb.indeterminate = n > 0 && n < list.length;
  cb.onclick = (e) => {
    e.stopPropagation();
    const on = n !== list.length;
    for (const f of list) on ? S.checked.add(f.path) : S.checked.delete(f.path);
    renderChanges();
  };
  const collapsed = S.collapsed.has(id);
  const row = h("div", { class: `row ${isDir ? "" : "group"}`, style: `padding-left:${6 + depth * 16}px` },
    h("span", { class: "tw" }, collapsed ? "▶" : "▼"), cb, isDir ? folderIcon() : null,
    h("span", { class: isDir ? "name" : "name" }, title), h("span", { class: "cnt" }, isDir ? list.length : `${list.length} ${list.length === 1 ? "file" : "files"}`));
  row.onclick = () => { collapsed ? S.collapsed.delete(id) : S.collapsed.add(id); renderChanges(); };
  row.oncontextmenu = (e) => contextMenu(e, [
    { label: "Rollback selected…", fn: () => rollback(list.filter((f) => S.checked.has(f.path))) },
    isDir && id.startsWith("grp:unversioned") ? { label: `Add to .gitignore: ${title}/`, fn: () => ignore(title + "/") } : null,
  ]);
  return row;
}

function fileRow(f, depth, showDir) {
  const cb = h("input", { type: "checkbox" });
  cb.checked = S.checked.has(f.path);
  cb.onclick = (e) => { e.stopPropagation(); cb.checked ? S.checked.add(f.path) : S.checked.delete(f.path); renderChanges(); };
  const sel = S.open && S.open.type === "work" && S.open.path === f.path;
  const row = h("div", { class: `row ${sel ? "selected" : ""}`, style: `padding-left:${6 + depth * 16 + 14}px`, title: `${f.path}\n${KIND_LABEL[f.kind]}${f.orig ? `  (was: ${f.orig})` : ""}` },
    cb, fileIcon(), h("span", { class: `name k-${f.kind}` }, base(f.path)),
    showDir && dirOf(f.path) ? h("span", { class: "dir" }, dirOf(f.path)) : null,
    f.staged ? h("span", { class: "cnt", title: "In index (staged)" }, "●") : null);
  row.onclick = () => openWork(f);
  row.oncontextmenu = (e) => contextMenu(e, [
    { label: "Show diff", fn: () => openWork(f) },
    f.kind !== "deleted" ? { label: "Open file", fn: () => openFile(f.path) } : null,
    f.kind === "conflict" ? { label: "Mark as resolved", fn: () => op("Mark resolved", () => api("/api/add", { paths: [f.path] })).then(refreshStatus) } : null,
    "-",
    { label: "Rollback…", fn: () => rollback([f]), danger: true },
    f.kind === "unversioned" ? { label: "Add to .gitignore", fn: () => ignore(f.path) } : null,
    f.kind === "unversioned" && dirOf(f.path) ? { label: `Add to .gitignore: ${dirOf(f.path).split("/")[0]}/`, fn: () => ignore(dirOf(f.path).split("/")[0] + "/") } : null,
    "-",
    { label: "Copy path", fn: () => navigator.clipboard.writeText(f.path) },
    { label: "Show history", fn: () => { S.log.path = f.path; loadLog(true); } },
  ]);
  return row;
}

function selectedFiles() { return (S.status?.files || []).filter((f) => S.checked.has(f.path)); }
function updateSelInfo() {
  const n = selectedFiles().length;
  $("#selInfo").textContent = n ? `${n} selected` : "";
}

async function rollback(files) {
  if (!files.length) return toast("No files selected to roll back");
  const unv = files.filter((f) => f.kind === "unversioned").length;
  const r = await modal({
    title: "Rollback changes",
    body: `Changes in ${files.length} file(s) will be discarded permanently.` + (unv ? `\n${unv} unversioned file(s) will be deleted from disk.` : "") + "\n\n" + files.slice(0, 12).map((f) => f.path).join("\n") + (files.length > 12 ? `\n… +${files.length - 12}` : ""),
    ok: "Rollback", danger: true,
  });
  if (!r) return;
  await op("Rollback", () => api("/api/rollback", { files }));
  if (S.open && files.some((f) => f.path === S.open.path)) clearEditor();
  refreshStatus();
}
async function ignore(pattern) {
  await op(`Added to .gitignore: ${pattern}`, () => api("/api/ignore", { pattern }));
  refreshStatus();
}

$("#rollbackBtn").onclick = () => rollback(selectedFiles());
$("#refreshBtn").onclick = () => refreshAll();
$("#groupBtn").onclick = () => { S.groupByDir = !S.groupByDir; localStorage.setItem("gd-group", S.groupByDir ? "1" : "0"); renderChanges(); };
$("#expandBtn").onclick = () => {
  if (S.collapsed.size) S.collapsed.clear();
  else for (const f of S.status.files) { const d = dirOf(f.path); if (d) for (const k of ["changes", "unversioned", "conflict"]) S.collapsed.add(`grp:${k}/${d}`); }
  renderChanges();
};
$("#changeFilter").oninput = () => renderChanges();

$("#amend").onchange = async (e) => {
  if (e.target.checked && !$("#commitMsg").value.trim()) {
    const r = await api("/api/lastmessage");
    $("#commitMsg").value = r.message;
  }
};

async function commit(push) {
  const message = $("#commitMsg").value.trim();
  const files = selectedFiles();
  const amend = $("#amend").checked;
  if (!message) { $("#commitMsg").focus(); return toast("Write a commit message", "err"); }
  if (!files.length && !amend) return toast("Select at least one file to commit", "err");
  if (files.length > 200) {
    const r = await modal({ title: "Many files", body: `${files.length} files will be committed. Continue?`, ok: "Commit" });
    if (!r) return;
  }
  await op(push ? "Commit and push" : "Commit", () => api("/api/commit", { message, files: files.map(({ path, orig }) => ({ path, orig })), amend, push }));
  $("#commitMsg").value = "";
  $("#amend").checked = false;
  refreshAll();
}
$("#commitBtn").onclick = () => commit(false);
$("#commitPushBtn").onclick = () => commit(true);
$("#commitMsg").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); commit(e.shiftKey); } });

// ---------------- Project pane ----------------
async function loadTree() {
  const r = await api("/api/tree");
  const root = { dirs: new Map(), files: [] };
  for (const p of r.files) {
    const parts = p.split("/");
    let n = root;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!n.dirs.has(parts[i])) n.dirs.set(parts[i], { dirs: new Map(), files: [], path: parts.slice(0, i + 1).join("/") });
      n = n.dirs.get(parts[i]);
    }
    n.files.push(p);
  }
  S.tree = { root, all: r.files };
  renderProject();
}

function renderProject() {
  const el = $("#projTree");
  const scroll = el.scrollTop;
  el.innerHTML = "";
  if (!S.tree) return;
  const kinds = new Map((S.status?.files || []).map((f) => [f.path, f.kind]));
  const dirKinds = new Set();
  for (const p of kinds.keys()) { let d = dirOf(p); while (d) { dirKinds.add(d); d = dirOf(d); } }
  const frag = document.createDocumentFragment();
  const filter = $("#projFilter").value.trim().toLowerCase();
  if (filter) {
    const hits = S.tree.all.filter((p) => p.toLowerCase().includes(filter)).slice(0, 500);
    for (const p of hits) frag.append(projFile(p, 0, kinds.get(p), true));
    if (!hits.length) frag.append(h("div", { class: "hint" }, "No matching files"));
  } else {
    const walk = (n, depth) => {
      for (const [name, d] of [...n.dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
        const open = S.projOpen.has(d.path);
        const row = h("div", { class: "row", style: `padding-left:${6 + depth * 16}px` },
          h("span", { class: "tw" }, open ? "▼" : "▶"), folderIcon(), h("span", { class: `name ${dirKinds.has(d.path) ? "k-modified" : ""}` }, name));
        row.onclick = () => { open ? S.projOpen.delete(d.path) : S.projOpen.add(d.path); localStorage.setItem("gd-proj-open", JSON.stringify([...S.projOpen])); renderProject(); };
        frag.append(row);
        if (open) walk(d, depth + 1);
      }
      for (const p of n.files.sort()) frag.append(projFile(p, depth, kinds.get(p)));
    };
    walk(S.tree.root, 0);
  }
  el.append(frag);
  el.scrollTop = scroll;
}

function projFile(p, depth, kind, showDir) {
  const sel = S.open && S.open.path === p && (S.open.type === "file" || S.open.type === "work");
  const row = h("div", { class: `row ${sel ? "selected" : ""}`, style: `padding-left:${6 + depth * 16 + 14}px`, title: p },
    fileIcon(), h("span", { class: `name ${kind ? "k-" + kind : ""}` }, base(p)), showDir ? h("span", { class: "dir" }, dirOf(p)) : null);
  row.onclick = () => openFile(p);
  row.oncontextmenu = (e) => contextMenu(e, [
    { label: "Open", fn: () => openFile(p) },
    kind ? { label: "Show diff", fn: () => openWork(S.status.files.find((f) => f.path === p)) } : null,
    { label: "Show history", fn: () => { S.log.path = p; loadLog(true); } },
    { label: "Copy path", fn: () => navigator.clipboard.writeText(p) },
  ]);
  return row;
}
$("#projFilter").oninput = () => renderProject();
$("#projCollapse").onclick = () => { S.projOpen.clear(); localStorage.setItem("gd-proj-open", "[]"); renderProject(); };

// ---------------- Stash pane ----------------
async function loadStashes() {
  const r = await api("/api/stashes");
  S.stashes = r.stashes;
  $("#stashCount").textContent = r.stashes.length || "";
  const el = $("#stashList");
  el.innerHTML = "";
  if (!r.stashes.length) el.append(h("div", { class: "hint" }, "No stashes"));
  for (const s of r.stashes) {
    const row = h("div", { class: `srow ${S.stashSel === s.ref ? "selected" : ""}` },
      h("div", { class: "t" }, s.subject), h("div", { class: "m" }, `${s.ref} · ${ago(s.date)}`));
    row.onclick = () => selectStash(s.ref);
    el.append(row);
  }
  if (S.stashSel && !r.stashes.some((s) => s.ref === S.stashSel)) selectStash(null);
}
async function selectStash(ref) {
  S.stashSel = ref;
  $("#stashActions").style.display = ref ? "flex" : "none";
  $("#stashFilesLabel").style.display = ref ? "block" : "none";
  const el = $("#stashFiles");
  el.innerHTML = "";
  for (const r of document.querySelectorAll("#stashList .srow")) r.classList.toggle("selected", r.querySelector(".m").textContent.startsWith(ref + " "));
  if (!ref) return;
  const c = await api("/api/commit" + qs({ hash: ref }));
  S.commitFiles[ref] = c.files;
  for (const f of c.files) el.append(commitFileRow(f, ref));
}
$("#stashBtn").onclick = async () => {
  await op("Stash", () => api("/api/stash", { message: $("#stashMsg").value.trim(), untracked: $("#stashUntracked").checked }));
  $("#stashMsg").value = "";
  refreshAll();
};
$("#stashPop").onclick = () => op("Stash pop", () => api("/api/stash/apply", { ref: S.stashSel, pop: true })).then(refreshAll);
$("#stashApply").onclick = () => op("Stash apply", () => api("/api/stash/apply", { ref: S.stashSel })).then(refreshAll);
$("#stashDrop").onclick = async () => {
  const r = await modal({ title: "Drop stash", body: `${S.stashSel} will be deleted permanently.`, ok: "Drop", danger: true });
  if (r) op("Stash drop", () => api("/api/stash/drop", { ref: S.stashSel })).then(refreshAll);
};

// ---------------- tabs ----------------
function setTab(t) {
  S.tab = t;
  localStorage.setItem("gd-tab", t);
  for (const b of document.querySelectorAll(".tab")) b.classList.toggle("active", b.dataset.tab === t);
  for (const p of document.querySelectorAll(".pane")) p.classList.toggle("active", p.id === "pane-" + t);
  if (t === "project" && !S.tree) loadTree();
  if (t === "stash") loadStashes();
}
for (const b of document.querySelectorAll(".tab")) b.onclick = () => setTab(b.dataset.tab);

// ---------------- Branch popup ----------------
async function showBranches() {
  if (openPopup?.id === "branchPopup") return closePopup();
  closePopup();
  const pop = h("div", { class: "popup", id: "branchPopup" });
  const input = h("input", { type: "text", placeholder: "Search branches or type a new name…" });
  const list = h("div", { id: "branchList" });
  pop.append(h("div", { class: "search" }, input), list);
  document.body.append(pop);
  const r = $("#branchBtn").getBoundingClientRect();
  pop.style.left = r.left + "px";
  pop.style.top = r.bottom + 4 + "px";
  openPopup = pop;
  input.focus();
  let data;
  try { data = await api("/api/branches"); } catch (e) { list.append(h("div", { class: "hint" }, e.message)); return; }
  let expanded = null;
  let hl = 0;
  const render = () => {
    list.innerHTML = "";
    const q = input.value.trim().toLowerCase();
    const items = [];
    const add = (el, fn) => { el.dataset.idx = items.length; items.push({ el, fn }); el.onclick = fn; el.onmouseenter = () => { hl = +el.dataset.idx; mark(); }; list.append(el); };
    add(h("div", { class: "bp-item action" }, "+ New branch" + (q ? `: ${input.value.trim()}` : "…")), () => newBranch(null, input.value.trim()));
    if (S.status?.files.length) add(h("div", { class: "bp-item action" }, "↺ Stash changes"), () => { closePopup(); setTab("stash"); $("#stashMsg").focus(); });
    const section = (title, arr, remote) => {
      const f = arr.filter((b) => b.name.toLowerCase().includes(q));
      if (!f.length) return;
      list.append(h("div", { class: "bp-head" }, title));
      for (const b of f) {
        const cur = !remote && b.name === data.current;
        const meta = remote ? ago(b.date) : [b.track, ago(b.date)].filter(Boolean).join(" · ");
        const key = (remote ? "r:" : "l:") + b.name;
        add(h("div", { class: "bp-item", title: b.subject },
          cur ? h("span", { class: "cur" }, "●") : h("span", { style: "width:7px" }),
          h("span", { class: "nm" }, b.name), h("span", { class: "meta" }, meta), h("span", { class: "chev" }, expanded === key ? "▾" : "▸")),
          () => { expanded = expanded === key ? null : key; render(); });
        if (expanded === key) {
          const sub = h("div", { class: "bp-sub" });
          list.append(sub);
          const act = (label, fn, danger) => { const el = h("div", { class: `bp-item ${danger ? "danger" : ""}` }, label); sub.append(el); el.dataset.idx = items.length; items.push({ el, fn }); el.onclick = fn; el.onmouseenter = () => { hl = +el.dataset.idx; mark(); }; };
          if (!cur) act("Checkout", () => checkout(b.name, remote));
          act(`New branch from '${b.name}'…`, () => newBranch(b.name));
          if (!cur) act(`Merge '${b.name}' into '${data.current}'`, () => merge(b.name, data.current));
          if (!cur) act(`Rebase '${data.current}' onto '${b.name}'`, () => rebase(b.name, data.current));
          act("Show in log", () => { closePopup(); $("#logRef").value = b.name; S.log.ref = b.name; loadLog(true); });
          if (!remote) act("Rename…", () => renameBranch(b.name));
          if (!remote && !cur) act("Delete…", () => deleteBranch(b.name), true);
        }
      }
    };
    section("Local", data.local, false);
    section("Remote", data.remote, true);
    hl = Math.min(hl, items.length - 1);
    mark();
    function mark() { items.forEach((it, i) => it.el.classList.toggle("hl", i === hl)); }
    render.items = items;
    render.mark = mark;
  };
  input.oninput = () => { hl = q2idx(); render(); };
  const q2idx = () => (input.value.trim() ? 1 : 0);
  input.onkeydown = (e) => {
    const items = render.items;
    if (e.key === "ArrowDown") { e.preventDefault(); hl = Math.min(hl + 1, items.length - 1); render.mark(); items[hl].el.scrollIntoView({ block: "nearest" }); }
    else if (e.key === "ArrowUp") { e.preventDefault(); hl = Math.max(hl - 1, 0); render.mark(); items[hl].el.scrollIntoView({ block: "nearest" }); }
    else if (e.key === "Enter") { e.preventDefault(); items[hl]?.fn(); }
    else if (e.key === "Escape") closePopup();
  };
  render();
}
$("#branchBtn").onclick = showBranches;

async function checkout(name, remote) {
  closePopup();
  try {
    await op(`Checkout ${name}`, () => api("/api/checkout", { name, remote }), { quiet: true });
  } catch (e) {
    if (!/local changes|would be overwritten|untracked working tree/i.test(e.message)) return;
    const r = await modal({ title: "Local changes block checkout", body: "Stash your changes, switch branches, then reapply them? (Smart checkout)", ok: "Smart Checkout" });
    if (!r) return;
    const res = await op(`Checkout ${name}`, () => api("/api/checkout", { name, remote, smart: true }), { quiet: true });
    if (res.warning) toast(res.warning, "err");
  }
  toast(`Switched to ${name}`, "ok");
  refreshAll();
}
async function newBranch(from, suggested) {
  closePopup();
  const r = await modal({ title: from ? `New branch from '${from}'` : "New branch", input: "branch-name", value: suggested || "", checks: [{ id: "checkout", label: "Checkout branch", checked: true }], ok: "Create" });
  if (!r || !r.value) return;
  await op(`Branch ${r.value}`, () => api("/api/branch/create", { name: r.value, from, checkout: r.checkout }));
  refreshAll();
}
async function merge(name, current) {
  closePopup();
  const r = await modal({ title: "Merge", body: `'${name}' will be merged into '${current}'.`, ok: "Merge" });
  if (!r) return;
  op(`Merge ${name}`, () => api("/api/merge", { name })).finally(refreshAll);
}
async function rebase(name, current) {
  closePopup();
  const r = await modal({ title: "Rebase", body: `'${current}' will be rebased onto '${name}'.`, ok: "Rebase" });
  if (!r) return;
  op(`Rebase`, () => api("/api/rebase", { name })).finally(refreshAll);
}
async function renameBranch(name) {
  closePopup();
  const r = await modal({ title: "Rename branch", input: "new-name", value: name, ok: "Rename" });
  if (!r || !r.value || r.value === name) return;
  await op("Rename", () => api("/api/branch/rename", { name, to: r.value }));
  refreshAll();
}
async function deleteBranch(name) {
  closePopup();
  const r = await modal({ title: "Delete branch", body: `'${name}' will be deleted.`, checks: [{ id: "force", label: "Delete even if not merged (-D)", checked: false }], ok: "Delete", danger: true });
  if (!r) return;
  await op(`Delete ${name}`, () => api("/api/branch/delete", { name, force: r.force }));
}

// ---------------- Log ----------------
async function loadLogRefs() {
  const data = await api("/api/branches");
  const sel = $("#logRef");
  const cur = S.log.ref;
  sel.innerHTML = "";
  sel.append(h("option", { value: "HEAD" }, `HEAD (${data.current || "detached"})`), h("option", { value: "--all" }, "All branches"));
  const og1 = h("optgroup", { label: "Local" }, data.local.map((b) => h("option", { value: b.name }, b.name)));
  const og2 = h("optgroup", { label: "Remote" }, data.remote.map((b) => h("option", { value: b.name }, b.name)));
  sel.append(og1, og2);
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "HEAD";
}
let logToken = 0;
async function loadLog(reset) {
  const tok = ++logToken;
  if (reset) { S.log.items = []; S.log.done = false; }
  $("#logSpin").style.display = "inline-block";
  try {
    const r = await api("/api/log" + qs({ ref: S.log.ref, skip: S.log.items.length, limit: 150, q: $("#logSearch").value.trim(), author: $("#logAuthor").value.trim(), path: S.log.path }));
    if (tok !== logToken) return;
    S.log.items.push(...r.commits);
    S.log.done = r.commits.length < 150;
    renderLog();
  } finally { if (tok === logToken) $("#logSpin").style.display = "none"; }
}
function renderLog() {
  const el = $("#logList");
  const scroll = el.scrollTop;
  el.innerHTML = "";
  if (S.log.path) el.append(h("div", { class: "hint", style: "padding:6px 10px" }, "File history: ", h("b", {}, S.log.path), "  ", h("a", { href: "#", style: "color:var(--mod)", onclick: (e) => { e.preventDefault(); S.log.path = null; loadLog(true); } }, "clear")));
  const frag = document.createDocumentFragment();
  for (const c of S.log.items) {
    const refs = c.refs.filter((r) => r && r !== "HEAD").map((r) => {
      let cls = "ref", label = r;
      if (r.startsWith("HEAD -> ")) { cls += " head"; label = r.slice(8); }
      else if (r.startsWith("tag: ")) { cls += " tag"; label = r.slice(5); }
      else if (r.includes("/")) cls += " remote";
      return h("span", { class: cls }, label);
    });
    const row = h("div", { class: `crow ${S.log.selected === c.hash ? "selected" : ""} ${c.parents.length > 1 ? "merge" : ""}`, title: `${c.short}  ${c.subject}` },
      h("span", { class: "subj" }, refs, h("span", { class: "s" }, c.subject)), h("span", { class: "au" }, c.author), h("span", { class: "dt", title: fullDate(c.date) }, ago(c.date)));
    row.onclick = () => selectCommit(c.hash);
    row.oncontextmenu = (e) => contextMenu(e, [
      { label: "Copy hash", fn: () => navigator.clipboard.writeText(c.hash) },
      { label: "New branch from here…", fn: () => newBranch(c.hash) },
      { label: "Checkout this commit (detached)", fn: () => checkout(c.hash, false) },
    ]);
    frag.append(row);
  }
  el.append(frag);
  if (!S.log.items.length) el.append(h("div", { class: "hint" }, "No commits"));
  if (!S.log.done) el.append(h("button", { class: "btn", id: "more", onclick: () => loadLog(false) }, "Load more"));
  el.scrollTop = scroll;
}
async function selectCommit(hash) {
  S.log.selected = hash;
  for (const r of document.querySelectorAll(".crow")) r.classList.remove("selected");
  renderLog();
  const d = $("#logDetail");
  d.innerHTML = "";
  const c = await api("/api/commit" + qs({ hash }));
  S.commitFiles[hash] = c.files;
  d.append(h("div", { class: "detail-meta" },
    h("div", { class: "msg" }, c.message),
    h("div", { class: "sub" }, h("span", { class: "hash", title: "Copy", onclick: () => { navigator.clipboard.writeText(c.hash); toast("Hash copied"); } }, c.hash.slice(0, 10)), `  ${c.author} <${c.email}>`),
    h("div", { class: "sub" }, fullDate(c.date), c.parents.length > 1 ? "  · merge commit (vs. first parent)" : "")),
    h("div", { class: "sublabel" }, `${c.files.length} ${c.files.length === 1 ? "file" : "files"} changed`));
  const list = h("div", { class: "tree" });
  for (const f of c.files) list.append(commitFileRow(f, hash));
  d.append(list);
}
function commitFileRow(f, hash) {
  const sel = S.open && S.open.type === "commit" && S.open.hash === hash && S.open.path === f.path;
  const row = h("div", { class: `row ${sel ? "selected" : ""}`, style: "padding-left:10px", title: f.orig ? `${f.orig} → ${f.path}` : f.path },
    fileIcon(), h("span", { class: `name k-${f.kind}` }, base(f.path)), h("span", { class: "dir" }, dirOf(f.path)));
  row.onclick = () => {
    for (const r of row.parentElement.children) r.classList.remove("selected");
    row.classList.add("selected");
    openCommitFile(hash, f);
  };
  return row;
}
$("#logRef").onchange = (e) => { S.log.ref = e.target.value; loadLog(true); };
let logDeb;
$("#logSearch").oninput = $("#logAuthor").oninput = () => { clearTimeout(logDeb); logDeb = setTimeout(() => loadLog(true), 300); };

// ---------------- Editor (Monaco) ----------------
const MONACO = "https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min";
let monacoReady;
function loadMonaco() {
  if (monacoReady) return monacoReady;
  monacoReady = new Promise((resolve, reject) => {
    window.MonacoEnvironment = {
      getWorkerUrl: () => URL.createObjectURL(new Blob([`self.MonacoEnvironment={baseUrl:'${MONACO}/'};importScripts('${MONACO}/vs/base/worker/workerMain.js');`], { type: "text/javascript" })),
    };
    const s = document.createElement("script");
    s.src = `${MONACO}/vs/loader.js`;
    s.onerror = () => reject(new Error("Could not load Monaco (no internet connection?)"));
    s.onload = () => {
      window.require.config({ paths: { vs: `${MONACO}/vs` } });
      window.require(["vs/editor/editor.main"], () => {
        monaco.editor.defineTheme("gp", { base: "vs-dark", inherit: true, rules: [], colors: {
          "editor.background": "#1e1f22", "diffEditor.insertedTextBackground": "#2d5b3a66", "diffEditor.removedTextBackground": "#6b2e3066",
          "diffEditor.insertedLineBackground": "#294436aa", "diffEditor.removedLineBackground": "#484a4a00", "editorGutter.background": "#1e1f22",
        } });
        monaco.editor.setTheme("gp");
        registerVue(monaco);
        preloadLanguages(monaco, ["typescript", "javascript", "scss", "css", "html"]).then(() => resolve(monaco));
      }, reject);
    };
    document.head.append(s);
  });
  return monacoReady;
}

// Embedded languages (Vue <script>/<style>, HTML <script>) only color correctly if their
// modes are already loaded when a file opens, so load them up front (max ~3s).
async function preloadLanguages(monaco, langs) {
  for (const l of langs) monaco.editor.createModel("", l).dispose();
  const probe = { typescript: "const a = 1", javascript: "const a = 1", scss: "a { b: c }", css: "a { b: c }", html: "<a></a>" };
  const ready = () => langs.every((l) => monaco.editor.tokenize(probe[l], l)[0].some((t) => t.type));
  for (let i = 0; i < 60 && !ready(); i++) await new Promise((r) => setTimeout(r, 50));
}

// Vue single-file components: <template> as HTML, <script> as TypeScript (a superset of JS),
// <style> as SCSS (a superset of CSS). Top-level blocks start at column 0, so the closing
// tags are matched only at the start of a line; nested <template v-slot> tags stay inside.
function registerVue(monaco) {
  monaco.languages.register({ id: "vue", extensions: [".vue"], aliases: ["Vue"] });
  const open = (tag, lang) => [
    new RegExp(`^(<)(${tag})(\\b[^>]*)(>)`),
    ["delimiter", "tag", "attribute.name", { token: "delimiter", next: `@${tag}`, nextEmbedded: lang }],
  ];
  const close = (tag) => [new RegExp(`^</${tag}\\s*>`), { token: "@rematch", next: "@pop", nextEmbedded: "@pop" }];
  monaco.languages.setMonarchTokensProvider("vue", {
    tokenizer: {
      root: [
        open("template", "html"),
        open("script", "typescript"),
        open("style", "scss"),
        [/(<\/)(template|script|style)(\s*)(>)/, ["delimiter", "tag", "", "delimiter"]],
        [/<!--/, "comment", "@comment"],
        [/[^<]+/, ""],
        [/</, ""],
      ],
      template: [close("template")],
      script: [close("script")],
      style: [close("style")],
      comment: [[/-->/, "comment", "@pop"], [/[^-]+/, "comment"], [/./, "comment"]],
    },
  });
  monaco.languages.setLanguageConfiguration("vue", {
    comments: { blockComment: ["<!--", "-->"] },
    brackets: [["<!--", "-->"], ["<", ">"], ["{", "}"], ["(", ")"], ["[", "]"]],
  });
}

const ED = {
  diff: null, single: null, models: [], dirty: false,
  mode: localStorage.getItem("gd-mode") || (innerWidth < 1100 ? "inline" : "side"),
};
const edOpts = { automaticLayout: true, fontFamily: "JetBrains Mono, Menlo, monospace", fontSize: 13, minimap: { enabled: false }, scrollBeyondLastLine: false, renderWhitespace: "selection", smoothScrolling: true };

function clearEditor() {
  disposeEditors();
  S.open = null;
  $("#editorPath").innerHTML = "";
  $("#editorInfo").textContent = "";
  $("#saveBtn").style.display = "none";
  $("#modeSeg").style.display = "none";
  $("#fileNav").style.display = "none";
  $("#editor").innerHTML = "";
  $("#editor").append(h("div", { class: "empty" }, "Select a file on the left to see its changes"));
}
function disposeEditors() {
  ED.diff?.dispose(); ED.single?.dispose();
  ED.diff = ED.single = null;
  for (const m of ED.models) m.dispose();
  ED.models = [];
  ED.editModel = null;
  setDirty(false);
}
function setHead(p, info) {
  updateFileNav();
  const d = dirOf(p);
  $("#editorPath").innerHTML = (d ? `<span class="dir">${esc(d)}/</span>` : "") + esc(base(p));
  $("#editorInfo").textContent = info || "";
}
function note(msg) {
  $("#editor").innerHTML = "";
  $("#editor").append(h("div", { class: "empty" }, msg));
}
let uriSeq = 0;
// Languages Monaco has no built-in mode for, mapped to the closest one it has.
// .vue/.svelte/.astro use the HTML mode, which highlights <template> markup and embeds
// JavaScript for <script> and CSS for <style>.
const LANG_BY_EXT = { vue: "vue", svelte: "html", astro: "html", neon: "yaml", toml: "ini", conf: "ini", env: "ini", mdx: "markdown", cjs: "javascript", mjs: "javascript", cts: "typescript", mts: "typescript", jsonc: "json", json5: "json", lock: "json" };
const LANG_BY_NAME = { dockerfile: "dockerfile", makefile: "shell", ".env": "ini", ".env.example": "ini", ".htaccess": "ini", ".gitignore": "ini", ".dockerignore": "ini", "composer.lock": "json" };
function langFor(p) {
  const name = base(p).toLowerCase();
  if (LANG_BY_NAME[name]) return LANG_BY_NAME[name];
  if (name.startsWith(".env")) return "ini";
  if (name.startsWith("dockerfile")) return "dockerfile";
  const ext = name.includes(".") ? name.split(".").pop() : "";
  return LANG_BY_EXT[ext]; // undefined → Monaco picks by extension
}
function model(text, p, tag) {
  const m = monaco.editor.createModel(text, langFor(p), monaco.Uri.from({ scheme: "gp", path: `/${tag}${++uriSeq}/${p}` }));
  ED.models.push(m);
  return m;
}

async function showDiff(p, data, info, editable) {
  const mon = await loadMonaco().catch((e) => { note(e.message); });
  if (!mon) return;
  disposeEditors();
  $("#editor").innerHTML = "";
  setHead(p, info);
  $("#modeSeg").style.display = "inline-flex";
  if (data.original.note || data.modified.note) return note(data.original.note || data.modified.note);
  const a = model(data.original.text, p, "a");
  const b = model(data.modified.text, p, "b");
  ED.diff = monaco.editor.createDiffEditor($("#editor"), { ...edOpts, renderSideBySide: ED.mode === "side", originalEditable: false, readOnly: !editable, ignoreTrimWhitespace: false, useInlineViewWhenSpaceIsLimited: false, renderOverviewRuler: true, hideUnchangedRegions: { enabled: false } });
  ED.diff.setModel({ original: a, modified: b });
  if (editable) watchDirty(b);
  const onReady = ED.diff.onDidUpdateDiff(() => { onReady.dispose(); try { ED.diff.goToDiff("next"); } catch {} });
}

async function showFile(p, data, editable) {
  const mon = await loadMonaco().catch((e) => { note(e.message); });
  if (!mon) return;
  disposeEditors();
  $("#editor").innerHTML = "";
  setHead(p, "");
  $("#modeSeg").style.display = "none";
  if (data.note) return note(data.note);
  const m = model(data.text, p, "f");
  ED.single = monaco.editor.create($("#editor"), { ...edOpts, model: m, readOnly: !editable });
  if (editable) watchDirty(m);
}

// Only edits typed by the user count as "unsaved". The clean version is reset whenever
// the content is replaced programmatically (live refresh), so viewing never prompts.
function setDirty(v) {
  ED.dirty = v;
  $("#saveBtn").style.display = v ? "inline-block" : "none";
}
function watchDirty(m) {
  ED.editModel = m;
  ED.clean = m.getAlternativeVersionId();
  setDirty(false);
  if (m.__gdWatched) return;
  m.__gdWatched = true;
  m.onDidChangeContent(() => {
    if (ED.editModel !== m || ED.replacing) return;
    setDirty(m.getAlternativeVersionId() !== ED.clean);
  });
}
function replaceContent(m, text) {
  ED.replacing = true;
  try { m.setValue(text); } finally { ED.replacing = false; }
  if (ED.editModel === m) { ED.clean = m.getAlternativeVersionId(); setDirty(false); }
}

async function save() {
  if (!ED.dirty || !S.open) return;
  await op("Save", () => api("/api/file", { path: S.open.path, text: ED.editModel.getValue() }), { quiet: true });
  toast(`Saved: ${S.open.path}`, "ok");
  const keep = S.open;
  S.open = null;
  if (keep.type === "work") { const f = S.status.files.find((x) => x.path === keep.path); await refreshStatus(); openWork(S.status.files.find((x) => x.path === keep.path) || f); }
  else openFile(keep.path);
}
$("#saveBtn").onclick = save;

async function confirmLeave() {
  if (!ED.dirty) return true;
  const r = await modal({ title: "Unsaved changes", body: `${S.open.path} has unsaved changes.`, ok: "Discard and continue", danger: true });
  return !!r;
}

async function openWork(f) {
  if (!f || !(await confirmLeave())) return;
  S.open = { type: "work", path: f.path, orig: f.orig };
  showViewer();
  markSelection();
  const d = await api("/api/diff" + qs({ path: f.path, orig: f.orig }));
  if (S.open?.path !== f.path) return;
  await showDiff(f.path, d, `  ${KIND_LABEL[f.kind]}${f.orig ? ` · ${f.orig} →` : ""}  ·  HEAD ↔ working copy`, d.editable && f.kind !== "deleted");
}
async function openCommitFile(hash, f) {
  if (!(await confirmLeave())) return;
  S.open = { type: "commit", path: f.path, hash };
  showViewer();
  markSelection();
  const d = await api("/api/commitdiff" + qs({ hash, path: f.path, orig: f.orig }));
  await showDiff(f.path, d, `  ${hash.startsWith("stash") ? hash : hash.slice(0, 8)}${f.orig ? ` · ${f.orig} →` : ""}`, false);
}
async function openFile(p) {
  if (!(await confirmLeave())) return;
  S.open = { type: "file", path: p };
  showViewer();
  markSelection();
  const d = await api("/api/file" + qs({ path: p }));
  await showFile(p, d, d.editable);
}
function markSelection() { renderChanges(); if (S.tree && S.tab === "project") renderProject(); }

function syncViewButtons() {
  for (const x of document.querySelectorAll("#modeSeg button[data-mode]")) x.classList.toggle("on", x.dataset.mode === ED.mode);
}
for (const b of document.querySelectorAll("#modeSeg button[data-mode]")) b.onclick = () => {
  ED.mode = b.dataset.mode;
  localStorage.setItem("gd-mode", ED.mode);
  syncViewButtons();
  ED.diff?.updateOptions({ renderSideBySide: ED.mode === "side" });
};
syncViewButtons();
const nav = (dir) => { try { ED.diff?.goToDiff(dir); } catch {} };
$("#prevDiff").onclick = () => nav("previous");
$("#nextDiff").onclick = () => nav("next");

// silently refresh the open working copy if it has no unsaved edits
async function refreshOpen() {
  if (!S.open || ED.dirty || S.open.type === "commit") return;
  try {
    if (S.open.type === "work") {
      const d = await api("/api/diff" + qs({ path: S.open.path, orig: S.open.orig }));
      const m = ED.diff?.getModel();
      if (!m || ED.dirty) return;
      if (m.original.getValue() !== d.original.text) replaceContent(m.original, d.original.text);
      if (m.modified.getValue() !== d.modified.text) replaceContent(m.modified, d.modified.text);
    } else if (S.open.type === "file" && ED.single) {
      const d = await api("/api/file" + qs({ path: S.open.path }));
      const m = ED.single.getModel();
      if (m.getValue() !== d.text && !ED.dirty) replaceContent(m, d.text);
    }
  } catch {}
}

// ---------------- Diff: Panel / Modal ----------------
function setView(v) {
  S.view = v;
  localStorage.setItem("gd-view", v);
  document.body.classList.toggle("view-modal", v === "modal");
  $("#viewLabel").textContent = v === "modal" ? "Modal" : "Panel";
  $("#inlineChk").checked = v === "panel";
  // keep the open file: move it between the modal and the panel
  document.body.classList.toggle("viewer-open", v === "modal" && !!S.open);
}
function showViewer() { if (S.view === "modal") document.body.classList.add("viewer-open"); }
async function closeViewer() {
  if (!document.body.classList.contains("viewer-open")) return;
  if (!(await confirmLeave())) return;
  document.body.classList.remove("viewer-open");
  clearEditor();
  markSelection();
}
$("#viewBtn").onclick = () => setView(S.view === "modal" ? "panel" : "modal");
$("#inlineChk").onchange = (e) => setView(e.target.checked ? "panel" : "modal");
$("#closeViewer").onclick = closeViewer;
$("#backdrop").onclick = closeViewer;
setView(S.view);

// previous / next file in the list the open file came from
function navList() {
  const o = S.open;
  if (!o) return null;
  if (o.type === "work") return S.changeOrder;
  if (o.type === "commit") return S.commitFiles[o.hash] || null;
  return null;
}
function updateFileNav() {
  const L = navList();
  const i = L ? L.findIndex((f) => f.path === S.open.path) : -1;
  $("#fileNav").style.display = i >= 0 && L.length > 1 ? "inline-flex" : "none";
  if (i >= 0) $("#filePos").textContent = `${i + 1} / ${L.length}`;
}
function navFile(d) {
  const L = navList();
  if (!L) return;
  const n = L[L.findIndex((f) => f.path === S.open.path) + d];
  if (!n) return;
  if (S.open.type === "work") openWork(n);
  else openCommitFile(S.open.hash, n);
}
$("#prevFile").onclick = () => navFile(-1);
$("#nextFile").onclick = () => navFile(1);

// ---------------- splitters ----------------
function splitter(el, cssVar, axis, min, invert) {
  const saved = localStorage.getItem("gd-" + cssVar);
  if (saved) document.documentElement.style.setProperty("--" + cssVar, saved);
  el.onmousedown = (e) => {
    e.preventDefault();
    el.classList.add("dragging");
    const ws = $("#workspace").getBoundingClientRect();
    const move = (ev) => {
      let v = axis === "x" ? ev.clientX - ws.left : ws.bottom - ev.clientY;
      const max = (axis === "x" ? ws.width : ws.height) - 150;
      v = Math.max(min, Math.min(max, v));
      document.documentElement.style.setProperty("--" + cssVar, v + "px");
    };
    const up = () => {
      el.classList.remove("dragging");
      localStorage.setItem("gd-" + cssVar, getComputedStyle(document.documentElement).getPropertyValue("--" + cssVar));
      removeEventListener("mousemove", move); removeEventListener("mouseup", up);
    };
    addEventListener("mousemove", move); addEventListener("mouseup", up);
  };
}
splitter($("#vsplit"), "left", "x", 220);
splitter($("#hsplit"), "bottom", "y", 80);

// ---------------- shortcuts ----------------
document.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
  else if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); setTab("commit"); $("#commitMsg").focus(); }
  else if (mod && e.key.toLowerCase() === "b") { e.preventDefault(); showBranches(); }
  else if (e.key === "F7") { e.preventDefault(); nav(e.shiftKey ? "previous" : "next"); }
  else if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp") && S.open) { e.preventDefault(); navFile(e.key === "ArrowDown" ? 1 : -1); }
  else if (e.key === "Escape") {
    if (openPopup) closePopup();
    else if ($("#modalWrap").style.display !== "flex") closeViewer();
  }
});
addEventListener("beforeunload", (e) => { if (ED.dirty) { e.preventDefault(); e.returnValue = ""; } });

// ---------------- live refresh ----------------
let lastHead = null;
async function refreshAll() {
  try {
    await refreshStatus();
    const head = `${S.status.branch}@${S.status.oid}`;
    if (head !== lastHead) {
      lastHead = head;
      await loadLogRefs();
      loadLog(true);
      if (S.tree) loadTree();
    }
    if (S.tab === "stash") loadStashes();
    else api("/api/stashes").then((r) => { S.stashes = r.stashes; $("#stashCount").textContent = r.stashes.length || ""; });
    refreshOpen();
  } catch (e) {
    toast(e.message, "err");
  }
}
let evDeb;
function connectEvents() {
  const es = new EventSource("/api/events");
  es.onmessage = () => { clearTimeout(evDeb); evDeb = setTimeout(refreshAll, 150); };
}
addEventListener("focus", () => refreshAll());

setTab(S.tab);
refreshAll();
connectEvents();
loadMonaco().catch(() => {});
