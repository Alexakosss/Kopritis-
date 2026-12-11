import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  DiscordjsError,
  DiscordjsErrorCodes,
  EmbedBuilder,
  FileUploadBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  NewsChannel,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextChannel,
  TextInputStyle,
  type ChatInputCommandInteraction,
  type GuildMember,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { extname } from "node:path";
import { isStaff } from "../permissions.js";

const PROMPT_TIMEOUT_MS = 2 * 60 * 1000;
const MODAL_TIMEOUT_MS = 15 * 60 * 1000;

const EMBED_COLORS = [
  { label: "Blurple", value: "#5865F2", emoji: "🟦" },
  { label: "Πράσινο", value: "#23A55A", emoji: "🟩" },
  { label: "Κόκκινο", value: "#ED4245", emoji: "🟥" },
  { label: "Κίτρινο", value: "#FEE75C", emoji: "🟨" },
  { label: "Πορτοκαλί", value: "#F97316", emoji: "🟧" },
  { label: "Ροζ", value: "#EB459E", emoji: "🌸" },
  { label: "Μωβ", value: "#9B59B6", emoji: "🟪" },
  { label: "Τιρκουάζ", value: "#1ABC9C", emoji: "🧊" },
  { label: "Μαύρο", value: "#000000", emoji: "⬛" },
  { label: "Άσπρο", value: "#FFFFFF", emoji: "⬜" },
] as const;

type PostableChannel = TextChannel | NewsChannel;
type SayMode = "normal" | "embed";

export const data = new SlashCommandBuilder()
  .setName("say")
  .setDescription("Send a message as the bot — normal message or Discohook-style embed")
  .addChannelOption((option) =>
    option
      .setName("channel")
      .setDescription("Where to post (if omitted, you'll pick it in a menu)")
      .setRequired(false)
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
  );

function isPostable(channel: unknown): channel is PostableChannel {
  return channel instanceof TextChannel || channel instanceof NewsChannel;
}

function parseColor(input: string): number | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(input.trim());
  return match ? Number.parseInt(match[1], 16) : null;
}

async function respond(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  const payload = { content, flags: MessageFlags.Ephemeral } as const;
  if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
  else await interaction.reply(payload);
}

async function prompt(
  interaction: ChatInputCommandInteraction,
  content: string,
  row: ActionRowBuilder<ChannelSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>,
): Promise<void> {
  const payload = { content, components: [row] };
  if (interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

async function pickChannel(interaction: ChatInputCommandInteraction): Promise<PostableChannel | null> {
  const select = new ChannelSelectMenuBuilder()
    .setCustomId("say-channel")
    .setPlaceholder("Επιλογή καναλιού")
    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    .setMinValues(1)
    .setMaxValues(1);

  await prompt(
    interaction,
    "Πού να στείλω το μήνυμα;",
    new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(select),
  );

  const promptMessage = await interaction.fetchReply();
  const choice = await promptMessage.awaitMessageComponent({
    time: PROMPT_TIMEOUT_MS,
    filter: (component) => component.user.id === interaction.user.id && component.customId === "say-channel",
  });

  if (!choice.isChannelSelectMenu()) return null;

  const picked = choice.channels.first();
  await choice.update({ content: picked ? `Κανάλι: ${picked}` : "Κανάλι: —", components: [] });

  if (!picked || !isPostable(picked)) {
    await interaction.followUp({
      content: "That channel type isn't supported — pick a regular text channel.",
      flags: MessageFlags.Ephemeral,
    });
    return null;
  }

  return picked;
}

async function askMode(
  interaction: ChatInputCommandInteraction,
  channel: PostableChannel,
): Promise<{ mode: SayMode; choice: MessageComponentInteraction }> {
  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("say-mode:normal").setLabel("Κανονικό μήνυμα").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId("say-mode:embed").setLabel("Discohook style").setStyle(ButtonStyle.Secondary),
  );

  await prompt(interaction, `Πώς να στείλω το μήνυμα στο ${channel};`, buttons);

  const promptMessage = await interaction.fetchReply();
  const choice = await promptMessage.awaitMessageComponent({
    time: PROMPT_TIMEOUT_MS,
    filter: (component) => component.user.id === interaction.user.id && component.isButton(),
  });

  return { mode: choice.customId === "say-mode:embed" ? "embed" : "normal", choice };
}

function textLabel(
  customId: string,
  label: string,
  style: TextInputStyle,
  maxLength: number,
  placeholder?: string,
  description?: string,
): LabelBuilder {
  const labelBuilder = new LabelBuilder().setLabel(label);
  if (description) labelBuilder.setDescription(description);
  return labelBuilder.setTextInputComponent((input) => {
    input.setCustomId(customId).setStyle(style).setMaxLength(maxLength).setRequired(false);
    if (placeholder) input.setPlaceholder(placeholder);
    return input;
  });
}

function colorLabel(): LabelBuilder {
  return new LabelBuilder()
    .setLabel("Χρώμα")
    .setDescription("Διάλεξε χρώμα για το embed")
    .setStringSelectMenuComponent((select) =>
      select
        .setCustomId("color")
        .setPlaceholder("Χρώμα")
        .setMinValues(1)
        .setMaxValues(1)
        .setRequired(true)
        .addOptions(EMBED_COLORS.map((color) => ({ label: color.label, value: color.value, emoji: { name: color.emoji } }))),
    );
}

function fileUploadLabel(): LabelBuilder {
  return new LabelBuilder()
    .setLabel("Εικόνες")
    .setDescription("Προαιρετικά, έως 10 αρχεία / 20 MB το καθένα")
    .setFileUploadComponent((upload) =>
      upload.setCustomId("files").setMinValues(0).setMaxValues(10).setRequired(false),
    );
}

function buildModal(mode: SayMode, customId: string): ModalBuilder {
  const modal = new ModalBuilder().setCustomId(customId).setTitle("Αποστολή μηνύματος");

  modal.addComponents(
    ...(mode === "normal"
      ? [textLabel("message", "Μήνυμα", TextInputStyle.Paragraph, 2000, "Γράψε το μήνυμα…"), fileUploadLabel()]
      : [
          textLabel("title", "Τίτλος", TextInputStyle.Short, 256),
          textLabel("description", "Περιγραφή", TextInputStyle.Paragraph, 4000),
          colorLabel(),
          textLabel(
            "footer",
            "Footer",
            TextInputStyle.Short,
            2048,
            undefined,
            "Προαιρετικό — μικρό κείμενο στο κάτω μέρος του embed",
          ),
          fileUploadLabel(),
        ]),
  );

  return modal;
}

async function sendFromModal(submit: ModalSubmitInteraction, channel: PostableChannel, mode: SayMode): Promise<void> {
  const uploads = [...(submit.fields.getUploadedFiles("files")?.values() ?? [])];

  if (mode === "normal") {
    const text = submit.fields.getTextInputValue("message").trim();
    if (!text && uploads.length === 0) {
      await submit.editReply("Γράψε κείμενο ή πρόσθεσε αρχεία.");
      return;
    }

    await channel.send({
      content: text || undefined,
      files: uploads.map((file) => new AttachmentBuilder(file.url, { name: file.name })),
    });
  } else {
    const title = submit.fields.getTextInputValue("title").trim();
    const description = submit.fields.getTextInputValue("description").trim();
    const [colorValue] = submit.fields.getStringSelectValues("color");
    const footer = submit.fields.getTextInputValue("footer").trim();

    const color = (colorValue ? parseColor(colorValue) : null) ?? 0x5865f2;

    const files: AttachmentBuilder[] = [];
    const embed = new EmbedBuilder().setColor(color);
    if (title) embed.setTitle(title);
    if (description) embed.setDescription(description);
    if (footer) embed.setFooter({ text: footer });

    const [imageFile, thumbnailFile, ...extraFiles] = uploads;
    if (imageFile) {
      const name = `embed-image${extname(imageFile.name) || ".png"}`;
      embed.setImage(`attachment://${name}`);
      files.push(new AttachmentBuilder(imageFile.url, { name }));
    }
    if (thumbnailFile) {
      const name = `embed-thumbnail${extname(thumbnailFile.name) || ".png"}`;
      embed.setThumbnail(`attachment://${name}`);
      files.push(new AttachmentBuilder(thumbnailFile.url, { name }));
    }
    for (const extra of extraFiles) {
      files.push(new AttachmentBuilder(extra.url, { name: extra.name }));
    }

    if (!title && !description && !imageFile) {
      await submit.editReply("Για embed βάλε τουλάχιστον τίτλο, περιγραφή ή εικόνα.");
      return;
    }

    await channel.send({ embeds: [embed], files });
  }

  await submit.editReply(`Το μήνυμα στάλθηκε στο ${channel}.`);
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  try {
    if (!isStaff(interaction.member as GuildMember | null)) {
      await respond(interaction, "Μόνο staff μπορεί να χρησιμοποιήσει το `/say`.");
      return;
    }

    const optionChannel = interaction.options.getChannel("channel");
    let channel: PostableChannel | null = isPostable(optionChannel) ? optionChannel : null;

    if (optionChannel && !channel) {
      await respond(interaction, "That channel type isn't supported — pick a regular text channel.");
      return;
    }

    if (!channel) {
      channel = await pickChannel(interaction);
      if (!channel) return;
    }

    const { mode, choice } = await askMode(interaction, channel);

    const modalId = `say-modal:${mode}:${channel.id}`;
    await choice.showModal(buildModal(mode, modalId));

    const submit = await choice.awaitModalSubmit({
      time: MODAL_TIMEOUT_MS,
      filter: (modal) => modal.customId === modalId && modal.user.id === interaction.user.id,
    });

    await submit.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      await sendFromModal(submit, channel, mode);
    } catch (error) {
      console.error("Failed to send /say message:", error);
      await submit.editReply(
        `Δεν μπόρεσα να στείλω στο ${channel} — τσέκαρε ότι έχω **View Channel**, **Send Messages** και **Attach Files**.`,
      );
    }

    await interaction.editReply({ components: [] }).catch(() => undefined);
  } catch (error) {
    if (error instanceof DiscordjsError && error.code === DiscordjsErrorCodes.InteractionCollectorError) {
      await respond(interaction, "Έληξε ο χρόνος — τρέξε ξανά το `/say`.").catch(() => undefined);
      return;
    }
    console.error("Error in /say:", error);
    await respond(interaction, "Κάτι πήγε στραβά με το `/say`.").catch(() => undefined);
  }
}
