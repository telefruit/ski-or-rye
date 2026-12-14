import * as THREE from 'three';
import type { AvatarAppearance, WorldDef } from '../types/game';
import { buildAvatarRig, type AvatarRig } from './AvatarBuilder';
import { getSnowTextures, getSoftGlowTexture, getWoodTexture } from './ProceduralTextures';
import { buildAlpineMassifMesh, buildSingleSnowPine, disposeObject3D } from './WorldBuilder';
import { ParticleSystem } from './ParticleSystem';

interface MovingTBar {
  group: THREE.Group;
  t: number;
  isAscending: boolean;
}

export interface LiftSetupOptions {
  willFall?: boolean;
  fallDelaySec?: number;
  onFall?: () => void;
}

export class LiftScene {
  public readonly scene = new THREE.Scene();
  private contentGroup = new THREE.Group();
  private particles = new ParticleSystem();

  private skierRig: AvatarRig | null = null;
  private skierTBar: THREE.Group | null = null;
  private skierFillLight: THREE.PointLight | null = null;
  private pulleys: THREE.Mesh[] = [];
  private hangers: MovingTBar[] = [];
  private skyUniforms: { uTime: { value: number } } | null = null;

  private readonly trackStartZ = 40;
  private readonly trackEndZ = -145;
  private readonly trackLen = 185;
  private readonly grade = 0.2;
  private riderProgress = 0.18;
  private elapsed = 0;

  // Schlepplift-Abflug (Zufalls-Panne)
  private willFall = false;
  private fallDelaySec = 2.4;
  private hasFallen = false;
  private fallTime = 0;
  private fallStartPos = new THREE.Vector3();
  private onFallCallback: (() => void) | undefined;

  constructor() {
    this.scene.add(this.contentGroup);
    this.scene.add(this.particles.group);
  }

  private getGroundY(x: number, z: number): number {
    const base = -z * this.grade;
    const bank = Math.max(0, Math.abs(x) - 5.2);
    const sideSlope = bank * bank * 0.032 + bank * 0.25;
    const ripple = Math.sin(z * 0.14) * 0.22;
    return base + sideSlope + ripple;
  }

  public isFallen(): boolean {
    return this.hasFallen;
  }

  public setup(world: WorldDef, appearance: AvatarAppearance, options?: LiftSetupOptions): void {
    this.disposeContent();
    this.willFall = Boolean(options?.willFall);
    this.fallDelaySec = options?.fallDelaySec ?? 2.4;
    this.onFallCallback = options?.onFall;
    this.hasFallen = false;
    this.fallTime = 0;
    const atmo = world.atmosphere;

    this.scene.fog = new THREE.FogExp2(atmo.fogColor, atmo.fogDensity * 1.05);
    this.particles.setAtmosphere(atmo.snowfallIntensity, atmo.snowfallSpeed);

    const ambient = new THREE.AmbientLight(atmo.ambientColor, atmo.ambientIntensity * 1.1);
    const hemi = new THREE.HemisphereLight(atmo.hemiSkyColor, atmo.hemiGroundColor, 0.62);
    const sun = new THREE.DirectionalLight(atmo.sunColor, atmo.sunIntensity * 1.1);
    sun.position.set(28, 45, 20);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    this.contentGroup.add(ambient, hemi, sun);

    this.skierFillLight = new THREE.PointLight('#fff6e5', 6.5, 14, 1.5);
    this.contentGroup.add(this.skierFillLight);

    const sunDir = new THREE.Vector3(...atmo.sunDirection).normalize();
    const skyUniforms = {
      uTime: { value: 0 },
      uTopColor: { value: new THREE.Color(atmo.skyTop) },
      uHorizonColor: { value: new THREE.Color(atmo.skyHorizon) },
      uBottomColor: { value: new THREE.Color(atmo.skyBottom) },
      uSunDir: { value: sunDir },
      uSunColor: { value: new THREE.Color(atmo.sunDiscColor) },
      uHasDisc: { value: atmo.hasSunDisc || atmo.hasMoonDisc ? 1.0 : 0.0 },
      uHasAurora: { value: atmo.hasAurora ? 1.0 : 0.0 },
    };
    this.skyUniforms = skyUniforms;

    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: skyUniforms,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uBottomColor;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uHasDisc;
        uniform float uHasAurora;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.35, 1.0);
          vec3 col = h >= 0.0
            ? mix(uHorizonColor, uTopColor, pow(h, 0.58))
            : mix(uHorizonColor, uBottomColor, clamp(-h / 0.35, 0.0, 1.0));
          if (uHasDisc > 0.5) {
            float sd = dot(d, normalize(uSunDir));
            col += uSunColor * (pow(max(0.0, sd), 24.0) * 0.4 + smoothstep(0.995, 0.997, sd));
          }
          if (uHasAurora > 0.5 && d.y > 0.05 && d.y < 0.65) {
            float w = sin(d.x * 7.0 + uTime * 0.4) * 0.5 + 0.5;
            float m = smoothstep(0.05, 0.25, d.y) * (1.0 - smoothstep(0.3, 0.65, d.y));
            col += vec3(0.1, 0.85, 0.65) * w * m * 0.32;
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(460, 28, 18), skyMat);
    this.contentGroup.add(sky);

    if (atmo.hasStars) {
      const count = 550;
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const th = Math.random() * Math.PI * 2;
        const ph = Math.acos(0.1 + Math.random() * 0.9);
        pos[i * 3] = 380 * Math.sin(ph) * Math.cos(th);
        pos[i * 3 + 1] = 380 * Math.cos(ph);
        pos[i * 3 + 2] = 380 * Math.sin(ph) * Math.sin(th);
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.contentGroup.add(
        new THREE.Points(
          sg,
          new THREE.PointsMaterial({ color: '#ffffff', size: 1.8, fog: false, depthWrite: false })
        )
      );
    }

    // Weich schattiertes Schneehang-Terrain mit feiner Pisten-Textur & BumpMap
    const segX = 52;
    const segZ = 120;
    const widthX = 110;
    const lenZ = 250;
    const tGeo = new THREE.PlaneGeometry(widthX, lenZ, segX, segZ);
    tGeo.rotateX(-Math.PI / 2);
    const posAttr = tGeo.attributes.position as THREE.BufferAttribute;
    const uvAttr = tGeo.attributes.uv as THREE.BufferAttribute;
    const colArr = new Float32Array(posAttr.count * 3);
    const cTrack = new THREE.Color(atmo.pisteTint);
    const cSnow = new THREE.Color(atmo.snowHighlight);
    const cShade = new THREE.Color(atmo.snowShadow);
    const tmp = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i) - 52;
      const vy = this.getGroundY(vx, vz);
      posAttr.setXYZ(i, vx, vy, vz);
      uvAttr.setXY(i, vx / 9.5, vz / 9.5);

      const nearTrack = Math.abs(vx - 1.4) < 0.7 || Math.abs(vx + 1.4) < 0.7;
      if (nearTrack) {
        tmp.copy(cShade).lerp(cTrack, 0.35);
      } else if (Math.abs(vx) < 6) {
        tmp.copy(cTrack).lerp(cSnow, 0.45);
      } else {
        tmp.copy(cSnow).lerp(cShade, Math.min(0.65, (Math.abs(vx) - 6) / 38));
      }
      colArr[i * 3] = tmp.r;
      colArr[i * 3 + 1] = tmp.g;
      colArr[i * 3 + 2] = tmp.b;
    }
    tGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    tGeo.computeVertexNormals();

    const snowTex = getSnowTextures();
    const terrainMesh = new THREE.Mesh(
      tGeo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: snowTex.map,
        bumpMap: snowTex.bumpMap,
        bumpScale: 0.085,
        roughness: 0.74,
        flatShading: false,
      })
    );
    terrainMesh.receiveShadow = true;
    this.contentGroup.add(terrainMesh);

    // Zerklüftetes 3D-Alpenmassiv hinter der Lift-Bergstation
    const massif = buildAlpineMassifMesh({
      widthX: 380,
      depthZ: 170,
      segX: 64,
      segZ: 28,
      maxHeight: 135,
      rockHex: atmo.rockColor,
      snowHex: atmo.snowHighlight,
      shadowHex: atmo.snowShadow,
      hazeHex: atmo.fogColor,
      seed: 11.3,
    });
    massif.rotation.y = Math.PI;
    massif.position.set(0, 12, -238);
    this.contentGroup.add(massif);

    // Weich überhängender verschneiter Alpentannenwald entlang der Lift-Trasse
    const trunkMat = new THREE.MeshStandardMaterial({ map: getWoodTexture(), color: '#5c3a24', roughness: 0.9 });
    const pineMat = new THREE.MeshStandardMaterial({ color: atmo.pineColor, roughness: 0.85, flatShading: false });
    const capMat = new THREE.MeshStandardMaterial({ color: atmo.pineSnowColor, roughness: 0.72, flatShading: false });

    for (let i = 0; i < 88; i++) {
      const z = 56 - i * 2.65;
      for (const side of [-1, 1]) {
        if ((i + (side > 0 ? 1 : 0)) % 3 === 0) continue;
        const x = side * (7.2 + ((i * 19 + (side > 0 ? 7 : 3)) % 32));
        const y = this.getGroundY(x, z);
        const sc = 0.88 + ((i * 13) % 7) * 0.13;

        const tree = buildSingleSnowPine(trunkMat, pineMat, capMat);
        tree.position.set(x, y, z);
        tree.rotation.y = (i * 0.85 + side) % (Math.PI * 2);
        tree.scale.setScalar(sc);
        this.contentGroup.add(tree);
      }
    }

    // Schlepplift-Stützen mit drehenden Seilrollen & Scheinwerfern
    const steelMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.55, roughness: 0.4 });
    const wheelMat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.45 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: '#fff4d4',
      emissive: new THREE.Color('#ffbe55'),
      emissiveIntensity: atmo.isNight ? 2.1 : 0.4,
    });
    const cableMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.8, roughness: 0.3 });
    const glowTex = getSoftGlowTexture();

    const pylonZs = [26, -16, -58, -100, -142];
    const cableYOffset = 4.65;

    for (const pz of pylonZs) {
      const py = this.getGroundY(0, pz);
      const pylon = new THREE.Group();
      pylon.position.set(0, py, pz);

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, cableYOffset + 0.8, 8), steelMat);
      mast.position.y = (cableYOffset + 0.8) * 0.5;
      mast.castShadow = true;
      pylon.add(mast);

      const cross = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 0.25), steelMat);
      cross.position.y = cableYOffset;
      pylon.add(cross);

      for (const sx of [-1.4, 1.4]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.14, 14), wheelMat);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(sx, cableYOffset, 0);
        pylon.add(wheel);
        this.pulleys.push(wheel);
      }

      const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 8), lampMat);
      lantern.position.set(0, cableYOffset + 0.55, 0);
      pylon.add(lantern);

      if (atmo.isNight) {
        const halo = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: glowTex,
            color: '#ffd28a',
            transparent: true,
            opacity: 0.78,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        halo.position.copy(lantern.position);
        halo.scale.set(4.2, 4.2, 1);
        pylon.add(halo);

        const pl = new THREE.PointLight('#ffd28a', 26, 38, 1.6);
        pl.position.set(0, py + cableYOffset + 0.3, pz);
        this.contentGroup.add(pl);
      }

      this.contentGroup.add(pylon);
    }

    // Gespannte Förderseile
    const startCablePos = new THREE.Vector3(0, this.getGroundY(0, this.trackStartZ) + cableYOffset, this.trackStartZ);
    const endCablePos = new THREE.Vector3(0, this.getGroundY(0, this.trackEndZ) + cableYOffset, this.trackEndZ);
    const cableVec = endCablePos.clone().sub(startCablePos);
    const cableLength = cableVec.length();
    const cableMid = startCablePos.clone().add(endCablePos).multiplyScalar(0.5);
    const cablePitch = Math.atan2(cableVec.y, -cableVec.z);

    for (const sx of [-1.4, 1.4]) {
      const cable = new THREE.Mesh(
        new THREE.CylinderGeometry(0.038, 0.038, cableLength, 6),
        cableMat
      );
      cable.position.set(sx, cableMid.y, cableMid.z);
      cable.rotation.x = Math.PI / 2 - cablePitch;
      this.contentGroup.add(cable);
    }

    // Detaillierte Talstation-Hütte rechts unten mit Steinfundament
    const hut = new THREE.Group();
    hut.position.set(6.8, this.getGroundY(6.8, 22) - 0.15, 22);
    hut.rotation.y = -0.35;
    const hPlinth = new THREE.Mesh(
      new THREE.BoxGeometry(5.0, 1.8, 4.6),
      new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.9 })
    );
    hPlinth.position.y = -0.2;
    const hBody = new THREE.Mesh(
      new THREE.BoxGeometry(4.6, 3.2, 4.2),
      new THREE.MeshStandardMaterial({ map: getWoodTexture(), color: '#a87451', roughness: 0.85 })
    );
    hBody.position.y = 1.9;
    const hRoof = new THREE.Mesh(new THREE.ConeGeometry(3.8, 2.1, 4), new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.78 }));
    hRoof.position.y = 4.5;
    hRoof.rotation.y = Math.PI / 4;
    const hWin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.0, 1.5), lampMat);
    hWin.position.set(-2.32, 2.1, 0);
    hut.add(hPlinth, hBody, hRoof, hWin);
    this.contentGroup.add(hut);

    // Zusätzliche Schleppbügel
    const makeTBar = () => {
      const g = new THREE.Group();
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 3.4, 6), steelMat);
      stem.position.y = -1.7;
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.9, 6), wheelMat);
      bar.rotation.z = Math.PI / 2;
      bar.position.y = -3.4;
      g.add(stem, bar);
      return g;
    };

    for (let i = 0; i < 8; i++) {
      const isAsc = i < 4;
      const tbar = makeTBar();
      this.contentGroup.add(tbar);
      this.hangers.push({ group: tbar, t: (i % 4) * 0.25, isAscending: isAsc });
    }

    this.skierTBar = makeTBar();
    this.contentGroup.add(this.skierTBar);

    this.skierRig = buildAvatarRig(appearance);
    this.contentGroup.add(this.skierRig.root);

    this.riderProgress = 0.14;
    this.elapsed = 0;
  }

  public update(dt: number): void {
    const safeDt = Math.min(dt, 0.05);
    this.elapsed += safeDt;

    if (this.skyUniforms) {
      this.skyUniforms.uTime.value = this.elapsed;
    }

    for (const wheel of this.pulleys) {
      wheel.rotation.x -= safeDt * 3.2;
    }

    const speedNorm = 0.026;
    for (const h of this.hangers) {
      h.t = (h.t + safeDt * speedNorm) % 1;
      const frac = h.isAscending ? h.t : 1 - h.t;
      const z = this.trackStartZ - frac * this.trackLen;
      const x = h.isAscending ? 1.4 : -1.4;
      const cableY = this.getGroundY(0, z) + 4.65;
      h.group.position.set(x, cableY, z);
      h.group.rotation.z = Math.sin(this.elapsed * 1.8 + h.t * 10) * 0.04;
    }

    this.riderProgress += safeDt * 0.022;
    if (this.riderProgress > 0.92) {
      this.riderProgress = 0.12;
    }

    if (this.skierRig && this.skierTBar) {
      const z = this.trackStartZ - this.riderProgress * this.trackLen;
      const x = 1.4;
      const y = this.getGroundY(x, z);
      const cableY = this.getGroundY(0, z) + 4.65;
      const slopeAngle = Math.atan2(this.grade, 1);

      // Zufälligen Abflug aus dem Schlepplift auslösen
      if (this.willFall && !this.hasFallen && this.elapsed >= this.fallDelaySec) {
        this.hasFallen = true;
        this.fallTime = 0;
        this.fallStartPos.set(x, y, z - 0.12);
        this.particles.emitSnowSpray(this.fallStartPos, 1, 26, 1.35);
        this.onFallCallback?.();
      }

      if (this.hasFallen) {
        this.fallTime += safeDt;

        // Leerer Bügel fährt schaukelnd weiter bergauf
        this.skierTBar.position.set(x, cableY, z + 0.15);
        this.skierTBar.rotation.x = Math.sin(this.fallTime * 9.0) * 0.72 * Math.exp(-this.fallTime * 0.65);

        // Skifahrer fliegt seitlich in die Schneewehe und zappelt fröhlich
        const tArc = Math.min(1, this.fallTime / 0.85);
        const fx = this.fallStartPos.x + tArc * 3.2;
        const fz = this.fallStartPos.z + tArc * 1.4;
        const fy = this.getGroundY(fx, fz);
        const arcLift = Math.sin(tArc * Math.PI) * 1.35;

        this.skierRig.root.position.set(fx, fy + arcLift - (tArc > 0.85 ? 0.12 : 0), fz);
        this.skierRig.root.rotation.set(slopeAngle - tArc * 1.32, tArc * 0.45, tArc * 0.62);
        this.skierRig.bodyPivot.rotation.z = 0;
        this.skierRig.leftArm.rotation.x = -1.35 + Math.sin(this.elapsed * 7.5) * 0.45;
        this.skierRig.rightArm.rotation.x = -1.35 + Math.cos(this.elapsed * 7.5) * 0.45;
        for (const hp of this.skierRig.hairParts) {
          hp.rotation.z = Math.sin(this.elapsed * 8) * 0.18;
        }
        if (this.skierFillLight) {
          this.skierFillLight.position.set(fx + 1.0, fy + 2.4, fz - 2.0);
        }
      } else {
        this.skierTBar.position.set(x, cableY, z + 0.15);
        this.skierTBar.rotation.x = -0.14;

        this.skierRig.root.position.set(x, y, z - 0.12);
        this.skierRig.root.rotation.set(slopeAngle, 0, 0);

        this.skierRig.bodyPivot.rotation.z = Math.sin(this.elapsed * 1.6) * 0.04;
        this.skierRig.torso.rotation.x = 0.06;
        this.skierRig.rightArm.rotation.x = -0.75;
        this.skierRig.leftArm.rotation.x = 0.1 + Math.sin(this.elapsed * 2.1) * 0.08;
        if (this.skierRig.scarfTail) {
          this.skierRig.scarfTail.rotation.x = -0.2 + Math.sin(this.elapsed * 6) * 0.15;
        }
        for (const hp of this.skierRig.hairParts) {
          hp.rotation.z = Math.sin(this.elapsed * 3.5) * 0.08;
        }

        if (this.skierFillLight) {
          this.skierFillLight.position.set(x + 1.2, y + 2.6, z - 2.4);
        }

        if (Math.random() < 0.38) {
          this.particles.emitSnowSpray(new THREE.Vector3(x, y, z + 0.5), 0.1, 1, 0.32);
        }
      }
    }
  }

  public applyCamera(camera: THREE.PerspectiveCamera): void {
    if (!this.skierRig) return;
    const p = this.skierRig.root.position;
    if (this.hasFallen) {
      const sway = Math.sin(this.fallTime * 0.6) * 0.65;
      camera.position.set(p.x + 2.7 + sway, p.y + 2.45, p.z - 5.3);
      camera.lookAt(p.x - 0.4, p.y + 0.65, p.z);
      camera.fov = 54;
      camera.updateProjectionMatrix();
      return;
    }

    const orbit = Math.sin(this.elapsed * 0.28) * 0.52 - 0.35;
    const dist = 8.2;
    const camX = p.x + Math.sin(orbit) * dist + 1.1;
    const camZ = p.z - Math.cos(orbit) * dist * 0.65 - 1.2;
    const camY = p.y + 3.0 + Math.sin(this.elapsed * 0.4) * 0.32;

    camera.position.set(camX, camY, camZ);
    camera.lookAt(p.x, p.y + 1.25, p.z - 0.8);
    camera.fov = 52;
    camera.updateProjectionMatrix();
  }

  public updateParticles(dt: number, camera: THREE.PerspectiveCamera): void {
    this.particles.update(dt, camera.position, this.elapsed);
  }

  public disposeContent(): void {
    disposeObject3D(this.contentGroup);
    while (this.contentGroup.children.length > 0) {
      this.contentGroup.remove(this.contentGroup.children[0]);
    }
    this.pulleys = [];
    this.hangers = [];
    this.skierRig = null;
    this.skierTBar = null;
    this.skierFillLight = null;
    this.skyUniforms = null;
    this.willFall = false;
    this.hasFallen = false;
    this.onFallCallback = undefined;
    this.particles.clearSpray();
  }
}
