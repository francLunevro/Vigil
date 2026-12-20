# Contributing to Vigil

Thanks for taking the time to contribute. Vigil is a self-hosted Discord moderation and community-management bot maintained by a solo developer, so focused, well-tested pull requests are appreciated most.

## Before you start

- **Security vulnerabilities:** Never open a public issue or PR. Follow [SECURITY.md](SECURITY.md) to report privately.
- **Large changes:** Open an issue first to discuss the change before investing time in a major refactor or new subsystem.
- **Community standards:** Participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Development setup

1. Use **Node.js 22.13+** (Node 24 LTS matches the production Docker image).
2. Fork the repository and create a branch from `main` (or `vigil-development` for active development work).
3. Install dependencies and build the React dashboard:

```bash
npm ci
npm run build:web
```

4. Copy `.env.example` to `.env` if you plan to run the bot against a **private test Discord server** (never test against production communities or commit `.env`, `data/`, or `uploads/`).

For frontend iteration alongside a running local bot:

```bash
npm run dev:web
```

## Required checks before opening a PR

Run the same checks that GitHub Actions enforces:

```bash
npm test
npm run lint
npm run build:web
node scripts/verify-data-args.mjs
npm audit --audit-level=high
```

## Coding & database guidelines

- **Database schema changes** must be added as a new numbered migration in `src/db.js` rather than editing existing migrations. Include a migration test in `test/migrations.test.js`.
- **Authorization & tenant isolation:** Dashboard routes under `/api/server/:id/*` must preserve fail-closed guild scoping, role-hierarchy checks (`src/modGuard.js`), and capability checks. Add both positive and negative authorization tests.
- **Command changes:** Keep slash definitions (`src/deploy.js`), prefix routing (`src/prefixCommands.js`), `src/commands/help.js`, and `src/commandPolicy.js` in sync.
- **Privacy & secrets:** Never commit tokens, passwords, SQLite databases, exports, screenshots containing third-party user data, or local machine paths.

## Pull requests

- Keep PRs atomic and scoped to one bug fix or feature.
- Add regression tests for every bug fix, permission check, or schema change.
- Fill out the PR template accurately and verify CI passes across Node 22, 24, and 26.
