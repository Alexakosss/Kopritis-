import { REST, Routes } from "discord.js";
import { data as countdownCommand } from "./commands/countdown.js";
import { data as getipCommand } from "./commands/getip.js";
import { data as mcsayCommand } from "./commands/mcsay.js";
import { data as panelCommand } from "./commands/panel.js";
import { data as rosterCommand } from "./commands/roster.js";
import { data as sayCommand } from "./commands/say.js";
import { data as statsCommand } from "./commands/stats.js";
import { data as statusCommand } from "./commands/status.js";
import { data as voicehubCommand } from "./commands/voicehub.js";
import { config } from "./config.js";

const commandDefinitions = [
  statusCommand,
  panelCommand,
  sayCommand,
  getipCommand,
  rosterCommand,
  mcsayCommand,
  countdownCommand,
  voicehubCommand,
  statsCommand,
];

export async function registerCommands(token: string, applicationId: string): Promise<void> {
  const body = commandDefinitions.map((command) => command.toJSON());
  const rest = new REST().setToken(token);

  if (config.guildId) {
    await rest.put(Routes.applicationGuildCommands(applicationId, config.guildId), { body });
    console.log(`Registered ${body.length} guild command(s) for guild ${config.guildId}.`);
  } else {
    await rest.put(Routes.applicationCommands(applicationId), { body });
    console.log(`Registered ${body.length} global command(s) (may take up to an hour to show up).`);
  }
}
