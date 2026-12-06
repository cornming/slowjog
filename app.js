'use strict';

/* ================================================================
 * 資料
 * ================================================================ */

// 預設動作名稱整理自 https://post.smzdm.com/p/aom9oder/
// （同類「10 分鐘內臟脂肪操」影片的共通版本：十個動作、每個一分鐘）。
// 尚未與萍姐原片逐一對照，使用者可在「修改動作」頁依影片調整。
const DEFAULT_MOVES = [
  { name: '踮腳扇肋', sec: 60 },
  { name: '撤步下拉', sec: 60 },
  { name: '抱頭抬腿', sec: 60 },
  { name: '穿掌畫圓', sec: 60 },
  { name: '旋轉乾坤', sec: 60 },
  { name: '左右開合', sec: 60 },
  { name: '側肘提膝', sec: 60 },
  { name: '左右扭跳', sec: 60 },
  { name: '馬步旋脊', sec: 60 },
  { name: '側展拉伸', sec: 60 },
];

const PREP_SEC = 5; // 開始前的準備倒數

const KEYS = {
  moves: 'slowjog.moves',
  records: 'slowjog.records',
  jog: 'slowjog.jogSettings',
  voice: 'slowjog.voice',
};

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 私密模式等情況忽略 */ }
  },
};

const getMoves = () => {
  const moves = store.get(KEYS.moves, null);
  return Array.isArray(moves) && moves.length ? moves : DEFAULT_MOVES;
};

/* ================================================================
 * 小工具
 * ================================================================ */

const $ = (id) => document.getElementById(id);

const fmt = (totalSec) => {
  const s = Math.max(0, Math.round(totalSec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

const fmtLong = (totalSec) => {
  const m = Math.round(totalSec / 60);
  if (m < 60) return `${m} 分鐘`;
  return `${Math.floor(m / 60)} 小時 ${m % 60} 分`;
};

/* ---------- 音效 ---------- */
let audioCtx = null;
const getAudio = () => {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
};

function beep(freq = 880, dur = 0.08, when = 0, vol = 0.5) {
  const ctx = getAudio();
  if (!ctx) return;
  const t = when || ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

const chime = () => {
  beep(660, 0.15);
  setTimeout(() => beep(880, 0.15), 160);
  setTimeout(() => beep(1320, 0.3), 320);
};

/* ---------- 語音 ---------- */
function say(text) {
  if (!$('vxVoice').checked || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-TW';
  speechSynthesis.speak(u);
}

/* ---------- 螢幕保持喚醒 ---------- */
let wakeLock = null;
let wantWake = false;
async function keepAwake(on) {
  wantWake = on;
  if (!('wakeLock' in navigator)) return;
  try {
    if (on && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { /* 省電模式等情況會失敗，忽略即可 */ }
}
document.addEventListener('visibilitychange', () => {
  if (wantWake && document.visibilityState === 'visible') keepAwake(true);
});

/* ---------- 紀錄 ---------- */
// 回傳是否有存下紀錄
function addRecord(mode, seconds, detail) {
  if (seconds < 10) return false; // 不到 10 秒視為誤觸，不記錄
  const records = store.get(KEYS.records, []);
  records.unshift({ mode, seconds: Math.round(seconds), detail, at: Date.now() });
  store.set(KEYS.records, records.slice(0, 500));
  return true;
}

/* ================================================================
 * 頁面切換
 * ================================================================ */

const TITLES = {
  home: '今天想做什麼運動？',
  jog: '超慢跑',
  viscera: '內臟脂肪操',
  vxRun: '內臟脂肪操',
  edit: '修改動作',
  history: '運動紀錄',
};

let current = 'home';

function go(view) {
  if (current === 'jog' && jog.running) jog.pause();
  if (current === 'vxRun' && view !== 'vxRun') vx.stop(false);

  document.querySelectorAll('.view').forEach((el) => { el.hidden = el.id !== `view-${view}`; });
  $('pageTitle').textContent = TITLES[view];
  $('backBtn').hidden = view === 'home';
  current = view;

  if (view === 'viscera') renderMoveList();
  if (view === 'edit') openEditor();
  if (view === 'history') renderHistory();
  if (view === 'vxRun') vx.start();
  window.scrollTo(0, 0);
}

document.addEventListener('click', (e) => {
  const target = e.target.closest('[data-go]');
  if (target) go(target.dataset.go);
});

$('backBtn').addEventListener('click', () => {
  if (current === 'vxRun' || current === 'edit') go('viscera');
  else go('home');
});

/* ================================================================
 * 超慢跑：節拍器 + 計時
 * ================================================================ */

const jog = {
  running: false,
  elapsedBefore: 0, // 暫停前累積的秒數
  startedAt: 0,     // 本段開始的 performance.now()
  beat: 0,
  nextBeatTime: 0,
  schedTimer: null,
  uiTimer: null,
  doneNotified: false,

  get bpm() { return Number($('bpmRange').value); },
  get targetSec() { return Number($('jogTarget').value) * 60; },
  elapsed() {
    return this.elapsedBefore + (this.running ? (performance.now() - this.startedAt) / 1000 : 0);
  },

  start() {
    const ctx = getAudio();
    this.running = true;
    this.startedAt = performance.now();
    this.nextBeatTime = ctx ? ctx.currentTime + 0.1 : 0;
    // 以 AudioContext 時間預先排程，節拍才不會因畫面卡頓而跑掉
    this.schedTimer = setInterval(() => this.schedule(), 25);
    this.uiTimer = setInterval(() => this.render(), 200);
    keepAwake(true);
    this.render();
  },

  schedule() {
    const ctx = getAudio();
    if (!ctx) return;
    while (this.nextBeatTime < ctx.currentTime + 0.12) {
      const accent = $('jogAccent').checked && this.beat % 2 === 0;
      beep(accent ? 1200 : 900, 0.04, this.nextBeatTime, accent ? 0.6 : 0.4);
      const delayMs = Math.max(0, (this.nextBeatTime - ctx.currentTime) * 1000);
      setTimeout(() => this.flash(accent), delayMs);
      this.nextBeatTime += 60 / this.bpm;
      this.beat += 1;
    }
  },

  flash(accent) {
    const dot = $('beatDot');
    dot.classList.add('on');
    dot.classList.toggle('accent', accent);
    setTimeout(() => dot.classList.remove('on'), 80);
  },

  pause() {
    this.elapsedBefore = this.elapsed();
    this.running = false;
    clearInterval(this.schedTimer);
    clearInterval(this.uiTimer);
    keepAwake(false);
    this.render();
  },

  finish() {
    if (this.running) this.pause();
    addRecord('jog', this.elapsedBefore, `步頻 ${this.bpm}`);
    this.elapsedBefore = 0;
    this.beat = 0;
    this.doneNotified = false;
    this.render();
    go('history');
  },

  render() {
    const t = this.elapsed();
    $('jogClock').textContent = fmt(t);
    const remain = this.targetSec - t;
    if (remain > 0) {
      $('jogRemain').textContent = `距離目標 ${fmt(remain)}`;
    } else {
      $('jogRemain').textContent = `🎉 已達成 ${this.targetSec / 60} 分鐘目標！可以繼續或結束`;
      if (!this.doneNotified && this.running) {
        this.doneNotified = true;
        chime();
      }
    }
    $('jogStart').textContent = this.running ? '暫停' : (t > 0 ? '繼續' : '開始');
    $('jogFinish').disabled = t <= 0;
  },
};

function setBpm(v) {
  const bpm = Math.min(220, Math.max(120, Math.round(v)));
  $('bpmRange').value = bpm;
  $('bpmValue').textContent = bpm;
  saveJogSettings();
}

function saveJogSettings() {
  store.set(KEYS.jog, {
    bpm: jog.bpm,
    target: Number($('jogTarget').value),
    accent: $('jogAccent').checked,
  });
}

(function initJog() {
  const s = store.get(KEYS.jog, null);
  if (s) {
    if (s.bpm) $('bpmRange').value = s.bpm;
    if (s.target) $('jogTarget').value = String(s.target);
    $('jogAccent').checked = !!s.accent;
  }
  $('bpmValue').textContent = $('bpmRange').value;
  jog.render();
})();

$('bpmRange').addEventListener('input', (e) => setBpm(e.target.value));
$('bpmMinus').addEventListener('click', () => setBpm(jog.bpm - 5));
$('bpmPlus').addEventListener('click', () => setBpm(jog.bpm + 5));
$('jogTarget').addEventListener('change', () => { jog.doneNotified = false; saveJogSettings(); jog.render(); });
$('jogAccent').addEventListener('change', saveJogSettings);
$('jogStart').addEventListener('click', () => (jog.running ? jog.pause() : jog.start()));
$('jogFinish').addEventListener('click', () => jog.finish());

/* ================================================================
 * 內臟脂肪操：依序倒數
 * ================================================================ */

function renderMoveList() {
  const moves = getMoves();
  const list = $('vxList');
  list.innerHTML = '';
  moves.forEach((m) => {
    const li = document.createElement('li');
    li.textContent = `${m.name} `;
    const sec = document.createElement('span');
    sec.className = 'sec';
    sec.textContent = `${m.sec} 秒`;
    li.appendChild(sec);
    list.appendChild(li);
  });
  $('vxCount').textContent = moves.length;
  $('vxTotal').textContent = fmt(moves.reduce((a, m) => a + m.sec, 0));
}

const vx = {
  moves: [],
  segments: [],     // [{name, start, end, isPrep}]
  total: 0,
  running: false,
  elapsedBefore: 0,
  startedAt: 0,
  timer: null,
  lastIndex: -1,
  lastCountdown: null,
  finished: false,
  activeSec: 0,     // 實際有在做動作的秒數（不含準備、暫停與跳過的時間）
  lastTickAt: 0,

  start() {
    getAudio();
    this.moves = getMoves();
    this.segments = [];
    let t = 0;
    this.segments.push({ name: '準備', start: 0, end: PREP_SEC, isPrep: true });
    t = PREP_SEC;
    this.moves.forEach((m) => {
      this.segments.push({ name: m.name, start: t, end: t + m.sec, isPrep: false });
      t += m.sec;
    });
    this.total = t;
    this.elapsedBefore = 0;
    this.lastIndex = -1;
    this.lastCountdown = null;
    this.finished = false;
    this.activeSec = 0;
    this.resume();
  },

  elapsed() {
    return this.elapsedBefore + (this.running ? (performance.now() - this.startedAt) / 1000 : 0);
  },

  resume() {
    this.running = true;
    this.startedAt = performance.now();
    this.lastTickAt = this.startedAt;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 100);
    keepAwake(true);
    this.tick();
  },

  pause() {
    this.accumulate();
    this.elapsedBefore = this.elapsed();
    this.running = false;
    clearInterval(this.timer);
    keepAwake(false);
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    this.tick();
  },

  // 把上次 tick 到現在的真實時間算進 activeSec（只算動作段，不算準備）
  accumulate() {
    const now = performance.now();
    if (this.running) {
      const seg = this.segments[this.indexAt(this.elapsed())];
      if (seg && !seg.isPrep) this.activeSec += (now - this.lastTickAt) / 1000;
    }
    this.lastTickAt = now;
  },

  jumpTo(sec) {
    this.accumulate();
    this.elapsedBefore = Math.min(this.total, Math.max(0, sec));
    this.startedAt = performance.now();
    this.lastTickAt = this.startedAt;
    this.lastCountdown = null;
    this.tick();
  },

  indexAt(t) {
    const i = this.segments.findIndex((s) => t < s.end);
    return i === -1 ? this.segments.length - 1 : i;
  },

  skip() {
    const i = this.indexAt(this.elapsed());
    this.jumpTo(this.segments[i].end);
  },

  prev() {
    const t = this.elapsed();
    let i = this.indexAt(t);
    // 動作開始 3 秒內按「上一個」就回到前一個動作，否則回到本動作開頭
    if (t - this.segments[i].start < 3 && i > 0) i -= 1;
    this.lastIndex = -1; // 讓語音重新唸一次
    this.jumpTo(this.segments[i].start);
  },

  // 結束：record=true 時寫入紀錄（只記實際做動作的秒數）
  stop(record) {
    let saved = false;
    this.accumulate();
    const t = this.elapsed();
    this.running = false;
    clearInterval(this.timer);
    keepAwake(false);
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    if (record) {
      const doneMoves = this.segments.filter((s) => !s.isPrep && t >= s.end).length;
      saved = addRecord('viscera', this.activeSec, `進行到第 ${doneMoves}/${this.moves.length} 個動作`);
    }
    return saved;
  },

  tick() {
    this.accumulate();
    const t = this.elapsed();

    if (t >= this.total) {
      if (!this.finished) {
        this.finished = true;
        chime();
        say('完成！做得好');
        const saved = this.stop(true);
        $('vxStep').textContent = '全部完成';
        $('vxMove').textContent = '🎉 完成！';
        $('vxClock').textContent = '00:00';
        $('vxBar').style.width = '100%';
        $('vxRemain').textContent = `實際運動 ${fmt(this.activeSec)}`;
        $('vxNext').textContent = saved ? '紀錄已儲存' : '時間太短，沒有存紀錄';
        $('vxPause').textContent = '查看紀錄';
        $('vxPrev').disabled = true;
        $('vxSkip').disabled = true;
        $('vxFinish').textContent = '再做一次';
      }
      return;
    }

    const i = this.indexAt(t);
    const seg = this.segments[i];
    const left = seg.end - t;
    const next = this.segments[i + 1];

    if (i !== this.lastIndex) {
      this.lastIndex = i;
      if (seg.isPrep) {
        say(`準備，第一個動作：${next ? next.name : ''}`);
      } else {
        beep(1000, 0.25);
        say(seg.name);
      }
    }

    // 每段最後 3 秒短嗶
    const whole = Math.ceil(left);
    if (this.running && whole <= 3 && whole >= 1 && whole !== this.lastCountdown) {
      this.lastCountdown = whole;
      beep(660, 0.08);
    }
    if (whole > 3) this.lastCountdown = null;

    const moveNo = seg.isPrep ? 0 : i;
    $('vxStep').textContent = seg.isPrep ? '準備' : `第 ${moveNo} / ${this.moves.length} 個`;
    $('vxMove').textContent = seg.isPrep ? (next ? next.name : '') : seg.name;
    $('vxClock').textContent = fmt(Math.ceil(left));
    $('vxBar').style.width = `${(t / this.total) * 100}%`;
    $('vxRemain').textContent = `全部剩餘 ${fmt(Math.ceil(this.total - t))}${this.running ? '' : '（已暫停）'}`;
    $('vxNext').textContent = seg.isPrep
      ? '準備好就開始囉'
      : `下一個：${next ? next.name : '完成 🎉'}`;
    $('vxPause').textContent = this.running ? '暫停' : '繼續';
    $('vxPrev').disabled = false;
    $('vxSkip').disabled = false;
    $('vxFinish').textContent = '結束並記錄';
  },
};

$('vxPause').addEventListener('click', () => {
  if (vx.finished) { go('history'); return; }
  if (vx.running) vx.pause(); else vx.resume();
});
$('vxSkip').addEventListener('click', () => vx.skip());
$('vxPrev').addEventListener('click', () => vx.prev());
$('vxFinish').addEventListener('click', () => {
  if (vx.finished) { vx.start(); return; }
  vx.stop(true);
  vx.finished = true; // 避免離開頁面時重複記錄
  go('history');
});

$('vxVoice').checked = store.get(KEYS.voice, true);
$('vxVoice').addEventListener('change', (e) => store.set(KEYS.voice, e.target.checked));

/* ---------- 修改動作 ---------- */
function openEditor() {
  $('editText').value = getMoves().map((m) => `${m.name},${m.sec}`).join('\n');
  $('editError').hidden = true;
}

function parseMoves(text) {
  const moves = [];
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const [n, line] of lines.entries()) {
    const parts = line.split(/[,，]/);
    const name = parts[0].trim();
    const secText = (parts[1] || '').trim();
    const sec = secText === '' ? 60 : Number(secText);
    if (!name) throw new Error(`第 ${n + 1} 行沒有動作名稱`);
    if (!Number.isInteger(sec) || sec < 5 || sec > 600) {
      throw new Error(`第 ${n + 1} 行的秒數要是 5～600 的整數`);
    }
    moves.push({ name, sec });
  }
  if (!moves.length) throw new Error('至少要有一個動作');
  return moves;
}

$('editSave').addEventListener('click', () => {
  try {
    store.set(KEYS.moves, parseMoves($('editText').value));
    go('viscera');
  } catch (err) {
    $('editError').textContent = err.message;
    $('editError').hidden = false;
  }
});

$('editReset').addEventListener('click', () => {
  if (!confirm('要還原成預設的 10 個動作嗎？')) return;
  localStorage.removeItem(KEYS.moves);
  openEditor();
});

/* ================================================================
 * 運動紀錄
 * ================================================================ */

const MODE_LABEL = { jog: '🏃 超慢跑', viscera: '🔥 內臟脂肪操' };

function renderHistory() {
  const records = store.get(KEYS.records, []);
  const list = $('histList');
  list.innerHTML = '';
  $('histEmpty').hidden = records.length > 0;

  const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
  const sum = (mode) => records
    .filter((r) => r.at >= weekAgo && r.mode === mode)
    .reduce((a, r) => a + r.seconds, 0);
  const days = new Set(records.filter((r) => r.at >= weekAgo).map((r) => new Date(r.at).toDateString())).size;

  $('histStats').innerHTML = '';
  [
    [fmtLong(sum('jog')), '近 7 天超慢跑'],
    [fmtLong(sum('viscera')), '近 7 天脂肪操'],
    [`${days} 天`, '近 7 天有運動'],
  ].forEach(([value, label]) => {
    const div = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = value;
    const span = document.createElement('span');
    span.textContent = label;
    div.append(strong, span);
    $('histStats').appendChild(div);
  });

  records.slice(0, 100).forEach((r) => {
    const li = document.createElement('li');
    const left = document.createElement('div');
    const title = document.createElement('div');
    title.textContent = MODE_LABEL[r.mode] || r.mode;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${new Date(r.at).toLocaleString('zh-TW', { dateStyle: 'short', timeStyle: 'short' })}・${r.detail || ''}`;
    left.append(title, meta);
    const right = document.createElement('strong');
    right.textContent = fmt(r.seconds);
    li.append(left, right);
    list.appendChild(li);
  });
}

$('histClear').addEventListener('click', () => {
  if (!confirm('確定要清除所有運動紀錄嗎？這個動作無法復原。')) return;
  store.set(KEYS.records, []);
  renderHistory();
});
