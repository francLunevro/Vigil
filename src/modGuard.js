// ──────────────────── Actor role hierarchy ────────────────────
// Discord refuses to let you kick, ban, time out, rename or edit the roles of a
// member whose highest role is at or above your own. The bot is the account
// making the API call though, so every check in this codebase was about the
// *bot's* position — `member.kickable`, `member.moderatable`, "that role is
// higher than my highest role", "than me". None of them look at the person who
// typed the command, so a moderator granted a command with `/perm` could kick,
// ban or time out an administrator who outranks them, and hand out roles above
// their own rank.
//
// This module is the missing half of that rule: it compares the invoker against
// the target member (and against a role being managed) so a grant only lets
// someone act on members they actually outrank.

const { isOwner } = require('./helpers');
const { PermissionFlagsBits } = require('discord.js');
const { hasPermission } = require('./permissions');

const MODERATION_GRANTS = [
    'kick', 'ban', 'tempban', 'unban', 'timeout', 'untimeout', 'warn', 'clearwarnings',
    'purge', 'lock', 'unlock', 'slowmode', 'role', 'nickname', 'tempvc',
];

function hasModerationAuthority(guild, member, channel) {
    return isOwner(member.id) || member.id === guild.ownerId ||
        member.permissions.any([
            PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild,
            PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers, PermissionFlagsBits.ModerateMembers,
        ]) ||
        channel.permissionsFor(member)?.any([PermissionFlagsBits.MoveMembers, PermissionFlagsBits.ManageChannels]) ||
        MODERATION_GRANTS.some(command => hasPermission(guild.id, command, member.id));
}

const DANGEROUS_ROLE_PERMISSIONS = [
    PermissionFlagsBits.Administrator,
    PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.BanMembers,
    PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.ManageWebhooks,
    PermissionFlagsBits.ManageChannels,
];

function roleHasDangerousPermissions(role) {
    if (!role || !role.permissions) return false;
    if (typeof role.permissions.any === 'function') {
        return role.permissions.any(DANGEROUS_ROLE_PERMISSIONS);
    }
    if (typeof role.permissions.has === 'function') {
        return DANGEROUS_ROLE_PERMISSIONS.some(flag => role.permissions.has(flag));
    }
    return false;
}

function actorMissingRolePermissions(actorMember, role) {
    if (!role || !role.permissions) return false;
    if (!actorMember || !actorMember.permissions || typeof actorMember.permissions.has !== 'function') return false;
    if (actorMember.permissions.has(PermissionFlagsBits.Administrator)) return false;
    for (const flag of DANGEROUS_ROLE_PERMISSIONS) {
        const roleHas = typeof role.permissions.has === 'function' ? role.permissions.has(flag) : false;
        if (roleHas && !actorMember.permissions.has(flag)) return true;
    }
    return false;
}

// A member's top role position, or null when there is no role data to read
// (test doubles and legacy shims). An unknown position is never used to block:
// in production both sides are cached GuildMembers, so this only ever lets
// stand-ins through unless `failClosed` is requested.
function topPosition(member) {
    const pos = member && member.roles && member.roles.highest ? member.roles.highest.position : null;
    return typeof pos === 'number' && Number.isFinite(pos) ? pos : null;
}

function resolveMember(guild, actorId) {
    const cache = guild && guild.members && guild.members.cache;
    if (!cache || typeof cache.get !== 'function') return null;
    return cache.get(actorId) || null;
}

// null when the action is allowed, otherwise a reason to show the invoker.
//   guild      — the guild the action runs in
//   actorId    — the invoking user
//   actor      — that user's member object, when the caller already has it
//   target     — the member being acted on (null when they aren't in the guild)
//   role       — a role being handed out or configured, when there is one
//   failClosed — reject when actor role data cannot be verified
function checkHierarchy({ guild, actorId, actor, target, role, failClosed = false }) {
    if (!guild || !actorId) return null;

    // The bot owner runs the bot, and the server owner outranks everyone in
    // their own guild — neither is limited by role position.
    if (isOwner(actorId) || (guild.ownerId && actorId === guild.ownerId)) return null;

    const actorMember = topPosition(actor) === null ? resolveMember(guild, actorId) : actor;
    const actorTop = topPosition(actorMember);
    if (actorTop === null) {
        return failClosed ? 'Your server role rank could not be verified for this action.' : null;
    }

    if (role) {
        if (typeof role.position === 'number' && actorTop <= role.position) {
            return 'That role is not below your highest role, so you cannot manage it.';
        }
        if (actorMissingRolePermissions(actorMember, role)) {
            return 'That role grants elevated server permissions you do not hold.';
        }
    }

    // Acting on yourself isn't a hierarchy question — Discord allows changing
    // your own nickname or roles.
    if (!target || target.id === actorId) return null;

    const targetTop = topPosition(target);
    if (targetTop !== null && actorTop <= targetTop) {
        return 'Their highest role is at or above yours, so you cannot act on them.';
    }
    return null;
}

// Centralized validation for assigning or publishing a role (self-assignable
// reaction roles, role menus, or direct role grants).
function checkRoleAssignment({ guild, actorId, actor, role, isOwnerActor = false, selfAssignable = false, failClosed = false }) {
    if (!guild || !role) return 'Role not found.';
    const everyoneId = guild.roles?.everyone?.id || guild.id;
    if (role.id === everyoneId || role.name === '@everyone') {
        return 'Cannot assign or configure the @everyone role.';
    }
    if (role.managed) {
        return 'Cannot manage integration/bot-managed roles.';
    }
    const me = guild.members?.me;
    if (me?.permissions && typeof me.permissions.has === 'function' && !me.permissions.has(PermissionFlagsBits.ManageRoles)) {
        return 'Bot needs the Manage Roles permission.';
    }
    if (me?.roles?.highest) {
        const tooHigh = typeof role.comparePositionTo === 'function'
            ? role.comparePositionTo(me.roles.highest) >= 0
            : (typeof role.position === 'number' && typeof me.roles.highest.position === 'number' && role.position >= me.roles.highest.position);
        if (tooHigh) {
            return 'Role is higher than or equal to the bot\'s highest role.';
        }
    }
    if (selfAssignable && roleHasDangerousPermissions(role)) {
        return 'Roles with administrative or moderation permissions cannot be made self-assignable.';
    }
    if (isOwnerActor || isOwner(actorId) || (guild.ownerId && actorId === guild.ownerId)) {
        return null;
    }
    const actorMember = actor || resolveMember(guild, actorId);
    if (failClosed) {
        if (!actorMember) {
            return 'Only a server member with Manage Roles permission can configure roles here.';
        }
        if (actorMember.permissions && typeof actorMember.permissions.has === 'function' &&
            !actorMember.permissions.has(PermissionFlagsBits.ManageRoles) &&
            !actorMember.permissions.has(PermissionFlagsBits.Administrator)) {
            return 'You need the Manage Roles permission in this server to configure roles.';
        }
    }
    return checkHierarchy({ guild, actorId, actor: actorMember, role, failClosed });
}

// Convenience for slash/prefix handlers: resolves the invoker from the
// interaction (the prefix dispatcher's shim carries the real `member` too).
function hierarchyBlock(interaction, target, role) {
    if (!interaction) return null;
    return checkHierarchy({
        guild: interaction.guild,
        actorId: interaction.user && interaction.user.id,
        actor: interaction.member,
        target,
        role,
    });
}

module.exports = {
    DANGEROUS_ROLE_PERMISSIONS,
    roleHasDangerousPermissions,
    checkHierarchy,
    checkRoleAssignment,
    hierarchyBlock,
    topPosition,
    hasModerationAuthority,
};
