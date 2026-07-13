# Nats Lifts 💪

Personal gym tracker for Nats — weekly split, ordered exercise lists, workout session mode, and per-exercise weight history for progressive overload.

**Live:** https://jaderiley.github.io/nats-lifts/

## Stack
- Static PWA (no build step): `index.html` + `styles.css` + `app.js`, hosted on **GitHub Pages** (push to `main` = deploy, zero cost, no Vercel budget).
- Storage is **localStorage-first** (instant + works offline in the gym) with background sync to **Supabase** project `nats-lifts` (`vvwcoixzelxabsoopfgi`, org Jade, free tier). Tables: `plan`, `logs`, `sessions` — anon RLS policies by design (single-user app, non-sensitive data).
- `sw.js` caches the shell for offline; **bump `VERSION` in sw.js whenever app files change.**

## Notes
- Her whole plan (day focuses, exercise order, time estimates) is editable in-app — code pushes are only needed for feature changes.
- Monday's exercise list came from Nats; Tue–Fri were seeded with sensible defaults for her to tweak in Edit mode.
- Supabase free tier pauses after ~7 days with no traffic; she trains ~6 days/week so it stays warm. If it ever pauses (e.g. a long holiday), the app keeps working locally and re-syncs — restore the project in the Supabase dashboard.
