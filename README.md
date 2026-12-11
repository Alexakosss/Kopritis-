# Κοπρίτες — Discord bot

Discord bot for the Minecraft server at `37.72.171.122:50010`.

## Features

- **`/status`** — one-shot embed with online state, player count, version, MOTD and latency.
- **`/panel`** — posts a self-updating, animated player panel (GIF) in the current channel. It shows who is online, how long each player has been online, and refreshes every 15 seconds. **Staff only.**
- **`/say`** — guided flow: pick a channel (or pass `channel:`), choose *normal message* or *Discohook style*, then fill a modal with text and up to 10 drag-and-drop files. Embed mode: first image becomes the embed image, second the thumbnail. **Staff only.**
- **`/getip`** — anyone can use it to get the server address in a copy-friendly embed, with a random playful reply.
- **`/countdown`** — posts a big animated GIF countdown in this channel (optional `time:`, default 21:00 Greece): scenery shots crossfade every 5 seconds, and the clock is drawn right into the GIF. The bot re-renders the image every second so the digits stay in sync, then switches to "WE ARE LIVE" with the IP when it hits zero. **Staff only.** Slide photos live in `assets/slides/`. **Staff only.**
- **`/roster`** — posts the username roster panel in the current channel (with an animated green check emoji). Any member clicks **Add your username**, fills the modal, and the request lands in the private admin channel where staff can **approve** it (the name appears on the panel) or **reject** it with an optional reason that is DM'd to the member. Staff can also remove a player from the panel with the **Remove player** button. **Staff only to post.**
- **`/voicehub`** — creates the "join to create" voice channel. When a member joins it, the bot gives them their own temporary voice channel, moves them in, and deletes it automatically once it's empty. **Staff only.**
- **`/stats`** — posts a self-updating GIF leaderboard in the current channel: most kills, most damage dealt/taken, most deaths, most mob kills and most blocks mined, each with the player's skin head (a colored letter tile is used when the skin can't be fetched). It refreshes every 2 minutes and self-heals after restarts. Stats come from the Paper plugin, which reads the world's `stats/*.json` files. **Staff only.**
- **Minecraft chat bridge** — in-game chat is mirrored into a Discord channel, staff can use **`/mcsay`** to broadcast a message in-game, and the plugin reports the server stats leaderboard every 2 minutes. Requires the bundled `bridge-plugin` jar (see below).

The panel message persists across bot restarts (state is kept in `data/`, which is gitignored). Online times are measured from when the bot first sees a player online; sessions are persisted so a bot restart doesn't reset them.

## Setup

1. Create a bot at https://discord.com/developers/applications and grab the token + application ID.
2. Invite it to your server with the `applications.commands` and `bot` scopes, granting **View Channel**, **Send Messages**, **Attach Files**, **Manage Messages** (needed to replace the old panel when `/panel` is re-run), **Manage Channels** + **Move Members** (temporary voice rooms) and optionally **Manage Expressions** (lets `/roster` create its animated green check emoji; without it a 🟢 is used).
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

## Deploying on Render

1. Create a **Web Service** from this repo (Node runtime) with:
   - Build Command: `npm ci`
   - Start Command: `npm start`
   - Node version: 20+ (set via the `NODE_VERSION` env var or the runtime selector)
2. Add environment variables in the Render dashboard — `.env` is not used in production:
   `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, optionally `GUILD_ID`, `RCON_PASSWORD`, `PANEL_TITLE`.
3. Register the slash commands once via the Render **Shell** tab:

   ```sh
   npm run deploy
   ```

4. Invite the bot and run `/panel`. The bot also binds `$PORT` with a tiny health endpoint, which a Web Service needs to pass Render's port scan.

Notes:

- Render **free** web services spin down after ~15 minutes of inactivity, which disconnects the bot. For 24/7 uptime use a paid **Background Worker** (start command `npm start`, no port needed) or a paid always-on web service.
- Render's filesystem is ephemeral: after each redeploy the saved panel message is lost, so run `/panel` again.
- `Exited with status 127` means the start command itself wasn't found — make sure Start Command is exactly `npm start`, and that the Node runtime is selected.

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
| `STAFF_ROLE_ID`            | unset               | Role allowed to use `/say` and `/panel` (guild owner/admin always allowed) |
| `ROSTER_ADMIN_CHANNEL_ID`  | unset               | Private channel that receives username requests for review                |
| `ROSTER_TITLE`             | `SERVER ROSTER`     | Embed title of the roster panel                                            |
| `ROSTER_MAX`               | `15`                | Max approved usernames shown in the roster                                 |
| `MC_CHAT_CHANNEL_ID`       | unset               | Discord channel where in-game chat is mirrored                             |
| `MC_JOIN_LOG_CHANNEL_ID`   | unset               | Staff-only channel that logs joins with the player IP                     |
| `BRIDGE_SECRET`            | unset               | Shared secret between the bot and the `KopritesBridge` plugin              |
| `VOICE_HUB_NAME`           | `➕ Join to create` | Name of the join-to-create voice channel; members joining it get a temp room |

## Minecraft chat bridge

Two-way chat between the server and Discord:

- in-game player chat → posted as `**Player:** message` in `MC_CHAT_CHANNEL_ID`;
- joins → posted as `Player joined from <ip>` in the staff-only `MC_JOIN_LOG_CHANNEL_ID` (keep it private, IPs are personal data);
- `/mcsay message` (staff) → broadcasts `[Discord] user: message` in-game.

Setup:

1. Upload `bridge-plugin/target/koprites-bridge.jar` to the server's `plugins/` folder (GravelHost panel → Files) and restart the server.
2. In Render, add `MC_CHAT_CHANNEL_ID` (the mirror channel's ID), optionally `MC_JOIN_LOG_CHANNEL_ID` (private join-log channel) and `BRIDGE_SECRET` (any random string, e.g. a 32-char hex).
3. Edit `plugins/KopritesBridge/config.yml` on the server: keep `bot-url: https://kopritis.onrender.com` and set `secret` to the exact same value as `BRIDGE_SECRET`. Restart the server.
4. Chat in-game shows up in the channel; `/mcsay` reaches the server within ~2 seconds (the plugin polls the bot, which also keeps the free Render service awake). The plugin also reads `world/stats/*.json` and posts the top-6 categories to the bot every 2 minutes for the `/stats` panel.

The plugin is built with `cd bridge-plugin && mvn package` (JDK 25 + Maven; the jar targets Paper `26.2`). The bot endpoints (`/mc/chat`, `/mc/join`, `/mc/stats`, `/mc/outbox`) are only served when `PORT` is set, i.e. when deployed on Render, and are protected by `BRIDGE_SECRET`.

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
