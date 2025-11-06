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
  const scoreEl = document.getElementById('score');

  let myId = null;
  let players = {}; // id -> player
  let foods = [];
  let world = null; // { width, height, padding }

  const keys = { up: false, down: false, left: false, right: false };

  // Load sprite images
  const sprites = {
    front: [],
    back: [],
    side: [],
  };
  let spritesLoaded = false;
  let spriteLoadCount = 0;
  const totalSprites = 12; // 4 frames × 3 directions

  // Load all sprite images
  for (let i = 1; i <= 4; i++) {
    ['front', 'back', 'side'].forEach((dir) => {
      const img = new Image();
      img.onload = () => {
        spriteLoadCount++;
        if (spriteLoadCount === totalSprites) {
          spritesLoaded = true;
        }
      };
      img.src = `/assets/${dir}${i}.png`;
      sprites[dir].push(img);
    });
  }

  // Load food item images
  const foodItems = [];
  let foodItemsLoaded = false;
  let foodItemLoadCount = 0;
  for (let i = 1; i <= 3; i++) {
    const img = new Image();
    img.onload = () => {
      foodItemLoadCount++;
      if (foodItemLoadCount === 3) {
        foodItemsLoaded = true;
      }
    };
    img.src = `/assets/item${i}.png`;
    foodItems.push(img);
  }

  // Animation frame tracking per player
  const playerAnimationFrames = {};

  function sendInput() {
    socket.emit('input', keys);
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Camera centered on my player
    const me = players[myId];
    // Update score display
    if (scoreEl && me) {
      const displayScore = Math.floor(me.score || 0);
      scoreEl.textContent = displayScore;
    } else if (scoreEl) {
      scoreEl.textContent = '0';
    }
    let camX = me ? me.x - canvas.width / 2 : 0;
    let camY = me ? me.y - canvas.height / 2 : 0;
    if (world && me) {
      const r = 30; // Fixed size - no growth
      const minX = world.padding + r - canvas.width / 2;
      const maxX = world.width - world.padding - r - canvas.width / 2;
      const minY = world.padding + r - canvas.height / 2;
      const maxY = world.height - world.padding - r - canvas.height / 2;
      camX = Math.max(minX, Math.min(maxX, camX));
      camY = Math.max(minY, Math.min(maxY, camY));
    }

    // grid in world space (tile size 40)
    ctx.strokeStyle = '#1a2035';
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
      ctx.strokeStyle = '#4a5578';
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

      // Get itemType from food, ensure it's between 1-3
      let itemType = parseInt(f.itemType);
      if (isNaN(itemType) || itemType < 1 || itemType > 3) {
        // If itemType is missing or invalid, assign one based on food id
        itemType = (f.id % 3) + 1; // Use id to ensure consistency (results in 1, 2, or 3)
      }

      // Map itemType (1, 2, 3) to array index (0, 1, 2)
      const itemIndex = itemType - 1;

      // Ensure itemIndex is valid
      if (itemIndex < 0 || itemIndex >= foodItems.length) {
        // Fallback to circle if index is invalid
        ctx.beginPath();
        ctx.fillStyle = '#66ff66';
        ctx.arc(sx, sy, 6, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      const itemImage = foodItems[itemIndex];

      if (
        foodItemsLoaded &&
        itemImage &&
        itemImage.complete &&
        itemImage.naturalWidth > 0
      ) {
        const size = 20; // Food item size (bigger)
        // Apply white glow effect
        ctx.save();
        ctx.shadowBlur = 8;
        ctx.shadowColor = '#ffffff';
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        ctx.drawImage(itemImage, sx - size / 2, sy - size / 2, size, size);
        ctx.restore();
      } else {
        // Fallback to circle while images load with glow
        ctx.save();
        ctx.shadowBlur = 8;
        ctx.shadowColor = '#ffffff';
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 0;
        ctx.beginPath();
        ctx.fillStyle = '#66ff66';
        ctx.arc(sx, sy, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    const currentTime = performance.now();

    for (const id of ids) {
      const p = players[id];
      const r = 30; // Fixed size - no growth
      const sx = p.x - camX;
      const sy = p.y - camY;

      // Determine if player is moving (check if direction is set)
      const dirX = p.dirX || 0;
      const dirY = p.dirY || 0;
      const isMoving = Math.abs(dirX) > 0.01 || Math.abs(dirY) > 0.01;

      // Update animation frame for this player
      if (!playerAnimationFrames[id]) {
        playerAnimationFrames[id] = { frame: 0, lastUpdate: currentTime };
      }

      if (isMoving) {
        // Update animation frame every 150ms
        if (currentTime - playerAnimationFrames[id].lastUpdate > 150) {
          playerAnimationFrames[id].frame =
            (playerAnimationFrames[id].frame + 1) % 4;
          playerAnimationFrames[id].lastUpdate = currentTime;
        }
      } else {
        // Reset to first frame when not moving
        playerAnimationFrames[id].frame = 0;
        playerAnimationFrames[id].lastUpdate = currentTime;
      }

      // Determine facing direction based on dirX and dirY
      let spriteSet = 'front';
      let flipHorizontal = false;

      // Determine which sprite set to use based on dominant direction
      if (Math.abs(dirY) > Math.abs(dirX)) {
        // Vertical movement dominates
        spriteSet = dirY > 0 ? 'front' : 'back';
      } else if (Math.abs(dirX) > 0) {
        // Horizontal movement - use side sprites
        spriteSet = 'side';
        // Flip horizontally for right movement (assuming side sprites face left by default)
        flipHorizontal = dirX > 0;
      }

      // Get current animation frame
      const frame = playerAnimationFrames[id].frame;
      const sprite = sprites[spriteSet][frame];

      // Draw sprite if loaded, otherwise fallback to circle
      if (spritesLoaded && sprite && sprite.complete) {
        const size = r * 2.2; // Slightly bigger sprite for better visibility
        ctx.save();
        ctx.translate(sx, sy);
        if (flipHorizontal) {
          ctx.scale(-1, 1); // Flip horizontally for right movement
        }
        ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
        ctx.restore();
      } else {
        // Fallback to circle while sprites load
        ctx.beginPath();
        ctx.fillStyle = p.color || '#fff';
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw player name
      ctx.fillStyle = '#d8d8e6';
      ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.textAlign = 'center';
      const displayScore = Math.floor(p.score || 0);
      ctx.fillText(`${p.name || id} (${displayScore})`, sx, sy - r - 8);
    }

    // Minimap: full-world when finite, else relative radius
    mctx.clearRect(0, 0, mini.width, mini.height);
    mctx.fillStyle = '#151a2f';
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
        mctx.strokeStyle = '#4a5578';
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
        mctx.strokeStyle = '#4a5578';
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
    startPing();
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
