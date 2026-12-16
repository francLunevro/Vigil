const { isOwner } = require('../helpers');
const { hasPermission } = require('../permissions');
const { OWNER_ONLY_COMMANDS } = require('../commandPolicy');

// Shared authorization check for slash commands, prefix commands, and
// persistent interaction buttons/modals. Owner-only commands can never be
// satisfied by a DB `/perm` grant.
function hasCommandAccess(guildId, commandName, userId) {
    if (!userId) return false;
    if (isOwner(userId)) return true;
    if (OWNER_ONLY_COMMANDS.has(commandName)) return false;
    if (!guildId) return false;
    return hasPermission(guildId, commandName, userId);
}

// Guard: only allow bot owner OR users who've been granted permission for this command
function ownerGuard(interaction) {
    const userId = interaction.user.id;
    const commandName = interaction.commandName;

    if (isOwner(userId)) return true;

    if (OWNER_ONLY_COMMANDS.has(commandName)) {
        interaction.reply({
            content: '\u274C Only the bot owner can use this command.',
            ephemeral: true,
        }).catch(err => console.error('[Guard] Reply failed:', err.message));
        return false;
    }

    // Check if user has been granted permission for this command
    if (interaction.guild && hasPermission(interaction.guild.id, commandName, userId)) return true;

    // Denied
    interaction.reply({
        content: '\u274C You don\'t have permission to use this command. Only the bot owner or users granted access via `/perm` can use it.',
        ephemeral: true,
    }).catch(err => console.error('[Guard] Reply failed:', err.message));
    return false;
}

module.exports = { ownerGuard, hasCommandAccess };
