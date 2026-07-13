# Nat's ✨

Nats' personal app suite — a hub page with an app per life area, each installable to her home screen with its own icon.

**Live:** https://jaderiley.github.io/nats/ (repo renamed from `nats-lifts` 2026-07-13 — the old `/nats-lifts/` URL is dead; home-screen icons must be re-added)

| App | Path | Vibe | What it is |
|---|---|---|---|
| Hub | `/` | cream | Launcher page linking every app, with live mini-stats |
| Nats Lifts 💪 | `/lifts/` | pink | Gym tracker — weekly split, session mode, progressive overload (PIN 7247) |
| Nats Study 🌱 | `/study/` | green | Study garden — a procedurally-grown tree per subject, focus timer, daily goal |

## Stack
- Static PWAs (no build step), hosted on **GitHub Pages** (push to `main` = deploy, zero cost, no Vercel budget).
- Storage is **localStorage-first** (instant + offline) with background sync to **Supabase** project `nats-lifts` (`vvwcoixzelxabsoopfgi`, org Jade, free tier). Tables: `plan`, `logs`, `sessions` (lifts) + `study_state`, `study_sessions` (study) — anon RLS by design (single-user, non-sensitive).
- Each app has its **own** `manifest.webmanifest` + `sw.js` scoped to its folder, so each gets its own home-screen icon and offline cache. **Bump `VERSION` in the app's `sw.js` whenever its files change.**

## Nats Study mechanics
- Each subject = a seeded procedural SVG tree (`treeSVG` in `study/app.js`). The full branch skeleton is generated from the subject's seed; total focused minutes reveal it progressively — the tree grows into a predetermined, unique shape. Tiers: Just planted → Sprout → Seedling → Sapling → Blossoming (20h, flowers) → Flourishing → Mighty (45h+, fruit) → Ancient.
- **Strict focus** (default on): leaving the app auto-pauses the timer and counts a "slip" — Insta/TikTok time never counts. A web app can't literally block other apps; this is the Forest-style incentive version. Toggle off in settings for phone-locked book study (timer then runs on wall clock).
- Daily goal (default 9h) with progress ring + streak (≥15 min/day). Screen wake-lock during sessions, auto-dim after 90s to save battery.

## Notes
- Her lifts plan is editable in-app — code pushes are only needed for feature changes.
- Supabase free tier pauses after ~7 days idle; apps keep working locally and re-sync after a dashboard restore.
- Both apps share the origin's localStorage (`nl_*` = lifts, `ns_*` = study); the hub reads both for its mini-stats.
