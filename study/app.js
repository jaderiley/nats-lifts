/* ═══════════════════════ Nats Study ═══════════════════════
   Grow a tree for every subject. Focus sessions = growth.
   Single-file app: hash router, localStorage-first storage,
   background sync to Supabase. Built with love by Jade. */

'use strict';

/* ── config (same Supabase project as Nats Lifts, own tables) ── */
const SB_URL = 'https://vvwcoixzelxabsoopfgi.supabase.co';
const SB_KEY = 'sb_publishable_medZIxUFr1VOZMti1HUybQ_u4aWIRfl';
const LS = { state: 'ns_state', sessions: 'ns_sessions', pending: 'ns_pending', active: 'ns_active', synced: 'ns_last_sync', celebrated: 'ns_goal_day', failed: 'ns_failed' };

/* ── tiny helpers ── */
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2));
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
function fmtDur(min) {
  min = Math.round(min);
  const h = Math.floor(min / 60), m = min % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}
function fmtClock(ms) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(ss)}` : `${m}:${p(ss)}`;
}
const dayShift = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const dt = new Date(y, m - 1, d + n); return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`; };

/* seeded rng — every subject's tree grows into a shape decided the day it's planted */
function hashSeed(str) {
  let h = 1779033703 ^ String(str).length;
  for (let i = 0; i < String(str).length; i++) { h = Math.imul(h ^ String(str).charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return h >>> 0;
}
function mulberry32(a) {
  return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/* ── local state ── */
const load = (k, fb) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? fb; } catch { return fb; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

function defaultState() {
  return { updatedAt: new Date().toISOString(), goalMin: 540, strict: true, subjects: [] };
}

let STATE = load(LS.state, null) || defaultState();
let SESSIONS = load(LS.sessions, []);
let PENDING = load(LS.pending, []);
let FAILED = load(LS.failed, []); // ops the cloud permanently rejected — quarantined, never lost
let ACTIVE = load(LS.active, null); // {subjectId, startedAt, accumMs, running, lastResume, distractions, awayPause}
let SYNC_STATE = navigator.onLine ? 'pending' : 'offline';

function persistAll() { save(LS.state, STATE); save(LS.sessions, SESSIONS); save(LS.pending, PENDING); if (ACTIVE) save(LS.active, ACTIVE); else localStorage.removeItem(LS.active); }
function saveState() {
  STATE.updatedAt = new Date().toISOString();
  PENDING = PENDING.filter((p) => p.t !== 'state').concat([{ t: 'state' }]);
  persistAll(); flush();
}

/* ── data accessors ── */
const subjects = () => STATE.subjects.filter((s) => !s.archived);
const getSubject = (id) => STATE.subjects.find((s) => s.id === id);
const sessionsFor = (id) => SESSIONS.filter((s) => s.subject_id === id);
const totalMin = (id) => sessionsFor(id).reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
const minutesOn = (iso) => SESSIONS.filter((s) => s.logged_at === iso).reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
const todayMin = () => minutesOn(todayISO());
const todaySessions = () => SESSIONS.filter((s) => s.logged_at === todayISO()).sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
const todayMinFor = (id) => todaySessions().filter((s) => s.subject_id === id).reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
const allTimeMin = () => SESSIONS.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);

function streak() {
  // consecutive days with ≥15 min, ending today (a quiet today doesn't break it yet)
  let n = 0, day = todayISO();
  if (minutesOn(day) >= 15) n++;
  day = dayShift(day, -1);
  for (let i = 0; i < 3650; i++) {
    if (minutesOn(day) >= 15) { n++; day = dayShift(day, -1); } else break;
  }
  return n;
}
/* Last 7 days, oldest → today. She has a daily goal and a streak but no way to
   see the shape of a week; this is that view, in the garden's own colours. */
function weekDays() {
  const today = todayISO();
  const out = [];
  for (let i = 6; i >= 0; i--) {
    const iso = dayShift(today, -i);
    const [y, m, d] = iso.split('-').map(Number);
    out.push({ iso, min: minutesOn(iso), dl: 'SMTWTFS'[new Date(y, m - 1, d).getDay()], today: i === 0 });
  }
  return out;
}
function weekStripHTML() {
  const days = weekDays();
  const total = days.reduce((s, d) => s + d.min, 0);
  if (!total) return '';
  const goal = STATE.goalMin || 540;
  const peak = Math.max(goal, ...days.map((d) => d.min));
  const bars = days.map((d) => {
    const pct = peak ? (d.min / peak) * 100 : 0;
    const cls = !d.min ? 'col empty' : d.min >= goal ? 'col goal' : 'col';
    return `<div class="weekbar${d.today ? ' is-today' : ''}" title="${fmtDate(d.iso)} · ${fmtDur(d.min)}">
      <div class="${cls}" style="height:${Math.max(4, pct).toFixed(1)}%"></div>
      <div class="dl">${d.dl}</div>
    </div>`;
  }).join('');
  return `<div class="weekstrip">
    <div class="weekstrip-head"><b>Last 7 days</b><span>${fmtDur(total)} total</span></div>
    <div class="weekbars">${bars}</div>
  </div>`;
}
function bestDayMin(id) {
  const perDay = {};
  sessionsFor(id).forEach((s) => { perDay[s.logged_at] = (perDay[s.logged_at] || 0) + (Number(s.minutes) || 0); });
  return Object.values(perDay).reduce((m, v) => Math.max(m, v), 0);
}

/* ── growth model ── */
function growth(minutes) { // 0..1, fast early wins, years-long tail
  const h = minutes / 60;
  return Math.pow(1 - Math.exp(-h / 45), 0.55);
}
const TIERS = [
  [0.75, 'Just planted', '🌱'], [5, 'Sprout', '🌿'], [12, 'Seedling', '🌿'], [20, 'Sapling', '🌳'],
  [45, 'Blossoming', '🌸'], [90, 'Flourishing', '🌸'], [150, 'Mighty', '🍎'], [Infinity, 'Ancient', '✨'],
];
function tierFor(minutes) {
  const h = minutes / 60;
  for (const [max, name, emoji] of TIERS) if (h < max) return { name, emoji };
  return { name: 'Ancient', emoji: '✨' };
}
function nextMilestone(minutes) {
  // you sit in tier i while h < TIERS[i][0]; crossing that boundary promotes you to tier i+1
  const h = minutes / 60;
  for (let i = 0; i < TIERS.length; i++) {
    if (h < TIERS[i][0]) {
      const next = TIERS[i + 1];
      if (!next || TIERS[i][0] === Infinity) return null;
      return { name: next[1], emoji: next[2], minLeft: Math.ceil(TIERS[i][0] * 60 - minutes) };
    }
  }
  return null;
}

/* ── tree engine ──
   The full skeleton is generated once per subject from its seed (fixed rng
   consumption), then `growth` decides how much of it is revealed — so a tree
   always grows into the exact shape it was destined for. */
const MAXD = 6;
const LEAF_PALETTES = [
  ['#6FBF63', '#54A94E', '#8FD483'],
  ['#57B788', '#3EA372', '#7ED0A5'],
  ['#8CC152', '#71A83E', '#A8D96E'],
  ['#4CAF7D', '#6FCF94', '#3D9963'],
];
const SKELETONS = {};
function skeleton(seed) {
  if (SKELETONS[seed]) return SKELETONS[seed];
  const rnd = mulberry32(hashSeed(seed));
  const paletteIdx = Math.floor(rnd() * LEAF_PALETTES.length);
  const lean = (rnd() - 0.5) * 0.14;
  function mk(depth) {
    const n = {
      depth,
      lenF: depth === 0 ? 1 : 0.60 + rnd() * 0.18,
      delta: 0,
      curve: (rnd() - 0.5) * 0.5,
      birth: depth === 0 ? 0 : 0.045 + depth * 0.125 + rnd() * 0.05,
      fl: rnd() < 0.42, fr: rnd() < 0.30,
      leaves: [], kids: [],
    };
    const nl = 3 + Math.floor(rnd() * 3);
    for (let i = 0; i < nl; i++) n.leaves.push({ dx: (rnd() - 0.5) * 17, dy: -(2 + rnd() * 12), r: 2.6 + rnd() * 2.7, ci: Math.floor(rnd() * 3) });
    if (depth < MAXD) {
      const nk = depth === 0 ? (rnd() < 0.65 ? 3 : 2) : (rnd() < 0.8 ? 2 : 3);
      for (let i = 0; i < nk; i++) {
        const k = mk(depth + 1);
        k.delta = (i - (nk - 1) / 2) * (0.4 + rnd() * 0.42) + (rnd() - 0.5) * 0.22;
        n.kids.push(k);
      }
    }
    return n;
  }
  const root = mk(0);
  root.delta = -Math.PI / 2 + lean;
  const grass = [];
  for (let i = 0; i < 6; i++) grass.push({ x: 110 + (rnd() - 0.5) * 96, h: 5 + rnd() * 7, lean: (rnd() - 0.5) * 8 });
  return (SKELETONS[seed] = { root, paletteIdx, grass });
}

function treeSVG(subject, minutes, opts = {}) {
  if (minutes < 45) return sproutSVG(subject, minutes, opts);
  const { root, paletteIdx, grass } = skeleton(subject.seed || subject.id);
  const pal = LEAF_PALETTES[paletteIdx];
  const vis = growth(minutes);
  const h = minutes / 60;
  const flowersOn = h >= 20, fruitOn = h >= 45;
  const branches = [], foliage = [];
  const maxDepth = opts.mini ? 5 : MAXD;

  function draw(node, x, y, angle, lenPx) {
    const t = node.depth === 0 ? Math.min(1, vis / 0.09) : Math.min(1, Math.max(0, (vis - node.birth) / 0.16));
    if (t <= 0) return 0;
    const effL = lenPx * (0.3 + 0.7 * t);
    if (effL < 2.6 && node.depth > 0) return 0;
    const ex = x + Math.cos(angle) * effL, ey = y + Math.sin(angle) * effL;
    const mx = (x + ex) / 2 - Math.sin(angle) * node.curve * effL * 0.5;
    const my = (y + ey) / 2 + Math.cos(angle) * node.curve * effL * 0.5;
    const w = Math.max(1.1, (7 - node.depth) * 1.5 * (0.35 + 0.65 * vis) * (0.5 + 0.5 * t));
    branches.push(`<path d="M${x.toFixed(1)} ${y.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}" stroke="${node.depth < 2 ? '#6E4B32' : '#7A5A3C'}" stroke-width="${w.toFixed(1)}" fill="none" stroke-linecap="round"/>`);
    let maxKidT = 0;
    if (node.depth < maxDepth) {
      for (const k of node.kids) {
        const kidT = draw(k, ex, ey, angle + k.delta, lenPx * k.lenF);
        if (kidT > maxKidT) maxKidT = kidT;
      }
    }
    // leaf tufts live at the growth frontier and fade out smoothly as the
    // branches beyond them fill in — a young tree is never a bare stick
    const tuft = 1 - maxKidT;
    if (tuft > 0.12) {
      const s = (0.7 + 0.5 * vis) * Math.min(1, t * 1.4) * (0.55 + 0.45 * tuft) * (1.45 - 0.5 * Math.min(1, vis * 1.6)); // young trees wear big leaves
      const nLeaf = opts.mini ? Math.min(3, node.leaves.length) : node.leaves.length;
      for (let i = 0; i < nLeaf; i++) {
        const L = node.leaves[i];
        foliage.push(`<circle cx="${(ex + L.dx * s).toFixed(1)}" cy="${(ey + L.dy * s).toFixed(1)}" r="${(L.r * s).toFixed(1)}" fill="${pal[L.ci]}"/>`);
      }
      if (flowersOn && node.fl && nLeaf) {
        const L = node.leaves[0];
        foliage.push(`<circle cx="${(ex + L.dx * s).toFixed(1)}" cy="${(ey + (L.dy - 3) * s).toFixed(1)}" r="${(2.1 * s).toFixed(1)}" fill="#F5A8C4"/><circle cx="${(ex + L.dx * s).toFixed(1)}" cy="${(ey + (L.dy - 3) * s).toFixed(1)}" r="${(0.9 * s).toFixed(1)}" fill="#FFE08A"/>`);
      }
      if (fruitOn && node.fr && nLeaf > 1) {
        const L = node.leaves[1];
        foliage.push(`<circle cx="${(ex + L.dx * s).toFixed(1)}" cy="${(ey + L.dy * s + 2).toFixed(1)}" r="${(2.5 * s).toFixed(1)}" fill="#E8A33D"/>`);
      }
    }
    return t;
  }

  const trunkLen = 58 * (0.5 + 0.5 * vis);
  draw(root, 110, 226, root.delta, trunkLen);
  const grassSvg = grass.map((g) => `<path d="M${g.x.toFixed(1)} 228 q${g.lean.toFixed(1)} ${(-g.h).toFixed(1)} ${(g.lean * 1.6).toFixed(1)} ${(-g.h - 2).toFixed(1)}" stroke="#5DB75D" stroke-width="1.6" fill="none" stroke-linecap="round"/>`).join('');
  return `<svg viewBox="0 0 220 250" xmlns="http://www.w3.org/2000/svg" ${opts.attrs || ''}>
    <ellipse cx="110" cy="231" rx="56" ry="7" fill="#D9EBD4"/>
    <g class="${opts.pop ? 'tree-pop' : 'sway'}">${branches.join('')}${foliage.join('')}</g>
    ${grassSvg}
  </svg>`;
}

function sproutSVG(subject, minutes, opts = {}) {
  const p = Math.max(0.06, Math.min(1, minutes / 45));
  const stemH = 8 + 34 * p;
  const topY = 224 - stemH;
  const leafR = 4 + 7 * p;
  return `<svg viewBox="0 0 220 250" xmlns="http://www.w3.org/2000/svg" ${opts.attrs || ''}>
    <ellipse cx="110" cy="231" rx="56" ry="7" fill="#D9EBD4"/>
    <ellipse cx="110" cy="226" rx="17" ry="6.5" fill="#A9805B"/>
    <ellipse cx="110" cy="224.5" rx="13" ry="4.5" fill="#8D6A49"/>
    <g class="sway">
      <path d="M110 225 Q${108 - 3 * p} ${225 - stemH * 0.6} 110 ${topY}" stroke="#4E9E52" stroke-width="${(2 + 1.6 * p).toFixed(1)}" fill="none" stroke-linecap="round"/>
      <ellipse cx="${110 - leafR * 0.9}" cy="${topY - 2}" rx="${leafR}" ry="${leafR * 0.52}" fill="#6FBF63" transform="rotate(-32 ${110 - leafR * 0.9} ${topY - 2})"/>
      <ellipse cx="${110 + leafR * 0.9}" cy="${topY - 2}" rx="${leafR}" ry="${leafR * 0.52}" fill="#57AD52" transform="rotate(32 ${110 + leafR * 0.9} ${topY - 2})"/>
      ${p > 0.55 ? `<ellipse cx="110" cy="${topY - leafR * 0.8}" rx="${leafR * 0.62}" ry="${leafR * 0.36}" fill="#8FD483" transform="rotate(-4 110 ${topY - leafR * 0.8})"/>` : ''}
    </g>
  </svg>`;
}

/* ── sync engine (Supabase PostgREST, no SDK — same pattern as Nats Lifts) ── */
/* Device key (2026-10-10) — see the note in /lifts/app.js. Same origin, same
   storage key, so entering it in either app unlocks both on that device. */
const DK_LS = 'nats_device_key';
let DEVICE_KEY = (() => { try { return localStorage.getItem(DK_LS) || ''; } catch { return ''; } })();

async function sb(path, opts = {}) {
  if (!DEVICE_KEY) { const e = new Error('sb no device key'); e.status = 0; throw e; } // transient: keep the queue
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
   this exact row, so retrying it forever head-of-line blocks every session queued
   behind it. (That is precisely how Nats Lifts silently stopped syncing for a
   month.) Permanent failures get quarantined here instead, and surfaced. */
const isPermanent = (e) => e && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

function pushOp(op) {
  if (op.t === 'state') return sb('study_state', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([{ id: 1, data: STATE, updated_at: STATE.updatedAt }]) });
  if (op.t === 'session') return sb('study_sessions', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([op.row]) });
  if (op.t === 'delsession') return sb(`study_sessions?id=eq.${op.id}`, { method: 'DELETE' });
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
      // remove THIS op by identity, not shift() — a rapid saveState() may have
      // replaced the state marker mid-push (same lost-update guard as lifts)
      const idx = PENDING.indexOf(op);
      if (idx >= 0) PENDING.splice(idx, 1);
      save(LS.pending, PENDING);
    }
    if (!FAILED.length) save(LS.synced, new Date().toISOString());
  } catch {
    /* transient — the queue is intact and will be retried */
  } finally { flushing = false; setSync(syncState()); }
}

async function retrySync() {
  if (FAILED.length) {
    FAILED.forEach((f) => { if (f && f.op) PENDING.push(f.op); });
    FAILED = []; save(LS.failed, FAILED); save(LS.pending, PENDING);
  }
  toast('Backing up…');
  await pull();
  await flush();
  render();
  toast(syncState() === 'ok' ? 'All backed up ✓' : 'Still trying — your garden is safe on this phone 🌿');
}

async function pull() {
  try {
    const [stateRows, sesRows] = await Promise.all([
      sb('study_state?id=eq.1&select=data,updated_at'),
      sb('study_sessions?select=*'),
    ]);
    const stateQueued = PENDING.some((p) => p.t === 'state');
    if (stateRows && stateRows.length && !stateQueued) {
      const remote = stateRows[0];
      if (!STATE.subjects.length || (remote.updated_at || '') > (STATE.updatedAt || '')) { STATE = remote.data; save(LS.state, STATE); }
    }
    const delIds = new Set(PENDING.filter((p) => p.t === 'delsession').map((p) => p.id));
    const pendingAddIds = new Set(PENDING.filter((p) => p.t === 'session').map((p) => p.row.id));
    const rows = sesRows || [];
    // SAFETY: an empty cloud table against a phone full of sessions is never
    // "she deleted everything" — it's a rotated key, a wiped table, or a restored
    // project. Keep the phone's copy and push it back up, rather than deleting
    // months of study history to match an empty cloud.
    if (!rows.length && SESSIONS.length) {
      SESSIONS = SESSIONS.filter((r) => !delIds.has(r.id));
      SESSIONS.forEach((r) => { if (!pendingAddIds.has(r.id)) PENDING.push({ t: 'session', row: r }); });
    } else {
      const map = new Map();
      rows.forEach((r) => map.set(r.id, r));
      SESSIONS.forEach((r) => { if (!map.has(r.id) && pendingAddIds.has(r.id)) map.set(r.id, r); });
      SESSIONS = [...map.values()].filter((r) => !delIds.has(r.id));
    }
    persistAll();
    if (!PENDING.length && !FAILED.length) save(LS.synced, new Date().toISOString());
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
   A coloured dot is not a warning. If her study history has stopped reaching the
   cloud she gets told in plain words, above everything, with a way out. */
const daysSince = (iso) => (iso ? Math.floor((Date.now() - Date.parse(iso)) / 864e5) : null);
function syncWarning() {
  const stale = daysSince(load(LS.synced, null));
  if (FAILED.length) return `⚠️ ${FAILED.length} session${FAILED.length === 1 ? '' : 's'} couldn't back up to the cloud. Nothing is lost — it's all still on this phone.`;
  if (!navigator.onLine && PENDING.length) return `📴 Offline — ${PENDING.length} change${PENDING.length === 1 ? '' : 's'} saved on this phone, they'll back up automatically.`;
  if (PENDING.length && stale !== null && stale >= 2) return `⚠️ Not backed up for ${stale} days. ${PENDING.length} change${PENDING.length === 1 ? '' : 's'} waiting.`;
  if (PENDING.length && stale === null && SESSIONS.length) return '⚠️ Never backed up to the cloud yet.';
  return '';
}
function updateSyncBar() {
  const el = document.getElementById('syncbar'); if (!el) return;
  // never intrude on a running focus session — that screen is deliberately calm
  const msg = (ACTIVE && location.hash.startsWith('#focus/')) ? '' : syncWarning();
  if (!msg) { el.hidden = true; el.innerHTML = ''; return; }
  el.innerHTML = `<span>${esc(msg)}</span><button onclick="location.hash='#settings'">Fix ›</button>`;
  el.hidden = false;
}

/* ── toast & leaf burst ── */
let toastTimer = null;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}
function leafBurst(big) {
  const cv = $('#leaves'); const ctx = cv.getContext('2d');
  cv.width = innerWidth; cv.height = innerHeight; cv.hidden = false;
  const colors = ['#6FBF63', '#57AD52', '#8FD483', '#4CAF7D', '#F5A8C4'];
  const parts = Array.from({ length: big ? 110 : 55 }, () => ({
    x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.4,
    vx: (Math.random() - 0.5) * 1.8, vy: 1.4 + Math.random() * 2.4,
    rx: 4 + Math.random() * 5, ry: 2 + Math.random() * 2.5,
    rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.14,
    sway: Math.random() * Math.PI * 2,
    color: colors[(Math.random() * colors.length) | 0],
  }));
  const t0 = Date.now();
  (function tick() {
    ctx.clearRect(0, 0, cv.width, cv.height);
    parts.forEach((p) => {
      p.sway += 0.05; p.x += p.vx + Math.sin(p.sway) * 0.8; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
      ctx.fillStyle = p.color; ctx.beginPath(); ctx.ellipse(0, 0, p.rx, p.ry, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    });
    if (Date.now() - t0 < (big ? 3200 : 2300)) requestAnimationFrame(tick);
    else cv.hidden = true;
  })();
}

/* ── focus timer engine ── */
const elapsedMs = () => (ACTIVE ? ACTIVE.accumMs + (ACTIVE.running ? Date.now() - ACTIVE.lastResume : 0) : 0);

let wakeLock = null;
async function acquireWake() { try { wakeLock = await navigator.wakeLock.request('screen'); } catch { /* not supported — fine */ } }
function releaseWake() { try { wakeLock && wakeLock.release(); } catch { } wakeLock = null; }

function startFocus(id) {
  if (ACTIVE) { location.hash = `#focus/${ACTIVE.subjectId}`; return; }
  ACTIVE = { subjectId: id, startedAt: new Date().toISOString(), accumMs: 0, running: true, lastResume: Date.now(), distractions: 0, awayPause: false };
  save(LS.active, ACTIVE);
  acquireWake();
  DIM_LAST = Date.now();
  location.hash = `#focus/${id}`;
}
function pauseActive(auto) {
  if (!ACTIVE || !ACTIVE.running) return;
  ACTIVE.accumMs += Date.now() - ACTIVE.lastResume;
  ACTIVE.running = false;
  if (auto) { ACTIVE.distractions++; ACTIVE.awayPause = true; }
  save(LS.active, ACTIVE);
  if (!auto) render();
}
function resumeActive() {
  if (!ACTIVE || ACTIVE.running) return;
  ACTIVE.running = true; ACTIVE.lastResume = Date.now(); ACTIVE.awayPause = false;
  save(LS.active, ACTIVE);
  acquireWake(); DIM_LAST = Date.now();
  render();
}
function togglePauseBtn() { if (!ACTIVE) return; if (ACTIVE.running) pauseActive(false); else resumeActive(); }

function finishFocus(silent) {
  if (!ACTIVE) return;
  const mins = Math.floor(elapsedMs() / 60000);
  const subj = getSubject(ACTIVE.subjectId);
  const wasToday = todayMin();
  if (mins >= 1) {
    const row = {
      id: uuid(), subject_id: ACTIVE.subjectId, started_at: ACTIVE.startedAt,
      minutes: mins, distractions: ACTIVE.distractions, logged_at: todayISO(),
    };
    SESSIONS.push(row);
    PENDING.push({ t: 'session', row });
  }
  const backTo = ACTIVE.subjectId;
  ACTIVE = null; releaseWake(); hideDim();
  persistAll(); flush();
  if (silent) return;
  location.hash = `#subject/${backTo}`;
  if (mins >= 1) {
    const goalHit = wasToday < STATE.goalMin && wasToday + mins >= STATE.goalMin;
    if (goalHit && load(LS.celebrated, '') !== todayISO()) {
      save(LS.celebrated, todayISO());
      leafBurst(true);
      setTimeout(() => toast(`Daily goal grown — ${fmtDur(STATE.goalMin)} 🌟`), 300);
    } else {
      leafBurst(false);
      toast(`+${fmtDur(mins)} — your ${subj ? subj.name : ''} tree grew 🌿`);
    }
  } else {
    toast('Under a minute — that one stays a seed 🌱');
  }
}
function discardFocus() {
  if (!ACTIVE) return;
  if (!confirm('Discard this session? Only logged time grows the tree.')) return;
  const backTo = ACTIVE.subjectId;
  ACTIVE = null; releaseWake(); hideDim(); persistAll();
  location.hash = `#subject/${backTo}`;
  toast('Session discarded 🍂');
}

/* strict focus: leaving the app pauses growth instantly */
document.addEventListener('visibilitychange', () => {
  if (!ACTIVE) return;
  if (document.hidden) {
    if (STATE.strict && ACTIVE.running) pauseActive(true);
  } else {
    acquireWake();
    render();
  }
});

/* ── dim (battery saver on long sessions) ── */
let DIM_LAST = Date.now();
let dimShown = false;
function showDim() {
  const d = $('#dim'); if (!d || dimShown) return;
  dimShown = true; d.hidden = false;
  requestAnimationFrame(() => d.classList.add('on'));
}
function hideDim() {
  const d = $('#dim'); if (!d || !dimShown) return;
  dimShown = false; d.classList.remove('on');
  setTimeout(() => { if (!dimShown) d.hidden = true; }, 850);
}
document.addEventListener('pointerdown', () => { DIM_LAST = Date.now(); if (dimShown) hideDim(); });

/* ── 1s tick: timer text, live tree growth, dim ── */
let lastTreeMin = -1;
setInterval(() => {
  if (!ACTIVE || !location.hash.startsWith('#focus/')) { if (dimShown) hideDim(); return; }
  const ms = elapsedMs();
  const timerEl = $('#f-timer'); if (timerEl) timerEl.textContent = fmtClock(ms);
  const liveEl = $('#f-live-min'); if (liveEl) liveEl.textContent = fmtDur(Math.floor(ms / 60000));
  const dimTime = $('#dim-time'); if (dimTime) dimTime.textContent = fmtClock(ms);
  // live growth: re-render the tree once per whole minute of the session
  const subj = getSubject(ACTIVE.subjectId);
  const liveMin = totalMin(ACTIVE.subjectId) + Math.floor(ms / 60000);
  if (subj && liveMin !== lastTreeMin) {
    lastTreeMin = liveMin;
    const stage = $('#f-tree');
    if (stage) stage.innerHTML = treeSVG(subj, liveMin) + `<div class="tier-chip">${tierFor(liveMin).emoji} ${esc(tierFor(liveMin).name)}</div>`;
  }
  if (ACTIVE.running && !document.hidden && Date.now() - DIM_LAST > 30000) showDim();
}, 1000);

/* ── views ── */
const MSGS = [
  'Your garden grows while you focus 🌿',
  'One session at a time — roots first, then branches 💚',
  'Insta will still be there. Your tree won’t wait 😌',
  'Deep work = deep roots 🌱',
  'Small minutes become mighty trees ✨',
  'Water it daily and watch it change 🌸',
  'Future you is sitting in this shade 🌳',
  'Focus is the sunlight. You’ve got this ☀️',
];
function dayOfYear() { const d = new Date(); return Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5); }

function topBar() {
  return `<div class="top">
    <div class="brand">Nats <span class="sprout">Study</span> 🌱</div>
    <div class="top-actions">
      <span class="sync-dot${SYNC_STATE === 'ok' ? '' : ' ' + SYNC_STATE}"></span>
      <button class="icon-btn" onclick="location.href='../'" aria-label="Nat's hub">🏡</button>
      <button class="icon-btn" onclick="location.hash='#settings'" aria-label="Settings">⚙️</button>
    </div>
  </div>`;
}
function backRow(title, sub, backHash, right = '') {
  return `<div class="back-row">
    <button class="back-btn" onclick="location.hash='${backHash}'" aria-label="Back">←</button>
    <div class="grow"><h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
    ${right}
  </div>`;
}

function viewHome() {
  const goal = STATE.goalMin, today = todayMin();
  const pct = Math.min(1, goal ? today / goal : 0);
  const C = 2 * Math.PI * 46;
  const now = new Date();
  const dateStr = `${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}`;
  const subs = subjects();
  const tSessions = todaySessions();

  const hero = `<div class="hero">
    <div class="left">
      <div class="hi">Hey Nats 🌿</div>
      <div class="date">${dateStr}</div>
      <div class="msg">${MSGS[dayOfYear() % MSGS.length]}</div>
      <div class="stats">
        <div class="stat"><b>${streak()}</b><span>day streak</span></div>
        <div class="stat"><b>${fmtDur(allTimeMin())}</b><span>all time</span></div>
      </div>
    </div>
    <div class="ring-wrap">
      <svg width="108" height="108" viewBox="0 0 108 108">
        <circle class="ring-bg" cx="54" cy="54" r="46" fill="none" stroke-width="9"/>
        <circle class="ring-fg" cx="54" cy="54" r="46" fill="none" stroke-width="9" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - pct)).toFixed(1)}"/>
      </svg>
      <div class="ring-label"><div><b>${fmtDur(today)}</b><span>of ${fmtDur(goal)}</span></div></div>
    </div>
  </div>`;

  const todayList = tSessions.length ? `<div class="section-title">Today</div>
    <div class="today-list">${tSessions.slice(0, 6).map((s) => {
      const subj = getSubject(s.subject_id);
      const at = new Date(s.started_at);
      return `<div class="today-row"><span class="t-name">${esc(subj ? subj.name : '?')}</span><span class="t-time">${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}</span><span class="t-min">+${fmtDur(s.minutes)}</span></div>`;
    }).join('')}</div>` : '';

  const garden = subs.length
    ? `<div class="section-title">Your garden <span class="hint">${subs.length} tree${subs.length === 1 ? '' : 's'}</span></div>
      <div class="garden">
        ${subs.map((s) => {
          const tot = totalMin(s.id), td = todayMinFor(s.id);
          return `<button class="tree-card" onclick="location.hash='#subject/${s.id}'">
            ${td > 0 ? `<span class="today-chip">+${fmtDur(td)}</span>` : ''}
            <div class="sky">${treeSVG(s, tot, { mini: true })}</div>
            <div class="name">${esc(s.name)}</div>
            <div class="meta">${tierFor(tot).emoji} ${tierFor(tot).name} · ${fmtDur(tot)}</div>
          </button>`;
        }).join('')}
        <button class="plant-card" onclick="location.hash='#plant'"><span><span class="plus">＋</span><br>Plant a subject</span></button>
      </div>`
    : `<div class="empty">
        <div class="art">🌱</div>
        <h2>Plant your first subject</h2>
        <p>Every subject grows its own tree.<br>Focus sessions are the water — watch your garden come alive.</p>
        <button class="btn-main" onclick="location.hash='#plant'">Plant a subject 🌱</button>
      </div>`;

  return topBar() + hero + weekStripHTML() + todayList + garden;
}

function viewPlant() {
  return backRow('Plant a subject', 'It grows a tree of its own', '#') + `
    <div class="card">
      <label class="field-label" for="plant-name">What are you studying?</label>
      <input id="plant-name" class="text-input" placeholder="e.g. Anatomy, Maths, Psych…" maxlength="40" autocomplete="off">
      <button class="btn-main" onclick="plantGo()">Plant it 🌱</button>
    </div>
    <p class="note" style="text-align:center">Each subject grows into its own unique tree —<br>no two are ever shaped the same.</p>`;
}
function plantGo() {
  const inp = $('#plant-name'); const name = (inp.value || '').trim();
  if (!name) { toast('Give it a name first 🌱'); inp.focus(); return; }
  const s = { id: uuid(), name, seed: uuid(), createdAt: new Date().toISOString() };
  STATE.subjects.push(s);
  saveState();
  location.hash = `#subject/${s.id}`;
  toast(`${name} planted 🌱`);
}

function viewSubject(id) {
  const s = getSubject(id);
  if (!s || s.archived) { location.hash = ''; return ''; }
  const tot = totalMin(id);
  const tier = tierFor(tot);
  const next = nextMilestone(tot);
  const sess = sessionsFor(id).sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)));
  return backRow(esc(s.name), `${tier.emoji} ${tier.name} · ${fmtDur(tot)} grown`, '#',
    `<button class="pill-btn" onclick="location.hash='#editsub/${id}'">✏️</button>`) + `
    <div class="tree-stage">${treeSVG(s, tot)}<div class="tier-chip">${tier.emoji} ${esc(tier.name)}</div></div>
    ${next ? `<div class="milestone">Next: <b>${next.emoji} ${esc(next.name)}</b> in ${fmtDur(next.minLeft)} of focus</div>` : `<div class="milestone">✨ Fully grown — a legend of the garden</div>`}
    <button class="grow-btn" onclick="startFocus('${id}')">▶ &nbsp;Start growing</button>
    <div class="stat-grid">
      <div class="stat-box"><b>${fmtDur(todayMinFor(id))}</b><span>today</span></div>
      <div class="stat-box"><b>${fmtDur(tot)}</b><span>total</span></div>
      <div class="stat-box"><b>${sess.length}</b><span>sessions</span></div>
      <div class="stat-box"><b>${fmtDur(bestDayMin(id))}</b><span>best day</span></div>
    </div>
    ${sess.length ? `<div class="section-title">Recent sessions</div>
      <div class="sess-list">${sess.slice(0, 6).map((x) => `<div class="sess-row">
        <span class="s-date">${fmtDate(x.logged_at)}</span>
        <span class="s-min">+${fmtDur(x.minutes)}</span>
        ${x.distractions ? `<span class="s-slips">🍂 ${x.distractions} slip${x.distractions === 1 ? '' : 's'}</span>` : ''}
      </div>`).join('')}</div>` : ''}`;
}

function viewEditSub(id) {
  const s = getSubject(id);
  if (!s) { location.hash = ''; return ''; }
  return backRow('Edit subject', esc(s.name), `#subject/${id}`) + `
    <div class="card">
      <label class="field-label" for="edit-name">Name</label>
      <input id="edit-name" class="text-input" value="${esc(s.name)}" maxlength="40" autocomplete="off">
      <button class="btn-main" onclick="saveSubjectEdit('${id}')">Save</button>
    </div>
    <button class="btn-ghost btn-danger" onclick="archiveSubject('${id}')">Remove from garden 🍂</button>
    <p class="note" style="text-align:center">Removing hides the tree — its history is kept safe.</p>`;
}
function saveSubjectEdit(id) {
  const s = getSubject(id); if (!s) return;
  const name = ($('#edit-name').value || '').trim();
  if (!name) { toast('It needs a name 🌱'); return; }
  s.name = name; saveState();
  location.hash = `#subject/${id}`;
  toast('Saved ✓');
}
function archiveSubject(id) {
  const s = getSubject(id); if (!s) return;
  if (!confirm(`Remove ${s.name} from your garden? Its tree and history are kept, just tucked away.`)) return;
  s.archived = true; saveState();
  location.hash = '';
  toast(`${s.name} tucked away 🍂`);
}

function viewFocus(id) {
  const s = getSubject(id);
  if (!s || !ACTIVE || ACTIVE.subjectId !== id) { location.hash = s ? `#subject/${id}` : ''; return ''; }
  const ms = elapsedMs();
  const liveMin = totalMin(id) + Math.floor(ms / 60000);
  lastTreeMin = liveMin;
  const away = ACTIVE.awayPause ? `<div class="away">
      <div><div class="a-emoji">🍂</div>
      <h2>Growth paused</h2>
      <p>You left, so the tree stopped growing.<br>Scrolling doesn’t water anything 😌<br>${ACTIVE.distractions} slip${ACTIVE.distractions === 1 ? '' : 's'} this session.</p>
      <button onclick="resumeActive()">Keep growing 🌿</button></div>
    </div>` : '';
  return `<div class="focus">
    <div style="height:14px"></div>
    <div class="f-subject">${esc(s.name)}</div>
    <div class="f-timer" id="f-timer">${fmtClock(ms)}</div>
    <div class="f-state${ACTIVE.running ? '' : ' paused'}">${ACTIVE.running ? 'Growing 🌿' : 'Paused ⏸'}</div>
    <div class="tree-stage" id="f-tree">${treeSVG(s, liveMin)}<div class="tier-chip">${tierFor(liveMin).emoji} ${esc(tierFor(liveMin).name)}</div></div>
    <div class="f-live">This session: <b id="f-live-min">${fmtDur(Math.floor(ms / 60000))}</b>${ACTIVE.distractions ? ` · <span style="color:var(--amber)">🍂 ${ACTIVE.distractions} slip${ACTIVE.distractions === 1 ? '' : 's'}</span>` : ''}</div>
    <div class="f-controls">
      <button class="f-btn${ACTIVE.running ? ' warn' : ' primary'}" onclick="togglePauseBtn()">${ACTIVE.running ? '⏸ Pause' : '▶ Resume'}</button>
      <button class="f-btn primary" onclick="finishFocus()">✔ Finish</button>
    </div>
    <button class="f-discard" onclick="discardFocus()">discard session</button>
    ${ACTIVE.running ? '<p class="note" style="margin-top:10px">Leave the phone here and let it grow —<br>the screen dims by itself to save battery 🌙</p>' : ''}
  </div>${away}`;
}

function viewSettings() {
  const last = load(LS.synced, null);
  return backRow('Settings', 'Nats Study', '#') + `
    <div class="card">
      <label class="field-label">Daily goal</label>
      <div class="stepper">
        <button onclick="goalAdj(-30)">−</button>
        <div class="val">${fmtDur(STATE.goalMin)}</div>
        <button onclick="goalAdj(30)">＋</button>
      </div>
    </div>
    <div class="card">
      <div class="toggle-row">
        <div class="t-text"><b>Strict focus 🍃</b>
          <span>Leaving the app pauses growth instantly — time on Insta or TikTok never counts. Turn off if you study from books with the phone locked.</span>
        </div>
        <label class="switch"><input type="checkbox" ${STATE.strict ? 'checked' : ''} onchange="toggleStrict(this.checked)"><span class="knob"></span></label>
      </div>
    </div>
    <div class="card">
      <div class="set-row"><div><b>Cloud backup</b><span class="hint">${esc(syncLine())}${last ? ` · last backup ${fmtDate(last.slice(0, 10))}` : ' · never backed up yet'}</span></div>
        <span class="sync-dot${syncState() === 'ok' ? '' : ' ' + syncState()}"></span></div>
      <div class="set-row"><div><b>Back up now</b><span class="hint">Push everything on this phone to the cloud</span></div>
        <button class="pill-btn" onclick="retrySync()">Back up</button></div>
      <div class="set-row"><div><b>Download my garden</b><span class="hint">Saves a file with every subject and focus session</span></div>
        <button class="pill-btn" onclick="exportData()">Download</button></div>
    </div>
    <button class="btn-ghost" onclick="location.href='../'">🏡 Back to Nat’s hub</button>`;
}
function syncLine() {
  const st = syncState();
  if (st === 'ok') return 'All backed up ✓';
  if (st === 'error') return `${FAILED.length} session${FAILED.length === 1 ? '' : 's'} the cloud refused — all still safe on this phone`;
  if (st === 'offline') return 'Offline — saved on this phone, will back up later';
  return `${PENDING.length} change${PENDING.length === 1 ? '' : 's'} waiting to back up`;
}
function exportData() {
  // Everything, including anything still queued or rejected — a backup that
  // quietly skips the un-synced rows is exactly the backup you don't want.
  const payload = { app: 'nats-study', exportedAt: new Date().toISOString(), state: STATE, sessions: SESSIONS, pending: PENDING, failed: FAILED };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `nats-study-backup-${todayISO()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Backup saved 💾');
}
function goalAdj(d) {
  STATE.goalMin = Math.max(30, Math.min(960, (STATE.goalMin || 540) + d));
  saveState(); render();
}
function toggleStrict(v) { STATE.strict = !!v; saveState(); toast(v ? 'Strict focus on 🍃' : 'Strict focus off'); }

/* ── device-key lock: shown until this device has a key the database accepts.
   Never hides a running focus session (the timer view wins). ── */
const KEY_LEN = 12;
let pinEntry = '', pinErr = '', pinBusy = false;
function renderLock() {
  const dots = Array.from({ length: KEY_LEN }, (_, i) => `<span class="pin-dot${i < pinEntry.length ? ' filled' : ''}"></span>`).join('');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫']
    .map((k) => k === '' ? '<span class="pin-key ghost"></span>' : `<button class="pin-key" onclick="pinPress('${k}')">${k}</button>`).join('');
  return `<div class="lock">
    <div class="lock-heart">🌱📚</div>
    <div class="lock-title">Nats <span class="heart">Study</span></div>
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
      DEVICE_KEY = key;
      try { localStorage.setItem(DK_LS, key); } catch {}
      render();
      // Rows an older app version had rejected (before it had the key) go back in the queue.
      if (FAILED.length) { FAILED.forEach((f) => { if (f && f.op) PENDING.push(f.op); }); FAILED = []; save(LS.failed, FAILED); save(LS.pending, PENDING); }
      await pull(); render(); await flush(); render();
      return;
    }
    if (!pinErr) pinErr = "That key didn't work — try again";
    if (navigator.vibrate) navigator.vibrate(200);
  }
  render();
}

/* ── router ── */
let lastRenderKey = null;
function render() {
  const h = location.hash.replace(/^#\/?/, '');
  updateSyncBar();
  if (!DEVICE_KEY && !ACTIVE) { $('#app').innerHTML = renderLock(); lastRenderKey = '__lock'; return; }
  // an active session always pulls you back to it
  if (ACTIVE && !h.startsWith('focus/')) {
    location.hash = `#focus/${ACTIVE.subjectId}`;
    return;
  }
  let html = '';
  if (h.startsWith('subject/')) html = viewSubject(h.slice(8));
  else if (h.startsWith('editsub/')) html = viewEditSub(h.slice(8));
  else if (h.startsWith('focus/')) html = viewFocus(h.slice(6));
  else if (h === 'plant') html = viewPlant();
  else if (h === 'settings') html = viewSettings();
  else html = viewHome();
  if (html === '') return; // view redirected
  $('#app').innerHTML = html;
  if (location.hash !== lastRenderKey) window.scrollTo(0, 0);
  lastRenderKey = location.hash;
}

window.addEventListener('hashchange', render);
window.addEventListener('online', () => { flush(); });
window.addEventListener('offline', () => setSync('offline'));

/* ── boot ── */
(function boot() {
  // a session left running for 14h+ was clearly forgotten — bank what it earned
  if (ACTIVE && Date.now() - Date.parse(ACTIVE.startedAt) > 14 * 3600e3) {
    finishFocus(true);
  }
  if (ACTIVE) acquireWake();
  render();
  // BUG FIX: boot never flushed. A session queued while offline sat in PENDING
  // until she happened to finish another one — sometimes for weeks, and it only
  // ever lived on this phone until then.
  pull().then(() => { render(); return flush(); }).then(render);
  setInterval(pull, 5 * 60e3);
  setInterval(() => { if (navigator.onLine && PENDING.length) flush(); }, 60e3);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => { });
})();
