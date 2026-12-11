import { REST, Routes } from "discord.js";
import { config, requireDiscordCredentials } from "./config.js";
import { data as panelCommand } from "./commands/panel.js";
import { data as statusCommand } from "./commands/status.js";

const { token, clientId } = requireDiscordCredentials();
const commands = [statusCommand, panelCommand].map((command) => command.toJSON());
const rest = new REST().setToken(token);

if (config.guildId) {
  await rest.put(Routes.applicationGuildCommands(clientId, config.guildId), { body: commands });
  console.log(`Registered ${commands.length} guild command(s) for guild ${config.guildId}.`);
} else {
  await rest.put(Routes.applicationCommands(clientId), { body: commands });
  console.log(`Registered ${commands.length} global command(s).`);
}
