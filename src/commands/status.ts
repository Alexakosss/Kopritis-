import { EmbedBuilder, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { getServerStatus } from "../services/minecraft.js";

export const data = new SlashCommandBuilder()
  .setName("status")
  .setDescription("Show the Minecraft server status");

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();

  const status = await getServerStatus();

  if (!status.online) {
    await interaction.editReply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xed4245)
          .setTitle("Server offline")
          .setDescription("Could not reach the Minecraft server."),
      ],
    });
    return;
  }

  const embed = new EmbedBuilder()
    .setColor(0x57f287)
    .setTitle("Server online")
    .addFields(
      { name: "Players", value: `${status.playerCount ?? 0} / ${status.maxPlayers ?? "?"}`, inline: true },
      { name: "Version", value: status.version || "unknown", inline: true },
      { name: "Latency", value: status.latencyMs !== undefined ? `${status.latencyMs} ms` : "unknown", inline: true },
    );

  if (status.motd) {
    embed.addFields({ name: "MOTD", value: status.motd.slice(0, 1024) });
  }

  if (status.players && status.players.length > 0) {
    embed.addFields({ name: "Online players", value: status.players.join(", ").slice(0, 1024) });
  }

  await interaction.editReply({ embeds: [embed] });
}
