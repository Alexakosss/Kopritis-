import { createCanvas } from "@napi-rs/canvas";
import gifenc from "gifenc";
import type { Guild } from "discord.js";

const EMOJI_NAME = "roster_ok";
const SIZE = 128;
const FRAMES = 10;
const DELAY_MS = 90;

export function emojiMarkup(id?: string): string {
  return id ? `<a:${EMOJI_NAME}:${id}>` : "🟢";
}

function renderEmojiGif(): Buffer {
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext("2d");
  const gif = gifenc.GIFEncoder();

  for (let frame = 0; frame < FRAMES; frame++) {
    ctx.clearRect(0, 0, SIZE, SIZE);
    const scale = 0.9 + 0.1 * Math.sin((frame / FRAMES) * Math.PI * 2);
    const r = 54 * scale;

    ctx.save();
    ctx.translate(SIZE / 2, SIZE / 2);

    const glow = ctx.createRadialGradient(0, 0, r * 0.6, 0, 0, r * 1.25);
    glow.addColorStop(0, "rgba(35,165,90,0.5)");
    glow.addColorStop(1, "rgba(35,165,90,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.25, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#23a55a";
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 14;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, r * 0.02);
    ctx.lineTo(-r * 0.1, r * 0.34);
    ctx.lineTo(r * 0.44, -r * 0.3);
    ctx.stroke();
    ctx.restore();

    const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
    const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const palette = gifenc.quantize(rgba, 64, { format: "rgba4444" });
    const indexed = gifenc.applyPalette(rgba, palette, "rgba4444");
    gif.writeFrame(indexed, SIZE, SIZE, { palette, delay: DELAY_MS, transparent: true, repeat: 0 });
  }
  gif.finish();

  return Buffer.from(gif.bytes());
}

export async function ensureRosterEmoji(guild: Guild): Promise<string | undefined> {
  const existing = guild.emojis.cache.find((emoji) => emoji.name === EMOJI_NAME);
  if (existing) return existing.id;

  try {
    const emoji = await guild.emojis.create({ attachment: renderEmojiGif(), name: EMOJI_NAME });
    return emoji.id;
  } catch (error) {
    console.warn("Could not create the roster emoji (needs Manage Expressions); using 🟢.", error);
    return undefined;
  }
}
