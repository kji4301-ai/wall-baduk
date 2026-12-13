// 벽바둑 게임 엔진 — DOM 없이 순수 로직만. 상태는 JSON 직렬화 가능.
export const SIZE = 7;
export const MAX_STEPS = 2;
export const NONE = -1;
export const DIRS = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -1],
  right: [0, 1],
};
export const DIR_NAMES = Object.keys(DIRS);

const FIXED = [
  { owner: 0, r: 1, c: 1 },
  { owner: 0, r: 5, c: 5 },
  { owner: 1, r: 1, c: 5 },
  { owner: 1, r: 5, c: 1 },
];

const grid = (rows, cols) => Array.from({ length: rows }, () => Array(cols).fill(NONE));

export const DEFAULT_SETTINGS = { timeLimit: 90, timeoutRule: 'auto' };
export const TIME_LIMITS = [0, 30, 60, 90, 120];
export const TIMEOUT_RULES = ['auto', 'pass', 'lose'];

export function createGame({ first = 0, settings = {} } = {}) {
  const other = 1 - first;
  const state = {
    phase: 'place',
    settings: { ...DEFAULT_SETTINGS, ...settings },
    ply: 0, // 시간 초과를 포함한 모든 진행마다 1씩 증가
    first,
    placeOrder: [first, other, other, first],
    placeIndex: 0,
    turn: first,
    pieces: FIXED.map((p, i) => ({ id: i, ...p })),
    // hWalls[r][c]: (r,c)와 (r+1,c) 사이. vWalls[r][c]: (r,c)와 (r,c+1) 사이. 값 = 설치한 플레이어 또는 NONE
    hWalls: grid(SIZE - 1, SIZE),
    vWalls: grid(SIZE, SIZE - 1),
    moveCount: 0,
    lastMove: null,
    lastPass: null,
    scores: [0, 0],
    winner: null, // 0 | 1 | 'draw'
    endReason: null, // null | 'separated' | 'stuck' | 'timeout'
  };
  return state;
}

const clone = (s) => JSON.parse(JSON.stringify(s));
const inBounds = (r, c) => r >= 0 && r < SIZE && c >= 0 && c < SIZE;

/** (r,c)에서 dir 방향 변의 벽 위치. 판 테두리면 null. */
export function edgeOf(r, c, dir) {
  switch (dir) {
    case 'up': return r === 0 ? null : { kind: 'h', r: r - 1, c };
    case 'down': return r === SIZE - 1 ? null : { kind: 'h', r, c };
    case 'left': return c === 0 ? null : { kind: 'v', r, c: c - 1 };
    case 'right': return c === SIZE - 1 ? null : { kind: 'v', r, c };
    default: throw new Error(`알 수 없는 방향: ${dir}`);
  }
}

function wallAt(state, edge) {
  return edge.kind === 'h' ? state.hWalls[edge.r][edge.c] : state.vWalls[edge.r][edge.c];
}

/** dir 방향으로 넘어갈 수 없으면 true (테두리 또는 벽) */
export function isBlocked(state, r, c, dir) {
  const e = edgeOf(r, c, dir);
  return e === null || wallAt(state, e) !== NONE;
}

export function pieceAt(state, r, c) {
  return state.pieces.find((p) => p.r === r && p.c === c) ?? null;
}

/** 말이 이동할 수 있는 칸들 (제자리 포함, 최대 2칸, 벽·말 통과 불가) */
export function reachableCells(state, pieceId) {
  const piece = state.pieces[pieceId];
  const seen = new Set([`${piece.r},${piece.c}`]);
  const out = [{ r: piece.r, c: piece.c }];
  let frontier = [{ r: piece.r, c: piece.c }];
  for (let step = 0; step < MAX_STEPS; step++) {
    const next = [];
    for (const { r, c } of frontier) {
      for (const dir of DIR_NAMES) {
        if (isBlocked(state, r, c, dir)) continue;
        const [dr, dc] = DIRS[dir];
        const nr = r + dr, nc = c + dc;
        const key = `${nr},${nc}`;
        if (seen.has(key) || pieceAt(state, nr, nc)) continue;
        seen.add(key);
        out.push({ r: nr, c: nc });
        next.push({ r: nr, c: nc });
      }
    }
    frontier = next;
  }
  return out;
}

/** 칸 (r,c)의 네 변 중 벽을 세울 수 있는 방향 */
export function wallOptions(state, r, c) {
  return DIR_NAMES.filter((d) => !isBlocked(state, r, c, d));
}

/** 이 말로 둘 수 있는 수가 있는지 */
export function pieceCanAct(state, pieceId) {
  return reachableCells(state, pieceId).some(({ r, c }) => wallOptions(state, r, c).length > 0);
}

export function playerCanAct(state, player) {
  return state.pieces.some((p) => p.owner === player && pieceCanAct(state, p.id));
}

/** 벽으로만 구분되는 영역 계산. 각 영역: { cells, owners:[...], owner: 0|1|null(빈 영역)|'mixed' } */
export function computeRegions(state) {
  const regionOf = Array.from({ length: SIZE }, () => Array(SIZE).fill(-1));
  const regions = [];
  for (let r0 = 0; r0 < SIZE; r0++) {
    for (let c0 = 0; c0 < SIZE; c0++) {
      if (regionOf[r0][c0] !== -1) continue;
      const id = regions.length;
      const cells = [];
      const owners = new Set();
      const stack = [[r0, c0]];
      regionOf[r0][c0] = id;
      while (stack.length) {
        const [r, c] = stack.pop();
        cells.push({ r, c });
        const p = pieceAt(state, r, c);
        if (p) owners.add(p.owner);
        for (const dir of DIR_NAMES) {
          if (isBlocked(state, r, c, dir)) continue;
          const [dr, dc] = DIRS[dir];
          const nr = r + dr, nc = c + dc;
          if (regionOf[nr][nc] !== -1) continue;
          regionOf[nr][nc] = id;
          stack.push([nr, nc]);
        }
      }
      const ownerList = [...owners].sort();
      regions.push({
        id,
        cells,
        owners: ownerList,
        owner: ownerList.length === 0 ? null : ownerList.length === 1 ? ownerList[0] : 'mixed',
      });
    }
  }
  return { regions, regionOf };
}

/** 확정된(한 플레이어만 있는) 영역의 칸 수 합 */
export function territoryScores(state) {
  const scores = [0, 0];
  for (const reg of computeRegions(state).regions) {
    if (reg.owner === 0 || reg.owner === 1) scores[reg.owner] += reg.cells.length;
  }
  return scores;
}

export function isSeparated(state) {
  return !computeRegions(state).regions.some((reg) => reg.owner === 'mixed');
}

function finish(state, reason, winner = null) {
  state.phase = 'over';
  state.endReason = reason;
  state.scores = territoryScores(state);
  const [a, b] = state.scores;
  state.winner = winner ?? (a === b ? 'draw' : a > b ? 0 : 1);
  state.turn = null;
}

/** 액션을 검증하고 적용한 새 상태를 반환. 불법이면 예외. player를 주면 차례 확인. */
export function applyAction(prev, action, player = null) {
  if (prev.phase === 'over') throw new Error('게임이 끝났습니다');
  if (player !== null && player !== prev.turn) throw new Error('당신의 차례가 아닙니다');
  const state = applyInner(clone(prev), action);
  state.ply = (prev.ply ?? 0) + 1;
  state.lastTimeout = null;
  return state;
}

function applyInner(state, action) {
  if (action.type === 'place') {
    if (state.phase !== 'place') throw new Error('배치 단계가 아닙니다');
    const { r, c } = action;
    if (!inBounds(r, c)) throw new Error('판 밖입니다');
    if (pieceAt(state, r, c)) throw new Error('이미 말이 있는 칸입니다');
    state.pieces.push({ id: state.pieces.length, owner: state.turn, r, c });
    state.lastMove = { type: 'place', player: state.turn, to: { r, c } };
    state.placeIndex++;
    if (state.placeIndex >= state.placeOrder.length) {
      state.phase = 'play';
      state.turn = state.first;
    } else {
      state.turn = state.placeOrder[state.placeIndex];
    }
    state.lastPass = null;
    return state;
  }

  if (action.type === 'move') {
    if (state.phase !== 'play') throw new Error('이동 단계가 아닙니다');
    const piece = state.pieces[action.pieceId];
    if (!piece) throw new Error('없는 말입니다');
    if (piece.owner !== state.turn) throw new Error('자기 말만 움직일 수 있습니다');
    const { r, c } = action.to;
    if (!reachableCells(state, piece.id).some((x) => x.r === r && x.c === c)) {
      throw new Error('그 칸으로는 이동할 수 없습니다');
    }
    const from = { r: piece.r, c: piece.c };
    piece.r = r;
    piece.c = c;
    const edge = edgeOf(r, c, action.wall);
    if (!edge || wallAt(state, edge) !== NONE) throw new Error('그 자리에는 벽을 세울 수 없습니다');
    if (edge.kind === 'h') state.hWalls[edge.r][edge.c] = state.turn;
    else state.vWalls[edge.r][edge.c] = state.turn;

    state.moveCount++;
    state.lastMove = { type: 'move', player: state.turn, pieceId: piece.id, from, to: { r, c }, wall: edge };
    state.lastPass = null;
    state.scores = territoryScores(state);

    if (isSeparated(state)) {
      finish(state, 'separated');
      return state;
    }
    const next = 1 - state.turn;
    if (playerCanAct(state, next)) {
      state.turn = next;
    } else if (playerCanAct(state, state.turn)) {
      state.lastPass = next; // 상대가 둘 곳이 없어 자동 패스
    } else {
      finish(state, 'stuck'); // 양쪽 모두 둘 수 없음
    }
    return state;
  }

  throw new Error(`알 수 없는 액션: ${action.type}`);
}

const pick = (arr, rand) => arr[Math.floor(rand() * arr.length)];

/** 현재 차례 플레이어가 둘 수 있는 수 중 하나를 무작위로 고른다 */
export function randomAction(state, rand = Math.random) {
  if (state.phase === 'place') {
    const empty = [];
    for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) if (!pieceAt(state, r, c)) empty.push({ r, c });
    const { r, c } = pick(empty, rand);
    return { type: 'place', r, c };
  }
  const pieces = state.pieces.filter((p) => p.owner === state.turn && pieceCanAct(state, p.id));
  const piece = pick(pieces, rand);
  const to = pick(reachableCells(state, piece.id).filter(({ r, c }) => wallOptions(state, r, c).length), rand);
  return { type: 'move', pieceId: piece.id, to, wall: pick(wallOptions(state, to.r, to.c), rand) };
}

/** 현재 차례 플레이어의 시간이 다 됐을 때 settings.timeoutRule에 따라 처리 */
export function applyTimeout(prev, rand = Math.random) {
  if (prev.phase === 'over') throw new Error('게임이 끝났습니다');
  const rule = prev.settings?.timeoutRule ?? DEFAULT_SETTINGS.timeoutRule;
  const player = prev.turn;
  // 배치 단계는 규칙과 상관없이 자동 배치 (말 개수를 맞추기 위해)
  if (rule === 'auto' || prev.phase === 'place') {
    const state = applyAction(prev, randomAction(prev, rand));
    state.lastTimeout = { player, rule: 'auto' };
    return state;
  }
  const state = clone(prev);
  state.ply = (prev.ply ?? 0) + 1;
  state.lastTimeout = { player, rule };
  state.lastPass = null;
  if (rule === 'pass') {
    state.lastMove = { type: 'timeout', player };
    state.turn = 1 - player;
  } else if (rule === 'lose') {
    finish(state, 'timeout', 1 - player);
  } else {
    throw new Error(`알 수 없는 시간 초과 규칙: ${rule}`);
  }
  return state;
}
