import * as THREE from 'three';
import type { SlopeDef } from '../types/game';

export interface SlalomGate {
  id: number;
  dist: number;
  lateralOffset: number;
  side: -1 | 1;
  worldX: number;
  worldZ: number;
  worldY: number;
  width: number;
  colorType: 'red' | 'blue';
  passed: boolean;
  missed: boolean;
}

export interface Obstacle {
  id: number;
  kind: 'tree' | 'snowman' | 'boulder';
  dist: number;
  lateralOffset: number;
  worldX: number;
  worldZ: number;
  worldY: number;
  radius: number;
  scale: number;
  hit: boolean;
}

export interface JumpRamp {
  id: number;
  dist: number;
  lateralOffset: number;
  worldX: number;
  worldZ: number;
  worldY: number;
  width: number;
  length: number;
}

export interface IcePatch {
  id: number;
  dist: number;
  lateralOffset: number;
  worldX: number;
  worldZ: number;
  worldY: number;
  radiusX: number;
  radiusZ: number;
}

export interface CliffZone {
  id: number;
  distStart: number;
  distEnd: number;
  side: -1 | 1;
  dropDepth: number;
  severity: number;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class TerrainMath {
  public readonly slope: SlopeDef;
  private readonly phase1: number;
  private readonly phase2: number;
  private readonly phase3: number;
  public readonly cliffZones: CliffZone[] = [];
  public readonly gates: SlalomGate[] = [];
  public readonly obstacles: Obstacle[] = [];
  public readonly ramps: JumpRamp[] = [];
  public readonly icePatches: IcePatch[] = [];
  private idealKnots: { d: number; lat: number; slope: number }[] = [];

  constructor(slope: SlopeDef) {
    this.slope = slope;
    const rng = mulberry32(hashString(slope.id));
    this.phase1 = rng() * Math.PI * 2;
    this.phase2 = rng() * Math.PI * 2;
    this.phase3 = rng() * Math.PI * 2;

    this.generateCliffZones(rng);
    this.generateFeatures(rng);
  }

  private generateCliffZones(rng: () => number): void {
    const len = this.slope.length;
    const minDist = 105;
    const maxDist = len - 105;
    if (maxDist <= minDist) return;

    const targetCount = this.slope.difficulty === 1 ? 2 : this.slope.difficulty <= 3 ? 3 : 4;
    const candidates: { dist: number; absCurv: number; curv: number; side: -1 | 1 }[] = [];

    for (let d = minDist; d <= maxDist; d += 8) {
      const curv = this.getCenterX(d + 12) - 2 * this.getCenterX(d) + this.getCenterX(d - 12);
      const side: -1 | 1 = curv >= 0 ? -1 : 1;
      candidates.push({ dist: d, absCurv: Math.abs(curv), curv, side });
    }

    candidates.sort((a, b) => b.absCurv - a.absCurv);

    const chosen: { dist: number; curv: number; side: -1 | 1 }[] = [];
    for (const c of candidates) {
      if (chosen.length >= targetCount) break;
      if (chosen.every((p) => Math.abs(p.dist - c.dist) >= 120)) {
        chosen.push({ dist: c.dist, curv: c.curv, side: c.side });
      }
    }

    if (chosen.length < targetCount) {
      const fbMin = 130;
      const fbMax = len - 130;
      const step = (fbMax - fbMin) / (targetCount + 1);
      for (let i = 0; i < targetCount && chosen.length < targetCount; i++) {
        const d = fbMin + step * (i + 1) + (rng() - 0.5) * 14;
        if (chosen.some((p) => Math.abs(p.dist - d) < 95)) continue;
        const curv = this.getCenterX(d + 12) - 2 * this.getCenterX(d) + this.getCenterX(d - 12);
        const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
        chosen.push({ dist: d, curv, side });
      }
    }

    const [halfMin, halfMax] =
      this.slope.difficulty === 1 ? [34, 38] : this.slope.difficulty <= 3 ? [40, 44] : [44, 50];

    chosen.forEach((c, idx) => {
      const halfSpan = halfMin + rng() * (halfMax - halfMin);
      const distStart = THREE.MathUtils.clamp(c.dist - halfSpan, 85, len - 130);
      const distEnd = THREE.MathUtils.clamp(c.dist + halfSpan, distStart + 45, len - 80);
      this.cliffZones.push({
        id: idx,
        distStart,
        distEnd,
        side: c.side,
        dropDepth: 13 + this.slope.difficulty * 2.2,
        severity: THREE.MathUtils.clamp(Math.abs(c.curv) / 2.2, 0.35, 1.0),
      });
    });

    this.cliffZones.sort((a, b) => a.distStart - b.distStart);
  }

  public getCurveCurvature(dist: number): number {
    return (this.getCenterX(dist + 8) - 2 * this.getCenterX(dist) + this.getCenterX(dist - 8)) / 64;
  }

  public getCliffStrength(dist: number, side: -1 | 1): number {
    let best = 0;
    for (const z of this.cliffZones) {
      if (z.side !== side) continue;
      if (dist < z.distStart || dist > z.distEnd) continue;
      const fadeIn = THREE.MathUtils.smoothstep(dist, z.distStart, z.distStart + 14);
      const fadeOut = 1 - THREE.MathUtils.smoothstep(dist, z.distEnd - 14, z.distEnd);
      const s = fadeIn * fadeOut;
      if (s > best) best = s;
    }
    return best;
  }

  public getActiveCliffZone(dist: number, side: -1 | 1): CliffZone | null {
    for (const z of this.cliffZones) {
      if (z.side !== side) continue;
      if (dist < z.distStart || dist > z.distEnd) continue;
      const fadeIn = THREE.MathUtils.smoothstep(dist, z.distStart, z.distStart + 14);
      const fadeOut = 1 - THREE.MathUtils.smoothstep(dist, z.distEnd - 14, z.distEnd);
      if (fadeIn * fadeOut > 0.25) return z;
    }
    return null;
  }

  private endFade(dist: number): number {
    const startFade = THREE.MathUtils.smoothstep(dist, 25, 95);
    const finishFade = 1 - THREE.MathUtils.smoothstep(dist, this.slope.length - 105, this.slope.length - 30);
    return startFade * finishFade;
  }

  public getCenterX(dist: number): number {
    const clamped = THREE.MathUtils.clamp(dist, -80, this.slope.length + 120);
    const fade = this.endFade(clamped);
    const c = this.slope.curviness;
    const s1 = Math.sin(clamped * 0.0085 + this.phase1) * 32 * c;
    const s2 = Math.sin(clamped * 0.019 + this.phase2) * 14 * c;
    const s3 = Math.cos(clamped * 0.0042 + this.phase3) * 20 * c;
    return (s1 + s2 + s3) * fade;
  }

  public getCenterDerivative(dist: number): number {
    const eps = 1.0;
    return (this.getCenterX(dist + eps) - this.getCenterX(dist - eps)) / (2 * eps);
  }

  public getHalfWidth(dist: number): number {
    const base = this.slope.baseWidth;
    const ripple = Math.sin(dist * 0.024 + this.phase2) * 1.4;
    const startArena = (1 - THREE.MathUtils.smoothstep(dist, 0, 55)) * 4.5;
    const finishArena = THREE.MathUtils.smoothstep(dist, this.slope.length - 75, this.slope.length + 14) * 14.5;
    return Math.max(8.5, base + ripple + startArena + finishArena);
  }

  public getBaseElevation(dist: number): number {
    const d = Math.max(-60, dist);
    // Ab der Zielgeraden sanft in einen flachen Ziel-Stadionplatz (Zuschauer-Arena) auslaufen lassen
    const flatStart = this.slope.length - 10;
    const flatTrans = 22;
    let effD = d;
    if (d > flatStart) {
      const ex = d - flatStart;
      effD = flatStart + flatTrans * (1 - Math.exp(-ex / flatTrans)) * 0.88 + ex * 0.12;
    }
    const mainDrop = -effD * this.slope.grade;
    const roller =
      Math.sin(d * 0.017 + this.phase1) * 2.4 +
      Math.cos(d * 0.036 + this.phase2) * 0.85;
    const fade = THREE.MathUtils.smoothstep(d, 10, 80) *
      (1 - THREE.MathUtils.smoothstep(d, this.slope.length - 48, this.slope.length - 8));
    return mainDrop + roller * fade;
  }

  public getHeightAt(lateralOffset: number, dist: number): number {
    const base = this.getBaseElevation(dist);
    const hw = this.getHalfWidth(dist);
    const absLat = Math.abs(lateralOffset);

    if (absLat <= hw) {
      // Sanfte Schneeschale für angenehmes Carving
      const norm = absLat / hw;
      return base + norm * norm * 0.65;
    }

    // Außerhalb der Piste sanft ansteigende Talflanken & Schneewälle
    const excess = absLat - hw;
    const bank = 0.65 + Math.min(4.5, excess * 0.36);
    const ridgeNoise =
      Math.sin(dist * 0.045 + lateralOffset * 0.09 + this.phase3) *
      Math.min(5.5, excess * 0.14);
    const valleyWall = Math.pow(Math.max(0, excess - 4) * 0.095, 1.55) * 4.2;
    const normalOutside = base + bank + valleyWall + ridgeNoise;

    const side: -1 | 1 = lateralOffset < 0 ? -1 : 1;
    const cliff = this.getCliffStrength(dist, side);
    if (cliff <= 0.001) {
      return normalOutside;
    }

    const zone = this.cliffZones.find((z) => z.side === side && dist >= z.distStart && dist <= z.distEnd);
    const dropDepth = zone ? zone.dropDepth : 16;
    const lip = Math.min(0.45, excess * 0.25);
    const drop = excess <= 1.4 ? 0 : dropDepth * (1 - Math.exp(-(excess - 1.4) * 0.14));
    const cliffY = base + 0.65 + lip - drop;
    return THREE.MathUtils.lerp(normalOutside, cliffY, cliff);
  }

  public getHeightAtWorld(worldX: number, worldZ: number): number {
    const dist = -worldZ;
    const lateral = worldX - this.getCenterX(dist);
    return this.getHeightAt(lateral, dist);
  }

  public getTerrainPoint(lateralOffset: number, dist: number): THREE.Vector3 {
    const x = this.getCenterX(dist) + lateralOffset;
    const z = -dist;
    const y = this.getHeightAt(lateralOffset, dist);
    return new THREE.Vector3(x, y, z);
  }

  public getSlopeNormal(worldX: number, worldZ: number): THREE.Vector3 {
    const eps = 0.65;
    const hL = this.getHeightAtWorld(worldX - eps, worldZ);
    const hR = this.getHeightAtWorld(worldX + eps, worldZ);
    const hF = this.getHeightAtWorld(worldX, worldZ - eps);
    const hB = this.getHeightAtWorld(worldX, worldZ + eps);
    return new THREE.Vector3(hL - hR, 2 * eps, hB - hF).normalize();
  }

  public getForwardGrade(worldX: number, dist: number): number {
    const eps = 0.8;
    const h1 = this.getHeightAtWorld(worldX, -(dist - eps));
    const h2 = this.getHeightAtWorld(worldX, -(dist + eps));
    return (h2 - h1) / (2 * eps);
  }

  public isPointInIce(dist: number, lateralOffset: number): boolean {
    for (const ice of this.icePatches) {
      const dz = (dist - ice.dist) / ice.radiusZ;
      const dx = (lateralOffset - ice.lateralOffset) / ice.radiusX;
      if (dz * dz + dx * dx <= 1.0) {
        return true;
      }
    }
    return false;
  }

  public getIdealLineLateral(dist: number): number {
    const knots = this.idealKnots;
    if (knots.length === 0) return 0;
    if (dist <= knots[0].d) return knots[0].lat;
    const last = knots[knots.length - 1];
    if (dist >= last.d) return last.lat;

    let lo = 0;
    let hi = knots.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (knots[mid].d <= dist) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const k0 = knots[lo];
    const k1 = knots[hi];
    const span = Math.max(0.01, k1.d - k0.d);
    const t = THREE.MathUtils.clamp((dist - k0.d) / span, 0, 1);
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;

    const rawLat = h00 * k0.lat + h10 * span * k0.slope + h01 * k1.lat + h11 * span * k1.slope;
    const safeLimit = Math.max(2.0, this.getHalfWidth(dist) - 1.4);
    return THREE.MathUtils.clamp(rawLat, -safeLimit, safeLimit);
  }

  private buildIdealLineKnots(): void {
    const len = this.slope.length;
    this.idealKnots = [];
    if (this.gates.length === 0) {
      this.idealKnots.push({ d: 0, lat: 0, slope: 0 }, { d: len, lat: 0, slope: 0 });
      return;
    }

    // Ideallinie führt jeweils mit sattem Schwung außen um die Torfahne herum:
    // Rechtes Tor (side = +1) -> rechts um die Außenstange; Linkes Tor (side = -1) -> links um die Außenstange!
    const passLats = this.gates.map((g) => {
      const hw = this.getHalfWidth(g.dist);
      const desiredOut = g.lateralOffset + g.side * (g.width * 0.5 + 1.15);
      return THREE.MathUtils.clamp(desiredOut, -(hw - 2.2), hw - 2.2);
    });

    const firstD = this.gates[0].dist;
    const firstLat = passLats[0];
    this.idealKnots.push({ d: 0, lat: 0, slope: 0 });
    const leadD = Math.max(20, firstD - 54);
    this.idealKnots.push({
      d: leadD,
      lat: firstLat * 0.22,
      slope: (firstLat * 0.78) / Math.max(18, firstD - leadD),
    });

    for (let i = 0; i < this.gates.length; i++) {
      const g = this.gates[i];
      const curLat = passLats[i];
      const nextLat = i + 1 < this.gates.length ? passLats[i + 1] : 0;
      const nextD = i + 1 < this.gates.length ? this.gates[i + 1].dist : len - 16;
      const span = Math.max(14, nextD - g.dist);
      // Sanftes „Hoch-Anfahren“: Scheitelpunkt knapp oberhalb der Torfahne, beim Passieren schon weich zum nächsten Tor ziehend
      const slope = ((nextLat - curLat) / span) * 0.12;
      this.idealKnots.push({ d: g.dist, lat: curLat, slope });
    }

    this.idealKnots.push({ d: len - 22, lat: 0, slope: 0 });
    this.idealKnots.push({ d: len + 12, lat: 0, slope: 0 });
  }

  private generateFeatures(rng: () => number): void {
    const len = this.slope.length;
    const startSafe = 82;
    const endSafe = len - 74;
    const usable = endSafe - startSafe;

    // 1) Torfahnen (~Skifahrer-Breite zwischen 2 Stangen) weit auseinander gesetzt (längs ~110–125 m, quer ±8.5–15.2 m),
    // damit man echte, langgezogene Carving-Bögen über die volle Pistenbreite fahren muss!
    const gateStep = usable / Math.max(1, this.slope.gateCount);
    const gateFlagWidth = 0.98;
    let side: -1 | 1 = rng() > 0.5 ? 1 : -1;
    for (let i = 0; i < this.slope.gateCount; i++) {
      const dist = startSafe + gateStep * (i + 0.45) + (rng() - 0.5) * gateStep * 0.1;
      const hw = this.getHalfWidth(dist);
      const maxSafeGateLat = Math.max(6.8, hw - 6.8);
      const latMag = THREE.MathUtils.clamp(
        hw * (0.48 + rng() * 0.13),
        8.2,
        Math.min(15.2, maxSafeGateLat)
      );
      const lateralOffset = side * latMag;
      const gateSide: -1 | 1 = side;
      side = (side * -1) as -1 | 1;

      const worldX = this.getCenterX(dist) + lateralOffset;
      const worldZ = -dist;
      const worldY = this.getHeightAt(lateralOffset, dist);

      this.gates.push({
        id: i,
        dist,
        lateralOffset,
        side: gateSide,
        worldX,
        worldZ,
        worldY,
        width: gateFlagWidth,
        colorType: i % 2 === 0 ? 'red' : 'blue',
        passed: false,
        missed: false,
      });
    }

    // Ideallinie außen um alle Torfahnen berechnen (bevor Hindernisse platziert werden!)
    this.buildIdealLineKnots();

    // 2) Sprungschanzen vorerst entfernt (this.ramps bleibt leer)
    for (let i = 0; i < this.slope.jumpCount; i++) {
      rng();
      rng();
    }

    // 3) Eisflächen (auf steileren Strecken)
    const iceStep = usable / Math.max(1, this.slope.iceZoneCount + 1);
    for (let i = 0; i < this.slope.iceZoneCount; i++) {
      const dist = startSafe + iceStep * (i + 0.85) + (rng() - 0.5) * 20;
      const hw = this.getHalfWidth(dist);
      const lateralOffset = (rng() - 0.5) * hw * 0.9;
      const worldX = this.getCenterX(dist) + lateralOffset;
      const worldZ = -dist;
      const worldY = this.getHeightAt(lateralOffset, dist);
      this.icePatches.push({
        id: i,
        dist,
        lateralOffset,
        worldX,
        worldZ,
        worldY,
        radiusX: 4.5 + rng() * 2.5,
        radiusZ: 9.0 + rng() * 5.0,
      });
    }

    // 4) Hindernisse (Tannen, Schneemänner, Felsen) — niemals auf der Ideallinie oder im Außenkorridor um ein Tor!
    const isClearOfKeyZones = (dist: number, lat: number, minPad: number): boolean => {
      if (Math.abs(lat - this.getIdealLineLateral(dist)) < 2.6 + minPad) {
        return false;
      }
      for (const g of this.gates) {
        if (Math.abs(dist - g.dist) < 16) {
          // Gesamte breite Außenseite des Tors + Torfahne selbst großzügig von Hindernissen freihalten
          const outerMin = g.side === 1 ? g.lateralOffset - 1.6 - minPad : g.lateralOffset - 10.5 - minPad;
          const outerMax = g.side === 1 ? g.lateralOffset + 10.5 + minPad : g.lateralOffset + 1.6 + minPad;
          if (lat >= outerMin && lat <= outerMax) {
            return false;
          }
        }
      }
      for (const r of this.ramps) {
        if (Math.abs(dist - r.dist) < 22 && Math.abs(lat - r.lateralOffset) < r.width + minPad) {
          return false;
        }
      }
      for (const o of this.obstacles) {
        if (Math.hypot(dist - o.dist, lat - o.lateralOffset) < 6.5) {
          return false;
        }
      }
      return true;
    };

    const spawnObstacleBatch = (kind: Obstacle['kind'], count: number, radius: number) => {
      let placed = 0;
      let attempts = 0;
      while (placed < count && attempts < count * 12) {
        attempts++;
        const dist = startSafe + 10 + rng() * (usable - 25);
        const hw = this.getHalfWidth(dist);
        const lat = (rng() * 2 - 1) * (hw * 0.88);
        if (!isClearOfKeyZones(dist, lat, radius)) continue;

        const worldX = this.getCenterX(dist) + lat;
        const worldZ = -dist;
        const worldY = this.getHeightAt(lat, dist);
        this.obstacles.push({
          id: this.obstacles.length,
          kind,
          dist,
          lateralOffset: lat,
          worldX,
          worldZ,
          worldY,
          radius,
          scale: 0.88 + rng() * 0.34,
          hit: false,
        });
        placed++;
      }
    };

    spawnObstacleBatch('snowman', this.slope.snowmanCount, 1.05);
    spawnObstacleBatch('boulder', this.slope.boulderCount, 1.25);
    spawnObstacleBatch('tree', this.slope.treeObstacles, 1.15);
  }

  public resetDynamicFlags(): void {
    for (const g of this.gates) {
      g.passed = false;
      g.missed = false;
    }
    for (const o of this.obstacles) {
      o.hit = false;
    }
  }
}
