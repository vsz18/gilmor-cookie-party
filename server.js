// 2026 Gilmor Cookie Party voting. No dependencies: run with `node server.js`.
// Pages: /  (vote)   /host  (organizer: open/close voting, results, tidy up names)   /poster  (printable QR code)
// Voters type the cookie names themselves. Names that are clearly the same cookie
// ("Snickerdoodles", "snickerdoodle cookies") are counted together, and the host can merge any others.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3001;
// On a host, point DATA_DIR at a persistent disk so votes survive deploys.
// If that folder can't be used (for example DATA_DIR is set but no disk is attached), fall back to the
// app's own folder rather than crashing. Votes saved there are lost when the instance restarts.
function usableDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch { return false; }
}
let DATA_DIR = process.env.DATA_DIR || __dirname;
if (!usableDir(DATA_DIR)) {
  console.warn(`Can't write to DATA_DIR "${DATA_DIR}" (is a disk mounted there?). Saving votes in ${__dirname} instead; they will NOT survive a restart or redeploy.`);
  DATA_DIR = __dirname;
}
const DATA_FILE = path.join(DATA_DIR, "votes.json");
// The organizer's password for /host. Set HOST_KEY on the host; "cookies" is only for trying it locally.
const HOST_KEY = process.env.HOST_KEY || "cookies";
if (!process.env.HOST_KEY) console.warn('HOST_KEY is not set: the host password is "cookies".');

const CATEGORIES = [
  { id: "creative", label: "Most Creative", icon: "palette", color: "#1f4a35", tint: "#f3d3bd" },
  { id: "festive", label: "Most Festive", icon: "sprig", color: "#1f4a35", tint: "#d5dfb9" },
  { id: "tasty", label: "Best Tasting", icon: "heart", color: "#1f4a35", tint: "#f7dfe1" },
  { id: "overall", label: "Best All Around", icon: "rosette", color: "#1f4a35", tint: "#f4e5ca" },
];
const CAT_IDS = CATEGORIES.map(c => c.id);
const PAGES = { "/": "index.html", "/host": "host.html", "/poster": "poster.html" };
const STATIC = { "/qrcode.js": "text/javascript", "/icons.js": "text/javascript", "/theme.css": "text/css" };
const VOTER_AGE = 60 * 60 * 24 * 30, HOST_AGE = 60 * 60 * 24 * 7; // seconds

// ---------- storage ----------
function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); }
  catch { return {}; }
}
let data = load();
data.open ??= false; data.revealed ??= false;
data.ballots ||= {}; data.hostSessions ||= {};
// Votes are anonymous: drop any voter names saved by an earlier version.
for (const b of Object.values(data.ballots)) delete b.name;
data.merges ||= {}; // name key -> the name key it was merged into
data.mergeLabels ||= {}; // name key -> how that name looked when it was merged, for the host's undo list
// The first version had the host enter a cookie list; those ballots pointed at cookie ids, so drop them.
if (data.cookies) {
  delete data.cookies; delete data.nextNum;
  for (const [t, b] of Object.entries(data.ballots)) if (Object.values(b.votes).some(v => typeof v !== "string" || /^[a-f0-9]{12}$/.test(v))) delete data.ballots[t];
}
function save() {
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DATA_FILE);
}
save();

// ---------- cookie names ----------
const tidy = s => String(s || "").trim().replace(/\s+/g, " ");
// "Snickerdoodle Cookies!" and "snickerdoodles" both become "snickerdoodle".
function nameKey(raw) {
  const words = tidy(raw).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9 ]/g, "").split(" ").filter(Boolean);
  const kept = words.filter(w => !/^(cookies?|the|a)$/.test(w));
  const key = (kept.length ? kept : words).map(w =>
    w === "men" ? "man" : w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w
  ).join("");
  return key || tidy(raw).toLowerCase();
}
function resolve(key) {
  const seen = new Set();
  while (data.merges[key] && !seen.has(key)) { seen.add(key); key = data.merges[key]; }
  return key;
}
const niceCase = s => (s === s.toLowerCase() ? s.replace(/\b[a-z]/g, c => c.toUpperCase()) : s);

// Every cookie name in use: its key, the spelling most people used, and how many votes mention it.
function cookieNames() {
  const groups = new Map(); // key -> Map(spelling -> count)
  for (const b of Object.values(data.ballots)) for (const raw of Object.values(b.votes)) {
    const key = resolve(nameKey(raw)), spelling = niceCase(tidy(raw));
    if (!groups.has(key)) groups.set(key, new Map());
    const m = groups.get(key);
    m.set(spelling, (m.get(spelling) || 0) + 1);
  }
  const out = new Map();
  for (const [key, spellings] of groups) {
    const sorted = [...spellings].sort((a, b) => b[1] - a[1]);
    out.set(key, { key, name: sorted[0][0], mentions: sorted.reduce((n, s) => n + s[1], 0), spellings: sorted.map(s => s[0]) });
  }
  return out;
}
function results() {
  const names = cookieNames(), out = {};
  for (const cat of CAT_IDS) {
    const counts = new Map();
    for (const b of Object.values(data.ballots)) { const k = resolve(nameKey(b.votes[cat])); counts.set(k, (counts.get(k) || 0) + 1); }
    const ranked = [...counts].map(([key, votes]) => ({ key, name: names.get(key).name, votes }))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
    const top = ranked[0]?.votes || 0;
    out[cat] = { ranked, winners: ranked.filter(c => c.votes === top && top > 0) };
  }
  return out;
}
const winnersOnly = () => Object.fromEntries(Object.entries(results()).map(([k, v]) => [k, v.winners]));

// ---------- helpers ----------
function send(res, status, body, headers = {}) {
  const isJson = typeof body !== "string";
  res.writeHead(status, {
    "Content-Type": isJson ? "application/json" : "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", c => { raw += c; if (raw.length > 20_000) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error("bad json")); } });
    req.on("error", reject);
  });
}
const readCookie = (req, name) => (new RegExp(`(?:^|;\\s*)${name}=([a-f0-9]+)`).exec(req.headers.cookie || "") || [])[1];
function setCookie(req, name, value, maxAge) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}
const isHost = req => { const t = readCookie(req, "cp_host"); return !!(t && data.hostSessions[t]); };
const keyMatches = key => {
  const a = crypto.createHash("sha256").update(String(key || "")).digest();
  const b = crypto.createHash("sha256").update(HOST_KEY).digest();
  return crypto.timingSafeEqual(a, b);
};

// ---------- routes ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (req.method === "GET" && PAGES[p]) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, "public", PAGES[p]), "utf8"));
    }
    if (req.method === "GET" && STATIC[p]) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, "public", p.slice(1)), "utf8"),
        { "Content-Type": `${STATIC[p]}; charset=utf-8`, "Cache-Control": "no-cache" });
    }

    // ----- voters -----
    if (req.method === "GET" && p === "/api/state") {
      // Voters only ever see their own ballot, never what anyone else picked, until the host reveals the winners.
      const ballot = data.ballots[readCookie(req, "cp_voter")] || null;
      return send(res, 200, {
        categories: CATEGORIES, open: data.open, revealed: data.revealed,
        ballot, winners: data.revealed ? winnersOnly() : null,
      });
    }
    if (req.method === "POST" && p === "/api/vote") {
      if (!data.open) return send(res, 400, { error: data.revealed ? "Voting is closed. Check out the winners!" : "Voting isn't open yet." });
      const body = await readBody(req);
      const votes = {};
      for (const cat of CATEGORIES) {
        const v = tidy(body.votes?.[cat.id]).slice(0, 50);
        if (!v) return send(res, 400, { error: `Type a cookie for ${cat.label}.` });
        votes[cat.id] = v;
      }
      // Anonymous: no names are asked for or kept. One ballot per phone; voting again replaces it.
      let token = readCookie(req, "cp_voter");
      if (!token) token = crypto.randomBytes(16).toString("hex");
      data.ballots[token] = { votes, at: Date.now() };
      save();
      return send(res, 200, { ok: true, ballot: data.ballots[token] }, { "Set-Cookie": setCookie(req, "cp_voter", token, VOTER_AGE) });
    }

    // ----- host -----
    if (req.method === "POST" && p === "/api/host/login") {
      if (!keyMatches((await readBody(req)).key)) return send(res, 401, { error: "That's not the host password." });
      const token = crypto.randomBytes(24).toString("hex");
      data.hostSessions[token] = Date.now();
      save();
      return send(res, 200, { ok: true }, { "Set-Cookie": setCookie(req, "cp_host", token, HOST_AGE) });
    }
    if (p.startsWith("/api/host/")) {
      if (!isHost(req)) return send(res, 401, { error: "login" });
      if (req.method === "GET" && p === "/api/host/state") {
        const names = [...cookieNames().values()].sort((a, b) => a.name.localeCompare(b.name));
        const merged = Object.entries(data.merges).map(([from, to]) => ({
          from, name: data.mergeLabels[from] || from, into: names.find(n => n.key === resolve(to))?.name || to,
        }));
        return send(res, 200, { categories: CATEGORIES, open: data.open, revealed: data.revealed, ballotCount: Object.keys(data.ballots).length, names, merged, results: results() });
      }
      if (req.method === "POST" && p === "/api/host/merge") {
        const { from, into } = await readBody(req);
        if (typeof from !== "string" || typeof into !== "string" || !from || !into) return send(res, 400, { error: "Pick two cookies." });
        if (resolve(into) === resolve(from)) return send(res, 400, { error: "Those are already the same cookie." });
        data.mergeLabels[resolve(from)] = cookieNames().get(resolve(from))?.name || from;
        data.merges[resolve(from)] = resolve(into);
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/unmerge") {
        const { from } = await readBody(req);
        delete data.merges[from]; delete data.mergeLabels[from];
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/settings") {
        const body = await readBody(req);
        if (typeof body.open === "boolean") data.open = body.open;
        if (typeof body.revealed === "boolean") data.revealed = body.revealed;
        if (data.revealed) data.open = false;
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/reset-votes") {
        data.ballots = {}; data.merges = {}; data.mergeLabels = {}; data.revealed = false;
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/logout") {
        delete data.hostSessions[readCookie(req, "cp_host")];
        save();
        return send(res, 200, { ok: true }, { "Set-Cookie": setCookie(req, "cp_host", "", 0) });
      }
    }
    send(res, 404, { error: "Not found" });
  } catch (e) {
    send(res, 400, { error: "Something went wrong. Try again." });
  }
});
server.listen(PORT, () => console.log(`Cookie party voting on http://localhost:${PORT}  (host page: /host, QR poster: /poster)`));
