import {
  MessageFlags,
  SlashCommandBuilder,
  TextChannel,
  type ChatInputCommandInteraction,
  type GuildMember,
} from "discord.js";
import { isStaff } from "../permissions.js";
import type { StatsManager } from "../stats/manager.js";

export const data = new SlashCommandBuilder()
  .setName("stats")
  .setDescription("Post the live server statistics panel in this channel");

export async function execute(interaction: ChatInputCommandInteraction, stats: StatsManager): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!isStaff(interaction.member as GuildMember | null)) {
    await interaction.editReply("Μόνο staff μπορεί να χρησιμοποιήσει το `/stats`.");
    return;
  }

  if (!(interaction.channel instanceof TextChannel)) {
    await interaction.editReply("This command only works in a regular text channel.");
    return;
  }

  await stats.postIn(interaction.channel);
  await interaction.editReply("Live stats panel posted — it refreshes every 2 minutes.");
}
