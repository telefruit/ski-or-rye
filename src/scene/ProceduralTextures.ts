import * as THREE from 'three';
import type { OutfitPattern } from '../types/game';

let cachedSnow: {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} | null = null;
let cachedWood: THREE.CanvasTexture | null = null;
let cachedCandy: THREE.CanvasTexture | null = null;
let cachedGlow: THREE.CanvasTexture | null = null;
let cachedSpraySprite: THREE.CanvasTexture | null = null;
let cachedSafetyNet: THREE.CanvasTexture | null = null;
let cachedIdealLine: THREE.CanvasTexture | null = null;
let cachedPantsWeave: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } | null = null;
const cachedOutfitMaps = new Map<string, { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture }>();
const cachedGateBanners = new Map<string, THREE.CanvasTexture>();

export function getSnowTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  if (cachedSnow) return cachedSnow;

  const size = 1024;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  cCtx.fillStyle = '#fafdff';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Sanfte Schneewellen / Windverwehungen
  for (let w = 0; w < 18; w++) {
    const gx = (w * 137) % size;
    const gy = (w * 211) % size;
    const r = 110 + (w % 4) * 55;
    const grad = cCtx.createRadialGradient(gx, gy, 10, gx, gy, r);
    grad.addColorStop(0, w % 2 === 0 ? 'rgba(255,255,255,0.28)' : 'rgba(210,228,248,0.20)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, size, size);

    const bGrad = bCtx.createRadialGradient(gx, gy, 8, gx, gy, r);
    bGrad.addColorStop(0, w % 2 === 0 ? 'rgba(155,155,155,0.25)' : 'rgba(105,105,105,0.22)');
    bGrad.addColorStop(1, 'rgba(128,128,128,0)');
    bCtx.fillStyle = bGrad;
    bCtx.fillRect(0, 0, size, size);
  }

  // Feine, weiche Pistenraupen-Rillen (Corduroy) ohne harte Pixelstreifen
  for (let x = 0; x < size; x += 6) {
    const wave = Math.sin((x / size) * Math.PI * 64);
    const alpha = 0.06 + Math.max(0, wave) * 0.08;
    cCtx.fillStyle = wave > 0 ? `rgba(255,255,255,${alpha.toFixed(3)})` : `rgba(195,219,244,${(alpha * 0.85).toFixed(3)})`;
    cCtx.fillRect(x, 0, 3, size);

    const bv = Math.round(128 + wave * 18);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, 0, 3, size);
  }

  // Dezent angedeutete ältere Carving-Bögen auf der Piste (wie auf echten Skipisten)
  cCtx.lineWidth = 2.4;
  bCtx.lineWidth = 2.4;
  for (let a = 0; a < 10; a++) {
    const startX = ((a * 109) % (size - 120)) + 60;
    const bend = (a % 2 === 0 ? 1 : -1) * (35 + (a % 3) * 18);
    cCtx.strokeStyle = 'rgba(186, 212, 240, 0.16)';
    cCtx.beginPath();
    cCtx.moveTo(startX, 0);
    cCtx.bezierCurveTo(startX + bend, size * 0.33, startX - bend, size * 0.66, startX, size);
    cCtx.stroke();

    bCtx.strokeStyle = 'rgba(98, 98, 98, 0.24)';
    bCtx.beginPath();
    bCtx.moveTo(startX, 0);
    bCtx.bezierCurveTo(startX + bend, size * 0.33, startX - bend, size * 0.66, startX, size);
    bCtx.stroke();
  }

  // Feine Eiskristall-Körnung & Sonnen-Glitzerpunkte
  for (let i = 0; i < 6500; i++) {
    const px = Math.random() * size;
    const py = Math.random() * size;
    const r = 0.5 + Math.random() * 1.4;
    const bright = Math.random() > 0.42;
    cCtx.fillStyle = bright ? 'rgba(255, 255, 255, 0.55)' : 'rgba(188, 214, 242, 0.22)';
    cCtx.beginPath();
    cCtx.arc(px, py, r, 0, Math.PI * 2);
    cCtx.fill();

    bCtx.fillStyle = bright ? 'rgba(185, 185, 185, 0.28)' : 'rgba(92, 92, 92, 0.25)';
    bCtx.beginPath();
    bCtx.arc(px, py, r, 0, Math.PI * 2);
    bCtx.fill();
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  map.userData = { shared: true };

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 8;
  bumpMap.userData = { shared: true };

  // Echte RGB-Tangent-Space-Normal-Map aus dem Höhenfeld berechnen (Sobel-Filter, nahtlos gekachelt)
  // -> deutlich plastischere Pistenrillen, Windverwehungen & Pulverschnee-Körnung als reines Bump-Mapping!
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d')!;
  const srcData = bCtx.getImageData(0, 0, size, size).data;
  const nImg = nCtx.createImageData(size, size);
  const dstData = nImg.data;
  const mask = size - 1;
  const strength = 2.15;

  const hAt = (x: number, y: number): number =>
    srcData[((y & mask) * size + (x & mask)) * 4] / 255;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = hAt(x - 1, y - 1);
      const t = hAt(x, y - 1);
      const tr = hAt(x + 1, y - 1);
      const l = hAt(x - 1, y);
      const r = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b = hAt(x, y + 1);
      const br = hAt(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const invLen = 1 / Math.hypot(dX, dY, 1);

      const nx = -dX * invLen;
      const ny = dY * invLen;
      const nz = invLen;

      const idx = (y * size + x) * 4;
      dstData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dstData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dstData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dstData[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const normalMap = new THREE.CanvasTexture(normalCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.anisotropy = 8;
  normalMap.userData = { shared: true };

  cachedSnow = { map, bumpMap, normalMap };
  return cachedSnow;
}

export function getWoodTexture(): THREE.CanvasTexture {
  if (cachedWood) return cachedWood;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#7c4a2d';
  ctx.fillRect(0, 0, size, size);

  const plankCount = 6;
  const plankH = size / plankCount;
  for (let p = 0; p < plankCount; p++) {
    const y = p * plankH;
    const tone = p % 2 === 0 ? '#855233' : '#734427';
    ctx.fillStyle = tone;
    ctx.fillRect(0, y + 2, size, plankH - 4);

    ctx.strokeStyle = 'rgba(54, 28, 12, 0.35)';
    ctx.lineWidth = 1.5;
    for (let g = 0; g < 5; g++) {
      ctx.beginPath();
      const gy = y + 8 + g * ((plankH - 14) / 4);
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(size * 0.33, gy + 3, size * 0.66, gy - 3, size, gy);
      ctx.stroke();
    }

    ctx.fillStyle = '#3f2210';
    ctx.fillRect(0, y, size, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData = { shared: true };
  cachedWood = tex;
  return tex;
}

export function getCandyCaneTexture(): THREE.CanvasTexture {
  if (cachedCandy) return cachedCandy;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#ef4444';
  for (let i = -size; i < size * 2; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 16, 0);
    ctx.lineTo(i + 16 + size, size);
    ctx.lineTo(i + size, size);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { shared: true };
  cachedCandy = tex;
  return tex;
}

export function getSoftGlowTexture(): THREE.CanvasTexture {
  if (cachedGlow) return cachedGlow;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 250, 232, 1)');
  grad.addColorStop(0.28, 'rgba(255, 238, 195, 0.72)');
  grad.addColorStop(0.65, 'rgba(255, 224, 150, 0.18)');
  grad.addColorStop(1, 'rgba(255, 220, 140, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.userData = { shared: true };
  cachedGlow = tex;
  return tex;
}

/** Weiche, wolkige Pulverschnee-Partikel-Textur für realistischen Kanten-Spray (keine Pixel-Quadrate!). */
export function getSnowSpraySpriteTexture(): THREE.CanvasTexture {
  if (cachedSpraySprite) return cachedSpraySprite;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;

  const main = ctx.createRadialGradient(cx, cy, 2, cx, cy, size * 0.48);
  main.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
  main.addColorStop(0.35, 'rgba(244, 250, 255, 0.72)');
  main.addColorStop(0.7, 'rgba(222, 238, 255, 0.26)');
  main.addColorStop(1, 'rgba(220, 238, 255, 0)');
  ctx.fillStyle = main;
  ctx.fillRect(0, 0, size, size);

  // Leichte Wolken-Flocken um die Mitte für organischen Powder-Nebel
  const puffs: [number, number, number][] = [
    [-14, -8, 24],
    [15, -6, 22],
    [-8, 13, 22],
    [11, 12, 20],
  ];
  for (const [ox, oy, r] of puffs) {
    const g = ctx.createRadialGradient(cx + ox, cy + oy, 1, cx + ox, cy + oy, r);
    g.addColorStop(0, 'rgba(255,255,255,0.38)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx + ox, cy + oy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.userData = { shared: true };
  cachedSpraySprite = tex;
  return tex;
}

/** Halbtransparentes rot-oranges Sicherheits-Fangnetz (Rautenmaschen + Ober-/Unterleine wie auf Screenshot 2). */
export function getSafetyNetTexture(): THREE.CanvasTexture {
  if (cachedSafetyNet) return cachedSafetyNet;
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Leichter farbiger Schleier für Fernwirkung + echte Rauten-Maschen aus der Nähe
  ctx.fillStyle = 'rgba(232, 62, 56, 0.24)';
  ctx.fillRect(0, 6, w, h - 12);

  ctx.strokeStyle = 'rgba(225, 45, 42, 0.78)';
  ctx.lineWidth = 2.1;
  const step = 16;
  for (let x = -h; x < w + h; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 6);
    ctx.lineTo(x + h, h - 6);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x + h, 6);
    ctx.lineTo(x, h - 6);
    ctx.stroke();
  }

  // Kräftiges oberes & unteres Randseil
  ctx.fillStyle = 'rgba(205, 32, 32, 0.94)';
  ctx.fillRect(0, 2, w, 6);
  ctx.fillRect(0, h - 8, w, 6);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.userData = { shared: true };
  cachedSafetyNet = tex;
  return tex;
}

/** Realistisches Riesenslalom-Stoffbanner (Gewebestruktur, Faltenwurf, Stangentaschen wie in Screenshot 1). */
export function getGateBannerTexture(colorType: 'red' | 'blue'): THREE.CanvasTexture {
  const cached = cachedGateBanners.get(colorType);
  if (cached) return cached;

  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const mainHex = colorType === 'blue' ? '#1d56d8' : '#dc2626';
  const darkHex = colorType === 'blue' ? '#133899' : '#991b1b';
  const brightHex = colorType === 'blue' ? '#3b82f6' : '#f87171';

  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, darkHex);
  bg.addColorStop(0.35, mainHex);
  bg.addColorStop(0.68, brightHex);
  bg.addColorStop(1, darkHex);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Sanfte vertikale Tuch-Falten
  for (let i = 0; i < 9; i++) {
    const fx = (i / 8) * w;
    const fg = ctx.createLinearGradient(fx - 26, 0, fx + 26, 0);
    fg.addColorStop(0, 'rgba(0,0,0,0)');
    fg.addColorStop(0.5, i % 2 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(0,10,35,0.18)');
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fg;
    ctx.fillRect(fx - 26, 0, 52, h);
  }

  // Feines Ripstop-Nylon-Gitter
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  for (let x = 0; x < w; x += 12) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += 12) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Verstärkte Stangentaschen links & rechts + dezente Saumnaht
  ctx.fillStyle = 'rgba(10, 20, 45, 0.25)';
  ctx.fillRect(0, 0, 24, h);
  ctx.fillRect(w - 24, 0, 24, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(26, 12, w - 52, h - 24);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.userData = { shared: true };
  cachedGateBanners.set(colorType, tex);
  return tex;
}

export function createSignTexture(
  title: string,
  subtitle: string,
  bgHex: string,
  fgHex = '#ffffff'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 192);

  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 492, 172);

  ctx.fillStyle = fgHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 62px sans-serif';
  ctx.fillText(title, 256, subtitle ? 76 : 96);

  if (subtitle) {
    ctx.font = '700 32px sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillText(subtitle, 256, 134);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ───────────────────────── Realistische Stoff- & Outfit-Muster für Skifahrer ─────────────────────────

export function getPantsFabricTexture(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  if (cachedPantsWeave) return cachedPantsWeave;
  const size = 256;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const c = cCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const b = bCanvas.getContext('2d')!;

  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, size, size);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, size, size);

  // Feine Twill-/Denim-Diagonalfasern
  c.strokeStyle = 'rgba(25, 35, 55, 0.065)';
  b.strokeStyle = 'rgba(100, 100, 100, 0.32)';
  c.lineWidth = 1.2;
  b.lineWidth = 1.2;
  for (let d = -size; d < size * 2; d += 5) {
    c.beginPath();
    c.moveTo(d, 0);
    c.lineTo(d + size, size);
    c.stroke();
    b.beginPath();
    b.moveTo(d, 0);
    b.lineTo(d + size, size);
    b.stroke();
  }

  // Natürliche Bewegungsfalten an Kniekehle & Hüfte (wie die hellblaue Hose auf Screenshot 1)
  for (let f = 0; f < 7; f++) {
    const fy = 36 + f * 28;
    const fg = c.createLinearGradient(0, fy - 7, 0, fy + 7);
    fg.addColorStop(0, 'rgba(255,255,255,0)');
    fg.addColorStop(0.45, 'rgba(20,30,50,0.11)');
    fg.addColorStop(0.7, 'rgba(255,255,255,0.10)');
    fg.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = fg;
    c.fillRect(0, fy - 7, size, 14);

    const bg = b.createLinearGradient(0, fy - 7, 0, fy + 7);
    bg.addColorStop(0, 'rgba(128,128,128,0)');
    bg.addColorStop(0.45, 'rgba(78,78,78,0.45)');
    bg.addColorStop(0.75, 'rgba(175,175,175,0.4)');
    bg.addColorStop(1, 'rgba(128,128,128,0)');
    b.fillStyle = bg;
    b.fillRect(0, fy - 7, size, 14);
  }

  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.userData = { shared: true };

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  bumpMap.anisotropy = 4;
  bumpMap.userData = { shared: true };

  cachedPantsWeave = { map, bumpMap };
  return cachedPantsWeave;
}

/**
 * Erzeugt hochauflösende Farb- & Bump-Texturen für die Jacken / Einteiler:
 * - 'polka-snow': Roter/farbiger Schneeanzug mit weißen Tupfen & Schneeflocken (Screenshot 2!)
 * - 'knit-sweater': Gestrickter Creme-/Wollpullover mit Rippenmuster & Faltenwurf (Screenshot 1!)
 * - 'nordic-sweater': Alpen-Strickpullover mit Norweger-Schneestern-Bordüre
 * - 'quilted-down': Gesteppte Daunen-Skijacke mit plastischen Kammern
 * - 'retro-chevron': Sportliche Freeride-Jacke mit Kontrast-Paspeln
 * - 'onesie-plush': Flauschiger Pistengaudi-Plüsch-Onesie mit Stoffstruktur
 */
export function getOutfitPatternTextures(
  pattern: OutfitPattern,
  baseHex: string,
  accentHex: string
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const key = `${pattern}:${baseHex}:${accentHex}`;
  const hit = cachedOutfitMaps.get(key);
  if (hit) return hit;

  const size = 512;
  const cCanvas = document.createElement('canvas');
  cCanvas.width = size;
  cCanvas.height = size;
  const c = cCanvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = size;
  bCanvas.height = size;
  const b = bCanvas.getContext('2d')!;

  c.fillStyle = baseHex;
  c.fillRect(0, 0, size, size);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, size, size);

  if (pattern === 'polka-snow') {
    // Leichte horizontale Thermo-Steppung + weiße Punkte/Schneeflocken wie im 2. Screenshot
    for (let row = 0; row < 8; row++) {
      const y0 = (row / 8) * size;
      const bh = size / 8;
      const g = c.createLinearGradient(0, y0, 0, y0 + bh);
      g.addColorStop(0, 'rgba(0,0,0,0.18)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.05)');
      g.addColorStop(1, 'rgba(0,0,0,0.20)');
      c.fillStyle = g;
      c.fillRect(0, y0, size, bh);

      const bg = b.createLinearGradient(0, y0, 0, y0 + bh);
      bg.addColorStop(0, '#5d5d5d');
      bg.addColorStop(0.5, '#a8a8a8');
      bg.addColorStop(1, '#585858');
      b.fillStyle = bg;
      b.fillRect(0, y0, size, bh);
    }

    // Versetztes Tupfen- & Schneeflocken-Muster (gut sichtbar auf Rücken, Armen & Beinen!)
    c.fillStyle = accentHex;
    const cols = 7;
    const rows = 7;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const jx = ((r * 17 + col * 31) % 14) - 7;
        const jy = ((r * 29 + col * 13) % 14) - 7;
        const px = ((col + (r % 2) * 0.5) / cols) * size + jx;
        const py = ((r + 0.5) / rows) * size + jy;
        const rad = 11 + ((r + col) % 3) * 3.5;

        c.globalAlpha = 0.92;
        c.beginPath();
        c.arc((px + size) % size, (py + size) % size, rad, 0, Math.PI * 2);
        c.fill();

        // Kleine Sternflocke dazwischen
        if ((r + col) % 2 === 0) {
          const sx = (px + size / (cols * 2)) % size;
          const sy = (py + size / (rows * 2)) % size;
          c.globalAlpha = 0.65;
          c.beginPath();
          c.arc(sx, sy, 5, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
    c.globalAlpha = 1;
  } else if (pattern === 'knit-sweater') {
    // Gestrickter Woll-/Fleece-Pullover wie im 1. Screenshot (Zopfmuster + weiche Rücken-Falten)
    for (let x = 0; x < size; x += 8) {
      const rib = Math.sin((x / 8) * Math.PI);
      c.fillStyle = rib > 0 ? 'rgba(255,255,255,0.09)' : 'rgba(30,40,60,0.08)';
      c.fillRect(x, 0, 4, size);

      const bv = Math.round(128 + rib * 28);
      b.fillStyle = `rgb(${bv},${bv},${bv})`;
      b.fillRect(x, 0, 4, size);
    }
    // Feine Strickmaschen horizontal
    for (let y = 0; y < size; y += 6) {
      b.fillStyle = y % 12 === 0 ? 'rgba(165,165,165,0.35)' : 'rgba(95,95,95,0.35)';
      b.fillRect(0, y, size, 2);
    }
    // Natürliche weiche Pullover-Falten über Hüfte & Schulterblatt
    for (let f = 0; f < 5; f++) {
      const fy = 85 + f * 78;
      const fg = c.createLinearGradient(0, fy - 18, 0, fy + 18);
      fg.addColorStop(0, 'rgba(0,0,0,0)');
      fg.addColorStop(0.45, 'rgba(35,48,70,0.12)');
      fg.addColorStop(0.75, 'rgba(255,255,255,0.14)');
      fg.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = fg;
      c.fillRect(0, fy - 18, size, 36);
    }
  } else if (pattern === 'nordic-sweater') {
    // Strickstruktur + klassische Alpen-/Norweger-Bordüre im Brust-/Schulterbereich
    for (let x = 0; x < size; x += 6) {
      b.fillStyle = x % 12 === 0 ? '#969696' : '#6e6e6e';
      b.fillRect(x, 0, 3, size);
    }
    // Brust-Bordüre (oben/Mitte in Lathe-UV)
    const bandY = size * 0.24;
    const bandH = size * 0.22;
    c.fillStyle = 'rgba(0,0,0,0.16)';
    c.fillRect(0, bandY - 8, size, bandH + 16);
    c.fillStyle = accentHex;
    c.fillRect(0, bandY, size, 7);
    c.fillRect(0, bandY + bandH - 7, size, 7);

    // Geometrische Schneekristall-Rauten entlang der Bordüre
    const motifs = 10;
    const stepX = size / motifs;
    const cy = bandY + bandH * 0.5;
    for (let m = 0; m < motifs; m++) {
      const cx = (m + 0.5) * stepX;
      c.beginPath();
      c.moveTo(cx, cy - 22);
      c.lineTo(cx + 16, cy);
      c.lineTo(cx, cy + 22);
      c.lineTo(cx - 16, cy);
      c.closePath();
      c.fill();

      c.fillStyle = baseHex;
      c.beginPath();
      c.arc(cx, cy, 5.5, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = accentHex;
    }
  } else if (pattern === 'retro-chevron') {
    // Sportliche Alpin-Jacke mit V-Chevron-Kontrastfeld und Nahtlinien
    c.fillStyle = accentHex;
    c.beginPath();
    c.moveTo(0, size * 0.24);
    c.lineTo(size * 0.5, size * 0.42);
    c.lineTo(size, size * 0.24);
    c.lineTo(size, size * 0.34);
    c.lineTo(size * 0.5, size * 0.52);
    c.lineTo(0, size * 0.34);
    c.closePath();
    c.fill();

    c.fillStyle = 'rgba(255,255,255,0.85)';
    c.fillRect(0, size * 0.22, size, 5);
  } else if (pattern === 'onesie-plush') {
    // Weiches Plüsch-/Fleece-Fell für Kostüm-Skianzüge
    for (let i = 0; i < 9000; i++) {
      const px = Math.random() * size;
      const py = Math.random() * size;
      const light = Math.random() > 0.48;
      c.fillStyle = light ? 'rgba(255,255,255,0.11)' : 'rgba(0,0,0,0.09)';
      c.fillRect(px, py, 2, 4);
      b.fillStyle = light ? '#9e9e9e' : '#666666';
      b.fillRect(px, py, 2, 4);
    }
  } else {
    // 'quilted-down': Klassische gesteppte Daunen-Skijacke
    const baffles = 8;
    const bh = size / baffles;
    for (let i = 0; i < baffles; i++) {
      const y0 = i * bh;
      const grad = c.createLinearGradient(0, y0, 0, y0 + bh);
      grad.addColorStop(0, 'rgba(15, 23, 42, 0.28)');
      grad.addColorStop(0.18, 'rgba(15, 23, 42, 0.05)');
      grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.08)');
      grad.addColorStop(0.82, 'rgba(15, 23, 42, 0.06)');
      grad.addColorStop(1, 'rgba(15, 23, 42, 0.32)');
      c.fillStyle = grad;
      c.fillRect(0, y0, size, bh);
      c.fillStyle = 'rgba(10, 15, 30, 0.34)';
      c.fillRect(0, y0, size, 2);

      const bGrad = b.createLinearGradient(0, y0, 0, y0 + bh);
      bGrad.addColorStop(0, '#4c4c4c');
      bGrad.addColorStop(0.22, '#9a9a9a');
      bGrad.addColorStop(0.5, '#c2c2c2');
      bGrad.addColorStop(0.78, '#9a9a9a');
      bGrad.addColorStop(1, '#484848');
      b.fillStyle = bGrad;
      b.fillRect(0, y0, size, bh);
    }
  }

  // Feines Textil-Mikrokorn auf allen Jacken
  for (let i = 0; i < 3200; i++) {
    c.fillStyle = Math.random() > 0.5 ? 'rgba(0,0,0,0.03)' : 'rgba(255,255,255,0.04)';
    c.fillRect(Math.random() * size, Math.random() * size, 1.5, 1.5);
  }

  const map = new THREE.CanvasTexture(cCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  map.userData = { shared: true };

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 8;
  bumpMap.userData = { shared: true };

  const res = { map, bumpMap };
  cachedOutfitMaps.set(key, res);
  return res;
}

/** Rückwärtskompatibler Helper */
export function getFabricTextures(): { quilt: THREE.CanvasTexture; weave: THREE.CanvasTexture } {
  const q = getOutfitPatternTextures('quilted-down', '#ffffff', '#e2e8f0');
  const p = getPantsFabricTexture();
  return { quilt: q.bumpMap, weave: p.map };
}

/** Leuchtende Slalom-Ideallinie mit Fahrtrichtungs-Chevrons auf dem Schnee. */
export function getIdealLineTexture(): THREE.CanvasTexture {
  if (cachedIdealLine) return cachedIdealLine;

  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, w, h);

  // Sanfter türkis-grüner Korridor-Schimmer mit weichen Rändern im Schnee
  const bgGrad = ctx.createLinearGradient(0, 0, w, 0);
  bgGrad.addColorStop(0.0, 'rgba(16, 185, 129, 0)');
  bgGrad.addColorStop(0.18, 'rgba(6, 182, 212, 0.34)');
  bgGrad.addColorStop(0.5, 'rgba(16, 185, 129, 0.58)');
  bgGrad.addColorStop(0.82, 'rgba(6, 182, 212, 0.34)');
  bgGrad.addColorStop(1.0, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Gestrichelte Kernspur + Richtungs-Pfeile (Chevrons) talwärts
  ctx.fillStyle = 'rgba(236, 253, 245, 0.88)';
  ctx.fillRect(w * 0.43, 18, w * 0.14, 88);
  ctx.fillRect(w * 0.43, 146, w * 0.14, 88);

  ctx.strokeStyle = 'rgba(254, 240, 138, 0.92)';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const cy of [74, 202]) {
    ctx.beginPath();
    ctx.moveTo(w * 0.25, cy - 22);
    ctx.lineTo(w * 0.5, cy + 12);
    ctx.lineTo(w * 0.75, cy - 22);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.userData = { shared: true };
  cachedIdealLine = tex;
  return tex;
}

/** Startnummer-Leibchen (wird pro Figur erzeugt und beim Aufräumen freigegeben). */
export function createBibNumberTexture(num: number, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 140;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 160, 140);
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 160, 22);
  ctx.fillRect(0, 118, 160, 22);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 15px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SKI OR RYE', 80, 12);
  ctx.fillStyle = '#0f172a';
  ctx.font = '900 78px sans-serif';
  ctx.fillText(String(num), 80, 72);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
