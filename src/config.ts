import "dotenv/config";

export function requireDiscordCredentials(): { token: string; clientId: string } {
  const token = process.env.DISCORD_TOKEN;
  const clientId = process.env.DISCORD_CLIENT_ID;
  if (!token) throw new Error("Missing required environment variable: DISCORD_TOKEN");
  if (!clientId) throw new Error("Missing required environment variable: DISCORD_CLIENT_ID");
  return { token, clientId };
}

const mcHost = process.env.MC_HOST || "37.72.171.122";

export const config = {
  guildId: process.env.GUILD_ID || undefined,
  staffRoleId: process.env.STAFF_ROLE_ID || undefined,
  minecraft: {
    host: mcHost,
    port: Number(process.env.MC_PORT ?? 50010),
  },
  rcon: process.env.RCON_PASSWORD
    ? {
        host: mcHost,
        port: Number(process.env.RCON_PORT ?? 25575),
        password: process.env.RCON_PASSWORD,
      }
    : undefined,
  panel: {
    title: process.env.PANEL_TITLE || "Κοπρίτες",
    pollIntervalMs: Number(process.env.MC_POLL_INTERVAL_MS ?? 10_000),
    updateIntervalMs: Number(process.env.PANEL_UPDATE_INTERVAL_MS ?? 15_000),
    maxRows: Number(process.env.PANEL_MAX_ROWS ?? 10),
  },
  roster: {
    adminChannelId: process.env.ROSTER_ADMIN_CHANNEL_ID || undefined,
    title: process.env.ROSTER_TITLE || "SERVER ROSTER",
    max: Number(process.env.ROSTER_MAX ?? 15),
  },
  bridge: {
    secret: process.env.BRIDGE_SECRET || undefined,
    chatChannelId: process.env.MC_CHAT_CHANNEL_ID || undefined,
    joinLogChannelId: process.env.MC_JOIN_LOG_CHANNEL_ID || undefined,
  },
  voice: {
    hubName: process.env.VOICE_HUB_NAME || "➕ Join to create",
    prankUserId: process.env.PRANK_USER_ID ?? "1094291198342070523",
    prankChannelId: process.env.PRANK_CHANNEL_ID || undefined,
  },
};
