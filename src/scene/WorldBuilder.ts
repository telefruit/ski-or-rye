import * as THREE from 'three';
import { getPack, getWorldText } from '../i18n';
import type { GraphicsQuality, SlopeDef, WorldDef } from '../types/game';
import {
  createSignTexture,
  getCandyCaneTexture,
  getGateBannerTexture,
  getIdealLineTexture,
  getSafetyNetTexture,
  getSnowTextures,
  getSoftGlowTexture,
  getWoodTexture,
} from './ProceduralTextures';
import type { TerrainMath } from './TerrainMath';

export interface GateVisual {
  gateId: number;
  group: THREE.Group;
  leftPole: THREE.Mesh;
  rightPole: THREE.Mesh;
  banner: THREE.Mesh;
  flags?: THREE.Mesh[];
  baseColor: THREE.Color;
  phase?: number;
}

export interface ObstacleVisual {
  obstacleId: number;
  group: THREE.Group;
}

export interface BuiltWorld {
  group: THREE.Group;
  skyMesh: THREE.Mesh;
  skyUniforms: {
    uTime: { value: number };
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uBottomColor: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uHasDisc: { value: number };
    uDiscSize: { value: number };
    uHasAurora: { value: number };
  };
  ambientLight: THREE.AmbientLight;
  hemiLight: THREE.HemisphereLight;
  sunLight: THREE.DirectionalLight;
  floodlightPool: THREE.PointLight[];
  floodlightTargets: THREE.Vector3[];
  gateVisuals: Map<number, GateVisual>;
  obstacleVisuals: Map<number, ObstacleVisual>;
  finishFireworkAnchor: THREE.Vector3;
  update: (dt: number, elapsed: number) => void;
  dispose: () => void;
}

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.Points ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.Sprite
    ) {
      if ('geometry' in obj) {
        obj.geometry?.dispose();
      }
      const rawMat = obj.material;
      const mats = Array.isArray(rawMat) ? rawMat : [rawMat];
      for (const m of mats) {
        if (!m) continue;
        if ('map' in m && m.map instanceof THREE.Texture && !m.map.userData?.shared) {
          m.map.dispose();
        }
        if ('bumpMap' in m && m.bumpMap instanceof THREE.Texture && !m.bumpMap.userData?.shared) {
          m.bumpMap.dispose();
        }
        m.dispose();
      }
    }
  });
}

// ───────────────────────── Organische verschneite Alpentannen (wiederverwendbar) ─────────────────────────

/**
 * Erzeugt einen weich geschwungenen, unter Schneelast hängenden Tannen-Astkranz
 * (oder das dicke runde Schneepolster darauf) – komplett ohne spitze Low-Poly-Kegel!
 */
export function createDroopingPineBoughGeometry(
  baseRadius: number,
  height: number,
  lobes: number,
  isSnowPillow: boolean,
  phaseOffset = 0
): THREE.BufferGeometry {
  const radSegs = 15;
  const heightSegs = 4;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs;
    const bell = isSnowPillow ? Math.pow(Math.sin(v * Math.PI * 0.64), 0.78) : Math.pow(v, 0.76);
    const ringR = baseRadius * bell;
    const baseY = height * (1 - v) * (isSnowPillow ? 0.92 : 1.0);

    for (let ix = 0; ix <= radSegs; ix++) {
      const u = ix / radSegs;
      const theta = u * Math.PI * 2;
      const lobeWave = Math.cos(theta * lobes + phaseOffset);
      const subWave = Math.sin(theta * (lobes * 2 - 1) - phaseOffset * 0.7) * 0.45;
      const scallop = 1 + (0.14 * lobeWave + 0.05 * subWave) * Math.pow(v, 0.85);
      const r = ringR * scallop;
      const droopY = -Math.max(0, lobeWave) * 0.14 * baseRadius * Math.pow(v, 1.35);
      const cushionBulge = isSnowPillow ? Math.sin(v * Math.PI) * 0.12 * height : 0;

      positions.push(Math.cos(theta) * r, baseY + droopY + cushionBulge, Math.sin(theta) * r);
    }
  }

  const bottomCenterIdx = (heightSegs + 1) * (radSegs + 1);
  positions.push(0, isSnowPillow ? height * 0.18 : height * 0.22, 0);

  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radSegs; ix++) {
      const a = iy * (radSegs + 1) + ix;
      const b = a + 1;
      const c = a + (radSegs + 1);
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const lastRingStart = heightSegs * (radSegs + 1);
  for (let ix = 0; ix < radSegs; ix++) {
    indices.push(lastRingStart + ix, lastRingStart + ix + 1, bottomCenterIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Einzelne verschneite Alpentanne (für Hindernisse, Schlepplift & Après-Ski). */
export function buildSingleSnowPine(
  trunkMat: THREE.Material,
  pineMat: THREE.Material,
  snowMat: THREE.Material
): THREE.Group {
  const tree = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.28, 1.9, 10), trunkMat);
  trunk.position.y = 0.55;
  tree.add(trunk);

  const specs: [number, number, number, number][] = [
    [1.85, 1.9, 0.95, 8],
    [1.48, 1.72, 2.08, 8],
    [1.1, 1.5, 3.12, 7],
    [0.7, 1.28, 4.05, 6],
  ];

  specs.forEach(([r, h, y, lobes], idx) => {
    const bough = new THREE.Mesh(
      createDroopingPineBoughGeometry(r, h, lobes, false, idx * 1.1),
      pineMat
    );
    bough.position.y = y;
    const snow = new THREE.Mesh(
      createDroopingPineBoughGeometry(r * 0.96, h * 0.66, lobes, true, idx * 1.1),
      snowMat
    );
    snow.position.y = y + h * 0.36;
    tree.add(bough, snow);
  });

  return tree;
}

// ───────────────────────── Fotorealistischere 3D-Hochgebirgs-Massive ─────────────────────────

function ridgeNoise2D(x: number, z: number, seed: number): number {
  let sum = 0;
  let amp = 0.54;
  let freq = 1.0;
  for (let o = 0; o < 4; o++) {
    const nx = x * freq + seed * (o + 1) * 3.17;
    const nz = z * freq - seed * (o + 1) * 2.41;
    const n =
      Math.sin(nx * 1.13 + Math.cos(nz * 0.89)) * 0.6 +
      Math.cos(nz * 1.27 - Math.sin(nx * 0.74)) * 0.4;
    const ridge = 1.0 - Math.abs(n);
    sum += ridge * ridge * amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Erzeugt ein zerklüftetes 3D-Alpenmassiv mit scharfen Graten, Felsrinnen (Couloirs)
 * und neigungsabhängiger Fels-/Firnschnee-Färbung (steile Wände = blaugrauer Fels,
 * Rinnen & Kämme = leuchtender Schnee, Talsohle = sanfter Dunst).
 */
export function buildAlpineMassifMesh(opts: {
  widthX: number;
  depthZ: number;
  segX: number;
  segZ: number;
  maxHeight: number;
  rockHex: string;
  snowHex: string;
  shadowHex: string;
  hazeHex: string;
  seed: number;
}): THREE.Mesh {
  const { widthX, depthZ, segX, segZ, maxHeight, rockHex, snowHex, shadowHex, hazeHex, seed } = opts;
  const cols = segX + 1;
  const rows = segZ + 1;
  const heights = new Float32Array(cols * rows);

  for (let r = 0; r < rows; r++) {
    const v = r / segZ; // 0 = vorderer Hangfuß, 1 = hinterer Hauptkamm
    // Anstieg zum Hauptkamm + sanfter Abfall ganz hinten
    const profileZ = Math.sin(Math.pow(v, 0.72) * Math.PI * 0.86);
    for (let c = 0; c < cols; c++) {
      const u = c / segX; // 0..1 entlang der Gebirgskette
      const endTaper = Math.sin(u * Math.PI);
      const taper = Math.pow(Math.max(0, endTaper), 0.35);

      const macroPeak =
        0.62 +
        0.38 * Math.sin(u * Math.PI * 5.0 + seed) * Math.cos(u * Math.PI * 2.3 - seed * 0.6);
      const ridged = ridgeNoise2D(u * 6.4, v * 3.4, seed);
      // Vertikale Felsrinnen / Couloirs
      const couloir = Math.abs(Math.sin(u * 28 + v * 4.5 + seed)) * 0.11 * v;

      const h = Math.max(0, (ridged * 0.82 + macroPeak * 0.34 - couloir) * profileZ * taper * maxHeight);
      heights[r * cols + c] = h;
    }
  }

  const positions = new Float32Array(cols * rows * 3);
  const colors = new Float32Array(cols * rows * 3);
  const indices: number[] = [];

  const cRock = new THREE.Color(rockHex);
  const cRockDark = cRock.clone().multiplyScalar(0.66);
  const cSnow = new THREE.Color(snowHex);
  const cShade = new THREE.Color(shadowHex);
  const cHaze = new THREE.Color(hazeHex);
  const tmp = new THREE.Color();

  const dxStep = widthX / segX;
  const dzStep = depthZ / segZ;

  for (let r = 0; r < rows; r++) {
    const z = (r / segZ - 0.5) * depthZ;
    for (let c = 0; c < cols; c++) {
      const x = (c / segX - 0.5) * widthX;
      const idx = r * cols + c;
      const h = heights[idx];

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = h;
      positions[idx * 3 + 2] = z;

      const hL = heights[r * cols + Math.max(0, c - 1)];
      const hR = heights[r * cols + Math.min(segX, c + 1)];
      const hD = heights[Math.max(0, r - 1) * cols + c];
      const hU = heights[Math.min(segZ, r + 1) * cols + c];
      const dHx = (hR - hL) / (2 * dxStep);
      const dHz = (hU - hD) / (2 * dzStep);
      const steepness = Math.sqrt(dHx * dHx + dHz * dHz);

      const altRatio = THREE.MathUtils.clamp(h / Math.max(1, maxHeight), 0, 1);
      // Steile Felsflanken zeigen Schiefer/Granit, Rinnen & Gipfelgrate tragen Schnee
      const gullySnow = THREE.MathUtils.clamp(1.28 - steepness * 0.68 + altRatio * 0.24, 0, 1);
      const snowMask = THREE.MathUtils.smoothstep(gullySnow, 0.34, 0.74);

      tmp.copy(cRockDark).lerp(cRock, THREE.MathUtils.clamp(0.35 + altRatio * 0.75, 0, 1));
      const snowTone = cShade.clone().lerp(cSnow, THREE.MathUtils.clamp(0.35 + altRatio * 0.8, 0, 1));
      tmp.lerp(snowTone, snowMask);

      // Leichter atmosphärischer Tal-Dunst nahe am Bergfuß
      const baseHaze = (1 - THREE.MathUtils.smoothstep(altRatio, 0.02, 0.32)) * 0.35;
      tmp.lerp(cHaze, baseHaze);

      colors[idx * 3] = tmp.r;
      colors[idx * 3 + 1] = tmp.g;
      colors[idx * 3 + 2] = tmp.b;
    }
  }

  for (let r = 0; r < segZ; r++) {
    for (let c = 0; c < segX; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      indices.push(a, d, b, b, d, e);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.03,
    flatShading: false,
  });

  return new THREE.Mesh(geo, mat);
}

// ───────────────────────── Himmel & Sterne ─────────────────────────

function createSkyDome(world: WorldDef): {
  mesh: THREE.Mesh;
  uniforms: BuiltWorld['skyUniforms'];
} {
  const atmo = world.atmosphere;
  const sunDir = new THREE.Vector3(...atmo.sunDirection).normalize();

  const uniforms: BuiltWorld['skyUniforms'] = {
    uTime: { value: 0 },
    uTopColor: { value: new THREE.Color(atmo.skyTop) },
    uHorizonColor: { value: new THREE.Color(atmo.skyHorizon) },
    uBottomColor: { value: new THREE.Color(atmo.skyBottom) },
    uSunDir: { value: sunDir },
    uSunColor: { value: new THREE.Color(atmo.sunDiscColor) },
    uHasDisc: { value: atmo.hasSunDisc || atmo.hasMoonDisc ? 1.0 : 0.0 },
    uDiscSize: { value: atmo.hasMoonDisc ? 0.9978 : 0.9958 },
    uHasAurora: { value: atmo.hasAurora ? 1.0 : 0.0 },
  };

  const skyGeo = new THREE.SphereGeometry(780, 36, 24);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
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
      uniform float uDiscSize;
      uniform float uHasAurora;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -0.4, 1.0);

        vec3 col;
        if (h >= 0.0) {
          float t = pow(h, 0.54);
          col = mix(uHorizonColor, uTopColor, t);
        } else {
          float t = clamp(-h / 0.4, 0.0, 1.0);
          col = mix(uHorizonColor, uBottomColor, t);
        }

        if (uHasDisc > 0.5) {
          float sunDot = dot(dir, normalize(uSunDir));
          float halo = pow(max(0.0, sunDot), 20.0) * 0.42;
          float disc = smoothstep(uDiscSize - 0.0012, uDiscSize + 0.0005, sunDot);
          col += uSunColor * (halo + disc * 0.96);
        }

        if (uHasAurora > 0.5 && dir.y > 0.04 && dir.y < 0.65) {
          float wave1 = sin(dir.x * 7.5 + uTime * 0.35 + dir.z * 2.0);
          float wave2 = cos(dir.x * 4.2 - uTime * 0.22 + sin(dir.x * 3.0));
          float curtain = smoothstep(0.15, 0.95, (wave1 + wave2) * 0.5 + 0.35);
          float bandMask = smoothstep(0.05, 0.22, dir.y) * (1.0 - smoothstep(0.28, 0.62, dir.y));
          float fwdMask = smoothstep(-0.3, 0.7, -dir.z);
          vec3 auroraCol = mix(vec3(0.08, 0.85, 0.62), vec3(0.22, 0.65, 0.98), clamp(wave2 * 0.5 + 0.5, 0.0, 1.0));
          col += auroraCol * curtain * bandMask * fwdMask * 0.36;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

function createStarfield(): THREE.Points {
  const count = 1100;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(0.06 + Math.random() * 0.94);
    const r = 680;
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xeef6ff,
    size: 2.1,
    transparent: true,
    opacity: 0.88,
    fog: false,
    depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

// ───────────────────────── Glattes, weich schattiertes Pisten-Terrain ─────────────────────────

function buildTerrainMesh(world: WorldDef, terrain: TerrainMath): THREE.Mesh {
  const atmo = world.atmosphere;
  const len = terrain.slope.length;
  const distStart = -48;
  const distEnd = len + 135;
  const distStep = 1.6;
  const rows = Math.ceil((distEnd - distStart) / distStep) + 1;

  // Feine Quer-Unterteilung für butterweiche Kuppen, Kurven & Pistenränder ohne Polygon-Kanten
  const pisteFracs: number[] = [];
  const pisteSub = 20;
  for (let i = 0; i <= pisteSub; i++) {
    pisteFracs.push(-1 + (i / pisteSub) * 2);
  }
  const leftOffsets = [-115, -84, -58, -38, -23, -13, -6.5, -2.8, -1.0];
  const rightOffsets = [1.0, 2.8, 6.5, 13, 23, 38, 58, 84, 115];
  const cols = leftOffsets.length + pisteFracs.length + rightOffsets.length;

  const positions = new Float32Array(rows * cols * 3);
  const colors = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices: number[] = [];

  const cHighlight = new THREE.Color(atmo.snowHighlight);
  const cPiste = new THREE.Color(atmo.pisteTint);
  const cShadow = new THREE.Color(atmo.snowShadow);
  const cRock = new THREE.Color(atmo.rockColor);
  const tmpColor = new THREE.Color();

  for (let r = 0; r < rows; r++) {
    const dist = distStart + r * distStep;
    const cx = terrain.getCenterX(dist);
    const hw = terrain.getHalfWidth(dist);

    const laterals: number[] = [
      ...leftOffsets.map((o) => -hw + o),
      ...pisteFracs.map((f) => f * hw),
      ...rightOffsets.map((o) => hw + o),
    ];

    for (let c = 0; c < cols; c++) {
      const lat = laterals[c];
      const worldX = cx + lat;
      const worldY = terrain.getHeightAt(lat, dist);
      const worldZ = -dist;

      const idx = r * cols + c;
      positions[idx * 3] = worldX;
      positions[idx * 3 + 1] = worldY;
      positions[idx * 3 + 2] = worldZ;

      uvs[idx * 2] = lat / 9.5;
      uvs[idx * 2 + 1] = dist / 9.5;

      const absLat = Math.abs(lat);
      if (absLat <= hw + 0.05) {
        const edgeRatio = Math.min(1, absLat / hw);
        const softDrift = Math.sin(lat * 0.85 + dist * 0.08) * 0.035;
        tmpColor.copy(cPiste).lerp(cHighlight, 0.42 + softDrift);
        if (edgeRatio > 0.78) {
          tmpColor.lerp(cShadow, ((edgeRatio - 0.78) / 0.22) * 0.34);
        }
      } else {
        const excess = absLat - hw;
        const slopeMix = THREE.MathUtils.clamp((excess - 2) / 46, 0, 1);
        tmpColor.copy(cHighlight).lerp(cShadow, 0.24 + slopeMix * 0.56);
        if (excess > 24) {
          const rockWave = Math.sin(dist * 0.065 + lat * 0.14) * 0.5 + 0.5;
          const rockMix = THREE.MathUtils.clamp(((excess - 24) / 56) * rockWave * 0.85, 0, 0.74);
          tmpColor.lerp(cRock, rockMix);
        }
        const side: -1 | 1 = lat < 0 ? -1 : 1;
        const cliff = terrain.getCliffStrength(dist, side);
        if (cliff > 0.18 && excess > 1.0) {
          const cliffFace = THREE.MathUtils.clamp((excess - 1.0) / 13, 0, 1) * cliff;
          tmpColor.lerp(cRock, cliffFace * 0.84);
          tmpColor.lerp(cShadow, cliffFace * 0.24);
        }
      }

      colors[idx * 3] = tmpColor.r;
      colors[idx * 3 + 1] = tmpColor.g;
      colors[idx * 3 + 2] = tmpColor.b;
    }
  }

  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = r * cols + (c + 1);
      const d = (r + 1) * cols + c;
      const e = (r + 1) * cols + (c + 1);
      indices.push(a, b, d, b, e, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const snowTex = getSnowTextures();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: snowTex.map,
    normalMap: snowTex.normalMap,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughness: 0.64,
    metalness: 0.02,
    flatShading: false,
  });

  // Physikalischer Alpinschnee-Shader:
  // 1) Mehrskalige Windwellen-Mikronormalen gegen Kachel-Wiederholung auf 50 m breiten Hängen
  // 2) Kühles Gletscherblau-Subsurface-Scattering in Schattensenken + samtiger Fresnel-Schneeschimmer
  // 3) Blickwinkelabhängiges Sonnen-Eiskristall-Glitzern (Diamond Dust Sparkles)
  const sunDirVec = new THREE.Vector3(...atmo.sunDirection).normalize();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDirSnow = { value: sunDirVec };
    shader.uniforms.uSparkleStrength = { value: atmo.isNight ? 0.22 : 0.48 };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vSnowWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vSnowWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDirSnow;
        uniform float uSparkleStrength;
        varying vec3 vSnowWorldPos;

        float snowSparkleHash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1631);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // Organische, großflächige Windverwehungen (Sastrugi) in Weltkoordinaten gegen Kachelmuster
        float w1 = sin(vSnowWorldPos.x * 0.21 + cos(vSnowWorldPos.z * 0.13) * 1.8);
        float w2 = cos(vSnowWorldPos.z * 0.27 - sin(vSnowWorldPos.x * 0.16) * 1.5);
        vec3 macroPerturb = normalize(vec3(w1 * 0.045, 1.0, w2 * 0.045));
        normal = normalize(normal + (macroPerturb - vec3(0.0, 1.0, 0.0)) * 0.85);`
      )
      .replace(
        '#include <dithering_fragment>',
        `// Samtiger Streiflicht-Schimmer (Subsurface Rim) & kühles Eisblau in Schattensenken
        vec3 viewDirW = normalize(cameraPosition - vSnowWorldPos);
        float fresnel = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);
        float lum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
        vec3 coolShadowTint = vec3(0.76, 0.88, 1.02);
        gl_FragColor.rgb = mix(gl_FragColor.rgb * coolShadowTint, gl_FragColor.rgb, smoothstep(0.35, 0.82, lum));
        gl_FragColor.rgb += vec3(0.88, 0.95, 1.0) * fresnel * 0.065;

        // Feines Eiskristall-Funkeln im Nah- & Mittelbereich auf sonnenbeschienenen Schneefacetten
        float camDist = length(cameraPosition - vSnowWorldPos);
        if (camDist < 52.0) {
          vec2 cell = floor(vSnowWorldPos.xz * 26.0);
          float h1 = snowSparkleHash(cell);
          float h2 = snowSparkleHash(cell + 17.3);
          vec3 grainDir = normalize(vec3(h1 - 0.5, 1.45, h2 - 0.5));
          vec3 halfVec = normalize(normalize(uSunDirSnow) + viewDirW);
          float spec = max(0.0, dot(grainDir, halfVec));
          float glint = smoothstep(0.9965, 0.9997, spec) * step(0.72, h1);
          float distFade = (1.0 - smoothstep(10.0, 52.0, camDist)) * smoothstep(0.45, 0.85, lum);
          gl_FragColor.rgb += vec3(1.0, 0.99, 0.96) * glint * distFade * uSparkleStrength;
        }
        #include <dithering_fragment>`
      );
  };
  mat.customProgramCacheKey = () => (atmo.isNight ? 'alpine-snow-night-v2' : 'alpine-snow-day-v2');

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

// ───────────────────────── Alpen-Gebirgskulisse (links, rechts & Talschluss) ─────────────────────────

function buildDistantMountains(world: WorldDef, terrain: TerrainMath): THREE.Group {
  const group = new THREE.Group();
  const atmo = world.atmosphere;
  const len = terrain.slope.length;

  // 1) Linke & rechte Hochgebirgs-Talflanken (folgen dem Höhengefälle ins Tal)
  const chunkCount = 4;
  const totalSpan = len + 340;
  const chunkSpan = totalSpan / chunkCount;

  for (let c = 0; c < chunkCount; c++) {
    const centerDist = -30 + (c + 0.5) * chunkSpan;
    const clampedD = THREE.MathUtils.clamp(centerDist, 0, len);
    const cx = terrain.getCenterX(clampedD);
    const baseY = terrain.getBaseElevation(clampedD);

    for (const side of [-1, 1] as const) {
      const massif = buildAlpineMassifMesh({
        widthX: chunkSpan * 1.24,
        depthZ: 185,
        segX: 56,
        segZ: 28,
        maxHeight: 155 + (c % 2) * 28,
        rockHex: atmo.rockColor,
        snowHex: atmo.snowHighlight,
        shadowHex: atmo.snowShadow,
        hazeHex: atmo.fogColor,
        seed: 1.7 + c * 2.3 + (side > 0 ? 5.1 : 0.4),
      });
      // Lokale X-Achse entlang -Z (Talrichtung), lokale +Z nach außen zum Hauptkamm
      massif.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
      massif.position.set(cx + side * 188, baseY - 16, -centerDist);
      group.add(massif);
    }
  }

  // 2) Majestätisches Gletscher- & Doppelgipfel-Panorama hinter dem Ziel (wie in Screenshot 2!)
  const endCx = terrain.getCenterX(len);
  const endY = terrain.getBaseElevation(len);

  for (const side of [-1, 1] as const) {
    const twinMassif = buildAlpineMassifMesh({
      widthX: 360,
      depthZ: 220,
      segX: 72,
      segZ: 34,
      maxHeight: 205,
      rockHex: atmo.rockColor,
      snowHex: atmo.snowHighlight,
      shadowHex: atmo.snowShadow,
      hazeHex: atmo.fogColor,
      seed: side < 0 ? 8.4 : 13.9,
    });
    // Leicht V-förmig zum Tal gedreht wie ein echtes alpines Trogtal
    twinMassif.rotation.y = Math.PI + side * 0.26;
    twinMassif.position.set(endCx + side * 145, endY - 26, -(len + 265));
    group.add(twinMassif);
  }

  const farBackdrop = buildAlpineMassifMesh({
    widthX: 520,
    depthZ: 210,
    segX: 68,
    segZ: 28,
    maxHeight: 180,
    rockHex: atmo.rockColor,
    snowHex: atmo.snowHighlight,
    shadowHex: atmo.snowShadow,
    hazeHex: atmo.fogColor,
    seed: 21.5,
  });
  farBackdrop.rotation.y = Math.PI;
  farBackdrop.position.set(endCx, endY - 34, -(len + 410));
  group.add(farBackdrop);

  return group;
}

// ───────────────────────── Weiche, dicht verschneite Alpentannen & Felsen ─────────────────────────

function buildInstancedForestAndRocks(
  world: WorldDef,
  terrain: TerrainMath,
  quality: GraphicsQuality
): THREE.Group {
  const group = new THREE.Group();
  const atmo = world.atmosphere;
  const len = terrain.slope.length;

  type TreePlacement = { x: number; y: number; z: number; scale: number; rot: number; tint: number };
  const nearPlacements: TreePlacement[] = [];
  const farPlacements: TreePlacement[] = [];
  const totalTrees = quality === 'ultra' ? 920 : 620;

  for (let i = 0; i < totalTrees; i++) {
    const dist = -38 + (i / totalTrees) * (len + 140);
    const hw = terrain.getHalfWidth(dist);
    const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
    const rawBand = ((i * 73 + (i % 7) * 19) % 100) / 100;
    const band = Math.pow(rawBand, 1.35);
    const offsetOut = 3.4 + band * 58;
    const lat = side * (hw + offsetOut);
    if (terrain.getCliffStrength(dist, side) > 0.18 && offsetOut < 23) continue;
    const x = terrain.getCenterX(dist) + lat;
    const y = terrain.getHeightAt(lat, dist);
    const z = -dist;
    const scale = 0.88 + ((i * 29) % 100) / 88;
    const rot = ((i * 41) % 360) * (Math.PI / 180);
    const tint = 0.84 + ((i * 17) % 30) / 100;
    if (offsetOut < 11.5) {
      nearPlacements.push({ x, y, z, scale, rot, tint });
    } else {
      farPlacements.push({ x, y, z, scale, rot, tint });
    }
  }

  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.32, 2.3, 10);
  const trunkMat = new THREE.MeshStandardMaterial({
    map: getWoodTexture(),
    color: '#5c3a24',
    roughness: 0.9,
  });

  const tierSpecs: [number, number, number][] = [
    [2.05, 2.05, 8],
    [1.64, 1.85, 8],
    [1.22, 1.62, 7],
    [0.76, 1.38, 6],
  ];

  const tierGeos = tierSpecs.map(([r, h, lobes], idx) =>
    createDroopingPineBoughGeometry(r, h, lobes, false, idx * 0.95)
  );
  const pineMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(atmo.pineColor),
    emissive: new THREE.Color(atmo.pineColor),
    emissiveIntensity: atmo.isNight ? 0.14 : 0.24,
    roughness: 0.84,
    flatShading: false,
  });

  const capGeos = tierSpecs.map(([r, h, lobes], idx) =>
    createDroopingPineBoughGeometry(r * 0.96, h * 0.68, lobes, true, idx * 0.95)
  );
  const snowCapMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(atmo.pineSnowColor),
    roughness: 0.72,
    flatShading: false,
  });

  const dummy = new THREE.Object3D();
  const basePine = new THREE.Color(atmo.pineColor);
  const colTmp = new THREE.Color();
  const tierY = [1.05, 2.25, 3.35, 4.32];
  const capOffset = [0.72, 0.66, 0.58, 0.5];

  const addTreeBatch = (batch: TreePlacement[], castPisteShadow: boolean) => {
    const n = batch.length;
    if (n === 0) return;
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
    const tiers = tierGeos.map((g) => {
      const im = new THREE.InstancedMesh(g, pineMat, n);
      im.castShadow = castPisteShadow;
      im.receiveShadow = castPisteShadow;
      return im;
    });
    const caps = capGeos.map((g) => {
      const im = new THREE.InstancedMesh(g, snowCapMat, n);
      im.castShadow = false;
      im.receiveShadow = castPisteShadow;
      return im;
    });

    for (let i = 0; i < n; i++) {
      const p = batch[i];
      dummy.position.set(p.x, p.y + 0.45 * p.scale, p.z);
      dummy.rotation.set(0, p.rot, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      colTmp.copy(basePine).multiplyScalar(p.tint);

      for (let t = 0; t < tierSpecs.length; t++) {
        dummy.position.set(p.x, p.y + tierY[t] * p.scale, p.z);
        dummy.rotation.set(0, p.rot + t * 0.42, 0);
        dummy.updateMatrix();
        tiers[t].setMatrixAt(i, dummy.matrix);
        tiers[t].setColorAt(i, colTmp);

        dummy.position.set(p.x, p.y + (tierY[t] + capOffset[t]) * p.scale, p.z);
        dummy.updateMatrix();
        caps[t].setMatrixAt(i, dummy.matrix);
      }
    }

    trunks.instanceMatrix.needsUpdate = true;
    tiers.forEach((m) => {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
    caps.forEach((m) => (m.instanceMatrix.needsUpdate = true));
    group.add(trunks, ...tiers, ...caps);
  };

  addTreeBatch(nearPlacements, true);
  addTreeBatch(farPlacements, quality === 'ultra');

  // 2) Gerundete, schneebedeckte Felsblöcke an den Talflanken
  const rockCount = 110;
  const rockPlacements: { x: number; y: number; z: number; rx: number; ry: number; rz: number; sc: number }[] = [];
  for (let i = 0; i < rockCount; i++) {
    const dist = -20 + (i / rockCount) * (len + 90);
    const hw = terrain.getHalfWidth(dist);
    const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
    const lat = side * (hw + 14 + ((i * 23) % 44));
    if (terrain.getCliffStrength(dist, side) > 0.2 && Math.abs(lat) - hw < 22) continue;
    const x = terrain.getCenterX(dist) + lat;
    const sc = 0.75 + ((i * 19) % 100) / 72;
    const y = terrain.getHeightAt(lat, dist) - 1.25 * sc;
    rockPlacements.push({ x, y, z: -dist, rx: i * 0.4, ry: i * 0.9, rz: i * 0.2, sc });
  }
  const cliffGeo = new THREE.DodecahedronGeometry(1.9, 0);
  const cliffMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(atmo.rockColor),
    roughness: 0.92,
    flatShading: true,
  });
  const cliffs = new THREE.InstancedMesh(cliffGeo, cliffMat, Math.max(1, rockPlacements.length));
  rockPlacements.forEach((r, i) => {
    dummy.position.set(r.x, r.y, r.z);
    dummy.rotation.set(r.rx, r.ry, r.rz);
    dummy.scale.set(r.sc * 1.15, r.sc * 0.58, r.sc);
    dummy.updateMatrix();
    cliffs.setMatrixAt(i, dummy.matrix);
  });
  cliffs.count = rockPlacements.length;
  cliffs.instanceMatrix.needsUpdate = true;
  group.add(cliffs);

  return group;
}

function buildDetailedChalet(isNight: boolean): THREE.Group {
  const g = new THREE.Group();
  const woodTex = getWoodTexture();

  const wallMat = new THREE.MeshStandardMaterial({ map: woodTex, color: '#a87451', roughness: 0.86 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: '#4a2c18', roughness: 0.9 });
  const roofSnowMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.75 });
  const winMat = new THREE.MeshStandardMaterial({
    color: isNight ? '#ffd166' : '#fef3c7',
    emissive: new THREE.Color('#ffaa33'),
    emissiveIntensity: isNight ? 1.8 : 0.55,
    roughness: 0.3,
  });

  const base = new THREE.Mesh(
    new THREE.BoxGeometry(6.8, 0.9, 5.8),
    new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.9 })
  );
  base.position.y = 0.3;
  g.add(base);

  const body = new THREE.Mesh(new THREE.BoxGeometry(6.2, 3.4, 5.2), wallMat);
  body.position.y = 2.3;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  for (const side of [-1, 1]) {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.32, 6.2), darkWoodMat);
    slab.position.set(side * 1.7, 4.7, 0);
    slab.rotation.z = -side * 0.54;
    slab.castShadow = true;
    g.add(slab);

    const snowCap = new THREE.Mesh(new THREE.BoxGeometry(4.3, 0.34, 6.35), roofSnowMat);
    snowCap.position.set(side * 1.76, 4.96, 0);
    snowCap.rotation.z = -side * 0.54;
    g.add(snowCap);
  }

  const chimney = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 2.1, 0.75),
    new THREE.MeshStandardMaterial({ color: '#475569' })
  );
  chimney.position.set(1.5, 5.3, -0.8);
  g.add(chimney);

  for (const x of [-1.45, 1.45]) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.2, 0.16), darkWoodMat);
    frame.position.set(x, 2.4, 2.61);
    const win = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.96, 0.2), winMat);
    win.position.set(x, 2.4, 2.62);
    g.add(frame, win);

    const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.0, 1.1), winMat);
    sideWin.position.set(x > 0 ? 3.12 : -3.12, 2.4, 0);
    g.add(sideWin);
  }

  const glowSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: getSoftGlowTexture(),
      color: '#ffbe55',
      transparent: true,
      opacity: isNight ? 0.85 : 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  glowSprite.position.set(0, 2.9, 3.1);
  glowSprite.scale.set(2.4, 2.4, 1);
  g.add(glowSprite);

  for (let r = 0; r < 2; r++) {
    for (let k = 0; k < 3; k++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.1, 10), darkWoodMat);
      log.rotation.x = Math.PI / 2;
      log.position.set(-3.35, 0.85 + r * 0.26, -1.2 + k * 0.32);
      g.add(log);
    }
  }

  return g;
}

function buildFloodlightMasts(
  terrain: TerrainMath
): { group: THREE.Group; lightTargets: THREE.Vector3[] } {
  const group = new THREE.Group();
  const lightTargets: THREE.Vector3[] = [];
  const len = terrain.slope.length;
  const glowTex = getSoftGlowTexture();

  const poleMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.65, roughness: 0.38 });
  const lampMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    emissive: new THREE.Color('#ffe8b3'),
    emissiveIntensity: 2.2,
  });

  const coneMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color('#fff0cc') },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vViewNormal;
      void main() {
        vUv = uv;
        vViewNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vViewNormal;
      void main() {
        float fadeY = smoothstep(0.0, 0.78, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
        float edgeFade = pow(abs(vViewNormal.z), 1.5);
        float alpha = fadeY * edgeFade * 0.2;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });

  const snowPoolMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    color: '#ffe8b8',
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const mastStep = 52;
  let index = 0;
  for (let dist = 18; dist <= len - 15; dist += mastStep) {
    const side = index % 2 === 0 ? -1 : 1;
    index++;
    const hw = terrain.getHalfWidth(dist);
    const lat = side * (hw + 2.8);
    const cx = terrain.getCenterX(dist);
    const x = cx + lat;
    const y = terrain.getHeightAt(lat, dist);
    const z = -dist;

    const mast = new THREE.Group();
    mast.position.set(x, y, z);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.3, 13.0, 14), poleMat);
    pole.position.y = 6.3;
    mast.add(pole);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.75, 0.58), poleMat);
    arm.position.set(-side * 0.85, 12.6, 0);
    arm.rotation.z = side * 0.44;
    mast.add(arm);

    const bulb = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.48, 0.62), lampMat);
    bulb.position.copy(arm.position);
    bulb.rotation.copy(arm.rotation);
    mast.add(bulb);

    const flare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: '#fff1c9',
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    flare.position.set(-side * 1.1, 12.5, 0);
    flare.scale.set(5.5, 5.5, 1);
    mast.add(flare);

    const cone = new THREE.Mesh(new THREE.ConeGeometry(7.8, 16.5, 20, 1, true), coneMat);
    cone.position.set(-side * 4.2, 5.2, 0);
    cone.rotation.z = side * 0.44;
    mast.add(cone);

    group.add(mast);

    const pool = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), snowPoolMat);
    pool.rotation.x = -Math.PI / 2;
    const poolY = terrain.getHeightAt(side * (hw * 0.35), dist) + 0.08;
    pool.position.set(cx + side * (hw * 0.35), poolY, z);
    group.add(pool);

    lightTargets.push(new THREE.Vector3(cx - side * 1.5, terrain.getHeightAt(0, dist) + 8.5, z));
  }

  return { group, lightTargets };
}

function buildChristmasDecor(terrain: TerrainMath): THREE.Group {
  const group = new THREE.Group();
  const len = terrain.slope.length;
  const glowTex = getSoftGlowTexture();
  const woodTex = getWoodTexture();

  const bulbColors = ['#ff3b30', '#ffd60a', '#34c759', '#38bdf8'];
  const bulbMats = bulbColors.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        emissive: new THREE.Color(c),
        emissiveIntensity: 1.9,
        roughness: 0.2,
      })
  );
  const wireMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.7 });
  const poleMat = new THREE.MeshStandardMaterial({ map: woodTex, color: '#8a5233', roughness: 0.85 });

  for (let dist = 88; dist < len - 60; dist += 100) {
    const hw = terrain.getHalfWidth(dist);
    const cx = terrain.getCenterX(dist);
    const yL = terrain.getHeightAt(-hw - 1.6, dist);
    const yR = terrain.getHeightAt(hw + 1.6, dist);

    const arch = new THREE.Group();
    const pL = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 7.6, 12), poleMat);
    pL.position.set(cx - hw - 1.6, yL + 3.6, -dist);
    const pR = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 7.6, 12), poleMat);
    pR.position.set(cx + hw + 1.6, yR + 3.6, -dist);
    arch.add(pL, pR);

    const span = (hw + 1.6) * 2;
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, span, 10), wireMat);
    cable.position.set(cx, (yL + yR) * 0.5 + 7.1, -dist);
    cable.rotation.z = Math.PI / 2;
    arch.add(cable);

    const bulbs = 11;
    for (let b = 0; b < bulbs; b++) {
      const frac = -0.9 + (b / (bulbs - 1)) * 1.8;
      const bx = cx + frac * (hw + 1.1);
      const sag = (1 - frac * frac) * 0.95;
      const by = (yL + yR) * 0.5 + 7.05 - sag;
      const colHex = bulbColors[b % bulbColors.length];
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 12), bulbMats[b % bulbMats.length]);
      bulb.position.set(bx, by, -dist);
      arch.add(bulb);

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: colHex,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      halo.position.copy(bulb.position);
      halo.scale.set(1.5, 1.5, 1);
      arch.add(halo);
    }

    group.add(arch);
  }

  const buildMegaTree = (x: number, y: number, z: number) => {
    const greenMat = new THREE.MeshStandardMaterial({ color: '#14532d', roughness: 0.84 });
    const snowMat = new THREE.MeshStandardMaterial({ color: '#f1f8ff', roughness: 0.72 });
    const tree = buildSingleSnowPine(poleMat, greenMat, snowMat);
    tree.position.set(x, y, z);
    tree.scale.setScalar(1.45);

    for (let t = 0; t < 3; t++) {
      const r = 1.65 - t * 0.36;
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2 + t * 0.5;
        const orb = new THREE.Mesh(
          new THREE.SphereGeometry(0.16, 14, 12),
          bulbMats[(k + t) % bulbMats.length]
        );
        orb.position.set(Math.cos(ang) * r, 1.45 + t * 1.1, Math.sin(ang) * r);
        tree.add(orb);
      }
    }

    const star = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.38, 0),
      new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: new THREE.Color('#facc15'),
        emissiveIntensity: 2.1,
      })
    );
    star.position.y = 5.95;
    tree.add(star);
    return tree;
  };

  group.add(
    buildMegaTree(
      terrain.getCenterX(8) - terrain.getHalfWidth(8) - 2.4,
      terrain.getHeightAt(-terrain.getHalfWidth(8) - 2.4, 8),
      -8
    ),
    buildMegaTree(
      terrain.getCenterX(len) + terrain.getHalfWidth(len) - 3.2,
      terrain.getHeightAt(terrain.getHalfWidth(len) - 3.2, len),
      -len + 4
    ),
    buildMegaTree(
      terrain.getCenterX(len) - terrain.getHalfWidth(len) + 3.2,
      terrain.getHeightAt(-terrain.getHalfWidth(len) + 3.2, len),
      -len + 4
    )
  );

  const booth = new THREE.Group();
  const boothLat = -terrain.getHalfWidth(len - 18) - 6.5;
  const boothX = terrain.getCenterX(len - 18) + boothLat;
  const boothY = terrain.getHeightAt(boothLat, len - 18);
  booth.position.set(boothX, boothY, -(len - 18));
  booth.rotation.y = 0.55;
  const boothBase = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.3, 2.4), poleMat);
  boothBase.position.y = 0.65;
  const boothRoof = new THREE.Mesh(
    new THREE.BoxGeometry(4.6, 0.35, 2.8),
    new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.6 })
  );
  boothRoof.position.y = 2.9;
  for (const sx of [-1.9, 1.9]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.8, 0.18), poleMat);
    p.position.set(sx, 1.4, 1.0);
    booth.add(p);
  }
  const lantern = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: '#ffcf70',
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  lantern.position.set(0, 2.3, 1.1);
  lantern.scale.set(3.2, 3.2, 1);
  booth.add(boothBase, boothRoof, lantern);
  group.add(booth);

  const giftColors = ['#ef4444', '#0ea5e9', '#22c55e', '#facc15'];
  for (let i = 0; i < 8; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const gd = len - 28 + Math.floor(i / 2) * 7;
    const hw = terrain.getHalfWidth(gd);
    const glat = side * (hw - 1.1);
    const gx = terrain.getCenterX(gd) + glat;
    const gy = terrain.getHeightAt(glat, gd);
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.95, 0.95),
      new THREE.MeshStandardMaterial({ color: giftColors[i % giftColors.length], roughness: 0.45 })
    );
    box.position.set(gx, gy + 0.45, -gd);
    box.rotation.y = i * 0.5;
    group.add(box);
  }

  return group;
}

function createCurveWarningTexture(pointRight: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, 256, 128);

  const stripeW = 24;
  for (let i = 0; i * stripeW < 256; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#dc2626' : '#ffffff';
    ctx.fillRect(i * stripeW, 0, stripeW, 14);
    ctx.fillRect(i * stripeW, 114, stripeW, 14);
  }

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const dir = pointRight ? 1 : -1;
  for (const cx of [74, 152]) {
    ctx.beginPath();
    ctx.moveTo(cx - dir * 18, 30);
    ctx.lineTo(cx + dir * 24, 64);
    ctx.lineTo(cx - dir * 18, 98);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHazardStripeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#ef4444' : '#ffffff';
    ctx.fillRect(0, i * 22, 64, 22);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ───────────────────────── Durchgehende Sicherheits-Fangnetze & Klippen-Warnschilder ─────────────────────────

/**
 * Baut ein leicht durchhängendes halbtransparentes Sicherheits-Fangnetz-Segment
 * zwischen zwei Pistenrand-Stangen (genau wie links & rechts auf Screenshot 2).
 */
function createSafetyNetSpanGeometry(
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  netHeight = 1.18,
  subSegs = 5
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const spanLen = p1.distanceTo(p2);
  const repeatU = Math.max(1, spanLen / 2.2);

  for (let i = 0; i <= subSegs; i++) {
    const t = i / subSegs;
    const x = THREE.MathUtils.lerp(p1.x, p2.x, t);
    const z = THREE.MathUtils.lerp(p1.z, p2.z, t);
    const baseY = THREE.MathUtils.lerp(p1.y, p2.y, t);
    const sag = Math.sin(t * Math.PI) * 0.08;

    positions.push(x, baseY + 0.14, z);
    positions.push(x, baseY + 0.14 + netHeight - sag, z);

    uvs.push(t * repeatU, 0);
    uvs.push(t * repeatU, 1);
  }

  for (let i = 0; i < subSegs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildFencesAndSigns(world: WorldDef, terrain: TerrainMath): THREE.Group {
  const group = new THREE.Group();
  const len = terrain.slope.length;
  const isNight = world.atmosphere.isNight;
  const woodMat = new THREE.MeshStandardMaterial({
    map: getWoodTexture(),
    color: '#8a5536',
    roughness: 0.88,
  });
  const hazardTex = createHazardStripeTexture();
  const hazardMat = new THREE.MeshStandardMaterial({
    map: hazardTex,
    roughness: 0.55,
    emissive: isNight ? new THREE.Color('#ef4444') : new THREE.Color('#000000'),
    emissiveIntensity: isNight ? 0.35 : 0,
  });

  const netPoleMat = new THREE.MeshStandardMaterial({
    color: '#991b1b',
    roughness: 0.42,
    metalness: 0.25,
  });
  const safetyNetMat = new THREE.MeshStandardMaterial({
    map: getSafetyNetTexture(),
    transparent: true,
    opacity: 0.9,
    alphaTest: 0.03,
    roughness: 0.65,
    side: THREE.DoubleSide,
    emissive: isNight ? new THREE.Color('#ef4444') : new THREE.Color('#000000'),
    emissiveIntensity: isNight ? 0.22 : 0,
  });

  // Durchgehende rot-orange Sicherheits-Fangnetze entlang beider Pistenränder –
  // gezielt unterbrochen an allen offenen Klippen-Abflugzonen und 30 m vor dem Zielbogen geöffnet,
  // damit man im Schlusssprint auch witzig neben der Ziel-Arena vorbeischießen kann!
  const stepD = 9;
  const poleGeo = new THREE.CylinderGeometry(0.038, 0.044, 1.45, 10);

  for (const side of [-1, 1] as const) {
    let prevPt: THREE.Vector3 | null = null;
    for (let d = 16; d <= len - 30; d += stepD) {
      const cliff = terrain.getCliffStrength(d, side);
      if (cliff > 0.16) {
        prevPt = null;
        continue;
      }

      const hw = terrain.getHalfWidth(d);
      const lat = side * (hw + 0.72);
      const x = terrain.getCenterX(d) + lat;
      const y = terrain.getHeightAt(lat, d);
      const z = -d;
      const curPt = new THREE.Vector3(x, y, z);

      const pole = new THREE.Mesh(poleGeo, netPoleMat);
      pole.position.set(x, y + 0.7, z);
      pole.castShadow = true;
      group.add(pole);

      if (prevPt) {
        const netGeo = createSafetyNetSpanGeometry(prevPt, curPt, 1.18, 4);
        const netMesh = new THREE.Mesh(netGeo, safetyNetMat);
        group.add(netMesh);
      }
      prevPt = curPt;
    }
  }

  // Gelb-schwarze Kurven-Warnschilder vor & entlang jeder offenen Klippen-Abbruchkante
  const texRight = createCurveWarningTexture(true);
  const texLeft = createCurveWarningTexture(false);
  const warnMatRight = new THREE.MeshStandardMaterial({
    map: texRight,
    emissive: isNight ? new THREE.Color('#facc15') : new THREE.Color('#000000'),
    emissiveMap: isNight ? texRight : null,
    emissiveIntensity: isNight ? 0.65 : 0,
    roughness: 0.42,
  });
  const warnMatLeft = new THREE.MeshStandardMaterial({
    map: texLeft,
    emissive: isNight ? new THREE.Color('#facc15') : new THREE.Color('#000000'),
    emissiveMap: isNight ? texLeft : null,
    emissiveIntensity: isNight ? 0.65 : 0,
    roughness: 0.42,
  });

  for (const z of terrain.cliffZones) {
    const pointRight = z.side === -1;
    const mat = pointRight ? warnMatRight : warnMatLeft;
    const signDists: number[] = [Math.max(45, z.distStart - 20)];
    const startInline = z.distStart + 8;
    const endInline = z.distEnd - 8;
    for (let k = 0; k < 4; k++) {
      const frac = k / 3;
      signDists.push(startInline + (endInline - startInline) * frac);
    }

    for (const sd of signDists) {
      const hw = terrain.getHalfWidth(sd);
      const lat = z.side * (hw + 0.75);
      const sx = terrain.getCenterX(sd) + lat;
      const sy = terrain.getHeightAt(lat, sd);

      const postGrp = new THREE.Group();
      postGrp.position.set(sx, sy, -sd);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 2.35, 12), hazardMat);
      pole.position.y = 1.15;
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.92, 0.1), mat);
      board.position.y = 2.05;
      board.rotation.y = z.side * -0.42;
      postGrp.add(pole, board);
      group.add(postGrp);
    }
  }

  // Entfernungs-Schilder bis ins Ziel (500 m, 250 m, 100 m)
  const markers = [500, 250, 100];
  for (const rem of markers) {
    const d = len - rem;
    if (d < 90) continue;
    const hw = terrain.getHalfWidth(d);
    const lat = -(hw + 2.1);
    const x = terrain.getCenterX(d) + lat;
    const y = terrain.getHeightAt(lat, d);

    const signPost = new THREE.Group();
    signPost.position.set(x, y, -d);

    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.085, 2.8, 12), woodMat);
    p.position.y = 1.4;
    const boardTex = createSignTexture(
      `${rem} m`,
      getPack().signs3d.distToFinish,
      '#0f172a',
      '#fde047'
    );
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 1.0, 0.12),
      new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.45 })
    );
    board.position.y = 2.55;
    board.rotation.y = 0.25;
    signPost.add(p, board);
    group.add(signPost);
  }

  return group;
}

function buildStartAndFinish(world: WorldDef, terrain: TerrainMath): {
  group: THREE.Group;
  finishAnchor: THREE.Vector3;
} {
  const group = new THREE.Group();
  const len = terrain.slope.length;

  const startCx = terrain.getCenterX(0);
  const startY = terrain.getHeightAt(0, 0);
  const woodMat = new THREE.MeshStandardMaterial({
    map: getWoodTexture(),
    color: '#8a5233',
    roughness: 0.85,
  });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.75 });

  const startGate = new THREE.Group();
  startGate.position.set(startCx, startY, 0);
  for (const sx of [-4.4, 4.4]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 4.8, 0.5), woodMat);
    post.position.set(sx, 2.4, 0);
    startGate.add(post);
  }
  const signs3d = getPack().signs3d;
  const worldName = getWorldText(world.id).name;
  const startBannerTex = createSignTexture(
    'SKI OR RYE',
    `${worldName.toUpperCase()} · ${signs3d.startSuffix}`,
    world.accentHex
  );
  const header = new THREE.Mesh(
    new THREE.BoxGeometry(9.6, 1.75, 0.65),
    new THREE.MeshStandardMaterial({ map: startBannerTex, roughness: 0.4 })
  );
  header.position.set(0, 4.4, 0);
  startGate.add(header);
  const sRoof = new THREE.Mesh(new THREE.BoxGeometry(10.3, 0.48, 1.9), roofMat);
  sRoof.position.set(0, 5.45, 0);
  startGate.add(sRoof);
  group.add(startGate);

  const finCx = terrain.getCenterX(len);
  const finY = terrain.getHeightAt(0, len);
  const finishArch = new THREE.Group();
  finishArch.position.set(finCx, finY, -len);

  const archColor = new THREE.MeshStandardMaterial({
    color: '#dc2626',
    emissive: world.atmosphere.isNight ? new THREE.Color('#dc2626') : new THREE.Color('#000000'),
    emissiveIntensity: world.atmosphere.isNight ? 0.5 : 0,
  });
  const whiteMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.4 });

  for (const sx of [-7.6, 7.6]) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.56, 6.6, 20), archColor);
    pillar.position.set(sx, 3.3, 0);
    finishArch.add(pillar);
  }

  const finishTex = createSignTexture(
    `${signs3d.finishPrefix} · SKI OR RYE`,
    signs3d.finishSub,
    '#dc2626'
  );
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(16.4, 2.2, 0.72),
    new THREE.MeshStandardMaterial({ map: finishTex, roughness: 0.35 })
  );
  banner.position.set(0, 6.3, 0);
  finishArch.add(banner);

  for (let c = -6; c <= 6; c++) {
    const tile = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.55, 0.78),
      c % 2 === 0 ? whiteMat : new THREE.MeshStandardMaterial({ color: '#0f172a' })
    );
    tile.position.set(c * 1.15, 5.15, 0);
    finishArch.add(tile);
  }

  const finLine = new THREE.Mesh(new THREE.BoxGeometry(14.8, 0.06, 1.5), archColor);
  finLine.position.set(0, 0.05, 0);
  finishArch.add(finLine);

  group.add(finishArch);

  return {
    group,
    finishAnchor: new THREE.Vector3(finCx, finY + 7.5, -(len + 10)),
  };
}

function buildFinishSpectatorArena(
  world: WorldDef,
  terrain: TerrainMath
): {
  group: THREE.Group;
  update: (dt: number, elapsed: number) => void;
} {
  const group = new THREE.Group();
  const len = terrain.slope.length;
  const isNight = world.atmosphere.isNight;
  const woodTex = getWoodTexture();
  const glowTex = getSoftGlowTexture();

  const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, color: '#8c5837', roughness: 0.86 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: '#4a2c18', roughness: 0.9 });
  const snowRoofMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.74 });
  const steelMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.6, roughness: 0.38 });
  const orangeWheelMat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.42, metalness: 0.2 });
  const padRedMat = new THREE.MeshStandardMaterial({
    color: '#dc2626',
    emissive: isNight ? new THREE.Color('#dc2626') : new THREE.Color('#000000'),
    emissiveIntensity: isNight ? 0.22 : 0,
    roughness: 0.52,
  });
  const padBlueMat = new THREE.MeshStandardMaterial({
    color: '#1d4ed8',
    emissive: isNight ? new THREE.Color('#1d4ed8') : new THREE.Color('#000000'),
    emissiveIntensity: isNight ? 0.22 : 0,
    roughness: 0.52,
  });

  const placeAt = (lat: number, dist: number): THREE.Vector3 => {
    const x = terrain.getCenterX(dist) + lat;
    const y = terrain.getHeightAt(lat, dist);
    return new THREE.Vector3(x, y, -dist);
  };

  // ── 1) Hufeisenförmige gepolsterte Zielraum-Bande rund um die Bremszone ──
  const corralPtsLeft: [number, number][] = [
    [-7.8, len + 0.6],
    [-9.2, len + 5.5],
    [-9.6, len + 11.0],
    [-8.8, len + 16.5],
    [-6.8, len + 20.5],
  ];
  const corralPtsRight: [number, number][] = corralPtsLeft.map(([lat, d]) => [-lat, d]);
  const corralBackPts: [number, number][] = [
    [-6.8, len + 20.5],
    [-3.4, len + 21.2],
    [0, len + 21.4],
    [3.4, len + 21.2],
    [6.8, len + 20.5],
  ];

  const addBarrierChain = (pts: [number, number][], startIdx = 0) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = placeAt(pts[i][0], pts[i][1]);
      const p2 = placeAt(pts[i + 1][0], pts[i + 1][1]);
      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      const segLen = p1.distanceTo(p2);
      const yaw = Math.atan2(p2.x - p1.x, p2.z - p1.z);

      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 1.12, 10), darkWoodMat);
      post.position.set(p1.x, p1.y + 0.56, p1.z);
      group.add(post);

      const pad = new THREE.Mesh(
        new THREE.BoxGeometry(0.26, 0.78, segLen + 0.08),
        (i + startIdx) % 2 === 0 ? padRedMat : padBlueMat
      );
      pad.position.set(mid.x, mid.y + 0.56, mid.z);
      pad.rotation.y = yaw;
      pad.castShadow = true;
      group.add(pad);
    }
  };
  addBarrierChain(corralPtsLeft, 0);
  addBarrierChain(corralPtsRight, 1);
  addBarrierChain(corralBackPts, 0);

  // Großes Arena-Willkommensschild an der Ziel-Rückbande
  const backCenter = placeAt(0, len + 21.45);
  const arenaBannerTex = createSignTexture(
    'SKI OR RYE · ZIEL-ARENA',
    '🍻 APRÈS-SKI HÜTTE   ·   🚡 SCHLEPPLIFT',
    '#0f172a',
    '#fde047'
  );
  const arenaBoard = new THREE.Mesh(
    new THREE.BoxGeometry(7.2, 1.15, 0.16),
    new THREE.MeshStandardMaterial({
      map: arenaBannerTex,
      emissive: isNight ? new THREE.Color('#fde047') : new THREE.Color('#000000'),
      emissiveMap: isNight ? arenaBannerTex : null,
      emissiveIntensity: isNight ? 0.45 : 0,
      roughness: 0.4,
    })
  );
  arenaBoard.position.set(backCenter.x, backCenter.y + 1.42, backCenter.z);
  group.add(arenaBoard);

  // Festliche Lichterketten über die Zuschauer-Arena gespannt
  const bulbColors = ['#fde047', '#ff595e', '#38bdf8', '#4ade80'];
  const bulbMats = bulbColors.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        emissive: new THREE.Color(c),
        emissiveIntensity: 1.9,
      })
  );
  const garlandSpans: [[number, number, number], [number, number, number]][] = [
    [[-7.6, len, 5.8], [-12.8, len + 11.5, 4.4]],
    [[7.6, len, 5.8], [13.2, len + 13.0, 4.5]],
  ];
  garlandSpans.forEach(([aSpec, bSpec], sIdx) => {
    const a = placeAt(aSpec[0], aSpec[1]);
    a.y += aSpec[2];
    const b = placeAt(bSpec[0], bSpec[1]);
    b.y += bSpec[2];
    for (let k = 1; k <= 7; k++) {
      const f = k / 8;
      const px = THREE.MathUtils.lerp(a.x, b.x, f);
      const pz = THREE.MathUtils.lerp(a.z, b.z, f);
      const sag = Math.sin(f * Math.PI) * 0.65;
      const py = THREE.MathUtils.lerp(a.y, b.y, f) - sag;
      const bm = bulbMats[(k + sIdx) % bulbMats.length];
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 8), bm);
      bulb.position.set(px, py, pz);
      group.add(bulb);
    }
  });

  // ── 2) LINKS: Après-Ski Almhütte, Rot-Weiße Schirmbar, Feuerschale & Skiständer ──
  const schirmPos = placeAt(-12.6, len + 11.5);
  const bar = new THREE.Group();
  bar.position.copy(schirmPos);

  const counter = new THREE.Mesh(new THREE.CylinderGeometry(2.45, 2.25, 1.12, 8), woodMat);
  counter.position.y = 0.56;
  counter.castShadow = true;
  const counterTop = new THREE.Mesh(
    new THREE.CylinderGeometry(2.7, 2.7, 0.15, 8),
    new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.45 })
  );
  counterTop.position.y = 1.18;
  const umbrellaPole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 4.6, 10), steelMat);
  umbrellaPole.position.y = 2.3;

  const umbrella = new THREE.Group();
  umbrella.position.y = 4.4;
  for (let s = 0; s < 8; s++) {
    const seg = new THREE.Mesh(
      new THREE.ConeGeometry(3.65, 1.3, 8, 1, false, (s * Math.PI) / 4, Math.PI / 4),
      new THREE.MeshStandardMaterial({
        color: s % 2 === 0 ? '#dc2626' : '#f8fafc',
        roughness: 0.55,
        side: THREE.DoubleSide,
      })
    );
    seg.castShadow = true;
    umbrella.add(seg);
  }

  for (let b = 0; b < 12; b++) {
    const ang = (b / 12) * Math.PI * 2;
    const col = bulbColors[b % bulbColors.length];
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 7, 7),
      bulbMats[b % bulbMats.length]
    );
    bulb.position.set(Math.cos(ang) * 3.5, 3.74, Math.sin(ang) * 3.5);
    bar.add(bulb);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: col,
        transparent: true,
        opacity: isNight ? 0.72 : 0.35,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    halo.position.copy(bulb.position);
    halo.scale.set(1.15, 1.15, 1);
    bar.add(halo);
  }

  // Dampfender Kupfer-Jagertee-Kessel auf dem Schirmbar-Tresen
  const kettle = new THREE.Mesh(
    new THREE.SphereGeometry(0.38, 12, 10),
    new THREE.MeshStandardMaterial({ color: '#d97706', metalness: 0.75, roughness: 0.25 })
  );
  kettle.position.set(0.95, 1.56, 0.85);
  bar.add(counter, counterTop, umbrellaPole, umbrella, kettle);
  group.add(bar);

  // Gemütliche Après-Ski Hütte dahinter
  const hutPos = placeAt(-16.2, len + 21.5);
  const hut = buildDetailedChalet(isNight);
  hut.position.set(hutPos.x, hutPos.y - 0.25, hutPos.z);
  hut.rotation.y = 0.64;
  const hutSignTex = createSignTexture('APRÈS-SKI HÜTTE', 'JAGERTEE & KINDERPUNSCH', '#7c2d12', '#fde047');
  const hutSign = new THREE.Mesh(
    new THREE.BoxGeometry(3.8, 0.78, 0.12),
    new THREE.MeshStandardMaterial({ map: hutSignTex, roughness: 0.42 })
  );
  hutSign.position.set(0, 3.85, 2.72);
  hut.add(hutSign);
  group.add(hut);

  // Holz-Skiständer mit bunt geparkten Skiern der Zuschauer
  const rackPos = placeAt(-12.2, len + 17.6);
  const skiRack = new THREE.Group();
  skiRack.position.copy(rackPos);
  skiRack.rotation.y = 0.45;
  for (const sx of [-1.35, 1.35]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.15, 0.14), darkWoodMat);
    leg.position.set(sx, 0.57, 0);
    skiRack.add(leg);
  }
  const rail = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.12, 0.16), woodMat);
  rail.position.y = 0.92;
  skiRack.add(rail);
  const parkedSkiColors = ['#fde047', '#ef4444', '#38bdf8', '#22c55e', '#f97316', '#ec4899'];
  parkedSkiColors.forEach((hex, idx) => {
    const skiMat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.32, metalness: 0.15 });
    const bx = -1.08 + idx * 0.43;
    for (const pairOff of [-0.055, 0.055]) {
      const skiMesh = new THREE.Mesh(new THREE.BoxGeometry(0.085, 1.68, 0.025), skiMat);
      skiMesh.position.set(bx + pairOff, 0.84, 0.08);
      skiMesh.rotation.x = -0.12;
      skiRack.add(skiMesh);
    }
  });
  group.add(skiRack);

  // Lodernde Feuerschale zwischen Hütte, Schirmbar & Zuschauern
  const firePos = placeAt(-9.8, len + 18.8);
  const firePit = new THREE.Group();
  firePit.position.copy(firePos);
  const stoneMat = new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.9 });
  for (let r = 0; r < 9; r++) {
    const ang = (r / 9) * Math.PI * 2;
    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22, 0), stoneMat);
    stone.position.set(Math.cos(ang) * 0.82, 0.14, Math.sin(ang) * 0.82);
    firePit.add(stone);
  }
  const flameColors = ['#ff5a1f', '#ff9800', '#fde047'];
  const flames: THREE.Mesh[] = [];
  for (let f = 0; f < 3; f++) {
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.34 - f * 0.07, 1.1 - f * 0.16, 7),
      new THREE.MeshBasicMaterial({ color: flameColors[f], transparent: true, opacity: 0.9 })
    );
    flame.position.set((f - 1) * 0.1, 0.52 + f * 0.08, 0);
    firePit.add(flame);
    flames.push(flame);
  }
  const fireGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: '#ff9436',
      transparent: true,
      opacity: isNight ? 0.9 : 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  fireGlow.position.set(0, 0.85, 0);
  fireGlow.scale.set(3.4, 3.4, 1);
  firePit.add(fireGlow);
  group.add(firePit);

  // ── 3) RECHTS: Schlepplift-Talstation mit drehender Umlenkscheibe & Liftseil bergauf ──
  const stationDist = len + 13.0;
  const stationLat = 13.4;
  const stPos = placeAt(stationLat, stationDist);
  const liftStation = new THREE.Group();
  liftStation.position.copy(stPos);

  // Liftwärter-Häuschen direkt neben der Umlenkscheibe
  const booth = new THREE.Group();
  booth.position.set(3.4, 0, 1.4);
  booth.rotation.y = -0.45;
  const boothBody = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.7, 2.6), woodMat);
  boothBody.position.y = 1.35;
  boothBody.castShadow = true;
  const boothRoof = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.28, 3.05), darkWoodMat);
  boothRoof.position.y = 2.82;
  boothRoof.rotation.z = -0.14;
  const boothSnow = new THREE.Mesh(new THREE.BoxGeometry(3.32, 0.22, 3.12), snowRoofMat);
  boothSnow.position.y = 3.0;
  boothSnow.rotation.z = -0.14;
  const boothWin = new THREE.Mesh(
    new THREE.BoxGeometry(1.45, 0.95, 0.16),
    new THREE.MeshStandardMaterial({
      color: '#fde68a',
      emissive: new THREE.Color('#ffaa33'),
      emissiveIntensity: isNight ? 1.8 : 0.55,
    })
  );
  boothWin.position.set(-0.2, 1.58, -1.26);
  const liftSignTex = createSignTexture('SCHLEPPLIFT', 'TALSTATION · EINSTIEG ↑', '#1e3a8a', '#facc15');
  const liftSign = new THREE.Mesh(
    new THREE.BoxGeometry(2.75, 0.72, 0.12),
    new THREE.MeshStandardMaterial({ map: liftSignTex, roughness: 0.4 })
  );
  liftSign.position.set(0, 3.45, -1.1);
  booth.add(boothBody, boothRoof, boothSnow, boothWin, liftSign);
  liftStation.add(booth);

  // Stahl-Portalrahmen & große drehende orangefarbene Umlenkscheibe
  const wheelHeight = 3.85;
  for (const pz of [-1.4, 1.4]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, wheelHeight + 0.35, 10), steelMat);
    leg.position.set(0, (wheelHeight + 0.35) * 0.5, pz);
    leg.castShadow = true;
    liftStation.add(leg);
  }
  const topBeam = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.32, 3.4), steelMat);
  topBeam.position.set(0, wheelHeight + 0.32, 0);
  liftStation.add(topBeam);

  const bullwheel = new THREE.Group();
  bullwheel.position.set(0, wheelHeight, 0);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.13, 12, 28), orangeWheelMat);
  rim.rotation.x = Math.PI / 2;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.32, 14), steelMat);
  bullwheel.add(rim, hub);
  for (let sp = 0; sp < 6; sp++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.1, 0.12), orangeWheelMat);
    spoke.rotation.y = (sp * Math.PI) / 6;
    bullwheel.add(spoke);
  }
  liftStation.add(bullwheel);

  // Kleines Holz-Einstiegsgatter unter der Umlenkscheibe
  for (const gx of [-1.75, 0.55]) {
    const fence = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.9, 3.2), woodMat);
    fence.position.set(gx, 0.45, -1.8);
    liftStation.add(fence);
  }
  group.add(liftStation);

  // Erste Schlepplift-Stütze am rechten Hang oberhalb des Ziels + gespannte Förderseile
  const upperDist = len - 34;
  const upperLat = terrain.getHalfWidth(upperDist) + 7.5;
  const upPos = placeAt(upperLat, upperDist);
  const pylonHeight = 4.65;
  const pylon = new THREE.Group();
  pylon.position.copy(upPos);
  const pMast = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.32, pylonHeight + 0.7, 10), steelMat);
  pMast.position.y = (pylonHeight + 0.7) * 0.5;
  const pCross = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.22, 0.24), steelMat);
  pCross.position.y = pylonHeight;
  pylon.add(pMast, pCross);
  const pulleyWheels: THREE.Mesh[] = [];
  for (const sx of [-1.5, 1.5]) {
    const pw = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.14, 14), orangeWheelMat);
    pw.rotation.z = Math.PI / 2;
    pw.position.set(sx, pylonHeight, 0);
    pylon.add(pw);
    pulleyWheels.push(pw);
  }
  group.add(pylon);

  const cableMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.75, roughness: 0.3 });
  const movingTBars: { mesh: THREE.Group; a: THREE.Vector3; b: THREE.Vector3; t: number; speed: number }[] = [];

  for (const trackSide of [-1, 1] as const) {
    const offset = trackSide * 1.52;
    const cStart = new THREE.Vector3(stPos.x + offset, stPos.y + wheelHeight, stPos.z);
    const cEnd = new THREE.Vector3(upPos.x + offset, upPos.y + pylonHeight, upPos.z);
    const cVec = cEnd.clone().sub(cStart);
    const cLen = cVec.length();
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, cLen, 8), cableMat);
    cable.position.copy(cStart).addScaledVector(cVec, 0.5);
    cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), cVec.clone().normalize());
    group.add(cable);

    // Fahrende Schleppbügel am Seil
    for (let bIdx = 0; bIdx < 2; bIdx++) {
      const tbar = new THREE.Group();
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.35, 8), steelMat);
      rod.position.y = -1.18;
      const barCross = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.045, 0.92, 8),
        trackSide < 0 ? padRedMat : orangeWheelMat
      );
      barCross.rotation.z = Math.PI / 2;
      barCross.position.y = -2.35;
      tbar.add(rod, barCross);
      group.add(tbar);
      movingTBars.push({
        mesh: tbar,
        a: trackSide < 0 ? cStart : cEnd,
        b: trackSide < 0 ? cEnd : cStart,
        t: bIdx * 0.5 + (trackSide < 0 ? 0.12 : 0.34),
        speed: 0.11,
      });
    }
  }

  return {
    group,
    update: (dt: number, elapsed: number) => {
      bullwheel.rotation.y += dt * 1.35;
      for (const pw of pulleyWheels) {
        pw.rotation.x += dt * 3.2;
      }
      for (const tb of movingTBars) {
        tb.t = (tb.t + dt * tb.speed) % 1;
        tb.mesh.position.lerpVectors(tb.a, tb.b, tb.t);
        tb.mesh.rotation.z = Math.sin(elapsed * 3.4 + tb.t * 8) * 0.07;
      }
      flames.forEach((fl, idx) => {
        const s = 0.84 + Math.sin(elapsed * 12 + idx * 2.1) * 0.22;
        fl.scale.set(1, s, 1);
        fl.rotation.z = Math.sin(elapsed * 9 + idx) * 0.14;
      });
    },
  };
}

function buildScenicGondolas(
  terrain: TerrainMath
): { group: THREE.Group; cabins: { mesh: THREE.Group; t: number; speed: number; dist: number }[] } {
  const group = new THREE.Group();
  const cabins: { mesh: THREE.Group; t: number; speed: number; dist: number }[] = [];
  const len = terrain.slope.length;

  const cableMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.5 });
  const cabinColors = ['#ef4444', '#facc15', '#0ea5e9'];
  const cableHeights = [len * 0.32, len * 0.68];

  cableHeights.forEach((d, lineIdx) => {
    const cx = terrain.getCenterX(d);
    const y = terrain.getBaseElevation(d) + 34;
    const span = 220;

    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, span, 10), cableMat);
    wire.rotation.z = Math.PI / 2;
    wire.position.set(cx, y, -d);
    group.add(wire);

    for (let c = 0; c < 2; c++) {
      const cab = new THREE.Group();
      const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 10), cableMat);
      hanger.position.y = -1.1;
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(2.6, 2.1, 2.0),
        new THREE.MeshStandardMaterial({
          color: cabinColors[(lineIdx + c) % cabinColors.length],
          roughness: 0.45,
        })
      );
      body.position.y = -2.6;
      const win = new THREE.Mesh(
        new THREE.BoxGeometry(2.7, 0.85, 1.4),
        new THREE.MeshStandardMaterial({
          color: '#fef08a',
          emissive: new THREE.Color('#fde047'),
          emissiveIntensity: 0.4,
        })
      );
      win.position.y = -2.35;
      cab.add(hanger, body, win);
      cab.position.set(cx, y, -d);
      group.add(cab);
      cabins.push({
        mesh: cab,
        t: c * 0.5 + lineIdx * 0.2,
        speed: 0.035 * (lineIdx === 0 ? 1 : -1),
        dist: d,
      });
    }
  });

  return { group, cabins };
}

// ───────────────────────── Eingezeichnete Slalom-Ideallinie & Schmale Slalom-Tore ─────────────────────────

function buildIdealLineRibbon(world: WorldDef, terrain: TerrainMath): THREE.Mesh {
  const len = terrain.slope.length;
  const step = 1.0;
  const startD = 3;
  const endD = len;
  const sampleCount = Math.floor((endD - startD) / step) + 1;

  const centerPts: THREE.Vector3[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const d = Math.min(endD, startD + i * step);
    const lat = terrain.getIdealLineLateral(d);
    const x = terrain.getCenterX(d) + lat;
    const z = -d;
    const y = terrain.getHeightAt(lat, d) + 0.042;
    centerPts.push(new THREE.Vector3(x, y, z));
  }

  const halfW = 0.34;
  const positions = new Float32Array(sampleCount * 2 * 3);
  const uvs = new Float32Array(sampleCount * 2 * 2);
  const indices: number[] = [];

  let arcLen = 0;
  for (let i = 0; i < sampleCount; i++) {
    const p = centerPts[i];
    if (i > 0) {
      arcLen += p.distanceTo(centerPts[i - 1]);
    }
    const prev = centerPts[Math.max(0, i - 1)];
    const next = centerPts[Math.min(sampleCount - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const invLen = 1 / Math.max(0.001, Math.hypot(dx, dz));
    // Senkrechter Seitenvektor in der XZ-Ebene
    const nx = -dz * invLen;
    const nz = dx * invLen;

    const lx = p.x - nx * halfW;
    const lz = p.z - nz * halfW;
    const ly = terrain.getHeightAtWorld(lx, lz) + 0.042;

    const rx = p.x + nx * halfW;
    const rz = p.z + nz * halfW;
    const ry = terrain.getHeightAtWorld(rx, rz) + 0.042;

    const vIdx = i * 2;
    positions[vIdx * 3] = lx;
    positions[vIdx * 3 + 1] = ly;
    positions[vIdx * 3 + 2] = lz;

    positions[(vIdx + 1) * 3] = rx;
    positions[(vIdx + 1) * 3 + 1] = ry;
    positions[(vIdx + 1) * 3 + 2] = rz;

    // Negatives V entlang der Strecke lässt die Chevrons talwärts zeigen
    const vCoord = -arcLen / 4.2;
    uvs[vIdx * 2] = 0;
    uvs[vIdx * 2 + 1] = vCoord;
    uvs[(vIdx + 1) * 2] = 1;
    uvs[(vIdx + 1) * 2 + 1] = vCoord;

    if (i < sampleCount - 1) {
      const a = vIdx;
      const b = vIdx + 1;
      const c = vIdx + 2;
      const dIdx = vIdx + 3;
      indices.push(a, c, b, b, c, dIdx);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const isNight = world.atmosphere.isNight;
  const mat = new THREE.MeshBasicMaterial({
    map: getIdealLineTexture(),
    color: isNight ? '#5eead4' : '#0d9488',
    transparent: true,
    opacity: isNight ? 0.86 : 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 2;
  return mesh;
}

function buildGameplayProps(
  world: WorldDef,
  terrain: TerrainMath
): {
  group: THREE.Group;
  gateVisuals: Map<number, GateVisual>;
  obstacleVisuals: Map<number, ObstacleVisual>;
} {
  const group = new THREE.Group();
  const gateVisuals = new Map<number, GateVisual>();
  const obstacleVisuals = new Map<number, ObstacleVisual>();
  const isNight = world.atmosphere.isNight;
  const isChristmas = world.id === 'weihnachten';
  const candyTex = isChristmas ? getCandyCaneTexture() : null;

  // 1) Echte Torfahnen (~Skifahrer-Breite: eine gespannte Fahne zwischen zwei Kippstangen!)
  // Steht das Tor rechts, carvt man rechts außen herum; steht es links, carvt man links außen vorbei!
  const flexJointMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.5 });
  const tipWhiteMat = new THREE.MeshStandardMaterial({
    color: '#f8fafc',
    emissive: isNight ? new THREE.Color('#e2e8f0') : new THREE.Color('#000000'),
    emissiveIntensity: isNight ? 0.35 : 0,
    roughness: 0.3,
  });

  for (const g of terrain.gates) {
    const gateGroup = new THREE.Group();
    const baseHex = g.colorType === 'red' ? '#dc2626' : '#1d56d8';
    const baseColor = new THREE.Color(baseHex);
    const poleColor = g.colorType === 'red' ? '#dc2626' : '#1d4ed8';

    const poleMat = new THREE.MeshStandardMaterial({
      color: isChristmas && g.colorType === 'red' ? '#ffffff' : poleColor,
      map: isChristmas && g.colorType === 'red' ? candyTex : null,
      emissive: isNight ? baseColor : new THREE.Color('#000000'),
      emissiveIntensity: isNight ? 0.62 : 0,
      roughness: 0.26,
      metalness: 0.18,
    });

    const bannerTex = getGateBannerTexture(g.colorType);
    const bannerMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ffffff'),
      map: bannerTex,
      emissive: isNight ? baseColor : new THREE.Color('#000000'),
      emissiveIntensity: isNight ? 0.5 : 0,
      transparent: true,
      opacity: 0.94,
      roughness: 0.44,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    const hw = g.width * 0.5;
    const yL = terrain.getHeightAt(g.lateralOffset - hw, g.dist);
    const yR = terrain.getHeightAt(g.lateralOffset + hw, g.dist);
    const poleHeight = 2.28;

    const leftPole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.042, poleHeight, 14),
      poleMat
    );
    leftPole.position.set(g.worldX - hw, yL + poleHeight * 0.5, g.worldZ);
    leftPole.castShadow = true;

    const rightPole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.042, poleHeight, 14),
      poleMat.clone()
    );
    rightPole.position.set(g.worldX + hw, yR + poleHeight * 0.5, g.worldZ);
    rightPole.castShadow = true;

    // Schwarze Kippgelenk-Manschetten im Schnee + weiße Spitzenkappen
    for (const [px, py] of [
      [g.worldX - hw, yL],
      [g.worldX + hw, yR],
    ]) {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.07, 0.16, 14), flexJointMat);
      collar.position.set(px, py + 0.075, g.worldZ);
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.2, 12), tipWhiteMat);
      tip.position.set(px, py + poleHeight - 0.1, g.worldZ);
      gateGroup.add(collar, tip);
    }

    // Gespannte rechteckige Torfahne (ca. Skifahrer-Breite) direkt ZWISCHEN den zwei Stangen
    const bannerH = 0.74;
    const bannerGeo = new THREE.PlaneGeometry(g.width, bannerH, 8, 3);
    const bPos = bannerGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < bPos.count; i++) {
      const bx = bPos.getX(i);
      const by = bPos.getY(i);
      const uNorm = bx / Math.max(0.05, hw); // -1 .. +1
      const slopeShift = THREE.MathUtils.lerp(yL - yR, yR - yL, (uNorm + 1) * 0.5) * 0.5;
      const catenary = (1 - uNorm * uNorm) * 0.045;
      const waveZ = Math.sin(uNorm * Math.PI * 1.5) * 0.025 * (1 - Math.abs(uNorm));
      bPos.setY(i, by + slopeShift - catenary);
      bPos.setZ(i, waveZ);
    }
    bannerGeo.computeVertexNormals();

    const banner = new THREE.Mesh(bannerGeo, bannerMat);
    banner.position.set(g.worldX, (yL + yR) * 0.5 + 1.32, g.worldZ);
    banner.castShadow = true;

    // Dezente farbige FIS-Schneemarkierung auf der korrekten Außenseite des Tors (dort wo die Ideallinie vorbeiführt!)
    const outerStripeW = 1.35;
    const stripeGeo = new THREE.PlaneGeometry(outerStripeW, 0.22, 6, 1);
    stripeGeo.rotateX(-Math.PI / 2);
    const stripeCenterLat = g.lateralOffset + g.side * (hw + outerStripeW * 0.5 + 0.08);
    const sPos = stripeGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < sPos.count; i++) {
      const lx = sPos.getX(i);
      const lz = sPos.getZ(i);
      const sy = terrain.getHeightAt(stripeCenterLat + lx, g.dist - lz) + 0.045;
      sPos.setY(i, sy);
    }
    stripeGeo.computeVertexNormals();
    const snowOuterMarker = new THREE.Mesh(stripeGeo, bannerMat);
    snowOuterMarker.position.set(terrain.getCenterX(g.dist) + stripeCenterLat, 0, g.worldZ);

    gateGroup.add(leftPole, rightPole, banner, snowOuterMarker);
    group.add(gateGroup);
    gateVisuals.set(g.id, {
      gateId: g.id,
      group: gateGroup,
      leftPole,
      rightPole,
      banner,
      flags: [banner],
      baseColor,
      phase: g.id * 1.37,
    });
  }

  // 2) Weich geformte Schneeschanzen
  const snowTex = getSnowTextures();
  const rampSnowMat = new THREE.MeshStandardMaterial({
    color: '#f8fcff',
    map: snowTex.map,
    bumpMap: snowTex.bumpMap,
    bumpScale: 0.06,
    roughness: 0.65,
  });
  const rampMarkerMat = new THREE.MeshStandardMaterial({
    color: '#ea580c',
    emissive: isNight ? new THREE.Color('#f97316') : new THREE.Color('#000000'),
    emissiveIntensity: isNight ? 0.55 : 0,
  });

  for (const r of terrain.ramps) {
    const rg = new THREE.Group();
    rg.position.set(r.worldX, r.worldY, r.worldZ);
    const gradeAngle = Math.atan2(terrain.getForwardGrade(r.worldX, r.dist), 1);
    rg.rotation.x = gradeAngle;

    const body = new THREE.Mesh(new THREE.BoxGeometry(r.width, 1.1, r.length, 6, 2, 8), rampSnowMat);
    body.position.set(0, 0.24, 0);
    body.rotation.x = -0.22;
    body.castShadow = true;
    body.receiveShadow = true;
    rg.add(body);

    for (const sx of [-r.width * 0.48, r.width * 0.48]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, r.length), rampMarkerMat);
      strip.position.set(sx, 0.82, 0);
      strip.rotation.x = -0.22;
      rg.add(strip);
    }

    group.add(rg);
  }

  // 3) Glitzernde Eisflächen
  const iceMat = new THREE.MeshPhysicalMaterial({
    color: '#93c5fd',
    roughness: 0.08,
    metalness: 0.18,
    clearcoat: 0.9,
    transparent: true,
    opacity: 0.62,
  });
  for (const ice of terrain.icePatches) {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.06, 28), iceMat);
    disc.scale.set(ice.radiusX, 1, ice.radiusZ);
    disc.position.set(ice.worldX, ice.worldY + 0.04, ice.worldZ);
    disc.rotation.x = Math.atan2(terrain.getForwardGrade(ice.worldX, ice.dist), 1);
    disc.receiveShadow = true;
    group.add(disc);
  }

  // 4) Hindernisse: Schneemänner, Felsen, verschneite Alpentannen
  const snowWhite = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.72 });
  const carrotMat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.5 });
  const hatBlack = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.6 });
  const scarfRed = new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.6 });
  const boulderMat = new THREE.MeshStandardMaterial({
    color: world.atmosphere.rockColor,
    roughness: 0.9,
    flatShading: false,
  });
  const obsPineMat = new THREE.MeshStandardMaterial({
    color: world.atmosphere.pineColor,
    emissive: new THREE.Color(world.atmosphere.pineColor),
    emissiveIntensity: isNight ? 0.14 : 0.24,
    roughness: 0.84,
    flatShading: false,
  });
  const trunkMat = new THREE.MeshStandardMaterial({
    map: getWoodTexture(),
    color: '#5c3a24',
    roughness: 0.9,
  });

  for (const o of terrain.obstacles) {
    const og = new THREE.Group();
    og.position.set(o.worldX, o.worldY, o.worldZ);

    if (o.kind === 'snowman') {
      const b1 = new THREE.Mesh(new THREE.SphereGeometry(0.62, 22, 18), snowWhite);
      b1.position.y = 0.52;
      const b2 = new THREE.Mesh(new THREE.SphereGeometry(0.45, 20, 16), snowWhite);
      b2.position.y = 1.32;
      const b3 = new THREE.Mesh(new THREE.SphereGeometry(0.32, 20, 16), snowWhite);
      b3.position.y = 1.92;
      const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.065, 10, 24), scarfRed);
      scarf.rotation.x = Math.PI / 2;
      scarf.position.y = 1.65;
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.26, 14), carrotMat);
      nose.rotation.x = Math.PI / 2;
      nose.position.set(0, 1.92, 0.36);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.045, 22), hatBlack);
      brim.position.y = 2.18;
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.32, 22), hatBlack);
      top.position.y = 2.36;
      og.add(b1, b2, b3, scarf, nose, brim, top);
    } else if (o.kind === 'boulder') {
      const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1.05, 1), boulderMat);
      rock.scale.set(1.18, 0.76, 1.02);
      rock.position.y = 0.5;
      rock.rotation.set(o.id * 0.7, o.id * 1.3, 0);
      const snowTop = new THREE.Mesh(new THREE.SphereGeometry(0.76, 18, 14), snowWhite);
      snowTop.scale.set(1.1, 0.36, 0.96);
      snowTop.position.y = 0.88;
      og.add(rock, snowTop);
    } else {
      const pine = buildSingleSnowPine(trunkMat, obsPineMat, snowWhite);
      pine.scale.setScalar(0.88);
      og.add(pine);
    }

    og.traverse((ch) => {
      if (ch instanceof THREE.Mesh) {
        ch.castShadow = true;
        ch.receiveShadow = true;
      }
    });

    group.add(og);
    obstacleVisuals.set(o.id, { obstacleId: o.id, group: og });
  }

  return { group, gateVisuals, obstacleVisuals };
}

export function buildWorldScene(
  world: WorldDef,
  slope: SlopeDef,
  terrain: TerrainMath,
  quality: GraphicsQuality = 'high'
): BuiltWorld {
  const group = new THREE.Group();
  const atmo = world.atmosphere;

  const ambientLight = new THREE.AmbientLight(atmo.ambientColor, atmo.ambientIntensity);
  const hemiLight = new THREE.HemisphereLight(atmo.hemiSkyColor, atmo.hemiGroundColor, 0.64);
  const sunLight = new THREE.DirectionalLight(atmo.sunColor, atmo.sunIntensity);
  sunLight.castShadow = true;
  const isHeadlessSw = typeof navigator !== 'undefined' && navigator.webdriver;
  const shadowRes = isHeadlessSw ? 768 : quality === 'ultra' ? 3072 : 1536;
  sunLight.shadow.mapSize.set(shadowRes, shadowRes);
  sunLight.shadow.camera.near = 4;
  sunLight.shadow.camera.far = 175;
  sunLight.shadow.camera.left = -46;
  sunLight.shadow.camera.right = 46;
  sunLight.shadow.camera.top = 42;
  sunLight.shadow.camera.bottom = -42;
  sunLight.shadow.bias = -0.00035;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.radius = quality === 'ultra' ? 2.4 : 3.0;
  group.add(ambientLight, hemiLight, sunLight, sunLight.target);

  const { mesh: skyMesh, uniforms: skyUniforms } = createSkyDome(world);
  group.add(skyMesh);

  if (atmo.hasStars) {
    group.add(createStarfield());
  }

  group.add(buildTerrainMesh(world, terrain));
  group.add(buildIdealLineRibbon(world, terrain));
  group.add(buildDistantMountains(world, terrain));
  group.add(buildInstancedForestAndRocks(world, terrain, quality));
  group.add(buildFencesAndSigns(world, terrain));

  // Detaillierte Alm-Hütten an Aussichtspunkten unterwegs (das Ziel hat seine eigene Après-Ski- & Schlepplift-Arena!)
  const chaletDists = [slope.length * 0.22, slope.length * 0.54];
  chaletDists.forEach((d, idx) => {
    const side = idx % 2 === 0 ? -1 : 1;
    const hw = terrain.getHalfWidth(d);
    const lat = side * (hw + 9.5);
    const chalet = buildDetailedChalet(atmo.isNight);
    chalet.position.set(terrain.getCenterX(d) + lat, terrain.getHeightAt(lat, d) - 0.3, -d);
    chalet.rotation.y = side > 0 ? -Math.PI * 0.65 : Math.PI * 0.65;
    group.add(chalet);
  });

  const gondolas = !atmo.isNight ? buildScenicGondolas(terrain) : null;
  if (gondolas) {
    group.add(gondolas.group);
  }

  const floodlightPool: THREE.PointLight[] = [];
  let floodlightTargets: THREE.Vector3[] = [];
  if (atmo.hasFloodlights) {
    const fl = buildFloodlightMasts(terrain);
    group.add(fl.group);
    floodlightTargets = fl.lightTargets;
    for (let i = 0; i < 6; i++) {
      const pl = new THREE.PointLight('#ffe8bd', 46, 65, 1.45);
      pl.position.set(0, -999, 0);
      group.add(pl);
      floodlightPool.push(pl);
    }
  }

  if (atmo.hasFairyLights) {
    group.add(buildChristmasDecor(terrain));
  }

  const sf = buildStartAndFinish(world, terrain);
  group.add(sf.group);

  const finishArena = buildFinishSpectatorArena(world, terrain);
  group.add(finishArena.group);

  const props = buildGameplayProps(world, terrain);
  group.add(props.group);

  return {
    group,
    skyMesh,
    skyUniforms,
    ambientLight,
    hemiLight,
    sunLight,
    floodlightPool,
    floodlightTargets,
    gateVisuals: props.gateVisuals,
    obstacleVisuals: props.obstacleVisuals,
    finishFireworkAnchor: sf.finishAnchor,
    update: (dt: number, elapsed: number) => {
      skyUniforms.uTime.value = elapsed;
      finishArena.update(dt, elapsed);
      if (gondolas) {
        for (const cab of gondolas.cabins) {
          cab.t = (cab.t + dt * cab.speed + 1) % 1;
          const cx = terrain.getCenterX(cab.dist);
          cab.mesh.position.x = cx + (cab.t - 0.5) * 200;
        }
      }
      // GPU-leichtgewichtiges Wind-Schwingen der gespannten Torfahnen
      for (const gv of props.gateVisuals.values()) {
        const ph = gv.phase ?? 0;
        gv.banner.rotation.x = Math.sin(elapsed * 4.4 + ph) * 0.09 + Math.cos(elapsed * 7.1 + ph) * 0.035;
      }
    },
    dispose: () => disposeObject3D(group),
  };
}
