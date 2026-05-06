// ============================================================
// カタン クライアント
// ============================================================

const PLAYER_COLORS = ['#ef4444','#3b82f6','#22c55e','#a855f7'];
const PLAYER_COLORS_DARK = ['#7f1d1d','#1e3a8a','#14532d','#581c87'];
const RES_COLORS = {
  wood:'#2d6a2d', brick:'#b84040', sheep:'#5db85d',
  wheat:'#daa520', ore:'#696969', desert:'#c8956a'
};
const RES_JP = { wood:'木材', brick:'レンガ', sheep:'羊毛', wheat:'麦', ore:'鉄鉱石' };
const TILE_TYPE_RES = {
  forest:'wood', hills:'brick', pasture:'sheep', fields:'wheat', mountains:'ore', desert:null
};
const PHASE_JP = {
  setup:'配置フェーズ(1周目)', setup2:'配置フェーズ(2周目)', main:'メインフェーズ',
  robber:'盗賊移動', discard:'資源を捨てる', steal:'略奪', roadBuilding:'街道建設(無料)',
  yearOfPlenty:'豊穣の年', monopoly:'独占', ended:'ゲーム終了'
};

const socket = io();

let state = null;      // public state
let myPrivate = null;  // private state
let myId = null;
let myPlayerIdx = 0;

// UI interaction state
let placementMode = null; // 'settlement' | 'city' | 'road' | 'robber'
let tradeGive = null, tradeReceive = null;
let yopSelected = [];
let monoSelected = null;
let discardAmount = {};

// Canvas
const canvas = document.getElementById('board-canvas');
const ctx = canvas.getContext('2d');
let hexMeta = [];    // [{cx,cy,size}] per tile
let vertexPos = {};  // vertexId -> {x,y}
let edgeMeta = [];   // [{cx,cy,angle}] per edge

// ============================================================
// Socket events
// ============================================================
socket.on('gameStart', (data) => {
  myId = data.myId;
  myPlayerIdx = data.playerIdx;
  state = data.public;
  myPrivate = data.private;
  buildLayout();
  render();
  updateSidebar();
});

socket.on('stateUpdate', (data) => {
  state = data.public;
  if (data.private) myPrivate = data.private;
  render();
  updateSidebar();
  checkModals();
});

// ============================================================
// Layout computation
// ============================================================
function buildLayout() {
  if (!state?.graphMeta) return;
  resizeCanvas();
  computeHexPositions();
  computeVertexPositions();
}

function resizeCanvas() {
  canvas.width = canvas.offsetWidth;
  canvas.height = canvas.offsetHeight;
}

window.addEventListener('resize', () => { buildLayout(); render(); });

function computeHexPositions() {
  const W = canvas.width, H = canvas.height;
  const HEX_LAYOUT = [[0,1,2],[3,4,5,6],[7,8,9,10,11],[12,13,14,15],[16,17,18]];
  const rows = HEX_LAYOUT.length;
  const maxCols = 5;

  const hexW = Math.min(W / (maxCols + 1), H / (rows * 1.2));
  const size = hexW * 0.52;

  const totalH = rows * size * Math.sqrt(3);
  const startY = (H - totalH) / 2 + size * Math.sqrt(3) / 2;

  hexMeta = [];
  HEX_LAYOUT.forEach((row, ri) => {
    const cols = row.length;
    const totalW = cols * size * 2 - size;
    const startX = (W - totalW) / 2 + size;
    row.forEach((tileId, ci) => {
      const cx = startX + ci * size * 2 - (ri % 2 === 0 ? 0 : 0);
      const cy = startY + ri * size * Math.sqrt(3);
      hexMeta[tileId] = { cx, cy, size };
    });
  });
}

function computeVertexPositions() {
  if (!state?.graphMeta) return;
  const { hexVertices } = state.graphMeta;
  vertexPos = {};
  const HEX_LAYOUT = [[0,1,2],[3,4,5,6],[7,8,9,10,11],[12,13,14,15],[16,17,18]];

  HEX_LAYOUT.forEach((row, ri) => {
    row.forEach((tileId, ci) => {
      const { cx, cy, size } = hexMeta[tileId];
      // 6 vertices of a flat-top hex
      const angles = [210, 270, 330, 30, 90, 150];
      hexVertices[tileId].forEach((vid, i) => {
        if (vertexPos[vid]) return;
        const rad = angles[i] * Math.PI / 180;
        vertexPos[vid] = {
          x: cx + size * Math.cos(rad),
          y: cy + size * Math.sin(rad)
        };
      });
    });
  });

  // Edge midpoints
  edgeMeta = state.graphMeta.edges.map(([a, b]) => {
    const pa = vertexPos[a], pb = vertexPos[b];
    if (!pa || !pb) return null;
    return {
      cx: (pa.x + pb.x) / 2,
      cy: (pa.y + pb.y) / 2,
      angle: Math.atan2(pb.y - pa.y, pb.x - pa.x)
    };
  });
}

// ============================================================
// Canvas rendering
// ============================================================
function render() {
  if (!state) return;
  if (!hexMeta.length) buildLayout();

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#1a3a5c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  drawTiles();
  drawPorts();
  drawRoads();
  drawBuildings();
  drawVertexHints();
  drawEdgeHints();
}

function hexPath(cx, cy, size) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i * 60 - 30) * Math.PI / 180;
    const x = cx + size * Math.cos(a);
    const y = cy + size * Math.sin(a);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawTiles() {
  state.tiles.forEach((tile, i) => {
    const { cx, cy, size } = hexMeta[i] || {};
    if (!cx) return;

    const res = TILE_TYPE_RES[tile.type];
    const col = RES_COLORS[res] || RES_COLORS.desert;

    hexPath(cx, cy, size);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = '#1a2a3a';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Robber
    if (tile.hasRobber) {
      ctx.fillStyle = '#000000cc';
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = `${size * 0.28}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🦹', cx, cy);
    }

    // Tile resource label
    const resName = res ? RES_JP[res] : '砂漠';
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `bold ${size * 0.18}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(resName, cx, cy - size * 0.22);

    // Number token
    if (tile.number) {
      const isRed = tile.number === 6 || tile.number === 8;
      ctx.beginPath();
      ctx.arc(cx, cy + size * 0.1, size * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = isRed ? '#fff0f0' : '#fffde7';
      ctx.fill();
      ctx.strokeStyle = isRed ? '#ef4444' : '#aaa';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = isRed ? '#c62828' : '#333';
      ctx.font = `bold ${size * 0.24}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tile.number, cx, cy + size * 0.1);

      // Probability dots
      const prob = [0,0,1,2,3,4,5,4,5,4,3,2,1][tile.number] || 0;
      for (let d = 0; d < prob; d++) {
        const dx = (d - (prob - 1) / 2) * size * 0.1;
        ctx.beginPath();
        ctx.arc(cx + dx, cy + size * 0.3, size * 0.035, 0, Math.PI * 2);
        ctx.fillStyle = isRed ? '#c62828' : '#666';
        ctx.fill();
      }
    }
  });
}

function drawPorts() {
  if (!state.ports || !state.graphMeta) return;
  state.ports.forEach(port => {
    const [va, vb] = port.verts;
    const pa = vertexPos[va], pb = vertexPos[vb];
    if (!pa || !pb) return;
    const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2;
    const label = port.resource === '3:1' ? '3:1' : RES_JP[port.resource] + '\n2:1';

    ctx.fillStyle = 'rgba(30,60,90,0.85)';
    ctx.beginPath();
    ctx.roundRect(mx - 20, my - 10, 40, 20, 4);
    ctx.fill();
    ctx.fillStyle = '#7dd3fc';
    ctx.font = 'bold 9px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(port.resource === '3:1' ? '3:1' : `${RES_JP[port.resource]} 2:1`, mx, my);
  });
}

function drawRoads() {
  Object.entries(state.roads).forEach(([eid, pid]) => {
    const em = edgeMeta[parseInt(eid)];
    if (!em) return;
    const pidxStr = state.players.findIndex(p => p.id === pid);
    ctx.save();
    ctx.translate(em.cx, em.cy);
    ctx.rotate(em.angle);
    ctx.fillStyle = pidxStr >= 0 ? PLAYER_COLORS[pidxStr] : '#aaa';
    ctx.fillRect(-18, -5, 36, 10);
    ctx.strokeStyle = '#000a';
    ctx.lineWidth = 1;
    ctx.strokeRect(-18, -5, 36, 10);
    ctx.restore();
  });
}

function drawBuildings() {
  Object.entries(state.buildings).forEach(([vid, b]) => {
    const pos = vertexPos[parseInt(vid)];
    if (!pos) return;
    const pidx = state.players.findIndex(p => p.id === b.player);
    const col = pidx >= 0 ? PLAYER_COLORS[pidx] : '#aaa';

    if (b.type === 'settlement') {
      // House shape
      ctx.fillStyle = col;
      ctx.strokeStyle = '#000a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pos.x, pos.y - 14);
      ctx.lineTo(pos.x - 9, pos.y - 4);
      ctx.lineTo(pos.x - 9, pos.y + 8);
      ctx.lineTo(pos.x + 9, pos.y + 8);
      ctx.lineTo(pos.x + 9, pos.y - 4);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
    } else {
      // City (bigger shape)
      ctx.fillStyle = col;
      ctx.strokeStyle = '#000a';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(pos.x - 4, pos.y - 16);
      ctx.lineTo(pos.x + 10, pos.y - 16);
      ctx.lineTo(pos.x + 10, pos.y - 4);
      ctx.lineTo(pos.x + 14, pos.y - 4);
      ctx.lineTo(pos.x + 14, pos.y + 8);
      ctx.lineTo(pos.x - 14, pos.y + 8);
      ctx.lineTo(pos.x - 14, pos.y - 4);
      ctx.lineTo(pos.x - 4, pos.y - 4);
      ctx.closePath();
      ctx.fill(); ctx.stroke();
    }
  });
}

function drawVertexHints() {
  if (!placementMode || !['settlement','city'].includes(placementMode)) return;
  const { numVertices } = state.graphMeta;
  const isSetup = state.phase === 'setup' || state.phase === 'setup2';

  for (let v = 0; v < numVertices; v++) {
    const pos = vertexPos[v];
    if (!pos) continue;

    let canPlace = false;
    if (placementMode === 'settlement') {
      canPlace = canBuildSettlementClient(v, isSetup);
    } else if (placementMode === 'city') {
      canPlace = canBuildCityClient(v);
    }

    if (canPlace) {
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 9, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56,189,248,0.5)';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
}

function drawEdgeHints() {
  if (placementMode !== 'road' && state?.freeRoads <= 0 && placementMode !== 'road') return;
  if (placementMode !== 'road') return;

  state.graphMeta.edges.forEach((_, eid) => {
    if (canBuildRoadClient(eid)) {
      const em = edgeMeta[eid];
      if (!em) return;
      ctx.save();
      ctx.translate(em.cx, em.cy);
      ctx.rotate(em.angle);
      ctx.fillStyle = 'rgba(56,189,248,0.4)';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.fillRect(-16, -4, 32, 8);
      ctx.strokeRect(-16, -4, 32, 8);
      ctx.restore();
    }
  });
}

// ============================================================
// Client-side validation (mirrors server logic)
// ============================================================
function canBuildSettlementClient(vid, isSetup) {
  if (state.buildings[vid]) return false;
  const neighbors = state.graphMeta.edges
    .filter(([a,b]) => a === vid || b === vid)
    .map(([a,b]) => a === vid ? b : a);
  if (neighbors.some(n => state.buildings[n])) return false;
  if (isSetup) return true;
  return state.graphMeta.edges.some((_, eid) =>
    state.roads[eid] === myId &&
    (state.graphMeta.edges[eid][0] === vid || state.graphMeta.edges[eid][1] === vid)
  );
}

function canBuildCityClient(vid) {
  const b = state.buildings[vid];
  return b && b.player === myId && b.type === 'settlement';
}

function canBuildRoadClient(eid) {
  if (state.roads[eid] !== undefined) return false;
  const [a, b] = state.graphMeta.edges[eid];
  const myRoads = Object.entries(state.roads).filter(([,p])=>p===myId).map(([i])=>parseInt(i));
  const touchA = state.buildings[a]?.player === myId || myRoads.some(rid => state.graphMeta.edges[rid].includes(a));
  const touchB = state.buildings[b]?.player === myId || myRoads.some(rid => state.graphMeta.edges[rid].includes(b));
  const blockedA = state.buildings[a] && state.buildings[a].player !== myId;
  const blockedB = state.buildings[b] && state.buildings[b].player !== myId;
  return (touchA && !blockedA) || (touchB && !blockedB);
}

// ============================================================
// Canvas click handling
// ============================================================
canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  if (placementMode === 'robber') {
    const tileIdx = pickTile(x, y);
    if (tileIdx !== null && tileIdx !== state.robberTile) {
      action('moveRobber', { tileId: tileIdx });
      placementMode = null;
    }
    return;
  }

  if (placementMode === 'settlement' || placementMode === 'city') {
    const vid = pickVertex(x, y);
    if (vid !== null) {
      const isSetup = state.phase === 'setup' || state.phase === 'setup2';
      if (placementMode === 'settlement' && canBuildSettlementClient(vid, isSetup)) {
        const act = isSetup ? 'placeSettlement' : 'buildSettlement';
        action(act, { vertexId: vid });
        if (!isSetup) placementMode = null;
        else placementMode = 'road'; // auto switch to road in setup
      } else if (placementMode === 'city' && canBuildCityClient(vid)) {
        action('buildCity', { vertexId: vid });
        placementMode = null;
      }
    }
    render();
    return;
  }

  if (placementMode === 'road') {
    const eid = pickEdge(x, y);
    if (eid !== null && canBuildRoadClient(eid)) {
      const isSetup = state.phase === 'setup' || state.phase === 'setup2';
      action(isSetup ? 'placeRoad' : 'buildRoad', { edgeId: eid });
      placementMode = null;
    }
    render();
    return;
  }
});

function pickTile(x, y) {
  let best = null, bestD = Infinity;
  hexMeta.forEach((h, i) => {
    const d = Math.hypot(x - h.cx, y - h.cy);
    if (d < h.size * 0.9 && d < bestD) { bestD = d; best = i; }
  });
  return best;
}

function pickVertex(x, y) {
  let best = null, bestD = Infinity;
  Object.entries(vertexPos).forEach(([v, pos]) => {
    const d = Math.hypot(x - pos.x, y - pos.y);
    if (d < 18 && d < bestD) { bestD = d; best = parseInt(v); }
  });
  return best;
}

function pickEdge(x, y) {
  let best = null, bestD = Infinity;
  edgeMeta.forEach((em, i) => {
    if (!em) return;
    const d = Math.hypot(x - em.cx, y - em.cy);
    if (d < 20 && d < bestD) { bestD = d; best = i; }
  });
  return best;
}

// ============================================================
// Sidebar / UI updates
// ============================================================
function updateSidebar() {
  if (!state) return;
  updateHeader();
  updatePlayerList();
  updateHand();
  updateActions();
  updateLog();
}

function updateHeader() {
  const phase = state.phase;
  document.getElementById('phase-badge').textContent = PHASE_JP[phase] || phase;
  document.getElementById('turn-badge').textContent = `ターン ${state.turn + 1}`;

  const curP = state.players[state.currentPlayer];
  const curLabel = document.getElementById('cur-player-label');
  curLabel.textContent = curP ? `${curP.name} のターン` : '';
  curLabel.style.color = curP ? PLAYER_COLORS[curP.colorIdx] : '#94a3b8';

  // Dice
  const diceEl = document.getElementById('dice-display');
  if (state.diceRoll) {
    const [d1, d2] = state.diceRoll;
    const total = d1 + d2;
    const faces = ['','⚀','⚁','⚂','⚃','⚄','⚅'];
    diceEl.textContent = `${faces[d1]} ${faces[d2]} = ${total}`;
    diceEl.style.color = total === 7 ? '#ef4444' : total === 6 || total === 8 ? '#f59e0b' : '#e8f4fd';
  } else {
    diceEl.textContent = '—';
  }

  // Winner
  if (state.phase === 'ended' && state.winner) {
    const w = state.players.find(p => p.id === state.winner);
    if (w) showToast(`🏆 ${w.name} の勝利！`, 10000);
  }
}

function updatePlayerList() {
  const isCurr = (p) => p.id === state.players[state.currentPlayer]?.id;
  const pidx = (p) => state.players.findIndex(pl => pl.id === p.id);

  document.getElementById('player-list').innerHTML = state.players.map(p => {
    const isMe = p.id === myId;
    const active = isCurr(p);
    const col = PLAYER_COLORS[p.colorIdx];
    return `<div class="player-row ${active ? 'active' : ''}" style="color:${col};background:${active ? col+'22' : 'transparent'}">
      <div class="player-dot" style="background:${col}"></div>
      <div class="player-name">${isMe ? '★ ' : ''}${p.name}${!p.connected ? ' (切断)' : ''}</div>
      <div style="font-size:.7rem;color:#64748b">${p.handCount}枚</div>
      <div class="player-vp" style="color:${col}">${p.publicVP}VP</div>
    </div>`;
  }).join('');
}

function updateHand() {
  if (!myPrivate) return;

  const RES_ORDER = ['wood','brick','sheep','wheat','ore'];
  document.getElementById('hand-display').innerHTML = RES_ORDER.map(res => `
    <div class="res-card" style="background:${RES_COLORS[res]}">
      <div class="res-count">${myPrivate.hand[res] || 0}</div>
      <div class="res-name">${RES_JP[res]}</div>
    </div>`).join('');

  const devCards = myPrivate.devCards || [];
  const DEV_JP = { knight:'騎士', roadBuilding:'道路建設', yearOfPlenty:'豊穣の年', monopoly:'独占' };
  const isMyTurn = state.players[state.currentPlayer]?.id === myId;

  document.getElementById('dev-card-list').innerHTML = devCards.length === 0
    ? '<span style="font-size:.75rem;color:#64748b">なし</span>'
    : devCards.map((c, i) => `
      <div class="dev-card ${isMyTurn ? 'playable' : ''}"
           style="background:#1e3a5f;color:#7dd3fc"
           onclick="${isMyTurn ? `playCard('${c}')` : ''}">
        ${DEV_JP[c] || c}
      </div>`).join('');

  // Total VP display
  const vpEl = document.getElementById('my-vp');
  if (vpEl) vpEl.textContent = myPrivate.totalVP + 'VP';
}

function updateActions() {
  const isMyTurn = state.players[state.currentPlayer]?.id === myId;
  const phase = state.phase;
  const isSetup = phase === 'setup' || phase === 'setup2';
  const hasDice = state.diceRoll !== null;

  const titleEl = document.getElementById('action-title');
  const btnsEl = document.getElementById('action-buttons');

  let buttons = [];

  if (phase === 'ended') {
    titleEl.textContent = 'ゲーム終了';
    btnsEl.innerHTML = '';
    return;
  }

  if (!isMyTurn && !['discard'].includes(phase)) {
    titleEl.textContent = '相手のターンを待っています...';
    btnsEl.innerHTML = '';
    return;
  }

  if (phase === 'discard') {
    titleEl.textContent = '資源を捨てる';
    const total = myPrivate ? Object.values(myPrivate.hand).reduce((a,b)=>a+b,0) : 0;
    if (total > 7) {
      btnsEl.innerHTML = `<button class="btn-red" onclick="openDiscard()">捨てる（${Math.floor(total/2)}枚）</button>`;
    } else {
      btnsEl.innerHTML = '<span style="font-size:.8rem;color:#94a3b8">待機中...</span>';
    }
    return;
  }

  if (isSetup) {
    const pending = state.pendingAction;
    titleEl.textContent = '配置フェーズ';
    if (isMyTurn) {
      if (!pending || pending.type !== 'placeRoad') {
        buttons.push({ label:'開拓地を置く', cls:'btn-green', fn:"startPlace('settlement')" });
      } else {
        buttons.push({ label:'街道を置く', cls:'btn-blue', fn:"startPlace('road')" });
      }
    }
  } else if (phase === 'robber') {
    titleEl.textContent = '盗賊を移動';
    buttons.push({ label:'盗賊を移動', cls:'btn-red', fn:"startPlace('robber')" });
  } else if (phase === 'steal') {
    titleEl.textContent = '盗む対象を選択';
    openStealModal();
    btnsEl.innerHTML = '';
    return;
  } else if (phase === 'roadBuilding') {
    titleEl.textContent = `街道を建設 (残り${state.freeRoads}本)`;
    buttons.push({ label:'街道を置く', cls:'btn-blue', fn:"startPlace('road')" });
  } else {
    // Main phase
    titleEl.textContent = 'アクション';
    if (!hasDice) {
      buttons.push({ label:'🎲 ダイスを振る', cls:'btn-amber', fn:"action('rollDice')" });
    } else {
      buttons.push({ label:'🏘 開拓地', cls:'btn-green', fn:"startPlace('settlement')" });
      buttons.push({ label:'🏙 都市', cls:'btn-blue', fn:"startPlace('city')" });
      buttons.push({ label:'🛤 街道', cls:'btn-gray', fn:"startPlace('road')" });
      buttons.push({ label:'🃏 発展カード購入', cls:'btn-purple', fn:"action('buyDevCard')" });
      buttons.push({ label:'✅ ターン終了', cls:'btn-red', fn:"action('endTurn')" });
    }
  }

  btnsEl.innerHTML = buttons.map(b =>
    `<button class="${b.cls}" onclick="${b.fn}">${b.label}</button>`
  ).join('');
}

function updateLog() {
  if (!state.log) return;
  document.getElementById('log-list').innerHTML = state.log.map(e =>
    `<div class="log-entry">${e.msg}</div>`
  ).join('');
}

// ============================================================
// Actions
// ============================================================
function action(act, data = {}) {
  socket.emit('action', { action: act, data }, (res) => {
    if (res?.error) showToast('⚠ ' + res.error);
  });
}

function startPlace(mode) {
  placementMode = mode;
  showToast(mode === 'settlement' ? '開拓地を置く頂点をクリック' :
            mode === 'city' ? '都市にする開拓地をクリック' :
            mode === 'road' ? '街道を置く辺をクリック' :
            '盗賊を移動するタイルをクリック', 3000);
  render();
}

function playCard(type) {
  if (type === 'knight') {
    action('playKnight');
  } else if (type === 'roadBuilding') {
    action('playRoadBuilding');
  } else if (type === 'yearOfPlenty') {
    openYOP();
  } else if (type === 'monopoly') {
    openMonopoly();
  }
}

// ============================================================
// Trade
// ============================================================
function openTrade() {
  tradeGive = null; tradeReceive = null;
  const RESOURCES = ['wood','brick','sheep','wheat','ore'];
  const makeGrid = (id, onSelect) => {
    document.getElementById(id).innerHTML = RESOURCES.map(r =>
      `<div class="res-select-btn" id="${id}-${r}"
            style="background:${RES_COLORS[r]};color:#fff"
            onclick="${onSelect}('${r}')">${RES_JP[r]}</div>`
    ).join('');
  };
  makeGrid('trade-give', 'selectTradeGive');
  makeGrid('trade-receive', 'selectTradeReceive');
  updateTradeInfo();
  document.getElementById('trade-modal').style.display = 'flex';
}

function selectTradeGive(r) {
  tradeGive = r;
  document.querySelectorAll('#trade-give .res-select-btn').forEach(el => el.classList.remove('selected'));
  document.getElementById(`trade-give-${r}`)?.classList.add('selected');
  updateTradeInfo();
}

function selectTradeReceive(r) {
  tradeReceive = r;
  document.querySelectorAll('#trade-receive .res-select-btn').forEach(el => el.classList.remove('selected'));
  document.getElementById(`trade-receive-${r}`)?.classList.add('selected');
  updateTradeInfo();
}

function updateTradeInfo() {
  const el = document.getElementById('trade-info');
  if (!tradeGive || !myPrivate) { el.textContent = ''; return; }

  const myVertices = Object.entries(state.buildings)
    .filter(([,b]) => b.player === myId).map(([v])=>parseInt(v));

  let rate = 4;
  state.ports.forEach(p => {
    if (p.verts.some(v => myVertices.includes(v))) {
      if (p.resource === tradeGive) rate = Math.min(rate, 2);
      if (p.resource === '3:1') rate = Math.min(rate, 3);
    }
  });

  const have = myPrivate.hand[tradeGive] || 0;
  el.textContent = `${RES_JP[tradeGive]}: ${have}枚所持 → ${rate}枚で取引可`;
  el.style.color = have >= rate ? '#4ade80' : '#f87171';
}

function executeTrade() {
  if (!tradeGive || !tradeReceive) { showToast('資源を両方選んでください'); return; }
  if (tradeGive === tradeReceive) { showToast('同じ資源は選べません'); return; }
  action('trade', { give: tradeGive, receive: tradeReceive });
  closeTrade();
}

function closeTrade() {
  document.getElementById('trade-modal').style.display = 'none';
}

// ============================================================
// Year of Plenty
// ============================================================
function openYOP() {
  yopSelected = [];
  const RESOURCES = ['wood','brick','sheep','wheat','ore'];
  document.getElementById('yop-grid').innerHTML = RESOURCES.map(r =>
    `<div class="res-select-btn" id="yop-${r}"
          style="background:${RES_COLORS[r]};color:#fff"
          onclick="selectYOP('${r}')">${RES_JP[r]}</div>`
  ).join('');
  updateYOPDisplay();
  document.getElementById('yop-modal').style.display = 'flex';
}

function selectYOP(r) {
  if (yopSelected.includes(r)) {
    yopSelected = yopSelected.filter(x => x !== r);
  } else if (yopSelected.length < 2) {
    yopSelected.push(r);
  }
  updateYOPDisplay();
}

function updateYOPDisplay() {
  const RESOURCES = ['wood','brick','sheep','wheat','ore'];
  RESOURCES.forEach(r => {
    const el = document.getElementById(`yop-${r}`);
    if (el) el.classList.toggle('selected', yopSelected.includes(r));
  });
  document.getElementById('yop-selected').textContent =
    yopSelected.length ? `選択: ${yopSelected.map(r=>RES_JP[r]).join(', ')}` : '';
}

function confirmYOP() {
  if (yopSelected.length !== 2) { showToast('2つ選んでください'); return; }
  action('playYearOfPlenty', { res1: yopSelected[0], res2: yopSelected[1] });
  document.getElementById('yop-modal').style.display = 'none';
}

// ============================================================
// Monopoly
// ============================================================
function openMonopoly() {
  monoSelected = null;
  const RESOURCES = ['wood','brick','sheep','wheat','ore'];
  document.getElementById('mono-grid').innerHTML = RESOURCES.map(r =>
    `<div class="res-select-btn" id="mono-${r}"
          style="background:${RES_COLORS[r]};color:#fff"
          onclick="selectMono('${r}')">${RES_JP[r]}</div>`
  ).join('');
  document.getElementById('mono-modal').style.display = 'flex';
}

function selectMono(r) {
  monoSelected = r;
  const RESOURCES = ['wood','brick','sheep','wheat','ore'];
  RESOURCES.forEach(res => {
    const el = document.getElementById(`mono-${res}`);
    if (el) el.classList.toggle('selected', res === r);
  });
}

function confirmMonopoly() {
  if (!monoSelected) { showToast('資源を選んでください'); return; }
  action('playMonopoly', { resource: monoSelected });
  document.getElementById('mono-modal').style.display = 'none';
}

// ============================================================
// Discard
// ============================================================
function openDiscard() {
  if (!myPrivate) return;
  const total = Object.values(myPrivate.hand).reduce((a,b)=>a+b,0);
  const need = Math.floor(total / 2);
  discardAmount = { wood:0, brick:0, sheep:0, wheat:0, ore:0 };

  document.getElementById('discard-msg').textContent = `${need}枚捨ててください（現在${total}枚）`;

  const RESOURCES = ['wood','brick','sheep','wheat','ore'];
  document.getElementById('discard-grid').innerHTML = RESOURCES.map(r => `
    <div class="discard-item">
      <div style="background:${RES_COLORS[r]};border-radius:4px;padding:2px;font-size:.7rem;color:#fff;text-align:center">${RES_JP[r]}</div>
      <div class="discard-count" id="dc-${r}">0</div>
      <div style="font-size:.65rem;color:#64748b">/ ${myPrivate.hand[r]}</div>
      <div class="discard-controls">
        <button class="btn-gray" onclick="adjustDiscard('${r}',-1)">-</button>
        <button class="btn-red" onclick="adjustDiscard('${r}',1)">+</button>
      </div>
    </div>`).join('');

  updateDiscardDisplay(need);
  document.getElementById('discard-modal').style.display = 'flex';
}

function adjustDiscard(res, delta) {
  if (!myPrivate) return;
  const total = Object.values(myPrivate.hand).reduce((a,b)=>a+b,0);
  const need = Math.floor(total / 2);
  const newVal = (discardAmount[res] || 0) + delta;
  if (newVal < 0 || newVal > (myPrivate.hand[res] || 0)) return;
  discardAmount[res] = newVal;
  updateDiscardDisplay(need);
}

function updateDiscardDisplay(need) {
  const sum = Object.values(discardAmount).reduce((a,b)=>a+b,0);
  Object.keys(discardAmount).forEach(r => {
    const el = document.getElementById(`dc-${r}`);
    if (el) el.textContent = discardAmount[r];
  });
  const remEl = document.getElementById('discard-remaining');
  if (remEl) remEl.textContent = need - sum;
  const btn = document.getElementById('discard-confirm');
  if (btn) btn.disabled = sum !== need;
}

function confirmDiscard() {
  action('discard', { resources: discardAmount });
  document.getElementById('discard-modal').style.display = 'none';
}

// ============================================================
// Steal
// ============================================================
function openStealModal() {
  if (!state.pendingAction?.victims) return;
  const victims = state.pendingAction.victims;
  document.getElementById('steal-options').innerHTML = victims.map(vid => {
    const p = state.players.find(pl => pl.id === vid);
    if (!p) return '';
    const pidx = state.players.findIndex(pl => pl.id === vid);
    return `<button class="btn-red" style="background:${PLAYER_COLORS[pidx]}"
              onclick="stealFrom('${vid}')">
              ${p.name}（${p.handCount}枚）から盗む
            </button>`;
  }).join('');
  document.getElementById('steal-modal').style.display = 'flex';
}

function stealFrom(targetId) {
  action('stealResource', { targetId });
  document.getElementById('steal-modal').style.display = 'none';
}

// ============================================================
// Modal checks on state update
// ============================================================
function checkModals() {
  if (!state) return;
  if (state.phase === 'steal' && state.players[state.currentPlayer]?.id === myId) {
    openStealModal();
  }
  if (state.phase !== 'discard') {
    document.getElementById('discard-modal').style.display = 'none';
  }
  if (state.phase !== 'steal') {
    document.getElementById('steal-modal').style.display = 'none';
  }
}

// ============================================================
// Toast
// ============================================================
let toastTimer;
function showToast(msg, duration = 2500) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

// ============================================================
// Init
// ============================================================
const roomId = new URLSearchParams(location.search).get('room');
if (!roomId) location.href = '/';

// Reconnect with stored session info (simple approach)
socket.on('connect', () => {
  // Attempt to re-join if we have a roomId
  // In a real app, we'd store playerId in sessionStorage
});

// Periodically re-render for animations
setInterval(() => { if (state) render(); }, 1000);
