// Gilmor Cookie Party voting. No dependencies: run with `node server.js`.
// Pages: /  (vote)   /host  (organizer: add cookies, open/close voting, see results)   /poster  (printable QR code)
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3001;
// On a host, point DATA_DIR at a persistent disk so votes survive deploys.
const DATA_DIR = process.env.DATA_DIR || __dirname;
fs.mkdirSync(DATA_DIR, { recursive: true });
const DATA_FILE = path.join(DATA_DIR, "votes.json");
// The organizer's password for /host. Set HOST_KEY on the host; "cookies" is only for trying it locally.
const HOST_KEY = process.env.HOST_KEY || "cookies";
if (!process.env.HOST_KEY) console.warn('HOST_KEY is not set: the host password is "cookies".');

const CATEGORIES = [
  { id: "creative", label: "Most Creative", emoji: "🎨" },
  { id: "festive", label: "Most Festive", emoji: "🎄" },
  { id: "tasty", label: "Best Tasting", emoji: "😋" },
  { id: "overall", label: "Best All Around", emoji: "🏆" },
];
const CAT_IDS = CATEGORIES.map(c => c.id);
const PAGES = { "/": "index.html", "/host": "host.html", "/poster": "poster.html" };
const VOTER_AGE = 60 * 60 * 24 * 30, HOST_AGE = 60 * 60 * 24 * 7; // seconds

// ---------- storage ----------
function load() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); }
  catch { return { cookies: [], nextNum: 1, open: false, revealed: false, ballots: {}, hostSessions: {} }; }
}
let data = load();
function save() {
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DATA_FILE);
}
save();

// ---------- tallies ----------
function results() {
  const out = {};
  for (const cat of CAT_IDS) {
    const counts = Object.fromEntries(data.cookies.map(c => [c.id, 0]));
    for (const b of Object.values(data.ballots)) if (b.votes[cat] in counts) counts[b.votes[cat]]++;
    const ranked = data.cookies.map(c => ({ ...c, votes: counts[c.id] })).sort((a, b) => b.votes - a.votes || a.num - b.num);
    const top = ranked[0]?.votes || 0;
    out[cat] = { ranked, winners: top ? ranked.filter(c => c.votes === top) : [] };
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
const clean = (s, n) => String(s || "").trim().replace(/\s+/g, " ").slice(0, n);

// ---------- routes ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (req.method === "GET" && PAGES[p]) {
      return send(res, 200, fs.readFileSync(path.join(__dirname, "public", PAGES[p]), "utf8"));
    }
    if (req.method === "GET" && p === "/qrcode.js") {
      return send(res, 200, fs.readFileSync(path.join(__dirname, "public", "qrcode.js"), "utf8"),
        { "Content-Type": "text/javascript", "Cache-Control": "public, max-age=86400" });
    }

    // ----- voters -----
    if (req.method === "GET" && p === "/api/state") {
      const ballot = data.ballots[readCookie(req, "cp_voter")] || null;
      return send(res, 200, {
        categories: CATEGORIES, cookies: data.cookies, open: data.open, revealed: data.revealed,
        ballot, winners: data.revealed ? winnersOnly() : null,
      });
    }
    if (req.method === "POST" && p === "/api/vote") {
      if (!data.open) return send(res, 400, { error: data.revealed ? "Voting is closed. Check out the winners!" : "Voting isn't open yet." });
      const body = await readBody(req);
      const name = clean(body.name, 40);
      if (!name) return send(res, 400, { error: "Please add your name." });
      const ids = new Set(data.cookies.map(c => c.id));
      const votes = {};
      for (const cat of CAT_IDS) {
        if (!ids.has(body.votes?.[cat])) return send(res, 400, { error: "Pick a cookie for every category." });
        votes[cat] = body.votes[cat];
      }
      // One ballot per phone. Voting again replaces it.
      let token = readCookie(req, "cp_voter");
      if (!token) token = crypto.randomBytes(16).toString("hex");
      data.ballots[token] = { name, votes, at: Date.now() };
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
        const ballots = Object.values(data.ballots).sort((a, b) => a.at - b.at).map(b => ({ name: b.name, at: b.at }));
        return send(res, 200, { categories: CATEGORIES, cookies: data.cookies, open: data.open, revealed: data.revealed, ballots, results: results() });
      }
      if (req.method === "POST" && p === "/api/host/cookies") {
        const body = await readBody(req);
        const name = clean(body.name, 60), baker = clean(body.baker, 40);
        if (!name) return send(res, 400, { error: "Give the cookie a name." });
        data.cookies.push({ id: crypto.randomBytes(6).toString("hex"), num: data.nextNum++, name, baker });
        save();
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && p === "/api/host/remove") {
        const { id } = await readBody(req);
        data.cookies = data.cookies.filter(c => c.id !== id);
        // Votes for a removed cookie are dropped; those voters will be asked to pick again.
        for (const [t, b] of Object.entries(data.ballots)) {
          if (Object.values(b.votes).includes(id)) delete data.ballots[t];
        }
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
