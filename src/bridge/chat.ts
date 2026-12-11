import { TextChannel, type Client } from "discord.js";
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { config } from "../config.js";

const MAX_QUEUE = 100;
const MAX_MESSAGE_LENGTH = 1000;
const PLAYER_NAME_PATTERN = /^[A-Za-z0-9_]{1,16}$/;

export class ChatBridge {
  private readonly outbox: { author: string; text: string }[] = [];
  private cachedChannel?: TextChannel;
  private cachedJoinChannel?: TextChannel;

  constructor(private readonly client: Client) {}

  get enabled(): boolean {
    return Boolean(config.bridge.secret && config.bridge.chatChannelId);
  }

  authorized(header: string | string[] | undefined): boolean {
    if (!config.bridge.secret) return false;
    const provided = Array.isArray(header) ? header[0] : header;
    if (!provided) return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(config.bridge.secret);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async ingest(name: string, message: string): Promise<void> {
    const text = message.replace(/\s+/g, " ").trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!text) return;

    const channel = await this.chatChannel();
    if (!channel) throw new Error("MC chat channel is not configured or not a text channel");

    const author = PLAYER_NAME_PATTERN.test(name) ? name : "Player";
    await channel.send({ content: `**${author}:** ${text}`, allowedMentions: { parse: [] } });
  }

  async ingestJoin(name: string, ip: string): Promise<void> {
    const channel = await this.joinChannel();
    if (!channel) return;

    const author = PLAYER_NAME_PATTERN.test(name) ? name : "Player";
    const address = isIP(ip) ? ip : "unknown";
    const timestamp = Math.floor(Date.now() / 1000);
    await channel.send({
      content: `🟢 **${author}** joined from \`${address}\` • <t:${timestamp}:f>`,
      allowedMentions: { parse: [] },
    });
  }

  enqueue(author: string, text: string): boolean {
    if (!this.enabled) return false;
    this.outbox.push({
      author: author.replace(/[\t\r\n]/g, " ").slice(0, 32),
      text: text.replace(/[\t\r\n]+/g, " ").slice(0, 256),
    });
    while (this.outbox.length > MAX_QUEUE) this.outbox.shift();
    return true;
  }

  drainOutbox(): string {
    return this.outbox
      .splice(0, this.outbox.length)
      .map((item) => `${item.author}\t${item.text}`)
      .join("\n");
  }

  private async chatChannel(): Promise<TextChannel | null> {
    if (this.cachedChannel) return this.cachedChannel;

    const id = config.bridge.chatChannelId;
    if (!id) return null;

    const channel = await this.client.channels.fetch(id);
    if (!(channel instanceof TextChannel)) return null;

    this.cachedChannel = channel;
    return channel;
  }

  private async joinChannel(): Promise<TextChannel | null> {
    if (this.cachedJoinChannel) return this.cachedJoinChannel;

    const id = config.bridge.joinLogChannelId;
    if (!id) return null;

    const channel = await this.client.channels.fetch(id);
    if (!(channel instanceof TextChannel)) return null;

    this.cachedJoinChannel = channel;
    return channel;
  }
}
