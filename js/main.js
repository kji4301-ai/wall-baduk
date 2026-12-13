import { createGame, applyAction, applyTimeout, territoryScores, DEFAULT_SETTINGS, TIME_LIMITS, TIMEOUT_RULES } from './engine.js';
import { createBoard } from './render.js';
import { hostRoom, joinRoom, randomCode, normalizeCode } from './net.js';

const $ = (id) => document.getElementById(id);
const NAMES = ['빨강', '파랑'];
const RULE_NAMES = { auto: '자동 착수', pass: '차례 넘김', lose: '시간패' };
const TIMEOUT_MSG = { auto: '자동으로 두었습니다', pass: '차례를 넘깁니다', lose: '시간패입니다' };
const SLOW_CONNECT_MS = 15000;

// ---- 앱 상태 ----
let mode = null;      // 'local' | 'host' | 'guest'
let me = null;        // 온라인에서 내 색 (0 | 1)
let state = null;
let net = null;
let roomCode = null;
let stage = 'piece';
let connected = false;
let toastTimer = null;
let deadline = null;   // 이 기기 시계 기준 마감 시각(ms). null이면 멈춤
let timerPly = null;   // deadline을 잡은 차례(ply)
let joinStartedAt = null;

// ---- 로비 설정 ----
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem('wallbaduk-settings'));
    if (TIME_LIMITS.includes(s?.timeLimit) && TIMEOUT_RULES.includes(s?.timeoutRule)) return s;
  } catch { /* 무시 */ }
  return { ...DEFAULT_SETTINGS };
}
let settings = loadSettings();

function renderSettings() {
  for (const [id, key] of [['opt-time', 'timeLimit'], ['opt-rule', 'timeoutRule']]) {
    for (const b of $(id).querySelectorAll('button')) {
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(b.dataset.v === String(settings[key])));
    }
  }
  $('rule-setting').classList.toggle('disabled', settings.timeLimit === 0);
}
for (const [id, key, parse] of [['opt-time', 'timeLimit', Number], ['opt-rule', 'timeoutRule', String]]) {
  $(id).addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    settings = { ...settings, [key]: parse(b.dataset.v) };
    localStorage.setItem('wallbaduk-settings', JSON.stringify(settings));
    renderSettings();
  });
}
renderSettings();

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
  const prev = state;
  state = next;
  syncTimer();
  if (next.lastTimeout && next.ply !== prev?.ply) {
    toast(`${NAMES[next.lastTimeout.player]} 시간 초과 — ${TIMEOUT_MSG[next.lastTimeout.rule]}`);
  }
  if (mode === 'host') localStorage.setItem(`wallbaduk-host-${roomCode}`, JSON.stringify(state));
  board.update(state, { canPlay });
  renderStatus();
}

// ---- 제한시간 ----
const timeLimitMs = () => (state?.settings?.timeLimit ?? 0) * 1000;
const timerAuthority = () => mode === 'local' || mode === 'host';

/** 방장·한 기기 모드: 차례가 바뀌면 마감 시각을 새로 잡는다. 손님은 방장이 보낸 값을 쓴다. */
function syncTimer() {
  if (!timerAuthority()) return;
  if (!state || state.phase === 'over' || !timeLimitMs() || (mode === 'host' && !connected)) {
    deadline = null;
    return;
  }
  if (deadline === null || timerPly !== state.ply) {
    deadline = Date.now() + timeLimitMs();
    timerPly = state.ply;
  }
}

function broadcast() {
  net?.send({ t: 'state', state, remainingMs: deadline === null ? null : Math.max(0, deadline - Date.now()) });
}

function renderTimer() {
  const box = $('timer');
  const limit = timeLimitMs();
  box.hidden = !state || !limit || state.phase === 'over';
  if (box.hidden) return;
  const paused = deadline === null || (mode !== 'local' && !connected);
  const remain = deadline === null ? limit : Math.max(0, deadline - Date.now());
  $('timer-text').textContent = `${Math.ceil(remain / 1000)}초`;
  $('timer-fill').style.width = `${(remain / limit) * 100}%`;
  box.className = `timer p${state.turn}${paused ? ' paused' : ''}${!paused && remain <= 10000 ? ' warn' : ''}`;
}

function tick() {
  if (timerAuthority() && deadline !== null && state && state.phase !== 'over' && Date.now() >= deadline) {
    deadline = null;
    setState(applyTimeout(state));
    if (mode === 'host') broadcast();
  }
  renderTimer();
  if (mode === 'guest' && !connected && joinStartedAt) {
    $('status').className = 'status';
    $('status').textContent = Date.now() - joinStartedAt > SLOW_CONNECT_MS
      ? '연결이 오래 걸리고 있어요. 두 기기를 같은 Wi‑Fi에 연결해 보세요'
      : '방에 연결하는 중…';
  }
}
setInterval(tick, 200);

function handleLocalAction(action) {
  if (mode === 'guest') {
    net.send({ t: 'action', action });
    return;
  }
  try {
    const next = applyAction(state, action, mode === 'host' ? me : null);
    setState(next);
    if (mode === 'host') broadcast();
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
  setState(createGame({ first, settings: state?.settings ?? settings }));
  if (mode === 'host') broadcast();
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
      text = state.endReason === 'timeout'
        ? `${w} 승리! (${NAMES[1 - state.winner]} 시간패)${mine}`
        : `${w} 승리! ${a} : ${b}${mine}`;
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

  const st = state.settings ?? DEFAULT_SETTINGS;
  $('settings-summary').textContent = st.timeLimit
    ? `제한시간 ${st.timeLimit}초 · 시간 초과 시 ${RULE_NAMES[st.timeoutRule]}`
    : '제한시간 없음';
  renderTimer();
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
  setState(createGame({ settings }));
}

function startHost(code = randomCode(), saved = null) {
  leave(false);
  mode = 'host';
  me = 0;
  roomCode = code;
  connected = false;
  setUrl({ host: code });
  show('game');
  setState(saved ?? createGame({ settings }));
  try {
    net = hostRoom(code, {
      onReady: () => renderStatus(),
      onGuest: () => {
        connected = true;
        syncTimer();
        broadcast();
        toast('상대가 들어왔습니다');
        board.update(state, { canPlay });
        renderStatus();
      },
      onGuestLeft: () => {
        connected = false;
        syncTimer();
        toast('상대의 연결이 끊어졌습니다');
        board.update(state, { canPlay });
        renderStatus();
      },
      onMessage: (msg) => {
        if (msg?.t === 'action') {
          try {
            setState(applyAction(state, msg.action, 1));
            broadcast();
          } catch (e) {
            net.send({ t: 'error', msg: e.message, state, remainingMs: deadline === null ? null : Math.max(0, deadline - Date.now()) });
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
  deadline = null;
  joinStartedAt = Date.now();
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
        deadline = null;
        joinStartedAt = Date.now();
        toast('연결이 끊어졌습니다. 다시 연결하는 중…');
        if (state) { board.update(state, { canPlay }); renderStatus(); }
      },
      onMessage: (msg) => {
        if (msg?.t === 'state' || (msg?.t === 'error' && msg.state)) {
          deadline = msg.remainingMs == null ? null : Date.now() + msg.remainingMs;
          setState(msg.state);
        }
        if (msg?.t === 'error') toast(msg.msg);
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
  deadline = null;
  timerPly = null;
  joinStartedAt = null;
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
