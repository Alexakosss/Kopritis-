import { createCanvas, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import gifenc from "gifenc";

export interface StatsRow {
  label: string;
  username: string;
  value: string;
  accent: string;
  icon: "sword" | "flame" | "shield" | "skull" | "axe" | "pickaxe";
  head?: Image | null;
}

export interface StatsSnapshot {
  rows: StatsRow[];
  updatedAt: number;
}

const WIDTH = 560;
const FRAMES = 20;
const FRAME_DELAY_MS = 100;
const PAD = 16;
const HEADER_H = 98;
const ROW_H = 58;
const ROW_GAP = 8;
const FOOTER_H = 40;

const FONT = '"Segoe UI", "DejaVu Sans", Arial, sans-serif';

function font(size: number, weight = ""): string {
  return `${weight} ${size}px ${FONT}`.trim();
}

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawIcon(ctx: SKRSContext2D, icon: StatsRow["icon"], x: number, y: number, size: number, color: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (icon === "sword") {
    ctx.beginPath();
    ctx.moveTo(4, 20);
    ctx.lineTo(17, 7);
    ctx.moveTo(14, 4);
    ctx.lineTo(20, 10);
    ctx.moveTo(4, 20);
    ctx.lineTo(2, 22);
    ctx.moveTo(6, 14);
    ctx.lineTo(10, 18);
    ctx.stroke();
  } else if (icon === "flame") {
    ctx.beginPath();
    ctx.moveTo(12, 2);
    ctx.bezierCurveTo(17, 8, 20, 11, 20, 15);
    ctx.arc(12, 15, 8, 0, Math.PI);
    ctx.bezierCurveTo(4, 11, 8, 7, 12, 2);
    ctx.fill();
  } else if (icon === "shield") {
    ctx.beginPath();
    ctx.moveTo(12, 2);
    ctx.lineTo(21, 6);
    ctx.lineTo(20, 14);
    ctx.bezierCurveTo(19, 19, 15, 22, 12, 23);
    ctx.bezierCurveTo(9, 22, 5, 19, 4, 14);
    ctx.lineTo(3, 6);
    ctx.closePath();
    ctx.stroke();
  } else if (icon === "skull") {
    ctx.beginPath();
    ctx.arc(12, 10, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.rect(8, 16, 8, 5);
    ctx.fill();
    ctx.fillStyle = "#0e1116";
    ctx.beginPath();
    ctx.arc(9, 10, 2.2, 0, Math.PI * 2);
    ctx.arc(15, 10, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(11, 13, 2, 2.5);
  } else if (icon === "axe") {
    ctx.beginPath();
    ctx.moveTo(7, 21);
    ctx.lineTo(17, 7);
    ctx.moveTo(12, 6);
    ctx.bezierCurveTo(17, 2, 21, 4, 21, 9);
    ctx.bezierCurveTo(17, 8, 15, 9, 14, 11);
    ctx.closePath();
    ctx.fill();
  } else if (icon === "pickaxe") {
    ctx.beginPath();
    ctx.moveTo(7, 21);
    ctx.lineTo(17, 7);
    ctx.moveTo(4, 8);
    ctx.quadraticCurveTo(12, 1, 20, 6);
    ctx.stroke();
  }

  ctx.restore();
}

function drawHead(
  ctx: SKRSContext2D,
  head: Image | null | undefined,
  name: string,
  x: number,
  y: number,
  size: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.clip();
  if (head) {
    ctx.drawImage(head, x, y, size, size);
  } else {
    let hash = 0;
    for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 360;
    ctx.fillStyle = `hsl(${hash}, 35%, 32%)`;
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = "#e8edf5";
    ctx.font = font(Math.round(size * 0.42), "bold");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((name[0] ?? "?").toUpperCase(), x + size / 2, y + size / 2 + 1);
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2 - 0.5, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.lineWidth = 2;
  ctx.stroke();
}

function timeLabel(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString("el-GR", {
    hour12: false,
    timeZone: "Europe/Athens",
  });
}

export function statsPanelHeight(rowCount: number): number {
  return HEADER_H + rowCount * (ROW_H + ROW_GAP) + FOOTER_H + 10;
}

export async function renderStatsGif(snapshot: StatsSnapshot): Promise<Buffer> {
  const height = statsPanelHeight(snapshot.rows.length);
  const canvas = createCanvas(WIDTH, height);
  const ctx = canvas.getContext("2d");
  const gif = gifenc.GIFEncoder();

  for (let frame = 0; frame < FRAMES; frame += 1) {
    const phase = frame / FRAMES;

    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#10141b");
    bg.addColorStop(1, "#0b0e13");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, WIDTH, height);

    const glow = ctx.createRadialGradient(WIDTH / 2, 0, 10, WIDTH / 2, 0, 340);
    glow.addColorStop(0, "rgba(87,242,135,0.10)");
    glow.addColorStop(1, "rgba(87,242,135,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, WIDTH, 190);

    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.font = font(28, "bold");
    ctx.fillStyle = "#f2f5fa";
    ctx.fillText("SERVER STATS", PAD, 54);

    const sheenX = PAD - 120 + phase * 360;
    const sheen = ctx.createLinearGradient(sheenX, 0, sheenX + 120, 0);
    sheen.addColorStop(0, "rgba(255,255,255,0)");
    sheen.addColorStop(0.5, "rgba(255,255,255,0.35)");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sheen;
    ctx.fillRect(PAD, 34, 300, 26);

    ctx.font = font(13, "bold");
    ctx.fillStyle = "#57f287";
    ctx.fillText("ΚΟΠΡΙΤΕΣ  •  MINECRAFT", PAD, 78);

    ctx.textAlign = "right";
    ctx.font = font(12);
    ctx.fillStyle = "#8b95a7";
    ctx.fillText("LIVE • updates every 2 min", WIDTH - PAD, 54);
    ctx.fillText(`updated ${timeLabel(snapshot.updatedAt)}`, WIDTH - PAD, 74);

    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(PAD, HEADER_H - 14, WIDTH - PAD * 2, 1);

    snapshot.rows.forEach((row, index) => {
      const y = HEADER_H + index * (ROW_H + ROW_GAP);

      ctx.fillStyle = "rgba(255,255,255,0.035)";
      roundRect(ctx, PAD, y, WIDTH - PAD * 2, ROW_H, 12);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = row.accent;
      roundRect(ctx, PAD, y + 12, 4, ROW_H - 24, 2);
      ctx.fill();

      drawHead(ctx, row.head, row.username, PAD + 18, y + (ROW_H - 34) / 2, 34);

      const textX = PAD + 64;
      drawIcon(ctx, row.icon, textX, y + 18, 15, row.accent);

      ctx.textAlign = "left";
      ctx.font = font(11, "bold");
      ctx.fillStyle = "#8b95a7";
      ctx.fillText(row.label, textX + 22, y + 30);

      ctx.font = font(18, "bold");
      ctx.fillStyle = "#f2f5fa";
      ctx.fillText(row.username, textX, y + 46);

      ctx.textAlign = "right";
      ctx.font = font(22, "bold");
      ctx.fillStyle = row.accent;
      ctx.fillText(row.value, WIDTH - PAD - 18, y + 38);
    });

    const footerY = height - 20;
    ctx.textAlign = "center";
    ctx.font = font(11, "bold");
    ctx.fillStyle = "#6d7787";
    ctx.fillText("STATS PANEL  •  REFRESHES AUTOMATICALLY", WIDTH / 2, footerY);

    const { data } = ctx.getImageData(0, 0, WIDTH, height);
    const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const palette = gifenc.quantize(rgba, 128);
    const indexed = gifenc.applyPalette(rgba, palette);
    gif.writeFrame(indexed, WIDTH, height, { palette, delay: FRAME_DELAY_MS, repeat: 0 });
  }

  gif.finish();
  return Buffer.from(gif.bytes());
}
