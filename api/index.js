
module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");

  const send = (status, data) => {
    res.statusCode = status;
    res.end(JSON.stringify(data));
  };

  if (req.method !== "POST") {
    return send(405, { error: "POST only" });
  }

  const redisUrl =
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL;

  const redisToken =
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN;

  const organiserKey = process.env.ORGANISER_KEY;

  if (!redisUrl || !redisToken || !organiserKey) {
    return send(500, {
      error: "Storage or organiser settings are missing in Vercel."
    });
  }

  try {
    const body = typeof req.body === "string"
      ? JSON.parse(req.body)
      : req.body || {};

    const { action, token, key, name } = body;

    if (!token || typeof token !== "string") {
      return send(400, { error: "Missing player token." });
    }

    async function redis(command) {
      const response = await fetch(redisUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${redisToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(command)
      });

      const result = await response.json();

      if (!response.ok || result.error) {
        throw new Error(result.error || "Database error.");
      }

      return result.result;
    }

    const DB_KEY = "secret-santa:game:v1";

    async function getGame() {
      const raw = await redis(["GET", DB_KEY]);

      if (!raw) {
        return {
          players: [],
          started: false,
          assignments: {},
          revealed: []
        };
      }

      return JSON.parse(raw);
    }

    async function saveGame(game) {
      await redis(["SET", DB_KEY, JSON.stringify(game)]);
    }

    function isOrganiser() {
      return typeof key === "string" && key === organiserKey;
    }

    function makeResponse(game) {
      const me = game.players.find(p => p.token === token);

      return {
        started: game.started,
        players: game.players.map(p => ({
          name: p.name,
          drawn: game.revealed.includes(p.token)
        })),
        me: me ? {
          name: me.name,
          drawn: game.revealed.includes(token),
          target: game.revealed.includes(token)
            ? game.assignments[token]
            : null
        } : null,
        org: isOrganiser()
      };
    }

    const game = await getGame();

    // Check current game state
    if (action === "state") {
      return send(200, makeResponse(game));
    }

    // Join the game
    if (action === "join") {
      if (game.started) {
        return send(403, { error: "The draw has already started." });
      }

      const cleanName = String(name || "").trim().slice(0, 30);

      if (!cleanName) {
        return send(400, { error: "Please enter your name." });
      }

      const existing = game.players.find(
        p => p.token === token
      );

      if (existing) {
        return send(200, makeResponse(game));
      }

      const duplicate = game.players.some(
        p => p.name.toLowerCase() === cleanName.toLowerCase()
      );

      if (duplicate) {
        return send(400, {
          error: "That name has already joined. Try another name."
        });
      }

      game.players.push({
        token,
        name: cleanName
      });

      await saveGame(game);

      return send(200, makeResponse(game));
    }

    // Start the draw
    if (action === "start") {
      if (!isOrganiser()) {
        return send(403, { error: "Organiser access required." });
      }

      if (game.started) {
        return send(400, { error: "The draw has already started." });
      }

      const players = game.players;

      if (players.length < 3) {
        return send(400, {
          error: "At least 3 players are required."
        });
      }

      // Sattolo shuffle: creates a cycle with no self-assignment.
      const shuffled = players.map(p => p.token);

      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * i);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      game.assignments = {};

      players.forEach((player, index) => {
        game.assignments[player.token] =
          players.find(p => p.token === shuffled[index]).name;
      });

      game.started = true;
      game.revealed = [];

      await saveGame(game);

      return send(200, makeResponse(game));
    }

    // Privately reveal a player's assigned person
    if (action === "reveal") {
      if (!game.started) {
        return send(400, { error: "The draw has not started." });
      }

      const player = game.players.find(p => p.token === token);

      if (!player) {
        return send(403, {
          error: "You are not registered in this game."
        });
      }

      if (!game.assignments[token]) {
        return send(404, { error: "Your assignment was not found." });
      }

      if (!game.revealed.includes(token)) {
        game.revealed.push(token);
        await saveGame(game);
      }

      return send(200, makeResponse(game));
    }

    // Reset the game
    if (action === "reset") {
      if (!isOrganiser()) {
        return send(403, { error: "Organiser access required." });
      }

      const freshGame = {
        players: [],
        started: false,
        assignments: {},
        revealed: []
      };

      await saveGame(freshGame);

      return send(200, makeResponse(freshGame));
    }

    return send(400, { error: "Unknown action." });

  } catch (error) {
    console.error("Secret Santa API error:", error);

    return send(500, {
      error: error.message || "Server error."
    });
  }
};
