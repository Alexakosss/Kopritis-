import { PermissionFlagsBits, type GuildMember } from "discord.js";
import { config } from "./config.js";

export function isStaff(member: GuildMember | null): boolean {
  if (!member) return false;
  if (member.id === member.guild.ownerId) return true;
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return true;
  return config.staffRoleId ? member.roles.cache.has(config.staffRoleId) : false;
}
