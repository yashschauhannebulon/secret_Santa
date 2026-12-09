// Secret Santa API for Vercel. Storage: Upstash Redis (REST) added from the Vercel Marketplace.
const crypto = require("crypto");

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const ORG = process.env.ORGANISER_KEY || "";

async function r(...cmd) {
  const x = await fetch(URL_, {
    method: "POST",
    headers: { Authorization: "Bearer " + TOK },
    body: JSON.stringify(cmd),
  });
  const j = await x.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
async function hall(key) {
  const a = (await r("HGETALL", key)) || [];
  const o = {};
  for (let i = 0; i < a.length; i += 2) o[a[i]] = a[i + 1];
  return o;
}
const pidOf = (t) =>
  crypto.createHash("sha256").update(String(t) + (ORG || "santa")).digest("hex").slice(0, 10);
const isOrg = (k) => !!ORG && typeof k === "string" && k === ORG;

function derange(n) {
  let a;
  do {
    a = [...Array(n).keys()];
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
  } while (a.some((v, i) => v === i)); // nobody gets themselves; everyone gets exactly one, so no repeats
  return a;
}

async function getState(token, key) {
  const meta = await hall("santa:meta");
  const raw = await hall("santa:players");
  const players = Object.keys(raw)
    .map((pid) => ({ pid, ...JSON.parse(raw[pid]) }))
    .sort((a, b) => a.t - b.t);
  const out = {
    started: meta.started === "1",
    org: isOrg(key),
    players: players.map((p) => ({ name: p.name, drawn: !!p.drawn })),
    me: null,
  };
  if (token) {
    const mine = raw[pidOf(token)];
    if (mine) {
      const m = JSON.parse(mine);
      out.me = { name: m.name, drawn: !!m.drawn };
      if (m.drawn) out.me.target = await r("HGET", "santa:assign", pidOf(token)); // only your own, only after you revealed it
    }
  }
  return out;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!URL_ || !TOK) return res.status(500).json({ error: "Storage is not connected yet." });
  try {
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const { action, token, key } = b;
    const meta = await hall("santa:meta");
    const started = meta.started === "1";

    if (action === "state") return res.json(await getState(token, key));

    if (action === "join") {
      if (!token || String(token).length < 16) return res.status(400).json({ error: "Bad session." });
      if (started) return res.status(400).json({ error: "The draw has already started." });
      const name = String(b.name || "").trim().slice(0, 30);
      if (!name) return res.status(400).json({ error: "Please type your name." });
      const raw = await hall("santa:players");
      const me = pidOf(token);
      const dup = Object.keys(raw).some((p) => p !== me && JSON.parse(raw[p]).name.toLowerCase() === name.toLowerCase());
      if (dup) return res.status(400).json({ error: "That name is taken. Add an initial." });
      await r("HSET", "santa:players", me, JSON.stringify({ name, drawn: false, t: Date.now() }));
      return res.json(await getState(token, key));
    }

    if (action === "start") {
      if (!isOrg(key)) return res.status(403).json({ error: "Organisers only." });
      if (started) return res.status(400).json({ error: "Already started." });
      const raw = await hall("santa:players");
      const pids = Object.keys(raw);
      if (pids.length < 3) return res.status(400).json({ error: "Need at least 3 players." });
      const names = pids.map((p) => JSON.parse(raw[p]).name);
      const perm = derange(pids.length);
      const args = [];
      pids.forEach((p, i) => args.push(p, names[perm[i]]));
      await r("HSET", "santa:assign", ...args);
      await r("HSET", "santa:meta", "started", "1");
      return res.json(await getState(token, key));
    }

    if (action === "reveal") {
      if (!started) return res.status(400).json({ error: "Draw has not started." });
      const me = pidOf(token);
      const mine = await r("HGET", "santa:players", me);
      if (!mine) return res.status(403).json({ error: "You are not in this game." });
      const m = JSON.parse(mine);
      m.drawn = true;
      await r("HSET", "santa:players", me, JSON.stringify(m));
      return res.json(await getState(token, key));
    }

    if (action === "reset") {
      if (!isOrg(key)) return res.status(403).json({ error: "Organisers only." });
      await r("DEL", "santa:players");
      await r("DEL", "santa:assign");
      await r("DEL", "santa:meta");
      return res.json(await getState(token, key));
    }

    return res.status(400).json({ error: "Unknown action." });
  } catch (e) {
    return res.status(500).json({ error: "Server error. Please try again." });
  }
};
