import { createCanvas, loadImage, type Image, type SKRSContext2D } from "@napi-rs/canvas";
import gifenc from "gifenc";
import fs from "node:fs/promises";
import path from "node:path";

const WIDTH = 480;
const HEIGHT = 270;
const FPS = 8;
const FRAME_MS = 1000 / FPS;
const HOLD_MS = 2600;
const FADE_MS = 800;
const ZOOM = 0.06;
const SLIDE_MS = HOLD_MS + FADE_MS;
const COLORS = 128;

const SOURCE_DIR = path.resolve("assets", "slides");
const OUTPUT = path.resolve("assets", "opening-slideshow.gif");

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

async function main(): Promise<void> {
  const files = (await fs.readdir(SOURCE_DIR)).filter((file) => /\.(webp|png|jpe?g)$/i.test(file)).sort();
  if (files.length < 2) throw new Error(`Need at least 2 slide images in ${SOURCE_DIR}`);

  const images = await Promise.all(files.map((file) => loadImage(path.join(SOURCE_DIR, file))));
  console.log(`Building slideshow from ${images.map((image, index) => files[index]).join(", ")}`);

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  const totalMs = images.length * SLIDE_MS;
  const frames = Math.round(totalMs / FRAME_MS);
  const gif = gifenc.GIFEncoder();

  for (let frame = 0; frame < frames; frame += 1) {
    const time = frame * FRAME_MS;
    const index = Math.floor(time / SLIDE_MS) % images.length;
    const local = time % SLIDE_MS;
    const next = (index + 1) % images.length;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    drawCover(ctx, images[index], 1 + (ZOOM * local) / SLIDE_MS, 1);

    if (local > HOLD_MS) {
      const blend = ease((local - HOLD_MS) / FADE_MS);
      drawCover(ctx, images[next], 1 + (ZOOM * (local - HOLD_MS)) / SLIDE_MS, blend);
    }

    const { data } = ctx.getImageData(0, 0, WIDTH, HEIGHT);
    const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const palette = gifenc.quantize(rgba, COLORS);
    const indexed = gifenc.applyPalette(rgba, palette);
    gif.writeFrame(indexed, WIDTH, HEIGHT, { palette, delay: FRAME_MS, repeat: 0 });
  }

  gif.finish();
  const bytes = Buffer.from(gif.bytes());
  await fs.writeFile(OUTPUT, bytes);
  console.log(`${frames} frames, ${(bytes.length / 1024 / 1024).toFixed(2)} MB -> ${OUTPUT}`);
}

await main();
