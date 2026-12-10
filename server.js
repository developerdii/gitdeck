#!/usr/bin/env node
// gitdeck — a local Git panel in your browser. No dependencies, just Node + git.
"use strict";

const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");

const VERSION = require("./package.json").version;
const MAX_FILE = 3 * 1024 * 1024;

// ---------- arguments ----------
const argv = process.argv.slice(2);
let startDir = process.cwd();
let preferredPort = 4777;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "-p" || a === "--port") preferredPort = parseInt(argv[++i], 10);
  else if (a === "-h" || a === "--help") {
    console.log(`gitdeck ${VERSION}\n\nUsage: gitdeck [directory] [-p port]\n\nFinds the repository root and serves the panel at http://127.0.0.1:<port>.`);
    process.exit(0);
  } else if (a === "-v" || a === "--version") {
    console.log(VERSION);
    process.exit(0);
  } else startDir = path.resolve(a);
}

// ---------- git helpers ----------
function run(args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn("git", args, {
      cwd: opts.cwd || ROOT,
      // New session without a controlling terminal: ssh/git can't hang waiting for a
      // passphrase or host-key prompt in the terminal gitdeck was started from.
      detached: true,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
        GIT_OPTIONAL_LOCKS: opts.locks ? "1" : "0",
        GIT_EDITOR: "true",
        GIT_MERGE_AUTOEDIT: "no",
        LC_ALL: "C",
      },
    });
    const out = [];
    const err = [];
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        p.kill("SIGKILL");
        err.push(Buffer.from("\nTimed out: the command took too long (it may be waiting for authentication)."));
      }
    }, opts.timeout || 30000);
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    p.on("error", (e) => err.push(Buffer.from(String(e))));
    p.on("close", (code) => {
      done = true;
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString() });
    });
    if (opts.input != null) p.stdin.end(opts.input);
    else p.stdin.end();
  });
}

async function git(args, opts) {
  const r = await run(args, opts);
  if (r.code !== 0 && !opts?.allowFail) {
    const e = new Error((r.stderr || r.stdout.toString()).trim() || `git ${args[0]} failed`);
    e.git = true;
    throw e;
  }
  return r;
}
const txt = (r) => r.stdout.toString();

let ROOT;

// ---------- data ----------
async function getStatus() {
  const r = await git(["status", "--porcelain=v2", "--branch", "-z", "-uall"]);
  const parts = txt(r).split("\0");
  const st = { branch: null, oid: null, upstream: null, ahead: 0, behind: 0, files: [] };
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (!line) continue;
    if (line.startsWith("# ")) {
      const [, key, ...rest] = line.split(" ");
      const val = rest.join(" ");
      if (key === "branch.head") st.branch = val === "(detached)" ? null : val;
      else if (key === "branch.oid") st.oid = val === "(initial)" ? null : val;
      else if (key === "branch.upstream") st.upstream = val;
      else if (key === "branch.ab") {
        const m = val.match(/\+(\d+) -(\d+)/);
        if (m) { st.ahead = +m[1]; st.behind = +m[2]; }
      }
      continue;
    }
    const t = line[0];
    if (t === "?") { st.files.push({ path: line.slice(2), kind: "unversioned", staged: false }); continue; }
    if (t === "!") continue;
    const f = line.split(" ");
    const xy = f[1];
    if (t === "1") {
      st.files.push({ path: f.slice(8).join(" "), kind: kindOf(xy), staged: xy[0] !== "." });
    } else if (t === "2") {
      const orig = parts[++i];
      st.files.push({ path: f.slice(9).join(" "), orig, kind: "renamed", staged: xy[0] !== "." });
    } else if (t === "u") {
      st.files.push({ path: f.slice(10).join(" "), kind: "conflict", staged: false });
    }
  }
  const state = [];
  const gd = path.join(ROOT, ".git");
  for (const [f, label] of [["MERGE_HEAD", "merge"], ["rebase-merge", "rebase"], ["rebase-apply", "rebase"], ["CHERRY_PICK_HEAD", "cherry-pick"]]) {
    if (fs.existsSync(path.join(gd, f))) state.push(label);
  }
  st.inProgress = state[0] || null;
  st.repo = path.basename(ROOT);
  st.root = ROOT;
  return st;
}

function kindOf(xy) {
  if (xy.includes("A")) return "added";
  if (xy.includes("D")) return "deleted";
  if (xy.includes("R")) return "renamed";
  return "modified";
}

function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

function content(buf) {
  if (buf == null) return { text: "" };
  if (buf.length > MAX_FILE) return { text: "", note: `File too large (${(buf.length / 1048576).toFixed(1)} MB)` };
  if (isBinary(buf)) return { text: "", note: "Binary file" };
  return { text: buf.toString("utf8") };
}

async function showAt(rev, p) {
  if (!rev) return null;
  const r = await run(["show", `${rev}:${p}`]);
  return r.code === 0 ? r.stdout : null;
}

function safePath(p) {
  const abs = path.resolve(ROOT, p);
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) throw new Error("Invalid path");
  if (abs.split(path.sep).includes(".git")) throw new Error("Invalid path");
  return abs;
}

function readWork(p) {
  try {
    const abs = safePath(p);
    const s = fs.statSync(abs);
    if (!s.isFile()) return null;
    if (s.size > MAX_FILE) return Buffer.alloc(MAX_FILE + 1);
    return fs.readFileSync(abs);
  } catch { return null; }
}

async function hasHead() {
  const r = await run(["rev-parse", "--verify", "-q", "HEAD"]);
  return r.code === 0;
}

async function parentOf(rev) {
  const r = await run(["rev-parse", "--verify", "-q", `${rev}^1`]);
  return r.code === 0 ? txt(r).trim() : null;
}

function parseNameStatus(s) {
  const parts = s.split("\0");
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i];
    if (!code) continue;
    const c = code[0];
    if (c === "R" || c === "C") {
      const orig = parts[++i];
      const p = parts[++i];
      files.push({ path: p, orig, kind: c === "R" ? "renamed" : "added" });
    } else {
      const p = parts[++i];
      files.push({ path: p, kind: { A: "added", D: "deleted", M: "modified", T: "modified" }[c] || "modified" });
    }
  }
  return files;
}

async function withPathspec(args, paths, opts = {}) {
  if (!paths.length) return;
  return git([...args, "--pathspec-from-file=-", "--pathspec-file-nul"], { ...opts, input: paths.join("\0"), locks: true });
}

// ---------- API ----------
const api = {
  async "GET /api/ping"() {
    return { app: "gitdeck", root: ROOT, version: VERSION };
  },

  async "GET /api/status"() {
    return getStatus();
  },

  async "GET /api/diff"(q) {
    const p = q.path;
    const orig = q.orig || p;
    const head = (await hasHead()) ? "HEAD" : null;
    const a = await showAt(head, orig);
    const b = readWork(p);
    return { path: p, original: content(a), modified: content(b), editable: b != null && !isBinary(b) && b.length <= MAX_FILE };
  },

  async "GET /api/file"(q) {
    const b = readWork(q.path);
    if (b == null) throw new Error("File not found");
    return { path: q.path, ...content(b), editable: !isBinary(b) && b.length <= MAX_FILE };
  },

  async "POST /api/file"(_, body) {
    const abs = safePath(body.path);
    if (!fs.existsSync(abs)) throw new Error("File not found");
    fs.writeFileSync(abs, body.text);
    return { ok: true };
  },

  async "GET /api/tree"() {
    const r = await git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
    const set = new Set(txt(r).split("\0").filter(Boolean));
    return { files: [...set].sort() };
  },

  async "POST /api/commit"(_, body) {
    const msg = (body.message || "").trim();
    if (!msg) throw new Error("Commit message is empty");
    const paths = [];
    const addPaths = [];
    for (const f of body.files || []) { paths.push(f.path); addPaths.push(f.path); if (f.orig) paths.push(f.orig); }
    if (!paths.length && !body.amend) throw new Error("No files selected for commit");
    const tmp = path.join(os.tmpdir(), `gitdeck-msg-${process.pid}-${Date.now()}`);
    fs.writeFileSync(tmp, msg + "\n");
    try {
      const args = ["commit", "-F", tmp];
      if (body.amend) args.push("--amend");
      if (paths.length) {
        await withPathspec(["add", "-A"], addPaths);
        await withPathspec([...args, "--only"], paths);
      } else {
        await git([...args, "--only"], { locks: true });
      }
    } finally { fs.rmSync(tmp, { force: true }); }
    let pushed = null;
    if (body.push) pushed = await doPush();
    return { ok: true, pushed };
  },

  async "GET /api/lastmessage"() {
    const r = await run(["log", "-1", "--format=%B"]);
    return { message: r.code === 0 ? txt(r).trim() : "" };
  },

  async "POST /api/rollback"(_, body) {
    const tracked = [];
    const untracked = [];
    for (const f of body.files || []) {
      if (f.kind === "unversioned") untracked.push(f.path);
      else { tracked.push(f.path); if (f.orig) tracked.push(f.orig); }
    }
    if (tracked.length) {
      if (await hasHead()) await withPathspec(["restore", "--source=HEAD", "--staged", "--worktree"], tracked);
      else await withPathspec(["rm", "--cached", "-r", "-q"], tracked);
    }
    for (let i = 0; i < untracked.length; i += 200) {
      await git(["clean", "-f", "-q", "--", ...untracked.slice(i, i + 200)], { locks: true });
    }
    return { ok: true };
  },

  async "POST /api/add"(_, body) {
    await withPathspec(["add", "-A"], body.paths || []);
    return { ok: true };
  },

  async "POST /api/ignore"(_, body) {
    const pattern = String(body.pattern || "").trim();
    if (!pattern || pattern.includes("\n")) throw new Error("Invalid pattern");
    const gi = path.join(ROOT, ".gitignore");
    let cur = fs.existsSync(gi) ? fs.readFileSync(gi, "utf8") : "";
    if (cur.split(/\r?\n/).includes(pattern)) return { ok: true };
    if (cur && !cur.endsWith("\n")) cur += "\n";
    fs.writeFileSync(gi, cur + pattern + "\n");
    return { ok: true };
  },

  async "GET /api/branches"() {
    const fmt = ["%(refname)", "%(refname:short)", "%(upstream:short)", "%(upstream:track,nobracket)", "%(committerdate:unix)", "%(subject)"].join("%1f");
    const r = await git(["for-each-ref", "--sort=-committerdate", `--format=${fmt}`, "refs/heads", "refs/remotes"]);
    const local = [];
    const remote = [];
    for (const line of txt(r).split("\n")) {
      if (!line) continue;
      const [ref, name, upstream, track, date, subject] = line.split("\x1f");
      if (ref.startsWith("refs/remotes/")) {
        if (ref.endsWith("/HEAD")) continue;
        remote.push({ name, date: +date, subject });
      } else local.push({ name, upstream, track, date: +date, subject });
    }
    const st = await getStatus();
    return { current: st.branch, local, remote };
  },

  async "POST /api/checkout"(_, body) {
    let name = body.name;
    let args;
    if (body.remote) {
      const short = name.replace(/^[^/]+\//, "");
      const exists = (await run(["rev-parse", "--verify", "-q", `refs/heads/${short}`])).code === 0;
      args = exists ? ["switch", short] : ["switch", "-c", short, "--track", name];
    } else args = ["switch", name];
    if (body.smart) {
      const st = await getStatus();
      const dirty = st.files.length > 0;
      if (dirty) await git(["stash", "push", "-u", "-m", `gitdeck: ${st.branch || "detached"} → ${name}`], { locks: true });
      try {
        await git(args, { locks: true });
      } catch (e) {
        if (dirty) await run(["stash", "pop"], { locks: true });
        throw e;
      }
      if (dirty) {
        const pop = await run(["stash", "pop"], { locks: true });
        if (pop.code !== 0) return { ok: true, warning: "Conflicts while restoring your changes from the stash. The stash is kept; resolve the conflicts." };
      }
      return { ok: true };
    }
    await git(args, { locks: true });
    return { ok: true };
  },

  async "POST /api/branch/create"(_, body) {
    const name = (body.name || "").trim();
    if (!name) throw new Error("Branch name is empty");
    const args = body.checkout ? ["switch", "-c", name] : ["branch", name];
    if (body.from) args.push(body.from);
    await git(args, { locks: true });
    return { ok: true };
  },

  async "POST /api/branch/delete"(_, body) {
    await git(["branch", body.force ? "-D" : "-d", body.name], { locks: true });
    return { ok: true };
  },

  async "POST /api/branch/rename"(_, body) {
    await git(["branch", "-m", body.name, body.to], { locks: true });
    return { ok: true };
  },

  async "POST /api/merge"(_, body) {
    const r = await run(["merge", "--no-edit", body.name], { locks: true, timeout: 60000 });
    if (r.code !== 0) throw new Error((r.stdout.toString() + "\n" + r.stderr).trim());
    return { ok: true, output: txt(r).trim() };
  },

  async "POST /api/rebase"(_, body) {
    const r = await run(["rebase", body.name], { locks: true, timeout: 60000 });
    if (r.code !== 0) throw new Error((r.stdout.toString() + "\n" + r.stderr).trim());
    return { ok: true, output: txt(r).trim() };
  },

  async "POST /api/abort"() {
    const st = await getStatus();
    const map = { merge: ["merge", "--abort"], rebase: ["rebase", "--abort"], "cherry-pick": ["cherry-pick", "--abort"] };
    if (!st.inProgress) throw new Error("No operation in progress");
    await git(map[st.inProgress], { locks: true });
    return { ok: true };
  },

  async "GET /api/log"(q) {
    const limit = Math.min(parseInt(q.limit || "100", 10), 500);
    const skip = parseInt(q.skip || "0", 10);
    if (!(await hasHead())) return { commits: [] };
    const args = ["log", `--max-count=${limit}`, `--skip=${skip}`, "--format=%H%x1f%h%x1f%an%x1f%at%x1f%D%x1f%P%x1f%s%x1e"];
    if (q.ref === "--all") args.push("--all");
    else if (q.ref) args.push(q.ref);
    if (q.q) args.push(`--grep=${q.q}`, "-i", "--fixed-strings");
    if (q.author) args.push(`--author=${q.author}`, "-i");
    if (q.path) args.push("--", q.path);
    const r = await git(args);
    const commits = txt(r).split("\x1e").map((s) => s.trim()).filter(Boolean).map((s) => {
      const [hash, short, author, date, refs, parents, subject] = s.split("\x1f");
      return { hash, short, author, date: +date, refs: refs ? refs.split(", ") : [], parents: parents ? parents.split(" ") : [], subject };
    });
    return { commits };
  },

  async "GET /api/commit"(q) {
    const rev = q.hash;
    const info = await git(["show", "-s", "--format=%H%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%ct%x1f%P%x1f%B", rev]);
    const [hash, author, email, date, committer, cdate, parents, ...msg] = txt(info).split("\x1f");
    const parent = await parentOf(rev);
    const r = parent
      ? await git(["diff", "-z", "--name-status", "-M", parent, rev])
      : await git(["diff-tree", "-r", "-z", "--name-status", "--root", "--no-commit-id", rev]);
    return { hash, author, email, date: +date, committer, cdate: +cdate, parents: parents ? parents.split(" ") : [], message: msg.join("\x1f").trim(), parent, files: parseNameStatus(txt(r)) };
  },

  async "GET /api/commitdiff"(q) {
    const parent = await parentOf(q.hash);
    const a = await showAt(parent, q.orig || q.path);
    const b = await showAt(q.hash, q.path);
    return { path: q.path, original: content(a), modified: content(b), editable: false };
  },

  async "GET /api/stashes"() {
    const r = await git(["stash", "list", "--format=%gd%x1f%at%x1f%gs"]);
    return {
      stashes: txt(r).split("\n").filter(Boolean).map((l) => {
        const [ref, date, subject] = l.split("\x1f");
        return { ref, date: +date, subject };
      }),
    };
  },

  async "POST /api/stash"(_, body) {
    const args = ["stash", "push"];
    if (body.untracked !== false) args.push("-u");
    if (body.message) args.push("-m", body.message);
    await git(args, { locks: true });
    return { ok: true };
  },

  async "POST /api/stash/apply"(_, body) {
    const r = await run(["stash", body.pop ? "pop" : "apply", body.ref], { locks: true });
    if (r.code !== 0) throw new Error((r.stdout.toString() + "\n" + r.stderr).trim());
    return { ok: true };
  },

  async "POST /api/stash/drop"(_, body) {
    await git(["stash", "drop", body.ref], { locks: true });
    return { ok: true };
  },

  async "POST /api/fetch"() {
    const r = await git(["fetch", "--all", "--prune"], { timeout: 300000, locks: true });
    return { ok: true, output: r.stderr.trim() };
  },

  async "POST /api/pull"() {
    const r = await run(["pull", "--no-edit"], { timeout: 300000, locks: true });
    if (r.code !== 0) throw new Error((r.stdout.toString() + "\n" + r.stderr).trim());
    return { ok: true, output: txt(r).trim() };
  },

  async "POST /api/push"(_, body) {
    return { ok: true, output: await doPush(body.force) };
  },
};

async function doPush(force) {
  const st = await getStatus();
  const args = ["push"];
  if (force) args.push("--force-with-lease");
  if (!st.upstream) {
    const remotes = txt(await git(["remote"])).split("\n").filter(Boolean);
    if (!remotes.length) throw new Error("No remote configured");
    const remote = remotes.includes("origin") ? "origin" : remotes[0];
    args.push("-u", remote, "HEAD");
  }
  const r = await git(args, { timeout: 300000, locks: true });
  return r.stderr.trim();
}

// ---------- live refresh (SSE) ----------
const clients = new Set();
let pending = null;
function notify() {
  clearTimeout(pending);
  pending = setTimeout(() => {
    for (const res of clients) res.write("data: change\n\n");
  }, 350);
}
function startWatch() {
  const relevantGit = /^\.git[\\/](HEAD|index|packed-refs|MERGE_HEAD|refs[\\/]|rebase-|CHERRY_PICK_HEAD)/;
  try {
    fs.watch(ROOT, { recursive: true }, (_, f) => {
      if (!f) return notify();
      f = String(f);
      if (f.startsWith(".git")) {
        if (f.endsWith(".lock")) return;
        if (!relevantGit.test(f)) return;
      } else if (/(^|[\\/])node_modules[\\/]/.test(f)) return;
      notify();
    });
  } catch {
    setInterval(notify, 4000);
  }
}

// ---------- HTTP ----------
const PUBLIC = path.join(__dirname, "public");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

function serveStatic(pathname, res) {
  const rel = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, "");
  const abs = path.resolve(PUBLIC, rel);
  if (!abs.startsWith(PUBLIC + path.sep)) return false;
  let data;
  try { data = fs.readFileSync(abs); } catch { return false; }
  res.writeHead(200, { "Content-Type": MIME[path.extname(abs)] || "application/octet-stream", "Cache-Control": "no-store" });
  res.end(data);
  return true;
}

function send(res, code, body, type = "application/json; charset=utf-8") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

function serve(port) {
  const server = http.createServer(async (req, res) => {
    const host = (req.headers.host || "").split(":")[0];
    if (!["127.0.0.1", "localhost"].includes(host)) return send(res, 403, { error: "forbidden" });
    const url = new URL(req.url, "http://x");
    if (req.method === "GET" && !url.pathname.startsWith("/api/") && serveStatic(url.pathname, res)) return;
    if (url.pathname === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("retry: 2000\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    const handler = api[`${req.method} ${url.pathname}`];
    if (!handler) return send(res, 404, { error: "not found" });
    // Block other websites from calling the local API: a custom header forces a CORS preflight.
    if (req.method !== "GET" && req.headers["x-gitdeck"] !== "1") return send(res, 403, { error: "forbidden" });
    let body = {};
    if (req.method === "POST") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      try { body = JSON.parse(Buffer.concat(chunks).toString() || "{}"); } catch { return send(res, 400, { error: "bad json" }); }
    }
    if (req.method === "POST") {
      // Mutations (fetch/pull/push…) can take minutes. Send headers right away and keep the
      // connection alive with whitespace (valid leading JSON whitespace) so browsers don't
      // drop the request; errors are reported in the body as { error }.
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.write(" ");
      const keepAlive = setInterval(() => res.write(" "), 5000);
      let out;
      try {
        out = await handler(Object.fromEntries(url.searchParams), body);
      } catch (e) {
        out = { error: e.message };
      } finally {
        clearInterval(keepAlive);
      }
      res.end(JSON.stringify(out));
      notify();
      return;
    }
    try {
      send(res, 200, await handler(Object.fromEntries(url.searchParams), body));
    } catch (e) {
      send(res, e.git ? 409 : 500, { error: e.message });
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

function ping(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/api/ping", timeout: 800 }, (res) => {
      let d = "";
      res.on("data", (c) => (d += c));
      res.on("end", () => { try { resolve(JSON.parse(d)); } catch { resolve(null); } });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}

function announce(url, reused) {
  console.log(`\n  gitdeck ${reused ? "already running" : "ready"}  →  \x1b[1;36m${url}\x1b[0m`);
  console.log(`  repo: ${ROOT}`);
  if (process.platform === "darwin") {
    try {
      const p = spawn("pbcopy");
      p.on("error", () => {});
      p.stdin.end(url);
      console.log("  (URL copied to clipboard)");
    } catch {}
  }
  if (!reused) console.log("  Press Ctrl+C to stop\n");
}

(async () => {
  const r = await run(["rev-parse", "--show-toplevel"], { cwd: startDir });
  if (r.code !== 0) {
    console.error(`Not a git repository: ${startDir}`);
    process.exit(1);
  }
  ROOT = fs.realpathSync(txt(r).trim());
  for (let port = preferredPort; port < preferredPort + 30; port++) {
    const existing = await ping(port);
    if (existing && existing.app === "gitdeck" && existing.root === ROOT) {
      announce(`http://127.0.0.1:${port}`, true);
      process.exit(0);
    }
    if (existing) continue;
    try {
      await serve(port);
      startWatch();
      announce(`http://127.0.0.1:${port}`, false);
      return;
    } catch (e) {
      if (e.code !== "EADDRINUSE") throw e;
    }
  }
  console.error("No free port found");
  process.exit(1);
})();
