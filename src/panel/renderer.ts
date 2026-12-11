import { createCanvas, Image, type SKRSContext2D } from "@napi-rs/canvas";
import gifenc from "gifenc";
import { config } from "../config.js";
import type { PanelSnapshot, TrackedPlayer } from "./tracker.js";

const WIDTH = 520;
const PAD = 20;
const HEADER_H = 108;
const ROW_H = 58;
const MORE_H = 34;
const FOOTER_H = 42;
const FRAMES = 20;
const FRAME_DELAY_MS = 100;

const C = {
  bgTop: "#12161d",
  bgBottom: "#0c0f14",
  panel: "#161b23",
  panelAlt: "#1a2029",
  border: "#232a35",
  text: "#e9edf5",
  muted: "#8b95a7",
  green: "#3ddc84",
  red: "#ff5d5d",
};

const FONT = '"Segoe UI", Arial, sans-serif';

function font(size: number, weight = ""): string {
  return `${weight} ${size}px ${FONT}`.trim();
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

interface HeadEntry {
  image: Image | null;
  fetchedAt: number;
}

const HEAD_TTL_MS = 10 * 60 * 1000;
const UUID_TTL_MS = 30 * 60 * 1000;
const USER_AGENT = "KopritesDiscordBot/0.1";
const headCache = new Map<string, HeadEntry>();
const uuidCache = new Map<string, { uuid: string | null; fetchedAt: number }>();

async function resolveUuid(name: string): Promise<string | null> {
  const cached = uuidCache.get(name);
  if (cached && Date.now() - cached.fetchedAt < UUID_TTL_MS) return cached.uuid;

  let uuid: string | null = null;
  try {
    const res = await fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const profile = (await res.json()) as { id?: string };
      uuid = profile.id ?? null;
    }
  } catch {
    // unknown or unreachable; placeholder will be used
  }

  uuidCache.set(name, { uuid, fetchedAt: Date.now() });
  return uuid;
}

async function loadHead(name: string): Promise<Image | null> {
  const cached = headCache.get(name);
  if (cached && Date.now() - cached.fetchedAt < HEAD_TTL_MS) return cached.image;

  let image: Image | null = null;
  const uuid = await resolveUuid(name);
  if (uuid) {
    try {
      const res = await fetch(`https://crafatar.com/avatars/${uuid}?size=64&overlay`, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const decoded = new Image();
        decoded.src = Buffer.from(await res.arrayBuffer());
        image = decoded;
      }
    } catch {
      // fall back to a colored placeholder
    }
  }

  headCache.set(name, { image, fetchedAt: Date.now() });
  return image;
}

function hashHue(name: string): number {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

function drawAvatar(
  ctx: SKRSContext2D,
  head: Image | null,
  name: string,
  x: number,
  y: number,
  size: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 9);
  ctx.clip();

  let drawn = false;
  if (head) {
    try {
      const scale = Math.max(size / head.width, size / head.height);
      const w = head.width * scale;
      const h = head.height * scale;
      ctx.drawImage(head, x + (size - w) / 2, y + (size - h) / 2, w, h);
      drawn = true;
    } catch {
      drawn = false;
    }
  }

  if (!drawn) {
    ctx.fillStyle = `hsl(${hashHue(name)}, 45%, 38%)`;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.font = font(Math.round(size * 0.5), "bold");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name.charAt(0).toUpperCase() || "?", x + size / 2, y + size / 2 + 1);
  }

  ctx.restore();
}

function drawPlayerRow(
  ctx: SKRSContext2D,
  snapshot: PanelSnapshot,
  player: TrackedPlayer,
  index: number,
  head: Image | null,
  y: number,
  t: number,
): void {
  const x = PAD;
  const w = WIDTH - PAD * 2;
  const h = ROW_H - 8;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fillStyle = index % 2 === 0 ? C.panel : C.panelAlt;
  ctx.fill();
  ctx.clip();

  const phase = (t / (Math.PI * 2) + index * 0.17) % 1;
  const sweepX = x - 120 + phase * (w + 240);
  const sweep = ctx.createLinearGradient(sweepX - 90, 0, sweepX + 90, 0);
  sweep.addColorStop(0, "rgba(255,255,255,0)");
  sweep.addColorStop(0.5, "rgba(255,255,255,0.045)");
  sweep.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = sweep;
  ctx.fillRect(x, y, w, h);
  ctx.restore();

  const size = 38;
  const avatarX = x + 12;
  const avatarY = y + (h - size) / 2;
  drawAvatar(ctx, head, player.name, avatarX, avatarY, size);

  const cy = y + h / 2;
  const textX = avatarX + size + 12;
  const name = player.name.length > 16 ? `${player.name.slice(0, 15)}…` : player.name;

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = C.text;
  ctx.font = font(16, "bold");
  ctx.fillText(name, textX, cy - 9);

  ctx.fillStyle = C.muted;
  ctx.font = font(12);
  ctx.fillText(`online for ${formatDuration(snapshot.updatedAt - player.since)}`, textX, cy + 10);

  const pulse = 0.5 + 0.5 * Math.sin(t + index * 0.9);
  ctx.save();
  ctx.globalAlpha = 0.35 + 0.65 * pulse;
  ctx.fillStyle = C.green;
  ctx.beginPath();
  ctx.arc(x + w - 22, cy, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFrame(
  ctx: SKRSContext2D,
  snapshot: PanelSnapshot,
  rows: TrackedPlayer[],
  hidden: number,
  heads: Map<string, Image | null>,
  height: number,
  frame: number,
): void {
  const t = (frame / FRAMES) * Math.PI * 2;
  const top = 12;

  const background = ctx.createLinearGradient(0, 0, 0, height);
  background.addColorStop(0, C.bgTop);
  background.addColorStop(1, C.bgBottom);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, WIDTH, height);

  const online = snapshot.online;
  const pulse = 0.5 + 0.5 * Math.sin(t);

  ctx.save();
  ctx.globalAlpha = online ? 0.35 + 0.65 * pulse : 0.6 + 0.4 * pulse;
  ctx.fillStyle = online ? C.green : C.red;
  ctx.beginPath();
  ctx.arc(PAD + 8, top + 22, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha *= 0.3;
  ctx.beginPath();
  ctx.arc(PAD + 8, top + 22, 13 + 4 * pulse, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = C.text;
  ctx.font = font(25, "bold");
  ctx.fillText(config.panel.title, PAD + 24, top + 30);

  ctx.fillStyle = C.muted;
  ctx.font = font(13);
  ctx.fillText(`${config.minecraft.host}:${config.minecraft.port}`, PAD + 24, top + 52);

  ctx.textAlign = "right";
  ctx.fillStyle = online ? C.text : C.muted;
  ctx.font = font(38, "bold");
  ctx.fillText(online ? `${snapshot.playerCount}/${snapshot.maxPlayers ?? "?"}` : "—", WIDTH - PAD, top + 44);

  ctx.fillStyle = C.muted;
  ctx.font = font(12);
  ctx.fillText("online", WIDTH - PAD, top + 62);

  const barY = top + HEADER_H - 24;
  const barW = WIDTH - PAD * 2;
  const barH = 5;
  ctx.fillStyle = C.border;
  ctx.beginPath();
  ctx.roundRect(PAD, barY, barW, barH, barH / 2);
  ctx.fill();

  if (online && snapshot.maxPlayers) {
    const ratio = Math.min(1, snapshot.playerCount / Math.max(1, snapshot.maxPlayers));
    ctx.fillStyle = C.green;
    ctx.beginPath();
    ctx.roundRect(PAD, barY, Math.max(6, barW * ratio), barH, barH / 2);
    ctx.fill();

    const sweepX = PAD + ((frame / FRAMES) % 1) * barW;
    const shine = ctx.createLinearGradient(sweepX - 60, 0, sweepX + 60, 0);
    shine.addColorStop(0, "rgba(255,255,255,0)");
    shine.addColorStop(0.5, "rgba(255,255,255,0.35)");
    shine.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = shine;
    ctx.beginPath();
    ctx.roundRect(PAD, barY, barW, barH, barH / 2);
    ctx.fill();
  }

  ctx.fillStyle = C.border;
  ctx.fillRect(PAD, top + HEADER_H - 8, WIDTH - PAD * 2, 1);

  const bodyTop = top + HEADER_H;
  let bodyBottom = bodyTop;

  if (online) {
    if (rows.length === 0 && snapshot.playerCount === 0) {
      const boxH = 72;
      ctx.fillStyle = C.panel;
      ctx.beginPath();
      ctx.roundRect(PAD, bodyTop, WIDTH - PAD * 2, boxH, 12);
      ctx.fill();

      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = C.muted;
      ctx.font = font(14);
      ctx.fillText("No players online right now", WIDTH / 2, bodyTop + boxH / 2);
      bodyBottom += boxH;
    } else {
      rows.forEach((player, index) => {
        drawPlayerRow(ctx, snapshot, player, index, heads.get(player.name) ?? null, bodyTop + index * ROW_H, t);
      });
      bodyBottom += rows.length * ROW_H;

      if (hidden > 0) {
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = C.muted;
        ctx.font = font(13);
        ctx.fillText(`+ ${hidden} more player${hidden === 1 ? "" : "s"}`, WIDTH / 2, bodyBottom + MORE_H / 2);
        bodyBottom += MORE_H;
      }
    }
  } else {
    const boxH = 96;
    ctx.fillStyle = C.panel;
    ctx.beginPath();
    ctx.roundRect(PAD, bodyTop, WIDTH - PAD * 2, boxH, 12);
    ctx.fill();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = C.text;
    ctx.font = font(17, "bold");
    ctx.fillText("The server is offline", WIDTH / 2, bodyTop + 38);

    ctx.fillStyle = C.muted;
    ctx.font = font(13);
    const dots = ".".repeat(1 + (Math.floor(frame / 5) % 3));
    ctx.fillText(`Retrying automatically${dots}`, WIDTH / 2, bodyTop + 64);
    bodyBottom += boxH;
  }

  const footerY = bodyBottom + FOOTER_H / 2;
  ctx.textBaseline = "middle";
  ctx.fillStyle = C.muted;
  ctx.font = font(12);
  ctx.textAlign = "left";
  ctx.fillText(
    online
      ? `v${snapshot.version ?? "?"}  ·  ${snapshot.latencyMs !== undefined ? `${snapshot.latencyMs} ms` : "—"}`
      : "server unreachable",
    PAD,
    footerY,
  );

  ctx.textAlign = "right";
  const time = new Date(snapshot.updatedAt).toLocaleTimeString("el-GR", {
    hour12: false,
    timeZone: "Europe/Athens",
  });
  ctx.fillText(`updated ${time}`, WIDTH - PAD, footerY);
}

export async function renderPanelGif(snapshot: PanelSnapshot): Promise<Buffer> {
  const rows = snapshot.players.slice(0, config.panel.maxRows);
  const hidden = Math.max(0, snapshot.playerCount - rows.length);
  const bodyH = snapshot.online
    ? rows.length === 0 && snapshot.playerCount === 0
      ? 72
      : rows.length * ROW_H + (hidden > 0 ? MORE_H : 0)
    : 96;
  const height = 12 + HEADER_H + bodyH + FOOTER_H + 12;

  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext("2d");

  const heads = new Map<string, Image | null>();
  await Promise.all(
    rows.map(async (player) => {
      heads.set(player.name, await loadHead(player.name));
    }),
  );

  const gif = gifenc.GIFEncoder();
  for (let frame = 0; frame < FRAMES; frame++) {
    drawFrame(ctx, snapshot, rows, hidden, heads, height, frame);
    const { data } = ctx.getImageData(0, 0, WIDTH, height);
    const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const palette = gifenc.quantize(rgba, 128);
    const indexed = gifenc.applyPalette(rgba, palette);
    gif.writeFrame(indexed, WIDTH, height, { palette, delay: FRAME_DELAY_MS, repeat: 0 });
  }
  gif.finish();

  return Buffer.from(gif.bytes());
}
