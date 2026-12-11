import fs from "node:fs/promises";
import { renderPanelGif } from "./panel/renderer.js";
import type { PanelSnapshot } from "./panel/tracker.js";
import { getServerStatus } from "./services/minecraft.js";

const demo = process.argv.includes("--demo");
const now = Date.now();
let snapshot: PanelSnapshot;

if (demo) {
  const names = ["Notch", "jeb_", "Dinnerbone", "Grumpy_Cat", "Player_One", "xX_Steve_Xx"];
  snapshot = {
    updatedAt: now,
    online: true,
    playerCount: names.length,
    maxPlayers: 20,
    version: "1.21.4",
    latencyMs: 23,
    players: names.map((name, i) => ({ name, since: now - (i + 1) * 37 * 60_000 })),
  };
} else {
  const status = await getServerStatus();
  snapshot = {
    updatedAt: now,
    online: status.online,
    playerCount: status.playerCount ?? 0,
    maxPlayers: status.maxPlayers,
    version: status.version,
    latencyMs: status.latencyMs,
    players: (status.players ?? []).map((name, i) => ({ name, since: now - (i + 1) * 15 * 60_000 })),
  };
}

await fs.mkdir("data", { recursive: true });
const gif = await renderPanelGif(snapshot);
const file = demo ? "data/preview-demo.gif" : "data/preview-live.gif";
await fs.writeFile(file, gif);

console.log(`Wrote ${file} (${(gif.length / 1024).toFixed(0)} KB)`);
console.log(`Online: ${snapshot.online}  Players: ${snapshot.playerCount}/${snapshot.maxPlayers ?? "?"}`);
console.log(`Names: ${snapshot.players.map((p) => p.name).join(", ") || "-"}`);
