import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type GuildMember,
} from "discord.js";
import type { CoordsRequester } from "../bridge/coords.js";
import { config } from "../config.js";
import { isStaff } from "../permissions.js";

const ENVIRONMENTS: Record<string, string> = {
  NORMAL: "🌍 Overworld",
  NETHER: "🔥 Nether",
  THE_END: "🌌 The End",
};

function formatCoordinate(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

export const data = new SlashCommandBuilder()
  .setName("coords")
  .setDescription("Show where every online player is (staff only)");

export async function execute(
  interaction: ChatInputCommandInteraction,
  coords: CoordsRequester,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!config.secondGuildId || interaction.guildId !== config.secondGuildId) {
    await interaction.editReply("This command is not available on this server.");
    return;
  }

  if (!isStaff(interaction.member as GuildMember | null)) {
    await interaction.editReply("Only staff can use `/coords`.");
    return;
  }

  const players = await coords.request();
  if (players === null) {
    await interaction.editReply(
      "The server didn't answer. Make sure the updated KopritesBridge plugin is installed and the server is up.",
    );
    return;
  }
  if (players.length === 0) {
    await interaction.editReply("Nobody is online right now.");
    return;
  }

  const lines = players.map(
    (player) =>
      `**${player.name}** — ${ENVIRONMENTS[player.environment] ?? player.environment} · \`${formatCoordinate(player.x)}, ${formatCoordinate(player.y)}, ${formatCoordinate(player.z)}\``,
  );

  const embed = new EmbedBuilder()
    .setColor(0x3ddc84)
    .setTitle("ONLINE PLAYERS · COORDINATES")
    .setDescription(lines.join("\n"))
    .setFooter({ text: "Only you can see this" });

  await interaction.editReply({ embeds: [embed] });
}
