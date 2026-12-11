/**
 * 《哲人帝国 6767》玩家独立客户端控制器（移动端优先 + 防窥 + 断线重连）
 */

import { FACTIONS, CHARACTERS, LOCATIONS, PHILOSOPHY_GLOSSARY } from './data.js?v=20261210v7';
import { createClientTransport } from './net.js?v=20261211v1';

const THEME_KEY = 'empire6767_theme';

function getOrCreateClientId() {
  let id = sessionStorage.getItem('empire6767_client_id');
  if (!id) {
    id = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem('empire6767_client_id', id);
  }
  return id;
}

function getSeatCredentialKey(roomCode, seat) {
  return `empire6767_cred_${roomCode}_${seat}`;
}

function loadSeatCredential(roomCode, seat) {
  try {
    const raw = localStorage.getItem(getSeatCredentialKey(roomCode, seat));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSeatCredential(roomCode, seat, cred) {
  try {
    localStorage.setItem(getSeatCredentialKey(roomCode, seat), JSON.stringify(cred));
  } catch {
    // ignore
  }
}

function generateClientToken() {
  return `tok_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

const urlParams = new URLSearchParams(window.location.search);
let roomCode = (urlParams.get('room') || sessionStorage.getItem('empire6767_last_room') || '').trim().toUpperCase();
const clientId = getOrCreateClientId();

let transport = null;
let lobbyView = null;
let playerView = null;
let boundSeat = Number(sessionStorage.getItem(`empire6767_tab_seat_${roomCode}`)) || null;
let pendingClaimSeat = null;
let activeTab = 'action';
let identityUnlocked = false;
let toastTimer = null;
let lastPhaseSignature = '';

// 本地 3B 申请表草稿状态（防重绘丢失）
let resDraft = {
  defenseTargetId: '',
  evidenceChecks: [], // [targetId]
  factionProbes: [], // [{ target1Id, target2Id }]
  skillEnabled: false,
  skillTargetId: '',
};

const els = {
  roomBadge: document.getElementById('pl-room-badge'),
  connDot: document.getElementById('pl-conn-dot'),
  connText: document.getElementById('pl-conn-text'),
  seatBadge: document.getElementById('pl-seat-badge'),
  btnSwitchSeat: document.getElementById('pl-btn-switch-seat'),
  themeToggle: document.getElementById('pl-theme-toggle'),

  lobbyView: document.getElementById('pl-lobby-view'),
  roomInput: document.getElementById('pl-room-input'),
  btnConnectRoom: document.getElementById('pl-btn-connect-room'),
  lobbyStatus: document.getElementById('pl-lobby-status'),
  seatPickerCard: document.getElementById('pl-seat-picker-card'),
  lobbyRoundHint: document.getElementById('pl-lobby-round-hint'),
  seatGrid: document.getElementById('pl-seat-grid'),
  claimCard: document.getElementById('pl-claim-form-card'),
  claimTitle: document.getElementById('pl-claim-title'),
  claimDesc: document.getElementById('pl-claim-desc'),
  claimNickname: document.getElementById('pl-claim-nickname'),
  claimPinLabel: document.getElementById('pl-claim-pin-label'),
  claimPin: document.getElementById('pl-claim-pin'),
  claimError: document.getElementById('pl-claim-error'),
  btnSubmitClaim: document.getElementById('pl-btn-submit-claim'),
  btnCancelClaim: document.getElementById('pl-btn-cancel-claim'),

  gameView: document.getElementById('pl-game-view'),
  bottomNav: document.getElementById('pl-bottom-nav'),
  toast: document.getElementById('pl-toast'),
};

function refreshIcons() {
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  if (els.themeToggle) {
    els.themeToggle.innerHTML = `<i data-lucide="${theme === 'empire-dark' ? 'sun' : 'moon'}" class="w-4 h-4"></i>`;
  }
  refreshIcons();
}

applyTheme(localStorage.getItem(THEME_KEY) || 'empire-dark');
els.themeToggle?.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'empire-dark';
  const next = cur === 'empire-dark' ? 'empire-light' : 'empire-dark';
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
});

function showToast(msg, tone = 'success') {
  if (!els.toast) return;
  els.toast.className = `alert alert-${tone} alert-soft text-xs py-2.5`;
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
}

function setConnectionIndicator(status, detail) {
  const dotMap = {
    connected: 'bg-success',
    connecting: 'bg-warning animate-pulse',
    reconnecting: 'bg-warning animate-pulse',
    offline: 'bg-error',
  };
  els.connDot.className = `inline-block w-2 h-2 rounded-full ${dotMap[status] || 'bg-warning'}`;
  els.connText.textContent = detail || status;
}

function connectToRoom(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return;
  roomCode = clean;
  sessionStorage.setItem('empire6767_last_room', roomCode);
  els.roomInput.value = roomCode;
  els.roomBadge.textContent = roomCode;
  els.roomBadge.classList.remove('hidden');

  if (transport) {
    transport.destroy();
    transport = null;
  }

  boundSeat = Number(sessionStorage.getItem(`empire6767_tab_seat_${roomCode}`)) || null;
  lobbyView = null;
  playerView = null;

  transport = createClientTransport({
    roomCode,
    clientId,
    onStatusChange: (status, detail) => {
      setConnectionIndicator(status, detail);
      if (status === 'connected' && boundSeat) {
        tryAutoReconnectSeat(boundSeat);
      }
    },
    onMessage: handleServerMessage,
  });

  // 立即发一次 HELLO
  transport.send({ type: 'HELLO' });
}

function tryAutoReconnectSeat(seat) {
  const cred = loadSeatCredential(roomCode, seat);
  if (!cred?.clientToken || !transport) return;
  transport.send({
    type: 'CLAIM_SEAT',
    seat,
    nickname: cred.nickname || '',
    pin: cred.pin || '',
    clientToken: cred.clientToken,
  });
}

function handleServerMessage(msg) {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'LOBBY_VIEW') {
    lobbyView = msg;
    els.lobbyStatus.textContent = `已连接房间 ${msg.roomCode}，请选择你的座位号入座。`;
    renderLobby();
    // 若当前标签页已有绑定座位但还没收到 PLAYER_VIEW，自动尝试重连
    if (boundSeat && !playerView) {
      tryAutoReconnectSeat(boundSeat);
    }
    return;
  }

  if (msg.type === 'CLAIM_RESULT') {
    if (!msg.ok) {
      els.claimError.textContent = msg.error || '入座失败';
      els.claimError.classList.remove('hidden');
      // 如果是自动重连失败（例如 GM 解绑了），退回大厅
      if (boundSeat && !pendingClaimSeat) {
        sessionStorage.removeItem(`empire6767_tab_seat_${roomCode}`);
        boundSeat = null;
        playerView = null;
        renderMode();
      }
      return;
    }
    els.claimError.classList.add('hidden');
    boundSeat = Number(msg.seat);
    sessionStorage.setItem(`empire6767_tab_seat_${roomCode}`, String(boundSeat));
    pendingClaimSeat = null;
    els.claimCard.classList.add('hidden');
    showToast(`已成功入座 #${boundSeat} 号席位`, 'success');
    return;
  }

  if (msg.type === 'ACTION_RESULT') {
    if (!msg.ok) {
      showToast(msg.error || '提交失败', 'error');
    } else if (msg.message) {
      showToast(msg.message, 'success');
    }
    return;
  }

  if (msg.type === 'KICKED') {
    sessionStorage.removeItem(`empire6767_tab_seat_${roomCode}`);
    boundSeat = null;
    playerView = null;
    identityUnlocked = false;
    renderMode();
    showToast(msg.reason || '你的座位绑定已被 GM 重置，请重新入座', 'warning');
    return;
  }

  if (msg.type === 'PLAYER_VIEW') {
    if (msg.error) {
      showToast(msg.error, 'error');
      return;
    }
    playerView = msg;
    const sig = `${msg.round}:${msg.phase}:${msg.resourceResolved}`;
    if (sig !== lastPhaseSignature) {
      lastPhaseSignature = sig;
      syncResourceDraftFromServer(msg);
    }
    renderMode();
    renderGameView();
  }
}

function syncResourceDraftFromServer(view) {
  const srv = view?.mySubmission?.draft;
  if (srv) {
    resDraft = {
      defenseTargetId: srv.defenseTargetId ? String(srv.defenseTargetId) : '',
      evidenceChecks: [...(srv.evidenceCheckTargetIds || []).map(String)],
      factionProbes: (srv.factionProbes || []).map((p) => ({
        target1Id: String(p.target1Id),
        target2Id: String(p.target2Id),
      })),
      skillEnabled: Boolean(srv.skillAction),
      skillTargetId: srv.skillAction?.targetId ? String(srv.skillAction.targetId) : '',
    };
  } else {
    resDraft = {
      defenseTargetId: '',
      evidenceChecks: [],
      factionProbes: [],
      skillEnabled: false,
      skillTargetId: '',
    };
  }
}

function renderMode() {
  const inGame = Boolean(boundSeat && playerView);
  els.lobbyView.classList.toggle('hidden', inGame);
  els.gameView.classList.toggle('hidden', !inGame);
  els.bottomNav.classList.toggle('hidden', !inGame);
  els.btnSwitchSeat.classList.toggle('hidden', !inGame);
  if (inGame) {
    els.seatBadge.textContent = `${playerView.me.seat}号 · ${playerView.me.name}`;
    els.seatBadge.classList.remove('hidden');
  } else {
    els.seatBadge.classList.add('hidden');
  }
}

function renderLobby() {
  if (!lobbyView) return;
  els.seatPickerCard.classList.remove('hidden');
  els.lobbyRoundHint.textContent = lobbyView.gameStarted
    ? `对局进行中（第 ${lobbyView.round} 轮）`
    : `开局准备中（共 ${lobbyView.seats.length} 席）`;

  els.seatGrid.innerHTML = lobbyView.seats
    .map((s) => {
      const savedCred = loadSeatCredential(roomCode, s.seat);
      const isMine = Boolean(s.bound && savedCred?.clientToken);
      let badge = '<span class="badge badge-xs badge-success badge-soft">空位</span>';
      if (s.bound) {
        badge = isMine
          ? '<span class="badge badge-xs badge-primary badge-soft">本机已绑</span>'
          : s.online
            ? '<span class="badge badge-xs badge-ghost">在线</span>'
            : '<span class="badge badge-xs badge-warning badge-soft">已认领</span>';
      }
      return `
        <button type="button" class="btn btn-outline h-auto py-2.5 px-2.5 flex flex-col items-start gap-1 text-left seat-pick-btn ${isMine ? 'border-primary bg-primary/5' : ''}" data-seat="${s.seat}">
          <div class="flex items-center justify-between w-full gap-1">
            <span class="font-bold text-xs">#${s.seat} 号</span>
            ${badge}
          </div>
          <span class="text-xs truncate w-full opacity-80">${s.name}</span>
        </button>
      `;
    })
    .join('');

  els.seatGrid.querySelectorAll('.seat-pick-btn').forEach((btn) => {
    btn.onclick = () => openClaimForm(Number(btn.dataset.seat));
  });
}

function openClaimForm(seatNum) {
  const seatInfo = lobbyView?.seats?.find((s) => s.seat === seatNum);
  const savedCred = loadSeatCredential(roomCode, seatNum);

  // 如果本机已有该座位凭证，直接免密一键重连
  if (seatInfo?.bound && savedCred?.clientToken) {
    transport?.send({
      type: 'CLAIM_SEAT',
      seat: seatNum,
      nickname: savedCred.nickname || '',
      pin: savedCred.pin || '',
      clientToken: savedCred.clientToken,
    });
    return;
  }

  pendingClaimSeat = seatNum;
  els.claimError.classList.add('hidden');
  els.claimCard.classList.remove('hidden');
  els.claimTitle.textContent = seatInfo?.bound ? `接管 #${seatNum} 号席位` : `入座 #${seatNum} 号席位`;
  els.claimDesc.textContent = seatInfo?.bound
    ? `该席位当前由「${seatInfo.name}」认领。若需更换设备，请输入入座时设置的 4 位数字 PIN 码。`
    : '请输入你的昵称并设置一个 4 位数字 PIN 码（用于途中换手机或清理缓存后重连）。';
  els.claimPinLabel.textContent = seatInfo?.bound ? '输入原 4 位 PIN 码' : '设置 4 位数字 PIN 码';
  els.claimNickname.value = savedCred?.nickname || (seatInfo?.bound ? seatInfo.name : '');
  els.claimNickname.disabled = Boolean(lobbyView?.gameStarted);
  els.claimPin.value = '';
  els.claimCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

els.btnCancelClaim?.addEventListener('click', () => {
  pendingClaimSeat = null;
  els.claimCard.classList.add('hidden');
});

els.btnSubmitClaim?.addEventListener('click', () => {
  if (!pendingClaimSeat || !transport) return;
  const pin = els.claimPin.value.trim();
  const nickname = els.claimNickname.value.trim();
  if (!/^\d{4}$/.test(pin)) {
    els.claimError.textContent = '请输入 4 位纯数字 PIN 码';
    els.claimError.classList.remove('hidden');
    return;
  }
  const existing = loadSeatCredential(roomCode, pendingClaimSeat);
  const clientToken = existing?.clientToken || generateClientToken();
  saveSeatCredential(roomCode, pendingClaimSeat, { clientToken, nickname, pin });

  transport.send({
    type: 'CLAIM_SEAT',
    seat: pendingClaimSeat,
    nickname,
    pin,
    clientToken,
  });
});

els.btnConnectRoom?.addEventListener('click', () => {
  const code = els.roomInput.value.trim().toUpperCase();
  if (!code) return;
  connectToRoom(code);
});

els.btnSwitchSeat?.addEventListener('click', () => {
  sessionStorage.removeItem(`empire6767_tab_seat_${roomCode}`);
  boundSeat = null;
  playerView = null;
  identityUnlocked = false;
  renderMode();
  renderLobby();
});

// ============================================================
// 主游戏视图渲染
// ============================================================
function renderGameView() {
  if (!playerView) return;
  renderHud();
  renderPhaseAction();
  renderIdentityTab();
  renderSeatsTab();
  renderRulesTab();
  refreshIcons();
}

function renderHud() {
  const v = playerView;
  document.getElementById('pl-hud-round').textContent = v.gameStarted && v.round > 0 ? `第 ${v.round} 轮` : '开局准备';
  document.getElementById('pl-hud-phase').textContent = v.phaseLabel || v.phase;
  document.getElementById('pl-hud-plato').textContent = `${v.platoProgress} / ${v.platoTarget}`;
  const pct = v.platoTarget > 0 ? Math.min(100, Math.round((v.platoProgress / v.platoTarget) * 100)) : 0;
  document.getElementById('pl-hud-plato-bar').value = pct;

  const vic = document.getElementById('pl-victory-alert');
  if (v.winner) {
    vic.classList.remove('hidden', 'alert-info', 'alert-error');
    vic.classList.add(v.winner.camp === 'physicalists' ? 'alert-error' : 'alert-info');
    vic.innerHTML = `<i data-lucide="trophy" class="w-4 h-4 shrink-0"></i><div><div class="font-bold">阵营胜利：${v.winner.campName}</div><div class="opacity-85">${v.winner.reason}</div></div>`;
  } else {
    vic.classList.add('hidden');
  }

  const dawn = document.getElementById('pl-dawn-banner');
  if (v.dawnReport) {
    dawn.classList.remove('hidden');
    dawn.textContent = v.dawnReport;
  } else {
    dawn.classList.add('hidden');
  }

  const mis = document.getElementById('pl-mission-banner');
  if (v.mission) {
    mis.classList.remove('hidden');
    mis.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <strong class="text-amber-600 dark:text-amber-400">本轮公共任务：${v.mission.zhTitle}</strong>
        <span class="badge badge-xs ${v.mission.completed ? 'badge-success' : 'badge-warning'} badge-soft">${v.mission.completed ? '已达成' : `阈值 ${v.mission.threshold}`}</span>
      </div>
      <div>${v.mission.conditionText}</div>
      <div class="text-base-content/70">奖励：${v.mission.rewardText}</div>
    `;
  } else {
    mis.classList.add('hidden');
  }

  const decrees = [];
  if (v.activeDecrees?.emergencyDecree) decrees.push('<span class="badge badge-warning badge-soft badge-xs">紧急法令：需过半数票</span>');
  if (v.activeDecrees?.politicalAmnesty) decrees.push('<span class="badge badge-info badge-soft badge-xs">政治赦免：最高票免死</span>');
  if (v.activeDecrees?.mediaBlackout) decrees.push('<span class="badge badge-error badge-soft badge-xs">新闻封锁：禁交流探索情报</span>');
  document.getElementById('pl-decrees-row').innerHTML = decrees.join('');
}

function sendAction(action) {
  if (!transport) {
    showToast('未连接到 GM 控制台', 'error');
    return;
  }
  transport.send({
    type: 'PLAYER_ACTION',
    seat: playerView?.me?.seat || boundSeat,
    action,
  });
}

function renderPhaseAction() {
  const card = document.getElementById('pl-phase-card');
  const v = playerView;
  const me = v.me;

  if (!v.gameStarted) {
    card.innerHTML = `
      <div class="card-body p-4 space-y-2 text-center">
        <div class="text-sm font-bold">已就座 #${me.seat} 号（${me.name}）</div>
        <p class="text-xs text-base-content/65">正在等待 GM 控制台分配角色并开启第 1 轮中枢会议...</p>
      </div>
    `;
    return;
  }

  if (v.phase === 'SETUP') {
    const acked = Boolean(v.mySubmission?.acked);
    card.innerHTML = `
      <div class="card-body p-4 space-y-3">
        <h3 class="text-sm font-bold flex items-center gap-1.5">
          <i data-lucide="moon-star" class="w-4 h-4 text-primary"></i> 开局准备与身份核对
        </h3>
        <p class="text-xs text-base-content/75">请切换至下方「身份密函」页，在确认无人窥视后点击查看你的真实角色与阵营。</p>
        ${me.faction === 'physicalism' ? '<div class="alert alert-error alert-soft text-xs py-2">你是【自由卫队】成员，可在「身份密函」页直接查看队友名单！</div>' : ''}
        <button id="pl-btn-ack-setup" class="btn btn-sm ${acked ? 'btn-success btn-outline' : 'btn-primary'} w-full">
          ${acked ? '✓ 已确认身份，等待 GM 开启第 1 轮' : '我已查看并确认身份'}
        </button>
      </div>
    `;
    document.getElementById('pl-btn-ack-setup').onclick = () => sendAction({ type: 'ACK_SETUP' });
    return;
  }

  if (v.phase === 'NIGHT') {
    const nc = v.nightContext || {};
    if (nc.canEcclesShock) {
      card.innerHTML = `
        <div class="card-body p-4 space-y-3 border-2 border-error/40 rounded-2xl">
          <h3 class="text-sm font-bold text-error flex items-center gap-1.5">
            <i data-lucide="zap" class="w-4 h-4"></i> Eccles 临死反击 · 意识震荡
          </h3>
          <p class="text-xs text-base-content/75">你在今晚被自由卫队暗杀淘汰！请立即选择一名参与暗杀的自由卫队成员，使其在即将到来的一轮无法探索与投票：</p>
          <select id="pl-eccles-select" class="select select-bordered select-sm w-full">
            ${(nc.ecclesAssassins || []).map((p) => `<option value="${p.id}" ${nc.ecclesChoiceId === p.id ? 'selected' : ''}>${p.seat}号 ${p.name}</option>`).join('')}
          </select>
          <button id="pl-btn-eccles-shock" class="btn btn-error btn-sm w-full">提交震荡目标给 GM</button>
        </div>
      `;
      document.getElementById('pl-btn-eccles-shock').onclick = () => {
        const targetId = Number(document.getElementById('pl-eccles-select').value);
        sendAction({ type: 'SUBMIT_ECCLES_SHOCK', targetId });
      };
      return;
    }

    if (nc.canProposeKill) {
      const aliveTargets = v.seats.filter((s) => s.alive);
      const myTarget = v.mySubmission?.targetId;
      card.innerHTML = `
        <div class="card-body p-4 space-y-3 border border-rose-500/35 rounded-2xl">
          <h3 class="text-sm font-bold text-rose-500 flex items-center gap-1.5">
            <i data-lucide="crosshair" class="w-4 h-4"></i> 自由卫队 · 夜晚暗杀协同
          </h3>
          <div class="rounded-lg bg-base-200 p-2.5 text-xs space-y-1">
            <div class="font-semibold text-base-content/70">队友当前提议：</div>
            ${(nc.proposals || []).map((pr) => {
              const tSeat = pr.targetId ? v.seats.find((s) => s.id === pr.targetId) : null;
              const txt = pr.targetId === undefined ? '未表态' : pr.targetId === null ? '放弃暗杀（平安夜）' : `${tSeat?.seat}号 ${tSeat?.name}`;
              return `<div>• ${pr.seat}号 ${pr.name} → <strong>${txt}</strong></div>`;
            }).join('')}
          </div>
          <label class="form-control">
            <span class="label-text text-xs font-semibold mb-1">你的暗杀提议</span>
            <select id="pl-night-target" class="select select-bordered select-sm w-full">
              <option value="" ${myTarget === null ? 'selected' : ''}>放弃暗杀（平安夜）</option>
              ${aliveTargets.map((s) => `<option value="${s.id}" ${myTarget === s.id ? 'selected' : ''}>${s.seat}号 ${s.name}</option>`).join('')}
            </select>
          </label>
          <button id="pl-btn-night-propose" class="btn btn-error btn-sm w-full">提交暗杀提议</button>
        </div>
      `;
      document.getElementById('pl-btn-night-propose').onclick = () => {
        const val = document.getElementById('pl-night-target').value;
        sendAction({ type: 'SUBMIT_NIGHT_PROPOSAL', targetId: val ? Number(val) : null });
      };
      return;
    }

    card.innerHTML = `
      <div class="card-body p-4 space-y-3 text-center">
        <h3 class="text-sm font-bold flex items-center justify-center gap-1.5">
          <i data-lucide="moon" class="w-4 h-4 text-primary"></i> ${nc.isFirstNight ? '第 1 轮首夜 · 禁刀平安夜' : '夜幕降临 · 请保持闭眼静默'}
        </h3>
        <p class="text-xs text-base-content/65">
          ${nc.isFirstNight ? '首夜不可发动暗杀，请等待 GM 推进至第 1 轮黎明。' : '夜晚阶段仅自由卫队行动。你可以点击下方按钮混淆视听（无实际效果）。'}
        </p>
        <button id="pl-btn-meditate" class="btn btn-outline btn-xs mx-auto">暗夜冥想（防听声伪装）</button>
      </div>
    `;
    document.getElementById('pl-btn-meditate').onclick = () => showToast('暗夜静思中...', 'info');
    return;
  }

  if (v.phase === 'DAWN') {
    card.innerHTML = `
      <div class="card-body p-4 space-y-2">
        <h3 class="text-sm font-bold flex items-center gap-1.5">
          <i data-lucide="sunrise" class="w-4 h-4 text-secondary"></i> 黎明播报阶段
        </h3>
        <p class="text-xs text-base-content/75">请听取 GM 播报昨夜情况与本轮公共任务判定，即将进入阶段 3A 地点探索。</p>
      </div>
    `;
    return;
  }

  if (v.phase === 'EXPLORE') {
    if (!me.alive) {
      card.innerHTML = `<div class="card-body p-4 text-xs text-base-content/60 text-center">你已淘汰出局，本轮无法参与地点探索。</div>`;
      return;
    }
    if (me.statuses.shocked) {
      card.innerHTML = `<div class="card-body p-4 text-xs text-warning text-center font-semibold">你受到【意识震荡】影响，本轮无法参与地点探索。</div>`;
      return;
    }
    if (v.exploreResolved) {
      const res = v.mySubmission?.resolvedResult;
      card.innerHTML = `
        <div class="card-body p-4 space-y-2.5">
          <h3 class="text-sm font-bold text-primary flex items-center gap-1.5">
            <i data-lucide="scroll-text" class="w-4 h-4"></i> 【附 4】本轮探索结果单
          </h3>
          ${res ? `
            <div class="rounded-xl bg-base-200 border border-base-300 p-3 space-y-1 text-xs">
              <div class="font-bold text-sm">${res.summary}（D20 = ${res.roll ?? '-'}）</div>
              <div class="text-base-content/85">${res.rewardText}</div>
            </div>
          ` : '<p class="text-xs text-base-content/60">本轮探索已结算。</p>'}
          <p class="text-[11px] text-base-content/55">等待 GM 进入阶段 3B 资源申请与技能结算...</p>
        </div>
      `;
      return;
    }

    const chosen = v.mySubmission?.choice || '';
    const locList = [
      { id: 'archives', icon: 'archive', hint: '13–19 成功 · 证据 / 刺探派系；1–3 证据-1' },
      { id: 'laboratory', icon: 'flask-conical', hint: '10–19 成功 · 碎片 / 病毒直入公共池；1–3 泄漏&辐射' },
      { id: 'military', icon: 'shield', hint: '13–19 成功 · 防御令牌；1–3 防御系统短路' },
    ];
    card.innerHTML = `
      <div class="card-body p-4 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-bold flex items-center gap-1.5">
            <i data-lucide="compass" class="w-4 h-4 text-primary"></i> 【附 4】秘密选择探索地点
          </h3>
          ${chosen ? `<span class="badge badge-success badge-soft badge-xs">已选：${LOCATIONS[chosen]?.name}</span>` : '<span class="badge badge-warning badge-soft badge-xs">待选择</span>'}
        </div>
        <div class="space-y-2">
          ${locList.map((item) => {
            const loc = LOCATIONS[item.id];
            const active = chosen === item.id;
            return `
              <button type="button" class="btn btn-block h-auto py-3 px-3.5 justify-start text-left pl-explore-btn ${active ? 'btn-primary' : 'btn-outline'}" data-loc="${item.id}">
                <div class="flex items-start gap-2.5 w-full">
                  <i data-lucide="${item.icon}" class="w-4 h-4 mt-0.5 shrink-0"></i>
                  <div class="min-w-0 flex-1">
                    <div class="font-bold text-xs">${loc.name}（${loc.enName}）</div>
                    <div class="text-[11px] opacity-80 font-normal whitespace-normal">${item.hint}</div>
                  </div>
                </div>
              </button>
            `;
          }).join('')}
        </div>
        <p class="text-[11px] text-base-content/55">点击即可秘密提交给 GM，结算前可随时改选。</p>
      </div>
    `;
    card.querySelectorAll('.pl-explore-btn').forEach((btn) => {
      btn.onclick = () => sendAction({ type: 'SUBMIT_EXPLORE', location: btn.dataset.loc });
    });
    return;
  }

  if (v.phase === 'RESOURCE') {
    if (!me.alive) {
      card.innerHTML = `<div class="card-body p-4 text-xs text-base-content/60 text-center">你已淘汰出局，无法参与资源与技能申请。</div>`;
      return;
    }
    if (v.resourceResolved) {
      const roundLogs = (me.privateLogs || []).filter((l) => l.round === v.round && l.phase === 'RESOURCE');
      card.innerHTML = `
        <div class="card-body p-4 space-y-2.5">
          <h3 class="text-sm font-bold text-primary flex items-center gap-1.5">
            <i data-lucide="package-check" class="w-4 h-4"></i> 【附 3】本轮资源与技能返还单
          </h3>
          ${roundLogs.length ? roundLogs.map((l) => `
            <div class="rounded-xl bg-base-200 border border-base-300 p-3 text-xs space-y-0.5">
              <div class="font-bold">${l.title}</div>
              <div class="text-base-content/80">${l.summary}</div>
            </div>
          `).join('') : '<p class="text-xs text-base-content/60">本轮资源申请阶段已结算。</p>'}
        </div>
      `;
      return;
    }

    renderResourceForm(card, v);
    return;
  }

  if (v.phase === 'COUNCIL') {
    if (v.councilResolved) {
      card.innerHTML = `
        <div class="card-body p-4 space-y-2">
          <h3 class="text-sm font-bold text-primary flex items-center gap-1.5">
            <i data-lucide="gavel" class="w-4 h-4"></i> 议会表决结果
          </h3>
          <div class="alert alert-info alert-soft text-xs">${v.councilSummary}</div>
        </div>
      `;
      return;
    }
    if (!me.alive) {
      card.innerHTML = `<div class="card-body p-4 text-xs text-base-content/60 text-center">你已淘汰出局，本轮不可投票。</div>`;
      return;
    }
    if (me.statuses.shocked) {
      card.innerHTML = `<div class="card-body p-4 text-xs text-warning text-center font-semibold">你处于【意识震荡】状态，本轮议会不可投票。</div>`;
      return;
    }

    const aliveSeats = v.seats.filter((s) => s.alive);
    const curVote = v.mySubmission?.vote ?? 'abstain';
    card.innerHTML = `
      <div class="card-body p-4 space-y-3">
        <div class="flex items-center justify-between">
          <h3 class="text-sm font-bold flex items-center gap-1.5">
            <i data-lucide="gavel" class="w-4 h-4 text-primary"></i> 阶段 4 · 议会处决投票
          </h3>
          ${v.mySubmission?.vote ? '<span class="badge badge-success badge-soft badge-xs">已投票</span>' : ''}
        </div>
        <select id="pl-council-vote-select" class="select select-bordered select-sm w-full">
          <option value="abstain" ${curVote === 'abstain' ? 'selected' : ''}>弃权（不提名处决）</option>
          ${aliveSeats.map((s) => `<option value="${s.id}" ${String(curVote) === String(s.id) ? 'selected' : ''}>处决 ${s.seat}号 ${s.name}</option>`).join('')}
        </select>
        <button id="pl-btn-council-vote" class="btn btn-error btn-sm w-full">提交议会选票</button>
      </div>
    `;
    document.getElementById('pl-btn-council-vote').onclick = () => {
      const targetId = document.getElementById('pl-council-vote-select').value;
      sendAction({ type: 'SUBMIT_COUNCIL_VOTE', targetId });
    };
  }
}

function renderResourceForm(card, v) {
  const me = v.me;
  const alive = v.seats.filter((s) => s.alive);
  const allSeats = v.seats;
  const submitted = Boolean(v.mySubmission?.draft);
  const isPhys = me.faction === 'physicalism';
  const charId = me.characterId;

  const skillMeta = {
    searle: { label: 'Searle · 中文房间（实验室失败/大失败逆转）', needsTarget: false },
    descartes: { label: 'Descartes · 我思故我在（亮牌并+2碎片+1进度）', needsTarget: false },
    smart: { label: 'Smart · 同一论（复制元老院玩家本轮基础奖励）', needsTarget: true },
    putnam: { label: 'Putnam · 功能性保护（今晚免疫暗杀）', needsTarget: true },
    jackson: { label: 'Jackson · 知识论证（无视护盾查具体派别）', needsTarget: true },
    eccles: { label: 'Eccles · 意识震荡预登记（遇害时默认目标）', needsTarget: true },
  }[charId] || null;

  const searleCanTrigger = charId !== 'searle' || (
    me.thisRoundExplore?.location === 'laboratory' &&
    (me.thisRoundExplore.outcome === 'fail' || me.thisRoundExplore.outcome === 'crit_fail')
  );

  const canUseSkill = Boolean(
    skillMeta &&
    !me.statuses.shocked &&
    (!me.skillUsed || charId === 'eccles') &&
    (charId === 'searle' ? searleCanTrigger : !me.statuses.radiated)
  );

  const physIdSet = new Set((v.teammates || []).map((t) => t.id));
  const skillTargets = charId === 'smart'
    ? alive.filter((s) => !physIdSet.has(s.id))
    : alive;

  const usedEv = resDraft.evidenceChecks.length * 2 + resDraft.factionProbes.length;
  const remEv = Math.max(0, me.resources.evidence - usedEv);

  card.innerHTML = `
    <div class="card-body p-4 space-y-3">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-sm font-bold flex items-center gap-1.5">
          <i data-lucide="package" class="w-4 h-4 text-primary"></i> 【附 3】阶段 3B 电子申请信封
        </h3>
        ${submitted ? '<span class="badge badge-success badge-soft badge-xs">已提交</span>' : '<span class="badge badge-warning badge-soft badge-xs">待提交</span>'}
      </div>

      <div class="grid grid-cols-2 gap-2 text-xs">
        <div class="rounded-lg bg-base-200 px-3 py-2 flex justify-between"><span>持有证据/刺探</span><strong>${me.resources.evidence} (余 ${remEv})</strong></div>
        <div class="rounded-lg bg-base-200 px-3 py-2 flex justify-between"><span>防御令牌</span><strong>${me.resources.defense}</strong></div>
      </div>

      <!-- 1. 防御令牌 -->
      <div class="rounded-xl border border-base-300 p-3 space-y-1.5">
        <div class="text-xs font-bold">1. 使用 1 枚防御令牌保护（≥2枚同目标会过载）</div>
        <select id="pl-res-def" class="select select-bordered select-xs w-full" ${me.resources.defense < 1 ? 'disabled' : ''}>
          <option value="">不使用防御令牌</option>
          ${alive.map((s) => `<option value="${s.id}" ${resDraft.defenseTargetId === String(s.id) ? 'selected' : ''}>保护 ${s.seat}号 ${s.name}</option>`).join('')}
        </select>
      </div>

      <!-- 2. 证据查验 / 刺探派系 -->
      <div class="rounded-xl border border-base-300 p-3 space-y-2">
        <div class="text-xs font-bold">2. 证据查验（2 证据）${isPhys ? ' / 刺探派系（1 机会）' : ''}</div>
        <div id="pl-res-checks" class="space-y-1.5">
          ${resDraft.evidenceChecks.map((tgt, idx) => `
            <div class="flex items-center gap-1.5">
              <span class="badge badge-xs badge-outline shrink-0">查验</span>
              <select class="select select-bordered select-xs flex-1 pl-ev-tgt" data-idx="${idx}">
                ${allSeats.map((s) => `<option value="${s.id}" ${String(s.id) === String(tgt) ? 'selected' : ''}>${s.seat}号 ${s.name}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-ghost btn-xs text-error pl-del-ev" data-idx="${idx}">✕</button>
            </div>
          `).join('')}
          ${resDraft.factionProbes.map((prb, idx) => `
            <div class="flex items-center gap-1 flex-wrap bg-base-200 p-1.5 rounded-lg">
              <span class="badge badge-xs badge-error badge-soft">刺探</span>
              <select class="select select-bordered select-xs flex-1 pl-prb-t1" data-idx="${idx}">
                ${allSeats.map((s) => `<option value="${s.id}" ${String(s.id) === String(prb.target1Id) ? 'selected' : ''}>${s.seat}号</option>`).join('')}
              </select>
              <span class="text-[11px]">vs</span>
              <select class="select select-bordered select-xs flex-1 pl-prb-t2" data-idx="${idx}">
                ${allSeats.map((s) => `<option value="${s.id}" ${String(s.id) === String(prb.target2Id) ? 'selected' : ''}>${s.seat}号</option>`).join('')}
              </select>
              <button type="button" class="btn btn-ghost btn-xs text-error pl-del-prb" data-idx="${idx}">✕</button>
            </div>
          `).join('')}
        </div>
        <div class="flex flex-wrap gap-1.5">
          <button type="button" id="pl-btn-add-ev" class="btn btn-outline btn-xs" ${remEv < 2 ? 'disabled' : ''}>+ 2证据查验</button>
          ${isPhys ? `<button type="button" id="pl-btn-add-prb" class="btn btn-outline btn-error btn-xs" ${remEv < 1 ? 'disabled' : ''}>+ 刺探派系</button>` : ''}
        </div>
      </div>

      <!-- 3. 角色专属技能 -->
      ${skillMeta ? `
        <div class="rounded-xl border border-base-300 p-3 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold">3. ${skillMeta.label}</span>
            <span class="badge badge-xs ${canUseSkill ? 'badge-success' : 'badge-ghost'} badge-soft">${canUseSkill ? '可用' : '不可用'}</span>
          </div>
          <label class="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" id="pl-res-skill-chk" class="checkbox checkbox-xs checkbox-primary" ${resDraft.skillEnabled ? 'checked' : ''} ${canUseSkill ? '' : 'disabled'} />
            <span>本轮申请发动此技能</span>
          </label>
          ${skillMeta.needsTarget ? `
            <select id="pl-res-skill-tgt" class="select select-bordered select-xs w-full" ${canUseSkill && resDraft.skillEnabled ? '' : 'disabled'}>
              <option value="">请选择目标玩家</option>
              ${skillTargets.map((s) => `<option value="${s.id}" ${resDraft.skillTargetId === String(s.id) ? 'selected' : ''}>${s.seat}号 ${s.name}</option>`).join('')}
            </select>
          ` : ''}
        </div>
      ` : ''}

      <button id="pl-btn-submit-res" class="btn btn-primary btn-sm w-full">提交阶段 3B 电子信封（无操作也可提交）</button>
    </div>
  `;

  document.getElementById('pl-res-def').onchange = (e) => {
    resDraft.defenseTargetId = e.target.value;
  };
  document.getElementById('pl-btn-add-ev').onclick = () => {
    resDraft.evidenceChecks.push(String(allSeats[0]?.id || 1));
    renderResourceForm(card, v);
  };
  document.getElementById('pl-btn-add-prb')?.addEventListener('click', () => {
    const a = String(allSeats[0]?.id || 1);
    const b = String(allSeats[1]?.id || 2);
    resDraft.factionProbes.push({ target1Id: a, target2Id: b });
    renderResourceForm(card, v);
  });
  card.querySelectorAll('.pl-ev-tgt').forEach((sel) => {
    sel.onchange = () => { resDraft.evidenceChecks[Number(sel.dataset.idx)] = sel.value; };
  });
  card.querySelectorAll('.pl-del-ev').forEach((btn) => {
    btn.onclick = () => {
      resDraft.evidenceChecks.splice(Number(btn.dataset.idx), 1);
      renderResourceForm(card, v);
    };
  });
  card.querySelectorAll('.pl-prb-t1').forEach((sel) => {
    sel.onchange = () => { resDraft.factionProbes[Number(sel.dataset.idx)].target1Id = sel.value; };
  });
  card.querySelectorAll('.pl-prb-t2').forEach((sel) => {
    sel.onchange = () => { resDraft.factionProbes[Number(sel.dataset.idx)].target2Id = sel.value; };
  });
  card.querySelectorAll('.pl-del-prb').forEach((btn) => {
    btn.onclick = () => {
      resDraft.factionProbes.splice(Number(btn.dataset.idx), 1);
      renderResourceForm(card, v);
    };
  });

  const chk = document.getElementById('pl-res-skill-chk');
  if (chk) {
    chk.onchange = () => {
      resDraft.skillEnabled = chk.checked;
      renderResourceForm(card, v);
    };
  }
  const skTgt = document.getElementById('pl-res-skill-tgt');
  if (skTgt) {
    skTgt.onchange = () => { resDraft.skillTargetId = skTgt.value; };
  }

  document.getElementById('pl-btn-submit-res').onclick = () => {
    const skillMap = {
      searle: 'searle',
      descartes: 'descartes',
      smart: 'smart',
      putnam: 'putnam',
      jackson: 'jackson',
      eccles: 'eccles_preset',
    };
    const stype = skillMap[charId];
    const skillAction = resDraft.skillEnabled && stype
      ? { skillType: stype, targetId: resDraft.skillTargetId ? Number(resDraft.skillTargetId) : undefined }
      : null;
    sendAction({
      type: 'SUBMIT_RESOURCE',
      defenseTargetId: resDraft.defenseTargetId ? Number(resDraft.defenseTargetId) : null,
      evidenceCheckTargetIds: resDraft.evidenceChecks.map(Number),
      factionProbes: resDraft.factionProbes.map((p) => ({
        target1Id: Number(p.target1Id),
        target2Id: Number(p.target2Id),
      })),
      skillAction,
    });
  };
}

function renderIdentityTab() {
  const v = playerView;
  const me = v.me;
  const idCard = document.getElementById('pl-identity-card');
  const tmCard = document.getElementById('pl-teammates-card');

  if (!v.gameStarted) {
    idCard.innerHTML = `<div class="card-body p-4 text-xs text-base-content/60">等待 GM 分配身份...</div>`;
    tmCard.classList.add('hidden');
  } else if (!identityUnlocked) {
    idCard.innerHTML = `
      <div class="card-body p-6 text-center space-y-3">
        <div class="w-12 h-12 rounded-2xl bg-primary/15 text-primary grid place-items-center mx-auto">
          <i data-lucide="lock" class="w-6 h-6"></i>
        </div>
        <h3 class="text-sm font-bold">防窥保护已锁定</h3>
        <p class="text-xs text-base-content/65">确认周围无人窥视后点击解锁查看你的角色卡、派别与个人资源。切屏或锁屏将自动重新上锁。</p>
        <button id="pl-btn-unlock-id" class="btn btn-primary btn-sm mx-auto">点击解锁查看身份</button>
      </div>
    `;
    tmCard.classList.add('hidden');
    document.getElementById('pl-btn-unlock-id').onclick = () => {
      identityUnlocked = true;
      renderIdentityTab();
      refreshIcons();
    };
  } else {
    const f = FACTIONS[me.faction];
    const statuses = [];
    if (me.statuses.radiated) statuses.push('<span class="badge badge-error badge-soft badge-xs">辐射禁技</span>');
    if (me.statuses.shortCircuit) statuses.push('<span class="badge badge-warning badge-soft badge-xs">防御短路</span>');
    if (me.statuses.shocked) statuses.push('<span class="badge badge-warning badge-soft badge-xs">意识震荡</span>');

    idCard.innerHTML = `
      <div class="card-body p-4 space-y-3">
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="badge badge-xs font-semibold ${f?.badgeClass || ''}">${me.factionName} · ${me.campName}</span>
            <h3 class="text-lg font-extrabold mt-1">${me.zhName} <span class="text-xs font-normal opacity-70">${me.enName}</span></h3>
          </div>
          <button id="pl-btn-lock-id" class="btn btn-ghost btn-xs gap-1"><i data-lucide="eye-off" class="w-3.5 h-3.5"></i> 上锁</button>
        </div>
        <p class="text-xs text-base-content/75">${me.factionSummary}</p>
        <div class="grid grid-cols-2 gap-2 text-xs">
          <div class="rounded-lg bg-base-200 px-3 py-2 flex justify-between"><span>当前证据</span><strong>${me.resources.evidence}</strong></div>
          <div class="rounded-lg bg-base-200 px-3 py-2 flex justify-between"><span>防御令牌</span><strong>${me.resources.defense}</strong></div>
        </div>
        ${statuses.length ? `<div class="flex flex-wrap gap-1.5">${statuses.join('')}</div>` : ''}
        <div class="rounded-xl bg-base-200/80 border border-base-300 p-3 space-y-1 text-xs">
          <div class="font-bold">技能：${me.skillName || '无特殊主动技能'} ${me.skillName ? `(${me.skillUsed ? '已使用' : '可用'})` : ''}</div>
          <div class="text-base-content/80">${me.skillDesc}</div>
        </div>
        <div class="text-[11px] text-base-content/60 border-t border-base-300 pt-2">${me.philosophyNote}</div>
      </div>
    `;
    document.getElementById('pl-btn-lock-id').onclick = () => {
      identityUnlocked = false;
      renderIdentityTab();
      refreshIcons();
    };

    if (v.teammates && v.teammates.length) {
      tmCard.classList.remove('hidden');
      tmCard.innerHTML = `
        <div class="card-body p-4 space-y-2">
          <h4 class="text-xs font-bold text-rose-500 uppercase tracking-wider">自由卫队 · 队友通讯录</h4>
          <div class="space-y-1 text-xs">
            ${v.teammates.map((t) => `
              <div class="flex items-center justify-between bg-base-200 rounded-lg px-2.5 py-1.5">
                <span><strong>${t.seat}号 ${t.name}</strong> · ${t.zhName}${t.isMe ? ' (你)' : ''}</span>
                <span class="badge badge-xs ${t.alive ? 'badge-success' : 'badge-ghost'} badge-soft">${t.alive ? '存活' : '已淘汰'}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else {
      tmCard.classList.add('hidden');
    }
  }

  const logsBox = document.getElementById('pl-private-logs');
  const logs = me.privateLogs || [];
  logsBox.innerHTML = logs.length
    ? logs.map((l) => `
        <div class="rounded-xl bg-base-200 border border-base-300 p-3 space-y-1 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="badge badge-xs badge-primary badge-soft">${l.tag}</span>
            <span class="text-[11px] text-base-content/55">第 ${l.round} 轮</span>
          </div>
          <div class="font-bold">${l.title}</div>
          <div class="text-base-content/80">${l.summary}</div>
        </div>
      `).join('')
    : '<p class="text-xs text-base-content/55">暂无个人密函记录。</p>';
}

function getNotesKey() {
  return `empire6767_notes_${roomCode}_${boundSeat || 0}`;
}

function loadNotes() {
  try {
    return JSON.parse(localStorage.getItem(getNotesKey()) || '{}');
  } catch {
    return {};
  }
}

function saveNotes(notes) {
  try {
    localStorage.setItem(getNotesKey(), JSON.stringify(notes));
  } catch {
    // ignore
  }
}

function renderSeatsTab() {
  const v = playerView;
  const revCard = document.getElementById('pl-faction-reveal-card');
  if (v.revealedFactionCounts) {
    const c = v.revealedFactionCounts;
    revCard.classList.remove('hidden');
    revCard.textContent = `机密档案揭晓（存活人数）：实体二元论 ${c.substance} · 属性二元论 ${c.property} · 自由卫队 ${c.physicalism}`;
  } else {
    revCard.classList.add('hidden');
  }

  const notes = loadNotes();
  const tagChoices = ['', '实体?', '属性?', '自由卫队?', '可信'];
  document.getElementById('pl-seats-list').innerHTML = (v.seats || []).map((s) => {
    const note = notes[s.seat] || { tag: '', memo: '' };
    return `
      <div class="rounded-xl border border-base-300 bg-base-200/60 p-2.5 space-y-1.5 ${s.alive ? '' : 'opacity-50'}">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="badge badge-neutral badge-xs font-bold">${s.seat}号</span>
            <strong class="text-xs truncate">${s.name}</strong>
            ${s.revealedLabel ? `<span class="badge badge-primary badge-soft badge-xs">${s.revealedLabel}</span>` : ''}
          </div>
          <span class="badge badge-xs ${s.alive ? 'badge-success' : 'badge-ghost'} badge-soft">${s.alive ? '存活' : '已淘汰'}</span>
        </div>
        <div class="flex items-center gap-1.5">
          <select class="select select-bordered select-xs w-28 pl-note-tag" data-seat="${s.seat}">
            ${tagChoices.map((tc) => `<option value="${tc}" ${note.tag === tc ? 'selected' : ''}>${tc || '标记嫌疑...'}</option>`).join('')}
          </select>
          <input type="text" class="input input-bordered input-xs flex-1 pl-note-memo" data-seat="${s.seat}" value="${note.memo.replace(/"/g, '&quot;')}" placeholder="随身推理笔记..." />
        </div>
      </div>
    `;
  }).join('');

  document.querySelectorAll('.pl-note-tag').forEach((sel) => {
    sel.onchange = () => {
      const cur = loadNotes();
      cur[sel.dataset.seat] = { ...(cur[sel.dataset.seat] || {}), tag: sel.value };
      saveNotes(cur);
    };
  });
  document.querySelectorAll('.pl-note-memo').forEach((inp) => {
    inp.oninput = () => {
      const cur = loadNotes();
      cur[inp.dataset.seat] = { ...(cur[inp.dataset.seat] || {}), memo: inp.value };
      saveNotes(cur);
    };
  });
}

function renderRulesTab(query = '') {
  const q = query.trim().toLowerCase();
  const chars = CHARACTERS.filter(
    (c) => !q || c.zhName.toLowerCase().includes(q) || c.enName.toLowerCase().includes(q) || (c.skillDesc || '').toLowerCase().includes(q)
  );
  const terms = PHILOSOPHY_GLOSSARY.filter(
    (t) => !q || t.term.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q)
  );
  document.getElementById('pl-rules-codex').innerHTML = [
    ...chars.map((c) => {
      const f = FACTIONS[c.faction];
      return `
        <div class="rounded-lg bg-base-200 border border-base-300 p-2.5 text-xs space-y-1">
          <div class="flex justify-between gap-2">
            <strong>${c.zhName} · ${c.enName}</strong>
            <span class="badge badge-xs ${f.badgeClass}">${f.name}</span>
          </div>
          <div class="text-base-content/75">${c.skillName ? `<strong>${c.skillName}：</strong>` : ''}${c.skillDesc}</div>
        </div>
      `;
    }),
    ...terms.map((t) => `
      <div class="rounded-lg bg-base-200/70 border border-base-300 p-2.5 text-xs space-y-0.5">
        <strong class="text-primary">${t.term}</strong>
        <div class="text-base-content/75">${t.desc}</div>
      </div>
    `),
  ].join('');
}

document.getElementById('pl-rules-search')?.addEventListener('input', (e) => {
  renderRulesTab(e.target.value);
});

document.querySelectorAll('.pl-nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    document.querySelectorAll('.pl-nav-btn').forEach((b) => {
      const on = b.dataset.tab === activeTab;
      b.classList.toggle('active', on);
      b.classList.toggle('text-primary', on);
      b.classList.toggle('bg-primary/10', on);
      b.classList.toggle('text-base-content/65', !on);
    });
    document.querySelectorAll('.pl-tab-panel').forEach((p) => {
      p.classList.toggle('hidden', p.id !== `pl-tab-${activeTab}`);
    });
  });
});

// 切屏或锁屏时自动上锁身份卡
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && identityUnlocked) {
    identityUnlocked = false;
    if (playerView) {
      renderIdentityTab();
      refreshIcons();
    }
  }
});

if (roomCode) {
  connectToRoom(roomCode);
}
refreshIcons();
