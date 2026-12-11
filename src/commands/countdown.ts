import {
  ChannelType,
  MessageFlags,
  SlashCommandBuilder,
  TextChannel,
  type ChatInputCommandInteraction,
  type GuildMember,
} from "discord.js";
import { nextAthensTime, type GrandOpeningCountdown } from "../countdown/countdown.js";
import { isStaff } from "../permissions.js";

export const data = new SlashCommandBuilder()
  .setName("countdown")
  .setDescription("Post a live countdown to the grand opening")
  .addChannelOption((option) =>
    option
      .setName("channel")
      .setDescription("Where to post it (default: this channel)")
      .addChannelTypes(ChannelType.GuildText),
  )
  .addStringOption((option) =>
    option
      .setName("time")
      .setDescription("Opening time in Greece, e.g. 21:00 (default 21:00)")
      .setMinLength(4)
      .setMaxLength(5),
  );

export async function execute(interaction: ChatInputCommandInteraction, countdown: GrandOpeningCountdown): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!isStaff(interaction.member as GuildMember | null)) {
    await interaction.editReply("Μόνο staff μπορεί να χρησιμοποιήσει το `/countdown`.");
    return;
  }

  const channel = interaction.options.getChannel("channel") ?? interaction.channel;
  if (!(channel instanceof TextChannel)) {
    await interaction.editReply("This command only works in a regular text channel.");
    return;
  }

  const timeInput = interaction.options.getString("time") ?? "21:00";
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(timeInput.trim());
  if (!match) {
    await interaction.editReply("Λάθος ώρα — γράψε π.χ. `21:00`.");
    return;
  }

  const target = nextAthensTime(Number(match[1]), Number(match[2]));
  await countdown.postIn(channel, target);

  const unix = Math.floor(target / 1000);
  await interaction.editReply(
    `Το live countdown ανέβηκε στο <#${channel.id}> — θα ενημερώνεται μόνο του μέχρι <t:${unix}:t> (<t:${unix}:R>).`,
  );
}
