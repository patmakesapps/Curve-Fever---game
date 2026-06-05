const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");

const PORT = Number(process.env.PORT || 8002);
const ROOT = __dirname;

const W = 1280;
const H = 800;
const SPEED = 132;          // px / second
const TURN = 3.7;           // rad / second (more maneuverable = easier to dodge)
const HIT = 6;              // collision radius vs trails
const SELF_SKIP = 16;       // ignore this many recent own-trail points
const TARGET_SCORE = 8;
const GAP_MS = 360;         // how long a trail gap lasts (wider gaps to slip through)
const PELLET_R = 13;        // pickup radius
const PELLET_GRAB = PELLET_R + HIT; // distance for a head to grab a pellet
const PELLET_COUNT = 4;     // how many pickups on the field at once
const GRACE_MS = 450;       // invulnerable + no-trail at the start of each round
const ROUNDOVER_MS = 2600;  // pause between rounds
const STALE_MS = 8000;      // drop players who stop polling

const COLORS = ["#ff5a5f", "#48b1ff", "#41d692", "#ffd23f", "#c792ff", "#ff8e42"];

const game = {
  phase: "lobby",   // lobby | countdown | playing | roundover | matchover
  roundId: 0,
  countdownEnd: 0,
  playStart: 0,
  roundOverEnd: 0,
  message: "Waiting for players…",
  winnerName: "",
  players: [],
  pellets: [],
};

let lastTick = Date.now();

function freeColor() {
  const used = new Set(game.players.map((p) => p.color));
  return COLORS.find((c) => !used.has(c)) || COLORS[game.players.length % COLORS.length];
}

function spawn(p) {
  const margin = 150;
  p.x = margin + Math.random() * (W - margin * 2);
  p.y = margin + Math.random() * (H - margin * 2);
  // Face roughly toward the center so nobody starts driving into a wall.
  p.angle = Math.atan2(H / 2 - p.y, W / 2 - p.x) + (Math.random() - 0.5) * 1.2;
  p.alive = true;
  p.drawing = true;
  p.trail = [{ x: p.x, y: p.y }];
  p.gapUntil = 0;
  p.nextGapAt = Date.now() + 1800 + Math.random() * 2200;
}

function spawnPellet() {
  const margin = 90;
  return {
    id: Math.random().toString(36).slice(2),
    x: margin + Math.random() * (W - margin * 2),
    y: margin + Math.random() * (H - margin * 2),
  };
}

function resetPellets() {
  game.pellets = [];
  for (let i = 0; i < PELLET_COUNT; i += 1) game.pellets.push(spawnPellet());
}

function beginRound(resetScores) {
  if (resetScores) for (const p of game.players) p.score = 0;
  resetPellets();
  game.roundId += 1;
  for (const p of game.players) {
    p.inRound = true;
    p.turning = 0;
    spawn(p);
  }
  game.winnerName = "";
  game.countdownEnd = Date.now() + 3000;
  game.phase = "countdown";
  game.message = "Get ready…";
}

function aliveInRound() {
  return game.players.filter((p) => p.inRound && p.alive);
}

function roundStarters() {
  return game.players.filter((p) => p.inRound);
}

function endRound() {
  const alive = aliveInRound();
  if (alive.length === 1) {
    alive[0].score += 1;
    game.message = `${alive[0].name} wins the round!`;
  } else {
    game.message = "Everyone crashed!";
  }
  const champ = game.players.find((p) => p.score >= TARGET_SCORE);
  if (champ) {
    game.phase = "matchover";
    game.winnerName = champ.name;
    game.message = `${champ.name} wins the match! 🏆`;
  } else {
    game.phase = "roundover";
    game.roundOverEnd = Date.now() + ROUNDOVER_MS;
  }
}

function hitsTrail(player) {
  for (const other of game.players) {
    if (!other.trail) continue;
    const trail = other.trail;
    const limit = other === player ? trail.length - SELF_SKIP : trail.length;
    for (let i = 0; i < limit; i += 1) {
      const dx = trail[i].x - player.x;
      const dy = trail[i].y - player.y;
      if (dx * dx + dy * dy < HIT * HIT) return true;
    }
  }
  return false;
}

function stepPlaying(dt) {
  const now = Date.now();
  const grace = now - game.playStart < GRACE_MS;
  for (const p of game.players) {
    if (!p.inRound || !p.alive) continue;

    p.angle += p.turning * TURN * dt;
    p.x += Math.cos(p.angle) * SPEED * dt;
    p.y += Math.sin(p.angle) * SPEED * dt;

    // Brief grace at round start: keep the head off the walls, lay no trail,
    // and take no damage so everyone can spread out first.
    if (grace) {
      p.x = Math.max(HIT + 2, Math.min(W - HIT - 2, p.x));
      p.y = Math.max(HIT + 2, Math.min(H - HIT - 2, p.y));
      p.trail = [{ x: p.x, y: p.y }];
      continue;
    }

    // Gap management — periodically lift the pen so trails are passable.
    if (p.drawing && now >= p.nextGapAt) {
      p.drawing = false;
      p.gapUntil = now + GAP_MS;
      p.nextGapAt = p.gapUntil + 2500 + Math.random() * 3500;
    } else if (!p.drawing && now >= p.gapUntil) {
      p.drawing = true;
    }

    // Walls bounce instead of killing the player.
    if (p.x < HIT) {
      p.x = HIT;
      p.angle = Math.PI - p.angle;
    } else if (p.x > W - HIT) {
      p.x = W - HIT;
      p.angle = Math.PI - p.angle;
    }
    if (p.y < HIT) {
      p.y = HIT;
      p.angle = -p.angle;
    } else if (p.y > H - HIT) {
      p.y = H - HIT;
      p.angle = -p.angle;
    }
    // Pickups — grab a pellet for a point, then respawn it elsewhere.
    for (let i = 0; i < game.pellets.length; i += 1) {
      const pel = game.pellets[i];
      const dx = pel.x - p.x;
      const dy = pel.y - p.y;
      if (dx * dx + dy * dy < PELLET_GRAB * PELLET_GRAB) {
        p.score += 1;
        game.pellets[i] = spawnPellet();
      }
    }

    // Trails
    if (hitsTrail(p)) {
      p.alive = false;
      continue;
    }
    if (p.drawing) p.trail.push({ x: p.x, y: p.y });
  }

  const starters = roundStarters().length;
  const alive = aliveInRound().length;
  if ((starters >= 2 && alive <= 1) || (starters >= 1 && alive === 0)) endRound();
}

function tick() {
  const now = Date.now();
  const dt = Math.min(0.04, (now - lastTick) / 1000);
  lastTick = now;

  // Drop disconnected players.
  const before = game.players.length;
  game.players = game.players.filter((p) => now - p.lastSeen < STALE_MS);
  if (game.players.length !== before && game.phase === "lobby") {
    game.message = game.players.length ? "Press Start when ready" : "Waiting for players…";
  }

  if (game.phase === "countdown" && now >= game.countdownEnd) {
    game.phase = "playing";
    game.playStart = now;
    game.message = "";
  } else if (game.phase === "playing") {
    stepPlaying(dt);
  } else if (game.phase === "roundover" && now >= game.roundOverEnd) {
    if (game.players.length >= 1) beginRound(false);
    else game.phase = "lobby";
  }
}

function publicState(viewerId) {
  const now = Date.now();
  return {
    phase: game.phase,
    roundId: game.roundId,
    message: game.message,
    winnerName: game.winnerName,
    target: TARGET_SCORE,
    arena: { w: W, h: H },
    countdown: game.phase === "countdown" ? Math.ceil((game.countdownEnd - now) / 1000) : 0,
    you: viewerId || null,
    pellets: game.phase === "playing" ? game.pellets.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) : [],
    players: game.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      x: Math.round(p.x),
      y: Math.round(p.y),
      angle: Number(p.angle.toFixed(3)),
      alive: p.alive,
      drawing: p.drawing,
      score: p.score,
      inRound: p.inRound,
    })),
  };
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(payload));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
      if (body.length > 20000) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}

function serveFile(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, `http://${req.headers.host}`).pathname);
  const rel = urlPath === "/" ? "curve.html" : urlPath;
  const filePath = path.normalize(path.join(ROOT, rel));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png" }[ext] || "application/octet-stream";
    res.writeHead(200, { "content-type": type });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "GET" && url.pathname === "/api/state") {
      const id = url.searchParams.get("id");
      const me = game.players.find((p) => p.id === id);
      if (me) me.lastSeen = Date.now();
      return sendJson(res, 200, publicState(id));
    }

    if (req.method === "POST" && url.pathname === "/api/join") {
      const data = await readJson(req);
      const name = String(data.name || "").trim().slice(0, 24) || "Player";
      if (game.players.length >= COLORS.length) return sendJson(res, 409, { error: "Game is full (6 max)" });
      const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      const player = {
        id, name, color: freeColor(), score: 0,
        x: 0, y: 0, angle: 0, alive: false, drawing: true,
        turning: 0, trail: [], inRound: false,
        gapUntil: 0, nextGapAt: 0, lastSeen: Date.now(),
      };
      game.players.push(player);
      if (game.phase === "lobby") game.message = "Press Start when ready";
      return sendJson(res, 200, { id, color: player.color, state: publicState(id) });
    }

    if (req.method === "POST" && url.pathname === "/api/input") {
      const data = await readJson(req);
      const me = game.players.find((p) => p.id === data.id);
      if (me) {
        me.lastSeen = Date.now();
        me.turning = data.turn === -1 ? -1 : data.turn === 1 ? 1 : 0;
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/start") {
      const data = await readJson(req);
      if (!game.players.find((p) => p.id === data.id)) return sendJson(res, 403, { error: "Join first" });
      if (game.phase === "lobby" || game.phase === "roundover" || game.phase === "matchover") {
        beginRound(game.phase === "matchover");
      }
      return sendJson(res, 200, publicState(data.id));
    }

    serveFile(req, res);
  } catch (e) {
    sendJson(res, 500, { error: e.message });
  }
});

function localAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
}

setInterval(tick, 1000 / 60);
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Curve Fever server on http://127.0.0.1:${PORT}`);
  for (const a of localAddresses()) console.log(`Share on your Wi-Fi: http://${a}:${PORT}`);
});
