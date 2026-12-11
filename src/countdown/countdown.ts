import {
  AttachmentBuilder,
  DiscordAPIError,
  RESTJSONErrorCodes,
  TextChannel,
  type Client,
} from "discord.js";
import fs from "node:fs/promises";
import path from "node:path";
import { renderCountdownGif, SLIDESHOW_REFRESH_MS } from "./renderer.js";

const STATE_FILE = path.resolve("data", "countdown.json");
const IMAGE_NAME = "countdown.gif";
const MARKER = "koprites-opening:";
const LEGACY_IMAGES = new Set([IMAGE_NAME, "opening-slideshow.gif", "grand-opening.webp"]);

interface CountdownState {
  channelId: string;
  messageId: string;
  target: number;
}

function athensParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Athens",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

function athensWallClockToEpoch(year: number, month: number, day: number, hour: number, minute: number): number {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i += 1) {
    const p = athensParts(new Date(guess));
    guess += wanted - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  }
  return guess;
}

/** Next occurrence of HH:MM in Greece (today if not passed yet, otherwise tomorrow). */
export function nextAthensTime(hour: number, minute: number): number {
  const now = Date.now();
  const today = athensParts(new Date(now));
  const target = athensWallClockToEpoch(today.year, today.month, today.day, hour, minute);
  if (target > now) return target;

  const tomorrow = athensParts(new Date(target + 24 * 3_600_000));
  return athensWallClockToEpoch(tomorrow.year, tomorrow.month, tomorrow.day, hour, minute);
}

function isUnknownTarget(error: unknown): boolean {
  return (
    error instanceof DiscordAPIError &&
    (error.code === RESTJSONErrorCodes.UnknownMessage || error.code === RESTJSONErrorCodes.UnknownChannel)
  );
}

export class GrandOpeningCountdown {
  private state?: CountdownState;
  private timer?: NodeJS.Timeout;
  private updating = false;
  private finished = false;

  constructor(private readonly client: Client) {}

  async init(): Promise<void> {
    this.state = await this.loadState();
    if (!this.state) {
      this.state = await this.findExisting();
      if (this.state) await this.saveState();
    }
    if (!this.state) return;

    this.finished = Date.now() >= this.state.target;
    void this.update();
    this.startTicking();
  }

  async postIn(channel: TextChannel, target: number): Promise<void> {
    const gif = await renderCountdownGif({ target, start: Date.now() });
    const message = await channel.send({ files: [this.attachment(gif, target)] });

    const previous = this.state;
    this.state = { channelId: channel.id, messageId: message.id, target };
    this.finished = Date.now() >= target;
    await this.saveState();

    if (previous) await this.deleteMessage(previous).catch(() => undefined);
    this.startTicking();
  }

  private attachment(gif: Buffer, target: number): AttachmentBuilder {
    return new AttachmentBuilder(gif, { name: IMAGE_NAME, description: `${MARKER}${target}` });
  }

  private startTicking(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.finished) return;
    this.timer = setInterval(() => void this.update(), SLIDESHOW_REFRESH_MS);
  }

  private async update(): Promise<void> {
    if (!this.state || this.updating || this.finished) return;
    this.updating = true;

    try {
      const now = Date.now();
      const gif = await renderCountdownGif({ target: this.state.target, start: now });

      const channel = await this.client.channels.fetch(this.state.channelId);
      if (!(channel instanceof TextChannel)) {
        await this.forget();
        return;
      }

      const message = await channel.messages.fetch(this.state.messageId);
      await message.edit({ files: [this.attachment(gif, this.state.target)], attachments: [] });

      if (now >= this.state.target) {
        this.finished = true;
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
      }
    } catch (error) {
      if (isUnknownTarget(error)) {
        await this.forget();
      } else if (!(error instanceof DiscordAPIError && error.status === 429)) {
        console.error("Countdown update failed:", error);
      }
    } finally {
      this.updating = false;
    }
  }

  private async findExisting(): Promise<CountdownState | undefined> {
    const me = this.client.user;
    if (!me) return undefined;

    for (const guild of this.client.guilds.cache.values()) {
      const member = guild.members.me;
      if (!member) continue;

      for (const channel of guild.channels.cache.values()) {
        if (!(channel instanceof TextChannel) || !channel.viewable) continue;
        if (!channel.permissionsFor(member)?.has("ReadMessageHistory")) continue;

        const messages = await channel.messages.fetch({ limit: 50 }).catch(() => undefined);
        if (!messages) continue;

        const message = messages.find(
          (candidate) =>
            candidate.author.id === me.id &&
            candidate.attachments.some((attachment) => LEGACY_IMAGES.has(attachment.name ?? "")),
        );
        if (!message) continue;

        const marker = message.attachments.find((attachment) => attachment.description?.startsWith(MARKER));
        const fromMarker = marker ? Number(marker.description!.slice(MARKER.length)) : NaN;
        const fromEmbed = message.embeds[0]?.timestamp ? Date.parse(message.embeds[0].timestamp) : NaN;
        const target = Number.isFinite(fromMarker) ? fromMarker : fromEmbed;

        if (Number.isFinite(target)) {
          console.log(`Adopted existing countdown in #${channel.name}; resuming updates.`);
          return { channelId: channel.id, messageId: message.id, target };
        }
      }
    }

    return undefined;
  }

  private async deleteMessage(state: CountdownState): Promise<void> {
    const channel = await this.client.channels.fetch(state.channelId);
    if (channel instanceof TextChannel) {
      const message = await channel.messages.fetch(state.messageId);
      await message.delete();
    }
  }

  private async loadState(): Promise<CountdownState | undefined> {
    try {
      const raw = await fs.readFile(STATE_FILE, "utf8");
      const parsed = JSON.parse(raw) as Partial<CountdownState>;
      if (parsed.channelId && parsed.messageId && typeof parsed.target === "number") {
        return { channelId: parsed.channelId, messageId: parsed.messageId, target: parsed.target };
      }
    } catch {
      // no countdown yet
    }
    return undefined;
  }

  private async saveState(): Promise<void> {
    if (!this.state) return;
    try {
      await fs.mkdir(path.dirname(STATE_FILE), { recursive: true });
      await fs.writeFile(STATE_FILE, JSON.stringify(this.state, null, 2));
    } catch (error) {
      console.error("Failed to save countdown state:", error);
    }
  }

  private async forget(): Promise<void> {
    this.state = undefined;
    this.finished = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    try {
      await fs.unlink(STATE_FILE);
    } catch {
      // already gone
    }
  }
}
