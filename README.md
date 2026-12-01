<div align="center">

<img src="public/icon-192.png" width="96" alt="EnderChest" />

# EnderChest

**Move files and text between devices with a code. No account, no cables, no install.**

Express + React · Supabase (Postgres, Realtime) · private Google Drive storage · Google AI Studio / Cloud Run

**Live:** https://enderchest.ai.studio

</div>

---

Drop files and notes into a *chest* on one device, then open it anywhere with its code, a 6-digit PIN or a QR scan.

## Features
**Users:** strong codes + optional password · PIN and one-time QR join · live sync across devices · any file size (8 MB parts, offline resume) · notes with highlighting, version history and conflict-safe editing · secret burn-after-reading notes · burn-after-N-downloads and expiring files · optional end-to-end encryption · public-computer mode · device list with remote sign-out · view/edit/upload-only share links · activity feed · chat · direct device-to-device transfer (WebRTC) · previews, print, ZIP, photos→PDF · trash · installable PWA with share target and push · English and বাংলা.

**Admin (`/admin`):** visitor/storage/chest dashboard with charts · events explorer with CSV export · storage page with live Google Drive usage · chest management (freeze, quota, sign out, delete) · reports and blocks · error log · live settings · audit log.

## Architecture
```
React (Vite) ──/api──▶ Express ──▶ Supabase Postgres (RLS on, browser roles revoked)
   │                     └──────▶ Google Drive (private folder; parts verified server-side)
   ├── PUT parts straight to Drive upload sessions
   ├── GET parts via short-lived signed links streamed by the server
   └── live sync ◀── Supabase Realtime broadcast ("something changed" pings, no data)
```

## Project structure
```
server/   Express entry, Web Request/Response adapter, routes, API handlers, server libs (Drive storage, sessions, analytics)
src/      React app: user app, admin panel, browser modules (uploads, encryption, live sync, WebRTC, PWA, i18n)
shared/   pure helpers used by both sides (codes, crypto, ZIP, PDF, highlighting)
supabase/ database schema
public/   icons, manifest, service worker
tests/    node:test suite
docs/     setup & deployment
```

## Getting started
```bash
npm install
cp .env.example .env   # fill in (see docs/SETUP.md)
npm run dev            # http://localhost:3000
```

| Script | Does |
|---|---|
| `npm run dev` | Dev server (Express + Vite) |
| `npm run build` / `npm start` | Production build / run |
| `npm test` | Unit tests |
| `npm run smoke -- <url>` | 38 live end-to-end checks |
| `npm run vapid` | Generate web-push keys |

Deployment: **[docs/SETUP.md](docs/SETUP.md)**.
