import { MessageFlags, SlashCommandBuilder, TextChannel, type ChatInputCommandInteraction, type GuildMember } from "discord.js";
import type { PanelManager } from "../panel/panel.js";
import { isStaff } from "../permissions.js";

export const data = new SlashCommandBuilder()
  .setName("panel")
  .setDescription("Post the live animated player panel in this channel");

export async function execute(interaction: ChatInputCommandInteraction, panels: PanelManager): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!isStaff(interaction.member as GuildMember | null)) {
    await interaction.editReply("Μόνο staff μπορεί να χρησιμοποιήσει το `/panel`.");
    return;
  }

  if (!(interaction.channel instanceof TextChannel)) {
    await interaction.editReply("This command only works in a regular text channel.");
    return;
  }

  await panels.postIn(interaction.channel);
  await interaction.editReply("Live player panel posted here — it updates itself automatically.");
}
