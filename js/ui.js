/**
 * 《哲人帝国 6767》GM 控制台 UI 交互与状态绑定 (Tailwind CSS + DaisyUI + Lucide)
 */

import {
  FACTIONS,
  PLAYER_PRESETS,
  CHARACTERS,
  LOCATIONS,
  PUBLIC_MISSIONS,
  PHILOSOPHY_GLOSSARY,
  PHASE_GUIDES,
} from './data.js?v=20261210v7';

import {
  PHASES,
  PHASE_LABELS,
  createInitialState,
  cloneState,
  setupGame,
  startRoundOne,
  resolveNightAssassination,
  triggerEcclesShock,
  enterDawnPhase,
  resolveDawnSetup,
  enterExplorePhase,
  resolveExploration,
  enterResourcePhase,
  resolveResourcePhase,
  evaluatePublicMission,
  enterCouncilPhase,
  resolveCouncilVote,
  advanceToNextRound,
  syncWinner,
  addLog,
} from './engine.js?v=20261210v7';

const STATE_KEY = 'empire6767_gm_state_v1';
const PUBLIC_SNAPSHOT_KEY = 'empire6767_public_snapshot';
const THEME_KEY = 'empire6767_theme';
const CHANNEL_NAME = 'empire6767_sync';
const broadcastChannel = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL_NAME) : null;

let state = loadState();
let historyStack = [];
let privacyMode = false;
let scriptCollapsed = false;

function refreshIcons() {
  if (window.lucide?.createIcons) {
    window.lucide.createIcons();
  }
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('btn-theme-toggle');
  if (btn) {
    btn.innerHTML = `<i data-lucide="${theme === 'empire-dark' ? 'sun' : 'moon'}" class="w-4 h-4"></i><span class="hidden sm:inline" id="theme-label">${theme === 'empire-dark' ? '浅色' : '深色'}</span>`;
  }
  refreshIcons();
}

applyTheme(localStorage.getItem(THEME_KEY) || 'empire-light');

function sanitizeLoadedState(st) {
  if (!st || typeof st !== 'object') return createInitialState();
  st.customMissions = cloneState(PUBLIC_MISSIONS);
  delete st.customEvents;
  if (!st.publicPool) {
    st.publicPool = { fragmentsRemainder: 0, virusesRemainder: 0, totalFragments: 0, totalViruses: 0 };
  } else if (typeof st.publicPool.virusesRemainder !== 'number') {
    st.publicPool.virusesRemainder = 0;
  }
  if (st.roundState) {
    delete st.roundState.eventCard;
    delete st.roundState.useSabotageToken;
  }
  if (Array.isArray(st.players)) {
    st.players.forEach((p) => {
      if (p.resources) {
        delete p.resources.fragments;
        delete p.resources.virus;
      }
    });
  }
  return st;
}

function loadState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (raw) return sanitizeLoadedState(JSON.parse(raw));
  } catch {
    // ignore
  }
  return createInitialState();
}

function saveAndSync(pushUndo = false, prevState = null) {
  if (pushUndo && prevState) {
    historyStack.push(prevState);
    if (historyStack.length > 30) historyStack.shift();
  }
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
  const snap = buildPublicSnapshot(state);
  try {
    localStorage.setItem(PUBLIC_SNAPSHOT_KEY, JSON.stringify(snap));
  } catch {
    // ignore
  }
  if (broadcastChannel) broadcastChannel.postMessage(snap);
  renderAll();
}

function commitState(nextState) {
  const prev = cloneState(state);
  state = nextState;
  saveAndSync(true, prev);
}

function buildPublicSnapshot(st) {
  const rs = st.roundState;
  return {
    round: st.round,
    phase: st.phase,
    platoProgress: st.platoProgress,
    platoTarget: st.platoTarget,
    winner: st.winner,
    headline: st.publicBroadcast?.headline || PHASE_LABELS[st.phase],
    dawnReport: st.publicBroadcast?.dawnReport || '',
    revealedFactionCounts: st.publicBroadcast?.revealedFactionCounts || null,
    missionText: rs.missionTriggered && rs.mission
      ? `${rs.mission.title}（${rs.mission.zhTitle}）：${rs.mission.conditionText} → ${rs.mission.rewardText}`
      : '本轮未触发公共任务',
    exploreResolved: Boolean(rs.exploreResolved),
    activeDecrees: rs.activeDecrees,
    seats: st.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      alive: p.alive,
      revealed: p.revealed,
      revealedLabel: p.revealed ? `${p.zhName} (${FACTIONS[p.faction].name})` : '',
    })),
  };
}

// ============================================================
// 全局渲染
// ============================================================
function renderAll() {
  renderTopBar();
  renderStepper();
  renderVictoryBanner();
  renderGuideCard();
  renderActiveMissionBanner();
  renderPhaseActionPanel();
  renderRoster();
  renderLogs();
  document.getElementById('btn-undo').disabled = historyStack.length === 0;
  refreshIcons();
}

function renderTopBar() {
  document.getElementById('hud-round').textContent = state.gameStarted
    ? state.round > 0 ? `第 ${state.round} 轮` : '开局准备'
    : '未开始';
  document.getElementById('hud-phase').textContent = PHASE_LABELS[state.phase] || state.phase;
  document.getElementById('hud-plato').textContent = `${state.platoProgress} / ${state.platoTarget}`;

  const pct = state.platoTarget > 0 ? Math.min(100, Math.round((state.platoProgress / state.platoTarget) * 100)) : 0;
  document.getElementById('hud-plato-bar').value = pct;

  const poolRemEl = document.getElementById('hud-pool-rem');
  if (poolRemEl) {
    const fRem = state.publicPool?.fragmentsRemainder || 0;
    const vRem = state.publicPool?.virusesRemainder || 0;
    const totalF = state.publicPool?.totalFragments || 0;
    const totalV = state.publicPool?.totalViruses || 0;
    poolRemEl.textContent = `池余留 碎片 ${fRem}/2 · 病毒 ${vRem}/2`;
    poolRemEl.title = `累计注入数据碎片 ${totalF} 份，累计注入病毒 ${totalV} 份`;
  }

  const sub = state.players.filter((p) => p.alive && p.faction === 'substance').length;
  const prop = state.players.filter((p) => p.alive && p.faction === 'property').length;
  const phys = state.players.filter((p) => p.alive && p.faction === 'physicalism').length;
  document.getElementById('hud-factions').innerHTML = `
    <div class="rounded-lg bg-base-200 px-2.5 py-1.5 text-center">
      <div class="text-[11px] text-base-content/60">实体论</div>
      <div class="text-lg font-bold tabular-nums text-blue-600">${sub}</div>
    </div>
    <div class="rounded-lg bg-base-200 px-2.5 py-1.5 text-center">
      <div class="text-[11px] text-base-content/60">属性论</div>
      <div class="text-lg font-bold tabular-nums text-purple-600">${prop}</div>
    </div>
    <div class="rounded-lg bg-base-200 px-2.5 py-1.5 text-center">
      <div class="text-[11px] text-base-content/60">自由卫队</div>
      <div class="text-lg font-bold tabular-nums text-rose-600">${phys}</div>
    </div>
  `;
}

function renderStepper() {
  const curIdx = PHASES.indexOf(state.phase);
  document.querySelectorAll('#phase-stepper .step').forEach((el) => {
    const idx = PHASES.indexOf(el.dataset.step);
    el.classList.toggle('step-primary', idx >= 0 && idx <= curIdx);
  });
}

function renderActiveMissionBanner() {
  const banner = document.getElementById('active-mission-banner');
  if (!banner) return;
  const rs = state.roundState;
  const showPhases = ['DAWN', 'EXPLORE', 'RESOURCE', 'COUNCIL'];
  if (!state.gameStarted || !showPhases.includes(state.phase) || !rs.missionTriggered || !rs.mission) {
    banner.classList.add('hidden');
    return;
  }

  const n = state.players.filter((p) => p.alive).length;
  const threshold = Math.floor(n / 2) + 1;
  const m = rs.mission;
  let statusBadge = '<span class="badge badge-warning badge-soft badge-sm font-semibold">进行中</span>';
  if (rs.missionCompleted) {
    statusBadge = '<span class="badge badge-success badge-soft badge-sm font-semibold">已达成</span>';
  } else if (rs.resourceResolved) {
    statusBadge = '<span class="badge badge-ghost badge-sm">未达成</span>';
  }

  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div class="card-body p-4 gap-1.5">
      <div class="flex items-center justify-between gap-2">
        <div class="font-bold text-sm flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
          <i data-lucide="target" class="w-4 h-4"></i> 本轮激活公共任务：${m.zhTitle}（${m.title}）
        </div>
        ${statusBadge}
      </div>
      <div class="text-xs"><strong>达成条件：</strong>${m.conditionText}（当前存活 ${n} 人，<code>⌊n/2⌋ + 1 = ${threshold}</code>）</div>
      <div class="text-xs text-base-content/70"><strong>任务奖励：</strong>${m.rewardText}</div>
    </div>
  `;
}

function renderVictoryBanner() {
  const banner = document.getElementById('victory-banner');
  if (!state.winner || state.sandboxContinue) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden', 'alert-info', 'alert-error');
  banner.classList.add(state.winner.camp === 'physicalists' ? 'alert-error' : 'alert-info');
  banner.innerHTML = `
    <i data-lucide="trophy" class="w-6 h-6 shrink-0"></i>
    <div class="flex-1">
      <h3 class="font-bold text-base">游戏结束 · ${state.winner.campName} 获胜！</h3>
      <p class="text-xs opacity-85">${state.winner.reason}</p>
    </div>
    <div class="flex gap-2">
      <button class="btn btn-sm btn-outline" id="btn-continue-sandbox">继续沙盒推演</button>
      <button class="btn btn-sm btn-primary" id="btn-goto-logs">查看战报日志</button>
    </div>
  `;
  document.getElementById('btn-continue-sandbox').onclick = () => {
    state.sandboxContinue = true;
    saveAndSync(false);
  };
  document.getElementById('btn-goto-logs').onclick = () => {
    switchTab('print');
  };
}

function renderGuideCard() {
  const g = PHASE_GUIDES[state.phase] || PHASE_GUIDES.SETUP;
  document.getElementById('guide-phase-badge').textContent = PHASE_LABELS[state.phase] || state.phase;
  document.getElementById('guide-title').textContent = g.title;
  document.getElementById('guide-subtitle').textContent = g.subtitle;
  document.getElementById('guide-script-text').textContent = g.script;
  document.getElementById('guide-checklist').innerHTML = g.checklist.map((item) => `<li>${item}</li>`).join('');
  document.getElementById('guide-script-body').classList.toggle('hidden', scriptCollapsed);
}

// ============================================================
// 阶段主操作面板渲染
// ============================================================
function renderPhaseActionPanel() {
  const container = document.getElementById('phase-action-container');

  if (!state.gameStarted) {
    renderSetupCreator(container);
    return;
  }

  switch (state.phase) {
    case 'SETUP':
      renderSetupReady(container);
      break;
    case 'NIGHT':
      renderNightPanel(container);
      break;
    case 'DAWN':
      renderDawnPanel(container);
      break;
    case 'EXPLORE':
      renderExplorePanel(container);
      break;
    case 'RESOURCE':
      renderResourcePanel(container);
      break;
    case 'COUNCIL':
      renderCouncilPanel(container);
      break;
  }
}

function renderSetupCreator(container) {
  const defaultCount = 10;
  const preset = PLAYER_PRESETS[defaultCount];

  container.innerHTML = `
    <div class="card-body p-5 gap-4">
      <div>
        <h2 class="text-lg font-bold flex items-center gap-2">
          <i data-lucide="settings-2" class="w-5 h-5 text-primary"></i> 新建对局 · 座位与身份分配
        </h2>
        <p class="text-xs text-base-content/60 mt-0.5">支持 8–16 人推荐配置、自定义人数与线下实体牌手动录牌</p>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <label class="form-control w-full">
          <span class="label-text text-xs font-semibold mb-1">玩家总人数</span>
          <input type="number" id="setup-count" min="6" max="18" value="${defaultCount}" class="input input-bordered input-sm w-full tabular-nums" />
        </label>
        <label class="form-control w-full">
          <span class="label-text text-xs font-semibold mb-1 text-blue-600">实体二元论</span>
          <input type="number" id="setup-sub" min="1" max="6" value="${preset.substance}" class="input input-bordered input-sm w-full tabular-nums" />
        </label>
        <label class="form-control w-full">
          <span class="label-text text-xs font-semibold mb-1 text-purple-600">属性二元论</span>
          <input type="number" id="setup-prop" min="1" max="6" value="${preset.property}" class="input input-bordered input-sm w-full tabular-nums" />
        </label>
        <label class="form-control w-full">
          <span class="label-text text-xs font-semibold mb-1 text-rose-600">自由卫队</span>
          <input type="number" id="setup-phys" min="1" max="7" value="${preset.physicalism}" class="input input-bordered input-sm w-full tabular-nums" />
        </label>
      </div>

      <div class="rounded-xl bg-base-200 border border-base-300 p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <label class="flex items-center gap-2.5 cursor-pointer">
            <input type="checkbox" id="setup-manual-mode" class="toggle toggle-primary toggle-sm" />
            <span class="text-sm font-semibold">线下实体发牌手动录入模式</span>
          </label>
          <button type="button" id="btn-setup-autofill" class="btn btn-outline btn-xs gap-1 hidden">
            <i data-lucide="shuffle" class="w-3.5 h-3.5"></i> 随机不重复预填
          </button>
        </div>
        <div id="setup-seats-box"></div>
      </div>

      <div>
        <button id="btn-create-game" class="btn btn-primary gap-2">
          <i data-lucide="play" class="w-4 h-4"></i> 生成中枢议会并进入首夜互认
        </button>
      </div>
    </div>
  `;

  const countInput = document.getElementById('setup-count');
  const subInput = document.getElementById('setup-sub');
  const propInput = document.getElementById('setup-prop');
  const physInput = document.getElementById('setup-phys');
  const manualChk = document.getElementById('setup-manual-mode');
  const autofillBtn = document.getElementById('btn-setup-autofill');
  const seatsBox = document.getElementById('setup-seats-box');

  function syncCharacterUniqueness() {
    const selects = [...document.querySelectorAll('.setup-player-char')];
    if (!selects.length) return;

    const chosenBy = new Map();
    selects.forEach((sel, idx) => {
      if (sel.value) chosenBy.set(sel.value, idx + 1);
    });

    selects.forEach((sel, idx) => {
      const seatNum = idx + 1;
      [...sel.options].forEach((opt) => {
        if (!opt.value) return;
        const ownerSeat = chosenBy.get(opt.value);
        const baseLabel = opt.dataset.baseLabel || opt.textContent;
        opt.dataset.baseLabel = baseLabel;
        if (ownerSeat && ownerSeat !== seatNum) {
          opt.disabled = true;
          opt.textContent = `${baseLabel}（已由 ${ownerSeat}号 选用）`;
        } else {
          opt.disabled = false;
          opt.textContent = baseLabel;
        }
      });
    });

    const counts = { substance: 0, property: 0, physicalism: 0 };
    let selectedCount = 0;
    selects.forEach((sel) => {
      if (!sel.value) return;
      const ch = CHARACTERS.find((c) => c.id === sel.value);
      if (ch) {
        counts[ch.faction] += 1;
        selectedCount += 1;
      }
    });
    if (selectedCount === selects.length) {
      subInput.value = counts.substance;
      propInput.value = counts.property;
      physInput.value = counts.physicalism;
    }
  }

  function renderSeatInputs() {
    const n = Math.max(6, Math.min(18, Number(countInput.value) || 8));
    const isManual = manualChk.checked;
    autofillBtn.classList.toggle('hidden', !isManual);
    const charOptions = [
      '<option value="">-- 请选择角色（不可重复） --</option>',
      ...CHARACTERS.map(
        (c) => `<option value="${c.id}">[${FACTIONS[c.faction].name}] ${c.zhName} (${c.enName})</option>`
      ),
    ].join('');

    let html = '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">';
    for (let i = 1; i <= n; i += 1) {
      html += `
        <div class="rounded-lg bg-base-100 border border-base-300 p-2.5 space-y-1.5">
          <div class="text-[11px] font-bold text-base-content/60">#${i} 号座位</div>
          <input type="text" class="input input-bordered input-xs w-full setup-player-name" value="${i}号玩家" />
          ${isManual ? `<select class="select select-bordered select-xs w-full setup-player-char">${charOptions}</select>` : ''}
        </div>`;
    }
    html += '</div>';
    seatsBox.innerHTML = html;

    if (isManual) {
      document.querySelectorAll('.setup-player-char').forEach((sel) => {
        sel.addEventListener('change', syncCharacterUniqueness);
      });
      syncCharacterUniqueness();
    }
  }

  autofillBtn.onclick = () => {
    const selects = [...document.querySelectorAll('.setup-player-char')];
    const pool = CHARACTERS.map((c) => c.id).sort(() => Math.random() - 0.5);
    selects.forEach((sel, idx) => {
      sel.value = pool[idx] || '';
    });
    syncCharacterUniqueness();
  };

  countInput.addEventListener('change', () => {
    const n = Number(countInput.value);
    if (PLAYER_PRESETS[n]) {
      subInput.value = PLAYER_PRESETS[n].substance;
      propInput.value = PLAYER_PRESETS[n].property;
      physInput.value = PLAYER_PRESETS[n].physicalism;
    }
    renderSeatInputs();
  });
  manualChk.addEventListener('change', renderSeatInputs);
  renderSeatInputs();

  document.getElementById('btn-create-game').onclick = () => {
    try {
      const n = Number(countInput.value);
      const counts = {
        substance: Number(subInput.value),
        property: Number(propInput.value),
        physicalism: Number(physInput.value),
      };
      const names = [...document.querySelectorAll('.setup-player-name')].map((el) => el.value);
      let assigned = null;
      if (manualChk.checked) {
        assigned = [...document.querySelectorAll('.setup-player-char')].map((el) => el.value);
        if (assigned.some((id) => !id)) {
          throw new Error('手动录入模式下，请为每一位玩家选择角色');
        }
        if (new Set(assigned).size !== assigned.length) {
          throw new Error('同一局游戏中每个角色只能出现一次，请检查重复选择');
        }
      }

      const next = setupGame(state, {
        playerCount: n,
        counts,
        playerNames: names,
        assignedCharacterIds: assigned,
      });
      commitState(next);
    } catch (err) {
      alert(err.message);
    }
  };
}

function renderSetupReady(container) {
  const physList = state.players.filter((p) => p.faction === 'physicalism');
  container.innerHTML = `
    <div class="card-body p-5 gap-4">
      <h2 class="text-lg font-bold flex items-center gap-2">
        <i data-lucide="moon-star" class="w-5 h-5 text-primary"></i> 准备阶段 · 自由卫队首夜互认
      </h2>
      <div class="alert alert-warning alert-soft text-xs">
        <i data-lucide="info" class="w-4 h-4 shrink-0"></i>
        <span><strong>GM 核对：</strong>请让全体玩家闭眼，唤醒以下 <strong>自由卫队</strong> 成员睁眼互相确认身份，确认完毕后全员闭眼并进入第 1 轮。</span>
      </div>
      <div class="rounded-xl bg-base-200 border border-base-300 p-4 privacy-secret space-y-2">
        <h4 class="text-xs font-bold text-rose-600 uppercase tracking-wider">本局自由卫队（Physicalists）名单</h4>
        <ul class="space-y-1 text-sm">
          ${physList.map((p) => `<li><strong>${p.seat}号 ${p.name}</strong> — ${p.zhName} (${p.enName})</li>`).join('')}
        </ul>
      </div>
      <div>
        <button id="btn-start-r1" class="btn btn-primary gap-2">
          <i data-lucide="arrow-right" class="w-4 h-4"></i> 首夜互认完成，进入第 1 轮
        </button>
      </div>
    </div>
  `;
  document.getElementById('btn-start-r1').onclick = () => commitState(startRoundOne(state));
}

function renderNightPanel(container) {
  const rs = state.roundState;
  const alivePlayers = state.players.filter((p) => p.alive);
  const alivePhys = alivePlayers.filter((p) => p.faction === 'physicalism');

  if (state.round === 1 && !rs.nightResolved) {
    container.innerHTML = `
      <div class="card-body p-5 gap-4">
        <h2 class="text-lg font-bold flex items-center gap-2">
          <i data-lucide="moon" class="w-5 h-5 text-primary"></i> 第 1 轮 · 夜晚暗杀（首夜禁刀）
        </h2>
        <div class="alert alert-success alert-soft text-sm">
          <i data-lucide="shield-check" class="w-4 h-4 shrink-0"></i>
          <span>根据规则，<strong>首个夜晚不可发动暗杀</strong>。请确认流程后直接推进至第 1 轮黎明阶段。</span>
        </div>
        <div>
          <button id="btn-first-night-dawn" class="btn btn-primary gap-2">
            <i data-lucide="sunrise" class="w-4 h-4"></i> 跳过首夜暗杀，进入第 1 轮黎明
          </button>
        </div>
      </div>
    `;
    document.getElementById('btn-first-night-dawn').onclick = () => {
      let next = resolveNightAssassination(state, { targetId: null });
      next = enterDawnPhase(next);
      commitState(next);
    };
    return;
  }

  const protectedSummary = Object.entries(rs.pendingProtectionIds || {})
    .map(([id, cnt]) => {
      const p = state.players.find((x) => x.id === Number(id));
      return p ? `${p.seat}号(${cnt}枚${cnt >= 2 ? ' 过载失效' : ''})` : '';
    })
    .filter(Boolean)
    .join('、');

  const specialSummary = (rs.pendingSpecialProtections || [])
    .map((s) => {
      const p = state.players.find((x) => x.id === s.targetPlayerId);
      return p ? `${p.seat}号(${s.skillName})` : '';
    })
    .filter(Boolean)
    .join('、');

  container.innerHTML = `
    <div class="card-body p-5 gap-4">
      <h2 class="text-lg font-bold flex items-center gap-2">
        <i data-lucide="moon" class="w-5 h-5 text-primary"></i> 第 ${state.round} 轮 · 夜晚暗杀结算
      </h2>

      <div class="rounded-xl bg-base-200 border border-base-300 p-3.5 text-xs space-y-1 privacy-secret">
        <div class="font-bold text-base-content/80 flex items-center gap-1.5">
          <i data-lucide="shield" class="w-3.5 h-3.5 text-primary"></i> 上轮资源阶段记录的保护状态
        </div>
        <div>防御令牌保护：${protectedSummary || '无'}</div>
        <div>特殊技能保护：${specialSummary || '无'}</div>
      </div>

      ${!rs.nightResolved ? `
        <label class="form-control w-full max-w-md">
          <span class="label-text text-xs font-semibold mb-1">自由卫队暗杀目标</span>
          <select id="night-target" class="select select-bordered select-sm w-full">
            <option value="">放弃暗杀（平安夜）</option>
            ${alivePlayers.map((p) => `<option value="${p.id}">${p.seat}号 ${p.name}（${p.zhName}）</option>`).join('')}
          </select>
        </label>
        <div>
          <button id="btn-resolve-night" class="btn btn-error gap-2">
            <i data-lucide="crosshair" class="w-4 h-4"></i> 结算夜晚暗杀
          </button>
        </div>
      ` : `
        <div class="alert alert-info alert-soft text-sm">
          <i data-lucide="check-circle-2" class="w-4 h-4 shrink-0"></i>
          <span><strong>夜晚结算结果：</strong>${rs.nightResolutionSummary}</span>
        </div>
        ${rs.pendingEcclesPlayerId ? `
          <div class="rounded-xl bg-error/10 border border-error/30 p-4 space-y-3">
            <h4 class="font-bold text-sm text-error flex items-center gap-1.5">
              <i data-lucide="zap" class="w-4 h-4"></i> Eccles 发动【Consciousness Shock 意识震荡】
            </h4>
            <p class="text-xs text-base-content/75">选择一名当晚参与暗杀的自由卫队成员，使其在下一轮无法参加探索和投票：</p>
            <div class="flex flex-wrap gap-2">
              <select id="eccles-target" class="select select-bordered select-sm flex-1 min-w-[200px]">
                ${alivePhys.map((p) => `<option value="${p.id}" ${rs.ecclesPretargetId === p.id ? 'selected' : ''}>${p.seat}号 ${p.name}（${p.zhName}）</option>`).join('')}
              </select>
              <button id="btn-eccles-shock" class="btn btn-error btn-sm gap-1">
                <i data-lucide="zap" class="w-3.5 h-3.5"></i> 确认震荡
              </button>
            </div>
          </div>
        ` : ''}
        <div>
          <button id="btn-to-dawn" class="btn btn-primary gap-2">
            <i data-lucide="sunrise" class="w-4 h-4"></i> 天亮了，进入阶段 2 · 黎明播报
          </button>
        </div>
      `}
    </div>
  `;

  if (!rs.nightResolved) {
    document.getElementById('btn-resolve-night').onclick = () => {
      try {
        const targetId = document.getElementById('night-target').value || null;
        commitState(resolveNightAssassination(state, { targetId }));
      } catch (err) {
        alert(err.message);
      }
    };
  } else {
    if (rs.pendingEcclesPlayerId) {
      document.getElementById('btn-eccles-shock').onclick = () => {
        try {
          const tgtId = Number(document.getElementById('eccles-target').value);
          commitState(triggerEcclesShock(state, rs.pendingEcclesPlayerId, tgtId));
        } catch (err) {
          alert(err.message);
        }
      };
    }
    document.getElementById('btn-to-dawn').onclick = () => commitState(enterDawnPhase(state));
  }
}

function renderDawnPanel(container) {
  const rs = state.roundState;
  const missionOptions = PUBLIC_MISSIONS
    .map((m) => `<option value="${m.id}" ${rs.mission?.id === m.id ? 'selected' : ''}>${m.zhTitle} (${m.title})</option>`)
    .join('');

  container.innerHTML = `
    <div class="card-body p-5 gap-4">
      <h2 class="text-lg font-bold flex items-center gap-2">
        <i data-lucide="sunrise" class="w-5 h-5 text-secondary"></i> 第 ${state.round} 轮 · 黎明阶段
      </h2>
      <div class="alert alert-info alert-soft text-sm">
        <i data-lucide="megaphone" class="w-4 h-4 shrink-0"></i>
        <span>${state.publicBroadcast.dawnReport}</span>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="flex flex-col gap-1.5">
          <span class="text-xs font-semibold">公共任务 D20 掷骰（11–20 触发）</span>
          <div class="join">
            <input type="number" id="dawn-mission-roll" min="1" max="20" value="${rs.missionRoll ?? ''}" placeholder="1-20" class="input input-bordered input-sm join-item w-24 tabular-nums" />
            <button type="button" id="btn-dawn-rand-roll" class="btn btn-outline btn-sm join-item gap-1">
              <i data-lucide="dices" class="w-3.5 h-3.5"></i> 投掷 D20
            </button>
          </div>
          <span class="text-xs leading-snug" id="dawn-roll-hint">请输入或投掷 D20 判定本轮是否触发公共任务</span>
        </div>

        <div class="flex flex-col gap-1.5">
          <span class="text-xs font-semibold">若触发公共任务（选择或抽取任务卡）</span>
          <div class="flex items-center gap-2">
            <select id="dawn-mission-select" class="select select-bordered select-sm flex-1 min-w-0">${missionOptions}</select>
            <button type="button" id="btn-dawn-rand-mission" class="btn btn-outline btn-sm shrink-0 gap-1">
              <i data-lucide="shuffle" class="w-3.5 h-3.5"></i> 随机抽取
            </button>
          </div>
        </div>
      </div>

      <div>
        <button id="btn-dawn-confirm-explore" class="btn btn-primary gap-2">
          <i data-lucide="check-circle" class="w-4 h-4"></i> 确认本轮判定并进入阶段 3A · 地点探索
        </button>
      </div>
    </div>
  `;

  const rollInput = document.getElementById('dawn-mission-roll');
  const rollHint = document.getElementById('dawn-roll-hint');
  const missionSelect = document.getElementById('dawn-mission-select');

  function updateRollHint() {
    const val = Number(rollInput.value);
    if (!rollInput.value || !Number.isFinite(val)) {
      rollHint.textContent = '请输入或投掷 D20 判定本轮是否触发公共任务（未填则视为无任务）';
      rollHint.className = 'text-xs mt-1.5 text-base-content/60';
      missionSelect.disabled = false;
    } else if (val >= 11) {
      rollHint.textContent = `D20 = ${val}（11–20）：触发公共任务，请确认右侧任务卡`;
      rollHint.className = 'text-xs mt-1.5 text-amber-600 dark:text-amber-400 font-semibold';
      missionSelect.disabled = false;
    } else {
      rollHint.textContent = `D20 = ${val}（1–10）：本轮不触发公共任务`;
      rollHint.className = 'text-xs mt-1.5 text-base-content/60';
      missionSelect.disabled = true;
    }
  }

  rollInput.addEventListener('input', updateRollHint);
  updateRollHint();

  document.getElementById('btn-dawn-rand-roll').onclick = () => {
    rollInput.value = Math.floor(Math.random() * 20) + 1;
    updateRollHint();
  };

  document.getElementById('btn-dawn-rand-mission').onclick = () => {
    const idx = Math.floor(Math.random() * PUBLIC_MISSIONS.length);
    missionSelect.value = PUBLIC_MISSIONS[idx].id;
  };

  document.getElementById('btn-dawn-confirm-explore').onclick = () => {
    const rollVal = rollInput.value;
    const missionId = missionSelect.value;
    const mission = PUBLIC_MISSIONS.find((m) => m.id === missionId) || null;
    let next = resolveDawnSetup(state, { missionRoll: rollVal, mission });
    next = enterExplorePhase(next);
    commitState(next);
  };
}

function renderExplorePanel(container) {
  const rs = state.roundState;
  const alive = state.players.filter((p) => p.alive);

  container.innerHTML = `
    <div class="card-body p-5 gap-4">
      <h2 class="text-lg font-bold flex items-center gap-2">
        <i data-lucide="compass" class="w-5 h-5 text-primary"></i> 第 ${state.round} 轮 · 阶段 3A 地点探索
      </h2>

      ${!rs.exploreResolved ? `
        <div class="alert alert-info alert-soft text-xs">
          <i data-lucide="info" class="w-4 h-4 shrink-0"></i>
          <span>实验室产出的「数据碎片」与「病毒」将直接进入公共池并自动折算 Plato 进度（个人仅持有证据与防御令牌）。所有角色特殊技能统一在下一阶段 <strong>3B · 特殊技能申请</strong> 集中处理。</span>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 bg-base-200/70 border border-base-300 rounded-xl px-3.5 py-2.5">
          <span class="text-xs text-base-content/75">每位存活玩家独立投掷 1 个 D20（支持一键全员随机、单独重掷或手动输入）</span>
          <button type="button" id="btn-exp-rand-all" class="btn btn-outline btn-sm gap-1.5">
            <i data-lucide="dices" class="w-4 h-4"></i> 一键为全员随机投掷 D20
          </button>
        </div>

        <div class="rounded-xl border border-base-300 overflow-hidden">
          <div class="bg-base-200 px-3.5 py-2 text-xs font-bold flex items-center justify-between">
            <span>点选每位存活玩家的探索地点与独立 D20 点数</span>
            <span class="text-base-content/60 font-normal">档案馆/军事区 13–19 成功 · 实验室 10–19 成功</span>
          </div>
          <div class="divide-y divide-base-300">
            ${alive.map((p) => {
              const curChoice = rs.exploreChoices?.[p.id] || 'archives';
              const curRoll = rs.exploreRolls?.[p.id] ?? '';
              return `
                <div class="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-base-100">
                  <div class="flex items-center gap-2">
                    <span class="badge badge-neutral badge-sm font-bold tabular-nums">${p.seat}号</span>
                    <span class="text-sm font-medium">${p.name}</span>
                    ${p.statuses.shocked ? '<span class="badge badge-warning badge-soft badge-xs">震荡禁赛</span>' : ''}
                  </div>
                  ${p.statuses.shocked ? '<span class="text-xs text-base-content/50">本轮不可探索</span>' : `
                    <div class="flex flex-wrap items-center gap-2">
                      <div class="join exp-btn-group" data-pid="${p.id}" data-value="${curChoice}">
                        <button type="button" class="btn btn-xs join-item exp-loc-btn ${curChoice === 'archives' ? 'btn-primary' : 'btn-outline'}" data-loc="archives">
                          <i data-lucide="archive" class="w-3 h-3"></i> 档案馆
                        </button>
                        <button type="button" class="btn btn-xs join-item exp-loc-btn ${curChoice === 'laboratory' ? 'btn-primary' : 'btn-outline'}" data-loc="laboratory">
                          <i data-lucide="flask-conical" class="w-3 h-3"></i> 实验室
                        </button>
                        <button type="button" class="btn btn-xs join-item exp-loc-btn ${curChoice === 'military' ? 'btn-primary' : 'btn-outline'}" data-loc="military">
                          <i data-lucide="shield" class="w-3 h-3"></i> 军事区
                        </button>
                      </div>
                      <div class="join">
                        <input type="number" min="1" max="20" value="${curRoll}" placeholder="D20" data-pid="${p.id}" class="input input-bordered input-xs join-item w-16 tabular-nums exp-roll-input" />
                        <button type="button" data-pid="${p.id}" class="btn btn-outline btn-xs join-item exp-roll-rand-btn" title="为该玩家随机投掷 D20">
                          <i data-lucide="dices" class="w-3 h-3"></i>
                        </button>
                      </div>
                    </div>
                  `}
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <div>
          <button id="btn-resolve-explore" class="btn btn-primary gap-2">
            <i data-lucide="zap" class="w-4 h-4"></i> 一键结算全部探索结果 & 生成【附4】
          </button>
        </div>
      ` : `
        <div class="alert alert-success alert-soft text-sm">
          <i data-lucide="check-circle-2" class="w-4 h-4 shrink-0"></i>
          <span>本轮各玩家独立 D20 探索结算已完成 · 探索结果已自动计入公共池与各玩家证据/防御令牌。</span>
        </div>
        <div class="rounded-xl border border-base-300 overflow-x-auto">
          <table class="table table-xs table-zebra">
            <thead><tr><th>玩家</th><th>地点</th><th>D20</th><th>判定结果</th><th>奖励 / 危机</th></tr></thead>
            <tbody>
              ${alive.map((p) => {
                const r = rs.exploreResults[p.id];
                if (!r) return '';
                return `<tr>
                  <td class="font-medium whitespace-nowrap">${p.seat}号 ${p.name}</td>
                  <td class="whitespace-nowrap">${r.location ? LOCATIONS[r.location].name : '-'}</td>
                  <td class="whitespace-nowrap tabular-nums font-semibold">${r.roll ?? '-'}</td>
                  <td class="whitespace-nowrap">${r.summary}</td>
                  <td>${r.rewardText}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
        <div>
          <button id="btn-to-resource" class="btn btn-primary gap-2">
            <i data-lucide="package" class="w-4 h-4"></i> 进入阶段 3B · 资源申请与特殊技能集中结算
          </button>
        </div>
      `}
    </div>
  `;

  if (!rs.exploreResolved) {
    document.getElementById('btn-exp-rand-all').onclick = () => {
      document.querySelectorAll('.exp-roll-input').forEach((input) => {
        input.value = Math.floor(Math.random() * 20) + 1;
      });
    };

    document.querySelectorAll('.exp-roll-rand-btn').forEach((btn) => {
      btn.onclick = () => {
        const pid = btn.dataset.pid;
        const input = document.querySelector(`.exp-roll-input[data-pid="${pid}"]`);
        if (input) input.value = Math.floor(Math.random() * 20) + 1;
      };
    });

    document.querySelectorAll('.exp-btn-group').forEach((grp) => {
      grp.querySelectorAll('.exp-loc-btn').forEach((btn) => {
        btn.onclick = () => {
          grp.dataset.value = btn.dataset.loc;
          grp.querySelectorAll('.exp-loc-btn').forEach((b) => {
            b.classList.toggle('btn-primary', b === btn);
            b.classList.toggle('btn-outline', b !== btn);
          });
        };
      });
    });

    document.getElementById('btn-resolve-explore').onclick = () => {
      try {
        const rolls = {};
        document.querySelectorAll('.exp-roll-input').forEach((input) => {
          rolls[input.dataset.pid] = input.value === '' ? NaN : Number(input.value);
        });
        const choices = {};
        document.querySelectorAll('.exp-btn-group').forEach((grp) => {
          choices[grp.dataset.pid] = grp.dataset.value;
        });
        commitState(resolveExploration(state, { rolls, choices }));
      } catch (err) {
        alert(err.message);
      }
    };
  } else {
    document.getElementById('btn-to-resource').onclick = () => commitState(enterResourcePhase(state));
  }
}

function renderResourcePanel(container) {
  const rs = state.roundState;
  const alive = state.players.filter((p) => p.alive);
  const senateTargets = alive.filter((p) => p.faction !== 'physicalism');

  const searle = alive.find((p) => p.characterId === 'searle');
  const searleExp = searle ? rs.exploreResults?.[searle.id] : null;
  const searleCanTrigger = Boolean(
    searle && !searle.skillUsed && !searle.statuses.shocked && searleExp?.location === 'laboratory' && (searleExp.outcome === 'fail' || searleExp.outcome === 'crit_fail')
  );

  const descartes = alive.find((p) => p.characterId === 'descartes');
  const smart = alive.find((p) => p.characterId === 'smart');
  const putnam = alive.find((p) => p.characterId === 'putnam');
  const jackson = alive.find((p) => p.characterId === 'jackson');
  const eccles = alive.find((p) => p.characterId === 'eccles');
  const superSpartan = alive.find((p) => p.characterId === 'super_spartan');

  const statusTag = (p) => {
    if (!p) return '';
    if (p.statuses.shocked) return '<span class="badge badge-warning badge-soft badge-xs">震荡禁赛</span>';
    if (p.statuses.radiated) return '<span class="badge badge-error badge-soft badge-xs">辐射禁技</span>';
    if (p.skillUsed) return '<span class="badge badge-ghost badge-xs">本局已用</span>';
    return '<span class="badge badge-success badge-soft badge-xs">可用</span>';
  };

  container.innerHTML = `
    <div class="card-body p-5 gap-4">
      <h2 class="text-lg font-bold flex items-center gap-2">
        <i data-lucide="package" class="w-5 h-5 text-primary"></i> 第 ${state.round} 轮 · 阶段 3B 资源申请与特殊技能集中结算
      </h2>

      ${!rs.resourceResolved ? `
        <!-- 1. 防御令牌保护 -->
        <div class="rounded-xl border border-base-300 bg-base-200/50 p-4 space-y-2.5">
          <h4 class="text-xs font-bold text-primary uppercase tracking-wider">1. 防御令牌保护申请（碎片与病毒已直接入公共池）</h4>
          <div class="overflow-x-auto">
            <table class="table table-xs">
              <thead><tr><th>玩家</th><th>持有证据 / 防御令牌</th><th>使用 1 枚防御令牌保护谁</th></tr></thead>
              <tbody>
                ${alive.map((p) => `
                  <tr>
                    <td class="font-medium whitespace-nowrap">${p.seat}号 ${p.name}</td>
                    <td class="whitespace-nowrap">证据 ${p.resources.evidence} · 防御 ${p.resources.defense}</td>
                    <td>
                      <select class="select select-bordered select-xs res-def-target" data-pid="${p.id}" ${p.resources.defense < 1 ? 'disabled' : ''}>
                        <option value="">不使用</option>
                        ${alive.map((t) => `<option value="${t.id}">${t.seat}号 ${t.name}</option>`).join('')}
                      </select>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <!-- 2. 证据查验与刺探派系 -->
        <div class="rounded-xl border border-base-300 bg-base-200/50 p-4 space-y-3">
          <h4 class="text-xs font-bold text-primary uppercase tracking-wider">2. 证据查验（消耗 2 份证据）与自由卫队刺探派系</h4>
          <div id="res-checks-list" class="space-y-2">
            <p class="text-xs text-base-content/60 checks-empty-hint">暂无查验或刺探申请，点击下方按钮按需添加。</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="btn-add-ev-check" class="btn btn-outline btn-xs gap-1">
              <i data-lucide="plus" class="w-3.5 h-3.5"></i> 添加「2证据查验是否自由卫队」
            </button>
            <button type="button" id="btn-add-probe" class="btn btn-outline btn-xs gap-1">
              <i data-lucide="plus" class="w-3.5 h-3.5"></i> 添加自由卫队「刺探派系」
            </button>
          </div>
        </div>

        <!-- 3. 全角色特殊技能集中申请 -->
        <div class="rounded-xl border border-base-300 bg-base-200/50 p-4 space-y-2.5 privacy-secret">
          <h4 class="text-xs font-bold text-primary uppercase tracking-wider">3. 全角色特殊技能集中申请</h4>
          <div class="space-y-2.5">
            ${searle ? `
              <div class="rounded-lg bg-base-100 border border-base-300 p-3 space-y-1.5">
                <div class="flex justify-between items-center gap-2">
                  <strong class="text-xs">Searle（${searle.seat}号）· Chinese Room（中文房间）</strong>
                  ${statusTag(searle)}
                </div>
                <label class="flex items-center gap-2 text-xs cursor-pointer">
                  <input type="checkbox" id="skill-searle" class="checkbox checkbox-xs checkbox-primary" ${searleCanTrigger ? '' : 'disabled'} />
                  <span>${searleCanTrigger ? '本轮实验室失败/大失败，发动【中文房间】重置为成功（+1 碎片入公共池）' : '当前不可发动（需本轮探索实验室失败或大失败且未使用过）'}</span>
                </label>
              </div>` : ''}

            ${descartes ? `
              <div class="rounded-lg bg-base-100 border border-base-300 p-3 space-y-1.5">
                <div class="flex justify-between items-center gap-2">
                  <strong class="text-xs">Descartes（${descartes.seat}号）· Cogito Ergo Sum（我思故我在）</strong>
                  ${statusTag(descartes)}
                </div>
                <label class="flex items-center gap-2 text-xs cursor-pointer">
                  <input type="checkbox" id="skill-descartes" class="checkbox checkbox-xs checkbox-primary" ${!descartes.skillUsed && !descartes.statuses.shocked && !descartes.statuses.radiated ? '' : 'disabled'} />
                  <span>公开亮出身份发动：向公共池注入 2 份碎片（+1），并使 Plato 进度额外 +1</span>
                </label>
              </div>` : ''}

            ${smart ? `
              <div class="rounded-lg bg-base-100 border border-base-300 p-3 space-y-1.5">
                <div class="flex justify-between items-center gap-2">
                  <strong class="text-xs">Smart（${smart.seat}号）· Identity Theory（同一论）</strong>
                  ${statusTag(smart)}
                </div>
                <select id="skill-smart-target" class="select select-bordered select-xs w-full" ${!smart.skillUsed && !smart.statuses.shocked && !smart.statuses.radiated ? '' : 'disabled'}>
                  <option value="">本轮不使用</option>
                  ${senateTargets.map((t) => `<option value="${t.id}">${t.seat}号 ${t.name}（${t.zhName}）</option>`).join('')}
                </select>
              </div>` : ''}

            ${putnam ? `
              <div class="rounded-lg bg-base-100 border border-base-300 p-3 space-y-1.5">
                <div class="flex justify-between items-center gap-2">
                  <strong class="text-xs">Putnam（${putnam.seat}号）· Functional Protection（功能性保护）</strong>
                  ${statusTag(putnam)}
                </div>
                <select id="res-putnam-target" class="select select-bordered select-xs w-full" ${!putnam.skillUsed && !putnam.statuses.shocked && !putnam.statuses.radiated ? '' : 'disabled'}>
                  <option value="">本轮不使用</option>
                  ${alive.map((t) => `<option value="${t.id}">${t.seat}号 ${t.name}</option>`).join('')}
                </select>
              </div>` : ''}

            ${jackson ? `
              <div class="rounded-lg bg-base-100 border border-base-300 p-3 space-y-1.5">
                <div class="flex justify-between items-center gap-2">
                  <strong class="text-xs">Jackson（${jackson.seat}号）· Knowledge Argument（知识论证）</strong>
                  ${statusTag(jackson)}
                </div>
                <select id="res-jackson-target" class="select select-bordered select-xs w-full" ${!jackson.skillUsed && !jackson.statuses.shocked && !jackson.statuses.radiated ? '' : 'disabled'}>
                  <option value="">本轮不使用</option>
                  ${alive.map((t) => `<option value="${t.id}">${t.seat}号 ${t.name}</option>`).join('')}
                </select>
              </div>` : ''}

            ${eccles ? `
              <div class="rounded-lg bg-base-100 border border-base-300 p-3 space-y-1.5">
                <div class="flex justify-between items-center gap-2">
                  <strong class="text-xs">Eccles（${eccles.seat}号）· Consciousness Shock（意识震荡预登记）</strong>
                  ${statusTag(eccles)}
                </div>
                <select id="skill-eccles-preset" class="select select-bordered select-xs w-full" ${!eccles.skillUsed && !eccles.statuses.radiated ? '' : 'disabled'}>
                  <option value="">暂不预登记（若今晚遇害可在夜晚阶段现场指定）</option>
                  ${alive.map((t) => `<option value="${t.id}" ${rs.ecclesPretargetId === t.id ? 'selected' : ''}>预登记怀疑目标：${t.seat}号 ${t.name}</option>`).join('')}
                </select>
              </div>` : ''}

            ${superSpartan ? `
              <div class="rounded-lg bg-base-100 border border-base-300 p-3 space-y-1">
                <div class="flex justify-between items-center gap-2">
                  <strong class="text-xs">The Super-Spartan（${superSpartan.seat}号）· 首次防查验护盾（被动）</strong>
                  <span class="badge badge-xs ${superSpartan.superSpartanShieldAvailable ? 'badge-warning badge-soft' : 'badge-ghost'}">${superSpartan.superSpartanShieldAvailable ? '待触发' : '已消耗'}</span>
                </div>
                <p class="text-[11px] text-base-content/60">当上方「2证据查验」首次命中时自动返回错误答复；不免疫 Jackson 技能。</p>
              </div>` : ''}

            ${!searle && !descartes && !smart && !putnam && !jackson && !eccles && !superSpartan ? '<span class="text-xs text-base-content/60">本局存活成员中无特殊技能角色。</span>' : ''}
          </div>
        </div>

        <div>
          <button id="btn-resolve-resource" class="btn btn-primary gap-2">
            <i data-lucide="zap" class="w-4 h-4"></i> 结算资源、特殊技能、公共任务与生成【附3】
          </button>
        </div>
      ` : `
        <div class="alert alert-success alert-soft text-sm">
          <i data-lucide="check-circle-2" class="w-4 h-4 shrink-0"></i>
          <span>资源、特殊技能与公共任务已结算完成！${rs.missionOutcomeText || ''}</span>
        </div>
        <div class="rounded-xl bg-base-200 border border-base-300 p-4 space-y-2">
          <h4 class="text-xs font-bold text-primary uppercase tracking-wider">【附 3 · 资源申请表】调查与技能结果返还清单（私密填写返还玩家）</h4>
          ${rs.resourceSlips.length ? `
            <ul class="space-y-1 text-xs list-disc pl-4">${rs.resourceSlips.map((s) => `<li><strong>${s.seat}号 ${s.name}</strong> [${s.type}]：${s.result}</li>`).join('')}</ul>
          ` : '<p class="text-xs text-base-content/60">本轮无调查或技能返还条目。</p>'}
        </div>
        <div>
          <button id="btn-to-council" class="btn btn-primary gap-2">
            <i data-lucide="gavel" class="w-4 h-4"></i> 进入阶段 4 · 议会讨论与处决投票
          </button>
        </div>
      `}
    </div>
  `;

  if (!rs.resourceResolved) {
    const checksList = document.getElementById('res-checks-list');
    const aliveOpts = alive.map((p) => `<option value="${p.id}">${p.seat}号 ${p.name}</option>`).join('');

    function syncChecksEmptyHint() {
      const hasRows = checksList.querySelector('.ev-check-row, .probe-row');
      const existingHint = checksList.querySelector('.checks-empty-hint');
      if (!hasRows && !existingHint) {
        const p = document.createElement('p');
        p.className = 'text-xs text-base-content/60 checks-empty-hint';
        p.textContent = '暂无查验或刺探申请，点击下方按钮按需添加。';
        checksList.appendChild(p);
      } else if (hasRows && existingHint) {
        existingHint.remove();
      }
    }

    function bindRowDelete(row) {
      row.querySelector('.btn-remove-check-row').onclick = () => {
        row.remove();
        syncChecksEmptyHint();
      };
    }

    document.getElementById('btn-add-ev-check').onclick = () => {
      const row = document.createElement('div');
      row.className = 'ev-check-row rounded-lg bg-base-100 border border-base-300 p-2.5 flex flex-wrap items-end gap-2';
      row.innerHTML = `
        <label class="form-control flex-1 min-w-[140px]"><span class="label-text text-[11px] mb-1">申请人（需≥2证据）</span><select class="select select-bordered select-xs ev-req">${aliveOpts}</select></label>
        <label class="form-control flex-1 min-w-[140px]"><span class="label-text text-[11px] mb-1">查验目标</span><select class="select select-bordered select-xs ev-tgt">${aliveOpts}</select></label>
        <button type="button" class="btn btn-error btn-outline btn-xs btn-remove-check-row gap-1"><i data-lucide="trash-2" class="w-3 h-3"></i> 删除</button>
      `;
      checksList.appendChild(row);
      bindRowDelete(row);
      syncChecksEmptyHint();
      refreshIcons();
    };

    document.getElementById('btn-add-probe').onclick = () => {
      const row = document.createElement('div');
      row.className = 'probe-row rounded-lg bg-base-100 border border-base-300 p-2.5 flex flex-wrap items-end gap-2';
      row.innerHTML = `
        <label class="form-control flex-1 min-w-[120px]"><span class="label-text text-[11px] mb-1">刺探者（自由卫队）</span><select class="select select-bordered select-xs pr-req">${aliveOpts}</select></label>
        <label class="form-control flex-1 min-w-[120px]"><span class="label-text text-[11px] mb-1">目标 A</span><select class="select select-bordered select-xs pr-t1">${aliveOpts}</select></label>
        <label class="form-control flex-1 min-w-[120px]"><span class="label-text text-[11px] mb-1">目标 B</span><select class="select select-bordered select-xs pr-t2">${aliveOpts}</select></label>
        <button type="button" class="btn btn-error btn-outline btn-xs btn-remove-check-row gap-1"><i data-lucide="trash-2" class="w-3 h-3"></i> 删除</button>
      `;
      checksList.appendChild(row);
      bindRowDelete(row);
      syncChecksEmptyHint();
      refreshIcons();
    };

    document.getElementById('btn-resolve-resource').onclick = () => {
      try {
        const defenseTokens = [];
        document.querySelectorAll('.res-def-target').forEach((sel) => {
          if (sel.value) defenseTokens.push({ providerId: Number(sel.dataset.pid), targetId: Number(sel.value) });
        });

        const evidenceChecks = [...document.querySelectorAll('.ev-check-row')].map((row) => ({
          requesterId: Number(row.querySelector('.ev-req').value),
          targetId: Number(row.querySelector('.ev-tgt').value),
        }));

        const factionProbes = [...document.querySelectorAll('.probe-row')].map((row) => ({
          requesterId: Number(row.querySelector('.pr-req').value),
          target1Id: Number(row.querySelector('.pr-t1').value),
          target2Id: Number(row.querySelector('.pr-t2').value),
        }));

        const skillActions = [];
        const searleEl = document.getElementById('skill-searle');
        if (searleEl && searleEl.checked && searle) {
          skillActions.push({ sourceId: searle.id, skillType: 'searle' });
        }
        const descEl = document.getElementById('skill-descartes');
        if (descEl && descEl.checked && descartes) {
          skillActions.push({ sourceId: descartes.id, skillType: 'descartes' });
        }
        const smartEl = document.getElementById('skill-smart-target');
        if (smartEl && smartEl.value && smart) {
          skillActions.push({ sourceId: smart.id, targetId: Number(smartEl.value), skillType: 'smart' });
        }
        const putEl = document.getElementById('res-putnam-target');
        if (putEl && putEl.value && putnam) {
          skillActions.push({ sourceId: putnam.id, targetId: Number(putEl.value), skillType: 'putnam' });
        }
        const jacEl = document.getElementById('res-jackson-target');
        if (jacEl && jacEl.value && jackson) {
          skillActions.push({ sourceId: jackson.id, targetId: Number(jacEl.value), skillType: 'jackson' });
        }
        const eccEl = document.getElementById('skill-eccles-preset');
        if (eccEl && eccEl.value && eccles) {
          skillActions.push({ sourceId: eccles.id, targetId: Number(eccEl.value), skillType: 'eccles_preset' });
        }

        commitState(resolveResourcePhase(state, {
          evidenceChecks,
          factionProbes,
          defenseTokens,
          skillActions,
        }));
      } catch (err) {
        alert(err.message);
      }
    };
  } else {
    document.getElementById('btn-to-council').onclick = () => commitState(enterCouncilPhase(state));
  }
}

function renderCouncilPanel(container) {
  const rs = state.roundState;
  const alive = state.players.filter((p) => p.alive);
  const decrees = [];
  if (rs.activeDecrees.emergencyDecree) decrees.push('【紧急法令】处决需超过半数有效票');
  if (rs.activeDecrees.politicalAmnesty) decrees.push('【政治赦免】得票最高者免死（平票除外）');
  if (rs.activeDecrees.mediaBlackout) decrees.push('【新闻封锁】禁止全场交流本轮探索情报');

  container.innerHTML = `
    <div class="card-body p-5 gap-4">
      <h2 class="text-lg font-bold flex items-center gap-2">
        <i data-lucide="gavel" class="w-5 h-5 text-primary"></i> 第 ${state.round} 轮 · 阶段 4 议会讨论与处决投票
      </h2>

      ${decrees.length ? `
        <div class="alert alert-warning alert-soft text-xs">
          <i data-lucide="alert-triangle" class="w-4 h-4 shrink-0"></i>
          <span><strong>本轮生效法令：</strong>${decrees.join('；')}</span>
        </div>` : ''}

      ${!rs.councilResolved ? `
        <div class="rounded-xl border border-base-300 overflow-x-auto">
          <table class="table table-xs table-zebra">
            <thead><tr><th>投票人</th><th>投票对象</th></tr></thead>
            <tbody>
              ${alive.map((p) => `
                <tr>
                  <td class="font-medium whitespace-nowrap">
                    ${p.seat}号 ${p.name}
                    ${p.statuses.shocked ? '<span class="badge badge-warning badge-soft badge-xs ml-1">震荡禁投</span>' : ''}
                  </td>
                  <td>
                    ${p.statuses.shocked ? '<span class="text-xs text-base-content/50">无法投票</span>' : `
                      <select class="select select-bordered select-xs council-vote" data-pid="${p.id}">
                        <option value="abstain">弃权</option>
                        ${alive.map((t) => `<option value="${t.id}">投给 ${t.seat}号 ${t.name}</option>`).join('')}
                      </select>
                    `}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>

        <div class="flex flex-wrap gap-2">
          <button id="btn-resolve-vote" class="btn btn-error gap-1.5">
            <i data-lucide="scale" class="w-4 h-4"></i> 统计投票并执行处决
          </button>
          <button id="btn-skip-vote" class="btn btn-outline gap-1.5">无人提名 / 跳过处决</button>
        </div>
      ` : `
        <div class="alert alert-info alert-soft text-sm">
          <i data-lucide="check-circle-2" class="w-4 h-4 shrink-0"></i>
          <span><strong>议会表决结果：</strong>${rs.councilSummary}</span>
        </div>
        <div>
          <button id="btn-next-round" class="btn btn-primary gap-2">
            <i data-lucide="moon" class="w-4 h-4"></i> 结束第 ${state.round} 轮，进入第 ${state.round + 1} 轮夜晚
          </button>
        </div>
      `}
    </div>
  `;

  if (!rs.councilResolved) {
    document.getElementById('btn-resolve-vote').onclick = () => {
      const votes = {};
      document.querySelectorAll('.council-vote').forEach((sel) => {
        votes[sel.dataset.pid] = sel.value;
      });
      commitState(resolveCouncilVote(state, votes, false));
    };
    document.getElementById('btn-skip-vote').onclick = () => {
      commitState(resolveCouncilVote(state, {}, true));
    };
  } else {
    document.getElementById('btn-next-round').onclick = () => commitState(advanceToNextRound(state));
  }
}

// ============================================================
// 右栏：全员状态与上帝微调弹窗
// ============================================================
function renderRoster() {
  const list = document.getElementById('roster-list');
  if (!state.players.length) {
    list.innerHTML = '<div class="rounded-xl border border-dashed border-base-300 p-6 text-center text-xs text-base-content/50">尚未创建对局，请在左侧配置人数并开启第 1 轮。</div>';
    return;
  }

  list.innerHTML = state.players
    .map((p) => {
      const f = FACTIONS[p.faction];
      const statuses = [];
      if (p.statuses.radiated) statuses.push('辐射禁技');
      if (p.statuses.shortCircuit) statuses.push('防御短路');
      if (p.statuses.shocked) statuses.push('意识震荡');
      if (p.revealed) statuses.push('已亮牌');

      return `
        <div class="rounded-xl border border-base-300 bg-base-200/60 px-3 py-2.5 flex items-center justify-between gap-2 ${p.alive ? '' : 'opacity-45'}">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="badge badge-neutral badge-xs font-bold tabular-nums">${p.seat}号</span>
              <strong class="text-sm truncate">${p.name}</strong>
              <span class="badge badge-xs font-semibold ${f.badgeClass} privacy-secret">${f.name} · ${p.zhName}</span>
              ${!p.alive ? '<span class="badge badge-ghost badge-xs">已淘汰</span>' : ''}
              ${statuses.map((s) => `<span class="badge badge-warning badge-soft badge-xs">${s}</span>`).join('')}
            </div>
            <div class="flex flex-wrap items-center gap-3 text-[11px] text-base-content/70 privacy-secret">
              <span class="inline-flex items-center gap-1"><i data-lucide="file-search" class="w-3 h-3"></i> 证据 ${p.resources.evidence}</span>
              <span class="inline-flex items-center gap-1"><i data-lucide="shield" class="w-3 h-3"></i> 防御 ${p.resources.defense}</span>
              <span class="inline-flex items-center gap-1"><i data-lucide="sparkles" class="w-3 h-3"></i> 技能: ${p.skillUsed ? '已用' : '可用'}</span>
            </div>
          </div>
          <button class="btn btn-ghost btn-xs btn-edit-player shrink-0 gap-1" data-pid="${p.id}">
            <i data-lucide="sliders-horizontal" class="w-3.5 h-3.5"></i> 微调
          </button>
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('.btn-edit-player').forEach((btn) => {
    btn.onclick = () => openPlayerModal(Number(btn.dataset.pid));
  });
}

function openPlayerModal(playerId) {
  const p = state.players.find((x) => x.id === playerId);
  if (!p) return;
  const modal = document.getElementById('player-edit-modal');
  document.getElementById('modal-player-title').textContent = `上帝微调 · ${p.seat}号 ${p.name} (${p.zhName})`;
  document.getElementById('modal-player-body').innerHTML = `
    <div class="grid grid-cols-2 gap-3 mb-4">
      <label class="form-control">
        <span class="label-text text-xs font-semibold mb-1">玩家姓名</span>
        <input type="text" id="m-name" value="${p.name}" class="input input-bordered input-sm" />
      </label>
      <label class="form-control">
        <span class="label-text text-xs font-semibold mb-1">生存状态</span>
        <select id="m-alive" class="select select-bordered select-sm">
          <option value="true" ${p.alive ? 'selected' : ''}>存活</option>
          <option value="false" ${!p.alive ? 'selected' : ''}>已淘汰</option>
        </select>
      </label>
      <label class="form-control">
        <span class="label-text text-xs font-semibold mb-1">证据数量</span>
        <input type="number" id="m-ev" min="0" value="${p.resources.evidence}" class="input input-bordered input-sm tabular-nums" />
      </label>
      <label class="form-control">
        <span class="label-text text-xs font-semibold mb-1">防御令牌数量</span>
        <input type="number" id="m-def" min="0" value="${p.resources.defense}" class="input input-bordered input-sm tabular-nums" />
      </label>
    </div>

    <div class="rounded-xl bg-base-200 border border-base-300 p-3 space-y-2 mb-4 text-xs">
      <label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" id="m-skill-used" class="checkbox checkbox-xs" ${p.skillUsed ? 'checked' : ''} /> 技能已消耗</label>
      <label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" id="m-rad" class="checkbox checkbox-xs" ${p.statuses.radiated ? 'checked' : ''} /> 辐射状态（禁技能）</label>
      <label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" id="m-short" class="checkbox checkbox-xs" ${p.statuses.shortCircuit ? 'checked' : ''} /> 防御系统短路（禁令牌）</label>
      <label class="flex items-center gap-2 cursor-pointer"><input type="checkbox" id="m-shock" class="checkbox checkbox-xs" ${p.statuses.shocked ? 'checked' : ''} /> 意识震荡（禁探索与投票）</label>
    </div>

    <button id="btn-save-player-edit" class="btn btn-primary btn-sm w-full">保存微调</button>
  `;
  modal.showModal();

  document.getElementById('btn-save-player-edit').onclick = () => {
    const next = cloneState(state);
    const target = next.players.find((x) => x.id === playerId);
    target.name = document.getElementById('m-name').value.trim() || target.name;
    target.alive = document.getElementById('m-alive').value === 'true';
    target.resources.evidence = Math.max(0, Number(document.getElementById('m-ev').value) || 0);
    target.resources.defense = Math.max(0, Number(document.getElementById('m-def').value) || 0);
    target.skillUsed = document.getElementById('m-skill-used').checked;
    target.statuses.radiated = document.getElementById('m-rad').checked;
    target.statuses.shortCircuit = document.getElementById('m-short').checked;
    target.statuses.shocked = document.getElementById('m-shock').checked;
    addLog(next, `GM 手动微调了 ${target.seat}号 ${target.name} 的状态与资源。`);
    modal.close();
    commitState(syncWinner(next));
  };
}

// ============================================================
// 静态图鉴与日志渲染
// ============================================================
function renderStaticReferenceTabs() {
  document.getElementById('preset-table-body').innerHTML = Object.entries(PLAYER_PRESETS)
    .map(([total, c]) => {
      const target = c.substance + c.property + 4;
      return `<tr><td class="font-bold">${total} 人</td><td>${c.substance}</td><td>${c.property}</td><td>${c.physicalism}</td><td>${target} 点</td></tr>`;
    })
    .join('');

  document.getElementById('locations-rule-list').innerHTML = Object.values(LOCATIONS)
    .map(
      (loc) => `
      <div class="rounded-xl bg-base-200 border border-base-300 p-3.5 space-y-1.5">
        <h4 class="font-bold text-sm text-primary">${loc.name} (${loc.enName})</h4>
        <p class="text-xs text-base-content/70">${loc.desc}</p>
        <ul class="space-y-1 text-xs list-disc pl-4">
          ${loc.ranges.map((r) => `<li><strong>${r.label}：</strong>${r.effect}</li>`).join('')}
        </ul>
      </div>`
    )
    .join('');

  renderCharacterCodex('all');

  document.getElementById('codex-missions').innerHTML = PUBLIC_MISSIONS
    .map(
      (m) => `
      <div class="rounded-xl bg-base-200/60 border border-base-300 p-4 space-y-1.5">
        <div class="flex justify-between items-start gap-2">
          <strong class="text-sm leading-snug">${m.zhTitle} (${m.title})</strong>
          <span class="badge badge-warning badge-soft badge-xs font-semibold whitespace-nowrap shrink-0">标准卡</span>
        </div>
        <div class="text-xs text-base-content/70"><strong>条件：</strong>${m.conditionText}</div>
        <div class="text-xs"><strong>奖励：</strong>${m.rewardText}</div>
      </div>`
    )
    .join('');

  renderGlossary('');
}

function renderCharacterCodex(factionFilter) {
  const list = factionFilter === 'all' ? CHARACTERS : CHARACTERS.filter((c) => c.faction === factionFilter);
  document.getElementById('codex-characters').innerHTML = list
    .map((c) => {
      const f = FACTIONS[c.faction];
      return `
        <div class="rounded-xl bg-base-200/60 border border-base-300 p-4 space-y-1.5">
          <div class="flex justify-between items-start gap-2">
            <strong class="text-sm leading-snug">${c.zhName} · ${c.enName}</strong>
            <span class="badge badge-xs font-semibold whitespace-nowrap shrink-0 ${f.badgeClass}">${f.name}</span>
          </div>
          <div class="text-xs"><strong>技能：</strong>${c.skillName || '无技能'}</div>
          <div class="text-xs text-base-content/70">${c.skillDesc}</div>
          <div class="text-[11px] text-base-content/60 pt-1 border-t border-base-300">${c.philosophyNote}</div>
        </div>
      `;
    })
    .join('');
}

function renderGlossary(query) {
  const q = query.trim().toLowerCase();
  const filtered = PHILOSOPHY_GLOSSARY.filter(
    (item) => !q || item.term.toLowerCase().includes(q) || item.desc.toLowerCase().includes(q)
  );
  document.getElementById('codex-glossary').innerHTML = filtered
    .map(
      (item) => `
      <div class="rounded-xl bg-base-200/60 border border-base-300 p-4 space-y-1">
        <strong class="text-sm text-primary block">${item.term}</strong>
        <div class="text-xs text-base-content/75 leading-relaxed">${item.desc}</div>
      </div>`
    )
    .join('');
}

function renderLogs() {
  const el = document.getElementById('full-log-list');
  if (!state.logs.length) {
    el.innerHTML = '<p class="text-xs text-base-content/50">暂无对局事件记录。</p>';
    return;
  }
  el.innerHTML = state.logs
    .map((l) => `<div class="rounded-lg bg-base-200 border-l-4 border-primary px-3 py-2 text-xs"><strong>[第${l.round}轮 · ${PHASE_LABELS[l.phase] || l.phase}]</strong> ${l.text}</div>`)
    .join('');
}

// ============================================================
// 全局事件绑定
// ============================================================
function switchTab(tabId) {
  document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('tab-active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tabId}`));
}

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.getElementById('btn-theme-toggle').onclick = () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'empire-light';
  const next = cur === 'empire-light' ? 'empire-dark' : 'empire-light';
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
};

document.getElementById('btn-privacy').onclick = () => {
  privacyMode = !privacyMode;
  document.body.classList.toggle('privacy-on', privacyMode);
  document.getElementById('privacy-label').textContent = privacyMode ? '防窥：开' : '防窥：关';
  const icon = document.querySelector('#btn-privacy i');
  if (icon) {
    icon.setAttribute('data-lucide', privacyMode ? 'eye-off' : 'eye');
    refreshIcons();
  }
};

document.getElementById('btn-toggle-script').onclick = () => {
  scriptCollapsed = !scriptCollapsed;
  document.getElementById('btn-toggle-script').innerHTML = `<i data-lucide="chevrons-up-down" class="w-3.5 h-3.5"></i> ${scriptCollapsed ? '展开台词' : '折叠台词'}`;
  renderGuideCard();
  refreshIcons();
};

document.getElementById('btn-undo').onclick = () => {
  if (!historyStack.length) return;
  state = historyStack.pop();
  saveAndSync(false);
};

document.getElementById('btn-plato-plus').onclick = () => {
  if (!state.gameStarted) return;
  const next = cloneState(state);
  next.platoProgress += 1;
  addLog(next, `GM 手动调整 Plato 进度 +1（当前 ${next.platoProgress}/${next.platoTarget}）。`);
  commitState(syncWinner(next));
};

document.getElementById('btn-plato-minus').onclick = () => {
  if (!state.gameStarted) return;
  const next = cloneState(state);
  next.platoProgress = Math.max(0, next.platoProgress - 1);
  addLog(next, `GM 手动调整 Plato 进度 -1（当前 ${next.platoProgress}/${next.platoTarget}）。`);
  commitState(syncWinner(next));
};

document.getElementById('btn-roll-d20').onclick = () => {
  const val = Math.floor(Math.random() * 20) + 1;
  document.getElementById('quick-d20-val').textContent = val;
  document.getElementById('quick-d20-hint').textContent =
    val >= 11 ? `掷出 ${val} 点（11–20：公共任务触发 / 探索多数成功）` : `掷出 ${val} 点（1–10：公共任务未触发）`;
};

document.getElementById('btn-reset-game').onclick = () => {
  if (state.gameStarted && !confirm('确定要清空当前对局并新建一局吗？（建议先导出存档）')) return;
  historyStack = [];
  state = createInitialState();
  saveAndSync(false);
  switchTab('console');
};

document.getElementById('btn-export-save').onclick = () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `philosopher-empire-6767-round${state.round}.json`;
  a.click();
};

document.getElementById('input-import-save').onchange = (ev) => {
  const file = ev.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const imported = JSON.parse(reader.result);
      if (!imported || typeof imported !== 'object' || !Array.isArray(imported.players)) {
        throw new Error('存档格式无效');
      }
      historyStack = [];
      state = sanitizeLoadedState(imported);
      saveAndSync(false);
      alert('存档导入成功！');
    } catch (err) {
      alert('导入失败：' + err.message);
    }
  };
  reader.readAsText(file);
};

document.getElementById('btn-print-forms').onclick = () => window.print();

document.getElementById('btn-export-md').onclick = () => {
  const lines = [
    `# 《哲人帝国 6767》对局战报`,
    `- Plato 进度：${state.platoProgress} / ${state.platoTarget}`,
    `- 对局结果：${state.winner ? `${state.winner.campName} (${state.winner.reason})` : '进行中'}`,
    `\n## 玩家身份总览`,
    ...state.players.map((p) => `- ${p.seat}号 ${p.name} | ${p.zhName} (${FACTIONS[p.faction].name}) | ${p.alive ? '存活' : '已淘汰'}`),
    `\n## 回合时间轴`,
    ...[...state.logs].reverse().map((l) => `- **[第${l.round}轮 · ${PHASE_LABELS[l.phase] || l.phase}]** ${l.text}`),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `empire6767-report-r${state.round}.md`;
  a.click();
};

document.getElementById('btn-close-modal').onclick = () => {
  document.getElementById('player-edit-modal').close();
};

document.querySelectorAll('.filter-char').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.filter-char').forEach((b) => {
      b.classList.remove('btn-primary');
      b.classList.add('btn-outline');
    });
    btn.classList.remove('btn-outline');
    btn.classList.add('btn-primary');
    renderCharacterCodex(btn.dataset.faction);
  };
});

document.getElementById('glossary-search').addEventListener('input', (ev) => {
  renderGlossary(ev.target.value);
});

// 初始化渲染
renderStaticReferenceTabs();
saveAndSync(false);
