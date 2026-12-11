const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const db = require('../db/database.js');
const BOT_OWNER_ID = '182938628643749888';

module.exports = {
    data: new SlashCommandBuilder()
        .setName('group')
        .setDescription('Group-owner settings for a relay group.')
        .addSubcommand(sc => sc
            .setName('disable_mentions')
            .setDescription('Stop cross-server @user and @role pings for a group (prevents wrong-person pings).')
            .addStringOption(o => o.setName('group_name').setDescription('The relay group name.').setRequired(true))
            .addBooleanOption(o => o.setName('disable').setDescription('True = no cross-server mention pings. False = allow.').setRequired(true)))
        .addSubcommand(sc => sc
            .setName('disable_replies')
            .setDescription('Stop cross-server reply pings to the replied-to author for a group.')
            .addStringOption(o => o.setName('group_name').setDescription('The relay group name.').setRequired(true))
            .addBooleanOption(o => o.setName('disable').setDescription('True = no cross-server reply pings. False = allow.').setRequired(true))),
    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        if (sub === 'disable_mentions') {
            const name = interaction.options.getString('group_name');
            const disable = interaction.options.getBoolean('disable');
            const g = db.prepare('SELECT group_id, owner_guild_id, owner_user_id FROM relay_groups WHERE group_name = ?').get(name);
            if (!g) return interaction.reply({ content: `No group named \`${name}\`.`, flags: MessageFlags.Ephemeral });
            const allowed = interaction.user.id === BOT_OWNER_ID || g.owner_user_id === interaction.user.id || g.owner_guild_id === interaction.guildId;
            if (!allowed) return interaction.reply({ content: 'Only the group owner can change this.', flags: MessageFlags.Ephemeral });
            db.prepare('UPDATE relay_groups SET disable_cross_mentions = ? WHERE group_id = ?').run(disable ? 1 : 0, g.group_id);
            return interaction.reply({ content: `Cross-server mentions for \`${name}\` are now **${disable ? 'DISABLED' : 'ENABLED'}**.`, flags: MessageFlags.Ephemeral });
        }
        if (sub === 'disable_replies') {
            const name = interaction.options.getString('group_name');
            const disable = interaction.options.getBoolean('disable');
            const g = db.prepare('SELECT group_id, owner_guild_id, owner_user_id FROM relay_groups WHERE group_name = ?').get(name);
            if (!g) return interaction.reply({ content: `No group named \`${name}\`.`, flags: MessageFlags.Ephemeral });
            const allowed = interaction.user.id === BOT_OWNER_ID || g.owner_user_id === interaction.user.id || g.owner_guild_id === interaction.guildId;
            if (!allowed) return interaction.reply({ content: 'Only the group owner can change this.', flags: MessageFlags.Ephemeral });
            db.prepare('UPDATE relay_groups SET disable_cross_replies = ? WHERE group_id = ?').run(disable ? 1 : 0, g.group_id);
            return interaction.reply({ content: `Cross-server reply pings for \`${name}\` are now **${disable ? 'DISABLED' : 'ENABLED'}**.`, flags: MessageFlags.Ephemeral });
        }
    }
};
