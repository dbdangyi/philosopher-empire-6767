/**
 * 《哲人帝国 6767》双通道纯静态联机传输层
 * 通道 1：PeerJS (WebRTC DataChannel) —— 跨手机/电脑扫码直连
 * 通道 2：BroadcastChannel —— 同设备多标签页零延迟调试与离线兜底
 */

const PEER_PREFIX = 'empire6767-gm-';

export function getRoomChannelName(roomCode) {
  return `empire6767_room_${String(roomCode || '').toUpperCase()}`;
}

export function createHostTransport({ roomCode, onMessage, onPeerStatusChange, onClientDisconnect }) {
  const code = String(roomCode || '').toUpperCase();
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel(getRoomChannelName(code)) : null;
  const peerConns = new Map(); // connId -> DataConnection
  const bcClients = new Set(); // clientId strings seen via BroadcastChannel
  let peer = null;
  let destroyed = false;
  let peerStatus = 'connecting'; // 'connecting' | 'ready' | 'error' | 'offline'

  const setStatus = (nextStatus, detail = '') => {
    peerStatus = nextStatus;
    onPeerStatusChange?.(nextStatus, detail);
  };

  if (bc) {
    bc.onmessage = (ev) => {
      if (destroyed) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.__dir !== 'C2H' || !msg.clientId) return;
      const connId = `bc:${msg.clientId}`;
      bcClients.add(msg.clientId);
      onMessage?.(connId, msg);
    };
  }

  function initPeer() {
    if (destroyed || !window.Peer) {
      setStatus('offline', '未检测到 PeerJS，仅使用本地广播通道');
      return;
    }
    try {
      setStatus('connecting', '正在连接 P2P 信令服务器...');
      peer = new window.Peer(`${PEER_PREFIX}${code}`, {
        debug: 0,
      });

      peer.on('open', () => {
        if (destroyed) return;
        setStatus('ready', 'P2P 房间已就绪，支持跨设备扫码直连');
      });

      peer.on('connection', (conn) => {
        if (destroyed) {
          conn.close();
          return;
        }
        const connId = `peer:${conn.peer}`;
        peerConns.set(connId, conn);

        conn.on('data', (data) => {
          if (destroyed || !data || typeof data !== 'object') return;
          onMessage?.(connId, data);
        });

        conn.on('close', () => {
          peerConns.delete(connId);
          onClientDisconnect?.(connId);
        });

        conn.on('error', () => {
          peerConns.delete(connId);
          onClientDisconnect?.(connId);
        });
      });

      peer.on('disconnected', () => {
        if (destroyed) return;
        setStatus('connecting', 'P2P 信令断开，正在重连...');
        setTimeout(() => {
          if (!destroyed && peer && !peer.destroyed && peer.disconnected) {
            try {
              peer.reconnect();
            } catch {
              // ignore
            }
          }
        }, 2000);
      });

      peer.on('error', (err) => {
        if (destroyed) return;
        const msg = err?.type === 'unavailable-id'
          ? '该房间码正在被另一个标签页占用，请更换房间码'
          : `P2P 连接异常 (${err?.type || err?.message || 'unknown'})`;
        setStatus('error', msg);
      });
    } catch (err) {
      setStatus('error', err?.message || 'PeerJS 初始化失败');
    }
  }

  initPeer();

  function sendTo(connId, payload) {
    if (destroyed || !connId) return;
    if (connId.startsWith('bc:')) {
      const targetClientId = connId.slice(3);
      bc?.postMessage({ ...payload, __dir: 'H2C', targetClientId });
      return;
    }
    const conn = peerConns.get(connId);
    if (conn && conn.open) {
      try {
        conn.send(payload);
      } catch {
        // ignore send errors on closing socket
      }
    }
  }

  function broadcastAll(payload) {
    if (destroyed) return;
    bc?.postMessage({ ...payload, __dir: 'H2C' });
    for (const conn of peerConns.values()) {
      if (conn.open) {
        try {
          conn.send(payload);
        } catch {
          // ignore
        }
      }
    }
  }

  function destroy() {
    destroyed = true;
    bc?.close();
    for (const conn of peerConns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    peerConns.clear();
    if (peer) {
      try {
        peer.destroy();
      } catch {
        // ignore
      }
    }
  }

  return {
    getStatus: () => peerStatus,
    getActiveConnIds: () => [
      ...[...bcClients].map((id) => `bc:${id}`),
      ...[...peerConns.entries()].filter(([, c]) => c.open).map(([id]) => id),
    ],
    sendTo,
    broadcastAll,
    destroy,
  };
}

export function createClientTransport({ roomCode, clientId, onMessage, onStatusChange }) {
  const code = String(roomCode || '').toUpperCase();
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel(getRoomChannelName(code)) : null;
  let peer = null;
  let conn = null;
  let destroyed = false;
  let reconnectTimer = null;
  let status = 'connecting'; // 'connecting' | 'connected' | 'reconnecting' | 'offline'
  let bcHostSeen = false;

  const updateStatus = (nextStatus, detail = '') => {
    status = nextStatus;
    onStatusChange?.(nextStatus, detail);
  };

  function handleIncoming(msg) {
    if (destroyed || !msg || typeof msg !== 'object') return;
    if (msg.targetClientId && msg.targetClientId !== clientId) return;
    onMessage?.(msg);
  }

  if (bc) {
    bc.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object' || msg.__dir !== 'H2C') return;
      if (msg.targetClientId && msg.targetClientId !== clientId) return;
      bcHostSeen = true;
      if (status !== 'connected') {
        updateStatus('connected', '已通过本地通道连接 GM 控制台');
      }
      handleIncoming(msg);
    };
  }

  function connectToHostPeer() {
    if (destroyed || !peer || peer.destroyed || !peer.id) return;
    if (conn && conn.open) return;
    try {
      const c = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
      conn = c;

      c.on('open', () => {
        if (destroyed) return;
        updateStatus('connected', '已直连 GM 主机');
        c.send({ type: 'HELLO', clientId });
      });

      c.on('data', (data) => {
        handleIncoming(data);
      });

      c.on('close', () => {
        if (destroyed) return;
        conn = null;
        if (!bcHostSeen) {
          updateStatus('reconnecting', '连接断开，正在重连...');
        }
        scheduleReconnect();
      });

      c.on('error', () => {
        if (destroyed) return;
        conn = null;
        scheduleReconnect();
      });
    } catch {
      scheduleReconnect();
    }
  }

  function scheduleReconnect() {
    if (destroyed || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (destroyed) return;
      if (peer && !peer.destroyed) {
        if (peer.disconnected) {
          try {
            peer.reconnect();
          } catch {
            // ignore
          }
        } else {
          connectToHostPeer();
        }
      }
    }, 3000);
  }

  function initPeer() {
    if (destroyed || !window.Peer) {
      if (!bcHostSeen) updateStatus('offline', '仅使用本地通道等待 GM 响应');
      return;
    }
    try {
      updateStatus('connecting', `正在连接房间 ${code}...`);
      peer = new window.Peer({ debug: 0 });

      peer.on('open', () => {
        if (destroyed) return;
        connectToHostPeer();
      });

      peer.on('disconnected', () => {
        if (destroyed) return;
        if (!bcHostSeen) updateStatus('reconnecting', '信令断开，重连中...');
        scheduleReconnect();
      });

      peer.on('error', () => {
        if (destroyed) return;
        if (!bcHostSeen) updateStatus('reconnecting', '等待 GM 房间上线...');
        scheduleReconnect();
      });
    } catch {
      if (!bcHostSeen) updateStatus('reconnecting', '正在重试连接...');
      scheduleReconnect();
    }
  }

  // 发送初始化 HELLO 给同机 BroadcastChannel（如有同机 GM 立即响应）
  bc?.postMessage({ type: 'HELLO', clientId, __dir: 'C2H' });
  initPeer();

  function send(msg) {
    if (destroyed) return false;
    const payload = { ...msg, clientId };
    let sent = false;
    if (conn && conn.open) {
      try {
        conn.send(payload);
        sent = true;
      } catch {
        // fallback to bc
      }
    }
    if (bc) {
      bc.postMessage({ ...payload, __dir: 'C2H' });
      sent = true;
    }
    return sent;
  }

  function reconnectNow() {
    if (destroyed) return;
    bc?.postMessage({ type: 'HELLO', clientId, __dir: 'C2H' });
    if (conn && conn.open) {
      send({ type: 'PING' });
      return;
    }
    if (peer && !peer.destroyed) {
      if (peer.disconnected) {
        try {
          peer.reconnect();
        } catch {
          // ignore
        }
      } else if (peer.id) {
        connectToHostPeer();
      }
    }
  }

  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      reconnectNow();
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', reconnectNow);

  function destroy() {
    destroyed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', reconnectNow);
    bc?.close();
    try {
      conn?.close();
    } catch {
      // ignore
    }
    try {
      peer?.destroy();
    } catch {
      // ignore
    }
  }

  return {
    send,
    reconnectNow,
    destroy,
  };
}
