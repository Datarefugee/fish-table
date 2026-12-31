import Phaser from 'phaser';
import { HOLO_GEAR_ART, SPECIES_ART, STATIC_ART } from './art';
import { GEAR_CELL, HOLO, HOLO_GEAR, HOLO_PAD } from './holo';
import { HEIGHT, SPECIES, SWIM_FRAMES, WIDTH } from './config';

export const ATLAS = 'atlas';
const ATLAS_SIZE = 2048;
const PAD = 2;
/** Rasterise SVGs above 1x so warped fish frames stay crisp. */
const SS = 2;

async function rasterise(svg: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace(/width="(\d+)" height="(\d+)"/, (_, w, h) => `width="${w * SS}" height="${h * SS}"`));
  await img.decode();
  return img;
}

type Painter = (ctx: CanvasRenderingContext2D, x: number, y: number) => void;
interface Cell { name: string; w: number; h: number; paint: Painter }

/**
 * Renders every sprite into one texture, so the whole foreground batches
 * into very few draw calls (mobile GPUs get single-texture batches).
 */
export async function buildAtlas(textures: Phaser.Textures.TextureManager): Promise<void> {
  const cells: Cell[] = [];
  const jobs: Promise<void>[] = [];

  const add = (name: string, w: number, h: number, svg: string) =>
    jobs.push(rasterise(svg).then((img) => {
      cells.push({ name, w, h, paint: (ctx, x, y) => ctx.drawImage(img, x, y, w, h) });
    }));

  for (const [name, w, h, svg] of STATIC_ART) add(name, w, h, svg);

  for (const { id, size: [w, h] } of SPECIES) {
    if (id === 'kraken') continue; // has its own texture
    const { draw, wave } = SPECIES_ART[id];
    if (!wave) {
      for (let f = 0; f < SWIM_FRAMES; f++) add(`${id}${f}`, w, h, draw(f / SWIM_FRAMES));
      continue;
    }
    // Swim cycle: shift each pixel column by a travelling wave that grows toward the tail.
    jobs.push(rasterise(draw(0)).then((img) => {
      for (let f = 0; f < SWIM_FRAMES; f++) {
        cells.push({ name: `${id}${f}`, w, h, paint: (ctx, x, y) => {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.clip();
          for (let c = 0; c < w; c++) {
            const u = c / w;
            const dy = wave * Math.pow(1 - u, 1.6) * Math.sin(Math.PI * 2 * (u * 0.7 + f / SWIM_FRAMES));
            ctx.drawImage(img, c * SS, 0, SS, h * SS, x + c, y + dy, 1, h);
          }
          ctx.restore();
        } });
      }
    }));
  }
  await Promise.all([...jobs, buildHolo(textures), buildHoloGear(textures)]);

  const tex = textures.createCanvas(ATLAS, ATLAS_SIZE, ATLAS_SIZE)!;
  const ctx = tex.getContext();
  ctx.imageSmoothingQuality = 'high';
  cells.sort((a, b) => b.h - a.h);
  let x = PAD, y = PAD, rowH = 0;
  for (const c of cells) {
    if (x + c.w + PAD > ATLAS_SIZE) {
      x = PAD;
      y += rowH + PAD;
      rowH = 0;
    }
    if (y + c.h > ATLAS_SIZE) throw new Error(`Atlas overflow at ${c.name}`);
    c.paint(ctx, x, y);
    tex.add(c.name, 0, x, y, c.w, c.h);
    x += c.w + PAD;
    rowH = Math.max(rowH, c.h);
  }
  tex.refresh();
}

async function buildHolo(textures: Phaser.Textures.TextureManager): Promise<void> {
  const [w, h] = SPECIES.find((s) => s.id === 'kraken')!.size;
  const images = await Promise.all(Array.from({ length: SWIM_FRAMES }, (_, f) => rasterise(SPECIES_ART.kraken.draw(f / SWIM_FRAMES))));
  const cellW = w + 2 * HOLO_PAD, cellH = h + 2 * HOLO_PAD;
  const tex = textures.createCanvas(HOLO, 2048, 1024)!;
  const ctx = tex.getContext();
  ctx.imageSmoothingQuality = 'high';
  const across = Math.floor(2048 / cellW);
  if (Math.ceil(SWIM_FRAMES / across) * cellH > 1024) throw new Error('The kraken does not fit in its texture');
  images.forEach((img, f) => {
    const x = (f % across) * cellW, y = Math.floor(f / across) * cellH;
    ctx.drawImage(img, x + HOLO_PAD, y + HOLO_PAD, w, h);
    tex.add(`kraken${f}`, 0, x, y, cellW, cellH);
  });
  tex.refresh();
}

async function buildHoloGear(textures: Phaser.Textures.TextureManager): Promise<void> {
  const images = await Promise.all(HOLO_GEAR_ART.map(([, , , svg]) => rasterise(svg)));
  const [cellW, cellH] = GEAR_CELL, across = 4;
  const tex = textures.createCanvas(HOLO_GEAR, across * cellW, Math.ceil(images.length / across) * cellH)!;
  const ctx = tex.getContext();
  ctx.imageSmoothingQuality = 'high';
  HOLO_GEAR_ART.forEach(([name, w, h], i) => {
    const x = (i % across) * cellW, y = Math.floor(i / across) * cellH;
    ctx.drawImage(images[i], x + HOLO_PAD, y + HOLO_PAD, w, h);
    tex.add(name, 0, x, y, w + 2 * HOLO_PAD, h + 2 * HOLO_PAD);
  });
  tex.refresh();
}

/** Extra height of the gradient image, used up by its slow vertical drift. */
export const GRADIENT_OVERSCAN = 240;

/** The water's colours, surface to seabed, and that of its haze. Equally bright, so that going from one to the next only changes the hue. */
export const WATERS = [
  { key: 'blue', depths: ['#0b4570', '#082f58', '#051d3d', '#020a1c'], haze: 0x46aad7 },
  { key: 'green', depths: ['#0a4d3e', '#073732', '#042321', '#020d0f'], haze: 0x46b98f },
  { key: 'violet', depths: ['#453880', '#2f2563', '#1c1645', '#0b081f'], haze: 0x9a8ee0 },
] as const;

export function buildBackgroundTextures(textures: Phaser.Textures.TextureManager): void {
  // Depth gradients, with noise to hide 8-bit banding.
  for (const { key, depths } of WATERS) {
    const h = HEIGHT + GRADIENT_OVERSCAN;
    const tex = textures.createCanvas(key, WIDTH, h)!;
    const ctx = tex.getContext();
    const g = ctx.createLinearGradient(0, 0, 0, h);
    [0, 0.28, 0.62, 1].forEach((at, i) => g.addColorStop(at, depths[i]));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, WIDTH, h);
    const img = ctx.getImageData(0, 0, WIDTH, h);
    for (let i = 0; i < img.data.length; i += 4) {
      const d = (Math.random() - 0.5) * 4;
      img.data[i] += d;
      img.data[i + 1] += d;
      img.data[i + 2] += d;
    }
    ctx.putImageData(img, 0, 0);
    tex.refresh();
  }

  // Tileable soft haze, scrolled at two speeds for parallax. White, to be tinted.
  {
    const S = 512;
    const tex = textures.createCanvas('haze', S, S)!;
    const ctx = tex.getContext();
    const rnd = new Phaser.Math.RandomDataGenerator(['haze']);
    for (let i = 0; i < 9; i++) {
      const r = rnd.between(90, 200), bx = rnd.between(0, S), by = rnd.between(0, S);
      for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
        const g = ctx.createRadialGradient(bx + ox, by + oy, 0, bx + ox, by + oy, r);
        g.addColorStop(0, 'rgba(255,255,255,0.30)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, S, S);
      }
    }
    tex.refresh();
  }

  // Tileable caustic web (iterated sine warp).
  {
    const S = 256, TAU = Math.PI * 2, time = 23.7, inten = 0.005;
    const tex = textures.createCanvas('caustics', S, S)!;
    const ctx = tex.getContext();
    const img = ctx.createImageData(S, S);
    for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
      const x = (px / S) * TAU - 250, y = (py / S) * TAU - 250;
      let ix = x, iy = y, c = 1;
      for (let k = 0; k < 5; k++) {
        const t = time * (1 - 3.5 / (k + 1));
        const nx = x + Math.cos(t - ix) + Math.sin(t + iy);
        const ny = y + Math.sin(t - iy) + Math.cos(t + ix);
        ix = nx;
        iy = ny;
        c += 1 / Math.hypot((x * inten) / Math.sin(ix + t), (y * inten) / Math.cos(iy + t));
      }
      const v = Math.min(1, Math.pow(Math.abs(1.17 - Math.pow(c / 5, 1.4)), 8));
      const i = (py * S + px) * 4;
      img.data[i] = 170;
      img.data[i + 1] = 235;
      img.data[i + 2] = 255;
      img.data[i + 3] = v * 255;
    }
    ctx.putImageData(img, 0, 0);
    tex.refresh();
  }

  // Light shaft.
  {
    const w = 200, h = 1000;
    const tex = textures.createCanvas('ray', w, h)!;
    const ctx = tex.getContext();
    const across = ctx.createLinearGradient(0, 0, w, 0);
    across.addColorStop(0, 'rgba(150,225,255,0)');
    across.addColorStop(0.5, 'rgba(150,225,255,1)');
    across.addColorStop(1, 'rgba(150,225,255,0)');
    ctx.fillStyle = across;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-in';
    const down = ctx.createLinearGradient(0, 0, 0, h);
    down.addColorStop(0, 'rgba(0,0,0,1)');
    down.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = down;
    ctx.fillRect(0, 0, w, h);
    tex.refresh();
  }
}
