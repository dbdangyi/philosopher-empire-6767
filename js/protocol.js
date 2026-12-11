/**
 * 《哲人帝国 6767》玩家客户端联机协议、座位鉴权与零剧透状态投影
 * 零 DOM 依赖，可在浏览器与 Node.js 测试环境中直接运行
 */

import { FACTIONS, LOCATIONS } from './data.js?v=20261210v7';
import { PHASE_LABELS, cloneState, getCharacterById } from './engine.js?v=20261210v7';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(length = 6) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
  }
  return code;
}

export function getMaxSeatCount(state) {
  if (state?.gameStarted && Array.isArray(state.players) && state.players.length > 0) {
    return state.players.length;
  }
  const n = Number(state?.lobbyConfig?.playerCount);
  return Number.isInteger(n) && n >= 6 && n <= 18 ? n : 10;
}

export function createSeatRegistry(initialBindings = {}) {
  const bindings = {};
  if (initialBindings && typeof initialBindings === 'object') {
    for (const [seatKey, val] of Object.entries(initialBindings)) {
      if (!val || typeof val !== 'object') continue;
      const seat = Number(seatKey);
      if (!Number.isInteger(seat) || seat < 1) continue;
      bindings[seat] = {
        seat,
        nickname: String(val.nickname || `${seat}号玩家`),
        pin: String(val.pin || ''),
        clientToken: String(val.clientToken || ''),
        connIds: [],
        lastSeenAt: Number(val.lastSeenAt || 0),
      };
    }
  }
  return { bindings };
}

export function serializeSeatRegistry(registry) {
  const out = {};
  for (const [seatKey, entry] of Object.entries(registry?.bindings || {})) {
    out[seatKey] = {
      seat: entry.seat,
      nickname: entry.nickname,
      pin: entry.pin,
      clientToken: entry.clientToken,
      lastSeenAt: entry.lastSeenAt,
    };
  }
  return out;
}

export function getBoundSeatForConnection(registry, connId) {
  if (!connId) return null;
  for (const entry of Object.values(registry?.bindings || {})) {
    if (Array.isArray(entry.connIds) && entry.connIds.includes(connId)) {
      return entry.seat;
    }
  }
  return null;
}

export function markConnectionOffline(registry, connId) {
  if (!connId) return false;
  let changed = false;
  for (const entry of Object.values(registry?.bindings || {})) {
    if (Array.isArray(entry.connIds) && entry.connIds.includes(connId)) {
      entry.connIds = entry.connIds.filter((id) => id !== connId);
      changed = true;
    }
  }
  return changed;
}

export function attachConnectionToSeat(registry, seat, connId) {
  if (!connId) return;
  markConnectionOffline(registry, connId);
  const entry = registry.bindings[seat];
  if (entry) {
    if (!Array.isArray(entry.connIds)) entry.connIds = [];
    if (!entry.connIds.includes(connId)) entry.connIds.push(connId);
    entry.lastSeenAt = Date.now();
  }
}

export function claimSeat(registry, state, { seat, nickname, pin, clientToken, connId }) {
  const seatNum = Number(seat);
  const maxSeats = getMaxSeatCount(state);
  if (!Number.isInteger(seatNum) || seatNum < 1 || seatNum > maxSeats) {
    return { ok: false, error: `无效座位号（当前有效范围：1–${maxSeats}）` };
  }

  const cleanToken = String(clientToken || '').trim();
  const cleanPin = String(pin || '').trim();
  const cleanName = String(nickname || '').trim().slice(0, 24);
  if (!cleanToken) {
    return { ok: false, error: '缺少客户端会话凭证，请刷新页面重试' };
  }

  const existing = registry.bindings[seatNum];
  if (!existing) {
    if (!/^\d{4}$/.test(cleanPin)) {
      return { ok: false, error: '首次入座请设置 4 位数字 PIN 码（用于换机重连）' };
    }
    const finalName = cleanName || state?.players?.[seatNum - 1]?.name || `${seatNum}号玩家`;
    registry.bindings[seatNum] = {
      seat: seatNum,
      nickname: finalName,
      pin: cleanPin,
      clientToken: cleanToken,
      connIds: connId ? [connId] : [],
      lastSeenAt: Date.now(),
    };
    markConnectionOffline(registry, connId);
    registry.bindings[seatNum].connIds = connId ? [connId] : [];
    return { ok: true, seat: seatNum, nickname: finalName, reconnected: false };
  }

  if (existing.clientToken === cleanToken) {
    if (cleanName && !state?.gameStarted) {
      existing.nickname = cleanName;
    }
    attachConnectionToSeat(registry, seatNum, connId);
    return { ok: true, seat: seatNum, nickname: existing.nickname, reconnected: true };
  }

  if (!/^\d{4}$/.test(cleanPin) || cleanPin !== existing.pin) {
    return { ok: false, error: '该座位已被其他设备认领，请输入正确的 4 位 PIN 码接管，或联系 GM 解绑' };
  }

  const replacedConnIds = (existing.connIds || []).filter((id) => id !== connId);
  existing.clientToken = cleanToken;
  if (cleanName && !state?.gameStarted) {
    existing.nickname = cleanName;
  }
  existing.connIds = connId ? [connId] : [];
  existing.lastSeenAt = Date.now();
  return { ok: true, seat: seatNum, nickname: existing.nickname, reconnected: true, replacedConnIds };
}

export function unbindSeat(registry, seat) {
  const seatNum = Number(seat);
  const existing = registry.bindings[seatNum];
  if (!existing) return [];
  const kickedConnIds = [...(existing.connIds || [])];
  delete registry.bindings[seatNum];
  return kickedConnIds;
}

export function clearAllBindings(registry) {
  const kickedConnIds = [];
  for (const entry of Object.values(registry.bindings)) {
    kickedConnIds.push(...(entry.connIds || []));
  }
  registry.bindings = {};
  return kickedConnIds;
}

export function buildLobbyView(state, registry, roomCode) {
  const maxSeats = getMaxSeatCount(state);
  const seats = [];
  for (let i = 1; i <= maxSeats; i += 1) {
    const bound = registry?.bindings?.[i] || null;
    const player = state?.gameStarted ? state.players.find((p) => p.seat === i) : null;
    const lobbyName = state?.lobbyConfig?.playerNames?.[i];
    seats.push({
      seat: i,
      name: player ? player.name : (bound?.nickname || lobbyName || `${i}号玩家`),
      alive: player ? player.alive : true,
      bound: Boolean(bound),
      online: Boolean(bound && Array.isArray(bound.connIds) && bound.connIds.length > 0),
    });
  }
  return {
    type: 'LOBBY_VIEW',
    roomCode,
    gameStarted: Boolean(state?.gameStarted),
    round: Number(state?.round || 0),
    phase: state?.phase || 'SETUP',
    seats,
  };
}

/**
 * 为指定玩家构建严格零剧透的个人视图
 * 绝不包含：他人未公开身份/阵营/资源/状态、publicPool 余留数、Super-Spartan 护盾状态、他人密函
 */
export function buildPlayerView(state, playerId, registry, roomCode) {
  const pid = Number(playerId);
  const maxSeats = getMaxSeatCount(state);
  const binding = registry?.bindings?.[pid] || null;

  if (!state?.gameStarted) {
    return {
      type: 'PLAYER_VIEW',
      roomCode,
      gameStarted: false,
      round: 0,
      phase: 'SETUP',
      phaseLabel: PHASE_LABELS.SETUP,
      platoProgress: 0,
      platoTarget: 20,
      winner: null,
      headline: state?.publicBroadcast?.headline || '等待 GM 开启对局并分配身份',
      dawnReport: '',
      mission: null,
      activeDecrees: { emergencyDecree: false, politicalAmnesty: false, mediaBlackout: false },
      revealedFactionCounts: null,
      seats: buildLobbyView(state, registry, roomCode).seats,
      me: {
        id: pid,
        seat: pid,
        name: binding?.nickname || state?.lobbyConfig?.playerNames?.[pid] || `${pid}号玩家`,
        alive: true,
        revealed: false,
        characterId: null,
        enName: null,
        zhName: null,
        faction: null,
        factionName: null,
        camp: null,
        campName: null,
        skillName: null,
        skillPhase: null,
        skillDesc: null,
        philosophyNote: null,
        skillUsed: false,
        resources: { evidence: 0, defense: 0 },
        statuses: { radiated: false, shortCircuit: false, shocked: false },
        privateLogs: [],
      },
      teammates: null,
      nightContext: null,
      mySubmission: null,
    };
  }

  const me = state.players.find((p) => p.id === pid || p.seat === pid);
  if (!me) {
    return {
      type: 'PLAYER_VIEW',
      roomCode,
      gameStarted: true,
      error: `未找到 ${pid} 号玩家（当前对局共 ${maxSeats} 人）`,
    };
  }

  const rs = state.roundState || {};
  const subs = rs.clientSubmissions || {};
  const char = getCharacterById(me.characterId);
  const myFaction = FACTIONS[me.faction];
  const revealAllWinner = Boolean(state.winner && !state.sandboxContinue);

  const seats = state.players.map((p) => {
    const b = registry?.bindings?.[p.seat];
    const shouldReveal = Boolean(p.revealed || revealAllWinner);
    const f = FACTIONS[p.faction];
    return {
      id: p.id,
      seat: p.seat,
      name: p.name,
      alive: p.alive,
      revealed: Boolean(p.revealed),
      revealedLabel: shouldReveal ? `${p.zhName} (${f.name})` : '',
      online: Boolean(b && Array.isArray(b.connIds) && b.connIds.length > 0),
    };
  });

  // 仅自由卫队可见队友名单
  const teammates = me.faction === 'physicalism'
    ? state.players
        .filter((p) => p.faction === 'physicalism')
        .map((p) => ({
          id: p.id,
          seat: p.seat,
          name: p.name,
          zhName: p.zhName,
          enName: p.enName,
          alive: p.alive,
          isMe: p.id === me.id,
        }))
    : null;

  // 夜晚阶段专属上下文
  let nightContext = null;
  if (state.phase === 'NIGHT') {
    const isPhysNightActive = me.faction === 'physicalism' && me.alive && state.round >= 2 && !rs.nightResolved;
    const isEcclesPending = rs.nightResolved && rs.pendingEcclesPlayerId === me.id;
    nightContext = {
      isFirstNight: state.round === 1,
      nightResolved: Boolean(rs.nightResolved),
      canProposeKill: isPhysNightActive,
      proposals: isPhysNightActive
        ? state.players
            .filter((p) => p.faction === 'physicalism' && p.alive)
            .map((p) => ({
              seat: p.seat,
              name: p.name,
              targetId: subs.nightProposals?.[p.id] !== undefined ? subs.nightProposals[p.id] : undefined,
            }))
        : null,
      canEcclesShock: isEcclesPending,
      ecclesChoiceId: isEcclesPending ? (subs.ecclesChoiceId ?? rs.ecclesPretargetId ?? null) : null,
      ecclesAssassins: isEcclesPending
        ? state.players
            .filter((p) => p.alive && p.faction === 'physicalism')
            .map((p) => ({ id: p.id, seat: p.seat, name: p.name }))
        : null,
    };
  }

  // 当前阶段个人提交状态回显
  let mySubmission = null;
  if (state.phase === 'SETUP') {
    mySubmission = { acked: Boolean(subs.setupAck?.[me.id]) };
  } else if (state.phase === 'NIGHT' && me.faction === 'physicalism' && subs.nightProposals?.[me.id] !== undefined) {
    mySubmission = { targetId: subs.nightProposals[me.id] };
  } else if (state.phase === 'EXPLORE') {
    mySubmission = {
      choice: subs.explore?.[me.id] || null,
      resolvedResult: rs.exploreResolved ? (rs.exploreResults?.[me.id] || null) : null,
    };
    if (mySubmission.resolvedResult) {
      mySubmission.resolvedResult = {
        location: mySubmission.resolvedResult.location,
        locationName: mySubmission.resolvedResult.location ? LOCATIONS[mySubmission.resolvedResult.location]?.name : null,
        roll: mySubmission.resolvedResult.roll,
        outcome: mySubmission.resolvedResult.outcome,
        summary: mySubmission.resolvedResult.summary,
        rewardText: mySubmission.resolvedResult.privateRewardText || mySubmission.resolvedResult.rewardText,
      };
    }
  } else if (state.phase === 'RESOURCE') {
    mySubmission = {
      draft: subs.resource?.[me.id] || null,
      resolved: Boolean(rs.resourceResolved),
    };
  } else if (state.phase === 'COUNCIL') {
    mySubmission = {
      vote: subs.councilVotes?.[me.id] ?? null,
      resolved: Boolean(rs.councilResolved),
      summary: rs.councilResolved ? (rs.councilSummary || '') : '',
    };
  }

  const aliveCount = state.players.filter((p) => p.alive).length;
  const mission = rs.missionTriggered && rs.mission
    ? {
        id: rs.mission.id,
        title: rs.mission.title,
        zhTitle: rs.mission.zhTitle,
        conditionText: rs.mission.conditionText,
        rewardText: rs.mission.rewardText,
        threshold: Math.floor(aliveCount / 2) + 1,
        completed: Boolean(rs.missionCompleted),
        outcomeText: rs.missionOutcomeText || '',
      }
    : null;

  const myLogs = Array.isArray(state.playerPrivateLogs?.[String(me.id)])
    ? state.playerPrivateLogs[String(me.id)]
    : [];

  return {
    type: 'PLAYER_VIEW',
    roomCode,
    gameStarted: true,
    round: state.round,
    phase: state.phase,
    phaseLabel: PHASE_LABELS[state.phase] || state.phase,
    platoProgress: state.platoProgress,
    platoTarget: state.platoTarget,
    winner: state.winner ? { ...state.winner } : null,
    headline: state.publicBroadcast?.headline || PHASE_LABELS[state.phase],
    dawnReport: state.publicBroadcast?.dawnReport || '',
    mission,
    exploreResolved: Boolean(rs.exploreResolved),
    resourceResolved: Boolean(rs.resourceResolved),
    councilResolved: Boolean(rs.councilResolved),
    councilSummary: rs.councilResolved ? (rs.councilSummary || '') : '',
    activeDecrees: { ...(rs.activeDecrees || {}) },
    revealedFactionCounts: state.publicBroadcast?.revealedFactionCounts
      ? { ...state.publicBroadcast.revealedFactionCounts }
      : null,
    seats,
    me: {
      id: me.id,
      seat: me.seat,
      name: me.name,
      alive: me.alive,
      revealed: me.revealed,
      characterId: me.characterId,
      enName: me.enName,
      zhName: me.zhName,
      faction: me.faction,
      factionName: myFaction?.name || me.faction,
      factionEnName: myFaction?.enName || '',
      camp: myFaction?.camp || '',
      campName: myFaction?.campName || '',
      factionSummary: myFaction?.summary || '',
      skillName: char?.skillName || null,
      skillPhase: char?.skillPhase || null,
      skillDesc: char?.skillDesc || '无特殊主动技能。',
      philosophyNote: char?.philosophyNote || '',
      skillUsed: Boolean(me.skillUsed),
      resources: {
        evidence: Number(me.resources?.evidence || 0),
        defense: Number(me.resources?.defense || 0),
      },
      statuses: {
        radiated: Boolean(me.statuses?.radiated),
        shortCircuit: Boolean(me.statuses?.shortCircuit),
        shocked: Boolean(me.statuses?.shocked),
      },
      thisRoundExplore: rs.exploreResolved && rs.exploreResults?.[me.id]
        ? {
            location: rs.exploreResults[me.id].location,
            outcome: rs.exploreResults[me.id].outcome,
          }
        : null,
      privateLogs: myLogs,
    },
    teammates,
    nightContext,
    mySubmission,
  };
}

function ensureClientContainers(next) {
  if (!next.roundState) return;
  if (!next.roundState.clientSubmissions) {
    next.roundState.clientSubmissions = {
      setupAck: {},
      nightProposals: {},
      ecclesChoiceId: null,
      explore: {},
      resource: {},
      councilVotes: {},
    };
  }
  if (!next.roundState.gmDrafts) {
    next.roundState.gmDrafts = {
      nightTargetManual: false,
      nightTargetId: '',
      resourceDraft: null,
      councilVotes: {},
    };
  }
}

function mergePlayerResourceDraft(rs, playerId, sub) {
  if (!rs.gmDrafts.resourceDraft) {
    rs.gmDrafts.resourceDraft = {
      defenseByPid: {},
      evidenceChecks: [],
      factionProbes: [],
      skills: {},
    };
  }
  const draft = rs.gmDrafts.resourceDraft;
  if (sub.defenseTargetId) {
    draft.defenseByPid[playerId] = String(sub.defenseTargetId);
  } else {
    delete draft.defenseByPid[playerId];
  }

  draft.evidenceChecks = (draft.evidenceChecks || []).filter((r) => Number(r.requesterId) !== playerId);
  for (const tgtId of sub.evidenceCheckTargetIds || []) {
    draft.evidenceChecks.push({ requesterId: playerId, targetId: Number(tgtId) });
  }

  draft.factionProbes = (draft.factionProbes || []).filter((r) => Number(r.requesterId) !== playerId);
  for (const prb of sub.factionProbes || []) {
    draft.factionProbes.push({
      requesterId: playerId,
      target1Id: Number(prb.target1Id),
      target2Id: Number(prb.target2Id),
    });
  }

  const act = sub.skillAction;
  if (act && act.skillType) {
    draft.skills[act.skillType] = act.targetId ? Number(act.targetId) : true;
  } else {
    // 清除该角色之前在草稿中预填的技能
    if (sub.clearSkillType && draft.skills) {
      delete draft.skills[sub.clearSkillType];
    }
  }
}

export function applyClientAction(state, playerId, action) {
  if (!state?.gameStarted) {
    return { ok: false, error: '对局尚未开始，请等待 GM 分发身份' };
  }
  const pid = Number(playerId);
  const player = state.players.find((p) => p.id === pid);
  if (!player) {
    return { ok: false, error: '无效的玩家座位' };
  }

  const next = cloneState(state);
  ensureClientContainers(next);
  const rs = next.roundState;
  const subs = rs.clientSubmissions;
  const p = next.players.find((x) => x.id === pid);
  const type = action?.type;

  if (type === 'ACK_SETUP') {
    if (next.phase !== 'SETUP') {
      return { ok: false, error: '当前不在开局准备阶段' };
    }
    subs.setupAck[pid] = true;
    return { ok: true, state: next };
  }

  if (type === 'SUBMIT_NIGHT_PROPOSAL') {
    if (next.phase !== 'NIGHT' || next.round < 2 || rs.nightResolved) {
      return { ok: false, error: '当前不可提交夜晚暗杀提议' };
    }
    if (!p.alive || p.faction !== 'physicalism') {
      return { ok: false, error: '仅存活的自由卫队成员可参与夜晚暗杀提议' };
    }
    const rawTarget = action.targetId;
    const targetId = rawTarget === null || rawTarget === '' ? null : Number(rawTarget);
    if (targetId !== null) {
      const tgt = next.players.find((x) => x.id === targetId && x.alive);
      if (!tgt) return { ok: false, error: '暗杀目标无效或已淘汰' };
    }
    subs.nightProposals[pid] = targetId;

    if (!rs.gmDrafts.nightTargetManual) {
      // 统计当前自由卫队提议多数票，平票则优先最新提交者
      const counts = new Map();
      for (const val of Object.values(subs.nightProposals)) {
        const key = val === null ? '' : String(val);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      let bestKey = targetId === null ? '' : String(targetId);
      let bestCount = counts.get(bestKey) || 0;
      for (const [k, c] of counts.entries()) {
        if (c > bestCount) {
          bestCount = c;
          bestKey = k;
        }
      }
      rs.gmDrafts.nightTargetId = bestKey;
    }
    return { ok: true, state: next };
  }

  if (type === 'SUBMIT_ECCLES_SHOCK') {
    if (next.phase !== 'NIGHT' || !rs.nightResolved || rs.pendingEcclesPlayerId !== pid) {
      return { ok: false, error: '当前未触发你的 Eccles 意识震荡' };
    }
    const targetId = Number(action.targetId);
    const tgt = next.players.find((x) => x.id === targetId && x.alive && x.faction === 'physicalism');
    if (!tgt) {
      return { ok: false, error: '震荡目标必须是存活的自由卫队成员' };
    }
    subs.ecclesChoiceId = targetId;
    return { ok: true, state: next };
  }

  if (type === 'SUBMIT_EXPLORE') {
    if (next.phase !== 'EXPLORE' || rs.exploreResolved) {
      return { ok: false, error: '当前不在探索提交阶段或已结算' };
    }
    if (!p.alive) return { ok: false, error: '你已淘汰，无法参与探索' };
    if (p.statuses?.shocked) return { ok: false, error: '你处于【意识震荡】状态，本轮无法参与探索' };
    const locId = String(action.location || '');
    if (!LOCATIONS[locId]) {
      return { ok: false, error: '请选择有效的探索地点（档案馆 / 实验室 / 军事区）' };
    }
    subs.explore[pid] = locId;
    if (!rs.exploreChoices) rs.exploreChoices = {};
    rs.exploreChoices[pid] = locId;
    return { ok: true, state: next };
  }

  if (type === 'SUBMIT_RESOURCE') {
    if (next.phase !== 'RESOURCE' || rs.resourceResolved) {
      return { ok: false, error: '当前不在阶段 3B 资源申请期或已结算' };
    }
    if (!p.alive) return { ok: false, error: '你已淘汰，无法提交资源申请' };

    const defenseTargetId = action.defenseTargetId ? Number(action.defenseTargetId) : null;
    if (defenseTargetId !== null) {
      if ((p.resources?.defense || 0) < 1) {
        return { ok: false, error: '你的防御令牌数量不足' };
      }
      const tgt = next.players.find((x) => x.id === defenseTargetId && x.alive);
      if (!tgt) return { ok: false, error: '防御令牌保护目标无效或已淘汰' };
    }

    const evidenceCheckTargetIds = Array.isArray(action.evidenceCheckTargetIds)
      ? action.evidenceCheckTargetIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    for (const tgtId of evidenceCheckTargetIds) {
      if (!next.players.some((x) => x.id === tgtId)) {
        return { ok: false, error: '证据查验目标无效' };
      }
    }

    const factionProbes = Array.isArray(action.factionProbes) ? action.factionProbes : [];
    if (factionProbes.length > 0 && p.faction !== 'physicalism') {
      return { ok: false, error: '仅自由卫队成员可使用「刺探派系」能力' };
    }
    const cleanProbes = [];
    for (const prb of factionProbes) {
      const t1 = Number(prb?.target1Id);
      const t2 = Number(prb?.target2Id);
      if (!next.players.some((x) => x.id === t1) || !next.players.some((x) => x.id === t2) || t1 === t2) {
        return { ok: false, error: '刺探派系请选择两名不同的玩家' };
      }
      cleanProbes.push({ target1Id: t1, target2Id: t2 });
    }

    const neededEvidence = evidenceCheckTargetIds.length * 2 + cleanProbes.length;
    if (neededEvidence > (p.resources?.evidence || 0)) {
      return { ok: false, error: `证据/刺探次数不足（需要 ${neededEvidence}，当前持有 ${p.resources?.evidence || 0}）` };
    }

    let skillAction = null;
    const rawSkill = action.skillAction;
    const expectedSkillMap = {
      searle: 'searle',
      descartes: 'descartes',
      smart: 'smart',
      putnam: 'putnam',
      jackson: 'jackson',
      eccles: 'eccles_preset',
    };
    const clearSkillType = expectedSkillMap[p.characterId] || null;

    if (rawSkill && rawSkill.skillType) {
      const stype = String(rawSkill.skillType);
      if (stype !== clearSkillType) {
        return { ok: false, error: '你不能发动其他角色的专属技能' };
      }
      if (p.statuses?.shocked) {
        return { ok: false, error: '你处于意识震荡状态，本轮无法使用技能' };
      }
      if (p.skillUsed && stype !== 'eccles_preset') {
        return { ok: false, error: '你的角色技能本局已使用过' };
      }
      if (stype === 'searle') {
        const expRes = rs.exploreResults?.[pid];
        if (!expRes || expRes.location !== 'laboratory' || (expRes.outcome !== 'fail' && expRes.outcome !== 'crit_fail')) {
          return { ok: false, error: '仅当本轮在实验室探索失败或大失败时才可发动【中文房间】' };
        }
        skillAction = { sourceId: pid, skillType: 'searle' };
      } else {
        if (p.statuses?.radiated) {
          return { ok: false, error: '你处于实验室辐射状态，本轮无法使用特殊技能' };
        }
        if (stype === 'descartes') {
          skillAction = { sourceId: pid, skillType: 'descartes' };
        } else {
          const tgtId = Number(rawSkill.targetId);
          const tgt = next.players.find((x) => x.id === tgtId && x.alive);
          if (!tgt) return { ok: false, error: '请选择有效的存活玩家作为技能目标' };
          if (stype === 'smart' && tgt.faction === 'physicalism') {
            return { ok: false, error: 'Smart 的【同一论】只能指定元老院成员' };
          }
          skillAction = { sourceId: pid, targetId: tgtId, skillType: stype };
        }
      }
    }

    const sub = {
      submittedAt: Date.now(),
      defenseTargetId,
      evidenceCheckTargetIds,
      factionProbes: cleanProbes,
      skillAction,
      clearSkillType,
    };
    subs.resource[pid] = sub;
    mergePlayerResourceDraft(rs, pid, sub);
    return { ok: true, state: next };
  }

  if (type === 'SUBMIT_COUNCIL_VOTE') {
    if (next.phase !== 'COUNCIL' || rs.councilResolved) {
      return { ok: false, error: '当前不在议会投票阶段或已结算' };
    }
    if (!p.alive) return { ok: false, error: '你已淘汰，无法参与议会投票' };
    if (p.statuses?.shocked) return { ok: false, error: '你处于【意识震荡】状态，本轮无法投票' };
    const voteVal = action.targetId === 'abstain' || !action.targetId ? 'abstain' : String(Number(action.targetId));
    if (voteVal !== 'abstain') {
      const tgt = next.players.find((x) => x.id === Number(voteVal) && x.alive);
      if (!tgt) return { ok: false, error: '投票目标无效或已淘汰' };
    }
    subs.councilVotes[pid] = voteVal;
    rs.gmDrafts.councilVotes[pid] = voteVal;
    return { ok: true, state: next };
  }

  return { ok: false, error: `未知客户端操作类型: ${type}` };
}
