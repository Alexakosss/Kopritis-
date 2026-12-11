import { MessageFlags, SlashCommandBuilder, TextChannel, type ChatInputCommandInteraction, type GuildMember } from "discord.js";
import { config } from "../config.js";
import { isStaff } from "../permissions.js";
import type { RosterManager } from "../roster/roster.js";

export const data = new SlashCommandBuilder()
  .setName("roster")
  .setDescription("Post the username roster panel in this channel (staff only)");

export async function execute(interaction: ChatInputCommandInteraction, roster: RosterManager): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!isStaff(interaction.member as GuildMember | null)) {
    await interaction.editReply("Μόνο staff μπορεί να χρησιμοποιήσει το `/roster`.");
    return;
  }

  if (!(interaction.channel instanceof TextChannel) || !interaction.guild) {
    await interaction.editReply("This command only works in a regular text channel.");
    return;
  }

  if (!config.roster.adminChannelId) {
    await interaction.editReply("Set `ROSTER_ADMIN_CHANNEL_ID` (the private admin channel) first.");
    return;
  }

  await roster.postIn(interaction.channel, interaction.guild);
  await interaction.editReply("Roster panel posted here — members can now submit their usernames.");
}
