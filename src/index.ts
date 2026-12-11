import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type InteractionReplyOptions,
} from "discord.js";
import http from "node:http";
import { config, requireDiscordCredentials } from "./config.js";
import * as getipCommand from "./commands/getip.js";
import * as panelCommand from "./commands/panel.js";
import * as sayCommand from "./commands/say.js";
import * as statusCommand from "./commands/status.js";
import { PanelManager } from "./panel/panel.js";
import { ServerTracker } from "./panel/tracker.js";
import { registerCommands } from "./register.js";

const { token } = requireDiscordCredentials();
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const tracker = new ServerTracker();
const panels = new PanelManager(client, tracker);

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  void panels.init();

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
  if (!interaction.isChatInputCommand()) return;

  try {
    if (interaction.commandName === statusCommand.data.name) {
      await statusCommand.execute(interaction);
    } else if (interaction.commandName === panelCommand.data.name) {
      await panelCommand.execute(interaction, panels);
    } else if (interaction.commandName === sayCommand.data.name) {
      await sayCommand.execute(interaction);
    } else if (interaction.commandName === getipCommand.data.name) {
      await getipCommand.execute(interaction);
    }
  } catch (error) {
    console.error(`Error handling /${interaction.commandName}:`, error);
    const message: InteractionReplyOptions = {
      content: "Something went wrong running that command.",
      flags: MessageFlags.Ephemeral,
    };
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(message);
    } else {
      await interaction.reply(message);
    }
  }
});

// Render/Heroku-style hosts expect a web process to bind $PORT; a background worker doesn't set it.
const port = process.env.PORT;
if (port) {
  const deployedCommit =
    process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? process.env.GIT_COMMIT?.slice(0, 7) ?? "dev";
  http
    .createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(`ok ${deployedCommit}`);
    })
    .listen(Number(port), () => console.log(`Health server listening on :${port} (commit ${deployedCommit})`));
}

await client.login(token);
