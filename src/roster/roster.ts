import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextChannel,
  TextInputStyle,
  type ButtonInteraction,
  type Client,
  type Embed,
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
  thumbnailUrl?: string;
  entries: RosterEntry[];
  requests: RosterRequest[];
}

function greekTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString("el-GR", { timeZone: "Europe/Athens" });
}

function parsePanelEmbed(
  embed: Embed | undefined,
): { entries: RosterEntry[]; emojiId?: string; thumbnailUrl?: string } {
  const description = embed?.description ?? "";
  const entries: RosterEntry[] = [];

  for (const rawLine of description.split("\n")) {
    const line = rawLine.trim();
    if (line.includes("VERIFIED PLAYERS") || line.includes("Approved Players")) continue;
    const match = /`\d{2}`\s+\*\*(.+?)\*\*/.exec(line) ?? /^(?:<a:\w+:\d+>|🟢)\s*\*\*(.+?)\*\*/.exec(line);
    if (match) entries.push({ name: match[1].trim(), userId: "", approvedAt: Date.now() });
  }

  return {
    entries,
    emojiId: /<a:roster_ok:(\d+)>/.exec(description)?.[1],
    thumbnailUrl: embed?.thumbnail?.url ?? undefined,
  };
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
    const previous = this.state;
    let entries = previous?.entries ?? [];
    const requests = previous?.requests ?? [];
    let emojiFallback = previous?.emojiId;
    let thumbnailFallback = previous?.thumbnailUrl;
    let staleMessageId: string | undefined;

    if (!previous) {
      const recovered = await this.findExistingPanel(channel);
      if (recovered) {
        entries = recovered.entries;
        emojiFallback = recovered.emojiId;
        thumbnailFallback = recovered.thumbnailUrl;
        staleMessageId = recovered.messageId;
      }
    }

    const emojiId = (await ensureRosterEmoji(guild)) ?? emojiFallback;
    const thumbnailUrl = guild.iconURL({ extension: "png", size: 128 }) ?? thumbnailFallback;

    const message = await channel.send(this.buildPanel({ entries, emojiId, thumbnailUrl }));
    this.state = { channelId: channel.id, messageId: message.id, emojiId, thumbnailUrl, entries, requests };
    await this.saveState();

    if (staleMessageId && staleMessageId !== message.id) {
      await channel.messages
        .fetch(staleMessageId)
        .then((stale) => stale.delete())
        .catch(() => undefined);
    }
    if (previous) {
      await this.deleteMessage(previous).catch(() => undefined);
    }
  }

  async handleButton(interaction: ButtonInteraction): Promise<void> {
    if (interaction.customId === "roster:add") {
      await this.promptAdd(interaction);
      return;
    }
    if (interaction.customId === "roster:remove") {
      await this.promptRemove(interaction);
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

    if (interaction.customId === "roster:remove-modal") {
      await this.removeSelected(interaction);
      return;
    }

    if (interaction.customId.startsWith("roster:reject-modal:")) {
      await this.reject(interaction, interaction.customId.split(":")[2]);
    }
  }

  private buildPanel(options?: { entries?: RosterEntry[]; emojiId?: string; thumbnailUrl?: string }) {
    const entries = options?.entries ?? this.state?.entries ?? [];
    const emoji = emojiMarkup(options?.emojiId ?? this.state?.emojiId);
    const max = config.roster.max;
    const divider = "▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬";
    const listed = entries.map(
      (entry, index) => `${emoji} \`${String(index + 1).padStart(2, "0")}\`  **${entry.name}**`,
    );

    const description = [
      `${emoji} **VERIFIED PLAYERS**  ･  \`${entries.length}/${max}\``,
      divider,
      ...(listed.length > 0 ? listed : ["_No verified players yet._"]),
      divider,
      "> Press **Add your username** below to get verified by staff.",
    ].join("\n");

    const embed = new EmbedBuilder()
      .setTitle(config.roster.title)
      .setColor(0x000000)
      .setDescription(description)
      .setFooter({ text: `VERIFIED ROSTER • ${entries.length}/${max}` });

    const thumbnailUrl = options?.thumbnailUrl ?? this.state?.thumbnailUrl;
    if (thumbnailUrl) embed.setThumbnail(thumbnailUrl);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId("roster:add")
        .setLabel(entries.length >= max ? "Roster is full" : "Add your username")
        .setEmoji("📝")
        .setStyle(ButtonStyle.Success)
        .setDisabled(entries.length >= max),
      new ButtonBuilder()
        .setCustomId("roster:remove")
        .setLabel("Remove player")
        .setEmoji("🗑️")
        .setStyle(ButtonStyle.Danger)
        .setDisabled(entries.length === 0),
    );

    return { embeds: [embed], components: [row] };
  }

  private reviewEmbed(request: RosterRequest): EmbedBuilder {
    const embed = new EmbedBuilder()
      .setTitle("New username request")
      .setColor(0xfee75c)
      .addFields(
        { name: "Username", value: `**${request.name}**`, inline: true },
        { name: "Member", value: `<@${request.userId}>`, inline: true },
        { name: "Submitted", value: greekTime(request.createdAt), inline: true },
      )
      .setFooter({ text: `ID ${request.id}` });

    if (request.status !== "pending") {
      const approved = request.status === "approved";
      embed
        .setTitle(approved ? "Request approved" : "Request rejected")
        .setColor(approved ? 0x23a55a : 0xed4245)
        .addFields({
          name: "Review",
          value: `${approved ? "✅ Approved" : "❌ Rejected"} by <@${request.reviewerId}>`,
        });
      if (request.reason) embed.addFields({ name: "Reason", value: request.reason });
    }

    return embed;
  }

  private reviewButtons(requestId: string): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`roster:approve:${requestId}`).setLabel("Approve").setEmoji("✅").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`roster:reject:${requestId}`).setLabel("Reject").setEmoji("❌").setStyle(ButtonStyle.Danger),
    );
  }

  private async promptAdd(interaction: ButtonInteraction): Promise<void> {
    if (!this.state) {
      await this.adoptPanel(interaction);
    }
    if (!this.state) {
      await this.reply(interaction, "The roster isn't set up yet — ask staff to run `/roster`.");
      return;
    }
    if (!config.roster.adminChannelId) {
      await this.reply(interaction, "The roster isn't configured yet (missing `ROSTER_ADMIN_CHANNEL_ID`).");
      return;
    }
    if ((this.state.entries?.length ?? 0) >= config.roster.max) {
      await this.reply(interaction, `The roster is full (${config.roster.max} names).`);
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId("roster:submit")
      .setTitle("Add your username")
      .addComponents(
        new LabelBuilder()
          .setLabel("Minecraft username")
          .setDescription("3–16 characters: letters, numbers, _")
          .setTextInputComponent((input) =>
            input
              .setCustomId("username")
              .setStyle(TextInputStyle.Short)
              .setMinLength(3)
              .setMaxLength(16)
              .setRequired(true)
              .setPlaceholder("e.g. Steve"),
          ),
      );

    await interaction.showModal(modal);
  }

  private async promptRemove(interaction: ButtonInteraction): Promise<void> {
    if (!isStaff(interaction.member as GuildMember | null)) {
      await this.reply(interaction, "Only staff can remove players.");
      return;
    }
    if (!this.state) {
      await this.adoptPanel(interaction);
    }
    if (!this.state) {
      await this.reply(interaction, "The roster isn't set up yet — ask staff to run `/roster`.");
      return;
    }

    const entries = this.state.entries;
    if (entries.length === 0) {
      await this.reply(interaction, "There are no players on the roster.");
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId("roster:remove-modal")
      .setTitle("Remove player")
      .addComponents(
        new LabelBuilder()
          .setLabel("Player")
          .setDescription("Pick the username to remove from the roster")
          .setStringSelectMenuComponent((select) =>
            select
              .setCustomId("player")
              .setPlaceholder("Select a username")
              .setMinValues(1)
              .setMaxValues(1)
              .setRequired(true)
              .addOptions(
                entries.slice(0, 25).map((entry) => ({
                  label: entry.name,
                  value: entry.name,
                })),
              ),
          ),
      );

    await interaction.showModal(modal);
  }

  private async removeSelected(interaction: ModalSubmitInteraction): Promise<void> {
    if (!isStaff(interaction.member as GuildMember | null)) {
      await this.reply(interaction, "Only staff can remove players.");
      return;
    }

    const [selected] = interaction.fields.getStringSelectValues("player");
    if (!selected || !this.state) {
      await this.reply(interaction, "That player wasn't found on the roster.");
      return;
    }

    const key = selected.toLowerCase();
    const index = this.state.entries.findIndex((entry) => entry.name.toLowerCase() === key);
    if (index === -1) {
      await this.reply(interaction, `**${selected}** isn't on the roster anymore.`);
      return;
    }

    const [removed] = this.state.entries.splice(index, 1);
    await this.saveState();
    await this.refreshPanel();
    await this.reply(interaction, `**${removed.name}** was removed from the roster.`);
  }

  /**
   * Rebuilds state from the panel message itself after a restart/redeploy wiped data/roster.json.
   */
  private async adoptPanel(interaction: ButtonInteraction): Promise<void> {
    const message = interaction.message;
    const parsed = parsePanelEmbed(message.embeds[0]);
    const emojiId =
      parsed.emojiId ?? interaction.guild?.emojis.cache.find((emoji) => emoji.name === "roster_ok")?.id;

    this.state = {
      channelId: interaction.channelId,
      messageId: message.id,
      emojiId,
      thumbnailUrl: parsed.thumbnailUrl,
      entries: parsed.entries,
      requests: [],
    };
    await this.saveState();
    await this.refreshPanel();
  }

  private async findExistingPanel(
    channel: TextChannel,
  ): Promise<{ entries: RosterEntry[]; emojiId?: string; thumbnailUrl?: string; messageId: string } | undefined> {
    const messages = await channel.messages.fetch({ limit: 50 }).catch(() => undefined);
    if (!messages) return undefined;

    const panel = messages.find(
      (message) => message.author.id === this.client.user?.id && message.embeds[0]?.title === config.roster.title,
    );
    if (!panel) return undefined;

    return { ...parsePanelEmbed(panel.embeds[0]), messageId: panel.id };
  }

  private async submit(interaction: ModalSubmitInteraction): Promise<void> {
    const name = interaction.fields.getTextInputValue("username").trim();

    if (!USERNAME_PATTERN.test(name)) {
      await this.reply(interaction, "Invalid username — 3–16 characters (letters, numbers, `_`).");
      return;
    }

    if (!this.state) {
      await this.reply(interaction, "The roster isn't set up yet — ask staff to run `/roster`.");
      return;
    }
    if (!config.roster.adminChannelId) {
      await this.reply(interaction, "The roster isn't configured yet (missing `ROSTER_ADMIN_CHANNEL_ID`).");
      return;
    }

    const key = name.toLowerCase();
    if (this.state.entries.some((entry) => entry.name.toLowerCase() === key)) {
      await this.reply(interaction, `**${name}** is already on the list.`);
      return;
    }
    if (this.state.requests.some((request) => request.status === "pending" && request.name.toLowerCase() === key)) {
      await this.reply(interaction, `**${name}** already has a pending request.`);
      return;
    }
    if (this.state.entries.length >= config.roster.max) {
      await this.reply(interaction, `The roster is full (${config.roster.max} names).`);
      return;
    }

    const adminChannel = await this.client.channels.fetch(config.roster.adminChannelId).catch(() => null);
    if (!(adminChannel instanceof TextChannel)) {
      await this.reply(interaction, "The roster admin channel wasn't found — let staff know.");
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

    await this.reply(interaction, `**${name}** was sent for review — you'll get a DM.`);
  }

  private async approve(interaction: ButtonInteraction, requestId: string): Promise<void> {
    if (!isStaff(interaction.member as GuildMember | null)) {
      await this.reply(interaction, "Only staff can approve requests.");
      return;
    }

    const request = this.findRequest(requestId);
    if (!request || !this.state) {
      await this.reply(interaction, "That request wasn't found.");
      return;
    }
    if (request.status !== "pending") {
      await this.reply(interaction, "That request was already reviewed.");
      return;
    }
    if (this.state.entries.length >= config.roster.max) {
      await this.reply(interaction, `The roster is full (${config.roster.max} names).`);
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
      `✅ Your username **${request.name}** was approved! It's now on the roster.`,
    );
    if (!delivered) {
      await interaction.followUp({
        content: "Approved, but I couldn't DM the member (their DMs are closed).",
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  private async promptReject(interaction: ButtonInteraction, requestId: string): Promise<void> {
    if (!isStaff(interaction.member as GuildMember | null)) {
      await this.reply(interaction, "Only staff can reject requests.");
      return;
    }

    const request = this.findRequest(requestId);
    if (!request) {
      await this.reply(interaction, "That request wasn't found.");
      return;
    }
    if (request.status !== "pending") {
      await this.reply(interaction, "That request was already reviewed.");
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId(`roster:reject-modal:${requestId}`)
      .setTitle(`Reject: ${request.name}`)
      .addComponents(
        new LabelBuilder()
          .setLabel("Rejection reason")
          .setDescription("Optional — sent to the member via DM")
          .setTextInputComponent((input) =>
            input
              .setCustomId("reason")
              .setStyle(TextInputStyle.Paragraph)
              .setMaxLength(512)
              .setRequired(false)
              .setPlaceholder("e.g. this username doesn't belong to the player"),
          ),
      );

    await interaction.showModal(modal);
  }

  private async reject(interaction: ModalSubmitInteraction, requestId: string): Promise<void> {
    if (!isStaff(interaction.member as GuildMember | null)) {
      await this.reply(interaction, "Only staff can reject requests.");
      return;
    }

    const request = this.findRequest(requestId);
    if (!request) {
      await this.reply(interaction, "That request wasn't found.");
      return;
    }
    if (request.status !== "pending") {
      await this.reply(interaction, "That request was already reviewed.");
      return;
    }

    request.status = "rejected";
    request.reviewerId = interaction.user.id;
    const reason = interaction.fields.getTextInputValue("reason").trim();
    if (reason) request.reason = reason;
    await this.saveState();

    await this.updateReviewMessage(request);

    const dm = reason
      ? `❌ Your username **${request.name}** was rejected.\n**Reason:** ${reason}`
      : `❌ Your username **${request.name}** was rejected.`;
    const delivered = await this.sendDm(request.userId, dm);

    await this.reply(
      interaction,
      delivered
        ? "Request rejected and the member was notified via DM."
        : "Request rejected, but I couldn't DM the member (their DMs are closed).",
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
          thumbnailUrl: parsed.thumbnailUrl,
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
