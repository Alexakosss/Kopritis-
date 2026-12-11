# Κοπρίτες — Discord bot

Discord bot for the Minecraft server at `37.72.171.122:50010`.

## Features

- **`/status`** — one-shot embed with online state, player count, version, MOTD and latency.
- **`/panel`** — posts a self-updating, animated player panel (GIF) in the current channel. It shows who is online, how long each player has been online, and refreshes every 15 seconds.

The panel message persists across bot restarts (state is kept in `data/`, which is gitignored). Online times are measured from when the bot first sees a player online; sessions are persisted so a bot restart doesn't reset them.

## Setup

1. Create a bot at https://discord.com/developers/applications and grab the token + application ID.
2. Invite it to your server with the `applications.commands` and `bot` scopes, granting **View Channel**, **Send Messages**, **Attach Files** and **Manage Messages** (needed to replace the old panel when `/panel` is re-run).
3. Configure:

   ```sh
   cp .env.example .env
   # fill in DISCORD_TOKEN, DISCORD_CLIENT_ID, and optionally GUILD_ID
   ```

4. Install, register commands, run:

   ```sh
   npm install
   npm run deploy
   npm run dev                  # development, auto-reload
   npm start                    # production (runs the TypeScript directly via tsx)
   ```

   Hosted deploys: `npm install` must run at build time and `npm start` at runtime. `npm start` works without a build step and with devDependencies pruned. If you prefer compiled output, run `npm run build` and use `npm run start:dist`.

Then run `/panel` in a channel and leave the bot running.

## Preview without Discord

Renders the panel GIF to `data/preview-*.gif`:

```sh
npm run preview        # real server data
npm run preview:demo   # sample players
```

## Configuration

All optional, see `.env.example`:

| Variable                   | Default             | Purpose                                    |
| -------------------------- | ------------------- | ------------------------------------------ |
| `MC_HOST` / `MC_PORT`      | `37.72.171.122:50010` | Server address                            |
| `PANEL_TITLE`              | `Κοπρίτες`          | Panel heading                              |
| `PANEL_UPDATE_INTERVAL_MS` | `15000`             | How often the panel GIF is re-rendered     |
| `MC_POLL_INTERVAL_MS`      | `10000`             | How often the server is polled             |
| `PANEL_MAX_ROWS`           | `10`                | Max players shown before "+N more"         |

## RCON (recommended)

The server list ping alone can under-report the player list. Enable RCON to get the exact list (Minecraft's ping only returns a sample):

In `server.properties`:

```properties
enable-rcon=true
rcon.port=25575
rcon.password=change-me
```

Then set `RCON_PASSWORD` (and `RCON_PORT` if different) in `.env`.

## Notes

- Player heads are resolved through the Mojang API + Crafatar. Players from offline-mode (cracked) servers, or unreachable APIs, fall back to a colored initial tile.
- The panel is an animated GIF attachment that is regenerated and replaced each refresh (~320 KB), which Discord plays looping in the channel.
