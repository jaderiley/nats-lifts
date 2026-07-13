/* ═══════════════════════ Nats Lifts ═══════════════════════
   Single-file app: hash router, localStorage-first storage,
   background sync to Supabase. Built with love by Jade. */

'use strict';

/* ── config ── */
const SB_URL = 'https://vvwcoixzelxabsoopfgi.supabase.co';
const SB_KEY = 'sb_publishable_medZIxUFr1VOZMti1HUybQ_u4aWIRfl';
const LS = { plan: 'nl_plan', logs: 'nl_logs', sessions: 'nl_sessions', pending: 'nl_pending', active: 'nl_active', synced: 'nl_last_sync' };

/* ── default plan (Monday is Nats' real list; Tue–Fri are sensible
      starters — everything is editable in the app) ── */
function defaultPlan() {
  const ex = (names) => names.map((n) => ({ id: slug(n), name: n }));
  return {
    updatedAt: new Date().toISOString(),
    days: [
      { id: 'mon', label: 'Monday', short: 'Mon', emoji: '🍑', focus: 'Glute Focus', minMin: 60, maxMin: 150,
        exercises: ex(['Hip Thrusts & KAS Glute Bridges', 'Glute Extensions', 'Hip Abduction ×3', 'Smith Machine RDL',
          'Smith Machine Elevated Reverse Lunges', 'Smith Machine Bulgarian Squats', 'Step Ups', 'Kick Backs', 'Leg Press']) },
      { id: 'tue', label: 'Tuesday', short: 'Tue', emoji: '💪', focus: 'Upper Body — Pull & Push', minMin: 60, maxMin: 90,
        exercises: ex(['Lat Pulldown', 'Seated Cable Row', 'Assisted Pull-Ups', 'Bicep Curls', 'Shoulder Press',
          'Chest Press', 'Lateral Raises', 'Tricep Pushdowns']) },
      { id: 'wed', label: 'Wednesday', short: 'Wed', emoji: '🦵', focus: 'Lower Body — Everything Legs', minMin: 60, maxMin: 120,
        exercises: ex(['Barbell Squats', 'Leg Press', 'Leg Extensions', 'Hamstring Curls', 'Hip Adduction',
          'Walking Lunges', 'Calf Raises']) },
      { id: 'thu', label: 'Thursday', short: 'Thu', emoji: '🔥', focus: 'Weighted Abs + Cardio', minMin: 45, maxMin: 75,
        exercises: ex(['Cable Crunches', 'Weighted Decline Sit-Ups', 'Russian Twists', 'Hanging Knee Raises',
          'Weighted Plank', 'StairMaster 20–30 min']) },
      { id: 'fri', label: 'Friday', short: 'Fri', emoji: '⚡', focus: 'Glutes / Legs', minMin: 60, maxMin: 120,
        exercises: ex(['Hip Thrusts', 'Sumo Squats', 'Romanian Deadlifts', 'Hip Abduction', 'Walking Lunges',
          'Glute Kickbacks', 'Hamstring Curls']) },
      { id: 'wknd', label: 'Saturday / Sunday', short: 'Sat/Sun', emoji: '✨', focus: 'Your Pick', minMin: 45, maxMin: 90,
        note: 'Whichever day works this weekend 💗 Tap Edit to set a focus and add exercises.',
        exercises: [] },
    ],
  };
}

/* ── tiny helpers ── */
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2));
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const fmtDateFull = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const fmtW = (w) => (Number(w) % 1 === 0 ? String(Number(w)) : String(Number(w))) + 'kg';
const parseW = (s) => parseFloat(String(s).replace(',', '.'));

function mondayOf(date) {
  const d = new Date(date); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/* ── local state ── */
const load = (k, fb) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? fb; } catch { return fb; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let PLAN = load(LS.plan, null);
let LOGS = load(LS.logs, []);
let SESSIONS = load(LS.sessions, []);
let PENDING = load(LS.pending, []);
let ACTIVE = load(LS.active, null); // {dayId, startedAt, done:[]}
let SYNC_STATE = navigator.onLine ? 'pending' : 'offline';

function persistAll() { save(LS.logs, LOGS); save(LS.sessions, SESSIONS); save(LS.pending, PENDING); if (PLAN) save(LS.plan, PLAN); }

/* ── data accessors ── */
const getDay = (id) => PLAN.days.find((d) => d.id === id);
const getEx = (dayId, exId) => { const d = getDay(dayId); return d && d.exercises.find((e) => e.id === exId); };
function logsFor(exId) {
  return LOGS.filter((l) => l.exercise_id === exId)
    .sort((a, b) => (b.logged_at + (b.created_at || '')).localeCompare(a.logged_at + (a.created_at || '')));
}
function bestLog(exId) {
  const ls = logsFor(exId); if (!ls.length) return null;
  return ls.reduce((m, l) => (Number(l.weight) > Number(m.weight) ? l : m), ls[0]);
}
function sessionsThisWeek() {
  const mon = mondayOf(new Date());
  return SESSIONS.filter((s) => new Date(s.completed_at) >= mon);
}
function dayDoneThisWeek(dayId) { return sessionsThisWeek().some((s) => s.day_id === dayId); }
function thisWeekSession(dayId) { return sessionsThisWeek().find((s) => s.day_id === dayId) || null; }
function weekStreak() {
  let streak = 0; const weekMs = 7 * 864e5; let mon = mondayOf(new Date());
  const hasWeek = (start) => SESSIONS.some((s) => { const t = new Date(s.completed_at); return t >= start && t < new Date(+start + weekMs); });
  if (hasWeek(mon)) streak++; // this week counts if started; if not, it doesn't break the streak yet
  for (let w = 1; w < 520; w++) {
    const start = new Date(+mon - w * weekMs);
    if (hasWeek(start)) streak++; else break;
  }
  return streak;
}
function lastLog(exId) { const ls = logsFor(exId); return ls.length ? ls[0] : null; }
function inThisMonth(iso) {
  const now = new Date(); const s = String(iso);
  return Number(s.slice(0, 4)) === now.getFullYear() && Number(s.slice(5, 7)) === now.getMonth() + 1;
}
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function monthlyRecap() {
  const now = new Date();
  const monthLogs = LOGS.filter((l) => inThisMonth(l.logged_at));
  const monthSessions = SESSIONS.filter((s) => inThisMonth(s.completed_at));
  const volume = Math.round(monthLogs.reduce((sum, l) => sum + (Number(l.weight) || 0), 0));
  // new PRs this month = entries that set a new all-time best for their exercise
  const sorted = LOGS.slice().sort((a, b) => (a.logged_at + (a.created_at || '')).localeCompare(b.logged_at + (b.created_at || '')));
  const bestSoFar = {}; let prs = 0;
  sorted.forEach((l) => {
    const w = Number(l.weight); const prev = bestSoFar[l.exercise_id];
    const isNewBest = (prev === undefined || w > prev) && w > 0;
    if (prev === undefined || w > prev) bestSoFar[l.exercise_id] = w;
    if (isNewBest && inThisMonth(l.logged_at)) prs++;
  });
  const dayCount = {};
  monthSessions.forEach((s) => { dayCount[s.day_id] = (dayCount[s.day_id] || 0) + 1; });
  let favDay = null, favN = 0;
  for (const id in dayCount) if (dayCount[id] > favN) { favN = dayCount[id]; favDay = id; }
  return { monthName: MONTH_NAMES[now.getMonth()], workouts: monthSessions.length, prs, volume, favDay,
    hasData: monthSessions.length > 0 || monthLogs.length > 0 };
}
function funComparison(kg) {
  const items = [[6000, 'elephant', '🐘'], [2300, 'rhino', '🦏'], [1500, 'hippo', '🦛'], [500, 'horse', '🐎'],
    [450, 'grand piano', '🎹'], [190, 'lion', '🦁'], [90, 'baby panda', '🐼'], [25, 'bulldog', '🐶'], [4, 'house cat', '🐱']];
  for (const [w, label, emoji] of items) {
    if (kg >= w) { const n = Math.round(kg / w); return `that's ~${n} ${label}${n > 1 ? 's' : ''} ${emoji}`; }
  }
  return kg > 0 ? 'every kg counts 💪' : '';
}
const HOME_MESSAGES = [
  'Proud of you, Nats 💗 — Jade', 'Every rep is future-you saying thank you 💪',
  'Strong is the goal — but you\'re already there ✨', 'Go get that pump 🍑',
  'Consistency is your superpower 🔥', 'You vs you. Beat yesterday 📈',
  'Small progress is still progress 💗', 'Show up for yourself today 🌸',
  'Jade believes in you — now go lift 😘', 'Discipline looks good on you ✨',
  'One more than last time 💪', 'Your glutes called — they\'re ready 🍑',
  'Make today count, gorgeous 💗', 'Progress over perfection, always 🌷',
];
function homeMessage() {
  const now = new Date();
  const dayOfYear = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
  return HOME_MESSAGES[dayOfYear % HOME_MESSAGES.length];
}
function bump(id, delta) {
  const el = document.getElementById(id); if (!el) return;
  let v = parseW(el.value); if (!Number.isFinite(v)) v = 0;
  v = Math.max(0, Math.round((v + delta) * 100) / 100);
  el.value = String(v); // no focus() — steppers exist to avoid the keyboard
}

/* ── mutations (always local-first, then queued for sync) ── */
function savePlan() {
  PLAN.updatedAt = new Date().toISOString();
  save(LS.plan, PLAN);
  PENDING = PENDING.filter((p) => p.t !== 'plan').concat([{ t: 'plan' }]);
  save(LS.pending, PENDING); flush();
}
function addLog(exId, weight, reps, dateISO) {
  const row = { id: uuid(), exercise_id: exId, logged_at: dateISO, weight, reps: reps || null, sets: null, note: null, created_at: new Date().toISOString() };
  const prevBest = bestLog(exId);
  LOGS.push(row);
  PENDING.push({ t: 'log', row });
  persistAll(); flush();
  return !prevBest || Number(weight) > Number(prevBest.weight); // is PR?
}
function deleteLog(id) {
  LOGS = LOGS.filter((l) => l.id !== id);
  PENDING = PENDING.filter((p) => !(p.t === 'log' && p.row.id === id)).concat([{ t: 'dellog', id }]);
  persistAll(); flush();
}
function addSession(dayId, done) {
  const row = { id: uuid(), day_id: dayId, completed_at: new Date().toISOString(), duration_min: null, exercises_done: done };
  SESSIONS.push(row);
  PENDING.push({ t: 'session', row });
  persistAll(); flush();
  return row;
}
function deleteSession(id) {
  SESSIONS = SESSIONS.filter((s) => s.id !== id);
  PENDING = PENDING.filter((p) => !(p.t === 'session' && p.row.id === id)).concat([{ t: 'delsession', id }]);
  persistAll(); flush();
}

/* ── sync engine (Supabase PostgREST, no SDK) ── */
async function sb(path, opts = {}) {
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  if (!res.ok) throw new Error(`sb ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

let flushing = false;
async function flush() {
  setSync(PENDING.length ? 'pending' : 'ok');
  if (flushing || !PENDING.length || !navigator.onLine) return;
  flushing = true;
  try {
    while (PENDING.length) {
      const op = PENDING[0];
      if (op.t === 'plan') {
        await sb('plan', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([{ id: 1, data: PLAN, updated_at: PLAN.updatedAt }]) });
      } else if (op.t === 'log') {
        await sb('logs', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([op.row]) });
      } else if (op.t === 'dellog') {
        await sb(`logs?id=eq.${op.id}`, { method: 'DELETE' });
      } else if (op.t === 'delsession') {
        await sb(`sessions?id=eq.${op.id}`, { method: 'DELETE' });
      } else if (op.t === 'session') {
        await sb('sessions', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([op.row]) });
      }
      // Remove THIS op by identity — not shift(). If a rapid savePlan() replaced the
      // plan marker while we were pushing, `op` is no longer in PENDING, so we leave the
      // newer marker for the loop to re-push (fixes a lost-update race on fast edits).
      const idx = PENDING.indexOf(op);
      if (idx >= 0) PENDING.splice(idx, 1);
      save(LS.pending, PENDING);
    }
    save(LS.synced, new Date().toISOString());
    setSync('ok');
  } catch {
    setSync(navigator.onLine ? 'pending' : 'offline');
  } finally { flushing = false; }
}

async function pull() {
  try {
    const [planRows, logRows, sesRows] = await Promise.all([
      sb('plan?id=eq.1&select=data,updated_at'),
      sb('logs?select=*'),
      sb('sessions?select=*'),
    ]);
    // plan: newest wins (unless a local change is still queued)
    const planQueued = PENDING.some((p) => p.t === 'plan');
    if (planRows && planRows.length && !planQueued) {
      const remote = planRows[0];
      if (!PLAN || (remote.updated_at || '') > (PLAN.updatedAt || '')) { PLAN = remote.data; save(LS.plan, PLAN); }
    }
    // logs/sessions: cloud is authoritative; keep local items ONLY if still pending
    // (unsynced adds) so a delete on one device propagates here instead of resurrecting.
    const delIds = new Set(PENDING.filter((p) => p.t === 'dellog' || p.t === 'delsession').map((p) => p.id));
    const pendingAddIds = new Set(PENDING.filter((p) => p.t === 'log' || p.t === 'session').map((p) => p.row.id));
    const merge = (local, remote) => {
      const map = new Map();
      (remote || []).forEach((r) => map.set(r.id, r));
      local.forEach((r) => { if (!map.has(r.id) && pendingAddIds.has(r.id)) map.set(r.id, r); });
      return [...map.values()].filter((r) => !delIds.has(r.id));
    };
    LOGS = merge(LOGS, logRows);
    SESSIONS = merge(SESSIONS, sesRows);
    persistAll();
    save(LS.synced, new Date().toISOString());
    setSync(PENDING.length ? 'pending' : 'ok');
  } catch {
    setSync(navigator.onLine ? 'pending' : 'offline');
  }
}

function setSync(state) {
  SYNC_STATE = state;
  const dot = $('.sync-dot');
  if (dot) dot.className = 'sync-dot' + (state === 'ok' ? '' : ' ' + state);
}

/* ── toast & confetti ── */
let toastTimer = null;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2400);
}
function confetti() {
  const cv = $('#confetti'); const ctx = cv.getContext('2d');
  cv.width = innerWidth; cv.height = innerHeight; cv.hidden = false;
  const colors = ['#ED5C86', '#FF8E6E', '#FFD166', '#4CB98F', '#9B8CFF'];
  const parts = Array.from({ length: 90 }, () => ({
    x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.4,
    vx: (Math.random() - 0.5) * 3, vy: 2.5 + Math.random() * 3.5,
    size: 5 + Math.random() * 6, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.25,
    color: colors[(Math.random() * colors.length) | 0],
  }));
  const t0 = Date.now();
  (function tick() {
    ctx.clearRect(0, 0, cv.width, cv.height);
    parts.forEach((p) => {
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color; ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
      ctx.restore();
    });
    if (Date.now() - t0 < 2000) requestAnimationFrame(tick);
    else { ctx.clearRect(0, 0, cv.width, cv.height); cv.hidden = true; }
  })();
}

/* ── shared UI bits ── */
function header() {
  return `<div class="top">
    <div class="brand">Nats <span class="heart">Lifts</span></div>
    <div class="top-actions">
      <span class="sync-dot${SYNC_STATE === 'ok' ? '' : ' ' + SYNC_STATE}" title="sync status"></span>
      <button class="icon-btn" onclick="location.hash='#settings'" aria-label="Settings">⚙️</button>
    </div>
  </div>`;
}
function backRow(title, sub, backHash, extraBtn = '') {
  return `<div class="back-row">
    <button class="back-btn" onclick="location.hash='${backHash}'" aria-label="Back">←</button>
    <div class="grow"><h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
    ${extraBtn}
  </div>`;
}
function lastBadge(exId) {
  const ls = logsFor(exId);
  if (!ls.length) return `<span class="last none">—</span>`;
  const [cur, prev] = ls;
  let arrow = '';
  if (prev) {
    const diff = Number(cur.weight) - Number(prev.weight);
    arrow = diff > 0 ? ' <span class="trend-up">↑</span>' : diff < 0 ? ' <span class="trend-down">↓</span>' : ' <span class="trend-same">→</span>';
  }
  return `<span class="last">${fmtW(cur.weight)}${arrow}</span>`;
}

/* ── view: home ── */
function viewHome() {
  const today = new Date();
  const jsDay = today.getDay(); // 0 Sun … 6 Sat
  const todayId = jsDay === 0 || jsDay === 6 ? 'wknd' : ['mon', 'tue', 'wed', 'thu', 'fri'][jsDay - 1];
  const doneCount = new Set(sessionsThisWeek().map((s) => s.day_id)).size;
  const streak = weekStreak();
  const dateStr = `${['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][jsDay]}, ${today.getDate()} ${MONTHS[today.getMonth()]}`;

  const cards = PLAN.days.map((d) => {
    const done = dayDoneThisWeek(d.id);
    const isToday = d.id === todayId;
    const nEx = d.exercises.length;
    const meta = `${d.minMin}–${d.maxMin} min · ${nEx} exercise${nEx === 1 ? '' : 's'}`;
    return `<button class="day-card${isToday ? ' today' : ''}" onclick="location.hash='#day/${d.id}'">
      ${isToday ? '<span class="today-chip">Today</span>' : ''}
      <span class="emoji">${d.emoji}</span>
      <span class="info">
        <span class="dayname">${esc(d.label)}</span>
        <span class="focus" style="display:block">${esc(d.focus)}</span>
        <span class="meta">${meta}</span>
      </span>
      ${done ? '<span class="done-tick">✅</span>' : ''}
      <span class="chev">›</span>
    </button>`;
  }).join('');

  const r = monthlyRecap();
  const favEmoji = r.favDay ? (getDay(r.favDay) || {}).emoji || '—' : '—';
  const favLabel = r.favDay ? (getDay(r.favDay) || {}).short || '' : 'none yet';
  const comparison = funComparison(r.volume);
  const recapCard = r.hasData ? `
  <div class="recap fade-in">
    <div class="recap-title">🗓️ ${r.monthName} so far</div>
    <div class="recap-stats">
      <div><b>${r.workouts}</b><span>workouts</span></div>
      <div><b>${r.prs}</b><span>new PRs 🏆</span></div>
      <div><b>${favEmoji}</b><span>fav day · ${esc(favLabel)}</span></div>
    </div>
    ${r.volume > 0 ? `<div class="recap-vol">🏋️ You've moved <b>${r.volume.toLocaleString()} kg</b> this month${comparison ? ` — ${comparison}` : ''}</div>` : ''}
  </div>` : '';

  return `${header()}
  <div class="hero fade-in">
    <div class="hi">Hey Nats 💗</div>
    <div class="date">${dateStr}</div>
    <div class="msg">${esc(homeMessage())}</div>
    <div class="stats">
      <div class="stat"><b>${SESSIONS.length}</b><span>workouts done</span></div>
      <div class="stat"><b>${streak}</b><span>week streak 🔥</span></div>
      <div class="stat"><b>${LOGS.length}</b><span>weights logged</span></div>
    </div>
    <div class="weekbar">
      <div class="lbl"><span>This week</span><span>${doneCount} / 6 days</span></div>
      <div class="bar"><i style="width:${Math.min(100, (doneCount / 6) * 100)}%"></i></div>
    </div>
  </div>
  ${recapCard}
  ${cards}`;
}

/* ── view: day ── */
function viewDay(dayId) {
  const d = getDay(dayId); if (!d) { location.hash = ''; return ''; }
  const meta = `${d.minMin}–${d.maxMin} min · ${d.exercises.length} exercises`;
  const rows = d.exercises.map((e, i) => `
    <button class="ex-row" onclick="location.hash='#ex/${d.id}/${e.id}'">
      <span class="num">${i + 1}</span>
      <span class="name">${esc(e.name)}</span>
      ${lastBadge(e.id)}
      <span class="chev">›</span>
    </button>`).join('');
  const doneSess = thisWeekSession(dayId);
  return `${backRow(`${d.emoji} ${esc(d.focus)}`, `${esc(d.label)} · ${meta}`, '#', `<button class="pill-btn" onclick="location.hash='#edit/${d.id}'">✏️ Edit</button>`)}
  ${doneSess ? `<div class="done-banner">✅ Done this week<button onclick="undoWorkout('${doneSess.id}')">Undo</button></div>` : ''}
  ${d.note ? `<div class="day-note">${esc(d.note)}</div>` : ''}
  ${d.exercises.length ? `<button class="start-btn" onclick="startSession('${d.id}')">Start workout 💪</button>${rows}` :
    `<div class="empty">No exercises here yet.<br>Tap <b>✏️ Edit</b> to add some!</div>`}`;
}
function undoWorkout(id) {
  if (!confirm('Remove this week\'s logged workout for this day?\n(your weight history stays saved)')) return;
  deleteSession(id); toast('Workout removed'); render();
}

/* ── session mode ── */
function startSession(dayId) {
  ACTIVE = { dayId, startedAt: Date.now(), done: [] };
  save(LS.active, ACTIVE);
  location.hash = `#session/${dayId}`;
}
function viewSession(dayId) {
  const d = getDay(dayId); if (!d) { location.hash = ''; return ''; }
  if (!ACTIVE || ACTIVE.dayId !== dayId) { ACTIVE = { dayId, startedAt: Date.now(), done: [] }; save(LS.active, ACTIVE); }
  const doneSet = new Set(ACTIVE.done);
  const rows = d.exercises.map((e, i) => {
    const isDone = doneSet.has(e.id);
    const last = lastLog(e.id);
    const cue = last ? `Last: <b>${fmtW(last.weight)}</b> — beat it 💪` : 'First time — set the bar ✨';
    const prefill = last ? Number(last.weight) : '';
    return `<div class="sess-item">
      <button class="ex-row${isDone ? ' done-ex' : ''}" onclick="toggleDone('${e.id}')">
        <span class="check">✓</span>
        <span class="name">${esc(e.name)}</span>
      </button>
      <div class="cue">${cue}</div>
      <div class="quicklog" id="ql-${e.id}" style="display:none">
        <button type="button" class="step" onclick="bump('qlw-${e.id}',-2.5)" aria-label="minus 2.5">−</button>
        <input type="text" inputmode="decimal" placeholder="kg" id="qlw-${e.id}" value="${prefill}">
        <button type="button" class="step" onclick="bump('qlw-${e.id}',2.5)" aria-label="plus 2.5">+</button>
        <button class="save" onclick="quickLog('${e.id}')">Log</button>
      </div>
      <div class="ql-toggle"><button onclick="toggleQuick('${e.id}')">⚖ log weight</button></div>
    </div>`;
  }).join('');
  const total = d.exercises.length;
  const done = ACTIVE.done.length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return `${backRow(`${d.emoji} ${esc(d.focus)}`, 'Workout in progress', `#day/${dayId}`)}
  <div class="session-bar">
    <div class="row1">
      <span class="count-big"><b>${done}</b> of <b>${total}</b> done</span>
      <span class="count-pct">${pct}%</span>
    </div>
    <div class="bar track big"><i id="sess-bar" style="width:${pct}%"></i></div>
    ${done === total && total > 0 ? '<div class="all-done">All done — smash that finish button 🎉</div>' : ''}
  </div>
  ${rows}
  <button class="finish-btn" onclick="finishSession()">Finish workout 🏁</button>`;
}

function toggleDone(exId) {
  if (!ACTIVE) return;
  const i = ACTIVE.done.indexOf(exId);
  if (i >= 0) ACTIVE.done.splice(i, 1); else ACTIVE.done.push(exId);
  save(LS.active, ACTIVE);
  render();
}
function toggleQuick(exId) {
  const el = $(`#ql-${CSS.escape(exId)}`);
  if (el) { el.style.display = el.style.display === 'none' ? 'flex' : 'none'; const w = $(`#qlw-${CSS.escape(exId)}`); if (el.style.display === 'flex' && w) w.focus(); }
}
function quickLog(exId) {
  const w = parseW($(`#qlw-${CSS.escape(exId)}`).value);
  if (!Number.isFinite(w) || w < 0) { toast('Pop in a weight first 😊'); return; }
  const isPR = addLog(exId, w, null, todayISO());
  if (isPR && w > 0) { confetti(); toast(`New PR — ${fmtW(w)}! 🎉`); } else toast(`Logged ${fmtW(w)} ✓`);
  if (ACTIVE && !ACTIVE.done.includes(exId)) { ACTIVE.done.push(exId); save(LS.active, ACTIVE); }
  render();
}
function finishSession() {
  if (!ACTIVE) { location.hash = ''; return; }
  const d = getDay(ACTIVE.dayId);
  const row = addSession(ACTIVE.dayId, ACTIVE.done.length);
  ACTIVE = null; localStorage.removeItem(LS.active);
  confetti();
  toast(`${d ? d.emoji + ' ' : ''}Crushed it — ${row.exercises_done} exercise${row.exercises_done === 1 ? '' : 's'} done!`);
  location.hash = '';
}

/* ── view: exercise ── */
function viewExercise(dayId, exId) {
  const d = getDay(dayId); const e = getEx(dayId, exId);
  if (!d || !e) { location.hash = dayId ? `#day/${dayId}` : ''; return ''; }
  const ls = logsFor(exId);
  const best = bestLog(exId);
  const last = ls.length ? ls[0] : null;
  const prefill = last ? Number(last.weight) : '';
  const hist = ls.map((l) => `
    <div class="hist-row">
      <span class="d">${fmtDate(l.logged_at)}</span>
      <span class="w">${fmtW(l.weight)}${l.reps ? ` <small>× ${l.reps}</small>` : ''}</span>
      ${best && l.id === best.id ? '<span class="pr-star">🏆</span>' : ''}
      <button class="del" onclick="delLog('${l.id}')" aria-label="Delete entry">✕</button>
    </div>`).join('');
  return `${backRow(esc(e.name), `${d.emoji} ${esc(d.label)}`, `#day/${dayId}`)}
  ${best ? `<div class="pr-card"><span class="trophy">🏆</span><div><b>${fmtW(best.weight)}${best.reps ? ` × ${best.reps}` : ''}</b><span>Personal best · ${fmtDateFull(best.logged_at)}</span></div></div>` : ''}
  <div class="card">
    <h3>Log today's lift</h3>
    <div class="log-form">
      <div class="field full"><label>Weight (kg) · 0 = bodyweight</label>
        <div class="stepper">
          <button type="button" class="step" onclick="bump('lw',-2.5)" aria-label="minus 2.5">−</button>
          <input type="text" inputmode="decimal" id="lw" placeholder="36" value="${prefill}">
          <button type="button" class="step" onclick="bump('lw',2.5)" aria-label="plus 2.5">+</button>
        </div>
      </div>
      <div class="field full"><label>Date</label><input type="date" id="ld" value="${todayISO()}"></div>
      <button class="log-save" onclick="fullLog('${d.id}','${e.id}')">Save lift ✨</button>
    </div>
    ${last ? `<div class="prefill-hint">Pre-filled with your last lift — tap ✨ to repeat, or nudge it up 📈</div>` : ''}
  </div>
  ${ls.length > 1 ? `<div class="card"><h3>Progress 📈</h3><div class="chart-wrap">${chartSVG(ls)}</div></div>` : ''}
  <div class="card">
    <h3>History</h3>
    ${hist || '<div class="empty">Nothing logged yet.<br>Your first entry starts the story 💗</div>'}
  </div>`;
}
function fullLog(dayId, exId) {
  const w = parseW($('#lw').value);
  const date = $('#ld').value || todayISO();
  if (!Number.isFinite(w) || w < 0) { toast('Pop in a weight first 😊'); return; }
  const isPR = addLog(exId, w, null, date);
  if (isPR && w > 0) { confetti(); toast(`New PR — ${fmtW(w)}! 🎉`); } else toast(`Logged ${fmtW(w)} ✓`);
  render();
}
function delLog(id) {
  if (!confirm('Delete this entry?')) return;
  deleteLog(id); toast('Entry deleted'); render();
}
function chartSVG(logsDesc) {
  const pts = logsDesc.slice(0, 14).reverse(); // oldest → newest, last 14
  const W = 320, H = 150, padL = 34, padR = 14, padT = 18, padB = 26;
  const ws = pts.map((p) => Number(p.weight));
  const min = Math.min(...ws), max = Math.max(...ws);
  const span = max - min || 1;
  const x = (i) => padL + (pts.length === 1 ? (W - padL - padR) / 2 : (i / (pts.length - 1)) * (W - padL - padR));
  const y = (w) => padT + (1 - (w - min) / span) * (H - padT - padB);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(Number(p.weight)).toFixed(1)}`).join(' ');
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${H - padB} L${x(0).toFixed(1)},${H - padB} Z`;
  const maxW = Math.max(...ws);
  const dots = pts.map((p, i) => {
    const isPR = Number(p.weight) === maxW;
    return `<circle cx="${x(i).toFixed(1)}" cy="${y(Number(p.weight)).toFixed(1)}" r="${isPR ? 5 : 3.5}" fill="${isPR ? '#FFD166' : '#ED5C86'}" stroke="#fff" stroke-width="1.5"/>`;
  }).join('');
  const firstLbl = `<text x="${x(0)}" y="${H - 8}" font-size="10" fill="#A08894" text-anchor="middle">${fmtDate(pts[0].logged_at)}</text>`;
  const lastLbl = pts.length > 1 ? `<text x="${x(pts.length - 1)}" y="${H - 8}" font-size="10" fill="#A08894" text-anchor="middle">${fmtDate(pts[pts.length - 1].logged_at)}</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ED5C86" stop-opacity="0.25"/><stop offset="100%" stop-color="#ED5C86" stop-opacity="0"/>
    </linearGradient></defs>
    <text x="4" y="${y(max) + 4}" font-size="10" fill="#A08894">${max}kg</text>
    <text x="4" y="${y(min) + 4}" font-size="10" fill="#A08894">${min}kg</text>
    <path d="${area}" fill="url(#ag)"/>
    <path d="${line}" fill="none" stroke="#ED5C86" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    ${dots}${firstLbl}${lastLbl}
  </svg>`;
}

/* ── exercise library (categorised) + day templates ── */
const LIBRARY = [
  { cat: '🍑 Glutes', items: ['Hip Thrusts', 'KAS Glute Bridges', 'Glute Bridges', 'Glute Extensions', 'Hip Abduction', 'Cable Kickbacks', 'Kick Backs', 'Sumo Squats', 'Bulgarian Split Squats', 'Step Ups', 'Romanian Deadlift'] },
  { cat: '🦵 Quads & Legs', items: ['Barbell Squats', 'Leg Press', 'Leg Extensions', 'Walking Lunges', 'Reverse Lunges', 'Goblet Squats', 'Hack Squats', 'Smith Machine Squats', 'Calf Raises'] },
  { cat: '🌙 Hamstrings', items: ['Hamstring Curls', 'Seated Leg Curls', 'Smith Machine RDL', 'Good Mornings', 'Stiff-Leg Deadlift'] },
  { cat: '🪶 Back', items: ['Lat Pulldown', 'Seated Cable Row', 'Assisted Pull-Ups', 'Bent-Over Row', 'Single-Arm Row', 'Face Pulls', 'Back Extensions'] },
  { cat: '💗 Chest', items: ['Chest Press', 'Incline Dumbbell Press', 'Push-Ups', 'Chest Fly', 'Cable Crossover'] },
  { cat: '🫧 Shoulders', items: ['Shoulder Press', 'Lateral Raises', 'Front Raises', 'Rear Delt Fly', 'Arnold Press', 'Upright Row'] },
  { cat: '💪 Arms', items: ['Bicep Curls', 'Hammer Curls', 'Cable Curls', 'Tricep Pushdowns', 'Overhead Tricep Extension', 'Dips'] },
  { cat: '🔥 Abs & Core', items: ['Cable Crunches', 'Weighted Decline Sit-Ups', 'Russian Twists', 'Hanging Knee Raises', 'Weighted Plank', 'Leg Raises', 'Bicycle Crunches'] },
  { cat: '🏃‍♀️ Cardio', items: ['StairMaster', 'Treadmill Incline Walk', 'Cycling', 'Rowing Machine', 'Elliptical'] },
];
const TEMPLATES = [
  { name: 'Glutes', emoji: '🍑', focus: 'Glute Focus', minMin: 60, maxMin: 120, ex: ['Hip Thrusts', 'Glute Extensions', 'Hip Abduction', 'Smith Machine RDL', 'Bulgarian Split Squats', 'Step Ups', 'Kick Backs'] },
  { name: 'Legs', emoji: '🦵', focus: 'Lower Body — Legs', minMin: 60, maxMin: 120, ex: ['Barbell Squats', 'Leg Press', 'Leg Extensions', 'Hamstring Curls', 'Walking Lunges', 'Calf Raises'] },
  { name: 'Upper Body', emoji: '💪', focus: 'Upper Body — Pull & Push', minMin: 50, maxMin: 90, ex: ['Lat Pulldown', 'Seated Cable Row', 'Shoulder Press', 'Chest Press', 'Bicep Curls', 'Tricep Pushdowns', 'Lateral Raises'] },
  { name: 'Abs & Cardio', emoji: '🔥', focus: 'Weighted Abs + Cardio', minMin: 40, maxMin: 70, ex: ['Cable Crunches', 'Weighted Decline Sit-Ups', 'Russian Twists', 'Hanging Knee Raises', 'Weighted Plank', 'StairMaster'] },
  { name: 'Rest / Pick', emoji: '✨', focus: 'Your Pick', minMin: 30, maxMin: 60, ex: [] },
];
function uniqExId(d, name) { let id = slug(name), n = 2; while (d.exercises.some((e) => e.id === id)) id = slug(name) + '-' + n++; return id; }
function applyTemplate(dayId, ti) {
  const t = TEMPLATES[ti], d = getDay(dayId); if (!t || !d) return;
  if (!confirm(`Swap ${d.label} to the "${t.name}" template?\nThis replaces its focus and exercises (your logged weight history stays safe).`)) return;
  d.focus = t.focus; d.emoji = t.emoji; d.minMin = t.minMin; d.maxMin = t.maxMin;
  const nd = { exercises: [] };
  t.ex.forEach((n) => nd.exercises.push({ id: uniqExId(nd, n), name: n }));
  d.exercises = nd.exercises;
  savePlan(); toast(`${t.emoji} Swapped to ${t.name}`); render();
}

/* ── view: exercise picker ── */
function viewPick(dayId) {
  const d = getDay(dayId); if (!d) { location.hash = ''; return ''; }
  const have = new Set(d.exercises.map((e) => e.name.toLowerCase()));
  const cats = LIBRARY.map((c, ci) => `
    <div class="pick-cat">
      <div class="pick-cat-title">${esc(c.cat)}</div>
      <div class="pick-grid">
        ${c.items.map((n, ii) => { const on = have.has(n.toLowerCase()); return `<button class="pick-pill${on ? ' on' : ''}" onclick="pickToggle('${dayId}',${ci},${ii})">${on ? '✓ ' : '＋ '}${esc(n)}</button>`; }).join('')}
      </div>
    </div>`).join('');
  return `${backRow('Add exercises', `${esc(d.label)} · ${d.exercises.length} picked`, `#edit/${dayId}`, `<button class="pill-btn" onclick="location.hash='#edit/${dayId}'">Done</button>`)}
  <div class="day-note">Tap to add ➕ or remove ✓. New ones land at the end — reorder them on the Edit screen.</div>
  ${cats}
  <div class="card"><h3>Add your own</h3>
    <div class="add-row"><input id="pick-custom" placeholder="Custom exercise name…" onkeydown="if(event.key==='Enter')pickCustom('${dayId}')"><button onclick="pickCustom('${dayId}')">Add</button></div>
  </div>`;
}
function pickToggle(dayId, ci, ii) {
  const name = LIBRARY[ci].items[ii]; const d = getDay(dayId); if (!d) return;
  const idx = d.exercises.findIndex((e) => e.name.toLowerCase() === name.toLowerCase());
  if (idx >= 0) d.exercises.splice(idx, 1);
  else d.exercises.push({ id: uniqExId(d, name), name });
  savePlan(); render();
}
function pickCustom(dayId) {
  const d = getDay(dayId); const inp = $('#pick-custom'); const name = (inp.value || '').trim(); if (!name) return;
  if (!d.exercises.some((e) => e.name.toLowerCase() === name.toLowerCase())) d.exercises.push({ id: uniqExId(d, name), name });
  savePlan(); render();
  const again = $('#pick-custom'); if (again) again.focus();
}

/* ── PIN lock (casual privacy gate — not real security; PIN lives in client code) ── */
let LOCKED = sessionStorage.getItem('nl_unlocked') !== '1';
let pinEntry = '', pinErr = '';
function renderLock() {
  const dots = [0, 1, 2, 3].map((i) => `<span class="pin-dot${i < pinEntry.length ? ' filled' : ''}"></span>`).join('');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫']
    .map((k) => k === '' ? '<span class="pin-key ghost"></span>' : `<button class="pin-key" onclick="pinPress('${k}')">${k}</button>`).join('');
  return `<div class="lock">
    <div class="lock-heart">💪💗</div>
    <div class="lock-title">Nats <span class="heart">Lifts</span></div>
    <div class="lock-sub${pinErr ? ' err' : ''}">${pinErr || 'Enter your PIN'}</div>
    <div class="pin-dots">${dots}</div>
    <div class="pin-pad">${keys}</div>
  </div>`;
}
function pinPress(k) {
  pinErr = '';
  if (k === '⌫') pinEntry = pinEntry.slice(0, -1);
  else if (pinEntry.length < 4) pinEntry += k;
  if (pinEntry.length === 4) {
    if (pinEntry === '7247') { LOCKED = false; sessionStorage.setItem('nl_unlocked', '1'); pinEntry = ''; }
    else { pinErr = 'Wrong PIN — try again'; pinEntry = ''; if (navigator.vibrate) navigator.vibrate(200); }
  }
  render();
}

/* ── view: edit day ── */
function viewEdit(dayId) {
  const d = getDay(dayId); if (!d) { location.hash = ''; return ''; }
  const rows = d.exercises.map((e, i) => `
    <div class="edit-ex-row">
      <input class="edit-ex-name" value="${esc(e.name)}" onchange="renameEx('${d.id}',${i},this.value)" aria-label="Exercise name">
      <button class="mini-btn" onclick="moveEx('${d.id}',${i},-1)" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button class="mini-btn" onclick="moveEx('${d.id}',${i},1)" ${i === d.exercises.length - 1 ? 'disabled' : ''}>↓</button>
      <button class="mini-btn danger" onclick="removeEx('${d.id}',${i})">✕</button>
    </div>`).join('');
  return `${backRow(`✏️ Edit ${esc(d.label)}`, 'Changes save automatically', `#day/${dayId}`)}
  <div class="card">
    <div class="edit-field"><label>Focus (what's this day about?)</label>
      <input id="ef-focus" value="${esc(d.focus)}" onchange="editMeta('${d.id}')"></div>
    <div class="edit-mins">
      <div class="edit-field" style="flex:1"><label>Min minutes</label>
        <input id="ef-min" type="number" inputmode="numeric" value="${d.minMin}" onchange="editMeta('${d.id}')"></div>
      <div class="edit-field" style="flex:1"><label>Max minutes</label>
        <input id="ef-max" type="number" inputmode="numeric" value="${d.maxMin}" onchange="editMeta('${d.id}')"></div>
    </div>
  </div>
  <div class="card">
    <h3>🔄 Swap to a template</h3>
    <div class="hint-line">Instantly fill this day with a ready-made workout.</div>
    <div class="tmpl-row">${TEMPLATES.map((t, i) => `<button class="tmpl-chip" onclick="applyTemplate('${d.id}',${i})">${t.emoji} ${esc(t.name)}</button>`).join('')}</div>
  </div>
  <h3 style="font-size:15px;font-weight:800;margin:4px 2px 10px">Exercises (in order)</h3>
  ${rows || '<div class="empty">No exercises yet — add some from the library 👇</div>'}
  <button class="lib-btn" onclick="location.hash='#pick/${d.id}'">＋ Add exercises from library</button>
  <div class="add-row">
    <input id="ef-new" placeholder="…or type a custom one" onkeydown="if(event.key==='Enter')addEx('${d.id}')">
    <button onclick="addEx('${d.id}')">Add</button>
  </div>`;
}
function editMeta(dayId) {
  const d = getDay(dayId); if (!d) return;
  const focus = $('#ef-focus').value.trim();
  if (focus) d.focus = focus;
  d.minMin = Math.max(0, parseInt($('#ef-min').value, 10) || d.minMin);
  d.maxMin = Math.max(d.minMin, parseInt($('#ef-max').value, 10) || d.maxMin);
  savePlan(); toast('Saved ✓');
}
function addEx(dayId) {
  const d = getDay(dayId); const inp = $('#ef-new');
  const name = inp.value.trim(); if (!name) return;
  let id = slug(name); let n = 2;
  while (d.exercises.some((e) => e.id === id)) id = slug(name) + '-' + n++;
  d.exercises.push({ id, name });
  savePlan(); render();
  const again = $('#ef-new'); if (again) again.focus();
}
function renameEx(dayId, i, val) {
  const d = getDay(dayId); if (!d || !d.exercises[i]) return;
  const name = (val || '').trim();
  if (!name) { render(); return; } // empty -> revert to previous
  d.exercises[i].name = name; // keep the id so logged history stays linked
  savePlan(); toast('Saved ✓');
}
function removeEx(dayId, i) {
  const d = getDay(dayId);
  if (!confirm(`Remove "${d.exercises[i].name}" from ${d.label}? (its logged history stays saved)`)) return;
  d.exercises.splice(i, 1); savePlan(); render();
}
function moveEx(dayId, i, dir) {
  const d = getDay(dayId); const j = i + dir;
  if (j < 0 || j >= d.exercises.length) return;
  [d.exercises[i], d.exercises[j]] = [d.exercises[j], d.exercises[i]];
  savePlan(); render();
}

/* ── view: settings ── */
function viewSettings() {
  const last = load(LS.synced, null);
  return `${backRow('Settings', '', '#')}
  <div class="card">
    <div class="set-row"><div>Cloud sync<div class="hint">${SYNC_STATE === 'ok' ? 'All backed up ✓' : SYNC_STATE === 'pending' ? 'Saving to cloud…' : 'Offline — saved on this phone, will sync later'}${last ? ` · last sync ${fmtDate(last.slice(0, 10))}` : ''}</div></div>
      <span class="sync-dot${SYNC_STATE === 'ok' ? '' : ' ' + SYNC_STATE}"></span></div>
    <div class="set-row"><div>Download my data<div class="hint">Saves a backup file of everything</div></div>
      <button class="pill-btn" onclick="exportData()">Download</button></div>
    <div class="set-row"><div>Add to Home Screen<div class="hint">Share button → "Add to Home Screen" makes this a real app 📱</div></div></div>
  </div>
  <div class="love">Made with 💗 for Nats, by Jade</div>`;
}
function exportData() {
  const blob = new Blob([JSON.stringify({ plan: PLAN, logs: LOGS, sessions: SESSIONS }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `nats-lifts-backup-${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ── router ── */
let lastRenderKey = null;
function render() {
  const app = $('#app');
  if (LOCKED) { app.innerHTML = renderLock(); lastRenderKey = '__lock'; return; }
  const h = location.hash.replace(/^#\/?/, '');
  const [route, a, b] = h.split('/');
  let html = '';
  if (route === 'day') html = viewDay(a);
  else if (route === 'session') html = viewSession(a);
  else if (route === 'ex') html = viewExercise(a, b);
  else if (route === 'edit') html = viewEdit(a);
  else if (route === 'pick') html = viewPick(a);
  else if (route === 'settings') html = viewSettings();
  else html = viewHome();
  if (html) {
    app.innerHTML = `<div class="fade-in">${html}</div>`;
    if (location.hash !== lastRenderKey) window.scrollTo(0, 0); // keep scroll on same-view re-renders (picker/session toggles)
    lastRenderKey = location.hash;
  }
}

/* expose handlers used in inline HTML */
Object.assign(window, { startSession, toggleDone, toggleQuick, quickLog, finishSession, fullLog, delLog, editMeta, addEx, renameEx, removeEx, moveEx, exportData, bump, applyTemplate, pickToggle, pickCustom, pinPress, undoWorkout });

/* ── boot ── */
(async function boot() {
  if (!PLAN) { PLAN = defaultPlan(); save(LS.plan, PLAN); PENDING.push({ t: 'plan' }); save(LS.pending, PENDING); }
  // resume an unfinished workout if one was left open
  if (ACTIVE && !location.hash.startsWith('#session/')) {
    if (Date.now() - ACTIVE.startedAt < 6 * 3600e3) location.hash = `#session/${ACTIVE.dayId}`;
    else { ACTIVE = null; localStorage.removeItem(LS.active); }
  }
  render();
  window.addEventListener('hashchange', render);
  window.addEventListener('online', () => { setSync('pending'); flush(); });
  window.addEventListener('offline', () => setSync('offline'));
  await pull();
  render();
  flush();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
