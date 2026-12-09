/**
 * 《哲人帝国 6767》GM 控制台 UI 交互与状态绑定
 */

import {
  FACTIONS,
  PLAYER_PRESETS,
  CHARACTERS,
  LOCATIONS,
  PUBLIC_MISSIONS,
  PHILOSOPHY_GLOSSARY,
  PHASE_GUIDES,
} from './data.js?v=20261209v6';

import {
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
} from './engine.js?v=20261209v6';

const STATE_KEY = 'empire6767_gm_state_v1';
const PUBLIC_SNAPSHOT_KEY = 'empire6767_public_snapshot';
const CHANNEL_NAME = 'empire6767_sync';
const broadcastChannel = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL_NAME) : null;

let state = loadState();
let historyStack = [];
let privacyMode = false;
let scriptCollapsed = false;

function sanitizeLoadedState(st) {
  if (!st || typeof st !== 'object') return createInitialState();
  // 强制同步为最新 5 张标准公共任务，清理旧存档中的随机事件与扩展预设残留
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
    exploreRoll: rs.exploreRoll,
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
  renderVictoryBanner();
  renderGuideCard();
  renderActiveMissionBanner();
  renderPhaseActionPanel();
  renderRoster();
  renderLogs();
  document.getElementById('btn-undo').disabled = historyStack.length === 0;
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
  let statusBadge = '<span class="tag tag-gold">进行中</span>';
  if (rs.missionCompleted) {
    statusBadge = '<span class="tag" style="background:rgba(34,197,94,0.2);border-color:rgba(34,197,94,0.5);color:#86efac;">✅ 已达成</span>';
  } else if (rs.resourceResolved) {
    statusBadge = '<span class="tag">未达成</span>';
  }

  banner.classList.remove('hidden');
  banner.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:0.65rem;margin-bottom:0.35rem;">
      <strong style="color:var(--gold-bright);">🎯 本轮激活公共任务：${m.zhTitle}（${m.title}）</strong>
      ${statusBadge}
    </div>
    <div style="font-size:0.88rem;"><strong>达成条件：</strong>${m.conditionText}（当前存活 ${n} 人，<code>⌊n/2⌋ + 1 = ${threshold}</code>）</div>
    <div class="muted" style="margin-top:0.2rem;"><strong>任务奖励：</strong>${m.rewardText}</div>
  `;
}

function renderTopBar() {
  document.getElementById('hud-round').textContent = state.gameStarted
    ? state.round > 0 ? `第 ${state.round} 轮` : '开局准备'
    : '未开始';
  document.getElementById('hud-phase').textContent = PHASE_LABELS[state.phase] || state.phase;
  document.getElementById('hud-plato').textContent = `${state.platoProgress} / ${state.platoTarget}`;
  const pct = state.platoTarget > 0 ? Math.min(100, Math.round((state.platoProgress / state.platoTarget) * 100)) : 0;
  document.getElementById('hud-plato-bar').style.width = `${pct}%`;
  const poolRemEl = document.getElementById('hud-pool-rem');
  if (poolRemEl) {
    const fRem = state.publicPool?.fragmentsRemainder || 0;
    const vRem = state.publicPool?.virusesRemainder || 0;
    const totalF = state.publicPool?.totalFragments || 0;
    const totalV = state.publicPool?.totalViruses || 0;
    poolRemEl.textContent = `池余留 🧩${fRem}/2 · 🦠${vRem}/2`;
    poolRemEl.title = `累计注入数据碎片 ${totalF} 份，累计注入病毒 ${totalV} 份`;
  }

  const sub = state.players.filter((p) => p.alive && p.faction === 'substance').length;
  const prop = state.players.filter((p) => p.alive && p.faction === 'property').length;
  const phys = state.players.filter((p) => p.alive && p.faction === 'physicalism').length;
  document.getElementById('hud-factions').innerHTML = `
    <span class="fc-sub">实体 ${sub}</span>
    <span class="fc-prop">属性 ${prop}</span>
    <span class="fc-phys">卫队 ${phys}</span>
  `;
}

function renderVictoryBanner() {
  const banner = document.getElementById('victory-banner');
  if (!state.winner || state.sandboxContinue) {
    banner.classList.add('hidden');
    return;
  }
  banner.classList.remove('hidden');
  banner.classList.toggle('phys-win', state.winner.camp === 'physicalists');
  banner.innerHTML = `
    <div>
      <h2 style="margin-bottom:0.2rem;">🏆 游戏结束 · ${state.winner.campName} 获胜！</h2>
      <p style="margin:0;">${state.winner.reason}</p>
    </div>
    <div class="btn-group">
      <button class="btn btn-outline" id="btn-continue-sandbox">继续沙盒推演</button>
      <button class="btn btn-gold" id="btn-goto-logs">查看战报日志</button>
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
    <div class="card-header">
      <div>
        <h2>⚙️ 新建对局 · 座位与身份分配</h2>
        <p class="muted">支持 8–16 人推荐配置、自定义人数与线下实体牌手动录牌</p>
      </div>
    </div>
    <div class="form-grid">
      <div class="form-field">
        <label>玩家总人数（推荐 8–16）</label>
        <input type="number" id="setup-count" min="6" max="18" value="${defaultCount}" />
      </div>
      <div class="form-field">
        <label>实体二元论 (Substance)</label>
        <input type="number" id="setup-sub" min="1" max="6" value="${preset.substance}" />
      </div>
      <div class="form-field">
        <label>属性二元论 (Property)</label>
        <input type="number" id="setup-prop" min="1" max="6" value="${preset.property}" />
      </div>
      <div class="form-field">
        <label>自由卫队 (Physicalism)</label>
        <input type="number" id="setup-phys" min="1" max="7" value="${preset.physicalism}" />
      </div>
    </div>

    <div class="action-subbox">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem;">
        <label style="display:flex;align-items:center;gap:0.5rem;cursor:pointer;">
          <input type="checkbox" id="setup-manual-mode" />
          <span><strong>线下实体发牌手动录入模式</strong>（若玩家已从实体牌堆抽卡，勾选此项为每位座位指定角色）</span>
        </label>
        <button type="button" id="btn-setup-autofill" class="btn btn-outline btn-sm hidden">🎲 随机不重复预填</button>
      </div>
      <div id="setup-seats-box" style="margin-top:0.75rem;"></div>
    </div>

    <div class="btn-group">
      <button id="btn-create-game" class="btn btn-gold">🚀 生成中枢议会并进入首夜互认</button>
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

    // 若已选满，同步派别人数统计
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

    let html = '<div class="form-grid">';
    for (let i = 1; i <= n; i += 1) {
      html += `
        <div class="form-field">
          <label>${i}号玩家称呼</label>
          <input type="text" class="setup-player-name" value="${i}号玩家" />
          ${isManual ? `<select class="setup-player-char">${charOptions}</select>` : ''}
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
    const pool = CHARACTERS.filter((c) => !c.isOptional)
      .map((c) => c.id)
      .sort(() => Math.random() - 0.5);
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
    <h2>🌙 准备阶段 · 自由卫队首夜互认</h2>
    <div class="alert-warn">
      <strong>GM 核对：</strong>请让全体玩家闭眼，唤醒以下 <strong>自由卫队</strong> 成员睁眼互相确认身份，确认完毕后全员闭眼并进入第 1 轮。
    </div>
    <div class="action-subbox privacy-secret">
      <h4>🔴 本局自由卫队（Physicalists）名单</h4>
      <ul>
        ${physList.map((p) => `<li><strong>${p.seat}号 ${p.name}</strong> — ${p.zhName} (${p.enName})</li>`).join('')}
      </ul>
    </div>
    <button id="btn-start-r1" class="btn btn-gold">▶ 首夜互认完成，进入第 1 轮</button>
  `;
  document.getElementById('btn-start-r1').onclick = () => commitState(startRoundOne(state));
}

function renderNightPanel(container) {
  const rs = state.roundState;
  const alivePlayers = state.players.filter((p) => p.alive);
  const alivePhys = alivePlayers.filter((p) => p.faction === 'physicalism');

  if (state.round === 1 && !rs.nightResolved) {
    container.innerHTML = `
      <h2>🌑 第 1 轮 · 夜晚暗杀（首夜禁刀）</h2>
      <div class="alert-ok">根据规则，<strong>首个夜晚不可发动暗杀</strong>。请确认流程后直接推进至第 1 轮黎明阶段。</div>
      <button id="btn-first-night-dawn" class="btn btn-gold">☀️ 跳过首夜暗杀，进入第 1 轮黎明</button>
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
      return p ? `${p.seat}号(${cnt}枚${cnt >= 2 ? '⚠️过载失效' : ''})` : '';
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
    <h2>🌑 第 ${state.round} 轮 · 夜晚暗杀结算</h2>
    <div class="action-subbox privacy-secret">
      <h4>🛡️ 上轮资源阶段记录的保护状态</h4>
      <p>防御令牌保护：${protectedSummary || '无'}</p>
      <p>特殊技能保护：${specialSummary || '无'}</p>
    </div>

    ${!rs.nightResolved ? `
      <div class="form-grid">
        <div class="form-field">
          <label>自由卫队暗杀目标</label>
          <select id="night-target">
            <option value="">放弃暗杀（平安夜）</option>
            ${alivePlayers.map((p) => `<option value="${p.id}">${p.seat}号 ${p.name}（${p.zhName}）</option>`).join('')}
          </select>
        </div>
      </div>
      <button id="btn-resolve-night" class="btn btn-primary">⚔️ 结算夜晚暗杀</button>
    ` : `
      <div class="alert-ok"><strong>夜晚结算结果：</strong>${rs.nightResolutionSummary}</div>
      ${rs.pendingEcclesPlayerId ? `
        <div class="action-subbox">
          <h4>⚡ Eccles 发动【Consciousness Shock 意识震荡】</h4>
          <p class="muted">选择一名当晚参与暗杀的自由卫队成员，使其在下一轮无法参加探索和投票：</p>
          <div class="form-grid">
            <select id="eccles-target">
              ${alivePhys.map((p) => `<option value="${p.id}" ${rs.ecclesPretargetId === p.id ? 'selected' : ''}>${p.seat}号 ${p.name}（${p.zhName}）</option>`).join('')}
            </select>
            <button id="btn-eccles-shock" class="btn btn-danger">⚡ 确认震荡该自由卫队</button>
          </div>
        </div>
      ` : ''}
      <button id="btn-to-dawn" class="btn btn-gold">☀️ 天亮了，进入阶段 2 · 黎明播报</button>
    `}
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
    <h2>☀️ 第 ${state.round} 轮 · 黎明阶段</h2>
    <div class="alert-ok">${state.publicBroadcast.dawnReport}</div>

    <div class="form-grid">
      <div class="form-field">
        <label>公共任务 D20 掷骰（11–20 触发）</label>
        <div style="display:flex;gap:0.4rem;align-items:center;">
          <input type="number" id="dawn-mission-roll" min="1" max="20" value="${rs.missionRoll ?? ''}" placeholder="1-20" style="width:90px;" />
          <button type="button" id="btn-dawn-rand-roll" class="btn btn-outline btn-sm">🎲 投掷 D20</button>
        </div>
        <span class="muted" id="dawn-roll-hint" style="font-size:0.8rem;">请输入或投掷 D20 判定本轮是否触发公共任务</span>
      </div>
      <div class="form-field">
        <label>若触发公共任务（选择或抽取任务卡）</label>
        <div style="display:flex;gap:0.4rem;align-items:center;">
          <select id="dawn-mission-select" style="flex:1;">${missionOptions}</select>
          <button type="button" id="btn-dawn-rand-mission" class="btn btn-outline btn-sm">🎲 随机抽取</button>
        </div>
      </div>
    </div>

    <div class="btn-group">
      <button id="btn-dawn-confirm-explore" class="btn btn-gold">✅ 确认本轮判定并进入阶段 3A · 地点探索</button>
    </div>
  `;

  const rollInput = document.getElementById('dawn-mission-roll');
  const rollHint = document.getElementById('dawn-roll-hint');
  const missionSelect = document.getElementById('dawn-mission-select');

  function updateRollHint() {
    const val = Number(rollInput.value);
    if (!rollInput.value || !Number.isFinite(val)) {
      rollHint.textContent = '请输入或投掷 D20 判定本轮是否触发公共任务（未填则视为无任务）';
      rollHint.style.color = '';
      missionSelect.disabled = false;
    } else if (val >= 11) {
      rollHint.textContent = `D20 = ${val}（11–20）：🎯 触发公共任务！请确认右侧任务卡`;
      rollHint.style.color = '#f5d061';
      missionSelect.disabled = false;
    } else {
      rollHint.textContent = `D20 = ${val}（1–10）：本轮不触发公共任务`;
      rollHint.style.color = '#94a3b8';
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
    <h2>🗺️ 第 ${state.round} 轮 · 阶段 3A 地点探索</h2>

    ${!rs.exploreResolved ? `
      <div class="alert-ok">
        <strong>规则提示：</strong>实验室产出的「数据碎片」与「病毒」将直接进入公共池并自动折算 Plato 进度（个人仅持有证据与防御令牌）。所有角色特殊技能统一在下一阶段 <strong>3B · 特殊技能申请</strong> 集中处理。
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label>公共 D20 骰子点数（1–20）</label>
          <div style="display:flex;gap:0.4rem;">
            <input type="number" id="exp-roll" min="1" max="20" value="${rs.exploreRoll ?? ''}" placeholder="输入D20" style="width:100px;" />
            <button id="btn-exp-rand" class="btn btn-outline btn-sm">🎲 投掷 D20</button>
          </div>
        </div>
      </div>

      <div class="action-subbox">
        <h4>📝 录入每位存活玩家提交的探索地点</h4>
        <table class="data-table compact">
          <thead><tr><th>座位</th><th>姓名</th><th>探索地点</th></tr></thead>
          <tbody>
            ${alive.map((p) => `
              <tr>
                <td>${p.seat}号</td>
                <td>${p.name} ${p.statuses.shocked ? '<span class="status-chip">震荡禁赛</span>' : ''}</td>
                <td>
                  ${p.statuses.shocked ? '<span class="muted">本轮不可探索</span>' : `
                    <select class="exp-choice" data-pid="${p.id}">
                      <option value="archives">📜 档案馆 (13–19成功)</option>
                      <option value="laboratory">🧬 实验室 (10–19成功)</option>
                      <option value="military">🛡️ 军事区 (13–19成功)</option>
                    </select>
                  `}
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <button id="btn-resolve-explore" class="btn btn-primary">⚡ 一键结算全部探索结果 & 生成【附4】</button>
    ` : `
      <div class="alert-ok">公共 D20 = <strong>${rs.exploreRoll}</strong> · 探索结果已自动计入公共池与各玩家证据/防御令牌。</div>
      <div class="action-subbox">
        <h4>📋 【附 4 · 探索表】信封返还结果清单（GM 私下抄录返还）</h4>
        <table class="data-table compact">
          <thead><tr><th>玩家</th><th>地点</th><th>判定结果</th><th>奖励 / 危机</th></tr></thead>
          <tbody>
            ${alive.map((p) => {
              const r = rs.exploreResults[p.id];
              if (!r) return '';
              return `<tr>
                <td>${p.seat}号 ${p.name}</td>
                <td>${r.location ? LOCATIONS[r.location].name : '-'}</td>
                <td>${r.summary}</td>
                <td>${r.rewardText}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      <button id="btn-to-resource" class="btn btn-gold">📦 进入阶段 3B · 资源申请与特殊技能集中结算</button>
    `}
  `;

  if (!rs.exploreResolved) {
    document.getElementById('btn-exp-rand').onclick = () => {
      document.getElementById('exp-roll').value = Math.floor(Math.random() * 20) + 1;
    };
    document.getElementById('btn-resolve-explore').onclick = () => {
      try {
        const roll = Number(document.getElementById('exp-roll').value);
        const choices = {};
        document.querySelectorAll('.exp-choice').forEach((sel) => {
          choices[sel.dataset.pid] = sel.value;
        });

        commitState(resolveExploration(state, { roll, choices }));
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
    if (p.statuses.shocked) return '<span class="status-chip">💫 震荡禁赛</span>';
    if (p.statuses.radiated) return '<span class="status-chip">☢️ 辐射禁技</span>';
    if (p.skillUsed) return '<span class="tag">本局已用</span>';
    return '<span class="tag tag-gold">可用</span>';
  };

  container.innerHTML = `
    <h2>📦 第 ${state.round} 轮 · 阶段 3B 资源申请与特殊技能集中结算</h2>

    ${!rs.resourceResolved ? `
      <div class="action-subbox">
        <h4>1. 防御令牌保护申请（个人仅持有证据与防御令牌，碎片与病毒已直接入公共池）</h4>
        <table class="data-table compact">
          <thead><tr><th>玩家</th><th>持有证据 / 防御令牌</th><th>使用 1 枚防御令牌保护谁</th></tr></thead>
          <tbody>
            ${alive.map((p) => `
              <tr>
                <td>${p.seat}号 ${p.name}</td>
                <td>🔍 证据 ${p.resources.evidence} &nbsp;|&nbsp; 🛡️ 防御 ${p.resources.defense}</td>
                <td>
                  <select class="res-def-target" data-pid="${p.id}" ${p.resources.defense < 1 ? 'disabled' : ''}>
                    <option value="">不使用</option>
                    ${alive.map((t) => `<option value="${t.id}">${t.seat}号 ${t.name}</option>`).join('')}
                  </select>
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <div class="action-subbox">
        <h4>2. 证据查验（消耗 2 份证据）与自由卫队刺探派系</h4>
        <div id="res-checks-list"><p class="muted checks-empty-hint">暂无查验或刺探申请，点击下方按钮按需添加。</p></div>
        <div class="btn-group" style="margin-top:0.5rem;">
          <button id="btn-add-ev-check" class="btn btn-outline btn-sm">+ 添加「2证据查验是否自由卫队」</button>
          <button id="btn-add-probe" class="btn btn-outline btn-sm">+ 添加自由卫队「刺探派系」</button>
        </div>
      </div>

      <div class="action-subbox privacy-secret">
        <h4>3. 全角色特殊技能集中申请</h4>
        <div class="stack-list">
          ${searle ? `
            <div class="codex-item">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>Searle（${searle.seat}号）· Chinese Room（中文房间）</strong>
                ${statusTag(searle)}
              </div>
              <label style="display:flex;align-items:center;gap:0.45rem;margin-top:0.25rem;cursor:pointer;">
                <input type="checkbox" id="skill-searle" ${searleCanTrigger ? '' : 'disabled'} />
                <span>${searleCanTrigger ? '本轮实验室失败/大失败，发动【中文房间】重置为成功（+1 碎片入公共池）' : '当前不可发动（需本轮探索实验室失败或大失败且未使用过）'}</span>
              </label>
            </div>` : ''}

          ${descartes ? `
            <div class="codex-item">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>Descartes（${descartes.seat}号）· Cogito Ergo Sum（我思故我在）</strong>
                ${statusTag(descartes)}
              </div>
              <label style="display:flex;align-items:center;gap:0.45rem;margin-top:0.25rem;cursor:pointer;">
                <input type="checkbox" id="skill-descartes" ${!descartes.skillUsed && !descartes.statuses.shocked && !descartes.statuses.radiated ? '' : 'disabled'} />
                <span>公开亮出身份发动：向公共池注入 2 份碎片（+1），并使 Plato 进度额外 +1</span>
              </label>
            </div>` : ''}

          ${smart ? `
            <div class="codex-item">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>Smart（${smart.seat}号）· Identity Theory（同一论）</strong>
                ${statusTag(smart)}
              </div>
              <select id="skill-smart-target" ${!smart.skillUsed && !smart.statuses.shocked && !smart.statuses.radiated ? '' : 'disabled'}>
                <option value="">本轮不使用</option>
                ${senateTargets.map((t) => `<option value="${t.id}">${t.seat}号 ${t.name}（${t.zhName}）</option>`).join('')}
              </select>
            </div>` : ''}

          ${putnam ? `
            <div class="codex-item">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>Putnam（${putnam.seat}号）· Functional Protection（功能性保护）</strong>
                ${statusTag(putnam)}
              </div>
              <select id="res-putnam-target" ${!putnam.skillUsed && !putnam.statuses.shocked && !putnam.statuses.radiated ? '' : 'disabled'}>
                <option value="">本轮不使用</option>
                ${alive.map((t) => `<option value="${t.id}">${t.seat}号 ${t.name}</option>`).join('')}
              </select>
            </div>` : ''}

          ${jackson ? `
            <div class="codex-item">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>Jackson（${jackson.seat}号）· Knowledge Argument（知识论证）</strong>
                ${statusTag(jackson)}
              </div>
              <select id="res-jackson-target" ${!jackson.skillUsed && !jackson.statuses.shocked && !jackson.statuses.radiated ? '' : 'disabled'}>
                <option value="">本轮不使用</option>
                ${alive.map((t) => `<option value="${t.id}">${t.seat}号 ${t.name}</option>`).join('')}
              </select>
            </div>` : ''}

          ${eccles ? `
            <div class="codex-item">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>Eccles（${eccles.seat}号）· Consciousness Shock（意识震荡预登记）</strong>
                ${statusTag(eccles)}
              </div>
              <select id="skill-eccles-preset" ${!eccles.skillUsed && !eccles.statuses.radiated ? '' : 'disabled'}>
                <option value="">暂不预登记（若今晚遇害可在夜晚阶段现场指定）</option>
                ${alive.map((t) => `<option value="${t.id}" ${rs.ecclesPretargetId === t.id ? 'selected' : ''}>预登记怀疑目标：${t.seat}号 ${t.name}</option>`).join('')}
              </select>
            </div>` : ''}

          ${superSpartan ? `
            <div class="codex-item">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong>The Super-Spartan（${superSpartan.seat}号）· 首次防查验护盾（被动）</strong>
                <span class="tag ${superSpartan.superSpartanShieldAvailable ? 'tag-gold' : ''}">${superSpartan.superSpartanShieldAvailable ? '待触发' : '已消耗'}</span>
              </div>
              <span class="muted">当上方「2证据查验」首次命中时自动返回错误答复；不免疫 Jackson 技能。</span>
            </div>` : ''}

          ${!searle && !descartes && !smart && !putnam && !jackson && !eccles && !superSpartan ? '<span class="muted">本局存活成员中无特殊技能角色。</span>' : ''}
        </div>
      </div>

      <button id="btn-resolve-resource" class="btn btn-primary">⚡ 结算资源、特殊技能、公共任务与生成【附3】</button>
    ` : `
      <div class="alert-ok">资源、特殊技能与公共任务已结算完成！${rs.missionOutcomeText || ''}</div>
      ${rs.missionTriggered && rs.mission?.type === 'manual' && !rs.missionCompleted ? `
        <div style="margin-bottom:0.85rem;">
          <button id="btn-manual-mission-ok" class="btn btn-outline btn-sm">✅ 手动判定该扩展公共任务达成</button>
        </div>
      ` : ''}
      <div class="action-subbox">
        <h4>📋 【附 3 · 资源申请表】调查与技能结果返还清单（私密填写返还玩家）</h4>
        ${rs.resourceSlips.length ? `
          <ul>${rs.resourceSlips.map((s) => `<li><strong>${s.seat}号 ${s.name}</strong> [${s.type}]：${s.result}</li>`).join('')}</ul>
        ` : '<p class="muted">本轮无调查或技能返还条目。</p>'}
      </div>
      <button id="btn-to-council" class="btn btn-gold">🏛️ 进入阶段 4 · 议会讨论与处决投票</button>
    `}
  `;

  if (!rs.resourceResolved) {
    const checksList = document.getElementById('res-checks-list');
    const aliveOpts = alive.map((p) => `<option value="${p.id}">${p.seat}号 ${p.name}</option>`).join('');

    function syncChecksEmptyHint() {
      const hasRows = checksList.querySelector('.ev-check-row, .probe-row');
      const existingHint = checksList.querySelector('.checks-empty-hint');
      if (!hasRows && !existingHint) {
        const p = document.createElement('p');
        p.className = 'muted checks-empty-hint';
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
      row.className = 'check-item-row ev-check-row';
      row.innerHTML = `
        <div class="form-field"><label>申请人（需≥2证据）</label><select class="ev-req">${aliveOpts}</select></div>
        <div class="form-field"><label>查验目标</label><select class="ev-tgt">${aliveOpts}</select></div>
        <button type="button" class="btn btn-danger btn-sm btn-remove-check-row">✕ 删除</button>
      `;
      checksList.appendChild(row);
      bindRowDelete(row);
      syncChecksEmptyHint();
    };

    document.getElementById('btn-add-probe').onclick = () => {
      const row = document.createElement('div');
      row.className = 'check-item-row probe-row';
      row.innerHTML = `
        <div class="form-field"><label>刺探者（自由卫队）</label><select class="pr-req">${aliveOpts}</select></div>
        <div class="form-field"><label>目标 A</label><select class="pr-t1">${aliveOpts}</select></div>
        <div class="form-field"><label>目标 B</label><select class="pr-t2">${aliveOpts}</select></div>
        <button type="button" class="btn btn-danger btn-sm btn-remove-check-row">✕ 删除</button>
      `;
      checksList.appendChild(row);
      bindRowDelete(row);
      syncChecksEmptyHint();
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
    const manualBtn = document.getElementById('btn-manual-mission-ok');
    if (manualBtn) {
      manualBtn.onclick = () => {
        const next = cloneState(state);
        evaluatePublicMission(next, true);
        commitState(next);
      };
    }
    document.getElementById('btn-to-council').onclick = () => commitState(enterCouncilPhase(state));
  }
}

function renderCouncilPanel(container) {
  const rs = state.roundState;
  const alive = state.players.filter((p) => p.alive);
  const decrees = [];
  if (rs.activeDecrees.emergencyDecree) decrees.push('⚖️ 【紧急法令】处决需超过半数有效票');
  if (rs.activeDecrees.politicalAmnesty) decrees.push('🕊️ 【政治赦免】得票最高者免死（平票除外）');
  if (rs.activeDecrees.mediaBlackout) decrees.push('🔇 【新闻封锁】禁止全场交流本轮探索情报');

  container.innerHTML = `
    <h2>🏛️ 第 ${state.round} 轮 · 阶段 4 议会讨论与处决投票</h2>
    ${decrees.length ? `<div class="alert-warn"><strong>本轮生效法令：</strong>${decrees.join('；')}</div>` : ''}

    ${!rs.councilResolved ? `
      <div class="action-subbox">
        <h4>🗳️ 公开投票记录（每位存活未受震荡的玩家投 1 票或弃权）</h4>
        <table class="data-table compact">
          <thead><tr><th>投票人</th><th>投票对象</th></tr></thead>
          <tbody>
            ${alive.map((p) => `
              <tr>
                <td>${p.seat}号 ${p.name} ${p.statuses.shocked ? '<span class="status-chip">震荡禁投</span>' : ''}</td>
                <td>
                  ${p.statuses.shocked ? '<span class="muted">无法投票</span>' : `
                    <select class="council-vote" data-pid="${p.id}">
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

      <div class="btn-group">
        <button id="btn-resolve-vote" class="btn btn-danger">⚖️ 统计投票并执行处决</button>
        <button id="btn-skip-vote" class="btn btn-outline">无人提名 / 跳过处决</button>
      </div>
    ` : `
      <div class="alert-ok"><strong>议会表决结果：</strong>${rs.councilSummary}</div>
      <button id="btn-next-round" class="btn btn-gold">🌙 结束第 ${state.round} 轮，进入第 ${state.round + 1} 轮夜晚</button>
    `}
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
    list.innerHTML = '<p class="muted">尚未创建对局，请在左侧配置人数并开启第 1 轮。</p>';
    return;
  }

  list.innerHTML = state.players
    .map((p) => {
      const f = FACTIONS[p.faction];
      const statuses = [];
      if (p.statuses.radiated) statuses.push('☢️ 辐射禁技');
      if (p.statuses.shortCircuit) statuses.push('⚡ 防御短路');
      if (p.statuses.shocked) statuses.push('💫 意识震荡');
      if (p.revealed) statuses.push('📢 已亮牌');

      return `
        <div class="player-row ${p.alive ? '' : 'dead'}">
          <div class="player-main">
            <div class="player-title-line">
              <span class="seat-num">${p.seat}号</span>
              <strong>${p.name}</strong>
              <span class="tag ${f.badgeClass} privacy-secret">${f.name} · ${p.zhName}</span>
              ${!p.alive ? '<span class="tag">已淘汰</span>' : ''}
              ${statuses.map((s) => `<span class="status-chip">${s}</span>`).join('')}
            </div>
            <div class="player-res-line privacy-secret">
              <span>🔍 证据 ${p.resources.evidence}</span>
              <span>🛡️ 防御 ${p.resources.defense}</span>
              <span>✨ 技能: ${p.skillUsed ? '已用' : '可用'}</span>
            </div>
          </div>
          <button class="btn btn-sm btn-outline btn-edit-player" data-pid="${p.id}">⚙️ 微调</button>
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
    <div class="form-grid">
      <div class="form-field">
        <label>玩家姓名</label>
        <input type="text" id="m-name" value="${p.name}" />
      </div>
      <div class="form-field">
        <label>生存状态</label>
        <select id="m-alive">
          <option value="true" ${p.alive ? 'selected' : ''}>存活</option>
          <option value="false" ${!p.alive ? 'selected' : ''}>已淘汰</option>
        </select>
      </div>
      <div class="form-field">
        <label>证据</label>
        <input type="number" id="m-ev" min="0" value="${p.resources.evidence}" />
      </div>
      <div class="form-field">
        <label>防御令牌</label>
        <input type="number" id="m-def" min="0" value="${p.resources.defense}" />
      </div>
    </div>
    <div class="action-subbox">
      <label style="display:block;margin-bottom:0.35rem;"><input type="checkbox" id="m-skill-used" ${p.skillUsed ? 'checked' : ''} /> 技能已消耗</label>
      <label style="display:block;margin-bottom:0.35rem;"><input type="checkbox" id="m-rad" ${p.statuses.radiated ? 'checked' : ''} /> 辐射状态（禁技能）</label>
      <label style="display:block;margin-bottom:0.35rem;"><input type="checkbox" id="m-short" ${p.statuses.shortCircuit ? 'checked' : ''} /> 防御系统短路（禁令牌）</label>
      <label style="display:block;"><input type="checkbox" id="m-shock" ${p.statuses.shocked ? 'checked' : ''} /> 意识震荡（禁探索与投票）</label>
    </div>
    <button id="btn-save-player-edit" class="btn btn-gold">💾 保存微调</button>
  `;
  modal.classList.remove('hidden');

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
    modal.classList.add('hidden');
    commitState(syncWinner(next));
  };
}

// ============================================================
// 静态图鉴与日志渲染
// ============================================================
function renderStaticReferenceTabs() {
  // 附1 推荐人数表
  document.getElementById('preset-table-body').innerHTML = Object.entries(PLAYER_PRESETS)
    .map(([total, c]) => {
      const target = c.substance + c.property + 4;
      return `<tr><td><strong>${total} 人</strong></td><td>${c.substance}</td><td>${c.property}</td><td>${c.physicalism}</td><td>${target} 点</td></tr>`;
    })
    .join('');

  // 三地点规则
  document.getElementById('locations-rule-list').innerHTML = Object.values(LOCATIONS)
    .map(
      (loc) => `
      <div class="action-subbox">
        <h4>${loc.icon} ${loc.name} (${loc.enName})</h4>
        <p class="muted">${loc.desc}</p>
        <ul class="checklist">
          ${loc.ranges.map((r) => `<li><strong>${r.label}：</strong>${r.effect}</li>`).join('')}
        </ul>
      </div>`
    )
    .join('');

  // 人物图鉴
  renderCharacterCodex('all');

  // 公共任务图鉴（5 张标准任务）
  document.getElementById('codex-missions').innerHTML = PUBLIC_MISSIONS
    .map(
      (m) => `
      <div class="codex-item">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:0.5rem;">
          <strong>${m.zhTitle} (${m.title})</strong>
          <span class="tag tag-gold">标准卡</span>
        </div>
        <div class="muted">条件：${m.conditionText}</div>
        <div>奖励：${m.rewardText}</div>
      </div>`
    )
    .join('');

  // 哲学词条
  renderGlossary('');
}

function renderCharacterCodex(factionFilter) {
  const list = factionFilter === 'all' ? CHARACTERS : CHARACTERS.filter((c) => c.faction === factionFilter);
  document.getElementById('codex-characters').innerHTML = list
    .map((c) => {
      const f = FACTIONS[c.faction];
      return `
        <div class="codex-item">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;">
            <strong>${c.zhName} · ${c.enName}</strong>
            <span class="tag ${f.badgeClass}">${f.name}</span>
          </div>
          <div><strong>技能：</strong>${c.skillName || '无技能'}</div>
          <div class="muted">${c.skillDesc}</div>
          <div style="font-size:0.8rem;color:#cbd5e1;margin-top:0.2rem;">📖 ${c.philosophyNote}</div>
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
      <div class="codex-item">
        <strong style="color:var(--gold-bright);">${item.term}</strong>
        <div class="muted">${item.desc}</div>
      </div>`
    )
    .join('');
}

function renderLogs() {
  const el = document.getElementById('full-log-list');
  if (!state.logs.length) {
    el.innerHTML = '<p class="muted">暂无对局事件记录。</p>';
    return;
  }
  el.innerHTML = state.logs
    .map((l) => `<div class="log-entry"><strong>[第${l.round}轮 · ${PHASE_LABELS[l.phase] || l.phase}]</strong> ${l.text}</div>`)
    .join('');
}

// ============================================================
// 全局事件绑定
// ============================================================
function switchTab(tabId) {
  document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabId));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabId}`));
}

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.getElementById('btn-privacy').onclick = () => {
  privacyMode = !privacyMode;
  document.body.classList.toggle('privacy-on', privacyMode);
  document.getElementById('btn-privacy').textContent = privacyMode ? '👁️ 防窥模式：开' : '👁️ 防窥模式：关';
};

document.getElementById('btn-toggle-script').onclick = () => {
  scriptCollapsed = !scriptCollapsed;
  document.getElementById('btn-toggle-script').textContent = scriptCollapsed ? '展开台词' : '折叠台词';
  renderGuideCard();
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
      state = imported;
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
  document.getElementById('player-edit-modal').classList.add('hidden');
};
document.querySelector('#player-edit-modal .modal-backdrop').onclick = () => {
  document.getElementById('player-edit-modal').classList.add('hidden');
};

document.querySelectorAll('.filter-char').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.filter-char').forEach((b) => b.classList.remove('btn-gold', 'active'));
    btn.classList.add('btn-gold', 'active');
    renderCharacterCodex(btn.dataset.faction);
  };
});

document.getElementById('glossary-search').addEventListener('input', (ev) => {
  renderGlossary(ev.target.value);
});

// 初始化渲染
renderStaticReferenceTabs();
saveAndSync(false);
