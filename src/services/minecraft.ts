import { status as pingServer } from "minecraft-server-util";
import { Rcon } from "rcon-client";
import { config } from "../config.js";

export interface ServerStatus {
  online: boolean;
  playerCount?: number;
  maxPlayers?: number;
  players?: string[];
  version?: string;
  motd?: string;
  latencyMs?: number;
}

const LIST_RESPONSE = /There are (\d+) of a max of (\d+) players online:?\s*(.*)/i;

async function listPlayersViaRcon(): Promise<{ count: number; max: number; names: string[] } | undefined> {
  if (!config.rcon) return undefined;

  const rcon = await Rcon.connect(config.rcon);
  try {
    const response = await rcon.send("list");
    const match = LIST_RESPONSE.exec(response);
    if (!match) return undefined;

    const names = match[3]
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);

    return { count: Number(match[1]), max: Number(match[2]), names };
  } finally {
    await rcon.end();
  }
}

export async function getServerStatus(): Promise<ServerStatus> {
  try {
    const res = await pingServer(config.minecraft.host, config.minecraft.port, { timeout: 5000 });

    const status: ServerStatus = {
      online: true,
      playerCount: res.players.online,
      maxPlayers: res.players.max,
      players: res.players.sample?.map((player) => player.name) ?? [],
      version: res.version?.name,
      motd: res.motd?.clean,
      latencyMs: res.roundTripLatency,
    };

    // SLP only includes a sample of players; RCON gives the full list when configured.
    const rconList = await listPlayersViaRcon().catch(() => undefined);
    if (rconList) {
      status.playerCount = rconList.count;
      status.maxPlayers = rconList.max;
      status.players = rconList.names;
    }

    return status;
  } catch {
    return { online: false };
  }
}
