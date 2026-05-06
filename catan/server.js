const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
// ゲーム定数
// ============================================================
const RESOURCES = ['wood', 'brick', 'sheep', 'wheat', 'ore'];
const RES_JP = { wood: '木材', brick: 'レンガ', sheep: '羊毛', wheat: '麦', ore: '鉄鉱石' };

const TILE_TYPES = [
  ...Array(4).fill('forest'),
  ...Array(3).fill('hills'),
  ...Array(4).fill('pasture'),
  ...Array(4).fill('fields'),
  ...Array(3).fill('mountains'),
  'desert'
];
const TILE_RES = { forest: 'wood', hills: 'brick', pasture: 'sheep', fields: 'wheat', mountains: 'ore', desert: null };
const NUMBERS = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];

// ヘックスグリッド: 3-4-5-4-3 行
const HEX_LAYOUT = [
  [0,1,2],
  [3,4,5,6],
  [7,8,9,10,11],
  [12,13,14,15],
  [16,17,18]
];

// 頂点(vertex)のヘックス隣接マップ (hex_id -> vertex_ids)
// カタン標準54頂点、72辺
// 簡略化: 各ヘックスは6頂点を持つ。頂点IDは0〜53
// ヘックスi の頂点(上から時計回り): topLeft, top, topRight, bottomRight, bottom, bottomLeft
function buildGraph() {
  // 各行のヘックス、列オフセットを考慮してグラフを構築
  // 頂点座標 (col, row) の正規化グリッドで管理
  // row: 0-5の半整数グリッド (0=最上部)
  // col: 0-12の半整数グリッド

  const hexVertices = []; // hexVertices[i] = [v0, v1, v2, v3, v4, v5] top-left→時計回り
  const vertexMap = {};   // "r,c" -> vertexId
  let nextVId = 0;

  function vid(r, c) {
    const key = `${r},${c}`;
    if (!(key in vertexMap)) vertexMap[key] = nextVId++;
    return vertexMap[key];
  }

  // ヘックス行ごとのグリッド列オフセット
  const rowOffsets = [2, 1, 0, 1, 2]; // hex columns start offset (in half-units)
  let tileIdx = 0;

  HEX_LAYOUT.forEach((row, ri) => {
    row.forEach((_, ci) => {
      // ヘックスの左上角の (半グリッド)座標
      const hrow = ri * 2;
      const hcol = rowOffsets[ri] * 2 + ci * 4;

      // 6頂点 (clockwise from top-left)
      // top-left, top, top-right, bottom-right, bottom, bottom-left
      const v = [
        vid(hrow,   hcol),
        vid(hrow,   hcol+2),
        vid(hrow+1, hcol+3),
        vid(hrow+2, hcol+2),
        vid(hrow+2, hcol),
        vid(hrow+1, hcol-1)
      ];
      hexVertices.push(v);
      tileIdx++;
    });
  });

  // 辺: 隣接する頂点ペア
  const edgeSet = new Set();
  const edges = [];
  const edgeMap = {}; // "v1-v2" -> edgeId

  hexVertices.forEach(verts => {
    for (let i = 0; i < 6; i++) {
      const a = verts[i], b = verts[(i + 1) % 6];
      const key = `${Math.min(a,b)}-${Math.max(a,b)}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edgeMap[key] = edges.length;
        edges.push([a, b]);
      }
    }
  });

  // 頂点の隣接頂点
  const vertexNeighbors = {};
  edges.forEach(([a, b]) => {
    if (!vertexNeighbors[a]) vertexNeighbors[a] = [];
    if (!vertexNeighbors[b]) vertexNeighbors[b] = [];
    vertexNeighbors[a].push(b);
    vertexNeighbors[b].push(a);
  });

  // 頂点のヘックス隣接
  const vertexHexes = {};
  hexVertices.forEach((verts, hi) => {
    verts.forEach(v => {
      if (!vertexHexes[v]) vertexHexes[v] = [];
      vertexHexes[v].push(hi);
    });
  });

  const numVertices = nextVId;

  return { hexVertices, edges, edgeMap, vertexNeighbors, vertexHexes, numVertices };
}

// 港の定義 (vertex pair -> resource or '3:1')
const PORT_DEFS = [
  { verts: [0, 1], resource: '3:1' },
  { verts: [2, 3], resource: 'ore' },
  { verts: [4, 5], resource: '3:1' },
  { verts: [7, 12], resource: 'wheat' },
  { verts: [24, 29], resource: '3:1' },
  { verts: [34, 38], resource: 'sheep' },
  { verts: [43, 47], resource: '3:1' },
  { verts: [50, 51], resource: 'brick' },
  { verts: [52, 53], resource: 'wood' },
];

// 発展カードデッキ
const DEV_DECK = [
  ...Array(14).fill('knight'),
  ...Array(5).fill('vp'),
  ...Array(2).fill('roadBuilding'),
  ...Array(2).fill('yearOfPlenty'),
  ...Array(2).fill('monopoly'),
];

// ============================================================
// ゲーム状態管理
// ============================================================
let rooms = {}; // roomId -> gameState

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function createGame(playerCount) {
  const graph = buildGraph();
  const tileTypes = shuffle(TILE_TYPES);
  const numbers = shuffle(NUMBERS);

  let numIdx = 0;
  const tiles = tileTypes.map((type, i) => ({
    id: i,
    type,
    resource: TILE_RES[type],
    number: type === 'desert' ? null : numbers[numIdx++],
    hasRobber: type === 'desert'
  }));

  const devDeck = shuffle([...DEV_DECK]);

  const robberTile = tiles.findIndex(t => t.type === 'desert');

  return {
    graph,
    tiles,
    devDeck,
    robberTile,
    players: [],
    phase: 'setup',    // setup | setup2 | main | robber | discard | steal | roadBuilding | yearOfPlenty | monopoly | ended
    turn: 0,
    currentPlayer: 0,
    diceRoll: null,
    setupTurn: 0,      // 0〜(playerCount*2-1)
    buildings: {},     // vertexId -> { player, type: 'settlement'|'city' }
    roads: {},         // edgeId -> player
    ports: PORT_DEFS,
    largestArmy: null, // playerId
    longestRoad: null, // playerId
    longestRoadLength: 4,
    largestArmyCount: 2,
    freeRoads: 0,      // for road building card
    pendingAction: null,
    log: []
  };
}

function createPlayer(id, name, colorIdx) {
  return {
    id,
    name,
    colorIdx,
    hand: { wood: 0, brick: 0, sheep: 0, wheat: 0, ore: 0 },
    devCards: [],
    playedDevThisTurn: false,
    knights: 0,
    vp: 0,           // hidden VP from dev cards
    settlements: 5,
    cities: 4,
    roads: 15,
    connected: true
  };
}

// ============================================================
// ゲームロジック
// ============================================================

function computeVP(state, player) {
  let vp = 0;
  // 建設物
  Object.values(state.buildings).forEach(b => {
    if (b.player === player.id) {
      vp += b.type === 'settlement' ? 1 : 2;
    }
  });
  // 発展VP
  vp += player.vp;
  // 特殊ボーナス
  if (state.largestArmy === player.id) vp += 2;
  if (state.longestRoad === player.id) vp += 2;
  return vp;
}

function getPublicVP(state, player) {
  // 相手から見えるVP (発展VPは非公開)
  let vp = 0;
  Object.values(state.buildings).forEach(b => {
    if (b.player === player.id) vp += b.type === 'settlement' ? 1 : 2;
  });
  if (state.largestArmy === player.id) vp += 2;
  if (state.longestRoad === player.id) vp += 2;
  return vp;
}

function giveResources(state, diceNum) {
  const gained = {};
  state.players.forEach(p => { gained[p.id] = {}; });

  state.tiles.forEach((tile, tileIdx) => {
    if (tile.number !== diceNum || tile.hasRobber || !tile.resource) return;
    state.graph.hexVertices[tileIdx].forEach(vid => {
      const b = state.buildings[vid];
      if (!b) return;
      const amount = b.type === 'settlement' ? 1 : 2;
      gained[b.player][tile.resource] = (gained[b.player][tile.resource] || 0) + amount;
    });
  });

  state.players.forEach(p => {
    Object.entries(gained[p.id]).forEach(([res, amt]) => {
      p.hand[res] += amt;
    });
  });

  return gained;
}

function calcRoadLength(state, playerId) {
  // BFS/DFS で最長道路を計算
  const myRoads = Object.entries(state.roads)
    .filter(([, pid]) => pid === playerId)
    .map(([eid]) => parseInt(eid));

  if (myRoads.length === 0) return 0;

  const { edges, vertexNeighbors } = state.graph;

  // Build adjacency of road endpoints
  const roadAdj = {}; // vertexId -> [vertexId] (only via player's roads)
  myRoads.forEach(eid => {
    const [a, b] = edges[eid];
    if (!roadAdj[a]) roadAdj[a] = [];
    if (!roadAdj[b]) roadAdj[b] = [];
    // Check if opponent's settlement blocks
    const bldgA = state.buildings[a];
    const bldgB = state.buildings[b];
    if (!bldgA || bldgA.player === playerId) roadAdj[a].push(b);
    if (!bldgB || bldgB.player === playerId) roadAdj[b].push(a);
  });

  // DFS from each vertex, track used edges
  let maxLen = 0;

  function dfs(v, usedEdges, len) {
    maxLen = Math.max(maxLen, len);
    const neighbors = roadAdj[v] || [];
    neighbors.forEach(nb => {
      const key = `${Math.min(v,nb)}-${Math.max(v,nb)}`;
      if (!usedEdges.has(key)) {
        usedEdges.add(key);
        dfs(nb, usedEdges, len + 1);
        usedEdges.delete(key);
      }
    });
  }

  Object.keys(roadAdj).forEach(v => dfs(parseInt(v), new Set(), 0));

  return maxLen;
}

function checkLongestRoad(state) {
  let maxLen = state.longestRoadLength;
  let winner = state.longestRoad;

  state.players.forEach(p => {
    const len = calcRoadLength(state, p.id);
    if (len > maxLen) {
      maxLen = len;
      winner = p.id;
    }
  });

  state.longestRoad = winner;
  state.longestRoadLength = maxLen;
}

function checkLargestArmy(state) {
  let maxKnights = state.largestArmyCount;
  let winner = state.largestArmy;

  state.players.forEach(p => {
    if (p.knights > maxKnights) {
      maxKnights = p.knights;
      winner = p.id;
    }
  });

  state.largestArmy = winner;
  state.largestArmyCount = maxKnights;
}

function checkVictory(state) {
  for (const p of state.players) {
    if (computeVP(state, p) >= 10) {
      state.phase = 'ended';
      state.winner = p.id;
      return p.id;
    }
  }
  return null;
}

function canBuildSettlement(state, pid, vid, isSetup) {
  const { vertexNeighbors } = state.graph;
  if (state.buildings[vid]) return false;
  // 距離ルール: 隣接頂点に建物がないこと
  if ((vertexNeighbors[vid] || []).some(n => state.buildings[n])) return false;
  if (isSetup) return true;
  // 道路接続チェック
  const { edges, edgeMap } = state.graph;
  return Object.entries(state.roads).some(([eid, rp]) => {
    if (rp !== pid) return false;
    const [a, b] = edges[parseInt(eid)];
    return a === vid || b === vid;
  });
}

function canBuildRoad(state, pid, eid) {
  if (state.roads[eid] !== undefined) return false;
  const [a, b] = state.graph.edges[eid];
  // 自分の建物か道路に接続
  const touchA = (state.buildings[a]?.player === pid) || 
    Object.entries(state.roads).some(([rid, rp]) => rp === pid && state.graph.edges[parseInt(rid)].includes(a));
  const touchB = (state.buildings[b]?.player === pid) ||
    Object.entries(state.roads).some(([rid, rp]) => rp === pid && state.graph.edges[parseInt(rid)].includes(b));

  // 相手の建物でブロックされていないか
  const blockedA = state.buildings[a] && state.buildings[a].player !== pid;
  const blockedB = state.buildings[b] && state.buildings[b].player !== pid;

  return (touchA && !blockedA) || (touchB && !blockedB);
}

function addLog(state, msg) {
  state.log.unshift({ t: Date.now(), msg });
  if (state.log.length > 50) state.log.pop();
}

// ============================================================
// ゲームのパブリックState (全員に送る)
// ============================================================
function publicState(state) {
  return {
    phase: state.phase,
    turn: state.turn,
    currentPlayer: state.currentPlayer,
    diceRoll: state.diceRoll,
    setupTurn: state.setupTurn,
    tiles: state.tiles,
    buildings: state.buildings,
    roads: state.roads,
    robberTile: state.robberTile,
    largestArmy: state.largestArmy,
    longestRoad: state.longestRoad,
    longestRoadLength: state.longestRoadLength,
    largestArmyCount: state.largestArmyCount,
    freeRoads: state.freeRoads,
    pendingAction: state.pendingAction,
    winner: state.winner,
    log: state.log.slice(0, 20),
    players: state.players.map(p => ({
      id: p.id,
      name: p.name,
      colorIdx: p.colorIdx,
      handCount: Object.values(p.hand).reduce((a, b) => a + b, 0),
      devCardCount: p.devCards.length,
      knights: p.knights,
      settlements: p.settlements,
      cities: p.cities,
      roads: p.roads,
      connected: p.connected,
      publicVP: getPublicVP(state, p),
    })),
    devDeckCount: state.devDeck.length,
    ports: state.ports,
    graphMeta: {
      numVertices: state.graph.numVertices,
      hexVertices: state.graph.hexVertices,
      edges: state.graph.edges,
    }
  };
}

// プライベートState (本人にのみ送る)
function privateState(state, playerId) {
  const p = state.players.find(p => p.id === playerId);
  if (!p) return null;
  return {
    hand: p.hand,
    devCards: p.devCards,
    totalVP: computeVP(state, p)
  };
}

// ============================================================
// Socket.io イベントハンドラ
// ============================================================
io.on('connection', (socket) => {
  console.log('接続:', socket.id);

  // ロビー: ルーム作成
  socket.on('createRoom', ({ name }, cb) => {
    const roomId = Math.random().toString(36).slice(2, 7).toUpperCase();
    rooms[roomId] = {
      state: null,
      players: [{ socketId: socket.id, name, ready: false }],
      started: false
    };
    socket.join(roomId);
    socket.roomId = roomId;
    socket.playerName = name;
    cb({ roomId, playerIdx: 0 });
    console.log(`ルーム作成: ${roomId}`);
  });

  // ロビー: ルーム参加
  socket.on('joinRoom', ({ roomId, name }, cb) => {
    const room = rooms[roomId];
    if (!room) return cb({ error: 'ルームが見つかりません' });
    if (room.started) return cb({ error: 'ゲームは既に始まっています' });
    if (room.players.length >= 4) return cb({ error: '満員です（最大4人）' });

    const playerIdx = room.players.length;
    room.players.push({ socketId: socket.id, name, ready: false });
    socket.join(roomId);
    socket.roomId = roomId;
    socket.playerName = name;
    cb({ roomId, playerIdx });

    io.to(roomId).emit('lobbyUpdate', {
      players: room.players.map(p => ({ name: p.name, ready: p.ready }))
    });
  });

  socket.on('setReady', ({ ready }) => {
    const room = rooms[socket.roomId];
    if (!room) return;
    const p = room.players.find(p => p.socketId === socket.id);
    if (p) p.ready = ready;
    io.to(socket.roomId).emit('lobbyUpdate', {
      players: room.players.map(p => ({ name: p.name, ready: p.ready }))
    });
  });

  // ゲーム開始 (ホストのみ)
  socket.on('startGame', (cb) => {
    const room = rooms[socket.roomId];
    if (!room) return cb?.({ error: 'no room' });
    if (room.players[0].socketId !== socket.id) return cb?.({ error: 'ホストのみ開始できます' });
    if (room.players.length < 2) return cb?.({ error: '2人以上必要です' });

    room.started = true;
    room.state = createGame(room.players.length);

    room.players.forEach((rp, i) => {
      const p = createPlayer(rp.socketId, rp.name, i);
      room.state.players.push(p);
    });

    addLog(room.state, 'ゲーム開始！配置フェーズ');

    // 各プレイヤーに初期State送信
    room.players.forEach(rp => {
      io.to(rp.socketId).emit('gameStart', {
        public: publicState(room.state),
        private: privateState(room.state, rp.socketId),
        myId: rp.socketId,
        playerIdx: room.players.indexOf(rp)
      });
    });
  });

  // ゲームアクション共通ハンドラ
  function handleAction(action, data, cb) {
    const room = rooms[socket.roomId];
    if (!room || !room.state) return cb?.({ error: 'no game' });
    const state = room.state;
    const pid = socket.id;
    const myIdx = state.players.findIndex(p => p.id === pid);
    const me = state.players[myIdx];
    if (!me) return cb?.({ error: 'not in game' });

    let err = null;

    try {
      err = processAction(state, pid, action, data);
    } catch (e) {
      console.error(e);
      err = e.message;
    }

    if (err) return cb?.({ error: err });

    // 全員にState送信
    room.players.forEach(rp => {
      io.to(rp.socketId).emit('stateUpdate', {
        public: publicState(state),
        private: privateState(state, rp.socketId),
      });
    });

    cb?.({ ok: true });
  }

  socket.on('action', ({ action, data }, cb) => handleAction(action, data, cb));

  socket.on('disconnect', () => {
    const room = rooms[socket.roomId];
    if (!room) return;
    const p = room.state?.players.find(p => p.id === socket.id);
    if (p) {
      p.connected = false;
      addLog(room.state, `${p.name} が切断されました`);
      io.to(socket.roomId).emit('stateUpdate', {
        public: publicState(room.state),
        private: null
      });
    }
  });
});

// ============================================================
// アクション処理
// ============================================================
function processAction(state, pid, action, data) {
  const curPid = state.players[state.currentPlayer].id;
  const me = state.players.find(p => p.id === pid);
  if (!me) return 'プレイヤーが見つかりません';

  // セットアップフェーズ
  if (state.phase === 'setup' || state.phase === 'setup2') {
    return processSetup(state, pid, action, data);
  }

  // 以降は自分のターンのみ
  if (pid !== curPid && action !== 'chat') return '自分のターンではありません';

  switch (action) {
    case 'rollDice':      return actionRollDice(state, me);
    case 'buildSettlement': return actionBuildSettlement(state, me, data.vertexId);
    case 'buildCity':     return actionBuildCity(state, me, data.vertexId);
    case 'buildRoad':     return actionBuildRoad(state, me, data.edgeId);
    case 'buyDevCard':    return actionBuyDevCard(state, me);
    case 'playKnight':    return actionPlayKnight(state, me);
    case 'playRoadBuilding': return actionPlayRoadBuilding(state, me);
    case 'playYearOfPlenty': return actionPlayYearOfPlenty(state, me, data.res1, data.res2);
    case 'playMonopoly':  return actionPlayMonopoly(state, me, data.resource);
    case 'trade':         return actionTrade(state, me, data.give, data.receive);
    case 'moveRobber':    return actionMoveRobber(state, me, data.tileId);
    case 'stealResource': return actionStealResource(state, me, data.targetId);
    case 'discard':       return actionDiscard(state, me, data.resources);
    case 'endTurn':       return actionEndTurn(state, me);
    default: return `不明なアクション: ${action}`;
  }
}

// --- セットアップ ---
function processSetup(state, pid, action, data) {
  const totalPlayers = state.players.length;
  // setupTurn: 0〜(totalPlayers-1) = 1周目, totalPlayers〜(2*totalPlayers-1) = 2周目（逆順）
  const isFirst = state.setupTurn < totalPlayers;
  const playerIdx = isFirst
    ? state.setupTurn
    : (2 * totalPlayers - 1 - state.setupTurn);
  const curPid = state.players[playerIdx].id;

  if (pid !== curPid) return '自分のターンではありません';
  const me = state.players[playerIdx];

  if (action === 'placeSettlement') {
    const vid = data.vertexId;
    if (!canBuildSettlement(state, pid, vid, true)) return '配置できません';
    state.buildings[vid] = { player: pid, type: 'settlement' };
    me.settlements--;
    state.pendingAction = { type: 'placeRoad', setupVid: vid };
    addLog(state, `${me.name} が開拓地を配置`);
    return null;
  }

  if (action === 'placeRoad') {
    if (!state.pendingAction || state.pendingAction.type !== 'placeRoad') return '先に開拓地を配置してください';
    const eid = data.edgeId;
    if (!canBuildRoad(state, pid, eid)) return '配置できません';
    state.roads[eid] = pid;
    me.roads--;

    // 2周目の開拓地: 初期資源を付与
    if (!isFirst) {
      const setupVid = state.pendingAction.setupVid;
      state.graph.hexVertices.forEach((verts, hi) => {
        if (verts.includes(setupVid) && state.tiles[hi].resource) {
          me.hand[state.tiles[hi].resource]++;
        }
      });
      addLog(state, `${me.name} が街道を配置（初期資源獲得）`);
    } else {
      addLog(state, `${me.name} が街道を配置`);
    }

    state.pendingAction = null;
    state.setupTurn++;

    if (state.setupTurn >= 2 * totalPlayers) {
      state.phase = 'main';
      state.currentPlayer = 0;
      addLog(state, '配置フェーズ終了！メインゲーム開始');
    } else {
      const isFirst2 = state.setupTurn < totalPlayers;
      const nextIdx = isFirst2
        ? state.setupTurn
        : (2 * totalPlayers - 1 - state.setupTurn);
      state.currentPlayer = nextIdx;
    }
    return null;
  }

  return '不明なセットアップアクション';
}

// --- ダイス ---
function actionRollDice(state, me) {
  if (state.diceRoll !== null) return '既にダイスを振りました';
  const d1 = Math.ceil(Math.random() * 6);
  const d2 = Math.ceil(Math.random() * 6);
  state.diceRoll = [d1, d2];
  const total = d1 + d2;
  addLog(state, `${me.name} がダイスを振った: ${d1}+${d2}=${total}`);

  if (total === 7) {
    // 手札7枚超は捨て
    const toDiscard = state.players.filter(p => Object.values(p.hand).reduce((a,b)=>a+b,0) > 7);
    if (toDiscard.length > 0) {
      state.phase = 'discard';
      state.pendingAction = {
        type: 'discard',
        playersToDiscard: toDiscard.map(p => p.id),
        discarded: {}
      };
    } else {
      state.phase = 'robber';
    }
  } else {
    const gained = giveResources(state, total);
    const summary = Object.entries(gained)
      .filter(([, g]) => Object.values(g).some(v => v > 0))
      .map(([pid, g]) => {
        const pname = state.players.find(p => p.id === pid)?.name;
        const resStr = Object.entries(g).map(([r, v]) => `${RES_JP[r]}×${v}`).join(', ');
        return `${pname}: ${resStr}`;
      }).join(' / ');
    if (summary) addLog(state, `資源獲得: ${summary}`);
  }
  return null;
}

// --- 開拓地 ---
function actionBuildSettlement(state, me, vid) {
  if (state.diceRoll === null) return 'ダイスを先に振ってください';
  const cost = { wood:1, brick:1, sheep:1, wheat:1 };
  if (!hasCost(me.hand, cost)) return '資源が足りません（木材1, レンガ1, 羊毛1, 麦1）';
  if (me.settlements <= 0) return '開拓地のコマがありません';
  if (!canBuildSettlement(state, me.id, vid, false)) return 'ここには建設できません';
  payCost(me.hand, cost);
  state.buildings[vid] = { player: me.id, type: 'settlement' };
  me.settlements--;
  checkLongestRoad(state);
  addLog(state, `${me.name} が開拓地を建設`);
  checkVictory(state);
  return null;
}

// --- 都市 ---
function actionBuildCity(state, me, vid) {
  if (state.diceRoll === null) return 'ダイスを先に振ってください';
  const cost = { wheat:2, ore:3 };
  if (!hasCost(me.hand, cost)) return '資源が足りません（麦2, 鉄鉱石3）';
  if (me.cities <= 0) return '都市のコマがありません';
  const b = state.buildings[vid];
  if (!b || b.player !== me.id || b.type !== 'settlement') return 'ここには自分の開拓地がありません';
  payCost(me.hand, cost);
  state.buildings[vid] = { player: me.id, type: 'city' };
  me.cities--;
  me.settlements++;
  addLog(state, `${me.name} が都市を建設`);
  checkVictory(state);
  return null;
}

// --- 街道 ---
function actionBuildRoad(state, me, eid) {
  const isFree = state.freeRoads > 0;
  if (!isFree && state.diceRoll === null) return 'ダイスを先に振ってください';
  if (!isFree) {
    const cost = { wood:1, brick:1 };
    if (!hasCost(me.hand, cost)) return '資源が足りません（木材1, レンガ1）';
    payCost(me.hand, cost);
  }
  if (me.roads <= 0) return '街道のコマがありません';
  if (!canBuildRoad(state, me.id, eid)) return 'ここには建設できません';
  state.roads[eid] = me.id;
  me.roads--;
  if (state.freeRoads > 0) {
    state.freeRoads--;
    if (state.freeRoads === 0) state.phase = 'main';
  }
  checkLongestRoad(state);
  addLog(state, `${me.name} が街道を建設`);
  checkVictory(state);
  return null;
}

// --- 発展カード購入 ---
function actionBuyDevCard(state, me) {
  if (state.diceRoll === null) return 'ダイスを先に振ってください';
  if (state.devDeck.length === 0) return '発展カードがありません';
  const cost = { sheep:1, wheat:1, ore:1 };
  if (!hasCost(me.hand, cost)) return '資源が足りません（羊毛1, 麦1, 鉄鉱石1）';
  payCost(me.hand, cost);
  const card = state.devDeck.pop();
  if (card === 'vp') {
    me.vp++;
    addLog(state, `${me.name} が発展カードを購入（VP）`);
  } else {
    me.devCards.push(card);
    addLog(state, `${me.name} が発展カードを購入`);
  }
  checkVictory(state);
  return null;
}

// --- 騎士カード ---
function actionPlayKnight(state, me) {
  if (!playDevCard(me, 'knight')) return '騎士カードを持っていません';
  me.knights++;
  checkLargestArmy(state);
  state.phase = 'robber';
  state.pendingAction = { type: 'robber', fromCard: true };
  addLog(state, `${me.name} が騎士カードを使用`);
  checkVictory(state);
  return null;
}

// --- 道路建設カード ---
function actionPlayRoadBuilding(state, me) {
  if (!playDevCard(me, 'roadBuilding')) return '道路建設カードを持っていません';
  state.freeRoads = 2;
  state.phase = 'roadBuilding';
  addLog(state, `${me.name} が道路建設カードを使用（街道2本無料）`);
  return null;
}

// --- 豊穣の年カード ---
function actionPlayYearOfPlenty(state, me, res1, res2) {
  if (!playDevCard(me, 'yearOfPlenty')) return '豊穣の年カードを持っていません';
  if (!RESOURCES.includes(res1) || !RESOURCES.includes(res2)) return '無効な資源';
  me.hand[res1]++;
  me.hand[res2]++;
  addLog(state, `${me.name} が豊穣の年カード使用: ${RES_JP[res1]}, ${RES_JP[res2]}`);
  return null;
}

// --- 独占カード ---
function actionPlayMonopoly(state, me, resource) {
  if (!playDevCard(me, 'monopoly')) return '独占カードを持っていません';
  if (!RESOURCES.includes(resource)) return '無効な資源';
  let total = 0;
  state.players.forEach(p => {
    if (p.id !== me.id) {
      total += p.hand[resource];
      me.hand[resource] += p.hand[resource];
      p.hand[resource] = 0;
    }
  });
  addLog(state, `${me.name} が独占カード使用（${RES_JP[resource]}）: ${total}枚獲得`);
  return null;
}

// --- 取引 ---
function actionTrade(state, me, give, receive) {
  if (state.diceRoll === null) return 'ダイスを先に振ってください';
  if (!RESOURCES.includes(give) || !RESOURCES.includes(receive)) return '無効な資源';

  // 港レートを確認
  const myVertices = Object.entries(state.buildings)
    .filter(([, b]) => b.player === me.id)
    .map(([vid]) => parseInt(vid));

  let rate = 4;
  state.ports.forEach(port => {
    if (port.verts.some(v => myVertices.includes(v))) {
      if (port.resource === give) rate = Math.min(rate, 2);
      if (port.resource === '3:1') rate = Math.min(rate, 3);
    }
  });

  if (me.hand[give] < rate) return `${RES_JP[give]}が${rate}枚必要です（現在${me.hand[give]}枚）`;
  me.hand[give] -= rate;
  me.hand[receive]++;
  addLog(state, `${me.name} が取引: ${RES_JP[give]}×${rate} → ${RES_JP[receive]}×1`);
  return null;
}

// --- 盗賊移動 ---
function actionMoveRobber(state, me, tileId) {
  if (state.phase !== 'robber') return '盗賊を動かすタイミングではありません';
  if (tileId === state.robberTile) return '別のタイルに移動させてください';
  state.tiles[state.robberTile].hasRobber = false;
  state.robberTile = tileId;
  state.tiles[tileId].hasRobber = true;

  // 隣接プレイヤーから盗む
  const victims = new Set();
  state.graph.hexVertices[tileId].forEach(vid => {
    const b = state.buildings[vid];
    if (b && b.player !== me.id) {
      const victim = state.players.find(p => p.id === b.player);
      if (victim && Object.values(victim.hand).reduce((a,b)=>a+b,0) > 0) {
        victims.add(b.player);
      }
    }
  });

  if (victims.size === 0) {
    state.phase = state.pendingAction?.fromCard ? 'main' : 'main';
    state.pendingAction = null;
    addLog(state, `${me.name} が盗賊を移動（盗む相手なし）`);
  } else if (victims.size === 1) {
    const targetId = [...victims][0];
    actionStealResource(state, me, targetId);
    state.phase = 'main';
    state.pendingAction = null;
  } else {
    state.phase = 'steal';
    state.pendingAction = { type: 'steal', victims: [...victims] };
    addLog(state, `${me.name} が盗賊を移動（誰から盗む？）`);
  }
  return null;
}

// --- 盗む ---
function actionStealResource(state, me, targetId) {
  const target = state.players.find(p => p.id === targetId);
  if (!target) return '対象プレイヤーが見つかりません';
  const available = Object.entries(target.hand).filter(([, v]) => v > 0).map(([r]) => r);
  if (available.length === 0) return '盗む資源がありません';
  const res = available[Math.floor(Math.random() * available.length)];
  target.hand[res]--;
  me.hand[res]++;
  state.phase = 'main';
  state.pendingAction = null;
  addLog(state, `${me.name} が ${target.name} から ${RES_JP[res]} を盗んだ`);
  return null;
}

// --- 捨てる ---
function actionDiscard(state, me, resources) {
  if (state.phase !== 'discard') return '捨てるタイミングではありません';
  const pending = state.pendingAction;
  if (!pending.playersToDiscard.includes(me.id)) return 'あなたは捨てる必要がありません';
  if (pending.discarded[me.id]) return '既に捨て済みです';

  const total = Object.values(me.hand).reduce((a,b)=>a+b,0);
  const discardCount = Math.floor(total / 2);
  const sum = Object.values(resources).reduce((a,b)=>a+b,0);
  if (sum !== discardCount) return `${discardCount}枚捨てる必要があります`;

  for (const [res, amt] of Object.entries(resources)) {
    if ((me.hand[res] || 0) < amt) return `${RES_JP[res]}が足りません`;
    me.hand[res] -= amt;
  }
  pending.discarded[me.id] = true;
  addLog(state, `${me.name} が${discardCount}枚捨てた`);

  const remaining = pending.playersToDiscard.filter(pid => !pending.discarded[pid]);
  if (remaining.length === 0) {
    state.phase = 'robber';
    state.pendingAction = null;
  }
  return null;
}

// --- ターン終了 ---
function actionEndTurn(state, me) {
  if (state.diceRoll === null) return 'ダイスを先に振ってください';
  if (state.phase === 'robber' || state.phase === 'steal' || state.phase === 'discard') return 'アクションを完了してください';

  state.diceRoll = null;
  me.playedDevThisTurn = false;
  state.currentPlayer = (state.currentPlayer + 1) % state.players.length;
  state.turn++;
  state.phase = 'main';
  state.pendingAction = null;
  addLog(state, `${me.name} のターン終了 → ${state.players[state.currentPlayer].name} のターン`);
  return null;
}

// --- ユーティリティ ---
function hasCost(hand, cost) {
  return Object.entries(cost).every(([r, amt]) => (hand[r] || 0) >= amt);
}
function payCost(hand, cost) {
  Object.entries(cost).forEach(([r, amt]) => { hand[r] -= amt; });
}
function playDevCard(me, type) {
  if (me.playedDevThisTurn) return false;
  const idx = me.devCards.indexOf(type);
  if (idx === -1) return false;
  me.devCards.splice(idx, 1);
  me.playedDevThisTurn = true;
  return true;
}

// ============================================================
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n🏝  カタンサーバー起動: http://localhost:${PORT}`);
  console.log(`ngrokで公開する場合: npx ngrok http ${PORT}\n`);
});
