import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextChannel,
  TextInputStyle,
  type ButtonInteraction,
  type Client,
  type Guild,
  type GuildMember,
  type ModalSubmitInteraction,
} from "discord.js";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { isStaff } from "../permissions.js";
import { emojiMarkup, ensureRosterEmoji } from "./emoji.js";

const STATE_FILE = path.resolve("data", "roster.json");
const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,16}$/;
const MAX_KEPT_REQUESTS = 300;

interface RosterEntry {
  name: string;
  userId: string;
  approvedAt: number;
}

interface RosterRequest {
  id: string;
  name: string;
  userId: string;
  status: "pending" | "approved" | "rejected";
  createdAt: number;
  channelId?: string;
  messageId?: string;
  reviewerId?: string;
  reason?: string;
}

interface RosterState {
  channelId: string;
  messageId: string;
  emojiId?: string;
  entries: RosterEntry[];
  requests: RosterRequest[];
}

function greekTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString("el-GR", { timeZone: "Europe/Athens" });
}

export class RosterManager {
  private state?: RosterState;

  constructor(private readonly client: Client) {}

  async init(): Promise<void> {
    this.state = await this.loadState();
    if (this.state?.messageId) {
      void this.refreshPanel().catch(() => undefined);
    }
  }

  async postIn(channel: TextChannel, guild: Guild): Promise<void> {
    const emojiId = await ensureRosterEmoji(guild);
    const previous = this.state;
    const entries = previous?.entries ?? [];
    const requests = previous?.requests ?? [];

    const message = await channel.send(this.buildPanel());
    this.state = { channelId: channel.id, messageId: message.id, emojiId, entries, requests };
    await this.saveState();

    if (previous) {
      await this.deleteMessage(previous).catch(() => undefined);
    }
  }

  async handleButton(interaction: ButtonInteraction): Promise<void> {
    if (interaction.customId === "roster:add") {
      await this.promptAdd(interaction);
      return;
    }

    const [, action, requestId] = interaction.customId.split(":");
    if (action === "approve") {
      await this.approve(interaction, requestId);
    } else if (action === "reject") {
      await this.promptReject(interaction, requestId);
    }
  }

  async handleModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
    if (interaction.customId === "roster:submit") {
      await this.submit(interaction);
      return;
    }

    if (interaction.customId.startsWith("roster:reject-modal:")) {
      await this.reject(interaction, interaction.customId.split(":")[2]);
    }
  }

  private buildPanel() {
    const emoji = emojiMarkup(this.state?.emojiId);
    const max = config.roster.max;
    const entries = this.state?.entries ?? [];
    const lines = entries.map((entry) => `${emoji} **${entry.name}**`);

    const description = [
      `${emoji} **Εγκεκριμένα ονόματα (${entries.length}/${max})**`,
      "────────────────────────",
      ...(lines.length > 0 ? lines : ["_Κανένα όνομα ακόμα — πάτα το κουμπί από κάτω!_"]),
    ].join("\n");

    const embed = new EmbedBuilder()
      .setTitle(config.roster.title)
      .setColor(0x23a55a)
      .setDescription(description);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("roster:add")
        .setLabel(entries.length >= max ? "Το roster είναι γεμάτο" : "Πρόσθεσε το username σου")
        .setEmoji("📝")
        .setStyle(ButtonStyle.Success)
        .setDisabled(entries.length >= max),
    );

    return { embeds: [embed], components: [row] };
  }

  private reviewEmbed(request: RosterRequest): EmbedBuilder {
    const embed = new EmbedBuilder()
      .setTitle("Νέο αίτημα username")
      .setColor(0xfee75c)
      .addFields(
        { name: "Όνομα", value: `**${request.name}**`, inline: true },
        { name: "Μέλος", value: `<@${request.userId}>`, inline: true },
        { name: "Ζητήθηκε", value: greekTime(request.createdAt), inline: true },
      )
      .setFooter({ text: `ID ${request.id}` });

    if (request.status !== "pending") {
      const approved = request.status === "approved";
      embed
        .setTitle(approved ? "Αίτημα εγκρίθηκε" : "Αίτημα απορρίφθηκε")
        .setColor(approved ? 0x23a55a : 0xed4245)
        .addFields({
          name: "Έλεγχος",
          value: `${approved ? "✅ Εγκρίθηκε" : "❌ Απορρίφθηκε"} από <@${request.reviewerId}>`,
        });
      if (request.reason) embed.addFields({ name: "Λόγος", value: request.reason });
    }

    return embed;
  }

  private reviewButtons(requestId: string): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`roster:approve:${requestId}`).setLabel("Έγκριση").setEmoji("✅").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`roster:reject:${requestId}`).setLabel("Απόρριψη").setEmoji("❌").setStyle(ButtonStyle.Danger),
    );
  }

  private async promptAdd(interaction: ButtonInteraction): Promise<void> {
    if (!this.state) {
      await this.reply(interaction, "Το roster δεν έχει στηθεί ακόμα — ζήτα από το staff να τρέξει `/roster`.");
      return;
    }
    if (!config.roster.adminChannelId) {
      await this.reply(interaction, "Το roster δεν έχει ρυθμιστεί (λείπει `ROSTER_ADMIN_CHANNEL_ID`).");
      return;
    }
    if ((this.state.entries?.length ?? 0) >= config.roster.max) {
      await this.reply(interaction, `Το roster είναι γεμάτο (${config.roster.max} ονόματα).`);
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId("roster:submit")
      .setTitle("Πρόσθεσε το username σου")
      .addComponents(
        new LabelBuilder()
          .setLabel("Όνομα Minecraft")
          .setDescription("3–16 χαρακτήρες: γράμματα, αριθμοί, _")
          .setTextInputComponent((input) =>
            input
              .setCustomId("username")
              .setStyle(TextInputStyle.Short)
              .setMinLength(3)
              .setMaxLength(16)
              .setRequired(true)
              .setPlaceholder("π.χ. Steve"),
          ),
      );

    await interaction.showModal(modal);
  }

  private async submit(interaction: ModalSubmitInteraction): Promise<void> {
    const name = interaction.fields.getTextInputValue("username").trim();

    if (!USERNAME_PATTERN.test(name)) {
      await this.reply(interaction, "Μη έγκυρο όνομα — 3–16 χαρακτήρες (γράμματα, αριθμοί, `_`).");
      return;
    }

    if (!this.state) {
      await this.reply(interaction, "Το roster δεν έχει στηθεί ακόμα — ζήτα από το staff να τρέξει `/roster`.");
      return;
    }
    if (!config.roster.adminChannelId) {
      await this.reply(interaction, "Το roster δεν έχει ρυθμιστεί (λείπει `ROSTER_ADMIN_CHANNEL_ID`).");
      return;
    }

    const key = name.toLowerCase();
    if (this.state.entries.some((entry) => entry.name.toLowerCase() === key)) {
      await this.reply(interaction, `Το **${name}** είναι ήδη στη λίστα.`);
      return;
    }
    if (this.state.requests.some((request) => request.status === "pending" && request.name.toLowerCase() === key)) {
      await this.reply(interaction, `Υπάρχει ήδη αίτημα υπό έλεγχο για το **${name}**.`);
      return;
    }
    if (this.state.entries.length >= config.roster.max) {
      await this.reply(interaction, `Το roster είναι γεμάτο (${config.roster.max} ονόματα).`);
      return;
    }

    const adminChannel = await this.client.channels.fetch(config.roster.adminChannelId).catch(() => null);
    if (!(adminChannel instanceof TextChannel)) {
      await this.reply(interaction, "Το admin channel του roster δεν βρέθηκε — ειδοποίησε το staff.");
      return;
    }

    const request: RosterRequest = {
      id: randomBytes(4).toString("hex"),
      name,
      userId: interaction.user.id,
      status: "pending",
      createdAt: Date.now(),
    };

    const message = await adminChannel.send({
      embeds: [this.reviewEmbed(request)],
      components: [this.reviewButtons(request.id)],
    });

    request.channelId = adminChannel.id;
    request.messageId = message.id;
    this.state.requests.push(request);
    this.trimRequests();
    await this.saveState();

    await this.reply(interaction, `Το **${name}** στάλθηκε για έλεγχο — θα ενημερωθείς με DM.`);
  }

  private async approve(interaction: ButtonInteraction, requestId: string): Promise<void> {
    if (!isStaff(interaction.member as GuildMember | null)) {
      await this.reply(interaction, "Μόνο staff μπορεί να εγκρίνει αιτήματα.");
      return;
    }

    const request = this.findRequest(requestId);
    if (!request || !this.state) {
      await this.reply(interaction, "Το αίτημα δεν βρέθηκε.");
      return;
    }
    if (request.status !== "pending") {
      await this.reply(interaction, "Το αίτημα έχει ήδη ελεγχθεί.");
      return;
    }
    if (this.state.entries.length >= config.roster.max) {
      await this.reply(interaction, `Το roster είναι γεμάτο (${config.roster.max} ονόματα).`);
      return;
    }

    this.state.entries.push({ name: request.name, userId: request.userId, approvedAt: Date.now() });
    request.status = "approved";
    request.reviewerId = interaction.user.id;
    await this.saveState();

    await interaction.update({
      embeds: [this.reviewEmbed(request)],
      components: [],
    });
    await this.refreshPanel();

    const delivered = await this.sendDm(
      request.userId,
      `✅ Το username **${request.name}** εγκρίθηκε! Εμφανίζεται πλέον στο roster.`,
    );
    if (!delivered) {
      await interaction.followUp({
        content: "Εγκρίθηκε, αλλά δεν μπόρεσα να στείλω DM (ο χρήστης έχει κλειστά DMs).",
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  private async promptReject(interaction: ButtonInteraction, requestId: string): Promise<void> {
    if (!isStaff(interaction.member as GuildMember | null)) {
      await this.reply(interaction, "Μόνο staff μπορεί να απορρίψει αιτήματα.");
      return;
    }

    const request = this.findRequest(requestId);
    if (!request) {
      await this.reply(interaction, "Το αίτημα δεν βρέθηκε.");
      return;
    }
    if (request.status !== "pending") {
      await this.reply(interaction, "Το αίτημα έχει ήδη ελεγχθεί.");
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId(`roster:reject-modal:${requestId}`)
      .setTitle(`Απόρριψη: ${request.name}`)
      .addComponents(
        new LabelBuilder()
          .setLabel("Λόγος απόρριψης")
          .setDescription("Προαιρετικό — στέλνεται με DM στον χρήστη")
          .setTextInputComponent((input) =>
            input
              .setCustomId("reason")
              .setStyle(TextInputStyle.Paragraph)
              .setMaxLength(512)
              .setRequired(false)
              .setPlaceholder("π.χ. το όνομα δεν ανήκει στον παίκτη"),
          ),
      );

    await interaction.showModal(modal);
  }

  private async reject(interaction: ModalSubmitInteraction, requestId: string): Promise<void> {
    if (!isStaff(interaction.member as GuildMember | null)) {
      await this.reply(interaction, "Μόνο staff μπορεί να απορρίψει αιτήματα.");
      return;
    }

    const request = this.findRequest(requestId);
    if (!request) {
      await this.reply(interaction, "Το αίτημα δεν βρέθηκε.");
      return;
    }
    if (request.status !== "pending") {
      await this.reply(interaction, "Το αίτημα έχει ήδη ελεγχθεί.");
      return;
    }

    request.status = "rejected";
    request.reviewerId = interaction.user.id;
    const reason = interaction.fields.getTextInputValue("reason").trim();
    if (reason) request.reason = reason;
    await this.saveState();

    await this.updateReviewMessage(request);

    const dm = reason
      ? `❌ Το username **${request.name}** απορρίφθηκε.\n**Λόγος:** ${reason}`
      : `❌ Το username **${request.name}** απορρίφθηκε.`;
    const delivered = await this.sendDm(request.userId, dm);

    await this.reply(
      interaction,
      delivered
        ? "Το αίτημα απορρίφθηκε και ο χρήστης ενημερώθηκε με DM."
        : "Το αίτημα απορρίφθηκε, αλλά δεν μπόρεσα να στείλω DM (ο χρήστης έχει κλειστά DMs).",
    );
  }

  private findRequest(requestId: string): RosterRequest | undefined {
    return this.state?.requests.find((request) => request.id === requestId);
  }

  private async updateReviewMessage(request: RosterRequest): Promise<void> {
    if (!request.channelId || !request.messageId) return;
    try {
      const channel = await this.client.channels.fetch(request.channelId);
      if (!(channel instanceof TextChannel)) return;
      const message = await channel.messages.fetch(request.messageId);
      await message.edit({ embeds: [this.reviewEmbed(request)], components: [] });
    } catch (error) {
      console.error("Failed to update roster review message:", error);
    }
  }

  private async refreshPanel(): Promise<void> {
    if (!this.state) return;
    try {
      const channel = await this.client.channels.fetch(this.state.channelId);
      if (!(channel instanceof TextChannel)) return;
      const message = await channel.messages.fetch(this.state.messageId);
      await message.edit(this.buildPanel());
    } catch (error) {
      console.error("Failed to refresh roster panel:", error);
    }
  }

  private async deleteMessage(state: RosterState): Promise<void> {
    const channel = await this.client.channels.fetch(state.channelId);
    if (channel instanceof TextChannel) {
      const message = await channel.messages.fetch(state.messageId);
      await message.delete();
    }
  }

  private async sendDm(userId: string, content: string): Promise<boolean> {
    try {
      const user = await this.client.users.fetch(userId);
      await user.send(content);
      return true;
    } catch {
      return false;
    }
  }

  private trimRequests(): void {
    if (!this.state) return;
    if (this.state.requests.length <= MAX_KEPT_REQUESTS) return;
    const pending = this.state.requests.filter((request) => request.status === "pending");
    const settled = this.state.requests.filter((request) => request.status !== "pending");
    this.state.requests = [...pending, ...settled.slice(settled.length - (MAX_KEPT_REQUESTS - pending.length))];
  }

  private async reply(interaction: ButtonInteraction | ModalSubmitInteraction, content: string): Promise<void> {
    const payload = { content, flags: MessageFlags.Ephemeral } as const;
    if (interaction.replied) await interaction.followUp(payload);
    else if (interaction.deferred) await interaction.editReply({ content });
    else await interaction.reply(payload);
  }

  private async loadState(): Promise<RosterState | undefined> {
    try {
      const raw = await fs.readFile(STATE_FILE, "utf8");
      const parsed = JSON.parse(raw) as Partial<RosterState>;
      if (parsed.channelId && parsed.messageId) {
        return {
          channelId: parsed.channelId,
          messageId: parsed.messageId,
          emojiId: parsed.emojiId,
          entries: parsed.entries ?? [],
          requests: parsed.requests ?? [],
        };
      }
    } catch {
      // no roster yet
    }
    return undefined;
  }

  private async saveState(): Promise<void> {
    if (!this.state) return;
    try {
      await fs.mkdir(path.dirname(STATE_FILE), { recursive: true });
      await fs.writeFile(STATE_FILE, JSON.stringify(this.state, null, 2));
    } catch (error) {
      console.error("Failed to save roster state:", error);
    }
  }
}
