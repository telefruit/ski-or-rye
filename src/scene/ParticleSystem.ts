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
  startSize: number;
  endSize: number;
  baseAlpha: number;
  isPowder: boolean;
}

export class ParticleSystem {
  public readonly group = new THREE.Group();

  // 1) Weicher Schneefall rund um die Kamera
  private snowPoints: THREE.Points;
  private snowPositions: Float32Array;
  private snowVelocities: Float32Array;
  private readonly snowCount = 680;
  private snowBox = { width: 68, height: 34, depth: 72 };
  private snowfallIntensity = 0.4;
  private snowfallSpeed = 3.6;
  private quality: GraphicsQuality = 'high';

  // 2) Voluminöser, aufquellender & sanft verblassender Carving-Pulverschnee-Spray (Rooster-Tail) & Feuerwerk
  private sprayPoints: THREE.Points;
  private sprayPositions: Float32Array;
  private sprayColors: Float32Array;
  private spraySizes: Float32Array;
  private sprayAlphas: Float32Array;
  private sprayPool: SprayParticle[] = [];
  private readonly sprayCount = 1100;
  private sprayCursor = 0;
  private sprayScaleUniform = { value: 420.0 };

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

    // Volumetrischer Spray / Feuerwerk mit individueller Partikelgröße & weichem Alpha-Fadeout
    this.sprayPositions = new Float32Array(this.sprayCount * 3);
    this.sprayColors = new Float32Array(this.sprayCount * 3);
    this.spraySizes = new Float32Array(this.sprayCount);
    this.sprayAlphas = new Float32Array(this.sprayCount);

    for (let i = 0; i < this.sprayCount; i++) {
      this.sprayPositions[i * 3 + 1] = -9999;
      this.sprayColors[i * 3] = 1;
      this.sprayColors[i * 3 + 1] = 1;
      this.sprayColors[i * 3 + 2] = 1;
      this.spraySizes[i] = 0;
      this.sprayAlphas[i] = 0;
      this.sprayPool.push({
        active: false,
        life: 0,
        maxLife: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        startSize: 0.28,
        endSize: 1.35,
        baseAlpha: 0.65,
        isPowder: true,
      });
    }

    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute('position', new THREE.BufferAttribute(this.sprayPositions, 3));
    sprayGeo.setAttribute('color', new THREE.BufferAttribute(this.sprayColors, 3));
    sprayGeo.setAttribute('aSize', new THREE.BufferAttribute(this.spraySizes, 1));
    sprayGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.sprayAlphas, 1));

    this.updateViewportScale();
    const sprayMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: softSprite },
        uViewportScale: this.sprayScaleUniform,
      },
      vertexShader: `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 color;
        uniform float uViewportScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = color;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (uViewportScale / max(0.4, -mvPosition.z)), 1.0, 140.0);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float alpha = tex.a * vAlpha;
          if (alpha < 0.008) discard;
          gl_FragColor = vec4(vColor * tex.rgb, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    this.sprayPoints = new THREE.Points(sprayGeo, sprayMat);
    this.sprayPoints.frustumCulled = false;
    this.group.add(this.sprayPoints);
  }

  private updateViewportScale(): void {
    const h = typeof window !== 'undefined' ? window.innerHeight : 900;
    const pr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    this.sprayScaleUniform.value = h * pr * 0.52;
  }

  public setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    this.updateViewportScale();
  }

  public setAtmosphere(intensity: number, speed: number): void {
    this.snowfallIntensity = THREE.MathUtils.clamp(intensity, 0.08, 1.2);
    this.snowfallSpeed = speed;
    const mat = this.snowPoints.material as THREE.PointsMaterial;
    mat.opacity = 0.32 + this.snowfallIntensity * 0.5;
    mat.size = 0.24 + this.snowfallIntensity * 0.1;
  }

  /**
   * Erzeugt eine dichte, volumetrisch aufquellende Pulverschnee-Fahne (Rooster-Tail)
   * entlang der belasteten Außenkante & Skienden exakt in Fahrtrichtung (wie im Referenz-Video!).
   */
  public emitSnowSpray(
    origin: THREE.Vector3,
    lateralDir: number,
    count: number,
    speedScale = 1.0,
    yaw = 0
  ): void {
    const mult = this.quality === 'ultra' ? 1.55 : 1.05;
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
      p.maxLife = 0.44 + Math.random() * 0.42;
      p.startSize = 0.22 + Math.random() * 0.16;
      p.endSize = (1.05 + Math.random() * 0.65) * Math.min(1.35, 0.78 + speedScale * 0.32);
      p.baseAlpha = 0.52 + Math.random() * 0.22;

      // 76 % am stark belasteten Außenski, 24 % am Innenski
      const useOuter = Math.random() < 0.76;
      const skiSide =
        lateralDir === 0
          ? i % 2 === 0
            ? -1
            : 1
          : useOuter
            ? -Math.sign(lateralDir)
            : Math.sign(lateralDir);
      const skiLat = skiSide * 0.2;
      const alongSki = -0.05 + Math.random() * 0.98; // Schwerpunkt an hinterer Kante & Skiende

      const wx = origin.x + cosY * skiLat + sinY * alongSki + (Math.random() - 0.5) * 0.09;
      const wz = origin.z - sinY * skiLat + cosY * alongSki + (Math.random() - 0.5) * 0.09;

      // Geschwindigkeit im lokalen Ski-System: seitlich von der Kante wegspritzend + nach hinten stiebend
      const spraySide = lateralDir === 0 ? skiSide : -Math.sign(lateralDir);
      const localSideVel =
        (spraySide * (1.45 + Math.random() * 3.1) + (Math.random() - 0.5) * 0.9) * speedScale;
      const localBackVel = (1.5 + Math.random() * 2.9) * speedScale;

      p.vx = cosY * localSideVel + sinY * localBackVel;
      p.vy = (0.75 + Math.random() * 1.95) * speedScale;
      p.vz = -sinY * localSideVel + cosY * localBackVel;

      this.sprayPositions[idx * 3] = wx;
      this.sprayPositions[idx * 3 + 1] = origin.y + 0.04 + Math.random() * 0.06;
      this.sprayPositions[idx * 3 + 2] = wz;

      // Helles Schneeweiß mit feinem kühlen Eisblau-Verlauf
      const shade = 0.92 + Math.random() * 0.08;
      this.sprayColors[idx * 3] = shade * 0.93;
      this.sprayColors[idx * 3 + 1] = shade * 0.97;
      this.sprayColors[idx * 3 + 2] = 1.0;
      this.spraySizes[idx] = p.startSize;
      this.sprayAlphas[idx] = p.baseAlpha * 0.5;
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
      p.startSize = 0.58;
      p.endSize = 0.18;
      p.baseAlpha = 0.95;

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
      this.spraySizes[idx] = p.startSize;
      this.sprayAlphas[idx] = p.baseAlpha;
    }
  }

  public update(dt: number, cameraPos: THREE.Vector3, timeSec: number): void {
    const safeDt = Math.min(dt, 0.05);
    const qualityRatio = this.quality === 'ultra' ? 1.0 : 0.72;
    this.updateViewportScale();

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

    // 2) Volumetrisches Aufquellen & weiches Verblassen der Pulverschnee-Wolken
    const drag = Math.exp(-3.1 * safeDt);
    for (let i = 0; i < this.sprayCount; i++) {
      const p = this.sprayPool[i];
      const i3 = i * 3;
      if (!p.active) continue;

      p.life += safeDt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.sprayPositions[i3 + 1] = -9999;
        this.sprayAlphas[i] = 0;
        continue;
      }

      const t = p.life / p.maxLife;
      if (p.isPowder) {
        p.vx *= drag;
        p.vz *= drag;
        p.vy -= 4.6 * safeDt;
        const expand = 1 - Math.pow(1 - t, 2.1);
        this.spraySizes[i] = THREE.MathUtils.lerp(p.startSize, p.endSize, expand);
        const fadeIn = Math.min(1, t * 7.0);
        const fadeOut = Math.pow(1 - t, 1.45);
        this.sprayAlphas[i] = p.baseAlpha * fadeIn * fadeOut;
      } else {
        p.vy -= 9.5 * safeDt;
        this.spraySizes[i] = THREE.MathUtils.lerp(p.startSize, p.endSize, t);
        this.sprayAlphas[i] = p.baseAlpha * (1 - t);
      }

      this.sprayPositions[i3] += p.vx * safeDt;
      this.sprayPositions[i3 + 1] += p.vy * safeDt;
      this.sprayPositions[i3 + 2] += p.vz * safeDt;
    }
    this.sprayPoints.geometry.attributes.position.needsUpdate = true;
    this.sprayPoints.geometry.attributes.color.needsUpdate = true;
    this.sprayPoints.geometry.attributes.aSize.needsUpdate = true;
    this.sprayPoints.geometry.attributes.aAlpha.needsUpdate = true;
  }

  public clearSpray(): void {
    for (let i = 0; i < this.sprayCount; i++) {
      this.sprayPool[i].active = false;
      this.sprayPositions[i * 3 + 1] = -9999;
    }
    this.sprayPoints.geometry.attributes.position.needsUpdate = true;
  }
}
