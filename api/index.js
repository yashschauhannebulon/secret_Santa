
const REDIS_URL =
  process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;

const REDIS_TOKEN =
  process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const ORGANISER_KEY = process.env.ORGANISER_KEY;
const DB_KEY = "secret-santa-game-v1";

async function redis(command, ...args) {
  if (!REDIS_URL || !REDIS_TOKEN) {
    throw new Error("Storage is not connected. Check Upstash settings.");
  }

  const url =
    REDIS_URL.replace(/\/$/, "") +
    "/" +
    [command, ...args].map(encodeURIComponent).join("/");

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${REDIS_TOKEN}` }
  });

  const result = await response.json();

  if (!response.ok || result.error) {
    throw new Error(result.error || "Database error.");
  }

  return result.result;
}

async function getGame() {
  const data = await redis("GET", DB_KEY);

  if (!data) {
    return { started: false, players: [], assignments: {}, drawn: [] };
  }

  return JSON.parse(data);
}

async function saveGame(game) {
  await redis("SET", DB_KEY, JSON.stringify(game));
}

function makeResponse(game, token, isOrganiser) {
  const player = game.players.find(p => p.token === token);
  const hasDrawn = player && game.drawn.includes(token);

  return {
    started: game.started,
    org: isOrganiser,
    players: game.players.map(p => ({
      name: p.name,
      drawn: game.drawn.includes(p.token)
    })),
    me: player
      ? {
          name: player.name,
          drawn: Boolean(hasDrawn),
          target: hasDrawn ? game.assignments[token] : undefined
        }
      : null
  };
}

function requireOrganiser(req) {
  return Boolean(
    ORGANISER_KEY &&
    req.body.key &&
    req.body.key === ORGANISER_KEY
  );
}

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "POST only." });
  }

  try {
    const { action, token, name } = req.body || {};

    if (!token || typeof token !== "string") {
      return res.status(400).json({ error: "Missing player token." });
    }

    const isOrganiser = requireOrganiser(req);
    const game = await getGame();

    if (action === "state") {
      return res.status(200).json(
        makeResponse(game, token, isOrganiser)
      );
    }

    if (action === "join") {
      if (game.started) {
        return res.status(400).json({
          error: "The draw has started. New players cannot join."
        });
      }

      const cleanName = String(name || "").trim().slice(0, 30);

      if (!cleanName) {
        return res.status(400).json({ error: "Please enter your name." });
      }

      const existing = game.players.find(
        p => p.name.toLowerCase() === cleanName.toLowerCase()
      );

      if (existing && existing.token !== token) {
        return res.status(400).json({
          error: "That name has already been registered."
        });
      }

      if (!existing) {
        game.players.push({ name: cleanName, token });
        await saveGame(game);
      }

      return res.status(200).json(
        makeResponse(game, token, isOrganiser)
      );
    }

    if (action === "start") {
      if (!isOrganiser) {
        return res.status(403).json({ error: "Organiser access required." });
      }

      if (game.started) {
        return res.status(400).json({ error: "The draw has already started." });
      }

      if (game.players.length < 3) {
        return res.status(400).json({
          error: "At least 3 players are required."
        });
      }

      const shuffled = [...game.players];

      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      // Each player gets the next person in the shuffled circle.
      // This guarantees nobody gets themselves.
      game.assignments = {};

      shuffled.forEach((player, index) => {
        const next = shuffled[(index + 1) % shuffled.length];
        game.assignments[player.token] = next.name;
      });

      game.started = true;
      game.drawn = [];

      await saveGame(game);

      return res.status(200).json(
        makeResponse(game, token, isOrganiser)
      );
    }

    if (action === "reveal") {
      if (!game.started) {
        return res.status(400).json({ error: "The draw has not started." });
      }

      const player = game.players.find(p => p.token === token);

      if (!player) {
        return res.status(403).json({
          error: "You are not registered in this game."
        });
      }

      if (!game.drawn.includes(token)) {
        game.drawn.push(token);
        await saveGame(game);
      }

      return res.status(200).json(
        makeResponse(game, token, isOrganiser)
      );
    }

    if (action === "reset") {
      if (!isOrganiser) {
        return res.status(403).json({ error: "Organiser access required." });
      }

      const freshGame = {
        started: false,
        players: [],
        assignments: {},
        drawn: []
      };

      await saveGame(freshGame);

      return res.status(200).json(
        makeResponse(freshGame, token, true)
      );
    }

    return res.status(400).json({ error: "Unknown action." });

  } catch (error) {
    console.error("Secret Santa API:", error);

    return res.status(500).json({
      error: error.message || "Server error."
    });
  }
};
