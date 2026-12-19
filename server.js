// 2026 Gilmor Cookie Party voting. No dependencies: run with `node server.js`.
// Pages: /  (vote)   /host  (organizer: cookie list, open/close voting, results)   /poster  (printable QR code)
// The host enters the cookies; guests pick one cookie per category. Votes are anonymous: one ballot per phone.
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
data.cookies ||= []; // [{ id, num, name, baker }], entered by the host
data.nextNum ||= 1;
// An earlier version had guests write in names; drop merge data and any vote that isn't one of the host's cookies.
delete data.merges; delete data.mergeLabels;
const cookieIds = () => new Set(data.cookies.map(c => c.id));
function dropVotesNotOnMenu() {
  const ids = cookieIds();
  for (const [t, b] of Object.entries(data.ballots)) {
    for (const cat of Object.keys(b.votes)) if (!ids.has(b.votes[cat])) delete b.votes[cat];
    if (!Object.keys(b.votes).length) delete data.ballots[t];
  }
}
function save() {
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DATA_FILE);
}
dropVotesNotOnMenu();
if (!data.cookies.length) data.open = false; // nothing to vote on yet
save();

// ---------- results ----------
const tidy = s => String(s || "").trim().replace(/\s+/g, " ");
function results() {
  const out = {};
  for (const cat of CAT_IDS) {
    const counts = new Map(data.cookies.map(c => [c.id, 0]));
    for (const b of Object.values(data.ballots)) if (counts.has(b.votes[cat])) counts.set(b.votes[cat], counts.get(b.votes[cat]) + 1);
    const ranked = data.cookies.map(c => ({ ...c, votes: counts.get(c.id) })).sort((a, b) => b.votes - a.votes || a.num - b.num);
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
        categories: CATEGORIES, cookies: data.cookies, open: data.open, revealed: data.revealed,
        ballot, winners: data.revealed ? winnersOnly() : null,
      });
    }
    if (req.method === "POST" && p === "/api/vote") {
      if (!data.open) return send(res, 400, { error: data.revealed ? "Voting is closed. Check out the winners!" : "Voting isn't open yet." });
      const body = await readBody(req);
      const votes = {}, ids = cookieIds();
      for (const cat of CATEGORIES) {
        const v = body.votes?.[cat.id];
        if (!ids.has(v)) return send(res, 400, { error: `Please pick a cookie for ${cat.label}.` });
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
        return send(res, 200, { categories: CATEGORIES, cookies: data.cookies, open: data.open, revealed: data.revealed, ballotCount: Object.keys(data.ballots).length, results: results() });
      }
      if (req.method === "POST" && p === "/api/host/cookies") {
        const body = await readBody(req);
        const name = tidy(body.name).slice(0, 60), baker = tidy(body.baker).slice(0, 40);
        if (!name) return send(res, 400, { error: "Give the cookie a name." });
        if (data.cookies.some(c => c.name.toLowerCase() === name.toLowerCase())) return send(res, 400, { error: `"${name}" is already on the list.` });
        data.cookies.push({ id: crypto.randomBytes(6).toString("hex"), num: data.nextNum++, name, baker });
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/rename") {
        const body = await readBody(req);
        const c = data.cookies.find(c => c.id === body.id);
        if (!c) return send(res, 404, { error: "That cookie isn't on the list." });
        const name = tidy(body.name).slice(0, 60);
        if (!name) return send(res, 400, { error: "Give the cookie a name." });
        c.name = name;
        if (typeof body.baker === "string") c.baker = tidy(body.baker).slice(0, 40);
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/remove") {
        const { id } = await readBody(req);
        data.cookies = data.cookies.filter(c => c.id !== id);
        // Guests who voted for it keep their other picks and are asked to choose again for that category.
        dropVotesNotOnMenu();
        if (!data.cookies.length) data.open = false;
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/settings") {
        const body = await readBody(req);
        if (body.open === true && !data.cookies.length) return send(res, 400, { error: "Add the cookies before opening voting." });
        // Apply "revealed" first so "reopen voting" ({ revealed: false, open: true }) works in one step.
        if (typeof body.revealed === "boolean") data.revealed = body.revealed;
        if (typeof body.open === "boolean") data.open = body.open;
        if (data.revealed) data.open = false;
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/reset-all") {
        // Start over: no cookies, no votes, voting closed. Host logins are kept.
        data.cookies = []; data.nextNum = 1; data.ballots = {}; data.open = false; data.revealed = false;
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/reset-votes") {
        data.ballots = {}; data.revealed = false;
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
