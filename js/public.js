/**
 * 《哲人帝国 6767》玩家公共投屏页同步控制器（零剧透）
 */
import { PHASE_LABELS } from './engine.js?v=20261210v7';

const STORAGE_KEY = 'empire6767_public_snapshot';
const THEME_KEY = 'empire6767_theme';
const CHANNEL_NAME = 'empire6767_sync';

const els = {
  headline: document.getElementById('pub-headline'),
  round: document.getElementById('pub-round'),
  phase: document.getElementById('pub-phase'),
  platoScore: document.getElementById('pub-plato-score'),
  platoBar: document.getElementById('pub-plato-bar'),
  victory: document.getElementById('pub-victory'),
  dawnBox: document.getElementById('pub-dawn-box'),
  mission: document.getElementById('pub-mission'),
  decrees: document.getElementById('pub-decrees'),
  factionReveal: document.getElementById('pub-faction-reveal'),
  exploreRoll: document.getElementById('pub-explore-roll'),
  seats: document.getElementById('pub-seats'),
  timerDisplay: document.getElementById('pub-timer-display'),
  timerToggle: document.getElementById('pub-timer-toggle'),
  themeToggle: document.getElementById('pub-theme-toggle'),
  themeLabel: document.getElementById('pub-theme-label'),
};

function refreshIcons() {
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  if (els.themeToggle) {
    els.themeToggle.innerHTML = `<i data-lucide="${theme === 'empire-dark' ? 'sun' : 'moon'}" class="w-4 h-4"></i><span id="pub-theme-label">${theme === 'empire-dark' ? '浅色' : '深色'}</span>`;
  }
  refreshIcons();
}

const savedTheme = localStorage.getItem(THEME_KEY) || 'empire-dark';
applyTheme(savedTheme);

els.themeToggle?.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'empire-dark';
  const next = cur === 'empire-dark' ? 'empire-light' : 'empire-dark';
  localStorage.setItem(THEME_KEY, next);
  applyTheme(next);
});

function renderPublicSnapshot(snap) {
  if (!snap) return;

  els.headline.textContent = snap.headline || '中枢会议进行中';
  els.round.textContent = snap.round > 0 ? `第 ${snap.round} 轮` : '准备中';
  els.phase.textContent = PHASE_LABELS[snap.phase] || snap.phase;

  const pct = snap.platoTarget > 0 ? Math.min(100, Math.round((snap.platoProgress / snap.platoTarget) * 100)) : 0;
  els.platoScore.textContent = `${snap.platoProgress} / ${snap.platoTarget}`;
  els.platoBar.value = pct;

  if (snap.winner) {
    els.victory.classList.remove('hidden', 'alert-info', 'alert-error');
    els.victory.classList.add(snap.winner.camp === 'physicalists' ? 'alert-error' : 'alert-info');
    els.victory.innerHTML = `
      <i data-lucide="trophy" class="w-5 h-5 shrink-0"></i>
      <div>
        <div class="font-bold">阵营胜利：${snap.winner.campName}</div>
        <div class="text-xs opacity-80">${snap.winner.reason}</div>
      </div>`;
  } else {
    els.victory.classList.add('hidden');
  }

  els.dawnBox.textContent = snap.dawnReport || '暂无黎明播报';
  els.mission.textContent = snap.missionText || '本轮未触发公共任务';
  els.exploreRoll.textContent = snap.exploreResolved
    ? '已由 GM 独立检定'
    : snap.phase === 'EXPLORE'
      ? '独立检定中...'
      : '--';

  const decrees = [];
  if (snap.activeDecrees?.emergencyDecree) decrees.push('<span class="badge badge-warning badge-soft font-semibold">紧急法令：处决需过半数有效票</span>');
  if (snap.activeDecrees?.politicalAmnesty) decrees.push('<span class="badge badge-info badge-soft font-semibold">政治赦免：得票最高者免死（平票除外）</span>');
  if (snap.activeDecrees?.mediaBlackout) decrees.push('<span class="badge badge-error badge-soft font-semibold">新闻封锁：禁止交流本轮探索情报</span>');
  els.decrees.innerHTML = decrees.join('');

  if (snap.revealedFactionCounts) {
    els.factionReveal.classList.remove('hidden');
    const c = snap.revealedFactionCounts;
    els.factionReveal.innerHTML = `<strong>机密档案揭晓（当前存活派别人数）：</strong> 实体二元论 ${c.substance} 人 · 属性二元论 ${c.property} 人 · 自由卫队 ${c.physicalism} 人`;
  } else {
    els.factionReveal.classList.add('hidden');
  }

  els.seats.innerHTML = (snap.seats || [])
    .map(
      (s) => `
      <div class="rounded-xl border border-base-300 bg-base-200/70 p-3 transition-opacity ${s.alive ? '' : 'opacity-45 border-dashed'}">
        <div class="flex justify-between items-center gap-2">
          <strong class="text-sm font-semibold truncate">${s.seat}号 ${s.name}</strong>
          <span class="badge badge-sm ${s.alive ? 'badge-success badge-soft' : 'badge-ghost'}">${s.alive ? '存活' : '已淘汰'}</span>
        </div>
        ${s.revealed ? `<div class="text-xs text-primary font-medium mt-1.5">已公开：${s.revealedLabel}</div>` : '<div class="text-xs text-base-content/50 mt-1.5">身份保密</div>'}
      </div>`
    )
    .join('');

  refreshIcons();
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

refreshIcons();
