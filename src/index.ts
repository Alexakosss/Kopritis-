import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type InteractionReplyOptions,
} from "discord.js";
import http from "node:http";
import { ChatBridge } from "./bridge/chat.js";
import { CoordsRequester } from "./bridge/coords.js";
import { config, requireDiscordCredentials } from "./config.js";
import * as countdownCommand from "./commands/countdown.js";
import * as coordsCommand from "./commands/coords.js";
import * as getipCommand from "./commands/getip.js";
import * as mcsayCommand from "./commands/mcsay.js";
import * as panelCommand from "./commands/panel.js";
import * as rosterCommand from "./commands/roster.js";
import * as sayCommand from "./commands/say.js";
import * as statsCommand from "./commands/stats.js";
import * as statusCommand from "./commands/status.js";
import * as voicehubCommand from "./commands/voicehub.js";
import { GrandOpeningCountdown } from "./countdown/countdown.js";
import { PanelManager } from "./panel/panel.js";
import { ServerTracker } from "./panel/tracker.js";
import { registerCommands } from "./register.js";
import { RosterManager } from "./roster/roster.js";
import { isStatsKey, StatsManager, type StatsCategory } from "./stats/manager.js";
import { TempVoiceManager } from "./voice/tempvoice.js";

const { token } = requireDiscordCredentials();
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});
const tracker = new ServerTracker();
const panels = new PanelManager(client, tracker);
const roster = new RosterManager(client);
const countdown = new GrandOpeningCountdown(client);
const stats = new StatsManager(client);
const tempVoice = new TempVoiceManager(client);
const bridge = new ChatBridge(client);
const coords = new CoordsRequester();

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  void panels.init();
  void roster.init();
  void countdown.init();
  void stats.init();
  void tempVoice.init();
  if (!bridge.enabled) {
    console.log("Chat bridge disabled: set BRIDGE_SECRET and MC_CHAT_CHANNEL_ID to enable it.");
  }

  if (config.guildId) {
    // Guild-scoped registration makes commands visible immediately on every deploy.
    void registerCommands(token, readyClient.user.id).catch((error) =>
      console.error("Command registration failed:", error),
    );
  } else {
    console.log("GUILD_ID not set: slash commands are global. Run `npm run deploy` if they are missing.");
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isButton() && interaction.customId.startsWith("roster:")) {
      await roster.handleButton(interaction);
      return;
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith("roster:")) {
      await roster.handleModalSubmit(interaction);
      return;
    }
    if (!interaction.isChatInputCommand()) return;

    if (interaction.commandName === statusCommand.data.name) {
      await statusCommand.execute(interaction);
    } else if (interaction.commandName === panelCommand.data.name) {
      await panelCommand.execute(interaction, panels);
    } else if (interaction.commandName === sayCommand.data.name) {
      await sayCommand.execute(interaction);
    } else if (interaction.commandName === getipCommand.data.name) {
      await getipCommand.execute(interaction);
    } else if (interaction.commandName === rosterCommand.data.name) {
      await rosterCommand.execute(interaction, roster);
    } else if (interaction.commandName === mcsayCommand.data.name) {
      await mcsayCommand.execute(interaction, bridge);
    } else if (interaction.commandName === countdownCommand.data.name) {
      await countdownCommand.execute(interaction, countdown);
    } else if (interaction.commandName === voicehubCommand.data.name) {
      await voicehubCommand.execute(interaction);
    } else if (interaction.commandName === statsCommand.data.name) {
      await statsCommand.execute(interaction, stats);
    } else if (interaction.commandName === coordsCommand.data.name) {
      await coordsCommand.execute(interaction, coords);
    }
  } catch (error) {
    const label = interaction.isChatInputCommand()
      ? `/${interaction.commandName}`
      : interaction.isMessageComponent() || interaction.isModalSubmit()
        ? interaction.customId
        : "interaction";
    console.error(`Error handling ${label}:`, error);
    if (!interaction.isRepliable()) return;
    const message: InteractionReplyOptions = {
      content: "Something went wrong running that command.",
      flags: MessageFlags.Ephemeral,
    };
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(message).catch(() => undefined);
    } else {
      await interaction.reply(message).catch(() => undefined);
    }
  }
});

client.on(Events.VoiceStateUpdate, (oldState, newState) => {
  void tempVoice
    .handleVoiceState(oldState, newState)
    .catch((error) => console.error("Temp voice handling failed:", error));
});

// Render/Heroku-style hosts expect a web process to bind $PORT; a background worker doesn't set it.
// The same server also exposes the Minecraft chat bridge endpoints used by the KopritesBridge plugin.
const port = process.env.PORT;
if (port) {
  const deployedCommit =
    process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? process.env.GIT_COMMIT?.slice(0, 7) ?? "dev";

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        if (req.method === "POST" && req.url === "/mc/chat") {
          if (!bridge.authorized(req.headers["x-bridge-secret"])) {
            res.writeHead(401, { "Content-Type": "text/plain" }).end("unauthorized");
            return;
          }
          const params = new URLSearchParams(await readBody(req));
          await bridge.ingest(params.get("name") ?? "", params.get("message") ?? "");
          res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
          return;
        }

        if (req.method === "POST" && req.url === "/mc/join") {
          if (!bridge.authorized(req.headers["x-bridge-secret"])) {
            res.writeHead(401, { "Content-Type": "text/plain" }).end("unauthorized");
            return;
          }
          const params = new URLSearchParams(await readBody(req));
          await bridge.ingestJoin(params.get("name") ?? "", params.get("ip") ?? "");
          res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
          return;
        }

        if (req.method === "POST" && req.url === "/mc/stats") {
          if (!bridge.authorized(req.headers["x-bridge-secret"])) {
            res.writeHead(401, { "Content-Type": "text/plain" }).end("unauthorized");
            return;
          }
          const body = JSON.parse(await readBody(req)) as { categories?: unknown };
          const categories: StatsCategory[] = [];
          if (Array.isArray(body.categories)) {
            for (const item of body.categories) {
              if (!item || typeof item !== "object") continue;
              const { key, name, value } = item as Record<string, unknown>;
              if (typeof key !== "string" || !isStatsKey(key)) continue;
              if (typeof name !== "string" || typeof value !== "number") continue;
              const cleanName = name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 32);
              if (!cleanName || !Number.isFinite(value) || value < 0) continue;
              categories.push({ key, name: cleanName, value });
            }
          }
          stats.accept(categories);
          res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
          return;
        }

        if (req.method === "GET" && req.url === "/mc/outbox") {
          if (!bridge.authorized(req.headers["x-bridge-secret"])) {
            res.writeHead(401, { "Content-Type": "text/plain" }).end("unauthorized");
            return;
          }
          res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end(bridge.drainOutbox());
          return;
        }

        if (req.method === "GET" && req.url === "/mc/commands") {
          if (!bridge.authorized(req.headers["x-bridge-secret"])) {
            res.writeHead(401, { "Content-Type": "text/plain" }).end("unauthorized");
            return;
          }
          res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end(coords.pendingLines());
          return;
        }

        if (req.method === "POST" && req.url === "/mc/coords") {
          if (!bridge.authorized(req.headers["x-bridge-secret"])) {
            res.writeHead(401, { "Content-Type": "text/plain" }).end("unauthorized");
            return;
          }
          coords.accept(JSON.parse(await readBody(req)));
          res.writeHead(200, { "Content-Type": "text/plain" }).end("ok");
          return;
        }

        res.writeHead(200, { "Content-Type": "text/plain" }).end(`ok ${deployedCommit}`);
      } catch (error) {
        console.error("HTTP endpoint error:", error);
        if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
        res.end("error");
      }
    })();
  });

  server.listen(Number(port), () => console.log(`Health server listening on :${port} (commit ${deployedCommit})`));
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 16_384) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

await client.login(token);
