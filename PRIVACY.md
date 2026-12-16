# Vigil Privacy & Data Handling

Vigil is self-hosted: all data stays in the operator's own SQLite database (`DATA_DIR`). The project maintainers receive no data.

## What is stored
Moderation cases, warnings, staff notes, tickets and transcripts, temp roles/bans, poll votes (anonymous polls store a salted pseudonym, not the Discord ID), reminders, and, only when enabled for a channel, message edit/delete logs.

## Controls
- `MESSAGE_LOG_RETENTION_DAYS` – automatic purge of message logs.
- `KEEP_DATA_ON_GUILD_LEAVE` – by default a guild's data is purged when the bot is removed.
- `POST /api/privacy/erase` – erase a user's data on request.
- `METRICS_TOKEN` – protect `/metrics`.
- `DASHBOARD_STAFF_CAPABILITIES` – fail-closed per-staff read/write scopes.

Operators are the data controllers for their communities and must follow the Discord Developer Policy and applicable law (e.g. GDPR).
