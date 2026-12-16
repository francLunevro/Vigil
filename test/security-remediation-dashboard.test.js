// Regression tests for Phase A Batch 1 dashboard security remediations:
//   - Pass-the-hash session cookie rejection & cookie-name boundary
//   - Salted scrypt password fingerprint & exclusion from /api/export/all
//   - Fail-closed DASHBOARD_STAFF_CAPABILITIES & expanded RECORD_PATH
//   - Percent-encoded sourcemap refusal in static-assets middleware
//   - Webhook avatar SSRF / local path rejection
//   - Guild-scoped voice restore & temp-voice cleanup isolation
//   - Dashboard reaction-role & role-menu dangerous-role / privilege-escalation guard
//   - Owner-only enforcement on /api/server/:id/prefix
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PermissionsBitField } = require('discord.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vigil-sec-dash-'));
process.env.DATA_DIR = tmp;
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.TRUST_PROXY = '0';
process.env.OWNER_ID = '90001';
process.env.DASHBOARD_STAFF_CAPABILITIES = '{"10001":["records:read"]}';

const { createDashboard, setDashboardClient, addDashUser } = require('../src/dashboard');
const { hashToken } = require('../src/dashboard-backend/core');
const { getDb, closeDb } = require('../src/db');
const { savePresence } = require('../src/voicePresence');
const { addSpawned, getSpawnedChannel } = require('../src/tempVoice');
const { createRoleMenu } = require('../src/roleMenus');
const { buildAssetMiddleware } = require('../src/dashboard-backend/static-assets');

let base, server, ownerCookie, listedStaffCookie, unlistedStaffCookie;

const voiceRestores = [];
const deletedTempChannels = [];

function makeRole(id, name, position, permBits = 0n, managed = false) {
    return {
        id,
        name,
        position,
        managed,
        hexColor: '#3498db',
        members: { size: 1 },
        permissions: new PermissionsBitField(permBits),
    };
}

function makeGuild(id) {
    const safeRole = makeRole(`${id}-safe`, 'Member', 5, 0n);
    const adminRole = makeRole(`${id}-admin`, 'Admin', 10, PermissionsBitField.Flags.Administrator);
    const modRole = makeRole(`${id}-mod`, 'Mod', 8, PermissionsBitField.Flags.ManageRoles);
    const roles = new Map([
        [id, makeRole(id, '@everyone', 0, 0n)],
        [safeRole.id, safeRole],
        [adminRole.id, adminRole],
        [modRole.id, modRole],
    ]);

    const sentMessages = [];
    const textChannel = {
        id: `${id}-text`,
        name: 'general',
        type: 0,
        isTextBased: () => true,
        send: async (payload) => {
            const msg = { id: `${id}-msg-${sentMessages.length + 1}`, payload, react: async () => {} };
            sentMessages.push(msg);
            return msg;
        },
        messages: {
            fetch: async (msgId) => ({ id: msgId, react: async () => {}, edit: async () => {} }),
        },
        createWebhook: async ({ name }) => ({ id: `${id}-wh-1`, name, url: 'https://discord.com/api/webhooks/1/x' }),
    };

    const voiceChannel = {
        id: `${id}-vc`,
        name: 'Lobby',
        type: 2,
        guild: { id },
        members: new Map(),
    };

    const orphanTempVc = {
        id: `${id}-orphan-vc`,
        name: 'Old Room',
        type: 2,
        members: new Map(),
        delete: async () => { deletedTempChannels.push(`${id}-orphan-vc`); },
    };

    const channels = new Map([
        [textChannel.id, textChannel],
        [voiceChannel.id, voiceChannel],
        [orphanTempVc.id, orphanTempVc],
    ]);

    const members = new Map([
        ['90001', {
            id: '90001',
            user: { id: '90001', tag: 'owner#0001', username: 'owner', bot: false, displayAvatarURL: () => '' },
            displayName: 'Owner',
            permissions: new PermissionsBitField(PermissionsBitField.Flags.Administrator),
            roles: { highest: { position: 99 } },
        }],
        ['10001', {
            id: '10001',
            user: { id: '10001', tag: 'staff1#0001', username: 'staff1', bot: false, displayAvatarURL: () => '' },
            displayName: 'Staff1',
            permissions: new PermissionsBitField(PermissionsBitField.Flags.ViewChannel),
            roles: { highest: { position: 2 } },
        }],
        ['10099', {
            id: '10099',
            user: { id: '10099', tag: 'unlisted#0001', username: 'unlisted', bot: false, displayAvatarURL: () => '' },
            displayName: 'Unlisted',
            permissions: new PermissionsBitField(PermissionsBitField.Flags.ViewChannel),
            roles: { highest: { position: 2 } },
        }],
    ]);

    return {
        id,
        name: `Guild ${id}`,
        ownerId: '90001',
        available: true,
        memberCount: members.size,
        iconURL: () => '',
        roles: { cache: roles, everyone: roles.get(id) },
        channels: {
            cache: channels,
            fetch: async (cid) => channels.get(cid) || null,
        },
        members: {
            cache: members,
            fetch: async (uid) => members.get(uid) || null,
            me: {
                id: 'bot-1',
                roles: { highest: { position: 50 } },
                voice: {
                    channelId: null,
                    setChannel: async (ch) => { voiceRestores.push({ guildId: id, channelId: ch?.id || null }); },
                },
            },
        },
        sentMessages,
    };
}

const guildA = makeGuild('guild-a');
const guildB = makeGuild('guild-b');
const guilds = new Map([['guild-a', guildA], ['guild-b', guildB]]);
setDashboardClient({
    guilds: { cache: guilds },
    user: { id: 'bot-1', tag: 'Vigil#0001', displayAvatarURL: () => '', setActivity: () => {}, presence: { activities: [] } },
    ws: { ping: 10 },
}, 'super-secret-pass');

async function call(url, method = 'GET', cookie, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(body);
    }
    const res = await fetch(base + url, { method, headers, body });
    const text = await res.text();
    let parsed = text;
    try { parsed = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, headers: res.headers, body: parsed };
}

before(async () => {
    const app = createDashboard();
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port;

    const ownerLogin = await call('/api/login', 'POST', null, { password: 'super-secret-pass' });
    assert.equal(ownerLogin.status, 200);
    ownerCookie = ownerLogin.headers.get('set-cookie').split(';')[0];

    const grant = getDb().prepare('INSERT INTO dash_user_guilds (user_id, guild_id, granted_at) VALUES (?, ?, ?)');
    async function loginStaff(uid) {
        const { accessToken } = addDashUser(uid, 'fixture');
        grant.run(uid, 'guild-a', Date.now());
        const res = await call('/api/login', 'POST', null, { discordId: uid, accessToken });
        assert.equal(res.status, 200);
        return res.headers.get('set-cookie').split(';')[0];
    }
    listedStaffCookie = await loginStaff('10001');
    unlistedStaffCookie = await loginStaff('10099');
});

after(async () => {
    server?.closeAllConnections();
    if (server) await new Promise(resolve => server.close(resolve));
    closeDb();
    fs.rmSync(tmp, { recursive: true, force: true });
});

test('pass-the-hash session cookie digest is rejected and cookie boundary is strict', async () => {
    const rawToken = ownerCookie.replace('session=', '');
    const digest = hashToken(rawToken);

    const pth = await call('/api/status', 'GET', `session=${digest}`);
    assert.equal(pth.status, 401, 'presenting the stored SHA-256 session digest must not authenticate');

    const badName = await call('/api/status', 'GET', `xsession=${rawToken}`);
    assert.equal(badName.status, 401, 'cookie name ending in session must not match session');

    const ok = await call('/api/status', 'GET', `other=1; session=${rawToken}`);
    assert.equal(ok.status, 200);
});

test('logout clears cookie with matching security attributes', async () => {
    const fresh = await call('/api/login', 'POST', null, { password: 'super-secret-pass' });
    const cookie = fresh.headers.get('set-cookie').split(';')[0];
    const out = await call('/api/logout', 'POST', cookie);
    assert.equal(out.status, 200);
    const setCookie = out.headers.get('set-cookie') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    assert.match(setCookie, /Path=\//i);
    assert.equal((await call('/api/status', 'GET', cookie)).status, 401);
});

test('password fingerprint uses salted scrypt and is excluded from /api/export/all', async () => {
    const row = getDb().prepare("SELECT value FROM bot_config WHERE key = 'dashboard_password_fingerprint'").get();
    assert.ok(row && row.value.startsWith('scrypt:'), 'fingerprint must use salted scrypt format');

    const exp = await call('/api/export/all', 'GET', ownerCookie);
    assert.equal(exp.status, 200);
    const keys = (exp.body.botConfig || []).map(r => r.key);
    assert.ok(!keys.includes('dashboard_password_fingerprint'), 'password fingerprint must never be exported');
});

test('unlisted staff fail closed on all record routes when DASHBOARD_STAFF_CAPABILITIES is set', async () => {
    for (const p of ['/reports', '/messages', '/tickets', '/auditlog', '/modstats', '/temp-roles', '/notes']) {
        const denied = await call('/api/server/guild-a' + p, 'GET', unlistedStaffCookie);
        assert.equal(denied.status, 403, `unlisted staff must get 403 on ${p}`);
    }
    const allowed = await call('/api/server/guild-a/reports', 'GET', listedStaffCookie);
    assert.equal(allowed.status, 200, 'explicitly listed records:read staff still allowed');
});

test('static asset middleware blocks percent-encoded .map paths and malformed URI sequences', () => {
    const distDir = path.join(tmp, 'dist');
    fs.mkdirSync(path.join(distDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'assets', 'app.js.map'), '{"version":3}');

    const mw = buildAssetMiddleware(distDir);
    const run = (reqPath) => {
        let status = 200;
        let ended = false;
        let nextCalled = false;
        const res = {
            status(code) { status = code; return this; },
            end() { ended = true; return this; },
            json() { ended = true; return this; },
            send() { ended = true; return this; },
            setHeader() {},
        };
        mw({ path: reqPath, method: 'GET' }, res, () => { nextCalled = true; });
        return { status, ended, nextCalled };
    };

    assert.equal(run('/assets/app.js.map').status, 404);
    assert.equal(run('/assets/app.js.%6dap').status, 404);
    assert.equal(run('/assets/app.js.%4DAP').status, 404);
    assert.equal(run('/assets/%E0%A4%A.map').status, 400);
});

test('webhook creation blocks SSRF and local file paths in avatar', async () => {
    for (const badAvatar of ['http://127.0.0.1/avatar.png', 'http://169.254.169.254/latest/meta-data/', '/etc/passwd', 'file:///etc/passwd']) {
        const res = await call('/api/server/guild-a/webhooks', 'POST', ownerCookie, {
            name: 'Hook',
            channelId: 'guild-a-text',
            avatar: badAvatar,
        });
        assert.equal(res.status, 400, `avatar ${badAvatar} must be rejected with 400`);
    }
});

test('voice-presence/restore only restores the requested guild', async () => {
    voiceRestores.length = 0;
    savePresence('guild-a', 'guild-a-vc', 'A');
    savePresence('guild-b', 'guild-b-vc', 'B');

    const res = await call('/api/server/guild-a/voice-presence/restore', 'POST', listedStaffCookie);
    assert.equal(res.status, 200);
    assert.ok(voiceRestores.some(r => r.guildId === 'guild-a'), 'guild-a must be restored');
    assert.ok(!voiceRestores.some(r => r.guildId === 'guild-b'), 'guild-b must NOT be touched');
});

test('temp-voice/cleanup only cleans up orphans in the requested guild', async () => {
    deletedTempChannels.length = 0;
    const oldTs = Date.now() - 120000;
    addSpawned('guild-a-orphan-vc', 'guild-a', '10001', 'guild-a-vc');
    addSpawned('guild-b-orphan-vc', 'guild-b', '10001', 'guild-b-vc');
    getDb().prepare('UPDATE temp_vc_channels SET created_at = ?').run(oldTs);

    const res = await call('/api/server/guild-a/temp-voice/cleanup', 'POST', listedStaffCookie);
    assert.equal(res.status, 200);
    assert.deepEqual(deletedTempChannels, ['guild-a-orphan-vc']);
    assert.equal(getSpawnedChannel('guild-a-orphan-vc'), null);
    assert.ok(getSpawnedChannel('guild-b-orphan-vc'), 'guild-b orphan must remain untouched');
});

test('dashboard reaction-roles and role-menus block dangerous roles and unauthorized staff', async () => {
    // 1. Even owner cannot make an Administrator role self-assignable via reaction-roles
    const adminRr = await call('/api/server/guild-a/reaction-roles', 'POST', ownerCookie, {
        channelId: 'guild-a-text',
        messageId: 'msg-1',
        emoji: '⭐',
        roleId: 'guild-a-admin',
    });
    assert.equal(adminRr.status, 403);

    // 2. Scoped staff without ManageRoles cannot assign even a safe role
    const staffRr = await call('/api/server/guild-a/reaction-roles', 'POST', listedStaffCookie, {
        channelId: 'guild-a-text',
        messageId: 'msg-1',
        emoji: '⭐',
        roleId: 'guild-a-safe',
    });
    assert.equal(staffRr.status, 403);

    // 3. Owner CAN bind a safe non-privileged role
    const okRr = await call('/api/server/guild-a/reaction-roles', 'POST', ownerCookie, {
        channelId: 'guild-a-text',
        messageId: 'msg-1',
        emoji: '⭐',
        roleId: 'guild-a-safe',
    });
    assert.equal(okRr.status, 200);

    // 4. reaction-roles/message rejects dangerous role BEFORE sending any message
    const sentBefore = guildA.sentMessages.length;
    const adminMsg = await call('/api/server/guild-a/reaction-roles/message', 'POST', ownerCookie, {
        channelId: 'guild-a-text',
        title: 'Pick roles',
        roles: [{ emoji: '🔥', roleId: 'guild-a-mod' }],
    });
    assert.equal(adminMsg.status, 403);
    assert.equal(guildA.sentMessages.length, sentBefore, 'no Discord message should be sent when validation fails');

    // 5. Role menu options block dangerous roles and unauthorized staff
    createRoleMenu('guild-a', 'menu-msg-1', 'guild-a-text', 'Roles');
    const adminOpt = await call('/api/server/guild-a/role-menus/menu-msg-1/options', 'POST', ownerCookie, {
        roleId: 'guild-a-admin',
        label: 'Admin',
    });
    assert.equal(adminOpt.status, 403);

    const staffOpt = await call('/api/server/guild-a/role-menus/menu-msg-1/options', 'POST', listedStaffCookie, {
        roleId: 'guild-a-safe',
        label: 'Member',
    });
    assert.equal(staffOpt.status, 403);

    const okOpt = await call('/api/server/guild-a/role-menus/menu-msg-1/options', 'POST', ownerCookie, {
        roleId: 'guild-a-safe',
        label: 'Member',
    });
    assert.equal(okOpt.status, 200);
});

test('scoped staff cannot change server prefix', async () => {
    const res = await call('/api/server/guild-a/prefix', 'POST', listedStaffCookie, { prefix: '?' });
    assert.equal(res.status, 403);
});
