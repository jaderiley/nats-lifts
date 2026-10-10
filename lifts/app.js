/* ═══════════════════════ Nats Lifts ═══════════════════════
   Single-file app: hash router, localStorage-first storage,
   background sync to Supabase. Built with love by Jade. */

'use strict';

/* ── config ── */
const SB_URL = 'https://vvwcoixzelxabsoopfgi.supabase.co';
const SB_KEY = 'sb_publishable_medZIxUFr1VOZMti1HUybQ_u4aWIRfl';
const LS = { plan: 'nl_plan', logs: 'nl_logs', sessions: 'nl_sessions', pending: 'nl_pending', active: 'nl_active', synced: 'nl_last_sync', failed: 'nl_failed' };

/* ── default plan (Monday is Nats' real list; Tue–Fri are sensible
      starters — everything is editable in the app) ── */
const EPOCH = '1970-01-01T00:00:00.000Z'; // a freshly-seeded default must LOSE to any real remote plan
function defaultPlan() {
  const ex = (names) => names.map((n) => ({ id: slug(n), name: n }));
  return {
    updatedAt: EPOCH,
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
      { id: 'sat', label: 'Saturday', short: 'Sat', emoji: '✨', focus: 'Your Pick', minMin: 45, maxMin: 90,
        note: 'Set a focus and add exercises 💗', exercises: [] },
      { id: 'sun', label: 'Sunday', short: 'Sun', emoji: '🌿', focus: 'Rest / Your Pick', minMin: 45, maxMin: 90,
        note: 'Rest day, or a bonus session — your call 💗', exercises: [] },
    ],
    templates: [], // Nats' own saved templates (built-ins live in TEMPLATES)
  };
}

/* Which curated emojis show in the day emoji picker */
const DAY_EMOJIS = ['🍑', '🦵', '💪', '🔥', '⚡', '✨', '🏋️', '🏃‍♀️', '🌸', '🌿', '💗', '🫀', '🥇', '🌙', '☀️', '💎', '🧘‍♀️', '🦶'];

/* Cardio / non-weight exercises are logged as time + steps → pace (steps/min). */
function looksCardio(name) { return /stair|treadmill|elliptical|cycl|spin bike|rowing machine|stepper|jog|\brun\b/i.test(String(name)); }
const isCardioEx = (e) => e && e.kind === 'cardio';
function cardioOf(l) {
  try { const o = JSON.parse(l.note); if (o && (o.min != null || o.steps != null)) { const min = Number(o.min) || 0, steps = Number(o.steps) || 0; return { min, steps, pace: min ? steps / min : 0 }; } } catch { }
  return null;
}
const fmtPace = (p) => Math.round(p) + ' spm';
const fmtDur = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`);

/* ── tiny helpers ── */
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2));
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const fmtDateFull = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const fmtW = (w) => (Number(w) === 0 ? 'BW' : String(Number(w)) + 'kg'); // 0 = bodyweight / empty bar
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
let FAILED = load(LS.failed, []); // ops the cloud permanently rejected — quarantined, never lost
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
// cardio logs carry {min,steps} in note; "best" = fastest pace (steps/min)
function cardioLogs(exId) { return logsFor(exId).map((l) => ({ l, c: cardioOf(l) })).filter((x) => x.c); }
function bestCardio(exId) {
  const cs = cardioLogs(exId); if (!cs.length) return null;
  return cs.reduce((m, x) => (x.c.pace > m.c.pace ? x : m), cs[0]);
}
// One pass over LOGS → best weight and best cardio pace per exercise id.
// Shared by lifting power + the personal-bests shelf so neither re-scans per exercise.
function bestByExercise() {
  const wbest = {}, cbest = {};
  for (const l of LOGS) {
    const c = cardioOf(l);
    if (c) { const cur = cbest[l.exercise_id]; if (!cur || c.pace > cur.pace) cbest[l.exercise_id] = { pace: c.pace, date: l.logged_at }; }
    else { const w = Number(l.weight) || 0; const cur = wbest[l.exercise_id]; if (!cur || w > cur.w) wbest[l.exercise_id] = { w, date: l.logged_at }; }
  }
  return { wbest, cbest };
}
// "Lifting power" — her combined strength: the heaviest she's hit on each lift, added up.
// Deduped by id (a lift on two days isn't double-counted); bodyweight (0) adds nothing.
function liftingPower(best) {
  best = best || bestByExercise();
  return Math.round(Object.values(best.wbest).reduce((s, x) => s + x.w, 0));
}
// Lifting power over time, one cumulative point per day she logged (bests are
// monotonic, so the line only rises) — feeds the sparkline under the power card.
function powerSeries() {
  const wl = LOGS.filter((l) => cardioOf(l) === null).slice()
    .sort((a, b) => (a.logged_at + (a.created_at || '')).localeCompare(b.logged_at + (b.created_at || '')));
  const best = {}, out = []; let lastDate = null, total = 0; // running total, adjusted by delta
  for (const l of wl) {
    const w = Number(l.weight) || 0; const prev = best[l.exercise_id];
    if (prev === undefined) { best[l.exercise_id] = w; total += w; }
    else if (w > prev) { best[l.exercise_id] = w; total += w - prev; }
    const date = String(l.logged_at).slice(0, 10);
    if (date === lastDate) out[out.length - 1].total = total; else { out.push({ date, total }); lastDate = date; }
  }
  return out;
}
// Her current best on every lift she trains, newest-achieved first (the "trophy shelf").
function personalBests() {
  const { wbest, cbest } = bestByExercise();
  const seen = new Set(), out = [];
  for (const d of PLAN.days) for (const e of d.exercises) {
    if (seen.has(e.id)) continue; seen.add(e.id);
    if (isCardioEx(e)) { const b = cbest[e.id]; if (b) out.push({ id: e.id, dayId: d.id, name: e.name, cardio: true, disp: fmtPace(b.pace), date: b.date }); }
    else { const b = wbest[e.id]; if (b && b.w > 0) out.push({ id: e.id, dayId: d.id, name: e.name, cardio: false, disp: fmtW(b.w), date: b.date }); }
  }
  out.sort((a, b) => ('' + b.date).localeCompare('' + a.date));
  return out;
}
// Most recent completed session for a day (for the "last trained" hint on day cards).
function lastSessionFor(dayId) {
  let best = null;
  for (const s of SESSIONS) if (s.day_id === dayId && (!best || s.completed_at > best.completed_at)) best = s;
  return best;
}
function agoLabel(iso) {
  const t = new Date(iso), n = new Date();
  const days = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  if (days < 14) return 'last week';
  return `${Math.floor(days / 7)}w ago`;
}
function sparkline(vals) {
  const W = 300, H = 46, pad = 5;
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const x = (i) => pad + (vals.length === 1 ? (W - 2 * pad) / 2 : (i / (vals.length - 1)) * (W - 2 * pad));
  const y = (v) => pad + (1 - (v - min) / span) * (H - 2 * pad);
  const line = vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(vals.length - 1).toFixed(1)},${H} L${x(0).toFixed(1)},${H} Z`;
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ED5C86" stop-opacity="0.28"/><stop offset="100%" stop-color="#ED5C86" stop-opacity="0"/></linearGradient></defs>
    <path d="${area}" fill="url(#sg)"/>
    <path d="${line}" fill="none" stroke="#ED5C86" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${x(vals.length - 1).toFixed(1)}" cy="${y(vals[vals.length - 1]).toFixed(1)}" r="3.5" fill="#ED5C86" stroke="#fff" stroke-width="1.5"/>
  </svg>`;
}
function sessionsThisWeek() {
  const mon = mondayOf(new Date());
  return SESSIONS.filter((s) => new Date(s.completed_at) >= mon);
}
function dayDoneThisWeek(dayId) { return sessionsThisWeek().some((s) => s.day_id === dayId); }
function thisWeekSession(dayId) { return sessionsThisWeek().find((s) => s.day_id === dayId) || null; }
function weekStreak() {
  const weekMs = 7 * 864e5, mon = mondayOf(new Date());
  const key = (d) => +mondayOf(d); // DST-safe week bucket (Monday 00:00)
  const weeks = new Set(SESSIONS.map((s) => key(new Date(s.completed_at)))); // one pass
  let streak = weeks.has(key(mon)) ? 1 : 0; // this week counts if started; a miss doesn't break it yet
  for (let w = 1; w < 520; w++) { if (weeks.has(key(new Date(+mon - w * weekMs)))) streak++; else break; }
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
function addCardioLog(exId, minutes, steps, dateISO) {
  const row = { id: uuid(), exercise_id: exId, logged_at: dateISO, weight: null, reps: null, sets: null, note: JSON.stringify({ min: minutes, steps }), created_at: new Date().toISOString() };
  const prevBest = bestCardio(exId);
  LOGS.push(row);
  PENDING.push({ t: 'log', row });
  persistAll(); flush();
  const pace = minutes ? steps / minutes : 0;
  return !prevBest || pace > prevBest.c.pace; // faster pace = PR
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
/* Device key (2026-10-10). The publishable key above is public, so on its own it
   opens nothing: every table's RLS policy calls public.nats_ok(), which checks the
   x-nats-key header against a hash held in the database. The key itself lives only
   in this device's localStorage (entered once on the lock screen), never in code.
   Shared with /study/ (same origin, same storage key). */
const DK_LS = 'nats_device_key';
let DEVICE_KEY = (() => { try { return localStorage.getItem(DK_LS) || ''; } catch { return ''; } })();

async function sb(path, opts = {}) {
  // No key yet: behave like "offline" (status 0 = transient) so nothing queued is
  // quarantined or dropped; it all goes up once the key is entered.
  if (!DEVICE_KEY) { const e = new Error('sb no device key'); e.status = 0; throw e; }
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'x-nats-key': DEVICE_KEY, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`sb ${res.status} ${body.slice(0, 200)}`);
    err.status = res.status; // callers need this to tell "retry later" from "never"
    throw err;
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/* A 4xx (other than a timeout or a rate-limit) means the cloud will NEVER accept
   this exact row. Retrying it forever head-of-line blocks everything queued behind
   it — which is exactly what happened between 2026-07-17 and 2026-08-11: one cardio
   log with a null weight silently froze every workout after it. Permanent failures
   now get quarantined so the rest of the queue keeps moving, and they are surfaced. */
const isPermanent = (e) => e && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

function pushOp(op) {
  if (op.t === 'plan') return sb('plan', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([{ id: 1, data: PLAN, updated_at: PLAN.updatedAt }]) });
  if (op.t === 'log') return sb('logs', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([op.row]) });
  if (op.t === 'dellog') return sb(`logs?id=eq.${op.id}`, { method: 'DELETE' });
  if (op.t === 'session') return sb('sessions', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([op.row]) });
  if (op.t === 'delsession') return sb(`sessions?id=eq.${op.id}`, { method: 'DELETE' });
  return Promise.resolve();
}

function syncState() {
  if (!navigator.onLine) return 'offline';
  if (FAILED.length) return 'error';
  return PENDING.length ? 'pending' : 'ok';
}

let flushing = false;
async function flush() {
  if (flushing || !PENDING.length || !navigator.onLine) { setSync(syncState()); return; }
  flushing = true;
  setSync('pending');
  try {
    while (PENDING.length) {
      const op = PENDING[0];
      try {
        await pushOp(op);
      } catch (e) {
        if (!isPermanent(e)) throw e; // transient (offline, 5xx) — keep the queue, retry later
        FAILED.push({ op, status: e.status, why: String(e.message || ''), at: new Date().toISOString() });
        if (FAILED.length > 200) FAILED.splice(0, FAILED.length - 200);
        save(LS.failed, FAILED);
      }
      // Remove THIS op by identity — not shift(). If a rapid savePlan() replaced the
      // plan marker while we were pushing, `op` is no longer in PENDING, so we leave the
      // newer marker for the loop to re-push (fixes a lost-update race on fast edits).
      const idx = PENDING.indexOf(op);
      if (idx >= 0) PENDING.splice(idx, 1);
      save(LS.pending, PENDING);
    }
    if (!FAILED.length) save(LS.synced, new Date().toISOString());
  } catch {
    /* transient — the queue is intact and will be retried */
  } finally { flushing = false; setSync(syncState()); }
}

/* Re-queue everything the cloud once rejected and try the whole lot again.
   Used by the "Back up now" button — after a server-side fix (like weight becoming
   nullable) the previously-doomed rows go straight through. */
async function retrySync() {
  if (FAILED.length) {
    FAILED.forEach((f) => { if (f && f.op) PENDING.push(f.op); });
    FAILED = []; save(LS.failed, FAILED); save(LS.pending, PENDING);
  }
  toast('Backing up…');
  await pull();
  await flush();
  render();
  toast(syncState() === 'ok' ? 'All backed up ✓' : 'Still trying — your data is safe on this phone 💗');
}

let PULL_OK = false, REMOTE_PLAN_SEEN = false;
async function pull() {
  try {
    const [planRows, logRows, sesRows] = await Promise.all([
      sb('plan?id=eq.1&select=data,updated_at'),
      sb('logs?select=*'),
      sb('sessions?select=*'),
    ]);
    if (planRows && planRows.length) REMOTE_PLAN_SEEN = true;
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
    const merge = (local, remote, kind) => {
      const rows = remote || [];
      // SAFETY: an empty cloud table against a phone full of history is never
      // "she deleted everything" — it's a rotated key, a wiped table, or a
      // restored project. Keep the phone's copy (it's the real record) and push
      // it back up, rather than deleting her training history to match.
      if (!rows.length && local.length) {
        const keep = local.filter((r) => !delIds.has(r.id));
        keep.forEach((r) => { if (!pendingAddIds.has(r.id)) PENDING.push({ t: kind, row: r }); });
        save(LS.pending, PENDING);
        return keep;
      }
      const map = new Map();
      rows.forEach((r) => map.set(r.id, r));
      local.forEach((r) => { if (!map.has(r.id) && pendingAddIds.has(r.id)) map.set(r.id, r); });
      return [...map.values()].filter((r) => !delIds.has(r.id));
    };
    LOGS = merge(LOGS, logRows, 'log');
    SESSIONS = merge(SESSIONS, sesRows, 'session');
    persistAll();
    if (!PENDING.length && !FAILED.length) save(LS.synced, new Date().toISOString());
    PULL_OK = true;
    setSync(syncState());
  } catch {
    setSync(navigator.onLine ? 'pending' : 'offline');
  }
}

function setSync(state) {
  SYNC_STATE = state;
  const dot = $('.sync-dot');
  if (dot) dot.className = 'sync-dot' + (state === 'ok' ? '' : ' ' + state);
  updateSyncBar();
}

/* ── the honest sync banner ──
   A coloured dot is not a warning. If her training log has stopped reaching the
   cloud, she gets told in plain words, above everything, with a way out. */
const daysSince = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 864e5) : null);
function syncWarning() {
  const stale = daysSince(load(LS.synced, null));
  if (FAILED.length) return `⚠️ ${FAILED.length} ${FAILED.length === 1 ? 'entry' : 'entries'} couldn't back up to the cloud. Nothing is lost — it's all still on this phone.`;
  if (!navigator.onLine && PENDING.length) return `📴 Offline — ${PENDING.length} change${PENDING.length === 1 ? '' : 's'} saved on this phone, they'll back up automatically.`;
  if (PENDING.length && stale !== null && stale >= 2) return `⚠️ Not backed up for ${stale} days. ${PENDING.length} change${PENDING.length === 1 ? '' : 's'} waiting.`;
  if (PENDING.length && stale === null && LOGS.length) return '⚠️ Never backed up to the cloud yet.';
  return '';
}
function updateSyncBar() {
  const el = document.getElementById('syncbar'); if (!el) return;
  const msg = LOCKED ? '' : syncWarning();
  if (!msg) { el.hidden = true; el.innerHTML = ''; return; }
  el.innerHTML = `<span>${esc(msg)}</span><button onclick="location.hash='#settings'">Fix ›</button>`;
  el.hidden = false;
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
function lastBadge(e) {
  if (isCardioEx(e)) {
    const cs = cardioLogs(e.id);
    if (!cs.length) return `<span class="last none">—</span>`;
    const [cur, prev] = cs;
    let arrow = '';
    if (prev) { const d = cur.c.pace - prev.c.pace; arrow = d > 0.5 ? ' <span class="trend-up">↑</span>' : d < -0.5 ? ' <span class="trend-down">↓</span>' : ' <span class="trend-same">→</span>'; }
    return `<span class="last">${fmtPace(cur.c.pace)}${arrow}</span>`;
  }
  const ls = logsFor(e.id);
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
  const todayId = jsDay === 6 ? 'sat' : jsDay === 0 ? 'sun' : ['mon', 'tue', 'wed', 'thu', 'fri'][jsDay - 1];
  const goalDays = Math.max(1, PLAN.days.filter((d) => d.exercises.length).length);
  const doneCount = new Set(sessionsThisWeek().map((s) => s.day_id)).size;
  const streak = weekStreak();
  const dateStr = `${['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][jsDay]}, ${today.getDate()} ${MONTHS[today.getMonth()]}`;

  const cards = PLAN.days.map((d) => {
    const done = dayDoneThisWeek(d.id);
    const isToday = d.id === todayId;
    const nEx = d.exercises.length;
    const meta = `${d.minMin}–${d.maxMin} min · ${nEx} exercise${nEx === 1 ? '' : 's'}`;
    const last = lastSessionFor(d.id);
    const rightSlot = done ? '<span class="done-tick">✅</span>'
      : last ? `<span class="last-ago">${agoLabel(last.completed_at)}</span>` : '';
    return `<button class="day-card${isToday ? ' today' : ''}" onclick="location.hash='#day/${d.id}'">
      ${isToday ? '<span class="today-chip">Today</span>' : ''}
      <span class="emoji">${d.emoji}</span>
      <span class="info">
        <span class="dayname">${esc(d.label)}</span>
        <span class="focus" style="display:block">${esc(d.focus)}</span>
        <span class="meta">${meta}</span>
      </span>
      ${rightSlot}
      <span class="chev">›</span>
    </button>`;
  }).join('');

  const power = liftingPower();
  const powerComp = funComparison(power);
  const series = powerSeries();
  const spark = series.length >= 2 ? sparkline(series.map((p) => p.total)) : '';
  const powerCard = power > 0 ? `
  <button class="power fade-in" onclick="location.hash='#prs'">
    <div class="power-top">💪 Lifting power</div>
    <div class="power-num">${power.toLocaleString()}<span>kg</span></div>
    <div class="power-sub">combined across your lifts${powerComp ? ` — ${powerComp}` : ''}</div>
    ${spark}
    <div class="power-foot">🏆 tap for your personal bests ›</div>
  </button>` : '';

  const r = monthlyRecap();
  const favEmoji = r.favDay ? (getDay(r.favDay) || {}).emoji || '—' : '—';
  const favLabel = r.favDay ? (getDay(r.favDay) || {}).short || '' : 'none yet';
  const recapCard = r.hasData ? `
  <div class="recap fade-in">
    <div class="recap-title">🗓️ ${r.monthName} so far</div>
    <div class="recap-stats">
      <div><b>${r.workouts}</b><span>workouts</span></div>
      <div><b>${r.prs}</b><span>new PRs 🏆</span></div>
      <div><b>${favEmoji}</b><span>fav day · ${esc(favLabel)}</span></div>
    </div>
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
      <div class="lbl"><span>This week</span><span>${doneCount} / ${goalDays} days</span></div>
      <div class="bar"><i style="width:${Math.min(100, (doneCount / goalDays) * 100)}%"></i></div>
    </div>
  </div>
  ${powerCard}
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
      <span class="name">${esc(e.name)}${isCardioEx(e) ? ' <span class="cardio-tag">cardio</span>' : ''}</span>
      ${lastBadge(e)}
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
    const head = `<button class="ex-row${isDone ? ' done-ex' : ''}" onclick="toggleDone('${e.id}')">
        <span class="check">✓</span>
        <span class="name">${esc(e.name)}${isCardioEx(e) ? ' <span class="cardio-tag">cardio</span>' : ''}</span>
      </button>`;
    if (isCardioEx(e)) {
      const bc = bestCardio(e.id);
      const cue = bc ? `Best: <b>${fmtPace(bc.c.pace)}</b> — chase it 🔥` : 'First time — set the pace ✨';
      return `<div class="sess-item">${head}
      <div class="cue">${cue}</div>
      <div class="quicklog cardio" id="ql-${e.id}" style="display:none">
        <input type="text" inputmode="numeric" placeholder="min" id="qlm-${e.id}">
        <input type="text" inputmode="numeric" placeholder="steps" id="qls-${e.id}">
        <button class="save" onclick="quickCardio('${e.id}')">Log</button>
      </div>
      <div class="ql-toggle"><button onclick="toggleQuick('${e.id}')">🏃‍♀️ log time + steps</button></div>
    </div>`;
    }
    const last = lastLog(e.id);
    const cue = last ? `Last: <b>${fmtW(last.weight)}</b> — beat it 💪` : 'First time — set the bar ✨';
    const prefill = last ? Number(last.weight) : '';
    return `<div class="sess-item">${head}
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
function quickCardio(exId) {
  const min = parseInt(($(`#qlm-${CSS.escape(exId)}`).value || '').trim(), 10);
  const steps = parseInt(($(`#qls-${CSS.escape(exId)}`).value || '').trim(), 10);
  if (!Number.isFinite(min) || min <= 0) { toast('Pop in the minutes first 😊'); return; }
  if (!Number.isFinite(steps) || steps < 0) { toast('And the steps 😊'); return; }
  const isPR = addCardioLog(exId, min, steps, todayISO());
  const pace = fmtPace(steps / min);
  if (isPR) { confetti(); toast(`New best pace — ${pace}! 🎉`); } else toast(`Logged ${pace} ✓`);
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
  if (isCardioEx(e)) return viewCardioExercise(d, e);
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
function viewCardioExercise(d, e) {
  const cs = cardioLogs(e.id); // [{l, c}] newest first
  const best = bestCardio(e.id);
  const hist = cs.map(({ l, c }) => `
    <div class="hist-row">
      <span class="d">${fmtDate(l.logged_at)}</span>
      <span class="w">${fmtPace(c.pace)} <small>· ${c.steps.toLocaleString()} steps · ${fmtDur(c.min)}</small></span>
      ${best && l.id === best.l.id ? '<span class="pr-star">🏆</span>' : ''}
      <button class="del" onclick="delLog('${l.id}')" aria-label="Delete entry">✕</button>
    </div>`).join('');
  return `${backRow(esc(e.name), `${d.emoji} ${esc(d.label)} · cardio`, `#day/${d.id}`)}
  ${best ? `<div class="pr-card"><span class="trophy">🏆</span><div><b>${fmtPace(best.c.pace)}</b><span>Best pace · ${best.c.steps.toLocaleString()} steps in ${fmtDur(best.c.min)} · ${fmtDateFull(best.l.logged_at)}</span></div></div>` : ''}
  <div class="card">
    <h3>Log today's cardio</h3>
    <div class="log-form">
      <div class="field"><label>Time (minutes)</label><input type="text" inputmode="numeric" id="cmin" placeholder="25"></div>
      <div class="field"><label>Steps</label><input type="text" inputmode="numeric" id="csteps" placeholder="1500"></div>
      <div class="field full"><label>Date</label><input type="date" id="cd" value="${todayISO()}"></div>
      <button class="log-save" onclick="fullCardio('${d.id}','${e.id}')">Save cardio ✨</button>
    </div>
    <div class="prefill-hint">Pace = steps ÷ minutes. Beat your steps-per-minute to level up 📈</div>
  </div>
  ${cs.length > 1 ? `<div class="card"><h3>Pace over time 📈</h3><div class="chart-wrap">${chartSVG(cs.map((x) => ({ ...x.l, _pace: x.c.pace })), (p) => p._pace, ' spm')}</div></div>` : ''}
  <div class="card">
    <h3>History</h3>
    ${hist || '<div class="empty">Nothing logged yet.<br>Your first climb starts the story 💗</div>'}
  </div>`;
}
function fullCardio(dayId, exId) {
  const min = parseInt(($('#cmin').value || '').trim(), 10);
  const steps = parseInt(($('#csteps').value || '').trim(), 10);
  const date = $('#cd').value || todayISO();
  if (!Number.isFinite(min) || min <= 0) { toast('Pop in the minutes first 😊'); return; }
  if (!Number.isFinite(steps) || steps < 0) { toast('And the steps 😊'); return; }
  const isPR = addCardioLog(exId, min, steps, date);
  const pace = fmtPace(steps / min);
  if (isPR) { confetti(); toast(`New best pace — ${pace}! 🎉`); } else toast(`Logged ${pace} ✓`);
  render();
}
function delLog(id) {
  if (!confirm('Delete this entry?')) return;
  deleteLog(id); toast('Entry deleted'); render();
}
function chartSVG(logsDesc, valOf, unit) {
  valOf = valOf || ((p) => Number(p.weight));
  unit = unit || 'kg';
  const W = 320, H = 150, padL = 34, padR = 14, padT = 18, padB = 26;
  const pts = logsDesc.slice(0, 14).reverse(); // oldest → newest, last 14
  const ws = pts.map((p) => valOf(p));
  const min = Math.min(...ws), max = Math.max(...ws);
  const span = max - min || 1;
  const x = (i) => padL + (pts.length === 1 ? (W - padL - padR) / 2 : (i / (pts.length - 1)) * (W - padL - padR));
  const y = (w) => padT + (1 - (w - min) / span) * (H - padT - padB);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(valOf(p)).toFixed(1)}`).join(' ');
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${H - padB} L${x(0).toFixed(1)},${H - padB} Z`;
  const maxW = Math.max(...ws);
  const dots = pts.map((p, i) => {
    const isPR = valOf(p) === maxW;
    return `<circle cx="${x(i).toFixed(1)}" cy="${y(valOf(p)).toFixed(1)}" r="${isPR ? 5 : 3.5}" fill="${isPR ? '#FFD166' : '#ED5C86'}" stroke="#fff" stroke-width="1.5"/>`;
  }).join('');
  const firstLbl = `<text x="${x(0)}" y="${H - 8}" font-size="10" fill="#A08894" text-anchor="middle">${fmtDate(pts[0].logged_at)}</text>`;
  const lastLbl = pts.length > 1 ? `<text x="${x(pts.length - 1)}" y="${H - 8}" font-size="10" fill="#A08894" text-anchor="middle">${fmtDate(pts[pts.length - 1].logged_at)}</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="ag" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ED5C86" stop-opacity="0.25"/><stop offset="100%" stop-color="#ED5C86" stop-opacity="0"/>
    </linearGradient></defs>
    <text x="4" y="${y(max) + 4}" font-size="10" fill="#A08894">${Math.round(max)}${unit}</text>
    <text x="4" y="${y(min) + 4}" font-size="10" fill="#A08894">${Math.round(min)}${unit}</text>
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
// Every template lives in PLAN.templates (the built-ins are seeded in once, then fully
// owned by Nats — add, remove, or restore them). .ci is the index into PLAN.templates.
function allTemplates() { return (PLAN.templates || []).map((t, i) => ({ ...t, ci: i })); }
function seedTemplate(t) { return { name: t.name, emoji: t.emoji, focus: t.focus, minMin: t.minMin, maxMin: t.maxMin, ex: t.ex.map((n) => ({ name: n, kind: looksCardio(n) ? 'cardio' : 'weight' })) }; }
function missingStarters() { const have = new Set((PLAN.templates || []).map((t) => t.name.toLowerCase())); return TEMPLATES.filter((t) => !have.has(t.name.toLowerCase())); }
function restoreStarters() {
  PLAN.templates = PLAN.templates || [];
  const miss = missingStarters();
  if (!miss.length) { toast('All starters are already here 😊'); return; }
  miss.forEach((t) => PLAN.templates.push(seedTemplate(t)));
  savePlan(); toast(`Restored ${miss.length} starter${miss.length === 1 ? '' : 's'} ✨`); render();
}
function applyTemplate(dayId, ti) {
  const t = allTemplates()[ti], d = getDay(dayId); if (!t || !d) return;
  if (!confirm(`Swap ${d.label} to the "${t.name}" template?\nThis replaces its focus and exercises (your logged weight history stays safe).`)) return;
  d.focus = t.focus; d.emoji = t.emoji; d.minMin = t.minMin; d.maxMin = t.maxMin;
  const nd = { exercises: [] };
  (t.ex || []).forEach((x) => {
    const name = typeof x === 'string' ? x : x.name;
    const kind = typeof x === 'string' ? (looksCardio(name) ? 'cardio' : undefined) : x.kind;
    const ex = { id: uniqExId(nd, name), name };
    if (kind === 'cardio') ex.kind = 'cardio';
    nd.exercises.push(ex);
  });
  d.exercises = nd.exercises;
  savePlan(); toast(`${t.emoji} Swapped to ${t.name}`); render();
}
function saveAsTemplate(dayId) {
  const d = getDay(dayId); if (!d) return;
  if (!d.exercises.length) { toast('Add some exercises first 😊'); return; }
  const name = prompt('Name this template:', d.focus || 'My template');
  if (!name || !name.trim()) return;
  PLAN.templates = PLAN.templates || [];
  PLAN.templates.push({ name: name.trim().slice(0, 24), emoji: d.emoji, focus: d.focus, minMin: d.minMin, maxMin: d.maxMin,
    ex: d.exercises.map((e) => ({ name: e.name, kind: e.kind || 'weight' })) });
  savePlan(); toast('Template saved ✨'); render();
}
function delTemplate(ci) {
  if (!PLAN.templates || !PLAN.templates[ci]) return;
  if (!confirm(`Delete the "${PLAN.templates[ci].name}" template?\n(days already using it are untouched)`)) return;
  PLAN.templates.splice(ci, 1);
  savePlan(); render();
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
function mkEx(d, name, cardio) { const ex = { id: uniqExId(d, name), name }; if (cardio) ex.kind = 'cardio'; return ex; }
function pickToggle(dayId, ci, ii) {
  const name = LIBRARY[ci].items[ii]; const d = getDay(dayId); if (!d) return;
  const idx = d.exercises.findIndex((e) => e.name.toLowerCase() === name.toLowerCase());
  if (idx >= 0) d.exercises.splice(idx, 1);
  else d.exercises.push(mkEx(d, name, LIBRARY[ci].cat.includes('Cardio') || looksCardio(name)));
  savePlan(); render();
}
function pickCustom(dayId) {
  const d = getDay(dayId); const inp = $('#pick-custom'); const name = (inp.value || '').trim(); if (!name) return;
  if (!d.exercises.some((e) => e.name.toLowerCase() === name.toLowerCase())) d.exercises.push(mkEx(d, name, looksCardio(name)));
  savePlan(); render();
  const again = $('#pick-custom'); if (again) again.focus();
}

/* ── device-key lock: shown until this device has a key the database accepts ── */
const KEY_LEN = 12;
let LOCKED = !DEVICE_KEY;
let FRESH_DEVICE = false; // set at boot when this phone had no plan yet (default seeded)
let pinEntry = '', pinErr = '', pinBusy = false;
function renderLock() {
  const dots = Array.from({ length: KEY_LEN }, (_, i) => `<span class="pin-dot${i < pinEntry.length ? ' filled' : ''}"></span>`).join('');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫']
    .map((k) => k === '' ? '<span class="pin-key ghost"></span>' : `<button class="pin-key" onclick="pinPress('${k}')">${k}</button>`).join('');
  return `<div class="lock">
    <div class="lock-heart">💪💗</div>
    <div class="lock-title">Nats <span class="heart">Lifts</span></div>
    <div class="lock-sub${pinErr ? ' err' : ''}">${pinBusy ? 'Checking…' : (pinErr || 'Enter your 12-digit key (only once on this phone)')}</div>
    <div class="pin-dots pin-dots--key">${dots}</div>
    <div class="pin-pad">${keys}</div>
  </div>`;
}
async function checkKey(key) {
  const res = await fetch(`${SB_URL}/rest/v1/rpc/nats_ok`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'x-nats-key': key, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`check ${res.status}`);
  return (await res.json()) === true;
}
async function pinPress(k) {
  if (pinBusy) return;
  pinErr = '';
  if (k === '⌫') pinEntry = pinEntry.slice(0, -1);
  else if (pinEntry.length < KEY_LEN) pinEntry += k;
  if (pinEntry.length === KEY_LEN) {
    const key = pinEntry; pinBusy = true; render();
    let ok = false;
    try { ok = await checkKey(key); } catch { pinErr = 'Needs internet this one time — try again when online'; }
    pinBusy = false; pinEntry = '';
    if (ok) {
      DEVICE_KEY = key; LOCKED = false;
      try { localStorage.setItem(DK_LS, key); } catch {}
      render();
      // Fresh phone: whatever plan is queued is the seeded default (migratePlan may
      // have queued it). Drop it so pull() can load her real plan instead of the
      // default overwriting it — same guard as boot.
      // migratePlan's savePlan() also stamped the default "now", which would beat the
      // real cloud plan in pull()'s newest-wins — so put it back to EPOCH as well.
      // Rows an older app version had rejected (before it had the key) go back in the queue.
      if (FAILED.length) { FAILED.forEach((f) => { if (f && f.op) PENDING.push(f.op); }); FAILED = []; save(LS.failed, FAILED); save(LS.pending, PENDING); }
      if (FRESH_DEVICE) {
        PENDING = PENDING.filter((p) => p.t !== 'plan'); save(LS.pending, PENDING);
        PLAN.updatedAt = EPOCH; save(LS.plan, PLAN);
      }
      await pull();
      if (FRESH_DEVICE && PULL_OK && !REMOTE_PLAN_SEEN) savePlan();
      FRESH_DEVICE = false;
      render(); flush();
      return;
    }
    if (!pinErr) pinErr = "That key didn't work — try again";
    if (navigator.vibrate) navigator.vibrate(200);
  }
  render();
}

/* ── view: edit day ── */
function viewEdit(dayId) {
  const d = getDay(dayId); if (!d) { location.hash = ''; return ''; }
  const rows = d.exercises.map((e, i) => `
    <div class="edit-ex-row">
      <input class="edit-ex-name" value="${esc(e.name)}" onchange="renameEx('${d.id}',${i},this.value)" aria-label="Exercise name">
      <button class="mini-btn kind${isCardioEx(e) ? ' on' : ''}" onclick="toggleKind('${d.id}',${i})" title="${isCardioEx(e) ? 'Cardio (time + steps)' : 'Weights'} — tap to switch">${isCardioEx(e) ? '🏃‍♀️' : '🏋️'}</button>
      <button class="mini-btn" onclick="moveEx('${d.id}',${i},-1)" ${i === 0 ? 'disabled' : ''}>↑</button>
      <button class="mini-btn" onclick="moveEx('${d.id}',${i},1)" ${i === d.exercises.length - 1 ? 'disabled' : ''}>↓</button>
      <button class="mini-btn danger" onclick="removeEx('${d.id}',${i})">✕</button>
    </div>`).join('');
  const emojiRow = DAY_EMOJIS.map((em) => `<button class="emoji-pick${em === d.emoji ? ' on' : ''}" onclick="setDayEmoji('${d.id}','${em}')" aria-label="Emoji ${em}">${em}</button>`).join('');
  const all = allTemplates();
  const tmpls = all.length
    ? all.map((t, i) => `<span class="tmpl-wrap"><button class="tmpl-chip" onclick="applyTemplate('${d.id}',${i})">${t.emoji} ${esc(t.name)}</button><button class="tmpl-x" onclick="delTemplate(${t.ci})" aria-label="Delete ${esc(t.name)} template">✕</button></span>`).join('')
    : '<div class="hint-line" style="margin:0">No templates yet — save a day below, or restore the starters.</div>';
  const missN = missingStarters().length;
  const restoreBtn = missN ? `<button class="restore-tmpl-btn" onclick="restoreStarters()">↻ Restore ${missN} starter template${missN === 1 ? '' : 's'}</button>` : '';
  return `${backRow(`✏️ Edit ${esc(d.label)}`, 'Changes save automatically', `#day/${dayId}`)}
  <div class="card">
    <div class="edit-field"><label>Emoji</label>
      <div class="emoji-row">${emojiRow}</div></div>
    <div class="edit-field" style="margin-bottom:0"><label>Focus (what's this day about?)</label>
      <input id="ef-focus" value="${esc(d.focus)}" onchange="editMeta('${d.id}')"></div>
    <div class="edit-mins" style="margin-top:14px">
      <div class="edit-field" style="flex:1;margin-bottom:0"><label>Min minutes</label>
        <input id="ef-min" type="number" inputmode="numeric" value="${d.minMin}" onchange="editMeta('${d.id}')"></div>
      <div class="edit-field" style="flex:1;margin-bottom:0"><label>Max minutes</label>
        <input id="ef-max" type="number" inputmode="numeric" value="${d.maxMin}" onchange="editMeta('${d.id}')"></div>
    </div>
  </div>
  <div class="card">
    <h3>🔄 Swap to a template</h3>
    <div class="hint-line">Instantly fill this day with a ready-made workout.</div>
    <div class="tmpl-row">${tmpls}</div>
    <button class="save-tmpl-btn" onclick="saveAsTemplate('${d.id}')">＋ Save this day as a template</button>
    ${restoreBtn}
  </div>
  <h3 style="font-size:15px;font-weight:800;margin:4px 2px 10px">Exercises (in order)</h3>
  <div class="hint-line" style="margin:0 2px 10px">Tap 🏋️ / 🏃‍♀️ to switch an exercise between weights and cardio (time + steps).</div>
  ${rows || '<div class="empty">No exercises yet — add some from the library 👇</div>'}
  <button class="lib-btn" onclick="location.hash='#pick/${d.id}'">＋ Add exercises from library</button>
  <div class="add-row">
    <input id="ef-new" placeholder="…or type a custom one" onkeydown="if(event.key==='Enter')addEx('${d.id}')">
    <button onclick="addEx('${d.id}')">Add</button>
  </div>`;
}
function setDayEmoji(dayId, em) {
  const d = getDay(dayId); if (!d) return;
  d.emoji = em; savePlan(); render();
}
function toggleKind(dayId, i) {
  const d = getDay(dayId); if (!d || !d.exercises[i]) return;
  const e = d.exercises[i];
  if (isCardioEx(e)) delete e.kind; else e.kind = 'cardio';
  savePlan(); toast(isCardioEx(e) ? '🏃‍♀️ Cardio — logs time + steps' : '🏋️ Weights'); render();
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
  d.exercises.push(mkEx(d, name, looksCardio(name)));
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

/* ── view: personal bests (trophy shelf) ── */
function viewPRs() {
  const power = liftingPower();
  const bests = personalBests();
  const rows = bests.map((b) => `
    <button class="ex-row" onclick="location.hash='#ex/${b.dayId}/${b.id}'">
      <span class="pr-medal">🏆</span>
      <span class="name">${esc(b.name)}${b.cardio ? ' <span class="cardio-tag">cardio</span>' : ''}<span class="pr-date">${fmtDate(b.date)}</span></span>
      <span class="last">${b.disp}</span>
      <span class="chev">›</span>
    </button>`).join('');
  return `${backRow('Personal bests 🏆', power > 0 ? `${power.toLocaleString()} kg combined lifting power` : '', '#')}
  ${bests.length ? rows : '<div class="empty">No personal bests yet.<br>Log a lift and your first 🏆 lands here 💗</div>'}`;
}

/* ── view: settings ── */
function viewSettings() {
  const last = load(LS.synced, null);
  const st = syncState();
  const line = st === 'ok' ? 'All backed up ✓'
    : st === 'error' ? `${FAILED.length} ${FAILED.length === 1 ? 'entry' : 'entries'} the cloud refused — everything is still safe on this phone`
    : st === 'offline' ? 'Offline — saved on this phone, will back up later'
    : `${PENDING.length} change${PENDING.length === 1 ? '' : 's'} waiting to back up`;
  const warn = syncWarning();
  return `${backRow('Settings', '', '#')}
  ${warn ? `<div class="warn-card">${esc(warn)}</div>` : ''}
  <div class="card">
    <div class="set-row"><div>Cloud sync<div class="hint">${esc(line)}${last ? ` · last backup ${fmtDate(last.slice(0, 10))}` : ' · never backed up yet'}</div></div>
      <span class="sync-dot${st === 'ok' ? '' : ' ' + st}"></span></div>
    <div class="set-row"><div>Back up now<div class="hint">Push everything on this phone to the cloud</div></div>
      <button class="pill-btn" onclick="retrySync()">Back up</button></div>
    <div class="set-row"><div>Download my data<div class="hint">Saves a file with every lift, workout and your whole plan</div></div>
      <button class="pill-btn" onclick="exportData()">Download</button></div>
    <div class="set-row"><div>Add to Home Screen<div class="hint">Share button → "Add to Home Screen" makes this a real app 📱</div></div></div>
  </div>
  <div class="love">Made with 💗 for Nats, by Jade</div>`;
}
function exportData() {
  // Everything, including anything still queued or rejected — a backup that
  // quietly skips the un-synced rows is exactly the backup you don't want.
  const payload = { app: 'nats-lifts', exportedAt: new Date().toISOString(), plan: PLAN, logs: LOGS, sessions: SESSIONS, pending: PENDING, failed: FAILED };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `nats-lifts-backup-${todayISO()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Backup saved 💾');
}

/* ── router ── */
let lastRenderKey = null;
function render() {
  const app = $('#app');
  updateSyncBar();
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
  else if (route === 'prs') html = viewPRs();
  else html = viewHome();
  if (html) {
    app.innerHTML = `<div class="fade-in">${html}</div>`;
    if (location.hash !== lastRenderKey) window.scrollTo(0, 0); // keep scroll on same-view re-renders (picker/session toggles)
    lastRenderKey = location.hash;
  }
}

/* expose handlers used in inline HTML */
Object.assign(window, { startSession, toggleDone, toggleQuick, quickLog, quickCardio, finishSession, fullLog, fullCardio, delLog, editMeta, addEx, renameEx, removeEx, moveEx, toggleKind, setDayEmoji, exportData, retrySync, bump, applyTemplate, saveAsTemplate, delTemplate, restoreStarters, pickToggle, pickCustom, pinPress, undoWorkout });

/* ── plan migration (idempotent; runs on load and after each pull) ── */
function migratePlan() {
  if (!PLAN || !PLAN.days) return;
  let ch = false;
  // 1) split the old combined "Saturday / Sunday" day into two real days
  const w = PLAN.days.find((d) => d.id === 'wknd');
  if (w) {
    w.id = 'sat'; w.label = 'Saturday'; w.short = 'Sat';
    if (w.focus === 'Your Pick' && !w.exercises.length) w.emoji = '✨';
    if (!PLAN.days.some((d) => d.id === 'sun')) {
      PLAN.days.push({ id: 'sun', label: 'Sunday', short: 'Sun', emoji: '🌿', focus: 'Rest / Your Pick',
        minMin: 45, maxMin: 90, note: 'Rest day, or a bonus session — your call 💗', exercises: [] });
    }
    ch = true;
  }
  // 2) tag known cardio moves so they get the time+steps logger
  PLAN.days.forEach((d) => (d.exercises || []).forEach((e) => {
    if (e.kind === undefined && looksCardio(e.name)) { e.kind = 'cardio'; ch = true; }
  }));
  // 3) seed the starter templates into her editable list exactly once (then she owns them)
  if (!PLAN.templatesSeeded) {
    PLAN.templates = PLAN.templates || [];
    const have = new Set(PLAN.templates.map((t) => t.name.toLowerCase()));
    TEMPLATES.forEach((t) => { if (!have.has(t.name.toLowerCase())) PLAN.templates.push(seedTemplate(t)); });
    PLAN.templatesSeeded = true; ch = true;
  }
  if (ch) savePlan();
}

/* ── boot ── */
(async function boot() {
  // Fresh device: seed the default but DON'T queue a push and DON'T stamp it "now" —
  // pull() must be free to replace it with the real cloud plan (else we'd clobber it).
  if (!PLAN) { PLAN = defaultPlan(); FRESH_DEVICE = true; save(LS.plan, PLAN); }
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
  migratePlan();
  // Only seed the cloud if we actually reached it AND it had no plan (never when merely offline).
  if (FRESH_DEVICE && PULL_OK && !REMOTE_PLAN_SEEN) { FRESH_DEVICE = false; savePlan(); }
  render();
  flush();
  // Keep trying in the background. Before this, a failed flush only got another
  // chance on her next tap — an app left open with a full queue never retried.
  setInterval(() => { if (navigator.onLine && PENDING.length) flush(); }, 60e3);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
