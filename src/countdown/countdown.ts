import {
  AttachmentBuilder,
  DiscordAPIError,
  EmbedBuilder,
  RESTJSONErrorCodes,
  TextChannel,
  type Client,
} from "discord.js";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";

const STATE_FILE = path.resolve("data", "countdown.json");
const IMAGE_FILE = path.resolve("assets", "opening-slideshow.gif");
const IMAGE_NAME = "opening-slideshow.gif";
const TICK_MS = 1000;
const DIVIDER = "▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬";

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
  private liveShown = false;
  private updating = false;

  constructor(private readonly client: Client) {}

  async init(): Promise<void> {
    this.state = await this.loadState();
    if (!this.state) {
      this.state = await this.findExisting();
      if (this.state) await this.saveState();
    }
    if (!this.state) return;

    this.liveShown = Date.now() >= this.state.target;
    this.startTicking();
  }

  async postIn(channel: TextChannel, target: number): Promise<void> {
    const image = await fs.readFile(IMAGE_FILE);
    const message = await channel.send({
      files: [new AttachmentBuilder(image, { name: IMAGE_NAME })],
      embeds: [this.buildEmbed(target)],
    });

    const previous = this.state;
    this.state = { channelId: channel.id, messageId: message.id, target };
    this.liveShown = Date.now() >= target;
    await this.saveState();

    if (previous) await this.deleteMessage(previous).catch(() => undefined);
    this.startTicking();
  }

  private startTicking(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => void this.update(), TICK_MS);
  }

  private buildEmbed(target: number): EmbedBuilder {
    const now = Date.now();
    const remaining = Math.max(0, target - now);
    const live = remaining === 0;
    const hours = Math.floor(remaining / 3_600_000);
    const minutes = Math.floor((remaining % 3_600_000) / 60_000);
    const seconds = Math.floor((remaining % 60_000) / 1000);
    const clock = [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
    const unix = Math.floor(target / 1000);
    const address = `${config.minecraft.host}:${config.minecraft.port}`;

    const description = live
      ? [
          `🌸 ${DIVIDER}`,
          "# 🎉 WE ARE LIVE!",
          "**The doors are open — see you inside.**",
          `🌐  \`${address}\``,
          `${DIVIDER} 🌸`,
        ].join("\n")
      : [
          "> 🌸  **ΚΟΠΡΙΤΕΣ • MINECRAFT**",
          DIVIDER,
          `🕘  **OPENS**  ･  <t:${unix}:t>  ･  <t:${unix}:R>`,
          `🌐  **SERVER**  ･  \`${address}\``,
          DIVIDER,
          `# ⏳  ${clock}`,
          "### until the grand opening",
        ].join("\n");

    const embed = new EmbedBuilder()
      .setTitle(live ? "GRAND OPENING — LIVE" : "GRAND OPENING")
      .setColor(live ? 0x57f287 : 0xff7fb2)
      .setDescription(description)
      .setImage(`attachment://${IMAGE_NAME}`)
      .setFooter({ text: live ? "Server is open 🎉" : "Live countdown • updates automatically" });

    if (live) embed.setTimestamp();
    else embed.setTimestamp(target);

    return embed;
  }

  private async update(): Promise<void> {
    if (!this.state || this.liveShown || this.updating) return;
    this.updating = true;

    try {
      const channel = await this.client.channels.fetch(this.state.channelId);
      if (!(channel instanceof TextChannel)) {
        await this.forget();
        return;
      }

      const message = await channel.messages.fetch(this.state.messageId);
      await message.edit({ embeds: [this.buildEmbed(this.state.target)] });
      if (Date.now() >= this.state.target) this.liveShown = true;
    } catch (error) {
      if (isUnknownTarget(error)) {
        await this.forget();
      } else if (error instanceof DiscordAPIError && error.status === 429) {
        // discord.js already waited out the rate limit; the next tick catches up.
      } else {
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
            candidate.attachments.some((attachment) => attachment.name === IMAGE_NAME),
        );
        const target = message?.embeds[0]?.timestamp ? Date.parse(message.embeds[0].timestamp) : undefined;
        if (message && target && !Number.isNaN(target)) {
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
    this.liveShown = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    try {
      await fs.unlink(STATE_FILE);
    } catch {
      // already gone
    }
  }
}
