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

  /** Prank: everyone already in the channel gets moved away (or disconnected) when the chosen user joins. */
  private async scatter(channel: VoiceChannel, prankster: GuildMember): Promise<void> {
    const victims = [...channel.members.values()].filter(
      (candidate) => candidate.id !== prankster.id && !candidate.user.bot,
    );
    if (victims.length === 0) return;

    const configured = config.voice.prankChannelId
      ? channel.guild.channels.cache.get(config.voice.prankChannelId)
      : undefined;
    const destination =
      configured instanceof VoiceChannel && configured.id !== channel.id ? configured : undefined;

    await Promise.all(
      victims.map(async (victim) => {
        try {
          if (destination) await victim.voice.setChannel(destination, "Prank: scattered");
          else await victim.voice.disconnect("Prank: scattered");
        } catch {
          // member left or bot lacks Move Members
        }
      }),
    );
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
