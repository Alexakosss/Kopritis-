import {
  AttachmentBuilder,
  DiscordAPIError,
  RESTJSONErrorCodes,
  TextChannel,
  type Client,
} from "discord.js";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { renderPanelGif } from "./renderer.js";
import type { ServerTracker } from "./tracker.js";

const STATE_FILE = path.resolve("data", "panel.json");
const ATTACHMENT_NAME = "panel.gif";

interface PanelState {
  channelId: string;
  messageId: string;
}

function isUnknownTarget(error: unknown): boolean {
  return (
    error instanceof DiscordAPIError &&
    (error.code === RESTJSONErrorCodes.UnknownMessage || error.code === RESTJSONErrorCodes.UnknownChannel)
  );
}

export class PanelManager {
  private state?: PanelState;
  private lastRenderAt = 0;
  private rendering = false;
  private heartbeat?: NodeJS.Timeout;

  constructor(
    private readonly client: Client,
    private readonly tracker: ServerTracker,
  ) {}

  async init(): Promise<void> {
    this.state = await this.loadState();
    if (!this.state) {
      this.state = await this.findExistingPanel();
      if (this.state) await this.saveState();
    }

    this.tracker.onChange(() => this.maybeUpdate());
    this.tracker.start();

    if (this.state) {
      void this.tracker.ready().then(() => this.update());
    }

    this.heartbeat = setInterval(() => this.maybeUpdate(), config.panel.updateIntervalMs);
  }

  /**
   * Re-adopts the panel message after data/panel.json was wiped (Render's disk is ephemeral),
   * so the panel resumes live updates with the current online players on restart.
   */
  private async findExistingPanel(): Promise<PanelState | undefined> {
    const me = this.client.user;
    if (!me) return undefined;

    for (const guild of this.client.guilds.cache.values()) {
      const member = guild.members.me;
      if (!member) continue;

      for (const channel of guild.channels.cache.values()) {
        if (!(channel instanceof TextChannel) || !channel.viewable) continue;
        if (!channel.permissionsFor(member)?.has("ReadMessageHistory")) continue;

        const messages = await channel.messages.fetch({ limit: 20 }).catch(() => undefined);
        if (!messages) continue;

        const panel = messages.find(
          (message) =>
            message.author.id === me.id &&
            message.attachments.some((attachment) => attachment.name === ATTACHMENT_NAME),
        );
        if (panel) {
          console.log(`Adopted existing panel in #${channel.name} (${panel.id}); refreshing it.`);
          return { channelId: channel.id, messageId: panel.id };
        }
      }
    }

    return undefined;
  }

  async postIn(channel: TextChannel): Promise<void> {
    await this.tracker.ready();
    const gif = await renderPanelGif(this.tracker.getSnapshot());
    const message = await channel.send({ files: [new AttachmentBuilder(gif, { name: ATTACHMENT_NAME })] });

    const previous = this.state;
    this.state = { channelId: channel.id, messageId: message.id };
    this.lastRenderAt = Date.now();
    await this.saveState();

    if (previous) {
      await this.deleteMessage(previous).catch(() => undefined);
    }
  }

  private maybeUpdate(): void {
    if (!this.state || this.rendering) return;
    if (Date.now() - this.lastRenderAt < config.panel.updateIntervalMs) return;
    void this.update();
  }

  private async update(): Promise<void> {
    if (!this.state || this.rendering) return;
    const snapshot = this.tracker.getSnapshot();
    if (!snapshot.updatedAt) return;

    this.rendering = true;
    try {
      const gif = await renderPanelGif(snapshot);
      const channel = await this.client.channels.fetch(this.state.channelId);
      if (!(channel instanceof TextChannel)) {
        await this.forgetState();
        return;
      }

      const message = await channel.messages.fetch(this.state.messageId);
      await message.edit({ files: [new AttachmentBuilder(gif, { name: ATTACHMENT_NAME })] });
      this.lastRenderAt = Date.now();
    } catch (error) {
      if (isUnknownTarget(error)) {
        console.warn("Panel message no longer exists; panel stopped.");
        await this.forgetState();
      } else {
        console.error("Panel update failed:", error);
      }
    } finally {
      this.rendering = false;
    }
  }

  private async deleteMessage(state: PanelState): Promise<void> {
    const channel = await this.client.channels.fetch(state.channelId);
    if (channel instanceof TextChannel) {
      const message = await channel.messages.fetch(state.messageId);
      await message.delete();
    }
  }

  private async loadState(): Promise<PanelState | undefined> {
    try {
      const raw = await fs.readFile(STATE_FILE, "utf8");
      const parsed = JSON.parse(raw) as Partial<PanelState>;
      if (parsed.channelId && parsed.messageId) {
        return { channelId: parsed.channelId, messageId: parsed.messageId };
      }
    } catch {
      // no panel yet
    }
    return undefined;
  }

  private async saveState(): Promise<void> {
    if (!this.state) return;
    try {
      await fs.mkdir(path.dirname(STATE_FILE), { recursive: true });
      await fs.writeFile(STATE_FILE, JSON.stringify(this.state, null, 2));
    } catch (error) {
      console.error("Failed to save panel state:", error);
    }
  }

  private async forgetState(): Promise<void> {
    this.state = undefined;
    try {
      await fs.unlink(STATE_FILE);
    } catch {
      // already gone
    }
  }
}
