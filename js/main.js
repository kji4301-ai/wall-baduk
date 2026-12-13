import { createGame, applyAction, territoryScores } from './engine.js';
import { createBoard } from './render.js';
import { hostRoom, joinRoom, randomCode, normalizeCode } from './net.js';

const $ = (id) => document.getElementById(id);
const NAMES = ['빨강', '파랑'];

// ---- 앱 상태 ----
let mode = null;      // 'local' | 'host' | 'guest'
let me = null;        // 온라인에서 내 색 (0 | 1)
let state = null;
let net = null;
let roomCode = null;
let stage = 'piece';
let connected = false;
let toastTimer = null;

const board = createBoard($('board'), {
  onAction: handleLocalAction,
  onStage: (s) => { stage = s; renderStatus(); },
});

// ---- 화면 전환 ----
function show(screen) {
  $('lobby').hidden = screen !== 'lobby';
  $('game').hidden = screen !== 'game';
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function setUrl(params) {
  const url = new URL(location.href);
  url.search = new URLSearchParams(params).toString();
  history.replaceState(null, '', url);
}

const inviteLink = () => {
  const url = new URL(location.href);
  url.search = `?room=${roomCode}`;
  return url.toString();
};

// ---- 게임 진행 ----
function canPlay(player) {
  if (!state || state.phase === 'over') return false;
  if (mode === 'local') return true;
  if (mode === 'host') return player === me && connected;
  return player === me && connected;
}

function setState(next) {
  state = next;
  if (mode === 'host') localStorage.setItem(`wallbaduk-host-${roomCode}`, JSON.stringify(state));
  board.update(state, { canPlay });
  renderStatus();
}

function handleLocalAction(action) {
  if (mode === 'guest') {
    net.send({ t: 'action', action });
    return;
  }
  try {
    const next = applyAction(state, action, mode === 'host' ? me : null);
    setState(next);
    if (mode === 'host') net.send({ t: 'state', state: next });
    if (next.lastPass !== null && next.lastPass !== undefined) toast(`${NAMES[next.lastPass]}은(는) 둘 곳이 없어 차례를 넘깁니다`);
  } catch (e) {
    toast(e.message);
    board.update(state, { canPlay });
  }
}

function rematch() {
  if (mode === 'guest') {
    net.send({ t: 'rematch' });
    return;
  }
  const first = state ? 1 - state.first : 0;
  setState(createGame({ first }));
  if (mode === 'host') net.send({ t: 'state', state });
}

// ---- 상태 표시 ----
function renderStatus() {
  if (!state) return;
  const scores = state.phase === 'over' ? state.scores : territoryScores(state);
  for (const p of [0, 1]) {
    const chip = $(`chip-${p}`);
    chip.classList.toggle('active', state.turn === p);
    $(`score-${p}`).textContent = scores[p];
    let label = NAMES[p];
    if (mode !== 'local') label += p === me ? ' (나)' : ' (상대)';
    $(`name-${p}`).textContent = label;
  }

  const status = $('status');
  status.className = 'status';
  let text;
  if (state.phase === 'over') {
    const [a, b] = state.scores;
    if (state.winner === 'draw') text = `무승부! ${a} : ${b}`;
    else {
      const w = NAMES[state.winner];
      const mine = mode !== 'local' ? (state.winner === me ? ' — 이겼습니다 🎉' : ' — 졌습니다') : '';
      text = `${w} 승리! ${a} : ${b}${mine}`;
      status.classList.add(`p${state.winner}`);
    }
  } else if (mode !== 'local' && !connected) {
    text = mode === 'host' ? '상대를 기다리는 중… 아래 초대 링크를 보내세요' : '방에 연결하는 중…';
  } else {
    const who = NAMES[state.turn];
    status.classList.add(`p${state.turn}`);
    const mine = canPlay(state.turn);
    if (!mine) {
      text = `${who}(상대) 차례입니다`;
    } else if (state.phase === 'place') {
      const left = state.placeOrder.slice(state.placeIndex).filter((x) => x === state.turn).length;
      text = `${who} — 말을 놓을 빈 칸을 고르세요 (${left}개 남음)`;
    } else if (stage === 'piece') {
      text = `${who} — 움직일 말을 고르세요`;
    } else if (stage === 'dest') {
      text = `${who} — 이동할 칸을 고르세요 (제자리도 가능)`;
    } else {
      text = `${who} — 벽을 세울 변을 고르세요`;
    }
  }
  status.textContent = text;

  $('rematch').hidden = state.phase !== 'over';
  $('room-bar').hidden = mode === 'local';
  if (mode !== 'local') {
    $('room-code').textContent = roomCode;
    const conn = $('conn');
    conn.textContent = connected ? '연결됨' : mode === 'host' ? '대기 중' : '연결 중';
    conn.className = `conn ${connected ? 'on' : 'off'}`;
    $('copy-link').hidden = mode !== 'host';
  }
}

// ---- 모드 시작 ----
function startLocal() {
  leave(false);
  mode = 'local';
  me = null;
  connected = true;
  show('game');
  setState(createGame());
}

function startHost(code = randomCode(), saved = null) {
  leave(false);
  mode = 'host';
  me = 0;
  roomCode = code;
  connected = false;
  setUrl({ host: code });
  show('game');
  setState(saved ?? createGame());
  try {
    net = hostRoom(code, {
      onReady: () => renderStatus(),
      onGuest: () => {
        connected = true;
        net.send({ t: 'state', state });
        toast('상대가 들어왔습니다');
        board.update(state, { canPlay });
        renderStatus();
      },
      onGuestLeft: () => {
        connected = false;
        toast('상대의 연결이 끊어졌습니다');
        board.update(state, { canPlay });
        renderStatus();
      },
      onMessage: (msg) => {
        if (msg?.t === 'action') {
          try {
            setState(applyAction(state, msg.action, 1));
            net.send({ t: 'state', state });
          } catch (e) {
            net.send({ t: 'error', msg: e.message, state });
          }
        } else if (msg?.t === 'rematch' && state.phase === 'over') {
          rematch();
        }
      },
      onError: (err) => toast(`연결 오류: ${err.message ?? err.type}`),
    });
  } catch (e) {
    toast(e.message);
  }
}

function startGuest(code) {
  leave(false);
  mode = 'guest';
  me = 1;
  roomCode = code;
  connected = false;
  state = null;
  setUrl({ room: code });
  show('game');
  $('status').textContent = '방에 연결하는 중…';
  $('room-bar').hidden = false;
  $('room-code').textContent = code;
  $('copy-link').hidden = true;
  try {
    net = joinRoom(code, {
      onOpen: () => {
        connected = true;
        toast('방에 연결되었습니다');
        if (state) { board.update(state, { canPlay }); renderStatus(); }
      },
      onClose: () => {
        connected = false;
        toast('연결이 끊어졌습니다. 다시 연결하는 중…');
        if (state) { board.update(state, { canPlay }); renderStatus(); }
      },
      onMessage: (msg) => {
        if (msg?.t === 'state') setState(msg.state);
        else if (msg?.t === 'error') { toast(msg.msg); if (msg.state) setState(msg.state); }
      },
      onError: (err) => toast(err.message ?? `연결 오류: ${err.type}`),
    });
  } catch (e) {
    toast(e.message);
  }
}

function leave(goLobby = true) {
  if (mode === 'host' && roomCode && goLobby) localStorage.removeItem(`wallbaduk-host-${roomCode}`);
  net?.destroy();
  net = null;
  mode = null;
  state = null;
  connected = false;
  if (goLobby) {
    setUrl({});
    show('lobby');
  }
}

// ---- 이벤트 ----
$('btn-local').addEventListener('click', startLocal);
$('btn-host').addEventListener('click', () => startHost());
$('join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = normalizeCode($('join-code').value);
  if (code.length < 4) { toast('방 코드를 입력하세요'); return; }
  startGuest(code);
});
$('rematch').addEventListener('click', rematch);
$('leave').addEventListener('click', () => {
  if (state && state.phase !== 'over' && !confirm('게임에서 나갈까요?')) return;
  leave(true);
});
$('copy-link').addEventListener('click', async () => {
  const link = inviteLink();
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ title: '벽바둑 한 판 할래요?', url: link });
    } else {
      await navigator.clipboard.writeText(link);
      toast('초대 링크를 복사했습니다');
    }
  } catch {
    prompt('이 링크를 상대에게 보내세요', link);
  }
});
$('rules-btn').addEventListener('click', () => $('rules').showModal());
$('rules-btn-lobby').addEventListener('click', () => $('rules').showModal());

// ---- 시작: URL로 바로 들어온 경우 ----
const params = new URLSearchParams(location.search);
if (params.get('room')) {
  startGuest(normalizeCode(params.get('room')));
} else if (params.get('host')) {
  const code = normalizeCode(params.get('host'));
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(`wallbaduk-host-${code}`)); } catch { /* 무시 */ }
  startHost(code, saved);
} else {
  show('lobby');
}
