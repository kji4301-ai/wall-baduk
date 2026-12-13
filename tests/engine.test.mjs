import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, applyAction, reachableCells, wallOptions, computeRegions,
  territoryScores, isSeparated, NONE, SIZE,
} from '../js/engine.js';

const has = (cells, r, c) => cells.some((x) => x.r === r && x.c === c);

function placed() {
  let s = createGame();
  // 배치 순서: 빨강, 파랑, 파랑, 빨강
  s = applyAction(s, { type: 'place', r: 3, c: 3 });
  s = applyAction(s, { type: 'place', r: 0, c: 6 });
  s = applyAction(s, { type: 'place', r: 6, c: 0 });
  s = applyAction(s, { type: 'place', r: 6, c: 6 });
  return s;
}

test('배치 순서는 빨강→파랑→파랑→빨강, 이후 빨강 선공', () => {
  let s = createGame();
  assert.equal(s.turn, 0);
  s = applyAction(s, { type: 'place', r: 3, c: 3 });
  assert.equal(s.turn, 1);
  s = applyAction(s, { type: 'place', r: 0, c: 6 });
  assert.equal(s.turn, 1);
  s = applyAction(s, { type: 'place', r: 6, c: 0 });
  assert.equal(s.turn, 0);
  s = applyAction(s, { type: 'place', r: 6, c: 6 });
  assert.equal(s.phase, 'play');
  assert.equal(s.turn, 0);
  assert.equal(s.pieces.length, 8);
  assert.deepEqual(s.pieces.filter((p) => p.owner === 0).length, 4);
});

test('재대결 시 선공이 바뀐다', () => {
  const s = createGame({ first: 1 });
  assert.deepEqual(s.placeOrder, [1, 0, 0, 1]);
  assert.equal(s.turn, 1);
});

test('말이 있는 칸에는 배치 불가, 차례 확인', () => {
  const s = createGame();
  assert.throws(() => applyAction(s, { type: 'place', r: 1, c: 1 }));
  assert.throws(() => applyAction(s, { type: 'place', r: 3, c: 3 }, 1));
});

test('이동 범위: 0~2칸, 대각선 불가', () => {
  const s = placed();
  const cells = reachableCells(s, 0); // 빨강 (1,1)
  assert.ok(has(cells, 1, 1)); // 제자리
  assert.ok(has(cells, 3, 1));
  assert.ok(has(cells, 2, 2)); // ㄱ자 2칸
  assert.ok(!has(cells, 4, 1)); // 3칸
  assert.ok(!has(cells, 3, 3)); // 4칸 거리
});

test('말은 다른 말을 통과하지 못한다', () => {
  let s = placed();
  // 파랑 (5,1) 위로 막기: 빨강 (3,1)로 옮겨 둠 → 파랑은 (4,1)까지만
  s = applyAction(s, { type: 'move', pieceId: 0, to: { r: 3, c: 1 }, wall: 'up' });
  const cells = reachableCells(s, 3);
  assert.ok(has(cells, 4, 1));
  assert.ok(!has(cells, 3, 1));
  assert.ok(!has(cells, 2, 1));
});

test('벽은 통과 불가, 같은 자리 중복 설치 불가', () => {
  let s = placed();
  s = applyAction(s, { type: 'move', pieceId: 0, to: { r: 1, c: 1 }, wall: 'down' });
  assert.equal(s.hWalls[1][1], 0);
  assert.ok(!has(reachableCells(s, 0), 2, 1));
  assert.ok(!wallOptions(s, 1, 1).includes('down'));
  // 파랑 차례: 같은 벽 다시 세우기 불가
  assert.equal(s.turn, 1);
  assert.throws(() => applyAction(s, { type: 'move', pieceId: 2, to: { r: 2, c: 1 }, wall: 'up' }));
});

test('테두리 쪽에는 벽을 세울 수 없다', () => {
  const s = placed();
  assert.deepEqual(wallOptions(s, 0, 0).sort(), ['down', 'right']);
  assert.throws(() => applyAction(s, { type: 'move', pieceId: 0, to: { r: 0, c: 1 }, wall: 'up' }));
});

test('상대 말은 움직일 수 없다', () => {
  const s = placed();
  assert.throws(() => applyAction(s, { type: 'move', pieceId: 2, to: { r: 1, c: 5 }, wall: 'down' }));
});

test('처음엔 판 전체가 하나의 섞인 영역', () => {
  const s = placed();
  const { regions } = computeRegions(s);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].owner, 'mixed');
  assert.ok(!isSeparated(s));
});

// 임의 벽 배치용 헬퍼: 세로선 col 오른쪽 전체를 막는다
function wallColumn(s, col, owner = 0) {
  for (let r = 0; r < SIZE; r++) s.vWalls[r][col] = owner;
}

test('영역이 완전히 분리되면 종료하고 칸 수로 점수 계산', () => {
  let s = createGame();
  // 빨강은 왼쪽 3열, 파랑은 오른쪽 4열에만 있도록 직접 구성
  s.phase = 'play';
  s.placeIndex = 4;
  s.pieces = [
    { id: 0, owner: 0, r: 0, c: 0 }, { id: 1, owner: 0, r: 1, c: 0 },
    { id: 2, owner: 0, r: 2, c: 0 }, { id: 3, owner: 0, r: 3, c: 0 },
    { id: 4, owner: 1, r: 0, c: 6 }, { id: 5, owner: 1, r: 1, c: 6 },
    { id: 6, owner: 1, r: 2, c: 6 }, { id: 7, owner: 1, r: 3, c: 6 },
  ];
  s.turn = 0;
  // 열 2와 3 사이에 마지막 한 칸(6행)만 남기고 벽
  wallColumn(s, 2);
  s.vWalls[6][2] = NONE;
  s.pieces[3] = { id: 3, owner: 0, r: 6, c: 1 };
  assert.ok(!isSeparated(s));
  // 빨강 말이 (6,2)로 가서 마지막 틈을 막음
  s = applyAction(s, { type: 'move', pieceId: 3, to: { r: 6, c: 2 }, wall: 'right' });
  assert.equal(s.phase, 'over');
  assert.deepEqual(s.scores, [21, 28]);
  assert.equal(s.winner, 1);
});

test('빈 영역은 누구의 점수도 아니다', () => {
  const s = createGame();
  s.pieces = [{ id: 0, owner: 0, r: 0, c: 0 }, { id: 1, owner: 1, r: 6, c: 6 }];
  // (0,0) 칸만 고립
  s.vWalls[0][0] = 0;
  s.hWalls[0][0] = 0;
  // (3,3) 칸 고립 (빈 영역)
  s.hWalls[2][3] = 0; s.hWalls[3][3] = 0; s.vWalls[3][2] = 0; s.vWalls[3][3] = 0;
  assert.deepEqual(territoryScores(s), [1, 47]);
});


test('무작위 대국 200판이 모두 정상 종료된다', async () => {
  const { pieceCanAct } = await import('../js/engine.js');
  let seed = 42;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let g = 0; g < 200; g++) {
    let s = createGame({ first: g % 2 });
    while (s.phase === 'place') {
      let r, c;
      do { r = rand(SIZE); c = rand(SIZE); } while (s.pieces.some((p) => p.r === r && p.c === c));
      s = applyAction(s, { type: 'place', r, c });
    }
    let guard = 0;
    while (s.phase === 'play') {
      assert.ok(guard++ < 200, '종료되지 않음');
      const mine = s.pieces.filter((p) => p.owner === s.turn && pieceCanAct(s, p.id));
      const piece = mine[rand(mine.length)];
      const opts = reachableCells(s, piece.id).filter(({ r, c }) => wallOptions(s, r, c).length);
      const to = opts[rand(opts.length)];
      const walls = wallOptions(s, to.r, to.c);
      s = applyAction(s, { type: 'move', pieceId: piece.id, to, wall: walls[rand(walls.length)] }, s.turn);
    }
    assert.equal(s.phase, 'over');
    assert.ok(s.scores[0] + s.scores[1] <= SIZE * SIZE);
  }
});

// ---- 제한시간 ----
import { applyTimeout, randomAction, DEFAULT_SETTINGS } from '../js/engine.js';

const countWalls = (s) => [...s.hWalls.flat(), ...s.vWalls.flat()].filter((x) => x !== NONE).length;
function placedWith(settings) {
  let s = createGame({ settings });
  for (const [r, c] of [[3, 3], [0, 6], [6, 0], [6, 6]]) s = applyAction(s, { type: 'place', r, c });
  return s;
}

test('기본 설정은 90초, 자동 착수', () => {
  assert.deepEqual(createGame().settings, DEFAULT_SETTINGS);
  assert.deepEqual(DEFAULT_SETTINGS, { timeLimit: 90, timeoutRule: 'auto' });
});

test('ply는 모든 진행마다 증가', () => {
  const s = placedWith({});
  assert.equal(s.ply, 4);
  assert.equal(applyTimeout(s).ply, 5);
});

test('시간 초과 — 자동 착수: 벽이 하나 늘고 차례가 넘어간다', () => {
  const s = placedWith({ timeoutRule: 'auto' });
  const t = applyTimeout(s);
  assert.equal(countWalls(t), 1);
  assert.equal(t.turn, 1);
  assert.deepEqual(t.lastTimeout, { player: 0, rule: 'auto' });
  // 다음 정상 수에서는 시간 초과 표시가 지워진다
  const n = applyAction(t, randomAction(t));
  assert.equal(n.lastTimeout, null);
});

test('시간 초과 — 차례 넘김: 벽 없이 차례만 바뀐다', () => {
  const s = placedWith({ timeoutRule: 'pass' });
  const t = applyTimeout(s);
  assert.equal(countWalls(t), 0);
  assert.equal(t.turn, 1);
  assert.equal(t.phase, 'play');
});

test('시간 초과 — 시간패: 상대가 즉시 승리', () => {
  const s = placedWith({ timeoutRule: 'lose' });
  const t = applyTimeout(s);
  assert.equal(t.phase, 'over');
  assert.equal(t.winner, 1);
  assert.equal(t.endReason, 'timeout');
});

test('배치 단계에서는 규칙과 상관없이 자동 배치', () => {
  for (const rule of ['pass', 'lose']) {
    const s = createGame({ settings: { timeoutRule: rule } });
    const t = applyTimeout(s);
    assert.equal(t.pieces.length, 5);
    assert.equal(t.phase, 'place');
    assert.equal(t.turn, 1);
  }
});

test('재대결에도 설정이 유지된다(createGame에 settings 전달)', () => {
  const s = createGame({ first: 1, settings: { timeLimit: 30, timeoutRule: 'lose' } });
  assert.deepEqual(s.settings, { timeLimit: 30, timeoutRule: 'lose' });
});
