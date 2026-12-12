import { REST, Routes } from "discord.js";
import { data as countdownCommand } from "./commands/countdown.js";
import { data as coordsCommand } from "./commands/coords.js";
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
  coordsCommand,
];

export async function registerCommands(token: string, applicationId: string): Promise<void> {
  const body = commandDefinitions.map((command) => command.toJSON());
  const rest = new REST().setToken(token);

  const guildIds = [config.guildId, config.secondGuildId].filter(
    (id): id is string => Boolean(id),
  );
  for (const guildId of guildIds) {
    await rest.put(Routes.applicationGuildCommands(applicationId, guildId), { body });
    console.log(`Registered ${body.length} guild command(s) for guild ${guildId}.`);
  }

  if (guildIds.length === 0) {
    await rest.put(Routes.applicationCommands(applicationId), { body });
    console.log(`Registered ${body.length} global command(s) (may take up to an hour to show up).`);
  }
}
