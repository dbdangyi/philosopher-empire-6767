/**
 * 《哲人帝国 6767 · The Last Days of the Empire》游戏状态机与自动结算引擎
 * 零外部依赖，可在浏览器与 Node.js 测试环境中直接运行
 */

import {
  FACTIONS,
  PLAYER_PRESETS,
  CHARACTERS,
  LOCATIONS,
  PUBLIC_MISSIONS,
} from './data.js?v=20261210v7';

export const PHASES = ['SETUP', 'NIGHT', 'DAWN', 'EXPLORE', 'RESOURCE', 'COUNCIL'];

export const PHASE_LABELS = {
  SETUP: '阶段 0 · 准备与首夜互认',
  NIGHT: '阶段 1 · 夜晚暗杀',
  DAWN: '阶段 2 · 黎明播报',
  EXPLORE: '阶段 3A · 地点探索',
  RESOURCE: '阶段 3B · 资源与技能结算',
  COUNCIL: '阶段 4 · 议会讨论与处决',
};

export function getCharacterById(id) {
  return CHARACTERS.find((c) => c.id === id) || null;
}

export function cloneState(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function createInitialState() {
  return {
    version: 1,
    gameStarted: false,
    sandboxContinue: false,
    winner: null, // null | { camp: 'senate'|'physicalists', reason: string }
    round: 0,
    phase: 'SETUP',
    platoProgress: 0,
    platoTarget: 10,
    publicPool: {
      fragmentsRemainder: 0, // 公共池余留碎片（0 或 1，满 2 份自动折算 +1 Plato 进度）
      virusesRemainder: 0, // 公共池余留病毒（0 或 1，满 2 份自动折算 -1 Plato 进度）
      totalFragments: 0,
      totalViruses: 0,
    },
    players: [],
    // 当轮临时状态
    roundState: createEmptyRoundState(0),
    // 公共可见播报摘要（同步给 public.html）
    publicBroadcast: {
      headline: '等待 GM 完成身份分配并开启第 1 轮中枢会议',
      dawnReport: '',
      revealedFactionCounts: null,
      councilTimerSeconds: 300,
    },
    // 可自定义的公共任务库副本（支持现场修改匹配实体卡）
    customMissions: cloneState(PUBLIC_MISSIONS),
    lobbyConfig: {
      playerCount: 10,
      playerNames: {},
    },
    playerPrivateLogs: {},
    logs: [],
  };
}

export function createEmptyRoundState(roundNum) {
  return {
    round: roundNum,
    platoStartOfRound: 0,
    // 阶段1：夜晚
    nightTargetId: null,
    nightResolved: false,
    nightDeathPlayerId: null,
    nightResolutionSummary: '',
    pendingEcclesPlayerId: null, // Eccles 刚被刀且可发动意识震荡
    ecclesShockedTargetId: null, // 本轮被 Eccles 震荡的自由卫队（影响本轮探索与投票）
    // 阶段2：黎明
    missionRoll: null,
    missionTriggered: false,
    mission: null,
    missionCompleted: false,
    missionOutcomeText: '',
    // 阶段3A：探索
    exploreRoll: null,
    exploreRolls: {}, // { [playerId]: number } 每位玩家独立 D20 点数
    exploreChoices: {}, // { [playerId]: 'archives' | 'laboratory' | 'military' }
    exploreResolved: false,
    exploreResults: {}, // { [playerId]: { location, roll, outcome, summary, rewardText, labLeakSubtracted } }
    // 阶段3B：资源与全角色特殊技能集中申请
    searleOverrideUsed: false,
    descartesUsedThisRound: false,
    smartSkillUsedThisRound: false,
    smartTargetId: null,
    ecclesPretargetId: null, // Eccles 在3B预指定的怀疑目标
    pendingProtectionIds: {}, // { [targetPlayerId]: count } 本轮在3B提交的防御令牌计数
    pendingSpecialProtections: [], // [{ sourcePlayerId, targetPlayerId, skillName }]
    resourceResolved: false,
    resourceSlips: [], // 【附3】返还清单
    // 本轮探索统计（用于公共任务自动判定）
    roundStats: {
      fragmentsGained: 0,
      archivesSuccessCount: 0,
      militaryVisitCount: 0,
      physLabSuccessCount: 0,
      evidenceSpent: 0,
    },
    // 阶段4：议会法令与投票
    activeDecrees: {
      emergencyDecree: false, // 需过半数有效票
      politicalAmnesty: false, // 得票最高者免死（平票除外）
      mediaBlackout: false, // 禁止交流本轮探索情报
    },
    councilResolved: false,
    councilExecutedPlayerId: null,
    councilSummary: '',
    clientSubmissions: {
      setupAck: {},
      nightProposals: {},
      ecclesChoiceId: null,
      explore: {},
      resource: {},
      councilVotes: {},
    },
    gmDrafts: {
      nightTargetManual: false,
      nightTargetId: '',
      resourceDraft: null,
      councilVotes: {},
    },
  };
}

/**
 * 构建开局玩家列表
 * @param {Object} opts
 * @param {number} opts.playerCount
 * @param {{substance:number, property:number, physicalism:number}} opts.counts
 * @param {string[]} [opts.playerNames]
 * @param {string[]} [opts.assignedCharacterIds] 若提供则按指定顺序分配，否则随机发牌
 * @param {boolean} [opts.includeDennett]
 */
export function setupGame(state, opts) {
  const playerCount = Number(opts.playerCount) || 8;
  const counts = opts.counts || PLAYER_PRESETS[playerCount] || PLAYER_PRESETS[8];
  const totalFromCounts = counts.substance + counts.property + counts.physicalism;
  if (totalFromCounts !== playerCount) {
    throw new Error(`阵营人数之和 (${totalFromCounts}) 与总人数 (${playerCount}) 不一致`);
  }

  let selectedChars = [];
  if (Array.isArray(opts.assignedCharacterIds) && opts.assignedCharacterIds.length === playerCount) {
    if (new Set(opts.assignedCharacterIds).size !== opts.assignedCharacterIds.length) {
      throw new Error('同一局游戏中每个角色只能出现一次');
    }
    selectedChars = opts.assignedCharacterIds.map((id) => {
      const ch = getCharacterById(id);
      if (!ch) throw new Error(`未知角色 ID: ${id}`);
      return ch;
    });
  } else {
    const poolSub = shuffleArray(CHARACTERS.filter((c) => c.faction === 'substance' && !c.isOptional));
    const poolProp = shuffleArray(CHARACTERS.filter((c) => c.faction === 'property' && !c.isOptional));
    const poolPhys = shuffleArray(
      CHARACTERS.filter((c) => c.faction === 'physicalism' && (opts.includeDennett ? true : !c.isOptional))
    );

    if (counts.substance > poolSub.length || counts.property > poolProp.length || counts.physicalism > poolPhys.length) {
      throw new Error('所选派别人数超出可用人物牌数量（每派别标准上限为 6 人）');
    }

    selectedChars = shuffleArray([
      ...poolSub.slice(0, counts.substance),
      ...poolProp.slice(0, counts.property),
      ...poolPhys.slice(0, counts.physicalism),
    ]);
  }

  const senateCount = selectedChars.filter((c) => c.faction === 'substance' || c.faction === 'property').length;
  const next = cloneState(state);
  next.gameStarted = true;
  next.sandboxContinue = false;
  next.winner = null;
  next.round = 0;
  next.phase = 'SETUP';
  next.platoProgress = 0;
  next.platoTarget = typeof opts.customPlatoTarget === 'number' ? opts.customPlatoTarget : senateCount + 4;
  next.players = selectedChars.map((ch, idx) => ({
    id: idx + 1,
    seat: idx + 1,
    name: (opts.playerNames && opts.playerNames[idx]?.trim()) || `${idx + 1}号玩家`,
    characterId: ch.id,
    enName: ch.enName,
    zhName: ch.zhName,
    faction: ch.faction,
    alive: true,
    revealed: false,
    resources: {
      evidence: 0,
      defense: 0,
    },
    skillUsed: false,
    superSpartanShieldAvailable: ch.id === 'super_spartan',
    statuses: {
      radiated: false, // 实验室大失败：当晚/本轮不可用技能
      shortCircuit: false, // 军事区大失败：当晚不可受防御令牌保护
      shocked: false, // Eccles 意识震荡：本轮不可探索与投票
    },
    notes: '',
  }));

  next.roundState = createEmptyRoundState(0);
  next.playerPrivateLogs = {};
  next.lobbyConfig = {
    playerCount,
    playerNames: Object.fromEntries(next.players.map((p) => [p.seat, p.name])),
  };
  next.publicBroadcast = {
    headline: '开局准备阶段：身份已分发，请自由卫队成员在夜晚闭眼环节互相确认。',
    dawnReport: `Plato 意识重建目标已确立：需达成 ${next.platoTarget} 点进度。`,
    revealedFactionCounts: null,
    councilTimerSeconds: 300,
  };
  next.logs = [
    {
      id: Date.now(),
      round: 0,
      phase: 'SETUP',
      text: `对局创建完成：共 ${playerCount} 名玩家（实体二元论 ${counts.substance}、属性二元论 ${counts.property}、自由卫队 ${counts.physicalism}），Plato 复活目标为 ${next.platoTarget} 点。`,
      publicText: `第 6767 年中枢会议开幕，共 ${playerCount} 位议员出席，Plato 重建目标 ${next.platoTarget} 点。`,
    },
  ];
  return next;
}

export function addLog(state, text, publicText = null) {
  state.logs.unshift({
    id: Date.now() + Math.random(),
    round: state.round,
    phase: state.phase,
    text,
    publicText,
  });
}

export function appendPlayerPrivateLog(state, playerId, entry) {
  if (!state.playerPrivateLogs || typeof state.playerPrivateLogs !== 'object') {
    state.playerPrivateLogs = {};
  }
  const key = String(playerId);
  if (!Array.isArray(state.playerPrivateLogs[key])) {
    state.playerPrivateLogs[key] = [];
  }
  state.playerPrivateLogs[key].unshift({
    id: entry.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    round: entry.round ?? state.round,
    phase: entry.phase ?? state.phase,
    tag: entry.tag || '密函',
    title: entry.title || '',
    summary: entry.summary || '',
    tone: entry.tone || 'info',
  });
}

/**
 * 实时胜负判定
 * 元老院胜：1) 自由卫队全灭；2) Plato 进度 >= platoTarget
 * 自由卫队胜：1) 实体二元论全灭；2) 属性二元论全灭
 */
export function evaluateVictory(state) {
  if (!state.gameStarted || state.players.length === 0) return null;
  const aliveSub = state.players.filter((p) => p.alive && p.faction === 'substance').length;
  const aliveProp = state.players.filter((p) => p.alive && p.faction === 'property').length;
  const alivePhys = state.players.filter((p) => p.alive && p.faction === 'physicalism').length;

  if (state.platoProgress >= state.platoTarget) {
    return {
      camp: 'senate',
      campName: '元老院 (Dualists)',
      reason: `Plato 意识重建进度已达到 ${state.platoProgress}/${state.platoTarget}，始皇帝 Plato 成功复活重掌哲人帝国！`,
    };
  }
  if (alivePhys === 0) {
    return {
      camp: 'senate',
      campName: '元老院 (Dualists)',
      reason: '潜伏在中枢会议的所有自由卫队成员已被彻底清除，元老院取得全面胜利！',
    };
  }
  if (aliveSub === 0) {
    return {
      camp: 'physicalists',
      campName: '自由卫队 (Physicalists)',
      reason: '实体二元论（Substance Dualism）派别已全员淘汰，元老院派系合作彻底瓦解，自由卫队胜利！',
    };
  }
  if (aliveProp === 0) {
    return {
      camp: 'physicalists',
      campName: '自由卫队 (Physicalists)',
      reason: '属性二元论（Property Dualism）派别已全员淘汰，元老院派系合作彻底瓦解，自由卫队胜利！',
    };
  }
  return null;
}

export function syncWinner(state) {
  const v = evaluateVictory(state);
  state.winner = v;
  return state;
}

/**
 * 从 SETUP 进入第 1 轮 NIGHT（或跳过首夜进入 DAWN）
 */
export function startRoundOne(state) {
  const next = cloneState(state);
  next.round = 1;
  next.phase = 'NIGHT';
  next.roundState = createEmptyRoundState(1);
  next.roundState.platoStartOfRound = next.platoProgress;
  next.publicBroadcast.headline = '第 1 轮 · 首夜降临（首夜自由卫队不可发动暗杀）';
  addLog(next, '正式进入第 1 轮 · 夜晚阶段（首夜禁止暗杀）。', '第 1 轮夜晚降临。');
  return next;
}

/**
 * 淘汰玩家并执行规则书强制后果：
 * - 不得透露身份
 * - 未使用个人资源全部失效（归零）
 */
export function eliminatePlayer(state, playerId, causeLabel) {
  const p = state.players.find((item) => item.id === playerId);
  if (!p || !p.alive) return null;
  p.alive = false;
  p.resources = { evidence: 0, defense: 0 };
  addLog(
    state,
    `${p.seat}号 ${p.name}（${p.zhName}）因【${causeLabel}】被淘汰出局，未使用个人资源已作废（身份不公开）。`,
    `${p.seat}号 ${p.name} 已出局。`
  );
  return p;
}

/**
 * 向公共池注入数据碎片（满 2 份自动折算 +1 Plato 进度，单数余留保留在 publicPool.fragmentsRemainder）
 */
export function addPublicFragments(state, count) {
  if (!state.publicPool) {
    state.publicPool = { fragmentsRemainder: 0, virusesRemainder: 0, totalFragments: 0, totalViruses: 0 };
  }
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === 0) return 0;
  state.publicPool.totalFragments += n;
  const total = (state.publicPool.fragmentsRemainder || 0) + n;
  const gained = Math.floor(total / 2);
  state.publicPool.fragmentsRemainder = total % 2;
  state.platoProgress += gained;
  if (state.roundState?.roundStats) {
    state.roundState.roundStats.fragmentsGained += n;
  }
  return gained;
}

/**
 * 向公共池注入病毒（满 2 份自动抵消 1 点 Plato 进度，单数余留保留在 publicPool.virusesRemainder）
 */
export function addPublicViruses(state, count) {
  if (!state.publicPool) {
    state.publicPool = { fragmentsRemainder: 0, virusesRemainder: 0, totalFragments: 0, totalViruses: 0 };
  }
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n === 0) return 0;
  state.publicPool.totalViruses += n;
  const total = (state.publicPool.virusesRemainder || 0) + n;
  const loss = Math.floor(total / 2);
  state.publicPool.virusesRemainder = total % 2;
  const before = state.platoProgress;
  state.platoProgress = Math.max(0, state.platoProgress - loss);
  return before - state.platoProgress;
}

/**
 * 阶段 1：夜晚暗杀结算
 * @param {Object} opts { targetId: number|null }
 */
export function resolveNightAssassination(state, opts = {}) {
  const next = cloneState(state);
  const rs = next.roundState;

  if (next.round === 1) {
    rs.nightTargetId = null;
    rs.nightResolved = true;
    rs.nightDeathPlayerId = null;
    rs.nightResolutionSummary = '第 1 轮为首夜，根据规则不可发动暗杀，平安夜。';
    addLog(next, rs.nightResolutionSummary, '昨夜为首夜平安夜。');
    return syncWinner(next);
  }

  const targetId = opts.targetId ? Number(opts.targetId) : null;
  rs.nightTargetId = targetId;

  if (!targetId) {
    rs.nightResolved = true;
    rs.nightDeathPlayerId = null;
    rs.nightResolutionSummary = '自由卫队今晚放弃暗杀，平安夜。';
    addLog(next, rs.nightResolutionSummary, '昨夜无人遇害，平安夜。');
    return syncWinner(next);
  }

  const target = next.players.find((p) => p.id === targetId && p.alive);
  if (!target) {
    throw new Error('暗杀目标无效或已淘汰');
  }

  // 检查上一轮 3B 阶段提交的保护记录
  const specialProtections = (rs.pendingSpecialProtections || []).filter((sp) => sp.targetPlayerId === targetId);
  const tokenCount = Number((rs.pendingProtectionIds && rs.pendingProtectionIds[targetId]) || 0);

  let effectiveTokenShield = false;
  const reasons = [];

  if (tokenCount === 1) {
    if (target.statuses.shortCircuit) {
      reasons.push('目标在上一轮军事区大失败触发【防御系统短路】，防御令牌无法生效');
    } else {
      effectiveTokenShield = true;
      reasons.push('目标受到 1 枚【防御令牌】有效保护');
    }
  } else if (tokenCount >= 2) {
    reasons.push(`目标当晚被累计使用了 ${tokenCount} 枚防御令牌，触发过载规则导致防御令牌全部失效`);
  } else {
    reasons.push('目标未被防御令牌保护');
  }

  const hasSpecialProtection = specialProtections.length > 0;
  if (hasSpecialProtection) {
    const names = specialProtections.map((s) => s.skillName).join('、');
    reasons.push(`目标受到特殊技能【${names}】保护（防御系统短路无法取消）`);
  }

  const saved = effectiveTokenShield || hasSpecialProtection;
  rs.nightResolved = true;

  if (saved) {
    rs.nightDeathPlayerId = null;
    rs.nightResolutionSummary = `暗杀未遂！目标 ${target.seat}号 ${target.name} 幸存。原因：${reasons.join('；')}。`;
    addLog(next, rs.nightResolutionSummary, '昨夜平安夜，无人被淘汰。');
  } else {
    eliminatePlayer(next, target.id, '夜晚暗杀');
    rs.nightDeathPlayerId = target.id;
    rs.nightResolutionSummary = `暗杀成功！${target.seat}号 ${target.name} 已被淘汰。原因：${reasons.join('；')}。`;

    // 检查 Eccles 反击技能【意识震荡】
    if (target.characterId === 'eccles' && !target.skillUsed && !target.statuses.radiated) {
      rs.pendingEcclesPlayerId = target.id;
      rs.nightResolutionSummary += ' ⚠️ 目标为 Eccles 且尚未发动技能且未受辐射，请让其指定 1 名发动暗杀的自由卫队成员触发【意识震荡】！';
    } else if (target.characterId === 'eccles' && target.statuses.radiated) {
      rs.nightResolutionSummary += '（注：Eccles 因处于实验室辐射状态，无法发动意识震荡）';
    }
  }

  return syncWinner(next);
}

/**
 * Eccles 发动【意识震荡】指定一名存活自由卫队在下一轮（即本轮即将到来的探索与投票）禁赛
 */
export function triggerEcclesShock(state, ecclesPlayerId, physicalistTargetId) {
  const next = cloneState(state);
  const eccles = next.players.find((p) => p.id === ecclesPlayerId);
  const target = next.players.find((p) => p.id === physicalistTargetId && p.alive);
  if (!eccles || eccles.characterId !== 'eccles') throw new Error('无效的 Eccles 角色');
  if (!target) throw new Error('被震荡目标必须为存活玩家');
  if (target.faction !== 'physicalism') throw new Error('意识震荡只能指定当晚发动暗杀的自由卫队成员');

  eccles.skillUsed = true;
  target.statuses.shocked = true;
  next.roundState.pendingEcclesPlayerId = null;
  next.roundState.ecclesShockedTargetId = target.id;

  addLog(
    next,
    `Eccles（${eccles.seat}号 ${eccles.name}）临死发动【Consciousness Shock 意识震荡】，指定 ${target.seat}号 ${target.name} 本轮无法参加探索与投票！`,
    `有议员因【意识震荡】陷入昏迷，本轮无法参加探索与投票。`
  );
  return next;
}

/**
 * 推进至阶段 2：黎明阶段
 */
export function enterDawnPhase(state) {
  const next = cloneState(state);
  next.phase = 'DAWN';
  // 清除上一夜用完的保护与短路状态（新的一天开始）
  next.players.forEach((p) => {
    p.statuses.shortCircuit = false;
  });

  const deathId = next.roundState.nightDeathPlayerId;
  const deathPlayer = deathId ? next.players.find((p) => p.id === deathId) : null;
  const dawnReport = deathPlayer
    ? `昨夜 ${deathPlayer.seat}号 ${deathPlayer.name} 遭到暗杀淘汰（身份不公开）。当前 Plato 意识重建进度：${next.platoProgress} / ${next.platoTarget}。`
    : `昨夜风平浪静，无人遇害。当前 Plato 意识重建进度：${next.platoProgress} / ${next.platoTarget}。`;

  next.publicBroadcast.headline = `第 ${next.round} 轮 · 黎明阶段`;
  next.publicBroadcast.dawnReport = dawnReport;
  next.publicBroadcast.revealedFactionCounts = null;
  addLog(next, `进入第 ${next.round} 轮黎明阶段：${dawnReport}`, dawnReport);
  return next;
}

/**
 * 在黎明阶段进行 D20 公共任务判定（11-20 触发）
 */
export function resolveDawnSetup(state, opts) {
  const next = cloneState(state);
  const rs = next.roundState;

  const roll = Number(opts.missionRoll);
  rs.missionRoll = Number.isFinite(roll) && roll >= 1 && roll <= 20 ? roll : null;
  rs.missionTriggered = rs.missionRoll !== null ? rs.missionRoll >= 11 : Boolean(opts.forceTrigger);
  rs.mission = rs.missionTriggered ? opts.mission || null : null;

  const missionText = rs.missionTriggered && rs.mission
    ? `D20=${rs.missionRoll ?? '手动'}（11-20触发）→ 公共任务【${rs.mission.title} / ${rs.mission.zhTitle}】：${rs.mission.conditionText}`
    : `D20=${rs.missionRoll ?? '-'}（1-10未触发）→ 本轮无公共任务`;

  addLog(next, `黎明公共任务判定：${missionText}`, missionText);
  return next;
}

/**
 * 推进至阶段 3A：地点探索
 */
export function enterExplorePhase(state) {
  const next = cloneState(state);
  next.phase = 'EXPLORE';
  // 清空上一轮的辐射状态（进入新探索前重置，除非本轮探索再中）
  next.players.forEach((p) => {
    p.statuses.radiated = false;
  });
  next.publicBroadcast.headline = `第 ${next.round} 轮 · 地点探索阶段（档案馆 / 实验室 / 军事区）`;
  return next;
}

/**
 * 判定单个地点与 D20 的结果类型
 */
export function classifyExploreRoll(locationId, roll) {
  if (roll <= 3) return 'crit_fail';
  if (locationId === 'laboratory') {
    if (roll <= 9) return 'fail';
    if (roll <= 19) return 'success';
    return 'crit_success';
  }
  // archives & military
  if (roll <= 12) return 'fail';
  if (roll <= 19) return 'success';
  return 'crit_success';
}

/**
 * 阶段 3A：批量结算所有存活玩家的探索结果（数据碎片与病毒直接入公共池；特殊技能统一留到 3B 处理）
 * @param {Object} opts
 * @param {Object} [opts.rolls] 每位玩家的独立 D20 点数 { [playerId]: number }
 * @param {number} [opts.roll] 兼容旧版单骰子参数（当 opts.rolls 未提供某玩家点数时兜底）
 * @param {Object} opts.choices { [playerId]: 'archives'|'laboratory'|'military' }
 */
export function resolveExploration(state, opts) {
  const next = cloneState(state);
  const rs = next.roundState;

  rs.exploreRoll = null;
  rs.exploreRolls = {};
  rs.exploreChoices = { ...(opts.choices || {}) };
  rs.exploreResults = {};
  rs.roundStats = {
    fragmentsGained: 0,
    archivesSuccessCount: 0,
    militaryVisitCount: 0,
    physLabSuccessCount: 0,
    evidenceSpent: 0,
  };

  const rollLogs = [];

  for (const p of next.players) {
    if (!p.alive) continue;
    if (p.statuses.shocked) {
      rs.exploreResults[p.id] = {
        location: null,
        roll: null,
        outcome: 'shocked',
        summary: '受【意识震荡】影响，本轮无法参与探索',
        rewardText: '无',
      };
      appendPlayerPrivateLog(next, p.id, {
        phase: 'EXPLORE',
        tag: '附 4 · 探索结果单',
        title: `第 ${next.round} 轮 · 无法探索`,
        summary: '你受到【意识震荡】影响，本轮无法参与任何地点探索。',
        tone: 'warning',
      });
      continue;
    }

    const locId = rs.exploreChoices[p.id];
    if (!locId || !LOCATIONS[locId]) continue;

    const rawRoll = opts.rolls && opts.rolls[p.id] !== undefined ? opts.rolls[p.id] : opts.roll;
    const roll = Number(rawRoll);
    if (!Number.isInteger(roll) || roll < 1 || roll > 20) {
      throw new Error(`${p.seat}号 ${p.name} 的 D20 骰子点数必须在 1 到 20 之间`);
    }

    rs.exploreRolls[p.id] = roll;
    rollLogs.push(`${p.seat}号:${roll}`);

    if (locId === 'military') {
      rs.roundStats.militaryVisitCount += 1;
    }

    const outcome = classifyExploreRoll(locId, roll);
    const mult = outcome === 'crit_success' ? 2 : 1;
    let rewardText = '无奖励，安全返回';
    let privateRewardText = '无奖励，安全返回。';
    const summary = `${LOCATIONS[locId].name} · ${outcomeLabel(outcome)}`;
    let labLeakSubtracted = false;

    if (outcome === 'crit_fail') {
      if (locId === 'archives') {
        const lost = Math.min(1, p.resources.evidence);
        p.resources.evidence = Math.max(0, p.resources.evidence - 1);
        rewardText = `【档案污染】持有证据 -${lost}（当前 ${p.resources.evidence}）`;
        privateRewardText = rewardText;
      } else if (locId === 'laboratory') {
        p.statuses.radiated = true;
        if (p.faction === 'physicalism') {
          next.platoProgress += 1;
          rewardText = '【培养舱轻微泄漏】自由卫队大失败 → Plato 进度 +1，且陷入辐射（本轮/当晚禁用技能）';
          privateRewardText = '【培养舱轻微泄漏】Plato 进度 +1，且你陷入「辐射状态」（本轮/当晚无法使用特殊技能）。';
        } else {
          if (next.platoProgress > 0) {
            next.platoProgress -= 1;
            labLeakSubtracted = true;
          }
          rewardText = '【培养舱轻微泄漏】元老院大失败 → Plato 进度 -1，且陷入辐射（本轮/当晚禁用技能）';
          privateRewardText = '【培养舱轻微泄漏】Plato 进度 -1，且你陷入「辐射状态」（本轮/当晚无法使用特殊技能；若你是 Searle 可在 3B 发动中文房间逆转）。';
        }
      } else if (locId === 'military') {
        p.statuses.shortCircuit = true;
        rewardText = '【防御系统短路】当晚无法接受任何防御令牌保护！';
        privateRewardText = rewardText;
      }
    } else if (outcome === 'success' || outcome === 'crit_success') {
      if (locId === 'archives') {
        rs.roundStats.archivesSuccessCount += 1;
        if (p.faction === 'physicalism') {
          p.resources.evidence += 1 * mult;
          rewardText = `获得「刺探派系」机会 ×${mult}（并记入伪装证据 +${mult}，可用于混淆视听）`;
          privateRewardText = `获得「刺探派系」机会 ×${mult}（亦计入 1 份伪装证据，当前总计数 ${p.resources.evidence}）。`;
        } else {
          p.resources.evidence += 1 * mult;
          rewardText = `获得「证据」×${mult}（当前 ${p.resources.evidence}）`;
          privateRewardText = rewardText;
        }
      } else if (locId === 'laboratory') {
        if (p.faction === 'physicalism') {
          const lost = addPublicViruses(next, 1 * mult);
          rs.roundStats.physLabSuccessCount += 1;
          rewardText = `向公共池注入「病毒」×${mult}（本轮折算 -${lost} 进度，当前余留 ${next.publicPool.virusesRemainder}/2）`;
          privateRewardText = `已向公共池秘密注入「病毒」×${mult}（每满 2 份病毒自动抵消 1 点 Plato 进度）。`;
        } else {
          const gained = addPublicFragments(next, 1 * mult);
          rewardText = `向公共池注入「数据碎片」×${mult}（本轮折算 +${gained} 进度，当前余留 ${next.publicPool.fragmentsRemainder}/2）`;
          privateRewardText = `已向公共池秘密注入「数据碎片」×${mult}（每满 2 份碎片自动折算 +1 点 Plato 进度）。`;
        }
      } else if (locId === 'military') {
        p.resources.defense += 1 * mult;
        rewardText = `获得「防御令牌」×${mult}（当前 ${p.resources.defense}）`;
        privateRewardText = rewardText;
      }
    }

    rs.exploreResults[p.id] = {
      location: locId,
      roll,
      outcome,
      summary,
      rewardText,
      privateRewardText,
      labLeakSubtracted,
    };
    appendPlayerPrivateLog(next, p.id, {
      phase: 'EXPLORE',
      tag: '附 4 · 探索结果单',
      title: `第 ${next.round} 轮 · ${summary} (D20=${roll})`,
      summary: privateRewardText,
      tone: outcome === 'crit_fail' ? 'error' : outcome === 'fail' ? 'neutral' : 'success',
    });
  }

  rs.exploreResolved = true;
  addLog(
    next,
    `第 ${next.round} 轮地点探索结算完成（各玩家独立 D20：${rollLogs.join('、') || '无'}，碎片/病毒已直接入公共池）。`,
    `第 ${next.round} 轮地点探索已由 GM 完成独立 D20 检定。`
  );
  return syncWinner(next);
}

function outcomeLabel(outcome) {
  switch (outcome) {
    case 'crit_fail':
      return '大失败';
    case 'fail':
      return '失败';
    case 'success':
      return '成功';
    case 'crit_success':
      return '大成功';
    default:
      return outcome;
  }
}

/**
 * 推进至阶段 3B：资源与技能结算
 */
export function enterResourcePhase(state) {
  const next = cloneState(state);
  next.phase = 'RESOURCE';
  next.publicBroadcast.headline = `第 ${next.round} 轮 · 资源提交与技能结算阶段`;
  return next;
}

/**
 * 阶段 3B：处理防御令牌、证据查验、刺探派系与全角色特殊技能集中申请
 * @param {Object} payload
 * @param {Array<{requesterId:number, targetId:number}>} payload.evidenceChecks
 * @param {Array<{requesterId:number, target1Id:number, target2Id:number}>} payload.factionProbes 自由卫队刺探派系
 * @param {Array<{providerId:number, targetId:number}>} payload.defenseTokens
 * @param {Array<{sourceId:number, targetId?:number, skillType:'searle'|'descartes'|'smart'|'putnam'|'jackson'|'eccles_preset'|'custom_protect', smartLabRewardType?:'virus'|'fragments'}>} payload.skillActions
 */
export function resolveResourcePhase(state, payload) {
  const next = cloneState(state);
  const rs = next.roundState;
  const slips = [];
  const privateReceipts = new Map();
  const pushPrivateReceipt = (pid, entry) => {
    const key = Number(pid);
    if (!privateReceipts.has(key)) privateReceipts.set(key, []);
    privateReceipts.get(key).push(entry);
  };

  // 1. 先处理防御令牌保护记录（供下一夜使用；同目标 >=2 枚会在夜刀阶段自动过载失效）
  rs.pendingProtectionIds = {};
  for (const dt of payload.defenseTokens || []) {
    const prov = next.players.find((x) => x.id === Number(dt.providerId) && x.alive);
    const tgt = next.players.find((x) => x.id === Number(dt.targetId) && x.alive);
    if (!prov || !tgt) continue;
    if (prov.resources.defense < 1) throw new Error(`${prov.seat}号防御令牌不足`);
    prov.resources.defense -= 1;
    rs.pendingProtectionIds[tgt.id] = (rs.pendingProtectionIds[tgt.id] || 0) + 1;
    pushPrivateReceipt(prov.id, {
      title: `第 ${next.round} 轮 · 防御令牌保护`,
      summary: `已对 ${tgt.seat}号 ${tgt.name} 使用 1 枚防御令牌（将于今晚生效；若同一目标被累计使用 ≥2 枚则会过载失效）。`,
      tone: 'info',
    });
    addLog(next, `${prov.seat}号对 ${tgt.seat}号使用 1 枚防御令牌（该目标本晚累计令牌数：${rs.pendingProtectionIds[tgt.id]}）。`);
  }

  // 2. 证据查验（消耗 2 份证据，询问是否属于自由卫队；触发 Super-Spartan 首次伪装）
  for (const chk of payload.evidenceChecks || []) {
    const req = next.players.find((x) => x.id === Number(chk.requesterId) && x.alive);
    const tgt = next.players.find((x) => x.id === Number(chk.targetId));
    if (!req || !tgt) continue;
    if (req.resources.evidence < 2) throw new Error(`${req.seat}号证据不足 2 份`);
    req.resources.evidence -= 2;
    rs.roundStats.evidenceSpent += 2;

    let isPhysResult = tgt.faction === 'physicalism';
    let note = '';
    if (tgt.characterId === 'super_spartan' && tgt.superSpartanShieldAvailable) {
      tgt.superSpartanShieldAvailable = false;
      tgt.skillUsed = true;
      isPhysResult = false;
      note = '（触发 Super-Spartan 首次被动，已返回错误答复“非自由卫队”）';
    }

    const resultText = isPhysResult ? '属于【自由卫队 (Physicalism)】' : '不属于自由卫队（元老院成员）';
    slips.push({
      playerId: req.id,
      seat: req.seat,
      name: req.name,
      type: '证据查验',
      result: `查验 ${tgt.seat}号 ${tgt.name}：${resultText} ${note}`,
    });
    pushPrivateReceipt(req.id, {
      title: `第 ${next.round} 轮 · 证据查验结果`,
      summary: `查验 ${tgt.seat}号 ${tgt.name}：${resultText}`,
      tone: isPhysResult ? 'error' : 'info',
    });
    addLog(next, `${req.seat}号消耗 2 份证据查验 ${tgt.seat}号 → ${resultText} ${note}`);
  }

  // 3. 自由卫队【刺探派系】（查验两名元老院是否属于同一派别）
  for (const prb of payload.factionProbes || []) {
    const req = next.players.find((x) => x.id === Number(prb.requesterId) && x.alive);
    const t1 = next.players.find((x) => x.id === Number(prb.target1Id));
    const t2 = next.players.find((x) => x.id === Number(prb.target2Id));
    if (!req || !t1 || !t2) continue;
    if (req.resources.evidence < 1) throw new Error(`${req.seat}号刺探机会/线索不足`);
    req.resources.evidence -= 1;
    const same = t1.faction === t2.faction;
    const resultText = same
      ? `${t1.seat}号与 ${t2.seat}号【属于同一派别】`
      : `${t1.seat}号与 ${t2.seat}号【不属于同一派别】`;
    slips.push({
      playerId: req.id,
      seat: req.seat,
      name: req.name,
      type: '刺探派系',
      result: resultText,
    });
    pushPrivateReceipt(req.id, {
      title: `第 ${next.round} 轮 · 刺探派系结果`,
      summary: resultText,
      tone: 'info',
    });
    addLog(next, `自由卫队 ${req.seat}号发动【刺探派系】：${resultText}`);
  }

  // 4. 全角色特殊技能集中申请与结算
  rs.pendingSpecialProtections = [];
  for (const act of payload.skillActions || []) {
    const src = next.players.find((x) => x.id === Number(act.sourceId) && x.alive);
    if (!src) continue;

    if (src.statuses.shocked) {
      throw new Error(`${src.seat}号处于意识震荡状态，本轮无法使用技能`);
    }
    if (src.skillUsed && act.skillType !== 'custom_protect' && act.skillType !== 'eccles_preset') {
      throw new Error(`${src.seat}号技能已使用过`);
    }

    if (act.skillType === 'searle') {
      // Searle【中文房间】：逆转本轮实验室失败或大失败（特例豁免本次实验室大失败造成的辐射）
      const expRes = rs.exploreResults?.[src.id];
      if (!expRes || expRes.location !== 'laboratory' || (expRes.outcome !== 'fail' && expRes.outcome !== 'crit_fail')) {
        throw new Error(`Searle（${src.seat}号）本轮必须在实验室探索失败或大失败才能发动【中文房间】`);
      }
      if (expRes.outcome === 'crit_fail') {
        src.statuses.radiated = false;
        if (expRes.labLeakSubtracted) {
          next.platoProgress += 1;
        }
      }
      expRes.outcome = 'success';
      expRes.summary = '实验室 · 成功（Searle 发动【中文房间】重置）';
      const gained = addPublicFragments(next, 1);
      expRes.rewardText = `【中文房间】免除泄漏并向公共池注入 1 份数据碎片（折算 +${gained} 进度）`;
      expRes.privateRewardText = '【中文房间】已免除泄漏与辐射，并向公共池秘密注入 1 份数据碎片。';
      src.skillUsed = true;
      rs.searleOverrideUsed = true;
      slips.push({
        playerId: src.id,
        seat: src.seat,
        name: src.name,
        type: 'Searle · 中文房间',
        result: '实验室结果已重置为成功，1 份数据碎片已入公共池',
      });
      pushPrivateReceipt(src.id, {
        title: `第 ${next.round} 轮 · Searle 中文房间`,
        summary: '实验室探索结果已重置为成功，辐射状态已解除，1 份数据碎片已注入公共池。',
        tone: 'success',
      });
      addLog(next, `Searle（${src.seat}号）在 3B 发动【Chinese Room】将实验室结果重置为成功，向公共池注入 1 份数据碎片。`);
      continue;
    }

    if (src.statuses.radiated) {
      throw new Error(`${src.seat}号处于实验室辐射状态，本轮/当晚无法使用特殊技能`);
    }

    if (act.skillType === 'descartes') {
      src.skillUsed = true;
      src.revealed = true;
      addPublicFragments(next, 2);
      next.platoProgress += 1;
      rs.descartesUsedThisRound = true;
      pushPrivateReceipt(src.id, {
        title: `第 ${next.round} 轮 · Cogito Ergo Sum`,
        summary: '已公开身份并向公共池注入 2 份数据碎片，Plato 复活进度额外 +1。',
        tone: 'success',
      });
      addLog(
        next,
        `Descartes（${src.seat}号 ${src.name}）在 3B 公开亮出身份发动【Cogito Ergo Sum】：向公共池注入 2 份数据碎片（+1），且 Plato 进度额外 +1（当前 ${next.platoProgress}/${next.platoTarget}）！`,
        `${src.seat}号 ${src.name} 公开身份为【Descartes】，Plato 进度大幅提升！`
      );
      continue;
    }

    if (act.skillType === 'eccles_preset') {
      const tgt = next.players.find((x) => x.id === Number(act.targetId) && x.alive);
      if (tgt) {
        rs.ecclesPretargetId = tgt.id;
        pushPrivateReceipt(src.id, {
          title: `第 ${next.round} 轮 · Eccles 意识震荡预登记`,
          summary: `已预先登记怀疑目标：${tgt.seat}号 ${tgt.name}（若今晚遇害且符合条件可触发震荡）。`,
          tone: 'info',
        });
        addLog(next, `Eccles（${src.seat}号）预先登记了怀疑目标：${tgt.seat}号 ${tgt.name}（若今晚遇害且符合条件可一键震荡）。`);
      }
      continue;
    }

    const tgt = next.players.find((x) => x.id === Number(act.targetId) && x.alive);
    if (!tgt) continue;

    if (act.skillType === 'smart') {
      if (tgt.faction === 'physicalism') {
        throw new Error('Smart 只能指定一名存活的元老院玩家作为同一论复制目标');
      }
      src.skillUsed = true;
      rs.smartTargetId = tgt.id;
      rs.smartSkillUsedThisRound = true;
      const tgtRes = rs.exploreResults?.[tgt.id];
      const succeeded = tgtRes && (tgtRes.outcome === 'success' || tgtRes.outcome === 'crit_success');
      if (!succeeded) {
        slips.push({
          playerId: src.id,
          seat: src.seat,
          name: src.name,
          type: 'Smart · Identity Theory',
          result: `目标 ${tgt.seat}号本轮探索未成功，未能复制奖励`,
        });
        pushPrivateReceipt(src.id, {
          title: `第 ${next.round} 轮 · Smart 同一论`,
          summary: `目标 ${tgt.seat}号本轮探索未成功，未能复制奖励。`,
          tone: 'neutral',
        });
        addLog(next, `Smart（${src.seat}号）发动【Identity Theory】指定 ${tgt.seat}号，但目标本轮探索未成功。`);
      } else if (tgtRes.location === 'archives') {
        src.resources.evidence += 1;
        slips.push({
          playerId: src.id,
          seat: src.seat,
          name: src.name,
          type: 'Smart · Identity Theory',
          result: `复制 ${tgt.seat}号档案馆基础奖励：获得 1 次刺探/证据`,
        });
        pushPrivateReceipt(src.id, {
          title: `第 ${next.round} 轮 · Smart 同一论`,
          summary: `成功复制 ${tgt.seat}号档案馆基础奖励：获得 1 次刺探/证据。`,
          tone: 'success',
        });
        addLog(next, `Smart（${src.seat}号）通过【Identity Theory】复制 ${tgt.seat}号档案馆基础奖励：获得 1 次刺探/证据。`);
      } else if (tgtRes.location === 'military') {
        src.resources.defense += 1;
        slips.push({
          playerId: src.id,
          seat: src.seat,
          name: src.name,
          type: 'Smart · Identity Theory',
          result: `复制 ${tgt.seat}号军事区基础奖励：获得 1 枚防御令牌`,
        });
        pushPrivateReceipt(src.id, {
          title: `第 ${next.round} 轮 · Smart 同一论`,
          summary: `成功复制 ${tgt.seat}号军事区基础奖励：获得 1 枚防御令牌。`,
          tone: 'success',
        });
        addLog(next, `Smart（${src.seat}号）通过【Identity Theory】复制 ${tgt.seat}号军事区基础奖励：获得 1 枚防御令牌。`);
      } else if (tgtRes.location === 'laboratory') {
        if (act.smartLabRewardType === 'fragments') {
          addPublicFragments(next, 1);
          slips.push({
            playerId: src.id,
            seat: src.seat,
            name: src.name,
            type: 'Smart · Identity Theory',
            result: `复制 ${tgt.seat}号实验室基础奖励：向公共池注入 1 份数据碎片`,
          });
          pushPrivateReceipt(src.id, {
            title: `第 ${next.round} 轮 · Smart 同一论`,
            summary: `成功复制 ${tgt.seat}号实验室基础奖励：已向公共池注入 1 份数据碎片。`,
            tone: 'success',
          });
        } else {
          const lost = addPublicViruses(next, 1);
          slips.push({
            playerId: src.id,
            seat: src.seat,
            name: src.name,
            type: 'Smart · Identity Theory',
            result: `复制 ${tgt.seat}号实验室基础奖励：向公共池注入 1 份病毒（折算 -${lost} 进度，余留 ${next.publicPool.virusesRemainder}/2）`,
          });
          pushPrivateReceipt(src.id, {
            title: `第 ${next.round} 轮 · Smart 同一论`,
            summary: `成功复制 ${tgt.seat}号实验室基础奖励：已向公共池秘密注入 1 份病毒。`,
            tone: 'success',
          });
        }
        addLog(next, `Smart（${src.seat}号）通过【Identity Theory】复制 ${tgt.seat}号实验室基础奖励并直接注入公共池。`);
      }
    } else if (act.skillType === 'putnam') {
      src.skillUsed = true;
      rs.pendingSpecialProtections.push({
        sourcePlayerId: src.id,
        targetPlayerId: tgt.id,
        skillName: 'Putnam · Functional Protection',
      });
      pushPrivateReceipt(src.id, {
        title: `第 ${next.round} 轮 · Putnam 功能性保护`,
        summary: `已对 ${tgt.seat}号 ${tgt.name} 施加功能性保护（今晚免疫暗杀，不受短路影响）。`,
        tone: 'success',
      });
      addLog(next, `Putnam（${src.seat}号）发动【Functional Protection】保护 ${tgt.seat}号 ${tgt.name}。`);
    } else if (act.skillType === 'jackson') {
      src.skillUsed = true;
      const factionInfo = FACTIONS[tgt.faction];
      const msg = `查验 ${tgt.seat}号 ${tgt.name} 具体派别为：【${factionInfo.enName} / ${factionInfo.name}】（无视 Super-Spartan）`;
      slips.push({
        playerId: src.id,
        seat: src.seat,
        name: src.name,
        type: 'Jackson · Knowledge Argument',
        result: msg,
      });
      pushPrivateReceipt(src.id, {
        title: `第 ${next.round} 轮 · Jackson 知识论证`,
        summary: msg,
        tone: 'info',
      });
      addLog(next, `Jackson（${src.seat}号）发动【Knowledge Argument】→ ${msg}`);
    } else if (act.skillType === 'custom_protect') {
      src.skillUsed = true;
      rs.pendingSpecialProtections.push({
        sourcePlayerId: src.id,
        targetPlayerId: tgt.id,
        skillName: `${src.zhName} · 特殊保护`,
      });
      pushPrivateReceipt(src.id, {
        title: `第 ${next.round} 轮 · 特殊保护`,
        summary: `已保护 ${tgt.seat}号 ${tgt.name}。`,
        tone: 'success',
      });
      addLog(next, `${src.seat}号 ${src.zhName} 发动变体特殊保护技能，保护 ${tgt.seat}号 ${tgt.name}。`);
    }
  }

  // 5. 自动判定本轮公共任务是否达成
  evaluatePublicMission(next);

  for (const p of next.players) {
    if (!p.alive) continue;
    const entries = privateReceipts.get(p.id);
    if (entries && entries.length) {
      entries.forEach((entry) => {
        appendPlayerPrivateLog(next, p.id, {
          phase: 'RESOURCE',
          tag: '附 3 · 资源与技能返还单',
          title: entry.title,
          summary: entry.summary,
          tone: entry.tone,
        });
      });
    } else if (rs.clientSubmissions?.resource?.[p.id]) {
      appendPlayerPrivateLog(next, p.id, {
        phase: 'RESOURCE',
        tag: '附 3 · 资源与技能返还单',
        title: `第 ${next.round} 轮 · 资源申请已确认`,
        summary: '本轮未消耗证据、防御令牌或主动技能。',
        tone: 'neutral',
      });
    }
  }

  rs.resourceSlips = slips;
  rs.resourceResolved = true;
  return syncWinner(next);
}

/**
 * 公共任务自动结算
 */
export function evaluatePublicMission(state, manualForceSuccess = null) {
  const rs = state.roundState;
  if (!rs.missionTriggered || !rs.mission) return;
  const n = state.players.filter((p) => p.alive).length;
  const threshold = Math.floor(n / 2) + 1;
  const platoDelta = state.platoProgress - rs.platoStartOfRound;

  let completed = false;
  switch (rs.mission.type) {
    case 'auto_fragments':
      completed = rs.roundStats.fragmentsGained >= threshold;
      if (completed && !rs.missionCompleted) {
        state.platoProgress += 1;
        rs.missionOutcomeText = `公共任务【${rs.mission.zhTitle}】达成（碎片 ${rs.roundStats.fragmentsGained} ≥ ${threshold}）→ Plato 进度额外 +1！`;
      }
      break;
    case 'auto_archives_success':
      completed = rs.roundStats.archivesSuccessCount >= threshold;
      if (completed) {
        const aliveSub = state.players.filter((p) => p.alive && p.faction === 'substance').length;
        const aliveProp = state.players.filter((p) => p.alive && p.faction === 'property').length;
        const alivePhys = state.players.filter((p) => p.alive && p.faction === 'physicalism').length;
        state.publicBroadcast.revealedFactionCounts = { substance: aliveSub, property: aliveProp, physicalism: alivePhys };
        rs.missionOutcomeText = `公共任务【${rs.mission.zhTitle}】达成 → 公布场上存活人数：实体二元论 ${aliveSub}、属性二元论 ${aliveProp}、自由卫队 ${alivePhys}。`;
      }
      break;
    case 'auto_military_visit':
      completed = rs.roundStats.militaryVisitCount >= threshold;
      if (completed) {
        rs.activeDecrees.emergencyDecree = true;
        rs.missionOutcomeText = `公共任务【${rs.mission.zhTitle}】达成 → 触发【紧急法令】：本轮处决需超过半数有效票！`;
      }
      break;
    case 'auto_plato_delta':
      completed = platoDelta >= 2;
      if (completed) {
        rs.activeDecrees.politicalAmnesty = true;
        rs.missionOutcomeText = `公共任务【${rs.mission.zhTitle}】达成 → 触发【政治赦免】：本轮得票最高者免于被处决（平票除外）！`;
      }
      break;
    case 'auto_phys_lab':
      completed = rs.roundStats.physLabSuccessCount >= 2;
      if (completed) {
        rs.activeDecrees.mediaBlackout = true;
        rs.missionOutcomeText = `公共任务【${rs.mission.zhTitle}】达成 → 触发【新闻封锁】：禁止全场交流本轮探索情报！`;
      }
      break;
    default:
      completed = Boolean(manualForceSuccess);
      rs.missionOutcomeText = completed
        ? `公共任务【${rs.mission.zhTitle}】由 GM 判定达成：${rs.mission.rewardText}`
        : `公共任务【${rs.mission.zhTitle}】暂未达成。`;
      break;
  }

  rs.missionCompleted = completed;
  if (!completed && !rs.missionOutcomeText) {
    rs.missionOutcomeText = `公共任务【${rs.mission.zhTitle}】未满足达成条件（当前存活阈值 ${threshold}）。`;
  }
  addLog(state, rs.missionOutcomeText, completed ? rs.missionOutcomeText : null);
}

/**
 * 推进至阶段 4：议会讨论与处决投票
 */
export function enterCouncilPhase(state) {
  const next = cloneState(state);
  next.phase = 'COUNCIL';
  next.publicBroadcast.headline = `第 ${next.round} 轮 · 中枢议会讨论与处决投票`;
  return next;
}

/**
 * 阶段 4：处决投票结算
 * @param {Object} votes { [voterPlayerId]: targetPlayerId | 'abstain' | null }
 * @param {boolean} [skipExecution] 例如无人提名或弃票流局
 */
export function resolveCouncilVote(state, votes, skipExecution = false) {
  const next = cloneState(state);
  const rs = next.roundState;

  if (skipExecution) {
    rs.councilResolved = true;
    rs.councilExecutedPlayerId = null;
    rs.councilSummary = '本轮议会无人被提名或一致弃票，无人被处决。';
    addLog(next, rs.councilSummary, rs.councilSummary);
    return syncWinner(next);
  }

  const tally = {};
  let validVoteCount = 0;

  for (const p of next.players) {
    if (!p.alive || p.statuses.shocked) continue;
    const v = votes[p.id];
    if (v && v !== 'abstain') {
      const targetId = Number(v);
      const targetExists = next.players.some((tp) => tp.id === targetId && tp.alive);
      if (targetExists) {
        tally[targetId] = (tally[targetId] || 0) + 1;
        validVoteCount += 1;
      }
    }
  }

  const entries = Object.entries(tally).map(([id, count]) => ({ id: Number(id), count }));
  if (entries.length === 0) {
    rs.councilResolved = true;
    rs.councilExecutedPlayerId = null;
    rs.councilSummary = '有效投票数为 0，无人被处决。';
    addLog(next, rs.councilSummary, rs.councilSummary);
    return syncWinner(next);
  }

  const maxVotes = Math.max(...entries.map((e) => e.count));
  const topCandidates = entries.filter((e) => e.count === maxVotes);

  if (topCandidates.length > 1) {
    rs.councilResolved = true;
    rs.councilExecutedPlayerId = null;
    rs.councilSummary = `最高票出现平票（${maxVotes} 票），本轮无人被处决。`;
    addLog(next, rs.councilSummary, rs.councilSummary);
    return syncWinner(next);
  }

  const winnerTarget = next.players.find((p) => p.id === topCandidates[0].id);

  // 检查【政治赦免】
  if (rs.activeDecrees.politicalAmnesty) {
    rs.councilResolved = true;
    rs.councilExecutedPlayerId = null;
    rs.councilSummary = `受【政治赦免】法令保护，得票最高的 ${winnerTarget.seat}号 ${winnerTarget.name}（${maxVotes} 票）免于被处决！`;
    addLog(next, rs.councilSummary, rs.councilSummary);
    return syncWinner(next);
  }

  // 检查【紧急法令】：需超过半数有效票
  if (rs.activeDecrees.emergencyDecree && maxVotes <= validVoteCount / 2) {
    rs.councilResolved = true;
    rs.councilExecutedPlayerId = null;
    rs.councilSummary = `受【紧急法令】限制（需超过半数有效票 > ${(validVoteCount / 2).toFixed(1)}），${winnerTarget.seat}号 ${winnerTarget.name} 仅获 ${maxVotes} 票，未达处决门槛，免于处决！`;
    addLog(next, rs.councilSummary, rs.councilSummary);
    return syncWinner(next);
  }

  eliminatePlayer(next, winnerTarget.id, '议会投票处决');
  rs.councilResolved = true;
  rs.councilExecutedPlayerId = winnerTarget.id;
  rs.councilSummary = `议会表决通过：${winnerTarget.seat}号 ${winnerTarget.name} 以 ${maxVotes} 票被处决淘汰（身份不公开）。`;
  addLog(next, rs.councilSummary, rs.councilSummary);
  return syncWinner(next);
}

/**
 * 结束本轮，进入下一轮阶段 1：夜晚暗杀
 */
export function advanceToNextRound(state) {
  const next = cloneState(state);
  const nextRound = next.round + 1;
  // 清除上一轮的震荡与辐射状态
  next.players.forEach((p) => {
    p.statuses.shocked = false;
    p.statuses.radiated = false;
  });

  // 保留上一轮 3B 阶段提交的防御令牌与特殊保护，供本轮即将发生的夜晚暗杀结算使用
  const carriedTokens = cloneState(next.roundState.pendingProtectionIds || {});
  const carriedSpecial = cloneState(next.roundState.pendingSpecialProtections || []);
  const carriedEcclesTarget = next.roundState.ecclesPretargetId || null;

  next.round = nextRound;
  next.phase = 'NIGHT';
  next.roundState = createEmptyRoundState(nextRound);
  next.roundState.platoStartOfRound = next.platoProgress;
  next.roundState.pendingProtectionIds = carriedTokens;
  next.roundState.pendingSpecialProtections = carriedSpecial;
  next.roundState.ecclesPretargetId = carriedEcclesTarget;
  next.publicBroadcast.headline = `第 ${nextRound} 轮 · 夜晚降临`;
  addLog(next, `进入第 ${nextRound} 轮 · 夜晚暗杀阶段。`, `第 ${nextRound} 轮夜晚降临。`);
  return next;
}
