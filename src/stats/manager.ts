import {
  AttachmentBuilder,
  DiscordAPIError,
  RESTJSONErrorCodes,
  TextChannel,
  type Client,
} from "discord.js";
import fs from "node:fs/promises";
import path from "node:path";
import { renderStatsGif, type StatsRow } from "./renderer.js";
import { loadImage, type Image } from "@napi-rs/canvas";

const STATE_FILE = path.resolve("data", "stats.json");
const IMAGE_NAME = "stats.gif";
const REFRESH_MS = 120_000;
const HEAD_TTL_MS = 30 * 60_000;

export interface StatsCategory {
  key: string;
  name: string;
  value: number;
}

interface StatsState {
  channelId: string;
  messageId: string;
}

interface CategoryStyle {
  label: string;
  accent: string;
  icon: StatsRow["icon"];
  tenths?: boolean;
}

const STYLES: Record<string, CategoryStyle> = {
  player_kills: { label: "MOST KILLS", accent: "#ff7fb2", icon: "sword" },
  damage_dealt: { label: "MOST DAMAGE DEALT", accent: "#ffd166", icon: "flame", tenths: true },
  damage_taken: { label: "MOST DAMAGE TAKEN", accent: "#7fb8ff", icon: "shield", tenths: true },
  deaths: { label: "MOST DEATHS", accent: "#c792ea", icon: "skull" },
  mob_kills: { label: "MOST MOB KILLS", accent: "#4fd1c5", icon: "axe" },
  mine_block: { label: "MOST BLOCKS MINED", accent: "#57f287", icon: "pickaxe" },
};

const ORDER = Object.keys(STYLES);

export function isStatsKey(key: string): boolean {
  return key in STYLES;
}

const headCache = new Map<string, { image: Image | null; fetchedAt: number }>();
let uuidCache = new Map<string, { uuid: string | null; fetchedAt: number }>();

async function resolveUuid(name: string): Promise<string | null> {
  const cached = uuidCache.get(name);
  if (cached && Date.now() - cached.fetchedAt < HEAD_TTL_MS) return cached.uuid;

  let uuid: string | null = null;
  try {
    const res = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`, {
      headers: { "User-Agent": "KopritesDiscordBot/0.1" },
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok) uuid = ((await res.json()) as { id?: string }).id ?? null;
  } catch {
    // offline-mode name or API unreachable: letter tile will be used
  }

  uuidCache.set(name, { uuid, fetchedAt: Date.now() });
  return uuid;
}

async function loadHead(name: string): Promise<Image | null> {
  const cached = headCache.get(name);
  if (cached && Date.now() - cached.fetchedAt < HEAD_TTL_MS) return cached.image;

  let image: Image | null = null;
  const uuid = await resolveUuid(name);
  if (uuid) {
    try {
      const res = await fetch(`https://crafatar.com/avatars/${uuid}?size=64&overlay`, {
        signal: AbortSignal.timeout(2500),
      });
      if (res.ok) image = await loadImage(Buffer.from(await res.arrayBuffer()));
    } catch {
      // fall back to letter tile
    }
  }

  headCache.set(name, { image, fetchedAt: Date.now() });
  return image;
}

function formatValue(key: string, value: number): string {
  if (STYLES[key]?.tenths) {
    return (value / 10).toLocaleString("en-US", { maximumFractionDigits: 1 });
  }
  return Math.round(value).toLocaleString("en-US");
}

function isUnknownTarget(error: unknown): boolean {
  return (
    error instanceof DiscordAPIError &&
    (error.code === RESTJSONErrorCodes.UnknownMessage || error.code === RESTJSONErrorCodes.UnknownChannel)
  );
}

export class StatsManager {
  private state?: StatsState;
  private data = new Map<string, StatsCategory>();
  private timer?: NodeJS.Timeout;
  private updating = false;

  constructor(private readonly client: Client) {}

  async init(): Promise<void> {
    this.state = await this.loadState();
    if (!this.state) {
      this.state = await this.findExisting();
      if (this.state) await this.saveState();
    }
    if (this.state) this.startTicking();
  }

  accept(categories: StatsCategory[]): void {
    this.data = new Map(categories.map((category) => [category.key, category]));
    if (this.state) void this.update();
  }

  async postIn(channel: TextChannel): Promise<void> {
    const gif = await this.buildGif();
    const message = await channel.send({ files: [new AttachmentBuilder(gif, { name: IMAGE_NAME })] });

    const previous = this.state;
    this.state = { channelId: channel.id, messageId: message.id };
    await this.saveState();

    if (previous) await this.deleteMessage(previous).catch(() => undefined);
    this.startTicking();
  }

  private startTicking(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => void this.update(), REFRESH_MS);
  }

  private async buildGif(): Promise<Buffer> {
    const rows = await Promise.all(
      ORDER.map(async (key): Promise<StatsRow> => {
        const style = STYLES[key];
        const entry = this.data.get(key);
        return {
          label: style.label,
          accent: style.accent,
          icon: style.icon,
          username: entry?.name ?? "—",
          value: entry ? formatValue(key, entry.value) : "—",
          head: entry ? await loadHead(entry.name) : null,
        };
      }),
    );

    return renderStatsGif({ rows, updatedAt: Date.now() });
  }

  private async update(): Promise<void> {
    if (!this.state || this.updating) return;
    this.updating = true;

    try {
      const gif = await this.buildGif();
      const channel = await this.client.channels.fetch(this.state.channelId);
      if (!(channel instanceof TextChannel)) {
        await this.forget();
        return;
      }
      const message = await channel.messages.fetch(this.state.messageId);
      await message.edit({ files: [new AttachmentBuilder(gif, { name: IMAGE_NAME })], attachments: [] });
    } catch (error) {
      if (isUnknownTarget(error)) {
        await this.forget();
      } else if (!(error instanceof DiscordAPIError && error.status === 429)) {
        console.error("Stats panel update failed:", error);
      }
    } finally {
      this.updating = false;
    }
  }

  private async findExisting(): Promise<StatsState | undefined> {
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
        if (message) {
          console.log(`Adopted existing stats panel in #${channel.name}.`);
          return { channelId: channel.id, messageId: message.id };
        }
      }
    }

    return undefined;
  }

  private async deleteMessage(state: StatsState): Promise<void> {
    const channel = await this.client.channels.fetch(state.channelId);
    if (channel instanceof TextChannel) {
      const message = await channel.messages.fetch(state.messageId);
      await message.delete();
    }
  }

  private async loadState(): Promise<StatsState | undefined> {
    try {
      const raw = await fs.readFile(STATE_FILE, "utf8");
      const parsed = JSON.parse(raw) as Partial<StatsState>;
      if (parsed.channelId && parsed.messageId) {
        return { channelId: parsed.channelId, messageId: parsed.messageId };
      }
    } catch {
      // no stats panel yet
    }
    return undefined;
  }

  private async saveState(): Promise<void> {
    if (!this.state) return;
    try {
      await fs.mkdir(path.dirname(STATE_FILE), { recursive: true });
      await fs.writeFile(STATE_FILE, JSON.stringify(this.state, null, 2));
    } catch (error) {
      console.error("Failed to save stats state:", error);
    }
  }

  private async forget(): Promise<void> {
    this.state = undefined;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    try {
      await fs.unlink(STATE_FILE);
    } catch {
      // already gone
    }
  }
}
