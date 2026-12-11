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
  addPublicViruses,
} from '../js/engine.js?v=20261210v7';
import { CHARACTERS, PUBLIC_MISSIONS } from '../js/data.js?v=20261210v7';

assert.equal(CHARACTERS.length, 18, '标准人物牌应为 18 张（无 Dennett 扩展卡）');
assert.equal(PUBLIC_MISSIONS.length, 5, '公共任务应仅保留 5 张标准卡');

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
assert.equal('fragments' in st.players[0].resources, false, '个人背包不应持有碎片');
assert.equal('virus' in st.players[0].resources, false, '个人背包不应持有病毒');

// 2. 第 1 轮首夜禁刀
st = startRoundOne(st);
st = resolveNightAssassination(st, { targetId: 1 });
assert.equal(st.roundState.nightDeathPlayerId, null);
assert.equal(st.players[0].alive, true);

// 3. 黎明阶段 + 触发公共任务 (紧急法令)
st = enterDawnPhase(st);
st = resolveDawnSetup(st, {
  missionRoll: 15,
  mission: PUBLIC_MISSIONS.find((m) => m.id === 'emergency_decree'),
});
assert.equal(st.roundState.missionTriggered, true);

// 4. 探索阶段：每位玩家独立 D20（1/3/4/6/8号=2大失败，2/7号=10，5号=15成功），不再在 3A 结算特殊技能；
// 1号(Descartes)军事区短路；4号(Putnam)实验室大失败陷入辐射；6号(Searle)实验室大失败等待 3B 逆转
// 5号(Jackson)军事区15点成功获得防御令牌，验证同一轮不同玩家按各自独立点数结算
st = enterExplorePhase(st);
st = resolveExploration(st, {
  rolls: {
    1: 2,
    2: 10,
    3: 2,
    4: 2,
    5: 15,
    6: 2,
    7: 10,
    8: 2,
  },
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
});
assert.equal(st.roundState.exploreRolls[1], 2, '1号独立 D20 应记录为 2');
assert.equal(st.roundState.exploreRolls[5], 15, '5号独立 D20 应记录为 15');
assert.equal(st.players[0].statuses.shortCircuit, true, 'Descartes 在军事区大失败应触发短路');
assert.equal(st.players[3].statuses.radiated, true, 'Putnam 实验室大失败应陷入辐射');
assert.equal(st.players[5].statuses.radiated, true, 'Searle 3A 尚未发动中文房间前应处于辐射状态');
assert.equal(st.players[4].resources.defense, 1, 'Jackson(5号)独立掷出 15 成功探索军事区应获得 1 枚防御令牌');

// 4.1 校验缺少或非法个人点数时应抛出包含座位号的错误
assert.throws(() => {
  resolveExploration(enterExplorePhase(st), {
    rolls: { 1: 10 },
    choices: { 1: 'archives', 2: 'archives' },
  });
}, /2号/);

// 5. 阶段 3B：Putnam 因辐射尝试用技能应被拒绝
st = enterResourcePhase(st);
assert.throws(() => {
  resolveResourcePhase(st, {
    evidenceChecks: [],
    factionProbes: [],
    defenseTokens: [],
    skillActions: [{ sourceId: 4, targetId: 1, skillType: 'putnam' }],
  });
}, /辐射状态/);

// 6. 阶段 3B 集中发动 Searle（解除辐射并向公共池注入 1 碎片余留 1/2）+ Descartes（注入 2 碎片折算 +1 且额外 +1 => Plato=2）
//    + Jackson 无视 Super-Spartan + 2 证据查验首次触发 Super-Spartan + 3号双防御令牌过载
st.players[2].resources.defense = 2;
st.players[4].resources.defense = 1;
st.players[2].resources.evidence = 2;
st = resolveResourcePhase(st, {
  evidenceChecks: [{ requesterId: 3, targetId: 7 }], // 查 Super-Spartan，首次应返回非自由卫队
  factionProbes: [],
  defenseTokens: [
    { providerId: 3, targetId: 3 },
    { providerId: 3, targetId: 3 }, // 同目标 2 枚 => 过载失效
    { providerId: 5, targetId: 5 }, // 1 枚保护 5 号
  ],
  skillActions: [
    { sourceId: 6, skillType: 'searle' }, // 解除自身辐射，公共池 +1 碎片 (余留 1/2)
    { sourceId: 1, skillType: 'descartes' }, // 公共池 +2 碎片 (+1进度) 且额外 +1 => Plato=2，余留仍为 1/2
    { sourceId: 5, targetId: 7, skillType: 'jackson' }, // Jackson 无视 Super-Spartan
  ],
});
assert.equal(st.players[5].statuses.radiated, false, 'Searle 发动中文房间后应解除辐射');
assert.equal(st.publicPool.fragmentsRemainder, 1, '公共池应余留 1 份数据碎片');
assert.equal(st.platoProgress, 2, 'Descartes 应使 Plato 进度提升至 2');
assert.equal(st.players[6].superSpartanShieldAvailable, false, 'Super-Spartan 被动应已消耗');
assert.equal(st.roundState.activeDecrees.emergencyDecree, false, '军事区只有3人，8人阈值5，未触发紧急法令');

// 7. 议会阶段跳过处决 -> 进入第 2 轮夜晚
st = enterCouncilPhase(st);
st = resolveCouncilVote(st, {}, true);
st = advanceToNextRound(st);
assert.equal(st.round, 2);
assert.equal(st.phase, 'NIGHT');

// 8. 第 2 轮夜晚：刀 3号（贴了 2 枚防御令牌过载失效 => 死亡！）
const nightOverload = resolveNightAssassination(st, { targetId: 3 });
assert.equal(nightOverload.players[2].alive, false, '3号因双防御令牌过载失效，应被暗杀淘汰');

// 9. 测试自由卫队全灭 => 元老院胜
let winTest = resolveNightAssassination(st, { targetId: 2 });
assert.equal(winTest.players[1].alive, false);
assert.equal(winTest.roundState.pendingEcclesPlayerId, 2, 'Eccles 被刀未受辐射应提示发动意识震荡');
winTest = triggerEcclesShock(winTest, 2, 8);
assert.equal(winTest.players[7].statuses.shocked, true, '8号自由卫队应被标记意识震荡');

winTest = enterDawnPhase(winTest);
winTest = enterExplorePhase(winTest);
// 验证公共池余留 1 份碎片 + 本轮实验室成功 1 份碎片 => 自动合成 +1 进度
winTest = resolveExploration(winTest, {
  rolls: { 1: 15, 3: 15, 4: 15, 5: 15, 6: 15 },
  choices: { 1: 'laboratory', 3: 'archives', 4: 'archives', 5: 'archives', 6: 'archives' },
});
assert.equal(winTest.publicPool.fragmentsRemainder, 0, '余留 1 + 新 1 应合成为 0 余留');
assert.equal(winTest.platoProgress, 3, '公共池合成后 Plato 进度应增至 3');

winTest = enterResourcePhase(winTest);
// 测试 Smart 在 3B 集中复制 3号档案馆成功基础奖励
winTest.players[7].statuses.shocked = false; // 临时解除以测 Smart 3B 技能
winTest = resolveResourcePhase(winTest, {
  evidenceChecks: [],
  factionProbes: [],
  defenseTokens: [],
  skillActions: [{ sourceId: 8, targetId: 3, skillType: 'smart' }],
});
assert.equal(winTest.players[7].resources.evidence, 1, 'Smart 3B 复制档案馆成功应获得 1 刺探/证据');

winTest = enterCouncilPhase(winTest);
winTest.players[6].alive = false;
winTest = resolveCouncilVote(winTest, { 1: 8, 3: 8, 4: 8, 5: 8, 6: 8 }, false);
assert.equal(winTest.winner?.camp, 'senate', '全部自由卫队淘汰后元老院应立即获胜');

// 10. 测试公共池 2 份病毒抵消 1 点 Plato 进度
addPublicViruses(winTest, 1);
assert.equal(winTest.publicPool.virusesRemainder, 1, '注入 1 份病毒应余留 1/2');
assert.equal(winTest.platoProgress, 3, '1 份病毒不足 2 份，Plato 进度暂不扣减');
addPublicViruses(winTest, 1);
assert.equal(winTest.publicPool.virusesRemainder, 0, '注入第 2 份病毒后余留应归 0');
assert.equal(winTest.platoProgress, 2, '累计满 2 份病毒应抵消 1 点 Plato 进度');

console.log('✅ All 10 core rule & public-pool assertions passed!');
