const { test, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Collection } = require('discord.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vigil-ops-hardening-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.OWNER_ID = 'owner-ops';
delete process.env.METRICS_TOKEN;

const { createDashboard, setDashboardClient } = require('../src/dashboard');
const { closeDb, getDb } = require('../src/db');
const { createApiToken } = require('../src/apiTokens');
const { addDashUser } = require('../src/dashboard-backend/core');
const { cacheGuildInvites, detectUsedInvite } = require('../src/invites');
const { applyTempBan } = require('../src/tempBans');
const { noteTicketMessage, getTicketSlaStats } = require('../src/ticketSla');

const guildId = '111111111111111111';
const fakeGuild = {
    id: guildId,
    name: 'Ops Guild',
    memberCount: 10,
    ownerId: 'owner-ops',
    iconURL: () => null,
    channels: { cache: new Collection() },
    roles: { cache: new Collection() },
    members: { cache: new Collection(), fetch: async () => new Collection() },
    bans: { create: async () => {}, remove: async () => {} },
};

const guilds = new Collection([[guildId, fakeGuild]]);
setDashboardClient({
    guilds: { cache: guilds },
    user: { id: 'bot-1', tag: 'Vigil#0001', username: 'Vigil', displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png' },
    ws: { ping: 5 },
    isReady: () => true,
}, 'ops-secret-pass');

const app = createDashboard();
const server = http.createServer(app);
let PORT;

function req(method, p, { body, headers } = {}) {
    return new Promise((resolve, reject) => {
        const data = body === undefined ? null : JSON.stringify(body);
        const r = http.request({
            host: '127.0.0.1',
            port: PORT,
            path: p,
            method,
            headers: {
                ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
                ...headers,
            },
        }, (res) => {
            let d = '';
            res.on('data', (c) => { d += c; });
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: d }));
        });
        r.on('error', reject);
        if (data) r.write(data);
        r.end();
    });
}

after(async () => {
    delete process.env.METRICS_TOKEN;
    closeDb();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
});

let ownerCookie;
let staffCookie;

test('setup: start dashboard and authenticate owner + scoped staff', async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    PORT = server.address().port;

    const loginRes = await req('POST', '/api/login', { body: { password: 'ops-secret-pass' } });
    assert.strictEqual(loginRes.status, 200);
    ownerCookie = (loginRes.headers['set-cookie'] || [''])[0].split(';')[0];
    assert.ok(ownerCookie.startsWith('session='));

    const grant = addDashUser('staff-ops', 'owner-ops');
    getDb().prepare('INSERT OR IGNORE INTO dash_user_guilds (user_id, guild_id) VALUES (?, ?)').run('staff-ops', guildId);
    const staffLogin = await req('POST', '/api/login', {
        body: { discordId: 'staff-ops', accessToken: grant.accessToken },
    });
    assert.strictEqual(staffLogin.status, 200);
    staffCookie = (staffLogin.headers['set-cookie'] || [''])[0].split(';')[0];
});

test('security headers: X-Content-Type-Options, X-Frame-Options, Referrer-Policy, CSP, Cache-Control, no X-Powered-By', async () => {
    const res = await req('GET', '/api/status', { headers: { Cookie: ownerCookie } });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers['x-powered-by'], undefined);
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(res.headers['x-frame-options'], 'DENY');
    assert.strictEqual(res.headers['referrer-policy'], 'no-referrer');
    assert.strictEqual(res.headers['cache-control'], 'no-store');
    assert.match(res.headers['content-security-policy'] || '', /object-src 'none'/);
    assert.match(res.headers['content-security-policy'] || '', /form-action 'self'/);
});

test('CSRF guard rejects cross-site Sec-Fetch-Site and cross-origin Origin on mutating /api routes', async () => {
    const r1 = await req('POST', `/api/server/${guildId}/raidmode`, {
        headers: { Cookie: ownerCookie, 'Sec-Fetch-Site': 'cross-site' },
        body: { enabled: true },
    });
    assert.strictEqual(r1.status, 403);

    const r2 = await req('POST', `/api/server/${guildId}/raidmode`, {
        headers: { Cookie: ownerCookie, Origin: 'https://evil.example' },
        body: { enabled: true },
    });
    assert.strictEqual(r2.status, 403);

    // Same-origin browser request succeeds
    const r3 = await req('POST', `/api/server/${guildId}/raidmode`, {
        headers: { Cookie: ownerCookie, Origin: `http://127.0.0.1:${PORT}`, 'Sec-Fetch-Site': 'same-origin' },
        body: { enabled: false },
    });
    assert.strictEqual(r3.status, 200);

    // Public API /api/v1/* stays exempt from cookie-CSRF check
    const tok = createApiToken({ name: 'ops-v1', scopes: ['read:servers'], expiresInDays: 7 });
    const r4 = await req('GET', '/api/v1/servers', {
        headers: { Authorization: `Bearer ${tok.token}`, Origin: 'https://external.app' },
    });
    assert.strictEqual(r4.status, 200);
});

test('/metrics requires Bearer token when METRICS_TOKEN is configured and allows access when unset', async () => {
    delete process.env.METRICS_TOKEN;
    const open = await req('GET', '/metrics');
    assert.strictEqual(open.status, 200);

    process.env.METRICS_TOKEN = 'super-metrics-secret';
    const noAuth = await req('GET', '/metrics');
    assert.strictEqual(noAuth.status, 401);

    const wrongAuth = await req('GET', '/metrics', { headers: { Authorization: 'Bearer wrong-token' } });
    assert.strictEqual(wrongAuth.status, 401);

    const okAuth = await req('GET', '/metrics', { headers: { Authorization: 'Bearer super-metrics-secret' } });
    assert.strictEqual(okAuth.status, 200);
    assert.match(okAuth.body, /bot_guilds_total/);
    delete process.env.METRICS_TOKEN;
});

test('negative ?limit is clamped and CSV export neutralizes spreadsheet formulas', async () => {
    const db = getDb();
    db.prepare(`
        INSERT INTO message_log (guild_id, message_id, channel_id, author_id, author_tag, action, content, logged_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(guildId, 'm1', 'ch1', 'u1', '=EVIL()', 'deleted', '+SUM(A1:A2)', Date.now());
    db.prepare(`
        INSERT INTO message_log (guild_id, message_id, channel_id, author_id, author_tag, action, content, logged_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(guildId, 'm2', 'ch1', 'u2', '@ADMIN', 'deleted', '-1+2', Date.now() + 1);

    const negRes = await req('GET', `/api/server/${guildId}/messages?limit=-5`, { headers: { Cookie: ownerCookie } });
    assert.strictEqual(negRes.status, 200);
    const parsed = JSON.parse(negRes.body);
    assert.strictEqual(parsed.length, 1);

    const csvRes = await req('GET', `/api/server/${guildId}/messages/export?limit=-10`, { headers: { Cookie: ownerCookie } });
    assert.strictEqual(csvRes.status, 200);
    assert.ok(csvRes.body.includes("'=EVIL()") || csvRes.body.includes("'@ADMIN"), 'author formula must be neutralized');
    assert.ok(csvRes.body.includes("'+SUM(A1:A2)") || csvRes.body.includes("'-1+2"), 'content formula must be neutralized');
});

test('POST /api/server/:id/raidmode requires owner and rejects out-of-range durationMinutes', async () => {
    const staffTry = await req('POST', `/api/server/${guildId}/raidmode`, {
        headers: { Cookie: staffCookie },
        body: { enabled: true, durationMinutes: 30 },
    });
    assert.strictEqual(staffTry.status, 403);

    const badDur = await req('POST', `/api/server/${guildId}/raidmode`, {
        headers: { Cookie: ownerCookie },
        body: { enabled: true, durationMinutes: 999999 },
    });
    assert.strictEqual(badDur.status, 400);

    const okRes = await req('POST', `/api/server/${guildId}/raidmode`, {
        headers: { Cookie: ownerCookie },
        body: { enabled: true, durationMinutes: 30 },
    });
    assert.strictEqual(okRes.status, 200);
    const audit = getDb().prepare("SELECT * FROM audit_trail WHERE action = 'raidmode.enable' AND guild_id = ?").get(guildId);
    assert.ok(audit, 'raidmode toggle must write an audit_trail entry');
});

test('POST /api/server/:id/tickets/config validates SLA before persisting ticket config', async () => {
    // Baseline: set enabled=true with valid SLA
    const ok = await req('POST', `/api/server/${guildId}/tickets/config`, {
        headers: { Cookie: ownerCookie },
        body: { enabled: true, sla: { enabled: true, firstResponseMinutes: 30 } },
    });
    assert.strictEqual(ok.status, 200);

    // Invalid SLA with enabled=false must fail 400 WITHOUT flipping enabled to false
    const bad = await req('POST', `/api/server/${guildId}/tickets/config`, {
        headers: { Cookie: ownerCookie },
        body: { enabled: false, sla: { enabled: true, firstResponseMinutes: -5 } },
    });
    assert.strictEqual(bad.status, 400);

    const getRes = await req('GET', `/api/server/${guildId}/tickets`, { headers: { Cookie: ownerCookie } });
    const data = JSON.parse(getRes.body);
    assert.strictEqual(data.config.enabled, true, 'invalid SLA must not partially persist enabled=false');
});

test('invites.js caches and detects invites via guild.invites.fetch', async () => {
    let uses = 1;
    const invGuild = {
        id: '222222222222222222',
        invites: {
            fetch: async () => new Collection([
                ['abc123', { code: 'abc123', uses, inviter: { id: 'inv-1', tag: 'Inviter#0001' } }],
            ]),
        },
    };
    await cacheGuildInvites(invGuild);

    uses = 2;
    const used = await detectUsedInvite({ id: 'joiner-1', guild: invGuild });
    assert.ok(used);
    assert.strictEqual(used.code, 'abc123');
    assert.strictEqual(used.inviterId, 'inv-1');
});

test('tempBans.js applyTempBan overwrites existing row cleanly on re-tempban', async () => {
    const t1 = await applyTempBan(fakeGuild, 'u-repeat', 'first', '1m', 60_000, 0);
    assert.ok(Number.isFinite(t1));
    const t2 = await applyTempBan(fakeGuild, 'u-repeat', 'second', '2m', 120_000, 0);
    assert.ok(t2 >= t1);
    const row = getDb().prepare('SELECT reason FROM temp_bans WHERE guild_id = ? AND user_id = ?').get(guildId, 'u-repeat');
    assert.strictEqual(row.reason, 'second');
});

test('ticketSla.js noteTicketMessage refreshes last_activity_at for creator and staff', () => {
    const db = getDb();
    const oldTs = Date.now() - 100_000;
    db.prepare(`
        INSERT INTO tickets (id, guild_id, ticket_number, channel_id, creator_id, creator_tag, status, created_at, last_activity_at, transcript)
        VALUES ('tk-id-1', ?, 1, ?, ?, 'Creator#0001', 'open', ?, ?, ?)
    `).run(guildId, 'tk-ch-1', 'creator-1', oldTs, oldTs, 'huge transcript payload');

    noteTicketMessage({
        guild: { id: guildId },
        channel: { id: 'tk-ch-1' },
        author: { id: 'creator-1', bot: false },
    });

    const afterRow = db.prepare('SELECT last_activity_at, first_response_at FROM tickets WHERE id = ?').get('tk-id-1');
    assert.ok(afterRow.last_activity_at > oldTs, 'creator message should advance last_activity_at');
    assert.strictEqual(afterRow.first_response_at, null, 'creator message must not count as staff first_response_at');

    const stats = getTicketSlaStats(guildId);
    assert.strictEqual(stats.open.total, 1);
    assert.strictEqual(stats.responded.count, 0);
});
