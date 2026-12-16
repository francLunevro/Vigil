// Regression tests for Phase B Privacy & Data Governance remediations:
//   - Prefix ephemeral privacy guard (no public leak of sensitive payloads)
//   - Private-channel /logs search permission enforcement
//   - Message logging respects logCategories.messages & trackedChannels
//   - Message log retention TTL, guildDelete purge, and DSAR user erasure
//   - /reminders list & cancel ephemeral visibility
//   - Anonymous poll hashed voter IDs, voter-list refusal, ended/bounds checks, crown dedup
//   - Moderation DM markdown escaping & guild name sanitization
//   - API token strict expiry validation, guild scoping, action allowlist & audit
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PermissionsBitField } = require('discord.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vigil-privacy-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.TRUST_PROXY = '0';
process.env.OWNER_ID = 'owner-priv-1';

const { getDb, closeDb, pruneOldData, purgeGuildData, purgeUserData } = require('../src/db');
const { updateGuildConfig } = require('../src/config');
const { buildPrefixInteraction } = require('../src/prefixAdapter');
const { executeLogs } = require('../src/commands/logs');
const { executeReminders } = require('../src/commands/reminder');
const { addReminder } = require('../src/reminders');
const messageEvents = require('../src/events/messages');
const serverEvents = require('../src/events/server');
const polls = require('../src/interactions/polls');
const { sanitizeForDM } = require('../src/helpers');
const { buildPunishmentDm } = require('../src/modDm');
const apiTokens = require('../src/apiTokens');
const { createDashboard, setDashboardClient } = require('../src/dashboard');

let base, server, ownerCookie;

const guildsMap = new Map([
    ['guild-1', { id: 'guild-1', name: 'Alpha', memberCount: 10, ownerId: 'owner-priv-1', members: { cache: new Map() }, channels: { cache: new Map() }, roles: { cache: new Map() }, emojis: { cache: new Map() } }],
    ['guild-2', { id: 'guild-2', name: 'Beta', memberCount: 5, ownerId: 'owner-priv-1', members: { cache: new Map() }, channels: { cache: new Map() }, roles: { cache: new Map() }, emojis: { cache: new Map() } }],
]);
setDashboardClient({
    guilds: { cache: guildsMap },
    user: { id: 'bot-1', tag: 'Vigil#0001', displayAvatarURL: () => '' },
    ws: { ping: 5 },
}, 'priv-pass');

async function call(url, method = 'GET', headers = {}, body) {
    const h = { ...headers };
    if (body !== undefined) {
        h['Content-Type'] = 'application/json';
        body = JSON.stringify(body);
    }
    const res = await fetch(base + url, { method, headers: h, body });
    const text = await res.text();
    let parsed = text;
    try { parsed = JSON.parse(text); } catch { /* plain text */ }
    return { status: res.status, headers: res.headers, body: parsed };
}

before(async () => {
    const app = createDashboard();
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
    const login = await call('/api/login', 'POST', {}, { password: 'priv-pass' });
    assert.equal(login.status, 200);
    ownerCookie = login.headers.get('set-cookie').split(';')[0];
});

after(async () => {
    server?.closeAllConnections();
    if (server) await new Promise(resolve => server.close(resolve));
    closeDb();
    fs.rmSync(tmp, { recursive: true, force: true });
});

test('prefix sensitive commands never dump ephemeral payloads into public channels', async () => {
    const publicReplies = [];
    const dmMessages = [];

    // 1. DMs open -> delivered via DM, public channel gets generic notice only
    const msgOpen = {
        author: { id: 'mod-1', tag: 'mod#1', send: async (p) => { dmMessages.push(p); } },
        guild: { id: 'guild-1', channels: { cache: new Map() }, members: { cache: new Map() } },
        channel: { id: 'c1' },
        channelId: 'c1',
        reply: async (p) => { publicReplies.push(p); return {}; },
    };
    const { shim } = buildPrefixInteraction(msgOpen, 'logs', ['search', 'secret'], ';');
    await shim.reply({ content: 'SECRET_DELETED_MESSAGE_TEXT', ephemeral: true });
    assert.equal(dmMessages.length, 1);
    assert.equal(dmMessages[0].content, 'SECRET_DELETED_MESSAGE_TEXT');
    assert.ok(!JSON.stringify(publicReplies[0]).includes('SECRET_DELETED_MESSAGE_TEXT'));

    // 2. DMs closed -> safe refusal, still zero leakage to public channel
    const publicClosed = [];
    const msgClosed = {
        author: { id: 'mod-1', tag: 'mod#1', send: async () => { throw new Error('DMs closed'); } },
        guild: { id: 'guild-1', channels: { cache: new Map() }, members: { cache: new Map() } },
        channel: { id: 'c1' },
        channelId: 'c1',
        reply: async (p) => { publicClosed.push(p); return {}; },
    };
    const { shim: shimClosed } = buildPrefixInteraction(msgClosed, 'memberfile', ['111111111111111111'], ';');
    await shimClosed.reply({ content: 'WHISTLEBLOWER_TAG_CONFIDENTIAL', ephemeral: true });
    assert.ok(!JSON.stringify(publicClosed[0]).includes('WHISTLEBLOWER_TAG_CONFIDENTIAL'));
    assert.match(String(publicClosed[0]), /private/i);
});

test('/logs search enforces ViewChannel + ReadMessageHistory for non-owner staff', async () => {
    const db = getDb();
    db.prepare('INSERT INTO message_log (guild_id, channel_id, message_id, author_id, author_tag, content, action, logged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run('g-log-priv', 'ch-public', 'm1', 'u1', 'u1#0', 'public keyword', 'deleted', Date.now());
    db.prepare('INSERT INTO message_log (guild_id, channel_id, message_id, author_id, author_tag, content, action, logged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run('g-log-priv', 'ch-secret', 'm2', 'u1', 'u1#0', 'secret keyword', 'deleted', Date.now());

    const publicCh = {
        id: 'ch-public',
        permissionsFor: () => new PermissionsBitField([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ReadMessageHistory]),
    };
    const secretCh = {
        id: 'ch-secret',
        permissionsFor: () => new PermissionsBitField(0n),
    };
    const guild = {
        id: 'g-log-priv',
        name: 'G',
        iconURL: () => null,
        channels: { cache: new Map([['ch-public', publicCh], ['ch-secret', secretCh]]) },
    };

    // 1. Explicit private channel filter is refused
    const explicitReplies = [];
    await executeLogs({
        guild,
        user: { id: 'staff-non-owner', tag: 'staff#1' },
        member: { id: 'staff-non-owner' },
        options: {
            getSubcommand: () => 'search',
            getUser: () => null,
            getChannel: () => secretCh,
            getString: (n) => (n === 'query' ? 'keyword' : null),
            getInteger: () => 20,
        },
        reply: async (o) => { explicitReplies.push(o); },
    });
    assert.match(explicitReplies[0].content, /do not have permission to view message history/i);

    // 2. Unfiltered search strips private-channel rows for non-owner
    const unfilteredReplies = [];
    await executeLogs({
        guild,
        user: { id: 'staff-non-owner', tag: 'staff#1' },
        member: { id: 'staff-non-owner' },
        options: {
            getSubcommand: () => 'search',
            getUser: () => null,
            getChannel: () => null,
            getString: (n) => (n === 'query' ? 'keyword' : null),
            getInteger: () => 20,
        },
        reply: async (o) => { unfilteredReplies.push(o); },
    });
    const rendered = JSON.stringify(unfilteredReplies[0]);
    assert.ok(rendered.includes('public keyword'), 'readable channel result must be returned');
    assert.ok(!rendered.includes('secret keyword'), 'private channel message must be filtered out');
});

test('messageDelete respects logCategories.messages=false and trackedChannels', async () => {
    const db = getDb();
    const onDelete = messageEvents.find(e => e.name === 'messageDelete').execute({
        truncate: (s) => s,
        sendLog: () => {},
    });

    const makeMsg = (guildId, channelId, id, content) => ({
        partial: false,
        id,
        channelId,
        content,
        guild: { id: guildId, iconURL: () => null },
        channel: { name: 'ch', toString: () => `<#${channelId}>` },
        author: { id: 'u-1', tag: 'u#1', bot: false, displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png', toString: () => '<@u-1>' },
        attachments: { map: () => [], find: () => null },
        createdTimestamp: Date.now(),
    });

    // Disabled message category -> nothing written to message_log
    updateGuildConfig('g-nolog', (c) => { c.logCategories.messages = false; return c; });
    await onDelete(makeMsg('g-nolog', 'c1', 'm-off', 'should not log'));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM message_log WHERE guild_id = 'g-nolog'").get().n, 0);

    // Tracked channels set -> only tracked channel is logged
    updateGuildConfig('g-track', (c) => { c.logCategories.messages = true; c.trackedChannels = ['c-allowed']; return c; });
    await onDelete(makeMsg('g-track', 'c-ignored', 'm-ign', 'ignored channel msg'));
    await onDelete(makeMsg('g-track', 'c-allowed', 'm-ok', 'allowed channel msg'));
    const rows = db.prepare("SELECT content FROM message_log WHERE guild_id = 'g-track'").all();
    assert.deepEqual(rows.map(r => r.content), ['allowed channel msg']);
});

test('retention TTL prunes old message_log, guildDelete purges guild, and DSAR erases user', async () => {
    const db = getDb();
    const oldTs = Date.now() - 45 * 24 * 60 * 60 * 1000;
    db.prepare('INSERT INTO message_log (guild_id, channel_id, message_id, author_id, author_tag, content, action, logged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run('g-ret', 'c1', 'm-old', 'u-ret', 'u#1', 'ancient', 'deleted', oldTs);
    db.prepare('INSERT INTO message_log (guild_id, channel_id, message_id, author_id, author_tag, content, action, logged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run('g-ret', 'c1', 'm-new', 'u-ret', 'u#1', 'fresh', 'deleted', Date.now());

    const pruned = pruneOldData();
    assert.ok(pruned.messageLog >= 1);
    const remaining = db.prepare("SELECT content FROM message_log WHERE guild_id = 'g-ret'").all();
    assert.deepEqual(remaining.map(r => r.content), ['fresh']);

    // DSAR user erasure via API
    db.prepare('INSERT INTO warnings (guild_id, user_id, moderator, reason, date) VALUES (?, ?, ?, ?, ?)')
        .run('guild-1', 'u-dsar', 'mod', 'warn1', new Date().toISOString());
    const eraseRes = await call('/api/privacy/erase', 'POST', { Cookie: ownerCookie }, { userId: 'u-dsar', guildId: 'guild-1' });
    assert.equal(eraseRes.status, 200);
    assert.ok(eraseRes.body.deleted >= 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM warnings WHERE user_id = 'u-dsar'").get().n, 0);

    // guildDelete purges departed guild but ignores unavailable guild outage
    db.prepare('INSERT INTO warnings (guild_id, user_id, moderator, reason, date) VALUES (?, ?, ?, ?, ?)')
        .run('g-departed', 'u-x', 'mod', 'w', new Date().toISOString());
    const onGuildDelete = serverEvents.find(e => e.name === 'guildDelete').execute({});
    await onGuildDelete({ id: 'g-departed', available: false });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM warnings WHERE guild_id = 'g-departed'").get().n, 1, 'outage must not purge');
    await onGuildDelete({ id: 'g-departed', available: true });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM warnings WHERE guild_id = 'g-departed'").get().n, 0, 'real departure must purge');
    assert.equal(purgeGuildData('g-empty').deleted, 0);
    assert.equal(purgeUserData('u-empty').deleted, 0);
});

test('scoped erasure uses the persisted identifiers for notes, invites and ticket ratings', () => {
    const db = getDb();
    for (const guild of ['erase-local', 'erase-foreign']) {
        db.prepare('INSERT INTO staff_notes (id, guild_id, target_user_id, author_id, author_tag, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(guild, guild, 'erase-subject', 'staff', 'staff', 'note', 1);
        const invite = db.prepare('INSERT INTO invite_uses (guild_id, code, inviter_id, joiner_id, joined_at) VALUES (?, ?, ?, ?, ?)');
        invite.run(guild, 'code', 'erase-subject', 'other', 1);
        invite.run(guild, 'code', 'other', 'erase-subject', 1);
        db.prepare('INSERT INTO tickets (id, guild_id, ticket_number, channel_id, creator_id, creator_tag, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(guild, guild, 1, 'channel', 'erase-subject', 'subject', 1);
        db.prepare('INSERT INTO ticket_ratings (ticket_id, guild_id, rating, submitted_at) VALUES (?, ?, ?, ?)')
            .run(guild, guild, 5, 1);
    }

    assert.deepEqual(purgeUserData('erase-subject', 'erase-local'), { deleted: 4 });
    for (const [table, count] of [['staff_notes', 1], ['invite_uses', 2], ['ticket_ratings', 1]]) {
        const remaining = db.prepare(`SELECT guild_id FROM ${table} WHERE guild_id IN ('erase-local', 'erase-foreign')`).pluck().all();
        assert.deepEqual(remaining, Array(count).fill('erase-foreign'));
    }
});

test('/reminders list and cancel reply ephemerally', async () => {
    const r = addReminder('u-rem', 'c1', 'take meds', 60000);
    const replies = [];
    await executeReminders({
        user: { id: 'u-rem' },
        options: { getSubcommand: () => 'list' },
        reply: async (o) => { replies.push(o); },
    });
    assert.equal(replies[0].ephemeral, true);

    await executeReminders({
        user: { id: 'u-rem' },
        options: { getSubcommand: () => 'cancel', getString: () => r.id },
        reply: async (o) => { replies.push(o); },
    });
    assert.equal(replies[1].ephemeral, true);
});

test('anonymous polls hash voter IDs, block Show Voters, reject ended/bad options, and dedup crowns', async () => {
    polls.recordPoll({
        messageId: 'poll-anon-1',
        guildId: 'guild-1',
        channelId: 'c1',
        question: 'Secret vote?',
        options: ['Yes', 'No'],
        pollType: 'anonymous',
        endsAt: null,
    });

    const edits = [];
    const makeVoteInt = (uid, _opt) => ({
        user: { id: uid },
        message: {
            id: 'poll-anon-1',
            embeds: [{
                title: 'Secret vote?',
                description: '── 🕵️ Anonymous ──',
                fields: [
                    { name: '1️⃣  Yes  👑', value: '📊 Votes: **0** (0%)', inline: true },
                    { name: '2️⃣  No', value: '📊 Votes: **0** (0%)', inline: true },
                ],
                footer: { text: '🗳  Click • 🕵️ Anonymous' },
            }],
            components: [],
        },
        deferUpdate: async () => {},
        editReply: async (o) => { edits.push(o); },
        followUp: async () => {},
        reply: async (o) => { edits.push(o); },
    });

    await polls.handlePollVote(makeVoteInt('real-discord-user-777', 0), ['pa', 'vote', '0']);
    const dbRows = getDb().prepare("SELECT user_id FROM poll_votes WHERE message_id = 'poll-anon-1'").all();
    assert.equal(dbRows.length, 1);
    assert.ok(dbRows[0].user_id.startsWith('anon:'), 'anonymous vote must be pseudonymized in DB');
    assert.notEqual(dbRows[0].user_id, 'real-discord-user-777');

    // Crown badge must not stack twice
    const updatedName = edits[0].embeds[0].data.fields[0].name;
    assert.equal((updatedName.match(/👑/g) || []).length, 1);

    // Out-of-bounds option rejected
    const badOptReplies = [];
    await polls.handlePollVote({ ...makeVoteInt('u2', 99), reply: async (o) => { badOptReplies.push(o); } }, ['pa', 'vote', '99']);
    assert.match(badOptReplies[0].content, /Invalid poll option/i);

    // handlePollVoters refuses anonymous polls server-side
    const voterReplies = [];
    await polls.handlePollVoters({
        message: { id: 'poll-anon-1', embeds: [{ fields: [], footer: { text: '🕵️ Anonymous' } }] },
        reply: async (o) => { voterReplies.push(o); },
    });
    assert.match(voterReplies[0].content, /hidden on anonymous polls/i);

    // Ended poll rejects new votes
    getDb().prepare("UPDATE polls SET ended = 1 WHERE message_id = 'poll-anon-1'").run();
    const endedReplies = [];
    await polls.handlePollVote({ ...makeVoteInt('u3', 0), reply: async (o) => { endedReplies.push(o); } }, ['pa', 'vote', '0']);
    assert.match(endedReplies[0].content, /already ended/i);
});

test('sanitizeForDM escapes markdown and buildPunishmentDm sanitizes guild name', () => {
    const cleaned = sanitizeForDM('[click here](https://evil.test) **bold**');
    assert.ok(!cleaned.includes('**bold**'));
    const embed = buildPunishmentDm({
        guild: { name: '[Fake](https://evil.test) **Guild**' },
        action: 'warn',
        reason: '*bad* [link](https://evil.test)',
        caseNumber: 1,
    });
    assert.ok(!embed.data.description.includes('**Guild**'));
});

test('API tokens reject malformed expiry strings, enforce guildIds scoping, allowlist action, and audit read:logs', async () => {
    assert.match(apiTokens.createApiToken({ name: 'bad', scopes: ['read:servers'], expiresInDays: '30d' }).error, /Expiry/i);
    assert.match(apiTokens.createApiToken({ name: 'bad2', scopes: ['read:servers'], expiresInDays: true }).error, /Expiry/i);

    const scoped = apiTokens.createApiToken({ name: 'g1-only', scopes: ['read:servers', 'read:stats', 'read:logs'], guildIds: ['guild-1'] });
    assert.ok(scoped.token);
    const auth = { Authorization: 'Bearer ' + scoped.token };

    const listRes = await call('/api/v1/servers', 'GET', auth);
    assert.equal(listRes.status, 200);
    assert.deepEqual(listRes.body.servers.map(s => s.id), ['guild-1']);

    assert.equal((await call('/api/v1/servers/guild-1', 'GET', auth)).status, 200);
    assert.equal((await call('/api/v1/servers/guild-2', 'GET', auth)).status, 403);
    assert.equal((await call('/api/v1/servers/guild-2/stats', 'GET', auth)).status, 403);
    assert.equal((await call('/api/v1/servers/guild-2/logs', 'GET', auth)).status, 403);

    // Invalid action rejected with 400
    assert.equal((await call('/api/v1/servers/guild-1/logs?action=bogus', 'GET', auth)).status, 400);

    // Valid read:logs succeeds and records audit_trail
    const logsRes = await call('/api/v1/servers/guild-1/logs?action=deleted', 'GET', auth);
    assert.equal(logsRes.status, 200);
    const audit = getDb().prepare("SELECT * FROM audit_trail WHERE action = 'api.read_logs' AND guild_id = 'guild-1'").all();
    assert.ok(audit.length >= 1, 'read:logs access must be recorded in audit_trail');
});

test('malformed API token guild scopes never grant access to all servers', async () => {
    const scopes = ['read:servers'];
    for (const guildIds of [[], [''], [true], 'guild-1']) {
        assert.match(apiTokens.createApiToken({ name: 'invalid scope', scopes, guildIds }).error, /guildIds/);
    }
    const scoped = apiTokens.createApiToken({ name: 'scoped', scopes, guildIds: ['guild-1'] });
    const update = getDb().prepare('UPDATE api_tokens SET guild_ids = ? WHERE id = ?');
    const auth = { Authorization: 'Bearer ' + scoped.token };
    for (const value of ['[]', 'invalid JSON', '{"guild":"guild-1"}', '["guild-1",true]']) {
        update.run(value, scoped.entry.id);
        const list = await call('/api/v1/servers', 'GET', auth);
        assert.equal(list.status, 200);
        assert.deepEqual(list.body.servers, []);
        assert.equal((await call('/api/v1/servers/guild-1', 'GET', auth)).status, 403);
    }
});
