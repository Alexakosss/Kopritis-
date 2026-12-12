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

const baseCommands = [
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

// /coords must never show up on the main guild: it is only registered on SECOND_GUILD_ID.
const secondGuildCommands = [...baseCommands, coordsCommand];

export async function registerCommands(token: string, applicationId: string): Promise<void> {
  const rest = new REST().setToken(token);
  const baseBody = baseCommands.map((command) => command.toJSON());

  if (config.guildId) {
    await rest.put(Routes.applicationGuildCommands(applicationId, config.guildId), {
      body: baseBody,
    });
    console.log(`Registered ${baseBody.length} guild command(s) for guild ${config.guildId}.`);
  }

  if (config.secondGuildId) {
    const secondBody = secondGuildCommands.map((command) => command.toJSON());
    await rest.put(Routes.applicationGuildCommands(applicationId, config.secondGuildId), {
      body: secondBody,
    });
    console.log(
      `Registered ${secondBody.length} guild command(s) for guild ${config.secondGuildId} (including /coords).`,
    );
  }

  if (!config.guildId && !config.secondGuildId) {
    await rest.put(Routes.applicationCommands(applicationId), { body: baseBody });
    console.log(`Registered ${baseBody.length} global command(s) (may take up to an hour to show up).`);
  }
}
