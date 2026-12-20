<div align="center">

# Vigil

**Self-hosted Discord moderation, logging, and community management in a single Node.js process.**

[![CI](https://github.com/francLunevro/Vigil/actions/workflows/ci.yml/badge.svg)](https://github.com/francLunevro/Vigil/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-798%20passing-3fb950)](#testing--development)
[![Node](https://img.shields.io/badge/Node.js-22.13%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2?logo=discord.js&logoColor=white)](https://discord.js.org)
[![License](https://img.shields.io/badge/license-AGPL--3.0-5865F2)](LICENSE)

[Dashboard](#dashboard) · [Features](#features) · [Quick Start](#quick-start) · [Configuration](#configuration) · [Architecture](#architecture--data) · [Security & Privacy](#security--privacy) · [Contributing](#contributing)

</div>

---

Vigil is a self-hosted Discord bot built to replace a stack of paywalled bots with one predictable deployment: a single Node.js process, one SQLite database, and a built-in React web dashboard. No Redis cluster, no external database host, and no gated features.

Every command runs through the same shared pipeline for both slash (`/`) and prefix (`;` by default, configurable per server) invocation—same cooldowns, same role-hierarchy checks, and same permission model.

## At a Glance

| Area | Current v2.0.0 implementation |
|---|---|
| **Commands** | 77 slash command definitions (24 without a Discord default member-permission restriction), with matching prefix support |
| **Event Logging** | 18 toggleable categories routable to separate channels, plus searchable message edit/delete history |
| **Web Dashboard** | 37 React/Vite screens served from the bot's Express process (with `DASHBOARD_UI=legacy` fallback) |
| **Storage** | SQLite via `better-sqlite3` — 58 application tables (+ `schema_migrations`), 48 named indexes, 46 versioned migrations |
| **Test Suite** | 798 automated tests across 71 test files, tested on Node 22, 24, and 26 in GitHub Actions |
| **Runtime** | Node.js `>=22.13.0` (Docker image runs pinned `node:24-slim`), 7 direct production dependencies |
| **License** | [GNU AGPL-3.0-or-later](LICENSE) |

---

## Dashboard

Vigil serves its React dashboard directly from the bot process. Sign in with the owner password or issue revocable, guild-scoped Discord staff access tokens (`/dashaccess`).

<p align="center">
  <img src="docs/screenshots/overview.png" alt="Vigil React dashboard overview showing server member counts, active moderation cases, open tickets, pending appeals, recent member activity, and daily join/leave snapshots" width="100%">
</p>

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/moderation.png" alt="Moderation cases table with search, action/status filters, and case records">
      <br><sub><strong>Moderation Cases</strong> — Searchable case ledger, active warnings, and member moderation tools.</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/automod.png" alt="AutoMod rules configuration with expanded message spam rule, thresholds, timeouts, and channel/role exemptions">
      <br><sub><strong>AutoMod</strong> — Message spam, mass mentions, caps, invites, links, and word/regex filters with channel and role exemptions.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/logging.png" alt="Logging settings routing 18 Discord event categories to dedicated log channels">
      <br><sub><strong>Log Routing</strong> — Independent channel routing and toggles across all 18 Discord event categories.</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/tickets.png" alt="Support tickets queue showing open and closed tickets with SLA response-time tracking">
      <br><sub><strong>Tickets & SLA</strong> — Multi-type ticket panels, staff claiming, transcripts, and response-time SLA tracking.</sub>
    </td>
  </tr>
</table>

<details>
<summary>View sign-in screen (password and Discord staff token authentication)</summary>
<br>
<p align="center">
  <img src="docs/screenshots/login.png" alt="Vigil dashboard sign-in card with Password and Discord ID token tabs" width="760">
</p>
</details>

*All screenshots above were captured directly from the running v2.0.0 React dashboard using synthetic demonstration data.*

---

## Features

### Moderation & Case Management
- **Core actions:** `/warn`, `/timeout`, `/kick`, `/ban`, `/tempban`, `/unban`, `/purge`, `/slowmode`, `/lock`, `/unlock`, and `/temprole` with confirmation prompts and persistent case numbering.
- **Case ledger & member files:** `/history`, `/case`, `/reason`, `/memberfile`, and private staff notes.
- **Hierarchy & authorization:** Enforces Discord role hierarchy on actor vs. target, blocks self-assignable roles with dangerous permissions, and revalidates permissions on persistent confirmation buttons and modals.
- **Escalation & recovery:** Configurable warning thresholds, anti-raid lockdown (`/raidmode`), restart-safe scheduled unbans and temporary role expirations, and staff-reviewed ban appeals.

### AutoMod & Anti-Raid
- Configurable detection rules for message spam, mass mentions, excessive capitals, Discord invites, links, and custom word/regex filters.
- ReDoS-guarded regex validation (`src/regexGuard.js`) and hostname-level URL allowlisting.
- Channel inclusion/exclusion rules and exempt role lists.

### Event Logging & Searchable Archive
- **18 event categories** routed per server to a default channel or dedicated per-category channels: messages, moderation, bans, members, roles, channels, server updates, voice, threads, emojis, stickers, invites, webhooks, stages, scheduled events, AutoMod, applications, and boosts.
- Optional searchable message edit/delete archive scoped to configured tracked channels with automatic age-based pruning (`MESSAGE_LOG_RETENTION_DAYS`).

### Tickets, Community & Voice
- **Support tickets:** Multi-type ticket panels with intake questions, claiming, inactivity timeouts, transcripts, ratings, and SLA breach tracking.
- **Temporary voice channels:** Join-to-create voice channels with owner controls (rename, limit, lock/unlock, kick, block/unblock, transfer, delete) persisted across restarts, plus 24/7 voice presence channels.
- **Community utilities:** Reaction roles, dropdown role menus, restart-safe timed giveaways and polls (including pseudonymized anonymous polls), scheduled posts, custom commands, autoresponders, welcome/goodbye messages, invite tracking, server stat counters, reminders, and member reports.

### Web Dashboard & Scoped API
- **Live workspace:** Server-scoped navigation, Server-Sent Events (SSE) live feed, dark/light theme, command palette, and real-time guild switching.
- **Delegated staff access:** Issue expiring, revocable `dash_` tokens scoped to specific servers and optionally constrained by `DASHBOARD_STAFF_CAPABILITIES`.
- **Public read API & ops:** Guild-scoped bearer API tokens, per-IP configurable rate limit buckets, SQLite backup download and config export/import, unauthenticated `/health`, and optional token-gated Prometheus `/metrics`.

---

## Quick Start

### Prerequisites
1. **Node.js 22.13+** (Node 24 LTS recommended).
2. A Discord application and bot token from the [Discord Developer Portal](https://discord.com/developers/applications) with these **Privileged Gateway Intents** enabled:
   - **Server Members Intent**
   - **Message Content Intent**
   - *(Optional)* **Presence Intent** if you rely on presence-dependent status display.

### Run Locally

```bash
git clone https://github.com/francLunevro/Vigil.git
cd Vigil
npm ci
npm run build:web
cp .env.example .env
```

Edit `.env` and set the three required values:

```env
BOT_TOKEN=your_discord_bot_token
OWNER_ID=your_discord_user_id
DASHBOARD_PASSWORD=a_long_unique_password
```

Start the bot and dashboard:

```bash
npm start
```

On first boot, Vigil initializes `DATA_DIR/bot.db`, applies all 46 migrations, registers slash commands with Discord, and starts the dashboard on `http://127.0.0.1:3000`.

### Run with Docker

The [`Dockerfile`](Dockerfile) builds the React bundle in a multi-stage `node:24-slim` image, installs production dependencies only, runs as the non-root `node` user, and exposes a `/health` check.

```bash
docker build -t vigil:latest .
docker run -d \
  --name vigil \
  --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  -v vigil_data:/app/data \
  --env-file .env \
  -e DATA_DIR=/app/data \
  -e UPLOADS_DIR=/app/data/uploads \
  vigil:latest
```

Bind port `3000` to `127.0.0.1` and terminate TLS in a reverse proxy (Caddy, Nginx, Cloudflare Tunnel, or your host platform's router).

### Platform Hosting (Railway, Render, VPS)
- **Railway / Render:** Connect the repository, mount a persistent volume (for example at `/data`), and set `DATA_DIR=/data` and `UPLOADS_DIR=/data/uploads`. On Railway, `RAILWAY_PUBLIC_DOMAIN` is detected automatically for `/dashboard` links.
- **Reverse proxies:** Set `TRUST_PROXY` to your proxy's exact IP or narrow CIDR (not a bare hop count). See [Configuration](#configuration).
- **Updating:** Download a SQLite backup first (`/api/backup/download` or `sqlite3 bot.db ".backup pre-upgrade.db"`), pull the release tag, run `npm ci && npm run build:web`, and restart.

---

## Configuration

All supported environment variables are documented in [`.env.example`](.env.example).

| Variable | Default | Purpose |
|---|---|---|
| `BOT_TOKEN` | *Required* | Discord bot token from the Developer Portal |
| `OWNER_ID` | *Required* | Bot owner's Discord user ID (full command and dashboard authority) |
| `DASHBOARD_PASSWORD` | *Required* | Owner sign-in password for the web dashboard |
| `GUILD_ID` | unset | Optional test guild for instant slash command registration alongside global registration |
| `DASHBOARD_URL` | unset | Public HTTPS URL returned by `/dashboard` (falls back to `RAILWAY_PUBLIC_DOMAIN`) |
| `RAILWAY_PUBLIC_DOMAIN` | unset | Automatically provided by Railway deployments |
| `DATA_DIR` | `./data` | Directory for `bot.db` and persistent state (point to a mounted volume in production) |
| `UPLOADS_DIR` | `./uploads` | Directory for uploaded dashboard images |
| `PORT` | `3000` | HTTP port for the dashboard, `/health`, and `/metrics` |
| `DASHBOARD_UI` | React | Set to `legacy` to serve the original pre-React dashboard from `src/dashboard/` |
| `BRAND_NAME` | `Vigil` | Brand name shown in the dashboard |
| `LOG_LEVEL` | `info` | Console log verbosity (`debug`, `info`, `warn`, `error`) |
| `TRUST_PROXY` | `loopback` | Express proxy trust setting: `0` for direct connections, or explicit proxy IPs/CIDRs |
| `DASHBOARD_SESSION_HOURS` | `24` | Sliding inactivity timeout for dashboard sessions (hours) |
| `DASHBOARD_SESSION_MAX_DAYS` | `7` | Hard maximum session lifetime (days) |
| `DASHBOARD_TOKEN_DAYS` | `90` | Expiration window for newly issued `/dashaccess` tokens (`0` disables expiry) |
| `DASHBOARD_STAFF_CAPABILITIES` | unset | Optional JSON map `{ "<discordUserId>": ["records:read", "records:write"] }` restricting staff record routes |
| `METRICS_TOKEN` | unset | Optional bearer token required to read `/metrics` (keep `/metrics` private when unset) |
| `MESSAGE_LOG_RETENTION_DAYS` | `30` | Age cutoff in days for pruning stored message logs |
| `MESSAGE_LOG_PRUNE_MS` | `300000` | Interval for enforcing the per-guild message log row cap (`0` checks every insert) |
| `KEEP_DATA_ON_GUILD_LEAVE` | `0` | Set to `1` to retain a server's stored records if the bot is removed (default purges on leave) |

---

## Architecture & Data

Vigil runs as a single Node.js process with no external broker or database service:

- **Bot & shared command pipeline (`index.js`, `src/commandPipeline.js`, `src/commands/`, `src/interactions/`):** Slash and prefix commands dispatch through the same policy, cooldown, hierarchy, and permission guards.
- **SQLite persistence (`src/db.js`):** Single-file database using `better-sqlite3` in WAL mode. All 46 migrations (`0001`–`0046`) commit schema changes and their `schema_migrations` ledger row in the same transaction; failed migrations halt startup loudly instead of running on a half-migrated schema.
- **Dashboard backend (`src/dashboard-backend/`):** Modular Express 5 API split across 12 route parts (`01-core` through `12-public-api`) with global fail-closed `/api/server/:id/*` tenant middleware, SQLite-backed sessions, and four configurable rate-limit buckets (global, login, API, and moderation actions).
- **Dashboard frontend (`web/` and `src/dashboard/`):** React 19 + Vite 8 application compiled to `web/dist` and served statically by Express. If `web/dist` is absent or `DASHBOARD_UI=legacy` is set, Express falls back to the original vanilla frontend in `src/dashboard/`.

---

## Security & Privacy

Security architecture, threat model, and private vulnerability reporting are detailed in **[SECURITY.md](SECURITY.md)**. Data storage, retention, and erasure controls are documented in **[PRIVACY.md](PRIVACY.md)**.

Key safeguards in v2.0.0:
- **Authentication:** Scrypt password fingerprinting with constant-time comparison, 32-byte server-side sessions (`HttpOnly`, `SameSite=Strict`, `Secure` behind TLS), and SHA-256 hashed, expiring, revocable `dash_` tokens.
- **Fail-closed authorization:** Global guild-scoping middleware, optional per-staff `records:read`/`records:write` capability gating, live Discord channel-visibility checks on dashboard message logs (including private-thread checks), and SSRF validation on webhook avatars.
- **Web defenses:** CSP without `'unsafe-inline'` in `script-src`, `frame-ancestors 'none'`, `Sec-Fetch-Site`/`Origin` CSRF checks on mutating routes, loopback-only `TRUST_PROXY` default, and parameterized SQL throughout.
- **Privacy controls:** Automatic message-log retention sweeps, guild-departure cleanup by default, pseudonymized anonymous poll votes, guild-scoped API tokens, and an owner-only `POST /api/privacy/erase` endpoint.

**Do not report security vulnerabilities in public issues.** Use [GitHub Security Advisories](https://github.com/francLunevro/Vigil/security/advisories/new) as described in [SECURITY.md](SECURITY.md).

---

## Testing & Development

```bash
npm test                          # Full automated test suite (798 tests / 71 files)
npm run test:coverage             # Node test runner with V8 line/branch coverage
npm run lint                      # ESLint across src/, test/, scripts/, and web/
npm run build:web                 # Production Vite build into web/dist
npm run dev:web                   # Local Vite dev server proxied to the running bot
node scripts/verify-data-args.mjs # Legacy dashboard DOM handler attribute check
npm audit --audit-level=high      # Locked dependency vulnerability check
```

### Known Scope & Honest Caveats
- **Ban appeals are staff-managed:** There is no public self-serve appeal portal; appeals are logged through the authenticated dashboard, and approving an appeal records the review decision without automatically lifting the Discord ban.
- **Test coverage scope:** `npm run test:coverage` instruments Node-loaded `src/` and legacy dashboard modules (63.05% lines / 72.09% branches across loaded `src/` files; 74.64% lines across all loaded files including tests). The compiled React frontend in `web/src/` is verified via Vite builds and HTTP/tenant integration tests rather than a headless browser E2E suite in CI.
- **Single-node SQLite:** Sessions, rate limits, and application state live in one SQLite file; horizontal multi-replica scaling is out of scope.
- **No music, XP, or economy:** Vigil is intentionally focused on moderation, logging, tickets, and community operations.

---

## Contributing

Contributions, bug reports, and focused pull requests are welcome. Read **[CONTRIBUTING.md](CONTRIBUTING.md)** for setup, database migration rules, and the required CI checks before opening a PR, and **[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)** for community standards.

See **[CHANGELOG.md](CHANGELOG.md)** for the full release history.

---

## License

Copyright (c) 2026 franc.

Vigil is licensed under the **[GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)](LICENSE)**. You may run it freely on any server (including commercial communities), modify it, and redistribute it under the same license; if you host a modified version over a network for others, AGPL-3.0 Section 13 requires making the Corresponding Source available under the same license.

Third-party package licenses are summarized in **[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)**.

---

<div align="center">

Built by **franc** · Discord: `.nlux.` (`1200828694088917114`)

</div>
