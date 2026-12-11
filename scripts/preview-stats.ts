import { loadImage, type Image } from "@napi-rs/canvas";
import fs from "node:fs/promises";
import path from "node:path";
import { renderStatsGif, type StatsRow } from "../src/stats/renderer.js";

const SAMPLE = [
  { label: "MOST KILLS", username: "Notch", value: "1,284", accent: "#ff7fb2", icon: "sword" },
  { label: "MOST DAMAGE DEALT", username: "jeb_", value: "84,312.4", accent: "#ffd166", icon: "flame" },
  { label: "MOST DAMAGE TAKEN", username: "Dinnerbone", value: "61,047.9", accent: "#7fb8ff", icon: "shield" },
  { label: "MOST DEATHS", username: "Grumm", value: "412", accent: "#c792ea", icon: "skull" },
  { label: "MOST MOB KILLS", username: "CaptainSparklez", value: "3,208", accent: "#4fd1c5", icon: "axe" },
  { label: "MOST BLOCKS MINED", username: "DanTDM", value: "9,145", accent: "#57f287", icon: "pickaxe" },
] as const;

async function fetchUuid(name: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return ((await res.json()) as { id?: string }).id ?? null;
  } catch {
    return null;
  }
}

async function fetchHead(name: string): Promise<Image | null> {
  const uuid = await fetchUuid(name);
  if (!uuid) return null;
  try {
    const res = await fetch(`https://crafatar.com/avatars/${uuid}?size=64&overlay`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return await loadImage(Buffer.from(await res.arrayBuffer()));
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const heads = await Promise.all(SAMPLE.map((row) => fetchHead(row.username)));
  console.log(`heads: ${heads.map((head, i) => `${SAMPLE[i].username}=${head ? "ok" : "fallback"}`).join(", ")}`);

  const rows: StatsRow[] = SAMPLE.map((row, index) => ({ ...row, head: heads[index] }));
  const gif = await renderStatsGif({ rows, updatedAt: Date.now() });
  await fs.mkdir("data", { recursive: true });
  const output = path.resolve("data", "stats-template.gif");
  await fs.writeFile(output, gif);
  console.log(`${(gif.length / 1024).toFixed(0)} KB -> ${output}`);
}

await main();
