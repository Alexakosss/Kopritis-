import {
  ChannelType,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type GuildMember,
} from "discord.js";
import { config } from "../config.js";
import { isStaff } from "../permissions.js";

export const data = new SlashCommandBuilder()
  .setName("voicehub")
  .setDescription("Create the join-to-create voice hub in this category");

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!isStaff(interaction.member as GuildMember | null)) {
    await interaction.editReply("Μόνο staff μπορεί να χρησιμοποιήσει το `/voicehub`.");
    return;
  }

  if (!interaction.guild) {
    await interaction.editReply("This command only works in a server.");
    return;
  }

  const existing = interaction.guild.channels.cache.find(
    (channel) => channel.type === ChannelType.GuildVoice && channel.name === config.voice.hubName,
  );
  if (existing) {
    await interaction.editReply(`Το hub υπάρχει ήδη: <#${existing.id}>.`);
    return;
  }

  const parentId = interaction.channel && "parentId" in interaction.channel ? interaction.channel.parentId : undefined;
  const hub = await interaction.guild.channels.create({
    name: config.voice.hubName,
    type: ChannelType.GuildVoice,
    parent: parentId ?? undefined,
    reason: "Join-to-create voice hub",
  });

  await interaction.editReply(
    `Έτοιμο: <#${hub.id}> — όποιος μπαίνει εκεί παίρνει αυτόματα το δικό του προσωρινό voice.`,
  );
}
