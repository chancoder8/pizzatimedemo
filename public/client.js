(() => {
  const socket = io();
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const mini = document.getElementById('minimap');
  const mctx = mini.getContext('2d');

  const nameEl = document.getElementById('name');
  const saveEl = document.getElementById('save');
  const playersEl = document.getElementById('players');
  const pingEl = document.getElementById('ping');

  let myId = null;
  let players = {}; // id -> player
  let foods = [];
  let world = null; // { width, height, padding }

  const keys = { up: false, down: false, left: false, right: false };

  function sendInput() {
    socket.emit('input', keys);
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Camera centered on my player
    const me = players[myId];
    let camX = me ? me.x - canvas.width / 2 : 0;
    let camY = me ? me.y - canvas.height / 2 : 0;
    if (world && me) {
      const r = 10 + (me.score || 0) * 0.8;
      const minX = world.padding + r - canvas.width / 2;
      const maxX = world.width - world.padding - r - canvas.width / 2;
      const minY = world.padding + r - canvas.height / 2;
      const maxY = world.height - world.padding - r - canvas.height / 2;
      camX = Math.max(minX, Math.min(maxX, camX));
      camY = Math.max(minY, Math.min(maxY, camY));
    }

    // grid in world space (tile size 40)
    ctx.strokeStyle = '#11162a';
    ctx.lineWidth = 1;
    const tile = 40;
    const startX = Math.floor(camX / tile) * tile;
    const startY = Math.floor(camY / tile) * tile;
    for (let x = startX; x <= camX + canvas.width; x += tile) {
      ctx.beginPath();
      ctx.moveTo(x - camX, 0);
      ctx.lineTo(x - camX, canvas.height);
      ctx.stroke();
    }
    for (let y = startY; y <= camY + canvas.height; y += tile) {
      ctx.beginPath();
      ctx.moveTo(0, y - camY);
      ctx.lineTo(canvas.width, y - camY);
      ctx.stroke();
    }

    // Draw world border
    if (world) {
      ctx.strokeStyle = '#3a4572';
      ctx.lineWidth = 2;
      const bx = world.padding - camX;
      const by = world.padding - camY;
      const bw = world.width - 2 * world.padding;
      const bh = world.height - 2 * world.padding;
      ctx.strokeRect(bx, by, bw, bh);
    }

    const ids = Object.keys(players);
    playersEl.textContent = `Players: ${ids.length}`;

    // Draw foods
    for (const f of foods) {
      const sx = f.x - camX;
      const sy = f.y - camY;
      if (
        sx < -10 ||
        sy < -10 ||
        sx > canvas.width + 10 ||
        sy > canvas.height + 10
      )
        continue;
      ctx.beginPath();
      ctx.fillStyle = '#66ff66';
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const id of ids) {
      const p = players[id];
      const r = 10 + (p.score || 0) * 0.8;
      const sx = p.x - camX;
      const sy = p.y - camY;
      ctx.beginPath();
      ctx.fillStyle = p.color || '#fff';
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d8d8e6';
      ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.textAlign = 'center';
      const displayScore = Math.floor(p.score || 0);
      ctx.fillText(`${p.name || id} (${displayScore})`, sx, sy - r - 8);
    }

    // Minimap: full-world when finite, else relative radius
    mctx.clearRect(0, 0, mini.width, mini.height);
    mctx.fillStyle = '#0b0f1c';
    mctx.fillRect(0, 0, mini.width, mini.height);
    if (me) {
      if (world) {
        const scaleX = mini.width / world.width;
        const scaleY = mini.height / world.height;
        // foods
        mctx.fillStyle = '#66ff66';
        for (const f of foods) {
          const mx = f.x * scaleX;
          const my = f.y * scaleY;
          mctx.fillRect(mx - 1, my - 1, 2, 2);
        }
        // players
        for (const id of ids) {
          const p = players[id];
          const mx = p.x * scaleX;
          const my = p.y * scaleY;
          mctx.fillStyle = id === myId ? '#ffffff' : '#ff4d4d';
          const mr = id === myId ? 3 : 2;
          mctx.beginPath();
          mctx.arc(mx, my, mr, 0, Math.PI * 2);
          mctx.fill();
        }
        // border
        mctx.strokeStyle = '#333a66';
        mctx.strokeRect(0.5, 0.5, mini.width - 1, mini.height - 1);
      } else {
        const radius = 2000; // fallback relative mode
        const scaleX = mini.width / (radius * 2);
        const scaleY = mini.height / (radius * 2);

        // draw foods
        mctx.fillStyle = '#66ff66';
        for (const f of foods) {
          const dx = f.x - me.x;
          const dy = f.y - me.y;
          if (Math.abs(dx) > radius || Math.abs(dy) > radius) continue;
          const mx = mini.width / 2 + dx * scaleX;
          const my = mini.height / 2 + dy * scaleY;
          mctx.fillRect(mx - 1, my - 1, 2, 2);
        }

        // draw players
        for (const id of ids) {
          const p = players[id];
          const dx = p.x - me.x;
          const dy = p.y - me.y;
          if (Math.abs(dx) > radius || Math.abs(dy) > radius) continue;
          const mx = mini.width / 2 + dx * scaleX;
          const my = mini.height / 2 + dy * scaleY;
          mctx.fillStyle = id === myId ? '#ffffff' : '#ff4d4d';
          const mr = id === myId ? 3 : 2;
          mctx.beginPath();
          mctx.arc(mx, my, mr, 0, Math.PI * 2);
          mctx.fill();
        }

        // center crosshair
        mctx.strokeStyle = '#333a66';
        mctx.beginPath();
        mctx.moveTo(mini.width / 2, 0);
        mctx.lineTo(mini.width / 2, mini.height);
        mctx.moveTo(0, mini.height / 2);
        mctx.lineTo(mini.width, mini.height / 2);
        mctx.stroke();
      }
    }

    requestAnimationFrame(draw);
  }

  // Input handling
  const keyMap = {
    ArrowUp: 'up',
    KeyW: 'up',
    ArrowDown: 'down',
    KeyS: 'down',
    ArrowLeft: 'left',
    KeyA: 'left',
    ArrowRight: 'right',
    KeyD: 'right',
    ShiftLeft: 'shift',
    ShiftRight: 'shift',
  };

  addEventListener('keydown', (e) => {
    const ae = document.activeElement;
    if (
      ae &&
      (ae.tagName === 'INPUT' ||
        ae.tagName === 'TEXTAREA' ||
        ae.isContentEditable)
    ) {
      return; // ignore game input when typing in fields
    }
    const k = keyMap[e.code];
    if (!k) return;
    if (!keys[k]) {
      keys[k] = true;
      sendInput();
    }
  });

  addEventListener('keyup', (e) => {
    const ae = document.activeElement;
    if (
      ae &&
      (ae.tagName === 'INPUT' ||
        ae.tagName === 'TEXTAREA' ||
        ae.isContentEditable)
    ) {
      return; // ignore when typing
    }
    const k = keyMap[e.code];
    if (!k) return;
    if (keys[k]) {
      keys[k] = false;
      sendInput();
    }
  });

  function sendName() {
    const name = nameEl.value.trim();
    socket.emit('rename', name);
    if (players[myId]) players[myId].name = name; // optimistic update
  }

  saveEl.addEventListener('click', () => {
    sendName();
  });

  nameEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      sendName();
    }
  });

  // Socket events
  socket.on('connect', () => {
    // start ping loop on connect
    schedulePing();
  });

  socket.on('init', (payload) => {
    myId = payload.id;
    players = payload.players || {};
    foods = payload.foods || [];
    world = payload.world || null;
  });

  socket.on('player:join', ({ id, player }) => {
    players[id] = player;
  });

  socket.on('player:leave', ({ id }) => {
    delete players[id];
  });

  socket.on('state', (serverState) => {
    if (serverState.players) players = serverState.players;
    if (serverState.foods) foods = serverState.foods;
    if (serverState.world) world = serverState.world;
  });

  requestAnimationFrame(draw);

  // Ping measurement (RTT/2 every 2s)
  let pingInterval = null;
  function startPing() {
    if (pingInterval) clearInterval(pingInterval);
    const send = () => socket.emit('ping:client', performance.now());
    send(); // immediate first ping
    pingInterval = setInterval(send, 2000);
  }
  socket.on('ping:server', (clientTs) => {
    const rtt = performance.now() - clientTs;
    const ping = Math.max(0, Math.round(rtt / 2));
    if (pingEl) pingEl.textContent = `Ping: ${ping} ms`;
  });
  if (socket.connected) startPing();
  socket.on('connect', startPing);
})();
