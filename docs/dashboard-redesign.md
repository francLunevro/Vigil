# Vigil dashboard

Vigil serves its React and Vite dashboard through the bot's Express process. Run `npm run build:web` before starting the bot. For local frontend development, `npm run dev:web` proxies API calls to the bot's configured port. Sign-in uses the existing dashboard password or Discord user ID and access token.

## Interface

- The sidebar groups existing routes by workflow. Its server selector is populated from the authenticated server list. On narrow screens, navigation opens in a keyboard-accessible drawer.
- The overview shows the selected server's members, active cases, open ticket queue and membership history. It shows pending appeals when the session has permission to read them. Gateway status, event-stream status and process data describe their respective sources.
- Cases, audit events, tickets and message logs use bounded tables and record details. Case search covers the 15 newest cases, and ticket search covers the 50 newest tickets. Ticket transcripts are delivered through Discord when configured.
- Automod rules and log routing use explicit saves. Navigation warns about unsaved Automod, log-routing and server-settings edits. Tracking a channel does not discard a log-routing draft. Owner moderation actions show the server, target and consequence before submitting.

## Maintenance

- `web/src/App.jsx` owns the authenticated workspace and selected server. A guild-scoped screen gets fresh local state when the guild changes. `web/src/lib.js` keeps late responses from replacing a newer request's state.
- `web/src/styles.css` defines theme tokens and common controls. `web/src/operations.css` defines overview, record, dialog and configuration layouts. Reuse the accessible controls in `web/src/components/ui.jsx`.
- `GET /api/server/:id/overview` is guarded by the existing guild authorization. It returns bounded membership history and respects the appeal-read capability. `GET /api/server/:id/auditlog?format=report` adds a Discord-source availability flag while the default route still returns an array.
- `web/src/live.jsx` owns the authenticated event stream. The sign-in page does not subscribe. The overview pauses scheduled refreshes while its tab is hidden.
- The redesign uses the existing dependencies, database schema and legacy dashboard fallback.

## Verification

Run `npm run build:web`, `npm run lint`, and `npm test`. Integration tests start temporary local servers and need loopback access. The dashboard tenant tests exercise the new overview and its appeal permissions. The message log tests cover combined text and action filters.

Browser checks use the compiled dashboard with isolated fixtures. Real session tests run the Express dashboard and disposable SQLite against a local Discord client fixture. These checks exercise authentication and data boundaries without sending moderation actions or other writes to a real Discord server.
