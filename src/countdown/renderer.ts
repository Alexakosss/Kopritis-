import { createCanvas, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import gifenc from "gifenc";
import fs from "node:fs/promises";
import path from "node:path";

const WIDTH = 720;
const HEIGHT = 405;
const FPS = 2;
const FRAME_MS = 1000 / FPS;
const SEGMENT_MS = 1_000;
const SLIDE_MS = 5_000;
const FADE_MS = 900;
const COLORS = 160;

const SLIDE_DIR = path.resolve("assets", "slides");
const FONT = '"Segoe UI", "DejaVu Sans", Arial, sans-serif';
const MONO = '"Consolas", "DejaVu Sans Mono", monospace';

export const SLIDESHOW_REFRESH_MS = 1_000;

let cachedSlides: Promise<Image[]> | undefined;

function loadSlides(): Promise<Image[]> {
  cachedSlides ??= (async () => {
    const files = (await fs.readdir(SLIDE_DIR)).filter((file) => /\.(webp|png|jpe?g)$/i.test(file)).sort();
    if (files.length === 0) throw new Error(`No slide images in ${SLIDE_DIR}`);
    return Promise.all(files.map((file) => loadImage(path.join(SLIDE_DIR, file))));
  })();
  return cachedSlides;
}

function ease(value: number): number {
  return value * value * (3 - 2 * value);
}

function drawCover(ctx: SKRSContext2D, image: Image, scale: number, alpha: number): void {
  const cover = Math.max(WIDTH / image.width, HEIGHT / image.height) * scale;
  const width = image.width * cover;
  const height = image.height * cover;
  ctx.globalAlpha = alpha;
  ctx.drawImage(image, (WIDTH - width) / 2, (HEIGHT - height) / 2, width, height);
  ctx.globalAlpha = 1;
}

function drawBackground(ctx: SKRSContext2D, slides: Image[], target: number, now: number): void {
  const offset = Math.max(0, target - now);
  const index = Math.floor(offset / SLIDE_MS) % slides.length;
  const phase = offset - Math.floor(offset / SLIDE_MS) * SLIDE_MS; // 0..SLIDE_MS, shrinking
  const progress = 1 - phase / SLIDE_MS;
  const previous = (index + 1) % slides.length;

  if (phase > SLIDE_MS - FADE_MS) {
    const blend = ease((phase - (SLIDE_MS - FADE_MS)) / FADE_MS);
    drawCover(ctx, slides[previous], 1.05, 1);
    drawCover(ctx, slides[index], 1 + 0.05 * progress, blend);
  } else {
    drawCover(ctx, slides[index], 1 + 0.05 * progress, 1);
  }

  const shade = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  shade.addColorStop(0, "rgba(8,6,10,0.35)");
  shade.addColorStop(0.45, "rgba(8,6,10,0.30)");
  shade.addColorStop(1, "rgba(8,6,10,0.78)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
}

function centered(ctx: SKRSContext2D, text: string, y: number): void {
  ctx.fillText(text, WIDTH / 2, y);
}

function clockText(remainingMs: number): string {
  const total = Math.max(0, Math.floor(remainingMs / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((value) => String(value).padStart(2, "0")).join(":");
}

function drawText(ctx: SKRSContext2D, target: number, now: number): void {
  const remaining = Math.max(0, target - now);
  const live = remaining === 0;

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.shadowColor = "rgba(0,0,0,0.65)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 2;

  if (live) {
    ctx.font = `bold 17px ${FONT}`;
    ctx.fillStyle = "#9df2c0";
    centered(ctx, "Κ Ο Π Ρ Ι Τ Ε Σ   •   M I N E C R A F T", 64);

    ctx.font = `bold 52px ${FONT}`;
    ctx.fillStyle = "#ffffff";
    centered(ctx, "WE ARE LIVE", 165);

    ctx.font = `bold 46px ${MONO}`;
    ctx.fillStyle = "#57f287";
    centered(ctx, "JOIN NOW", 245);

    ctx.font = `bold 22px ${MONO}`;
    ctx.fillStyle = "#ffffff";
    centered(ctx, "37.72.171.122:50010", 305);

    ctx.font = `16px ${FONT}`;
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    centered(ctx, "The grand opening has started — see you inside.", 350);
  } else {
    ctx.font = `bold 17px ${FONT}`;
    ctx.fillStyle = "#ffb6d2";
    centered(ctx, "Κ Ο Π Ρ Ι Τ Ε Σ   •   M I N E C R A F T", 62);

    ctx.font = `bold 30px ${FONT}`;
    ctx.fillStyle = "#ffffff";
    centered(ctx, "GRAND OPENING", 108);

    ctx.shadowColor = "rgba(255,127,178,0.85)";
    ctx.shadowBlur = 26;
    ctx.font = `bold 92px ${MONO}`;
    ctx.fillStyle = "#ffffff";
    centered(ctx, clockText(remaining), 222);
    ctx.shadowColor = "rgba(0,0,0,0.65)";
    ctx.shadowBlur = 10;

    const lineWidth = 150;
    const line = ctx.createLinearGradient((WIDTH - lineWidth) / 2, 0, (WIDTH + lineWidth) / 2, 0);
    line.addColorStop(0, "rgba(255,127,178,0)");
    line.addColorStop(0.5, "rgba(255,127,178,0.95)");
    line.addColorStop(1, "rgba(255,127,178,0)");
    ctx.fillStyle = line;
    ctx.fillRect((WIDTH - lineWidth) / 2, 248, lineWidth, 3);

    ctx.font = `17px ${FONT}`;
    ctx.fillStyle = "rgba(255,255,255,0.88)";
    centered(ctx, "until the grand opening  •  today at 21:00 Greece", 282);

    ctx.font = `bold 21px ${MONO}`;
    ctx.fillStyle = "#ffffff";
    centered(ctx, "37.72.171.122:50010", 348);
  }

  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
}

export interface CountdownGifOptions {
  target: number;
  start: number;
}

/** Renders a short GIF segment: scenery slides every 5s with the countdown baked in. */
export async function renderCountdownGif(options: CountdownGifOptions): Promise<Buffer> {
  const slides = await loadSlides();
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  const frames = Math.round(SEGMENT_MS / FRAME_MS);
  const gif = gifenc.GIFEncoder();

  for (let frame = 0; frame < frames; frame += 1) {
    const now = options.start + frame * FRAME_MS;
    drawBackground(ctx, slides, options.target, now);
    drawText(ctx, options.target, now);

    const { data } = ctx.getImageData(0, 0, WIDTH, HEIGHT);
    const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const palette = gifenc.quantize(rgba, COLORS);
    const indexed = gifenc.applyPalette(rgba, palette);
    gif.writeFrame(indexed, WIDTH, HEIGHT, { palette, delay: Math.round(FRAME_MS), repeat: -1 });
  }

  gif.finish();
  return Buffer.from(gif.bytes());
}
