import * as THREE from 'three';
import type { GraphicsQuality } from '../types/game';
import { getSnowSpraySpriteTexture } from './ProceduralTextures';

interface SprayParticle {
  active: boolean;
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
  isPowder: boolean;
}

export class ParticleSystem {
  public readonly group = new THREE.Group();

  // 1) Weicher Schneefall rund um die Kamera (keine eckigen Pixel-Punkte mehr!)
  private snowPoints: THREE.Points;
  private snowPositions: Float32Array;
  private snowVelocities: Float32Array;
  private readonly snowCount = 680;
  private snowBox = { width: 68, height: 34, depth: 72 };
  private snowfallIntensity = 0.4;
  private snowfallSpeed = 3.6;
  private quality: GraphicsQuality = 'high';

  // 2) Voluminöser Carving-Pulverschnee-Spray & Feuerwerk
  private sprayPoints: THREE.Points;
  private sprayPositions: Float32Array;
  private sprayColors: Float32Array;
  private sprayPool: SprayParticle[] = [];
  private readonly sprayCount = 720;
  private sprayCursor = 0;

  constructor() {
    const softSprite = getSnowSpraySpriteTexture();

    // Schneefall
    this.snowPositions = new Float32Array(this.snowCount * 3);
    this.snowVelocities = new Float32Array(this.snowCount * 3);

    for (let i = 0; i < this.snowCount; i++) {
      this.snowPositions[i * 3] = (Math.random() - 0.5) * this.snowBox.width;
      this.snowPositions[i * 3 + 1] = (Math.random() - 0.5) * this.snowBox.height;
      this.snowPositions[i * 3 + 2] = (Math.random() - 0.5) * this.snowBox.depth;

      this.snowVelocities[i * 3] = (Math.random() - 0.5) * 1.3;
      this.snowVelocities[i * 3 + 1] = -(0.7 + Math.random() * 0.6);
      this.snowVelocities[i * 3 + 2] = (Math.random() - 0.5) * 1.1;
    }

    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPositions, 3));
    const snowMat = new THREE.PointsMaterial({
      color: 0xffffff,
      map: softSprite,
      size: 0.3,
      transparent: true,
      opacity: 0.78,
      alphaTest: 0.01,
      depthWrite: false,
    });
    this.snowPoints = new THREE.Points(snowGeo, snowMat);
    this.snowPoints.frustumCulled = false;
    this.group.add(this.snowPoints);

    // Spray / Feuerwerk mit weicher Wolken-Textur
    this.sprayPositions = new Float32Array(this.sprayCount * 3);
    this.sprayColors = new Float32Array(this.sprayCount * 3);
    for (let i = 0; i < this.sprayCount; i++) {
      this.sprayPositions[i * 3 + 1] = -9999;
      this.sprayColors[i * 3] = 1;
      this.sprayColors[i * 3 + 1] = 1;
      this.sprayColors[i * 3 + 2] = 1;
      this.sprayPool.push({
        active: false,
        life: 0,
        maxLife: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        isPowder: true,
      });
    }

    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute('position', new THREE.BufferAttribute(this.sprayPositions, 3));
    sprayGeo.setAttribute('color', new THREE.BufferAttribute(this.sprayColors, 3));
    const sprayMat = new THREE.PointsMaterial({
      size: 0.62,
      map: softSprite,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      alphaTest: 0.01,
      depthWrite: false,
    });
    this.sprayPoints = new THREE.Points(sprayGeo, sprayMat);
    this.sprayPoints.frustumCulled = false;
    this.group.add(this.sprayPoints);
  }

  public setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const sprayMat = this.sprayPoints.material as THREE.PointsMaterial;
    sprayMat.size = quality === 'ultra' ? 0.68 : 0.6;
  }

  public setAtmosphere(intensity: number, speed: number): void {
    this.snowfallIntensity = THREE.MathUtils.clamp(intensity, 0.08, 1.2);
    this.snowfallSpeed = speed;
    const mat = this.snowPoints.material as THREE.PointsMaterial;
    mat.opacity = 0.32 + this.snowfallIntensity * 0.5;
    mat.size = 0.24 + this.snowfallIntensity * 0.1;
  }

  /**
   * Erzeugt realistischen Pulverschnee-Staubeffekt an beiden Skikanten & Skienden (wie in Screenshot 1).
   */
  public emitSnowSpray(
    origin: THREE.Vector3,
    lateralDir: number,
    count: number,
    speedScale = 1.0,
    yaw = 0
  ): void {
    const mult = this.quality === 'ultra' ? 1.55 : 1.0;
    const finalCount = Math.max(1, Math.round(count * mult));
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    for (let i = 0; i < finalCount; i++) {
      const idx = this.sprayCursor;
      this.sprayCursor = (this.sprayCursor + 1) % this.sprayCount;
      const p = this.sprayPool[idx];
      p.active = true;
      p.isPowder = true;
      p.life = 0;
      p.maxLife = 0.38 + Math.random() * 0.36;

      // 70 % am stärker belasteten Außenski, 30 % am Innenski
      const useOuter = Math.random() < 0.72;
      const skiSide = lateralDir === 0 ? (i % 2 === 0 ? -1 : 1) : useOuter ? -Math.sign(lateralDir) : Math.sign(lateralDir);
      const skiLat = skiSide * 0.19;
      const alongSki = -0.15 + Math.random() * 0.95; // entlang der Kante bis zum Skiende (+Z)

      const wx = origin.x + cosY * skiLat + sinY * alongSki + (Math.random() - 0.5) * 0.12;
      const wz = origin.z - sinY * skiLat + cosY * alongSki + (Math.random() - 0.5) * 0.12;

      const spraySide = lateralDir === 0 ? skiSide : -Math.sign(lateralDir);
      p.vx = (spraySide * (1.8 + Math.random() * 3.8) + (Math.random() - 0.5) * 1.4) * speedScale;
      p.vy = (0.95 + Math.random() * 2.15) * speedScale;
      p.vz = (1.8 + Math.random() * 3.4) * speedScale;

      this.sprayPositions[idx * 3] = wx;
      this.sprayPositions[idx * 3 + 1] = origin.y + 0.06 + Math.random() * 0.08;
      this.sprayPositions[idx * 3 + 2] = wz;

      // Helles Schneeweiß mit minimalem Eisblau-Schimmer
      const shade = 0.93 + Math.random() * 0.07;
      this.sprayColors[idx * 3] = shade * 0.96;
      this.sprayColors[idx * 3 + 1] = shade * 0.99;
      this.sprayColors[idx * 3 + 2] = 1.0;
    }
  }

  public emitFireworkBurst(origin: THREE.Vector3, colorHex: string, count = 44): void {
    const col = new THREE.Color(colorHex);
    for (let i = 0; i < count; i++) {
      const idx = this.sprayCursor;
      this.sprayCursor = (this.sprayCursor + 1) % this.sprayCount;
      const p = this.sprayPool[idx];
      p.active = true;
      p.isPowder = false;
      p.life = 0;
      p.maxLife = 0.75 + Math.random() * 0.65;

      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = 4.5 + Math.random() * 8.0;

      p.vx = Math.sin(phi) * Math.cos(theta) * spd;
      p.vy = Math.abs(Math.cos(phi)) * spd + 3.0;
      p.vz = Math.sin(phi) * Math.sin(theta) * spd;

      this.sprayPositions[idx * 3] = origin.x;
      this.sprayPositions[idx * 3 + 1] = origin.y;
      this.sprayPositions[idx * 3 + 2] = origin.z;

      this.sprayColors[idx * 3] = col.r;
      this.sprayColors[idx * 3 + 1] = col.g;
      this.sprayColors[idx * 3 + 2] = col.b;
    }
  }

  public update(dt: number, cameraPos: THREE.Vector3, timeSec: number): void {
    const safeDt = Math.min(dt, 0.05);
    const qualityRatio = this.quality === 'ultra' ? 1.0 : 0.72;

    // 1) Schneefall relativ zur Kamera aktualisieren
    const activeSnow = Math.floor(this.snowCount * Math.min(1, this.snowfallIntensity) * qualityRatio);
    const hw = this.snowBox.width * 0.5;
    const hh = this.snowBox.height * 0.5;
    const hd = this.snowBox.depth * 0.5;

    for (let i = 0; i < this.snowCount; i++) {
      const i3 = i * 3;
      if (i >= activeSnow) {
        this.snowPositions[i3 + 1] = cameraPos.y - 999;
        continue;
      }

      let x = this.snowPositions[i3] + (this.snowVelocities[i3] + Math.sin(timeSec + i) * 0.6) * safeDt;
      let y = this.snowPositions[i3 + 1] + this.snowVelocities[i3 + 1] * this.snowfallSpeed * safeDt;
      let z = this.snowPositions[i3 + 2] + this.snowVelocities[i3 + 2] * safeDt;

      if (x < cameraPos.x - hw) x += this.snowBox.width;
      else if (x > cameraPos.x + hw) x -= this.snowBox.width;

      if (y < cameraPos.y - hh) y += this.snowBox.height;
      else if (y > cameraPos.y + hh) y -= this.snowBox.height;

      if (z < cameraPos.z - hd) z += this.snowBox.depth;
      else if (z > cameraPos.z + hd) z -= this.snowBox.depth;

      this.snowPositions[i3] = x;
      this.snowPositions[i3 + 1] = y;
      this.snowPositions[i3 + 2] = z;
    }
    this.snowPoints.geometry.attributes.position.needsUpdate = true;

    // 2) Spray & Feuerwerk mit Luftwiderstand für weiche Pulverschnee-Wolken
    const drag = Math.exp(-2.8 * safeDt);
    for (let i = 0; i < this.sprayCount; i++) {
      const p = this.sprayPool[i];
      const i3 = i * 3;
      if (!p.active) continue;

      p.life += safeDt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.sprayPositions[i3 + 1] = -9999;
        continue;
      }

      if (p.isPowder) {
        p.vx *= drag;
        p.vz *= drag;
        p.vy -= 5.8 * safeDt;
      } else {
        p.vy -= 9.5 * safeDt;
      }

      this.sprayPositions[i3] += p.vx * safeDt;
      this.sprayPositions[i3 + 1] += p.vy * safeDt;
      this.sprayPositions[i3 + 2] += p.vz * safeDt;
    }
    this.sprayPoints.geometry.attributes.position.needsUpdate = true;
    this.sprayPoints.geometry.attributes.color.needsUpdate = true;
  }

  public clearSpray(): void {
    for (let i = 0; i < this.sprayCount; i++) {
      this.sprayPool[i].active = false;
      this.sprayPositions[i * 3 + 1] = -9999;
    }
    this.sprayPoints.geometry.attributes.position.needsUpdate = true;
  }
}
