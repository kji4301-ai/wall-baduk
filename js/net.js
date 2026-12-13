// PeerJS(WebRTC) 연결 래퍼. 전역 Peer는 index.html에서 CDN으로 불러온다.
const PREFIX = 'wallbaduk-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomCode(len = 6) {
  let s = '';
  const buf = crypto.getRandomValues(new Uint8Array(len));
  for (const b of buf) s += ALPHABET[b % ALPHABET.length];
  return s;
}

export const normalizeCode = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

function requirePeer() {
  if (typeof window.Peer !== 'function') {
    throw new Error('연결 라이브러리(PeerJS)를 불러오지 못했습니다. 인터넷 연결을 확인하세요.');
  }
}

/**
 * 방장. 손님 한 명의 연결을 받는다(재접속 시 새 연결로 교체).
 * handlers: onReady(code), onGuest(conn), onMessage(msg), onGuestLeft(), onError(err)
 */
export function hostRoom(code, handlers) {
  requirePeer();
  let peer;
  let conn = null;
  let retries = 0;
  let destroyed = false;

  function start() {
    peer = new window.Peer(PREFIX + code);
    peer.on('open', () => { retries = 0; handlers.onReady?.(code); });
    peer.on('connection', (c) => {
      c.on('open', () => {
        if (conn && conn !== c) conn.close();
        conn = c;
        handlers.onGuest?.(c);
      });
      c.on('data', (msg) => { if (c === conn) handlers.onMessage?.(msg); });
      c.on('close', () => { if (c === conn) { conn = null; handlers.onGuestLeft?.(); } });
      c.on('error', () => {});
    });
    peer.on('disconnected', () => { if (!destroyed) peer.reconnect(); });
    peer.on('error', (err) => {
      // 새로고침 직후에는 이전 ID가 잠시 남아 있을 수 있으므로 재시도
      if (err.type === 'unavailable-id' && retries < 5) {
        retries++;
        peer.destroy();
        setTimeout(start, 2000);
        return;
      }
      handlers.onError?.(err);
    });
  }
  start();

  return {
    send(msg) { if (conn?.open) conn.send(msg); },
    get connected() { return !!conn?.open; },
    destroy() { destroyed = true; peer.destroy(); },
  };
}

/**
 * 손님. 끊기면 자동으로 다시 접속한다.
 * handlers: onOpen(), onMessage(msg), onClose(), onError(err)
 */
export function joinRoom(code, handlers) {
  requirePeer();
  const peer = new window.Peer();
  let conn = null;
  let destroyed = false;
  let timer = null;

  function connect() {
    if (destroyed) return;
    clearTimeout(timer);
    conn = peer.connect(PREFIX + code, { reliable: true });
    conn.on('open', () => handlers.onOpen?.());
    conn.on('data', (msg) => handlers.onMessage?.(msg));
    conn.on('close', () => {
      if (destroyed) return;
      handlers.onClose?.();
      timer = setTimeout(connect, 3000);
    });
    conn.on('error', () => {});
  }

  peer.on('open', connect);
  peer.on('disconnected', () => { if (!destroyed) peer.reconnect(); });
  peer.on('error', (err) => {
    if (err.type === 'peer-unavailable') {
      handlers.onError?.(new Error('방을 찾을 수 없습니다. 방장이 아직 대기 중인지 확인하세요.'));
      timer = setTimeout(connect, 4000); // 방장이 새로고침 중일 수 있으니 계속 시도
      return;
    }
    handlers.onError?.(err);
  });

  return {
    send(msg) { if (conn?.open) conn.send(msg); },
    get connected() { return !!conn?.open; },
    destroy() { destroyed = true; clearTimeout(timer); peer.destroy(); },
  };
}
