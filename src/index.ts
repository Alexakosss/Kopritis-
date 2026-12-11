import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type InteractionReplyOptions,
} from "discord.js";
import { requireDiscordCredentials } from "./config.js";
import * as panelCommand from "./commands/panel.js";
import * as statusCommand from "./commands/status.js";
import { PanelManager } from "./panel/panel.js";
import { ServerTracker } from "./panel/tracker.js";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const tracker = new ServerTracker();
const panels = new PanelManager(client, tracker);

client.once(Events.ClientReady, (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  void panels.init();
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  try {
    if (interaction.commandName === statusCommand.data.name) {
      await statusCommand.execute(interaction);
    } else if (interaction.commandName === panelCommand.data.name) {
      await panelCommand.execute(interaction, panels);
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

const { token } = requireDiscordCredentials();
await client.login(token);
