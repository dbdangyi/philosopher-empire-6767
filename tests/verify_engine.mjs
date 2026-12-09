import assert from 'node:assert/strict';
import {
  createInitialState,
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
  enterCouncilPhase,
  resolveCouncilVote,
  advanceToNextRound,
} from '../js/engine.js';
import { PUBLIC_MISSIONS } from '../js/data.js';

// 0. 校验同一局内角色不可重复
assert.throws(() => {
  setupGame(createInitialState(), {
    playerCount: 8,
    counts: { substance: 3, property: 3, physicalism: 2 },
    assignedCharacterIds: [
      'descartes',
      'descartes',
      'leibniz',
      'putnam',
      'jackson',
      'searle',
      'super_spartan',
      'smart',
    ],
  });
}, /只能出现一次/);

// 1. 开局 8 人局：3 实体 + 3 属性 + 2 自由卫队 => Plato 目标 = 6 + 4 = 10
let st = createInitialState();
st = setupGame(st, {
  playerCount: 8,
  counts: { substance: 3, property: 3, physicalism: 2 },
  assignedCharacterIds: [
    'descartes',
    'eccles',
    'leibniz',
    'putnam',
    'jackson',
    'searle',
    'super_spartan',
    'smart',
  ],
});
assert.equal(st.platoTarget, 10);
assert.equal(st.players.length, 8);

// 2. 第 1 轮首夜禁刀
st = startRoundOne(st);
st = resolveNightAssassination(st, { targetId: 1, useSabotageToken: true });
assert.equal(st.roundState.nightDeathPlayerId, null);
assert.equal(st.players[0].alive, true);

// 3. 黎明阶段 + 触发公共任务 (紧急法令)
st = enterDawnPhase(st);
st = resolveDawnSetup(st, {
  missionRoll: 15,
  mission: PUBLIC_MISSIONS.find((m) => m.id === 'emergency_decree'),
});
assert.equal(st.roundState.missionTriggered, true);

// 4. 探索阶段：公共 D20=2（大失败），Searle 发动中文房间逆转实验室大失败；
// 1号(Descartes)去军事区触发【防御系统短路】；2号(Eccles)去档案馆证据不变；
// 4号(Putnam)去实验室触发泄漏（Plato -1 => 0）且陷入辐射禁技；Smart 指定3号(Leibniz)去军事区（大失败不复制）
st = enterExplorePhase(st);
st = resolveExploration(st, {
  roll: 2,
  choices: {
    1: 'military',
    2: 'archives',
    3: 'military',
    4: 'laboratory',
    5: 'military',
    6: 'laboratory',
    7: 'archives',
    8: 'archives',
  },
  useSearle: true,
  useDescartes: true,
  smartTargetId: 3,
});
assert.equal(st.players[0].statuses.shortCircuit, true, 'Descartes 在军事区大失败应触发短路');
assert.equal(st.players[0].resources.fragments, 2, 'Descartes 发动 Cogito Ergo Sum 应获得 2 碎片');
assert.equal(st.platoProgress, 1, 'Descartes +1（Putnam 泄漏尝试 -1 归 0，随后 Descartes +1）');
assert.equal(st.players[3].statuses.radiated, true, 'Putnam 实验室大失败应陷入辐射');
assert.equal(st.players[5].resources.fragments, 1, 'Searle 中文房间逆转成功应获得 1 碎片');

// 5. 资源阶段：Putnam 因辐射尝试用技能应被拒绝；给 1号与 5号准备下轮防御测试
st = enterResourcePhase(st);
assert.throws(() => {
  resolveResourcePhase(st, {
    submissions: [],
    evidenceChecks: [],
    factionProbes: [],
    defenseTokens: [],
    skillActions: [{ sourceId: 4, targetId: 1, skillType: 'putnam' }],
  });
}, /辐射状态/);

// 给 3号、5号各发 2 枚防御令牌测试，模拟：给 3号贴 2 枚（过载失效），给 5号贴 1 枚（被破坏令牌抵消），给 2号让 Jackson 查验 Super-Spartan
st.players[2].resources.defense = 2;
st.players[4].resources.defense = 1;
st.players[2].resources.evidence = 2;
st = resolveResourcePhase(st, {
  submissions: [{ playerId: 1, fragmentsToSubmit: 2, virusToSubmit: 0 }],
  evidenceChecks: [{ requesterId: 3, targetId: 7 }], // 查 Super-Spartan，首次应返回非自由卫队
  factionProbes: [],
  defenseTokens: [
    { providerId: 3, targetId: 3 },
    { providerId: 3, targetId: 3 }, // 同目标 2 枚 => 过载失效
    { providerId: 5, targetId: 5 }, // 1 枚保护 5 号
  ],
  skillActions: [{ sourceId: 5, targetId: 7, skillType: 'jackson' }], // Jackson 无视 Super-Spartan
});
assert.equal(st.platoProgress, 2);
assert.equal(st.players[6].superSpartanShieldAvailable, false, 'Super-Spartan 被动应已消耗');
assert.equal(st.roundState.activeDecrees.emergencyDecree, false, '军事区只有3人，8人阈值5，未触发紧急法令');

// 6. 议会阶段跳过处决 -> 进入第 2 轮夜晚
st = enterCouncilPhase(st);
st = resolveCouncilVote(st, {}, true);
st = advanceToNextRound(st);
assert.equal(st.round, 2);
assert.equal(st.phase, 'NIGHT');

// 7. 第 2 轮夜晚：刀 3号（贴了 2 枚防御令牌过载失效 => 死亡！）
let nightOverload = resolveNightAssassination(st, { targetId: 3, useSabotageToken: false });
assert.equal(nightOverload.players[2].alive, false, '3号因双防御令牌过载失效，应被暗杀淘汰');

// 8. 测试自由卫队全灭 => 元老院胜
let winTest = resolveNightAssassination(st, { targetId: 2, useSabotageToken: false });
assert.equal(winTest.players[1].alive, false);
assert.equal(winTest.roundState.pendingEcclesPlayerId, 2, 'Eccles 被刀未受辐射应提示发动意识震荡');
winTest = triggerEcclesShock(winTest, 2, 8);
assert.equal(winTest.players[7].statuses.shocked, true, '8号自由卫队应被标记意识震荡');

winTest = enterDawnPhase(winTest);
winTest = enterExplorePhase(winTest);
winTest = enterResourcePhase(winTest);
winTest = enterCouncilPhase(winTest);
// 处决 7 号、8 号检查元老院胜利
winTest.players[6].alive = false;
winTest = resolveCouncilVote(winTest, { 1: 8, 3: 8, 4: 8, 5: 8, 6: 8 }, false);
assert.equal(winTest.winner?.camp, 'senate', '全部自由卫队淘汰后元老院应立即获胜');

console.log('✅ All 8 core rule regression assertions passed!');
