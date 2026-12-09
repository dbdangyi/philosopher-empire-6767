/**
 * 《哲人帝国 6767》玩家公共投屏页同步控制器（零剧透）
 */
import { PHASE_LABELS } from './engine.js';

const STORAGE_KEY = 'empire6767_public_snapshot';
const CHANNEL_NAME = 'empire6767_sync';

const els = {
  headline: document.getElementById('pub-headline'),
  round: document.getElementById('pub-round'),
  phase: document.getElementById('pub-phase'),
  platoScore: document.getElementById('pub-plato-score'),
  platoBar: document.getElementById('pub-plato-bar'),
  victory: document.getElementById('pub-victory'),
  dawnBox: document.getElementById('pub-dawn-box'),
  event: document.getElementById('pub-event'),
  mission: document.getElementById('pub-mission'),
  decrees: document.getElementById('pub-decrees'),
  factionReveal: document.getElementById('pub-faction-reveal'),
  exploreRoll: document.getElementById('pub-explore-roll'),
  seats: document.getElementById('pub-seats'),
  timerDisplay: document.getElementById('pub-timer-display'),
  timerToggle: document.getElementById('pub-timer-toggle'),
};

function renderPublicSnapshot(snap) {
  if (!snap) return;

  els.headline.textContent = snap.headline || '中枢会议进行中';
  els.round.textContent = snap.round > 0 ? `第 ${snap.round} 轮` : '准备中';
  els.phase.textContent = PHASE_LABELS[snap.phase] || snap.phase;

  const pct = snap.platoTarget > 0 ? Math.min(100, Math.round((snap.platoProgress / snap.platoTarget) * 100)) : 0;
  els.platoScore.textContent = `${snap.platoProgress} / ${snap.platoTarget}`;
  els.platoBar.style.width = `${pct}%`;

  if (snap.winner) {
    els.victory.classList.remove('hidden');
    els.victory.classList.toggle('phys-win', snap.winner.camp === 'physicalists');
    els.victory.innerHTML = `<div><strong>🏆 阵营胜利：${snap.winner.campName}</strong><div class="muted">${snap.winner.reason}</div></div>`;
  } else {
    els.victory.classList.add('hidden');
  }

  els.dawnBox.textContent = snap.dawnReport || '暂无黎明播报';
  els.event.textContent = snap.eventText || '无随机事件';
  els.mission.textContent = snap.missionText || '本轮未触发公共任务';
  els.exploreRoll.textContent = snap.exploreRoll ?? '--';

  const decrees = [];
  if (snap.activeDecrees?.emergencyDecree) decrees.push('<span class="tag tag-gold">⚖️ 紧急法令生效：处决需过半数有效票</span>');
  if (snap.activeDecrees?.politicalAmnesty) decrees.push('<span class="tag tag-gold">🕊️ 政治赦免生效：得票最高者免死（平票除外）</span>');
  if (snap.activeDecrees?.mediaBlackout) decrees.push('<span class="tag badge-physicalism">🔇 新闻封锁生效：禁止交流本轮探索情报</span>');
  els.decrees.innerHTML = decrees.join('');

  if (snap.revealedFactionCounts) {
    els.factionReveal.classList.remove('hidden');
    const c = snap.revealedFactionCounts;
    els.factionReveal.innerHTML = `<strong>📜 机密档案揭晓（当前存活派别人数）：</strong> 实体二元论 ${c.substance} 人 · 属性二元论 ${c.property} 人 · 自由卫队 ${c.physicalism} 人`;
  } else {
    els.factionReveal.classList.add('hidden');
  }

  els.seats.innerHTML = (snap.seats || [])
    .map(
      (s) => `
      <div class="pub-seat-card ${s.alive ? '' : 'dead'}">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${s.seat}号 ${s.name}</strong>
          <span class="tag ${s.alive ? 'tag-gold' : ''}">${s.alive ? '存活' : '已淘汰'}</span>
        </div>
        ${s.revealed ? `<div class="muted" style="margin-top:0.25rem;">已公开身份：${s.revealedLabel}</div>` : '<div class="muted" style="margin-top:0.25rem;">身份保密</div>'}
      </div>`
    )
    .join('');
}

// 议会发言倒计时器
let timerSeconds = 300;
let timerRunning = false;
let timerHandle = null;

function formatTime(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function playBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 660;
    osc.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // 忽略音频限制
  }
}

els.timerToggle.addEventListener('click', () => {
  if (timerRunning) {
    clearInterval(timerHandle);
    timerRunning = false;
    els.timerToggle.textContent = '▶ 继续';
  } else {
    timerRunning = true;
    els.timerToggle.textContent = '⏸ 暂停';
    timerHandle = setInterval(() => {
      if (timerSeconds > 0) {
        timerSeconds -= 1;
        els.timerDisplay.textContent = formatTime(timerSeconds);
      } else {
        clearInterval(timerHandle);
        timerRunning = false;
        els.timerToggle.textContent = '▶ 开始';
        playBeep();
      }
    }, 1000);
  }
});

document.querySelectorAll('[data-set-timer]').forEach((btn) => {
  btn.addEventListener('click', () => {
    clearInterval(timerHandle);
    timerRunning = false;
    timerSeconds = Number(btn.dataset.setTimer) || 300;
    els.timerDisplay.textContent = formatTime(timerSeconds);
    els.timerToggle.textContent = '▶ 开始';
  });
});

// 监听同步频道
if ('BroadcastChannel' in window) {
  const bc = new BroadcastChannel(CHANNEL_NAME);
  bc.onmessage = (ev) => renderPublicSnapshot(ev.data);
}

window.addEventListener('storage', (ev) => {
  if (ev.key === STORAGE_KEY && ev.newValue) {
    try {
      renderPublicSnapshot(JSON.parse(ev.newValue));
    } catch {
      // ignore
    }
  }
});

try {
  const initial = localStorage.getItem(STORAGE_KEY);
  if (initial) renderPublicSnapshot(JSON.parse(initial));
} catch {
  // ignore
}
