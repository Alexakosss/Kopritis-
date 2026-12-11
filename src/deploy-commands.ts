import { requireDiscordCredentials } from "./config.js";
import { registerCommands } from "./register.js";

const { token, clientId } = requireDiscordCredentials();
await registerCommands(token, clientId);
