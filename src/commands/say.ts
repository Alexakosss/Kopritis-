import {
  AttachmentBuilder,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  NewsChannel,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextChannel,
  type ChatInputCommandInteraction,
} from "discord.js";
import { extname } from "node:path";

export const data = new SlashCommandBuilder()
  .setName("say")
  .setDescription("Send a message as the bot — plain text, files, or a Discohook-style embed")
  .addChannelOption((option) =>
    option
      .setName("channel")
      .setDescription("Channel to post in")
      .setRequired(true)
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
  )
  .addStringOption((option) =>
    option.setName("text").setDescription("Plain message text (shown above any embed)").setMaxLength(2000).setRequired(false),
  )
  .addAttachmentOption((option) =>
    option.setName("image").setDescription("File to attach").setRequired(false),
  )
  .addAttachmentOption((option) =>
    option.setName("image2").setDescription("Extra file (optional)").setRequired(false),
  )
  .addAttachmentOption((option) =>
    option.setName("image3").setDescription("Extra file (optional)").setRequired(false),
  )
  .addStringOption((option) =>
    option.setName("embed_title").setDescription("Embed title").setMaxLength(256).setRequired(false),
  )
  .addStringOption((option) =>
    option
      .setName("embed_description")
      .setDescription("Embed body — line breaks are supported")
      .setMaxLength(4000)
      .setRequired(false),
  )
  .addStringOption((option) =>
    option.setName("color").setDescription("Embed accent color, e.g. #5865F2").setMaxLength(7).setRequired(false),
  )
  .addAttachmentOption((option) =>
    option.setName("embed_image").setDescription("Large image inside the embed").setRequired(false),
  )
  .addAttachmentOption((option) =>
    option.setName("embed_thumbnail").setDescription("Small thumbnail in the embed corner").setRequired(false),
  )
  .addStringOption((option) =>
    option.setName("embed_footer").setDescription("Small footer text").setMaxLength(2048).setRequired(false),
  );

function parseColor(input: string): number | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(input.trim());
  return match ? Number.parseInt(match[1], 16) : null;
}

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

  const title = interaction.options.getString("embed_title")?.trim() ?? "";
  const description = interaction.options.getString("embed_description")?.trim() ?? "";
  const footer = interaction.options.getString("embed_footer")?.trim() ?? "";
  const colorInput = interaction.options.getString("color");
  const embedImage = interaction.options.getAttachment("embed_image");
  const embedThumbnail = interaction.options.getAttachment("embed_thumbnail");

  let color: number | undefined;
  if (colorInput) {
    const parsed = parseColor(colorInput);
    if (parsed === null) {
      await interaction.editReply("Invalid `color` — use a hex code like `#5865F2`.");
      return;
    }
    color = parsed;
  }

  const wantsEmbed = Boolean(title || description || footer || colorInput || embedImage || embedThumbnail);
  let embed: EmbedBuilder | undefined;

  if (wantsEmbed) {
    if (!title && !description && !embedImage && !embedThumbnail) {
      await interaction.editReply("To build an embed, add at least a title, a description, or an image.");
      return;
    }

    embed = new EmbedBuilder().setColor(color ?? 0x5865f2);
    if (title) embed.setTitle(title);
    if (description) embed.setDescription(description);
    if (footer) embed.setFooter({ text: footer });

    if (embedImage) {
      const name = `embed-image${extname(embedImage.name) || ".png"}`;
      embed.setImage(`attachment://${name}`);
      files.push(new AttachmentBuilder(embedImage.url, { name }));
    }
    if (embedThumbnail) {
      const name = `embed-thumbnail${extname(embedThumbnail.name) || ".png"}`;
      embed.setThumbnail(`attachment://${name}`);
      files.push(new AttachmentBuilder(embedThumbnail.url, { name }));
    }
  }

  if (!text && files.length === 0 && !embed) {
    await interaction.editReply("Provide some text, an image, or embed content.");
    return;
  }

  try {
    await target.send({
      content: text || undefined,
      files,
      embeds: embed ? [embed] : [],
    });
  } catch (error) {
    console.error("Failed to send /say message:", error);
    await interaction.editReply(
      `Couldn't send to ${target} — check that I have **View Channel**, **Send Messages** and **Attach Files** there.`,
    );
    return;
  }

  await interaction.editReply(`Message sent to ${target}.`);
}
