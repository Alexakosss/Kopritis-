import {
  AttachmentBuilder,
  ChannelType,
  MessageFlags,
  NewsChannel,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextChannel,
  type ChatInputCommandInteraction,
} from "discord.js";

export const data = new SlashCommandBuilder()
  .setName("say")
  .setDescription("Send a message as the bot to a channel")
  .addChannelOption((option) =>
    option
      .setName("channel")
      .setDescription("Channel to post in")
      .setRequired(true)
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
  )
  .addStringOption((option) =>
    option.setName("text").setDescription("Message text").setMaxLength(2000).setRequired(false),
  )
  .addAttachmentOption((option) =>
    option.setName("image").setDescription("Image or file to attach").setRequired(false),
  )
  .addAttachmentOption((option) =>
    option.setName("image2").setDescription("Extra file (optional)").setRequired(false),
  )
  .addAttachmentOption((option) =>
    option.setName("image3").setDescription("Extra file (optional)").setRequired(false),
  );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const target = interaction.options.getChannel("channel", true);
  if (!(target instanceof TextChannel || target instanceof NewsChannel)) {
    await interaction.editReply("That channel type isn't supported — pick a regular text channel.");
    return;
  }

  if (!target.permissionsFor(interaction.user)?.has(PermissionFlagsBits.ManageMessages)) {
    await interaction.editReply("You need the **Manage Messages** permission in that channel to use `/say`.");
    return;
  }

  const text = interaction.options.getString("text")?.trim() ?? "";
  const files = ["image", "image2", "image3"]
    .map((name) => interaction.options.getAttachment(name))
    .filter((attachment) => attachment !== null)
    .map((attachment) => new AttachmentBuilder(attachment.url, { name: attachment.name }));

  if (!text && files.length === 0) {
    await interaction.editReply("Provide some text, an image, or both.");
    return;
  }

  try {
    await target.send({ content: text || undefined, files });
  } catch (error) {
    console.error("Failed to send /say message:", error);
    await interaction.editReply(
      `Couldn't send to ${target} — check that I have **View Channel**, **Send Messages** and **Attach Files** there.`,
    );
    return;
  }

  await interaction.editReply(`Message sent to ${target}.`);
}
