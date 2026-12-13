// SVG 보드 렌더링 + 입력 처리
import {
  SIZE, NONE, reachableCells, wallOptions, pieceAt, pieceCanAct, computeRegions, edgeOf,
} from './engine.js';

const CELL = 64;
const PAD = 14;
const BOARD = PAD * 2 + CELL * SIZE;
const NS = 'http://www.w3.org/2000/svg';

const cx = (c) => PAD + c * CELL;
const cy = (r) => PAD + r * CELL;

function el(tag, attrs = {}, parent) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

/** 벽(변)의 선분 좌표 */
function edgeLine(edge) {
  if (edge.kind === 'h') {
    const y = cy(edge.r + 1);
    return { x1: cx(edge.c), y1: y, x2: cx(edge.c + 1), y2: y };
  }
  const x = cx(edge.c + 1);
  return { x1: x, y1: cy(edge.r), x2: x, y2: cy(edge.r + 1) };
}

export function createBoard(svg, { onAction, onStage }) {
  svg.setAttribute('viewBox', `0 0 ${BOARD} ${BOARD}`);
  let state = null;
  let canPlay = () => false; // (player) => 이 기기가 그 플레이어를 조작할 수 있는지
  let sel = null; // { pieceId, dest: {r,c} | null }

  function reset() {
    sel = null;
    draw();
  }

  function myTurn() {
    return state && state.phase !== 'over' && canPlay(state.turn);
  }

  function cellClick(r, c) {
    if (!myTurn()) return;
    if (state.phase === 'place') {
      if (!pieceAt(state, r, c)) onAction({ type: 'place', r, c });
      return;
    }
    const p = pieceAt(state, r, c);
    // 다른 내 말을 누르면 그 말을 선택
    if (p && p.owner === state.turn && p.id !== sel?.pieceId) {
      if (pieceCanAct(state, p.id)) sel = { pieceId: p.id, dest: null };
      draw();
      return;
    }
    if (!sel) return;
    // 이동 목적지 지정 (선택한 말 자신의 칸 = 제자리)
    const ok = reachableCells(state, sel.pieceId).some((x) => x.r === r && x.c === c)
      && wallOptions(state, r, c).length > 0;
    sel = ok ? { pieceId: sel.pieceId, dest: { r, c } } : null;
    draw();
  }

  function wallClick(dir) {
    if (!sel?.dest || !myTurn()) return;
    const action = { type: 'move', pieceId: sel.pieceId, to: sel.dest, wall: dir };
    sel = null;
    onAction(action);
  }

  function draw() {
    svg.replaceChildren();
    if (!state) return;
    onStage?.(sel ? (sel.dest ? 'wall' : 'dest') : 'piece');
    const { regions, regionOf } = computeRegions(state);
    const interactive = myTurn();

    // 판 배경
    el('rect', { x: 0, y: 0, width: BOARD, height: BOARD, rx: 18, class: 'board-bg' }, svg);

    // 칸 (영역 색칠)
    const cellsG = el('g', {}, svg);
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const reg = regions[regionOf[r][c]];
        let cls = 'cell';
        if (reg.owner === 0 || reg.owner === 1) cls += ` owned-${reg.owner}`;
        else if (reg.owner === null && regions.length > 1) cls += ' neutral';
        const rect = el('rect', {
          x: cx(c) + 2, y: cy(r) + 2, width: CELL - 4, height: CELL - 4, rx: 8, class: cls,
        }, cellsG);
        rect.addEventListener('click', () => cellClick(r, c));
      }
    }

    // 이동 가능 칸 / 배치 가능 칸
    const hlG = el('g', { class: 'hl' }, svg);
    if (interactive && state.phase === 'place') {
      for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE; c++) {
        if (!pieceAt(state, r, c)) {
          el('circle', { cx: cx(c) + CELL / 2, cy: cy(r) + CELL / 2, r: 5, class: `dot p${state.turn}` }, hlG);
        }
      }
    }
    if (interactive && sel) {
      for (const { r, c } of reachableCells(state, sel.pieceId)) {
        if (!wallOptions(state, r, c).length) continue;
        const isDest = sel.dest && sel.dest.r === r && sel.dest.c === c;
        el('rect', {
          x: cx(c) + 6, y: cy(r) + 6, width: CELL - 12, height: CELL - 12, rx: 6,
          class: `reach p${state.turn}${isDest ? ' dest' : ''}`,
        }, hlG);
      }
    }

    // 지난 수 이동 흔적
    const lm = state.lastMove;
    if (lm?.type === 'move' && (lm.from.r !== lm.to.r || lm.from.c !== lm.to.c)) {
      el('line', {
        x1: cx(lm.from.c) + CELL / 2, y1: cy(lm.from.r) + CELL / 2,
        x2: cx(lm.to.c) + CELL / 2, y2: cy(lm.to.r) + CELL / 2,
        class: `trail p${lm.player}`,
      }, svg);
    }

    // 격자 교차점
    const dotsG = el('g', { class: 'posts' }, svg);
    for (let r = 0; r <= SIZE; r++) for (let c = 0; c <= SIZE; c++) {
      el('circle', { cx: cx(c), cy: cy(r), r: 2.5 }, dotsG);
    }

    // 벽
    const wallsG = el('g', {}, svg);
    const drawWall = (edge, owner) => {
      const isLast = lm?.type === 'move' && lm.wall.kind === edge.kind && lm.wall.r === edge.r && lm.wall.c === edge.c;
      el('line', { ...edgeLine(edge), class: `wall p${owner}${isLast ? ' last' : ''}` }, wallsG);
    };
    state.hWalls.forEach((row, r) => row.forEach((o, c) => o !== NONE && drawWall({ kind: 'h', r, c }, o)));
    state.vWalls.forEach((row, r) => row.forEach((o, c) => o !== NONE && drawWall({ kind: 'v', r, c }, o)));

    // 말
    const piecesG = el('g', {}, svg);
    for (const p of state.pieces) {
      let { r, c } = p;
      const moving = interactive && sel?.dest && sel.pieceId === p.id;
      if (moving) {
        // 원래 자리는 흐리게
        el('circle', { cx: cx(c) + CELL / 2, cy: cy(r) + CELL / 2, r: CELL * 0.3, class: `piece ghost p${p.owner}` }, piecesG);
        ({ r, c } = sel.dest);
      }
      const selected = interactive && sel?.pieceId === p.id;
      const selectable = interactive && state.phase === 'play' && p.owner === state.turn && pieceCanAct(state, p.id);
      const g = el('g', {
        class: `piece-g${selected ? ' selected' : ''}${selectable ? ' selectable' : ''}`,
        transform: `translate(${cx(c) + CELL / 2} ${cy(r) + CELL / 2})`,
      }, piecesG);
      el('circle', { r: CELL * 0.3, class: `piece p${p.owner}` }, g);
      el('circle', { r: CELL * 0.12, class: 'piece-core' }, g);
      if (lm?.type === 'place' && lm.to.r === p.r && lm.to.c === p.c) {
        el('circle', { r: CELL * 0.38, class: `ring p${p.owner}` }, g);
      }
      const pr = p.r, pc = p.c;
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        if (moving) cellClick(sel.dest.r, sel.dest.c);
        else cellClick(pr, pc);
      });
    }

    // 벽 후보 (목적지 선택 후)
    if (interactive && sel?.dest) {
      const candG = el('g', {}, svg);
      for (const dir of wallOptions(state, sel.dest.r, sel.dest.c)) {
        const edge = edgeOf(sel.dest.r, sel.dest.c, dir);
        const line = edgeLine(edge);
        el('line', { ...line, class: `wall-cand p${state.turn}` }, candG);
        // 넉넉한 터치 영역
        const horiz = edge.kind === 'h';
        const hit = el('rect', {
          x: horiz ? line.x1 + 4 : line.x1 - 16,
          y: horiz ? line.y1 - 16 : line.y1 + 4,
          width: horiz ? CELL - 8 : 32,
          height: horiz ? 32 : CELL - 8,
          class: 'wall-hit',
        }, candG);
        hit.addEventListener('click', (e) => { e.stopPropagation(); wallClick(dir); });
      }
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sel) reset();
  });

  return {
    /** opts.canPlay: (player) => boolean */
    update(next, opts = {}) {
      const turnChanged = !state || next.turn !== state.turn || next.moveCount !== state.moveCount;
      state = next;
      if (opts.canPlay) canPlay = opts.canPlay;
      if (turnChanged) sel = null;
      draw();
    },
    clearSelection: reset,
    hasSelection: () => !!sel,
  };
}
