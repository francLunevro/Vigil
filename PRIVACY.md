# Vigil Privacy & Data Handling

Vigil runs on the operator's infrastructure. SQLite stores application data under `DATA_DIR`, and `UPLOADS_DIR` holds uploaded dashboard images. Discord receives bot actions and messages, including moderation logs, through Discord's API. Dashboard exports and backups make additional copies of operator data.

## What is stored

Stored records include member and guild identifiers, moderation cases, staff notes, tickets and transcripts, scheduled actions, invite records, polls, and message edits and deletions. Message logging applies to channels Vigil observes when that category is enabled. Configure a tracked-channel list to limit collection. Anonymous polls pseudonymize new votes.

## Controls

- `MESSAGE_LOG_RETENTION_DAYS` sets the age cutoff for stored message logs. The default is 30 days, with a startup and daily sweep.
- When the bot leaves, Vigil deletes configured guild-scoped records. Set `KEEP_DATA_ON_GUILD_LEAVE=1` to keep them.
- The owner-only `POST /api/privacy/erase` endpoint accepts a `userId`, a `guildId`, or both to restrict a user erasure to one guild. It deletes supported records from the active database. The owner must handle copies in backups, exports, Discord and other destinations separately. Audit history, case records, ticket snapshots, and personal information embedded in free text or older formats require separate review.
- Staff reading message logs through the dashboard need a guild grant, any configured `records:read` capability, and current **View Channel** and **Read Message History** access. Vigil excludes channels it cannot verify and checks private-thread membership or **Manage Threads**. The installation owner and bearer tokens with `read:logs` have their own access scopes.
- `METRICS_TOKEN` protects `/metrics`. `DASHBOARD_STAFF_CAPABILITIES` limits staff access to supported record routes.

Operators should set and communicate their own retention and access policies and review the [Discord Developer Policy](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy).
