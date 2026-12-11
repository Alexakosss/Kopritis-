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
import * as rosterCommand from "./commands/roster.js";
import * as sayCommand from "./commands/say.js";
import * as statusCommand from "./commands/status.js";
import { PanelManager } from "./panel/panel.js";
import { ServerTracker } from "./panel/tracker.js";
import { registerCommands } from "./register.js";
import { RosterManager } from "./roster/roster.js";

const { token } = requireDiscordCredentials();
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const tracker = new ServerTracker();
const panels = new PanelManager(client, tracker);
const roster = new RosterManager(client);

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  void panels.init();
  void roster.init();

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
