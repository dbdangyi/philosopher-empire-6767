import assert from 'node:assert/strict';
import {
  createInitialState,
  setupGame,
  startRoundOne,
  resolveNightAssassination,
  enterDawnPhase,
  enterExplorePhase,
  resolveExploration,
  enterResourcePhase,
  resolveResourcePhase,
  enterCouncilPhase,
  resolveCouncilVote,
  advanceToNextRound,
} from '../js/engine.js?v=20261210v7';
import {
  createSeatRegistry,
  claimSeat,
  unbindSeat,
  buildLobbyView,
  buildPlayerView,
  applyClientAction,
} from '../js/protocol.js?v=20261211v1';

// 1. 座位绑定、同设备免密重连、跨设备 PIN 码接管、错误 PIN 拦截与 GM 解绑
let st = createInitialState();
const reg = createSeatRegistry();

const c1 = claimSeat(reg, st, {
  seat: 1,
  nickname: '柏拉图粉丝',
  pin: '2468',
  clientToken: 'tok_device_a',
  connId: 'peer:a1',
});
assert.equal(c1.ok, true, '空位首次认领应成功');

const c1Reconnect = claimSeat(reg, st, {
  seat: 1,
  nickname: '',
  pin: '',
  clientToken: 'tok_device_a',
  connId: 'peer:a2',
});
assert.equal(c1Reconnect.ok, true, '同设备 token 应支持免密重连');
assert.equal(c1Reconnect.reconnected, true);

const c1WrongPin = claimSeat(reg, st, {
  seat: 1,
  nickname: '冒名顶替',
  pin: '0000',
  clientToken: 'tok_device_b',
  connId: 'peer:b1',
});
assert.equal(c1WrongPin.ok, false, '错误 PIN 码不应允许顶号');

const c1Takeover = claimSeat(reg, st, {
  seat: 1,
  nickname: '换机重连',
  pin: '2468',
  clientToken: 'tok_device_b',
  connId: 'peer:b1',
});
assert.equal(c1Takeover.ok, true, '正确 4 位 PIN 码应允许换机接管');

const lobby = buildLobbyView(st, reg, 'K7M4P9');
assert.equal(lobby.seats.length, 10);
assert.equal(JSON.stringify(lobby).includes('2468'), false, '大厅视图绝不能包含 PIN 码');
assert.equal(JSON.stringify(lobby).includes('tok_device_b'), false, '大厅视图绝不能包含 clientToken');

const kicked = unbindSeat(reg, 1);
assert.deepEqual(kicked, ['peer:b1']);
assert.equal(reg.bindings[1], undefined, 'GM 解绑后应清除绑定');

// 2. 开局 8 人局并校验零剧透红线
st = setupGame(st, {
  playerCount: 8,
  counts: { substance: 3, property: 3, physicalism: 2 },
  assignedCharacterIds: [
    'descartes',     // 1号 实体二元论
    'eccles',        // 2号 实体二元论
    'leibniz',       // 3号 实体二元论
    'putnam',        // 4号 属性二元论
    'jackson',       // 5号 属性二元论
    'searle',        // 6号 属性二元论
    'super_spartan', // 7号 自由卫队
    'smart',         // 8号 自由卫队
  ],
});

const senateView = buildPlayerView(st, 1, reg, 'K7M4P9');
assert.equal(senateView.me.characterId, 'descartes');
assert.equal(senateView.teammates, null, '元老院玩家绝不可见 teammates');
const senateJson = JSON.stringify(senateView);
for (const secretWord of ['super_spartan', 'smart', 'eccles', 'putnam', 'publicPool', 'virusesRemainder', 'fragmentsRemainder', 'superSpartanShieldAvailable']) {
  assert.equal(senateJson.includes(secretWord), false, `元老院视图绝不能泄漏敏感字段或他人角色: ${secretWord}`);
}

const physView = buildPlayerView(st, 7, reg, 'K7M4P9');
assert.equal(physView.me.characterId, 'super_spartan');
assert.equal(physView.teammates.length, 2, '自由卫队应可见全部 2 名队友');
assert.equal('superSpartanShieldAvailable' in physView.me, false, 'Super-Spartan 本人不应看到被动护盾是否被暗中消耗');

// 3. 阶段 3A 探索提交 + 结算密函【附 4】防泄密检查
st = startRoundOne(st);
st = resolveNightAssassination(st, { targetId: null });
st = enterDawnPhase(st);
st = enterExplorePhase(st);

const expAct = applyClientAction(st, 1, { type: 'SUBMIT_EXPLORE', location: 'laboratory' });
assert.equal(expAct.ok, true);
st = expAct.state;
assert.equal(st.roundState.exploreChoices[1], 'laboratory');

st = resolveExploration(st, {
  rolls: { 1: 15, 2: 15, 3: 15, 4: 15, 5: 15, 6: 2, 7: 15, 8: 15 },
  choices: {
    1: 'laboratory',
    2: 'archives',
    3: 'military',
    4: 'archives',
    5: 'archives',
    6: 'laboratory',
    7: 'archives',
    8: 'laboratory',
  },
});

const p1ExploreView = buildPlayerView(st, 1, reg, 'K7M4P9');
assert.equal(p1ExploreView.me.privateLogs.length, 1);
assert.equal(p1ExploreView.me.privateLogs[0].summary.includes('余留'), false, '个人密函绝不能暴露公共池余留计数');
assert.equal(buildPlayerView(st, 2, reg, 'K7M4P9').me.privateLogs[0].title.includes('档案馆'), true);

// 4. 阶段 3B 电子信封提交校验（防作弊 + Searle 中文房间 + 2 证据查验 + 密函下发）
st = enterResourcePhase(st);

// 非自由卫队禁止提交刺探派系
const illegalProbe = applyClientAction(st, 2, {
  type: 'SUBMIT_RESOURCE',
  factionProbes: [{ target1Id: 3, target2Id: 4 }],
});
assert.equal(illegalProbe.ok, false, '非自由卫队提交刺探派系应被拦截');

// 2号在3A获得1份证据，不足以发起2证据查验
const insufficientEv = applyClientAction(st, 2, {
  type: 'SUBMIT_RESOURCE',
  evidenceCheckTargetIds: [7],
});
assert.equal(insufficientEv.ok, false, '证据不足 2 份应被拦截');

// 6号 Searle 本轮实验室大失败，可以提交中文房间
const searleRes = applyClientAction(st, 6, {
  type: 'SUBMIT_RESOURCE',
  skillAction: { skillType: 'searle' },
});
assert.equal(searleRes.ok, true);
st = searleRes.state;
assert.equal(st.roundState.gmDrafts.resourceDraft.skills.searle, true);

// 3号（防御令牌1）保护自己，7号（自由卫队）刺探 3号与4号
const defRes = applyClientAction(st, 3, { type: 'SUBMIT_RESOURCE', defenseTargetId: 3 });
assert.equal(defRes.ok, true);
st = defRes.state;
const probeRes = applyClientAction(st, 7, {
  type: 'SUBMIT_RESOURCE',
  factionProbes: [{ target1Id: 3, target2Id: 4 }],
});
assert.equal(probeRes.ok, true);
st = probeRes.state;

// GM 按草稿结算 3B
st = resolveResourcePhase(st, {
  defenseTokens: [{ providerId: 3, targetId: 3 }],
  evidenceChecks: [],
  factionProbes: [{ requesterId: 7, target1Id: 3, target2Id: 4 }],
  skillActions: [{ sourceId: 6, skillType: 'searle' }],
});
assert.equal(buildPlayerView(st, 7, reg, 'K7M4P9').me.privateLogs[0].summary.includes('不属于同一派别'), true);

// 5. 阶段 4 议会投票 + 第 2 轮自由卫队协同选刀 + Eccles 临死震荡
st = enterCouncilPhase(st);
const voteRes = applyClientAction(st, 1, { type: 'SUBMIT_COUNCIL_VOTE', targetId: 'abstain' });
assert.equal(voteRes.ok, true);
st = voteRes.state;
assert.equal(st.roundState.gmDrafts.councilVotes[1], 'abstain');
st = resolveCouncilVote(st, st.roundState.gmDrafts.councilVotes, true);

st = advanceToNextRound(st);
const killProp = applyClientAction(st, 8, { type: 'SUBMIT_NIGHT_PROPOSAL', targetId: 2 });
assert.equal(killProp.ok, true);
st = killProp.state;
assert.equal(st.roundState.gmDrafts.nightTargetId, '2', '自由卫队提议应自动同步至 GM 夜刀草稿');

st = resolveNightAssassination(st, { targetId: 2 });
assert.equal(st.roundState.pendingEcclesPlayerId, 2);
const ecclesView = buildPlayerView(st, 2, reg, 'K7M4P9');
assert.equal(ecclesView.nightContext.canEcclesShock, true, '被刀的 Eccles 应在夜晚界面看到临死反击面板');
assert.equal(ecclesView.nightContext.ecclesAssassins.length, 2);

const ecclesAct = applyClientAction(st, 2, { type: 'SUBMIT_ECCLES_SHOCK', targetId: 8 });
assert.equal(ecclesAct.ok, true);
st = ecclesAct.state;
assert.equal(st.roundState.clientSubmissions.ecclesChoiceId, 8);

console.log('✅ All player protocol, zero-leakage & multi-client assertions passed!');
