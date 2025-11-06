const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const TICK_RATE_HZ = 30; // physics updates per second
// Finite world bounds
const WORLD = { width: 2400, height: 1600, padding: 10 };
const MAX_FOODS = 120; // global cap to avoid unbounded growth
const FOOD_SPAWN_RADIUS = 1200; // unused in finite world
const FOOD_DESPAWN_RADIUS = 2200; // unused in finite world
const FOOD_SPAWN_BUDGET_PER_SEC = 4; // slow down food production

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

// Serve static client files from /public
app.use(express.static(path.join(__dirname, 'public')));
// Serve assets from /assets
app.use('/assets', express.static(path.join(__dirname, 'assets')));

/**
 * In-memory game state (simple and ephemeral)
 * players: Map<socketId, { x, y, vx, vy, color, name, score, input }>
 * foods: Array<{ id, x, y }>
 */
const players = new Map();
const foods = [];
let foodSpawnBucket = 0; // token bucket for food spawns

function getRandomColor() {
  const colors = [
    '#ff4d4d',
    '#4da6ff',
    '#4dff88',
    '#ffd24d',
    '#b84dff',
    '#ff8c4d',
  ];
  return colors[Math.floor(Math.random() * colors.length)];
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function distanceSquared(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function getRadiusForScore(score) {
  // Fixed size - no growth when eating food
  return 30;
}

function serializePlayersForClient() {
  const out = {};
  for (const [id, p] of players) {
    // Send integer score to avoid showing decimals on clients
    out[id] = { ...p, score: Math.floor(p.score || 0) };
  }
  return out;
}

let nextFoodId = 1;
function spawnFoodWithinWorld() {
  const x = Math.random() * (WORLD.width - 2 * WORLD.padding) + WORLD.padding;
  const y = Math.random() * (WORLD.height - 2 * WORLD.padding) + WORLD.padding;
  // Randomly use item1, item2, or item3
  const itemType = Math.floor(Math.random() * 3) + 1; // Random 1, 2, or 3
  foods.push({ id: nextFoodId++, x, y, itemType });
}

function ensureFoodCount() {
  // Prefer spawning around random online players
  const playerEntries = Array.from(players.values());
  if (playerEntries.length === 0) return;
  while (foods.length < MAX_FOODS && foodSpawnBucket >= 1) {
    spawnFoodWithinWorld();
    foodSpawnBucket -= 1;
  }
}

function cullFarFoods() {
  if (players.size === 0) return;
  const playerList = Array.from(players.values());
  for (let i = foods.length - 1; i >= 0; i--) {
    const f = foods[i];
    let nearSomeone = false;
    for (const p of playerList) {
      if (
        distanceSquared(p.x, p.y, f.x, f.y) <=
        FOOD_DESPAWN_RADIUS * FOOD_DESPAWN_RADIUS
      ) {
        nearSomeone = true;
        break;
      }
    }
    if (!nearSomeone) foods.splice(i, 1);
  }
}

io.on('connection', (socket) => {
  // Spawn player within world bounds
  const spawnX =
    Math.random() * (WORLD.width - 2 * WORLD.padding) + WORLD.padding;
  const spawnY =
    Math.random() * (WORLD.height - 2 * WORLD.padding) + WORLD.padding;
  const player = {
    x: spawnX,
    y: spawnY,
    vx: 0,
    vy: 0,
    dirX: Math.random() * 2 - 1,
    dirY: Math.random() * 2 - 1,
    color: getRandomColor(),
    name: `P-${socket.id.slice(0, 4)}`,
    score: 0,
    input: { up: false, down: false, left: false, right: false, shift: false },
  };
  players.set(socket.id, player);

  // Send initial snapshot to the new player
  ensureFoodCount();
  socket.emit('init', {
    id: socket.id,
    players: serializePlayersForClient(),
    foods,
    world: WORLD,
  });
  // Notify others
  socket.broadcast.emit('player:join', { id: socket.id, player });

  // Receive input (authoritative server)
  socket.on('input', (input) => {
    const p = players.get(socket.id);
    if (!p) return;
    // sanitize booleans
    p.input = {
      up: !!input.up,
      down: !!input.down,
      left: !!input.left,
      right: !!input.right,
      shift: !!input.shift,
    };
    // Update facing direction if there is any input; otherwise keep current
    const dx = (p.input.right ? 1 : 0) - (p.input.left ? 1 : 0);
    const dy = (p.input.down ? 1 : 0) - (p.input.up ? 1 : 0);
    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy) || 1;
      p.dirX = dx / len;
      p.dirY = dy / len;
    }
  });

  socket.on('rename', (name) => {
    const p = players.get(socket.id);
    if (!p) return;
    const sanitized = String(name || '')
      .slice(0, 12)
      .replace(/[^\w\- ]/g, '');
    p.name = sanitized || p.name;
  });

  socket.on('disconnect', () => {
    players.delete(socket.id);
    io.emit('player:leave', { id: socket.id });
  });

  // Simple ping/pong for latency measurement
  socket.on('ping:client', (ts) => {
    socket.emit('ping:server', ts);
  });
});

function respawnPlayer(p) {
  p.x = Math.random() * (WORLD.width - 2 * WORLD.padding) + WORLD.padding;
  p.y = Math.random() * (WORLD.height - 2 * WORLD.padding) + WORLD.padding;
  p.vx = 0;
  p.vy = 0;
  const ang = Math.random() * Math.PI * 2;
  p.dirX = Math.cos(ang);
  p.dirY = Math.sin(ang);
  p.score = 0;
}

// Simple physics loop
const MS_PER_TICK = 1000 / TICK_RATE_HZ;
setInterval(() => {
  const baseSpeed = 180; // pixels per second
  const delta = MS_PER_TICK / 1000;
  // Refill food spawn bucket over time
  foodSpawnBucket = Math.min(
    MAX_FOODS,
    foodSpawnBucket + FOOD_SPAWN_BUDGET_PER_SEC * delta
  );
  for (const [id, p] of players) {
    // Always move forward in current facing direction
    const dirLen = Math.hypot(p.dirX, p.dirY) || 1;
    const nx = p.dirX / dirLen;
    const ny = p.dirY / dirLen;
    const canSprint = p.input.shift && p.score > 0;
    const speedMultiplier = canSprint ? 1.35 : 1.0;
    const speed = baseSpeed * speedMultiplier;
    p.vx = nx * speed;
    p.vy = ny * speed;

    p.x += p.vx * delta;
    p.y += p.vy * delta;

    // Clamp within finite world including radius, and bounce by flipping direction
    const r = getRadiusForScore(p.score);
    const minX = WORLD.padding + r;
    const maxX = WORLD.width - WORLD.padding - r;
    const minY = WORLD.padding + r;
    const maxY = WORLD.height - WORLD.padding - r;
    if (p.x < minX) {
      p.x = minX;
      p.dirX = Math.abs(p.dirX);
    } else if (p.x > maxX) {
      p.x = maxX;
      p.dirX = -Math.abs(p.dirX);
    }
    if (p.y < minY) {
      p.y = minY;
      p.dirY = Math.abs(p.dirY);
    } else if (p.y > maxY) {
      p.y = maxY;
      p.dirY = -Math.abs(p.dirY);
    }

    // Sprint drain: 1 score per second while sprinting
    if (canSprint) {
      p.score -= 1 * delta;
      if (p.score < 0) p.score = 0;
    }
  }

  // Food collisions and player growth
  for (const [id, p] of players) {
    const r = getRadiusForScore(p.score);
    for (let i = foods.length - 1; i >= 0; i--) {
      const f = foods[i];
      const eatDist = r + 10; // food radius ~10 (bigger food)
      if (distanceSquared(p.x, p.y, f.x, f.y) <= eatDist * eatDist) {
        foods.splice(i, 1);
        p.score += 1; // +1 score per food
      }
    }
  }

  // Maintain food population within world
  ensureFoodCount();

  // Player vs player devour
  const ids = Array.from(players.keys());
  for (let i = 0; i < ids.length; i++) {
    const idA = ids[i];
    const a = players.get(idA);
    if (!a) continue;
    const rA = getRadiusForScore(a.score);
    for (let j = i + 1; j < ids.length; j++) {
      const idB = ids[j];
      const b = players.get(idB);
      if (!b) continue;
      const rB = getRadiusForScore(b.score);
      const larger =
        rA >= rB ? { id: idA, p: a, r: rA } : { id: idB, p: b, r: rB };
      const smaller =
        larger.id === idA ? { id: idB, p: b, r: rB } : { id: idA, p: a, r: rA };

      // If they touch and one is strictly larger, larger devours smaller
      if (larger.r > smaller.r) {
        const touchDist = larger.r; // touch if smaller center is inside larger radius
        if (
          distanceSquared(larger.p.x, larger.p.y, smaller.p.x, smaller.p.y) <=
          touchDist * touchDist
        ) {
          larger.p.score += 3; // +3 for devour
          respawnPlayer(smaller.p); // smaller "dies" and respawns
        }
      }
    }
  }

  // Broadcast lightweight state
  io.emit('state', {
    players: serializePlayersForClient(),
    foods,
    world: WORLD,
  });
}, MS_PER_TICK);

httpServer.listen(PORT, () => {
  console.log(`io game server listening on http://localhost:${PORT}`);
});
