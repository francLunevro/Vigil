// Regression tests for Phase A Batch 2 bot-core security remediations:
//   - Giveaway cross-guild IDOR protection (end/reroll/cancel/ref lookup)
//   - Moderation button & log-search permission revalidation after revocation
//   - Warn hierarchy enforcement & single-use wm_ replay guard
//   - Exact deleteMessageSeconds in /ban confirm buttons (including legacy _clear)
//   - Prefix resolveChannel guild scoping & memberPermissions exposure
//   - /say, /embed, /announce allowedMentions & MentionEveryone check
//   - OWNER_ONLY_COMMANDS fail-closed guard (rejects DB /perm grants) & /perm revoke all
//   - ReDoS scanner bypass fixes (backreferences, bounded-outer quantifiers, adjacent unbounded)
//   - AutoMod URL allowlist strict hostname validation
//   - Custom command cooldown, {args} mention narrowing, reserved aliases, cooldown validation
//   - Temp roles transient fetch retry vs Unknown Member & blocking dangerous role rejoin restore
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PermissionsBitField } = require('discord.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vigil-sec-bot-'));
process.env.DATA_DIR = tmp;
process.env.OWNER_ID = 'bot-owner-999';

const { closeDb } = require('../src/db');
const giveaways = require('../src/giveaways');
const { grantPermission, revokePermission, hasPermission } = require('../src/permissions');
const { ownerGuard, hasCommandAccess } = require('../src/commands/_guard');
const { OWNER_ONLY_COMMANDS } = require('../src/commandPolicy');
const { executePerm } = require('../src/commands/permissions');
const { executeDashAccess, executeShutdown } = require('../src/commands/owner');
const { executeSay, executeAnnounce } = require('../src/commands/admin');
const { executeWarn, executeBan } = require('../src/commands/moderation');
const modInteractions = require('../src/interactions/moderation');
const { handleLogSearchButton } = require('../src/interactions/logSearch');
const logSearch = require('../src/logSearch');
const { resolveChannel, buildPrefixInteraction } = require('../src/prefixAdapter');
const { regexIssue } = require('../src/regexGuard');
const { isAllowedUrl } = require('../src/automod');
const cc = require('../src/customCommands');
const tempRoles = require('../src/tempRoles');

after(() => {
    closeDb();
    fs.rmSync(tmp, { recursive: true, force: true });
});

// ──────────────────── 1. Giveaway Cross-Guild Isolation ────────────────────

test('giveaways cannot be looked up, ended, rerolled, or cancelled from another guild', async () => {
    const g = giveaways.createGiveaway({
        guildId: 'guild-victim',
        channelId: 'ch-1',
        prize: 'Nitro',
        durationMs: 60000,
        winners: 1,
        hostId: 'host-1',
    });

    assert.equal(giveaways.getGiveaway(g.id, 'guild-attacker'), null);
    assert.equal(giveaways.getGiveawayByMessageRef(g.id, 'guild-attacker'), null);
    assert.equal(giveaways.getGiveawayByMessageRef('https://discord.com/channels/guild-victim/ch-1/123456789012345678', 'guild-attacker'), null);

    const cancelRes = giveaways.cancelGiveaway(g.id, 'guild-attacker');
    assert.match(cancelRes.error, /not found/i);

    const endRes = await giveaways.endGiveaway(g.id, { guildId: 'guild-attacker' });
    assert.match(endRes.error, /not found/i);

    // Legitimate same-guild operations still succeed
    const okEnd = await giveaways.endGiveaway(g.id, { guildId: 'guild-victim' });
    assert.equal(okEnd.success, true);

    const crossReroll = await giveaways.rerollGiveaway(g.id, { guildId: 'guild-attacker' });
    assert.match(crossReroll.error, /not found/i);

    const okReroll = await giveaways.rerollGiveaway(g.id, { guildId: 'guild-victim' });
    assert.equal(okReroll.success, true);
});

// ──────────────────── 2. Owner-Only Commands & /perm revoke all ────────────────────

test('OWNER_ONLY_COMMANDS reject DB /perm grants in ownerGuard and handlers', async () => {
    const staffId = 'staff-user-1';
    for (const cmd of ['dashaccess', 'dashboard', 'server_leave', 'shutdown', 'perm', 'deploy']) {
        assert.ok(OWNER_ONLY_COMMANDS.has(cmd), `${cmd} must be in OWNER_ONLY_COMMANDS`);
        grantPermission('guild-1', cmd, staffId);
        assert.equal(hasCommandAccess('guild-1', cmd, staffId), false, `DB grant must not authorize ${cmd}`);

        const replies = [];
        const allowed = ownerGuard({
            commandName: cmd,
            user: { id: staffId },
            guild: { id: 'guild-1' },
            reply: async (o) => { replies.push(o); },
        });
        assert.equal(allowed, false);
        assert.match(replies[0].content, /Only the bot owner/i);
    }

    // Defense in depth inside owner.js handlers even if called directly
    const directReplies = [];
    await executeShutdown({
        user: { id: staffId, tag: 'staff#0001' },
        reply: async (o) => { directReplies.push(o); },
    });
    assert.match(directReplies[0].content, /Only the bot owner/i);

    // Prefix ;dashaccess add refuses to print token publicly if DM fails
    const prefixReplies = [];
    await executeDashAccess({
        isPrefix: true,
        user: { id: 'bot-owner-999', tag: 'owner#0001' },
        options: {
            getSubcommand: () => 'add',
            getUser: () => ({ id: 'target-dm-closed', send: async () => { throw new Error('DMs closed'); } }),
        },
        reply: async (o) => { prefixReplies.push(o); },
    });
    assert.match(prefixReplies[0].content, /slash command/i);
    assert.ok(!JSON.stringify(prefixReplies[0]).includes('Access Token'), 'token must never be printed in prefix reply');
});

test('/perm revoke all deletes EVERY permission row for that user in the guild', async () => {
    const uid = 'revoked-mod';
    grantPermission('guild-p', 'kick', uid);
    grantPermission('guild-p', 'temprole', uid);
    grantPermission('guild-p', 'giveaway', uid);
    grantPermission('guild-p', 'logs', uid);

    const replies = [];
    await executePerm({
        user: { id: 'bot-owner-999', tag: 'owner#0001' },
        guild: { id: 'guild-p', name: 'G', iconURL: () => null },
        options: {
            getSubcommand: () => 'revoke',
            getUser: () => ({ id: uid, toString: () => `<@${uid}>` }),
            getString: () => 'all',
        },
        reply: async (o) => { replies.push(o); },
    });

    assert.equal(hasPermission('guild-p', 'kick', uid), false);
    assert.equal(hasPermission('guild-p', 'temprole', uid), false);
    assert.equal(hasPermission('guild-p', 'giveaway', uid), false);
    assert.equal(hasPermission('guild-p', 'logs', uid), false);
});

// ──────────────────── 3. Interaction Permission Revalidation, Warn Hierarchy & Ban Seconds ────────────────────

test('moderation confirm buttons and log-search buttons reject revoked permissions', async () => {
    const modId = 'mod-revoked';
    const updates = [];
    const guild = {
        id: 'guild-m',
        ownerId: 'someone-else',
        name: 'G',
        iconURL: () => null,
        members: {
            me: { permissions: new PermissionsBitField(PermissionsBitField.Flags.Administrator) },
            fetch: async () => ({ id: 't1', kickable: true, roles: { highest: { position: 1 } }, kick: async () => { throw new Error('should not kick'); } }),
        },
        bans: { create: async () => { throw new Error('should not ban'); } },
    };

    const makeBtn = () => ({
        user: { id: modId, tag: 'mod#1' },
        guild,
        message: { id: 'm-1', embeds: [{ fields: [] }] },
        channel: { isTextBased: () => true, bulkDelete: async () => { throw new Error('should not purge'); } },
        update: async (o) => { updates.push(o); },
    });

    // Without grants, every confirm action fails closed
    await modInteractions.handleConfirmKick(makeBtn(), ['ck', modId, 't1']);
    await modInteractions.handleConfirmBan(makeBtn(), ['cb', modId, 't1']);
    await modInteractions.handleConfirmTempBan(makeBtn(), ['ctb', modId, 't1', '1h', '0']);
    await modInteractions.handleConfirmPurge(makeBtn(), ['cp', modId, '10']);
    await modInteractions.handleWarnModalOpen(makeBtn(), ['wm', modId, 't1']);

    assert.equal(updates.length, 5);
    for (const u of updates) {
        assert.match(u.content, /no longer have permission/i);
        assert.deepEqual(u.components, []);
    }

    // Log-search button also rejects revoked /logs permission and destroys session
    const session = logSearch.createSession({ userId: modId, guildId: 'guild-m', rows: [{ id: 1, content: 'secret', action: 'deleted', author_id: 'x', author_tag: 'x', channel_id: 'c', timestamp: Date.now() }], filters: {} });
    const lsUpdates = [];
    await handleLogSearchButton({
        user: { id: modId, tag: 'mod#1' },
        guild,
        update: async (o) => { lsUpdates.push(o); },
    }, ['ls', modId, session.id, '0']);
    assert.match(lsUpdates[0].content, /no longer have permission/i);
    assert.equal(logSearch.getSession(session.id, { userId: modId, guildId: 'guild-m' }), null, 'session must be destroyed on auth failure');
});

test('warn enforces hierarchy and wm_ modal prompt is single-use', async () => {
    const modId = 'mod-low';
    const highId = 'admin-high';
    grantPermission('guild-w', 'warn', modId);

    const modMember = { id: modId, roles: { highest: { position: 10 } } };
    const highMember = { id: highId, roles: { highest: { position: 80 } } };
    const lowMember = { id: 'low-target', roles: { highest: { position: 2 } } };
    const membersMap = new Map([[modId, modMember], [highId, highMember], ['low-target', lowMember]]);
    const guild = {
        id: 'guild-w',
        ownerId: 'server-owner',
        name: 'G',
        iconURL: () => null,
        members: { cache: membersMap, fetch: async (id) => membersMap.get(id) || null },
    };

    // 1. /warn refuses target outranking moderator
    const warnReplies = [];
    await executeWarn({
        guild,
        user: { id: modId, tag: 'mod#1' },
        member: modMember,
        options: {
            getUser: () => ({ id: highId, tag: 'admin#1', toString: () => `<@${highId}>` }),
            getString: () => 'test reason',
        },
        reply: async (o) => { warnReplies.push(o); },
    });
    assert.match(warnReplies[0].content, /at or above yours/i);

    // 2. Single-use wm_ submit disables prompt and rejects replay
    let promptEdited = false;
    const submitReplies = [];
    const makeModalSubmit = () => ({
        guild,
        user: { id: modId, tag: 'mod#1', toString: () => `<@${modId}>` },
        member: modMember,
        message: { id: 'warn-prompt-msg-1', edit: async () => { promptEdited = true; } },
        fields: { getTextInputValue: () => 'First valid warning' },
        reply: async (o) => { submitReplies.push(o); },
        followUp: async () => {},
    });

    await modInteractions.handleWarnSubmit(makeModalSubmit(), ['wr', modId, 'low-target']);
    assert.equal(promptEdited, true);
    assert.equal(submitReplies.length, 1);

    // Second submit against same prompt message ID is rejected
    await modInteractions.handleWarnSubmit(makeModalSubmit(), ['wr', modId, 'low-target']);
    assert.match(submitReplies[1].content, /already been submitted/i);
    revokePermission('guild-w', 'warn', modId);
});

test('/ban encodes exact deleteSeconds and handleConfirmBan honors it', async () => {
    const createdReplies = [];
    const guild = {
        id: 'guild-b',
        ownerId: 'bot-owner-999',
        name: 'G',
        iconURL: () => null,
        members: {
            me: { permissions: new PermissionsBitField(PermissionsBitField.Flags.BanMembers) },
            fetch: async () => null,
        },
    };
    await executeBan({
        guild,
        user: { id: 'bot-owner-999', tag: 'owner#1' },
        options: {
            getUser: () => ({ id: 'target-555', toString: () => '<@target-555>' }),
            getString: (n) => (n === 'delete_messages' ? 'hour' : (n === 'reason' ? 'spam' : null)),
        },
        reply: async (o) => { createdReplies.push(o); },
    });
    const confirmId = createdReplies[0].components[0].components[0].data.custom_id;
    assert.equal(confirmId, 'cb_bot-owner-999_target-555_3600');

    let passedOpts = null;
    await modInteractions.handleConfirmBan({
        guild: {
            ...guild,
            bans: { create: async (_id, opts) => { passedOpts = opts; } },
        },
        client: { users: { fetch: async () => null } },
        user: { id: 'bot-owner-999', tag: 'owner#1' },
        message: { embeds: [{ fields: [{ name: 'Reason', value: 'spam' }] }] },
        update: async () => {},
    }, confirmId.split('_'));
    assert.equal(passedOpts.deleteMessageSeconds, 3600);
});

// ──────────────────── 4. Prefix Channel Scoping & /say Mentions ────────────────────

test('prefix resolveChannel never resolves channels from another guild', async () => {
    const foreignChannel = { id: '999999999999999999', name: 'victim-general', send: async () => { throw new Error('cross-guild send'); } };
    const message = {
        guild: { id: 'guild-a', channels: { cache: new Map() } },
        client: { channels: { cache: new Map([['999999999999999999', foreignChannel]]) } },
    };
    const resolved = resolveChannel('999999999999999999', message);
    assert.notEqual(resolved, foreignChannel);
    await assert.rejects(() => resolved.send('hi'), /not be found in this server/i);
});

test('prefix shim exposes memberPermissions and /say restricts allowedMentions', async () => {
    const perms = new PermissionsBitField(PermissionsBitField.Flags.ManageGuild);
    const { shim } = buildPrefixInteraction({
        author: { id: 'u1', tag: 'u#1' },
        member: { permissions: perms },
        guild: { id: 'g1', channels: { cache: new Map() }, members: { cache: new Map() } },
        channel: { id: 'c1' },
        channelId: 'c1',
        client: {},
        reply: async () => ({}),
    }, 'raidmode', ['status'], ';');
    assert.equal(shim.memberPermissions, perms);
    assert.equal(shim.isPrefix, true);

    const sent = [];
    await executeSay({
        user: { id: 'bot-owner-999', tag: 'owner#1' },
        options: {
            getChannel: () => ({ isTextBased: () => true, send: async (p) => { sent.push(p); }, toString: () => '#ch' }),
            getString: () => 'hello @everyone <@&12345>',
        },
        reply: async () => {},
    });
    assert.deepEqual(sent[0].allowedMentions, { parse: ['users'] });

    // /announce with ping:true blocked for non-owner without MentionEveryone
    const annReplies = [];
    await executeAnnounce({
        user: { id: 'mod-no-ping', tag: 'mod#1' },
        member: { permissions: new PermissionsBitField(PermissionsBitField.Flags.ManageGuild) },
        guild: { name: 'G', iconURL: () => null },
        options: {
            getChannel: () => ({ isTextBased: () => true, send: async () => { throw new Error('should not send'); } }),
            getString: () => 'Notice',
            getBoolean: () => true,
        },
        reply: async (o) => { annReplies.push(o); },
    });
    assert.match(annReplies[0].content, /Mention Everyone/i);
});

// ──────────────────── 5. ReDoS Guard, AutoMod URLs, Custom Commands & Temp Roles ────────────────────

test('regexGuard blocks backreferences, bounded-outer ambiguous groups, and adjacent unbounded quantifiers', () => {
    const bypassedPreviously = [
        '(a+){1,50}$',
        '(a|aa){30}$',
        '(a?){40}a{40}',
        'a+a+a+a+a+a+b',
        '.*.*.*.*x',
        '([a-z]+)\\1+',
        '(?<w>[a-z]+)\\k<w>+',
    ];
    for (const p of bypassedPreviously) {
        assert.notEqual(regexIssue(p), null, `ReDoS pattern must be rejected: ${p}`);
    }
    // Safe controls remain allowed
    assert.equal(regexIssue('(?=abc)a+'), null);
    assert.equal(regexIssue('\\b\\w+@\\w+\\.\\w+\\b'), null);
    assert.equal(regexIssue('(ab){2}'), null);
});

test('AutoMod isAllowedUrl enforces strict hostname boundaries', () => {
    assert.equal(isAllowedUrl('https://youtube.com/watch?v=1', ['youtube.com']), true);
    assert.equal(isAllowedUrl('https://www.youtube.com/watch?v=1', ['youtube.com']), true);
    assert.equal(isAllowedUrl('https://evil.com/?q=youtube.com', ['youtube.com']), false);
    assert.equal(isAllowedUrl('https://notyoutube.com/video', ['youtube.com']), false);
    assert.equal(isAllowedUrl('https://youtube.com.evil.com/x', ['youtube.com']), false);
    assert.equal(isAllowedUrl('https://youtube.com@evil.com/x', ['youtube.com']), false);
    assert.equal(isAllowedUrl('javascript:youtube.com', ['youtube.com']), false);
});

test('customCommands reserves aliases, validates update cooldown, throttles bursts, and narrows {args} mentions', async () => {
    assert.ok(cc.validateName('server').error);
    assert.ok(cc.validateName('growth').error);

    const ar = cc.addAutoresponder('guild-cc', { trigger: 'hi', response: 'hello' }, 'u1').responder;
    assert.ok(cc.updateAutoresponder('guild-cc', ar.id, { cooldownMs: -5 }).error);
    assert.ok(cc.updateAutoresponder('guild-cc', ar.id, { cooldownMs: 'NaN' }).error);

    cc.setCustomCommand('guild-cc', 'echo', { response: 'You said: {args}', asEmbed: false }, 'u1');
    const sent = [];
    const msg = {
        guild: { id: 'guild-cc', name: 'G', memberCount: 1 },
        author: { id: 'caller-1', username: 'caller', tag: 'caller#1', bot: false },
        member: { user: { id: 'caller-1', username: 'caller', tag: 'caller#1' }, guild: { name: 'G', memberCount: 1 } },
        channel: { id: 'c1', name: 'gen', send: async (p) => { sent.push(p); } },
        content: ';echo <@99999999>',
    };
    cc.resetAutoresponderThrottle();
    await cc.handleCustomCommand(msg, ';');
    await cc.handleCustomCommand(msg, ';'); // immediate repeat throttled
    assert.equal(sent.length, 1, 'rapid repeat custom command must be throttled');
    assert.deepEqual(sent[0].allowedMentions, { users: ['caller-1'], repliedUser: false });
});

test('tempRoles retries on transient member fetch error and never auto-restores dangerous roles on rejoin', async () => {
    const dangerRole = {
        id: 'r-danger',
        name: 'TrialAdmin',
        position: 5,
        managed: false,
        permissions: new PermissionsBitField(PermissionsBitField.Flags.Administrator),
    };
    const safeRole = {
        id: 'r-mute',
        name: 'Muted',
        position: 2,
        managed: false,
        permissions: new PermissionsBitField(0n),
    };

    // 1. Transient fetch error during sweep does NOT drop the expired row immediately
    tempRoles.addTempRole({ guildId: 'g-tr', userId: 'u-tr', roleId: 'r-mute', durationMs: 60000, grantedBy: 'owner' });
    const { getDb } = require('../src/db');
    getDb().prepare("UPDATE temp_roles SET expires_at = 1 WHERE guild_id = 'g-tr' AND user_id = 'u-tr'").run();

    tempRoles.setTempRoleClient({
        guilds: {
            cache: new Map([['g-tr', {
                id: 'g-tr',
                available: true,
                members: {
                    cache: new Map(),
                    fetch: async () => { throw new Error('503 Service Unavailable'); },
                },
            }]]),
        },
    });
    await tempRoles.sweepExpiredTempRoles();
    const rowAfterTransient = tempRoles.getTempRole('g-tr', 'u-tr', 'r-mute');
    assert.ok(rowAfterTransient, 'transient fetch error must preserve row for retry');
    assert.equal(rowAfterTransient.attempts, 1);

    // 2. Rejoin auto-restore skips & removes dangerous role, restores safe role
    tempRoles.addTempRole({ guildId: 'g-rejoin', userId: 'u-rejoin', roleId: 'r-danger', durationMs: 300000, grantedBy: 'owner' });
    tempRoles.addTempRole({ guildId: 'g-rejoin', userId: 'u-rejoin', roleId: 'r-mute', durationMs: 300000, grantedBy: 'owner' });
    const restoredIds = [];
    const count = await tempRoles.restoreTempRolesForMember({
        user: { id: 'u-rejoin', bot: false },
        guild: {
            id: 'g-rejoin',
            roles: { cache: new Map([['r-danger', dangerRole], ['r-mute', safeRole]]) },
        },
        roles: { add: async (rid) => { restoredIds.push(rid); } },
    });
    assert.equal(count, 1);
    assert.deepEqual(restoredIds, ['r-mute']);
    assert.equal(tempRoles.getTempRole('g-rejoin', 'u-rejoin', 'r-danger'), null, 'dangerous temp role row dropped on rejoin');
});
