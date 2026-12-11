import {
  ChannelType,
  VoiceChannel,
  type Client,
  type Guild,
  type GuildMember,
  type VoiceState,
} from "discord.js";
import { config } from "../config.js";

const TEMP_PREFIX = "🔊 · ";
const TEMP_SUFFIX = " 🎧";

function isTempChannel(channel: { name: string }): boolean {
  return channel.name.startsWith(TEMP_PREFIX);
}

export class TempVoiceManager {
  constructor(private readonly client: Client) {}

  /** Removes empty temporary channels left over from before a restart. */
  async init(): Promise<void> {
    for (const guild of this.client.guilds.cache.values()) {
      for (const channel of guild.channels.cache.values()) {
        if (channel instanceof VoiceChannel && isTempChannel(channel) && channel.members.size === 0) {
          await channel.delete().catch(() => undefined);
        }
      }
    }
  }

  async handleVoiceState(oldState: VoiceState, newState: VoiceState): Promise<void> {
    const member = newState.member ?? oldState.member;
    if (!member || member.user.bot) return;

    const joined = newState.channel;
    if (joined instanceof VoiceChannel) {
      if (joined.name === config.voice.hubName && oldState.channelId !== joined.id) {
        await this.createTemp(joined.guild, joined, member);
      }
      if (member.id === config.voice.prankUserId) {
        await this.scatter(joined, member);
      }
    }

    const left = oldState.channel;
    if (
      left instanceof VoiceChannel &&
      isTempChannel(left) &&
      left.id !== newState.channelId &&
      left.members.size === 0
    ) {
      await left.delete().catch(() => undefined);
    }
  }

  /** Prank: everyone already in the channel gets yanked to the next voice channel when the chosen user joins. */
  private async scatter(channel: VoiceChannel, prankster: GuildMember): Promise<void> {
    const victims = [...channel.members.values()].filter(
      (candidate) => candidate.id !== prankster.id && !candidate.user.bot,
    );
    if (victims.length === 0) return;

    const destination = this.pickDestination(channel) ?? (await this.makeFallbackRoom(channel));
    if (!destination) return;

    await Promise.all(
      victims.map((victim) =>
        victim.voice.setChannel(destination, "Prank: scattered").catch(() => undefined),
      ),
    );
  }

  private pickDestination(source: VoiceChannel): VoiceChannel | undefined {
    if (config.voice.prankChannelId) {
      const configured = source.guild.channels.cache.get(config.voice.prankChannelId);
      if (configured instanceof VoiceChannel && configured.id !== source.id) return configured;
    }

    const voices = [...source.guild.channels.cache.values()]
      .filter((channel): channel is VoiceChannel => channel instanceof VoiceChannel && channel.id !== source.id)
      .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
    if (voices.length === 0) return undefined;

    const normal = voices.filter(
      (voice) => voice.name !== config.voice.hubName && !voice.name.startsWith(TEMP_PREFIX),
    );
    const pool = normal.length > 0 ? normal : voices;
    return pool.find((voice) => voice.position > source.position) ?? pool[0];
  }

  private async makeFallbackRoom(source: VoiceChannel): Promise<VoiceChannel | undefined> {
    try {
      return await source.guild.channels.create({
        name: `${TEMP_PREFIX}Detention${TEMP_SUFFIX}`,
        type: ChannelType.GuildVoice,
        parent: source.parentId ?? undefined,
        reason: "Prank: no other voice channel to move members to",
      });
    } catch {
      return undefined;
    }
  }

  private async createTemp(guild: Guild, hub: VoiceChannel, member: GuildMember): Promise<void> {    const name = `${TEMP_PREFIX}${member.displayName}${TEMP_SUFFIX}`.slice(0, 100);
    const channel = await guild.channels.create({
      name,
      type: ChannelType.GuildVoice,
      parent: hub.parentId ?? undefined,
      reason: `Temporary voice channel for ${member.user.tag}`,
    });

    try {
      await member.voice.setChannel(channel, "Join-to-create: moved to own temporary channel");
    } catch {
      await channel.delete().catch(() => undefined);
      return;
    }

    await channel
      .send("This is your temporary voice channel — it disappears when everyone leaves.")
      .catch(() => undefined);
  }
}
