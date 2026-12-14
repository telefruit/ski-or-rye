import * as THREE from 'three';
import { SKILL_TIERS } from '../data/avatars';
import type { SoundEngine } from '../audio/SoundEngine';
import type { BoardController } from '../input/BoardController';
import type {
  CameraPreset,
  GhostFrame,
  GraphicsQuality,
  HudLiveStats,
  OffPisteReason,
  RaceParticipant,
  RunResult,
  SlopeDef,
  WorldDef,
} from '../types/game';
import { buildAvatarRig, type AvatarRig } from './AvatarBuilder';
import { ApresSkiScene } from './ApresSkiScene';
import { LiftScene } from './LiftScene';
import { ParticleSystem } from './ParticleSystem';
import { TerrainMath } from './TerrainMath';
import { buildWorldScene, disposeObject3D, type BuiltWorld } from './WorldBuilder';

export type EngineMode =
  | 'menu-flyover'
  | 'countdown'
  | 'racing'
  | 'offpiste-tumble'
  | 'lift'
  | 'finish-orbit'
  | 'apres-ski';

export type EngineEvent =
  | { type: 'gate-pass'; bonusSec: number; combo: number }
  | { type: 'crash'; kind: 'snowman' | 'tree' | 'boulder' }
  | { type: 'jump' }
  | { type: 'lift-fall' }
  | { type: 'off-piste-fall'; reason: OffPisteReason; speedKmh: number; dist: number; phase: 'launch' | 'settled' }
  | { type: 'countdown'; step: number }
  | { type: 'finish'; result: RunResult };

export interface EngineCallbacks {
  onHudUpdate: (stats: HudLiveStats) => void;
  onEvent: (event: EngineEvent) => void;
}

export interface AiPrecomputedRun {
  participant: RaceParticipant;
  run: RunResult;
  startOffsetLat: number;
}

class SkiTrackRibbon {
  public readonly group = new THREE.Group();
  private readonly maxPts = 240;
  private pts: { x: number; y: number; z: number; yaw: number; edge: number }[] = [];
  private leftPos: Float32Array;
  private rightPos: Float32Array;
  private leftCol: Float32Array;
  private rightCol: Float32Array;
  private leftGeo: THREE.BufferGeometry;
  private rightGeo: THREE.BufferGeometry;
  private leftMesh: THREE.Mesh;
  private rightMesh: THREE.Mesh;
  private lastDist = -999;

  constructor() {
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    const indices: number[] = [];
    for (let i = 0; i < this.maxPts - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    this.leftPos = new Float32Array(this.maxPts * 2 * 3);
    this.rightPos = new Float32Array(this.maxPts * 2 * 3);
    this.leftCol = new Float32Array(this.maxPts * 2 * 3);
    this.rightCol = new Float32Array(this.maxPts * 2 * 3);

    this.leftGeo = new THREE.BufferGeometry();
    this.leftGeo.setAttribute('position', new THREE.BufferAttribute(this.leftPos, 3));
    this.leftGeo.setAttribute('color', new THREE.BufferAttribute(this.leftCol, 3));
    this.leftGeo.setIndex(indices);
    this.leftGeo.setDrawRange(0, 0);

    this.rightGeo = new THREE.BufferGeometry();
    this.rightGeo.setAttribute('position', new THREE.BufferAttribute(this.rightPos, 3));
    this.rightGeo.setAttribute('color', new THREE.BufferAttribute(this.rightCol, 3));
    this.rightGeo.setIndex(indices);
    this.rightGeo.setDrawRange(0, 0);

    this.leftMesh = new THREE.Mesh(this.leftGeo, mat);
    this.rightMesh = new THREE.Mesh(this.rightGeo, mat);
    this.leftMesh.frustumCulled = false;
    this.rightMesh.frustumCulled = false;
    this.group.add(this.leftMesh, this.rightMesh);
  }

  public reset(): void {
    this.pts = [];
    this.lastDist = -999;
    this.leftGeo.setDrawRange(0, 0);
    this.rightGeo.setDrawRange(0, 0);
  }

  public sample(
    x: number,
    y: number,
    z: number,
    yaw: number,
    dist: number,
    grounded: boolean,
    steerIntensity = 0
  ): void {
    if (!grounded) {
      this.lastDist = dist;
      return;
    }
    if (dist - this.lastDist < 0.36) return;
    this.lastDist = dist;

    this.pts.push({ x, y: y + 0.032, z, yaw, edge: Math.min(1, Math.abs(steerIntensity)) });
    if (this.pts.length > this.maxPts) {
      this.pts.shift();
    }

    if (this.pts.length < 2) return;
    this.updateStrip(this.leftPos, this.leftCol, this.leftGeo, -0.18);
    this.updateStrip(this.rightPos, this.rightCol, this.rightGeo, 0.18);
  }

  private updateStrip(
    positions: Float32Array,
    colors: Float32Array,
    geo: THREE.BufferGeometry,
    skiOffset: number
  ): void {
    const n = this.pts.length;
    const baseHalfW = 0.068;

    for (let i = 0; i < n; i++) {
      const p = this.pts[i];
      const ageFrac = i / Math.max(1, n - 1); // 0 = älteste Spur hinten, 1 = direkt unterm Ski
      const halfW = baseHalfW + p.edge * 0.022;
      const cosY = Math.cos(p.yaw);
      const sinY = Math.sin(p.yaw);
      const cx = p.x + cosY * skiOffset;
      const cz = p.z - sinY * skiOffset;

      const vIdx = i * 2;
      positions[vIdx * 3] = cx - cosY * halfW;
      positions[vIdx * 3 + 1] = p.y;
      positions[vIdx * 3 + 2] = cz + sinY * halfW;

      positions[(vIdx + 1) * 3] = cx + cosY * halfW;
      positions[(vIdx + 1) * 3 + 1] = p.y;
      positions[(vIdx + 1) * 3 + 2] = cz - sinY * halfW;

      // Kühler eisblauer Rillenschatten (tiefer eingegraben beim starken Carven, sanft verblassend nach hinten)
      const fade = THREE.MathUtils.lerp(0.88, 0.56 - p.edge * 0.14, ageFrac);
      const r = fade * 0.84;
      const g = fade * 0.93;
      const b = Math.min(1, fade * 1.06);
      colors[vIdx * 3] = r;
      colors[vIdx * 3 + 1] = g;
      colors[vIdx * 3 + 2] = b;
      colors[(vIdx + 1) * 3] = r;
      colors[(vIdx + 1) * 3 + 1] = g;
      colors[(vIdx + 1) * 3 + 2] = b;
    }

    (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    geo.setDrawRange(0, (n - 1) * 6);
  }
}

export function simulateAiRun(
  ai: RaceParticipant,
  terrain: TerrainMath,
  slope: SlopeDef,
  seedOffset: number
): RunResult {
  const diff = ai.aiDifficulty ?? 'medium';
  const speedScale = diff === 'easy' ? 0.78 : diff === 'medium' ? 0.94 : 1.07;
  const gateSkill = diff === 'easy' ? 0.65 : diff === 'medium' ? 0.86 : 0.96;

  const dt = 0.05;
  let dist = 0;
  let lat = 0;
  let latVel = 0;
  let speed = 8.0;
  let time = 0;
  let airH = 0;
  let airVy = 0;
  let inAir = false;
  let gatesHit = 0;
  let crashes = 0;
  let maxSpeedKmh = 0;
  let lastRampId = -1;
  let wobbleTimer = 0;

  const frames: GhostFrame[] = [{ time: 0, dist: 0, lateralX: 0, lean: 0, crouch: 0, airY: 0 }];
  const gateDecisions = terrain.gates.map((g, idx) => {
    const hash = Math.abs(Math.sin((idx + 1) * 12.9898 + seedOffset * 78.233));
    return hash <= gateSkill ? g.lateralOffset : g.lateralOffset * 0.45;
  });

  const baseMaxMs = (slope.baseTopSpeedKmh / 3.6) * speedScale;
  let gateIdx = 0;
  let frameAccum = 0;

  while (dist < slope.length && time < 180) {
    time += dt;
    if (wobbleTimer > 0) wobbleTimer = Math.max(0, wobbleTimer - dt);

    while (gateIdx < terrain.gates.length && terrain.gates[gateIdx].dist < dist) {
      const g = terrain.gates[gateIdx];
      if (Math.abs(lat - g.lateralOffset) <= g.width * 0.5 + 0.5) {
        gatesHit++;
      }
      gateIdx++;
    }

    let targetLat = 0;
    if (gateIdx < terrain.gates.length) {
      targetLat = gateDecisions[gateIdx];
    }

    // Hindernissen grob ausweichen
    for (const o of terrain.obstacles) {
      if (o.dist > dist && o.dist - dist < 18 && Math.abs(o.lateralOffset - lat) < o.radius + 1.4) {
        targetLat += lat >= o.lateralOffset ? 2.8 : -2.8;
        break;
      }
    }

    const hw = terrain.getHalfWidth(dist);
    targetLat = THREE.MathUtils.clamp(targetLat, -(hw - 1.2), hw - 1.2);

    const err = targetLat - lat;
    const wobble = Math.sin(time * 2.2 + seedOffset) * (diff === 'easy' ? 0.25 : 0.08);
    const steer = THREE.MathUtils.clamp(err * 0.28 + wobble, -1, 1);

    let topMs = baseMaxMs * (1 - Math.abs(steer) * 0.07);
    if (wobbleTimer > 0) topMs *= 0.6;
    const accel = 14.0 * slope.grade * 4.0;
    speed = speed < topMs ? Math.min(topMs, speed + accel * dt) : Math.max(topMs, speed - 8 * dt);

    const desiredLatVel = steer * 13.5;
    latVel += (desiredLatVel - latVel) * (1 - Math.exp(-8.0 * dt));

    dist += speed * dt;
    lat += latVel * dt;
    lat = THREE.MathUtils.clamp(lat, -(hw - 0.5), hw - 0.5);

    for (const r of terrain.ramps) {
      if (
        r.id !== lastRampId &&
        !inAir &&
        Math.abs(dist - r.dist) < r.length * 0.5 &&
        Math.abs(lat - r.lateralOffset) < r.width * 0.55
      ) {
        lastRampId = r.id;
        inAir = true;
        airVy = Math.max(6.2, speed * 0.27);
      }
    }
    if (inAir) {
      airVy -= 19.5 * dt;
      airH += airVy * dt;
      if (airH <= 0) {
        airH = 0;
        airVy = 0;
        inAir = false;
      }
    }

    if (airH < 1.2) {
      for (const o of terrain.obstacles) {
        if (Math.abs(dist - o.dist) < o.radius + 0.45 && Math.abs(lat - o.lateralOffset) < o.radius + 0.4) {
          if (diff === 'easy' || (diff === 'medium' && (o.id + seedOffset) % 2 === 0)) {
            crashes++;
            wobbleTimer = 0.55;
            speed = Math.max(7, speed * 0.68);
          }
          break;
        }
      }
    }

    const kmh = speed * 3.6;
    if (kmh > maxSpeedKmh) maxSpeedKmh = kmh;

    frameAccum += dt;
    if (frameAccum >= 0.1) {
      frameAccum = 0;
      frames.push({
        time,
        dist,
        lateralX: lat,
        lean: steer,
        crouch: diff === 'pro' ? 0.55 : 0.2,
        airY: airH,
      });
    }
  }

  frames.push({ time, dist: slope.length, lateralX: lat, lean: 0, crouch: 0, airY: 0 });
  const gateBonusSec = gatesHit * 0.5;
  const finalTime = Math.max(1.0, time - gateBonusSec);

  return {
    playerId: ai.id,
    participantName: ai.name,
    isAi: true,
    slopeId: slope.id,
    rawTime: time,
    gateBonusSec,
    finalTime,
    gatesHit,
    gatesTotal: slope.gateCount,
    maxSpeedKmh: Math.round(maxSpeedKmh),
    crashes,
    offPisteFalls: 0,
    pointsEarned: 0,
    ghostFrames: frames,
  };
}

export class SkiEngine {
  private renderer: THREE.WebGLRenderer;
  private raceScene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private liftScene = new LiftScene();
  private apresSkiScene = new ApresSkiScene();
  private particles = new ParticleSystem();
  private skiTracks = new SkiTrackRibbon();
  private skierFillLight = new THREE.PointLight('#fff8eb', 6.5, 14, 1.5);

  private activeWorld: WorldDef | null = null;
  private activeSlope: SlopeDef | null = null;
  private terrain: TerrainMath | null = null;
  private builtWorld: BuiltWorld | null = null;

  private playerRig: AvatarRig | null = null;
  private currentParticipant: RaceParticipant | null = null;
  private ghostRun: RunResult | null = null;

  private mode: EngineMode = 'menu-flyover';
  private paused = false;
  private renderPaused = false;
  private rafId = 0;
  private lastFrameMs = 0;
  private globalTime = 0;

  private flyDist = 20;

  // Renn-Physikzustand
  private dist = 0;
  private lateralX = 0;
  private lateralVel = 0;
  private forwardSpeed = 0;
  private maxSpeedKmh = 0;
  private airHeight = 0;
  private airVelY = 0;
  private inAir = false;
  private elapsedSec = 0;
  private countdownTimer = 0;
  private lastCountdownStep = -1;
  private gatesHit = 0;
  private comboCount = 0;
  private crashes = 0;
  private crashWobbleTimer = 0;
  private offPisteFalls = 0;
  private offPisteTimer = 0;
  private offPisteGraceTimer = 0;
  private edgeDanger: -1 | 0 | 1 = 0;
  private tumbleTimer = 0;
  private tumbleLanded = false;
  private tumbleSettledEmitted = false;
  private tumbleReason: OffPisteReason = 'cliff-curve';
  private tumbleSpeedKmh = 0;
  private tumbleSide: -1 | 1 = 1;
  private tumblePos = new THREE.Vector3();
  private tumbleVel = new THREE.Vector3();
  private lastRampId = -1;
  private recordedGhost: GhostFrame[] = [];
  private ghostRecordAccum = 0;
  private fireworkTimer = 0;
  private hudEmitAccum = 0;
  private camPosSmooth = new THREE.Vector3(0, 5, 10);
  private camLookSmooth = new THREE.Vector3(0, 0, -20);
  private camYawSmooth = 0;
  private camYSmooth = 5;
  private lookYSmooth = 0;
  private cameraPreset: CameraPreset = 'close';
  private quality: GraphicsQuality = 'high';

  private board: BoardController;
  private sound: SoundEngine;
  private callbacks: EngineCallbacks;

  constructor(
    canvas: HTMLCanvasElement,
    board: BoardController,
    sound: SoundEngine,
    callbacks: EngineCallbacks
  ) {
    this.board = board;
    this.sound = sound;
    this.callbacks = callbacks;

    try {
      const savedCam = localStorage.getItem('ski_or_rye_cam_preset');
      if (savedCam === 'close' || savedCam === 'standard' || savedCam === 'wide') {
        this.cameraPreset = savedCam;
      }
      const savedQ = localStorage.getItem('ski_or_rye_gfx_quality');
      if (savedQ === 'high' || savedQ === 'ultra') {
        this.quality = savedQ;
      }
    } catch {
      // ignore storage errors
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.applyQualityPixelRatio();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = navigator.webdriver
      ? THREE.PCFShadowMap
      : THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.particles.setQuality(this.quality);

    this.camera = new THREE.PerspectiveCamera(
      55,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.2,
      1200
    );

    this.raceScene.add(this.particles.group);
    this.raceScene.add(this.skiTracks.group);
    this.raceScene.add(this.skierFillLight);

    window.addEventListener('resize', this.handleResize);
    this.lastFrameMs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private applyQualityPixelRatio(): void {
    const dpr = window.devicePixelRatio || 1;
    const targetDpr =
      this.quality === 'ultra'
        ? Math.min(Math.max(dpr, 1.5), 2.0)
        : Math.min(dpr, 1.5);
    this.renderer.setPixelRatio(targetDpr);
  }

  public getCameraPreset(): CameraPreset {
    return this.cameraPreset;
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.cameraPreset = preset;
    try {
      localStorage.setItem('ski_or_rye_cam_preset', preset);
    } catch {
      // ignore
    }
  }

  public cycleCameraPreset(): CameraPreset {
    const order: CameraPreset[] = ['close', 'standard', 'wide'];
    const next = order[(order.indexOf(this.cameraPreset) + 1) % order.length];
    this.setCameraPreset(next);
    return next;
  }

  public getQuality(): GraphicsQuality {
    return this.quality;
  }

  public setQuality(quality: GraphicsQuality): void {
    if (this.quality === quality) return;
    this.quality = quality;
    try {
      localStorage.setItem('ski_or_rye_gfx_quality', quality);
    } catch {
      // ignore
    }
    this.applyQualityPixelRatio();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.particles.setQuality(quality);

    if (this.activeWorld && this.activeSlope) {
      const w = this.activeWorld;
      const s = this.activeSlope;
      if (this.builtWorld) {
        this.raceScene.remove(this.builtWorld.group);
        this.builtWorld.dispose();
        this.builtWorld = null;
      }
      if (!this.terrain) {
        this.terrain = new TerrainMath(s);
      }
      this.builtWorld = buildWorldScene(w, s, this.terrain, this.quality);
      this.raceScene.add(this.builtWorld.group);
    }
  }

  public toggleQuality(): GraphicsQuality {
    const next: GraphicsQuality = this.quality === 'high' ? 'ultra' : 'high';
    this.setQuality(next);
    return next;
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  public loadWorldAndSlope(world: WorldDef, slope: SlopeDef): void {
    const sameTrack =
      this.activeWorld?.id === world.id && this.activeSlope?.id === slope.id && this.builtWorld;
    if (sameTrack) return;

    if (this.builtWorld) {
      this.raceScene.remove(this.builtWorld.group);
      this.builtWorld.dispose();
      this.builtWorld = null;
    }

    this.activeWorld = world;
    this.activeSlope = slope;
    this.terrain = new TerrainMath(slope);
    this.builtWorld = buildWorldScene(world, slope, this.terrain, this.quality);
    this.raceScene.add(this.builtWorld.group);

    this.raceScene.fog = new THREE.FogExp2(
      world.atmosphere.fogColor,
      world.atmosphere.fogDensity
    );
    this.particles.setAtmosphere(
      world.atmosphere.snowfallIntensity,
      world.atmosphere.snowfallSpeed
    );

    this.flyDist = 15;
    this.resetCameraToFlyover();
  }

  private resetCameraToFlyover(): void {
    if (!this.terrain) return;
    const cx = this.terrain.getCenterX(this.flyDist);
    const y = this.terrain.getHeightAt(0, this.flyDist);
    this.camPosSmooth.set(cx, y + 11, -this.flyDist + 18);
    this.camLookSmooth.set(this.terrain.getCenterX(this.flyDist + 45), y - 5, -(this.flyDist + 45));
  }

  public setMenuFlyover(): void {
    this.mode = 'menu-flyover';
    this.paused = false;
    this.clearRacers();
    this.skierFillLight.intensity = 0;
    this.sound.updateSkiAudio(0, 0, false, false);
    this.sound.updateLiftAudio(false, 0);
  }

  public startLiftScene(world: WorldDef, nextParticipant: RaceParticipant, willFall = false): void {
    this.mode = 'lift';
    this.paused = false;
    this.clearRacers();
    this.sound.updateSkiAudio(0, 0, false, false);
    this.liftScene.setup(
      world,
      {
        avatarId: nextParticipant.avatarId,
        hairStyle: nextParticipant.hairStyle,
        hairColor: nextParticipant.hairColor,
      },
      {
        willFall,
        fallDelaySec: 2.1 + Math.random() * 0.9,
        onFall: () => {
          this.sound.playLiftTumble();
          this.callbacks.onEvent({ type: 'lift-fall' });
        },
      }
    );
  }

  public startApresSkiScene(participants: RaceParticipant[], mode: 'party' | 'pitstop', preserveRace = false): void {
    this.mode = 'apres-ski';
    this.paused = false;
    if (!preserveRace) {
      this.clearRacers();
    }
    this.sound.updateSkiAudio(0, 0, false, false);
    this.sound.updateLiftAudio(false, 0);
    this.apresSkiScene.setup(participants, mode);
  }

  public triggerApresCheers(): void {
    if (this.mode === 'apres-ski') {
      this.apresSkiScene.triggerCheers();
    }
  }

  public startRace(
    world: WorldDef,
    slope: SlopeDef,
    participant: RaceParticipant,
    ghostRun: RunResult | null,
    aiPrecomputed: AiPrecomputedRun[] = []
  ): void {
    this.loadWorldAndSlope(world, slope);
    if (!this.terrain || !this.builtWorld) return;

    this.terrain.resetDynamicFlags();
    this.resetWorldPropVisuals();
    this.skiTracks.reset();
    this.particles.clearSpray();
    this.clearRacers();

    this.currentParticipant = participant;
    this.ghostRun = ghostRun;

    // Spieler-Avatar bauen
    this.playerRig = buildAvatarRig({
      avatarId: participant.avatarId,
      hairStyle: participant.hairStyle,
      hairColor: participant.hairColor,
    });
    this.raceScene.add(this.playerRig.root);
    this.skierFillLight.intensity = world.atmosphere.isNight ? 8.5 : 3.2;

    // Echter Abfahrts-/Slalom-Modus: Immer nur EIN Skifahrer allein gegen die Uhr auf der Piste!
    // (ghostRun dient ausschließlich für die Live-Zwischenzeit im HUD-Timer.)
    void aiPrecomputed;

    // Startzustand
    this.dist = 0;
    this.lateralX = 0;
    this.lateralVel = 0;
    this.forwardSpeed = 0;
    this.maxSpeedKmh = 0;
    this.airHeight = 0;
    this.airVelY = 0;
    this.inAir = false;
    this.elapsedSec = 0;
    this.gatesHit = 0;
    this.comboCount = 0;
    this.crashes = 0;
    this.crashWobbleTimer = 0;
    this.offPisteFalls = 0;
    this.offPisteTimer = 0;
    this.offPisteGraceTimer = 0;
    this.edgeDanger = 0;
    this.tumbleTimer = 0;
    this.tumbleLanded = false;
    this.tumbleSettledEmitted = false;
    this.lastRampId = -1;
    this.recordedGhost = [{ time: 0, dist: 0, lateralX: 0, lean: 0, crouch: 0, airY: 0 }];
    this.ghostRecordAccum = 0;

    this.mode = 'countdown';
    this.paused = false;
    this.countdownTimer = 2.9;
    this.lastCountdownStep = 4;

    const startPt = this.terrain.getTerrainPoint(0, 0);
    this.positionSkierAt(startPt.x, startPt.y, startPt.z, 0, 0, 0, 0);
    this.skierFillLight.position.set(startPt.x, startPt.y + 3.2, startPt.z + 2.8);
    this.camYawSmooth = 0;
    this.camYSmooth = startPt.y + 2.1;
    this.lookYSmooth = this.terrain.getHeightAtWorld(startPt.x, startPt.z - 16) + 1.3;
    this.camPosSmooth.set(startPt.x, this.camYSmooth, startPt.z + 4.0);
    this.camLookSmooth.set(startPt.x, this.lookYSmooth, startPt.z - 16);

    this.emitHud();
  }

  private resetWorldPropVisuals(): void {
    if (!this.builtWorld || !this.terrain) return;
    for (const g of this.terrain.gates) {
      const vis = this.builtWorld.gateVisuals.get(g.id);
      if (!vis) continue;
      const isNight = this.activeWorld?.atmosphere.isNight ?? false;
      [vis.leftPole, vis.rightPole].forEach((pole) => {
        const mat = pole.material as THREE.MeshStandardMaterial;
        mat.color.copy(vis.baseColor);
        mat.emissive.copy(isNight ? vis.baseColor : new THREE.Color('#000000'));
        mat.emissiveIntensity = isNight ? 0.58 : 0;
      });
      const bMat = vis.banner.material as THREE.MeshStandardMaterial;
      bMat.color.set(bMat.map ? '#ffffff' : vis.baseColor);
      bMat.emissive.copy(isNight ? vis.baseColor : new THREE.Color('#000000'));
      bMat.emissiveIntensity = isNight ? 0.42 : 0;
    }

    for (const o of this.terrain.obstacles) {
      const vis = this.builtWorld.obstacleVisuals.get(o.id);
      if (!vis) continue;
      vis.group.scale.setScalar(o.scale);
      vis.group.rotation.set(0, 0, 0);
    }
  }

  private clearRacers(): void {
    if (this.playerRig) {
      this.raceScene.remove(this.playerRig.root);
      disposeObject3D(this.playerRig.root);
      this.playerRig = null;
    }
  }

  public setPaused(p: boolean): void {
    this.paused = p;
    if (p) {
      this.sound.updateSkiAudio(0, 0, false, false);
    }
  }

  public setRenderPaused(p: boolean): void {
    this.renderPaused = p;
  }

  private loop = (nowMs: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    if (this.renderPaused) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.globalTime += dt;

    if (this.mode === 'lift') {
      this.liftScene.update(dt);
      this.liftScene.applyCamera(this.camera);
      this.liftScene.updateParticles(dt, this.camera);
      this.sound.updateLiftAudio(true, dt);
      this.renderer.render(this.liftScene.scene, this.camera);
      return;
    }

    if (this.mode === 'apres-ski') {
      this.apresSkiScene.update(dt);
      this.apresSkiScene.applyCamera(this.camera);
      this.apresSkiScene.updateParticles(dt, this.camera);
      this.sound.updateLiftAudio(false, dt);
      this.renderer.render(this.apresSkiScene.scene, this.camera);
      return;
    }

    this.sound.updateLiftAudio(false, dt);

    if (this.builtWorld) {
      this.builtWorld.update(dt, this.globalTime);
      this.builtWorld.skyMesh.position.copy(this.camera.position);
    }

    if (this.mode === 'menu-flyover') {
      this.updateFlyover(dt);
    } else if (!this.paused) {
      if (this.mode === 'countdown') {
        this.updateCountdown(dt);
      } else if (this.mode === 'racing') {
        this.updateRace(dt);
      } else if (this.mode === 'offpiste-tumble') {
        this.updateOffPisteTumble(dt);
      } else if (this.mode === 'finish-orbit') {
        this.updateFinishOrbit(dt);
      }
    }

    this.particles.update(dt, this.camera.position, this.globalTime);
    this.updateDynamicLights();
    this.renderer.render(this.raceScene, this.camera);
  };

  private updateFlyover(dt: number): void {
    if (!this.terrain || !this.activeSlope) return;
    this.flyDist += dt * 24;
    if (this.flyDist > this.activeSlope.length - 60) {
      this.flyDist = 15;
      this.resetCameraToFlyover();
    }

    const cx = this.terrain.getCenterX(this.flyDist);
    const y = this.terrain.getHeightAt(0, this.flyDist);
    const lookDist = this.flyDist + 48;
    const lookCx = this.terrain.getCenterX(lookDist);
    const lookY = this.terrain.getHeightAt(0, lookDist);

    const targetPos = new THREE.Vector3(
      cx + Math.sin(this.globalTime * 0.35) * 4.5,
      y + 10.5,
      -this.flyDist + 12
    );
    const targetLook = new THREE.Vector3(lookCx, lookY + 1.5, -lookDist);

    this.camPosSmooth.lerp(targetPos, 1 - Math.exp(-3.2 * dt));
    this.camLookSmooth.lerp(targetLook, 1 - Math.exp(-3.5 * dt));

    this.camera.position.copy(this.camPosSmooth);
    this.camera.lookAt(this.camLookSmooth);
    if (Math.abs(this.camera.fov - 58) > 0.1) {
      this.camera.fov = 58;
      this.camera.updateProjectionMatrix();
    }
  }

  private updateCountdown(dt: number): void {
    if (!this.terrain) return;
    this.countdownTimer -= dt;

    const step = this.countdownTimer > 2 ? 3 : this.countdownTimer > 1 ? 2 : this.countdownTimer > 0 ? 1 : 0;
    if (step !== this.lastCountdownStep) {
      this.lastCountdownStep = step;
      this.sound.playCountdown(step === 0);
      this.callbacks.onEvent({ type: 'countdown', step });
    }

    const p = this.terrain.getTerrainPoint(this.lateralX, this.dist);
    const bodyScale = THREE.MathUtils.clamp(this.playerRig?.root.scale.x ?? 0.9, 0.72, 1.18);
    const scaleBlend = 0.36 + bodyScale * 0.64;
    const presetCfg =
      this.cameraPreset === 'close'
        ? { dist: 2.95, height: 1.44, lookLift: 1.38, ahead: 16 }
        : this.cameraPreset === 'standard'
          ? { dist: 4.15, height: 2.02, lookLift: 1.12, ahead: 19 }
          : { dist: 5.7, height: 2.8, lookLift: 0.92, ahead: 23 };

    const targetCamY = p.y + presetCfg.height * scaleBlend;
    const slopeDropAhead =
      this.terrain.getBaseElevation(this.dist + presetCfg.ahead) -
      this.terrain.getBaseElevation(this.dist);
    const targetLookY = p.y + slopeDropAhead + presetCfg.lookLift;

    this.camYawSmooth = THREE.MathUtils.lerp(this.camYawSmooth, 0, 1 - Math.exp(-6 * dt));
    this.camYSmooth = THREE.MathUtils.lerp(this.camYSmooth, targetCamY, 1 - Math.exp(-5.5 * dt));
    this.lookYSmooth = THREE.MathUtils.lerp(this.lookYSmooth, targetLookY, 1 - Math.exp(-5.5 * dt));

    this.camPosSmooth.set(p.x, this.camYSmooth, p.z + presetCfg.dist * scaleBlend);
    this.camLookSmooth.set(p.x, this.lookYSmooth, p.z - presetCfg.ahead);
    this.camera.position.copy(this.camPosSmooth);
    this.camera.lookAt(this.camLookSmooth);

    if (this.countdownTimer <= 0) {
      this.mode = 'racing';
      this.forwardSpeed = 8.5;
    }
  }

  private updateRace(dt: number): void {
    if (!this.terrain || !this.activeSlope || !this.currentParticipant || !this.playerRig) return;

    const input = this.board.sample(dt);
    const tier = SKILL_TIERS[this.currentParticipant.tier];
    this.elapsedSec += dt;
    this.offPisteGraceTimer = Math.max(0, this.offPisteGraceTimer - dt);

    if (this.crashWobbleTimer > 0) {
      this.crashWobbleTimer = Math.max(0, this.crashWobbleTimer - dt);
    }

    const baseMaxMs = (this.activeSlope.baseTopSpeedKmh / 3.6) * tier.speedMult;
    const tuckFactor = input.pitch > 0.15 ? input.pitch : 0;
    const brakeFactor = input.pitch < -0.15 ? -input.pitch : 0;
    const onIce = !this.inAir && this.terrain.isPointInIce(this.dist, this.lateralX);
    const hw = this.terrain.getHalfWidth(this.dist);
    const offPiste = Math.abs(this.lateralX) > hw;

    let targetTopMs = baseMaxMs * (1 + tuckFactor * 0.16 - brakeFactor * 0.42);
    if (offPiste) targetTopMs *= 0.62;
    if (this.crashWobbleTimer > 0) targetTopMs *= 0.55;
    targetTopMs *= 1 - Math.abs(input.steer) * 0.08;

    const gradeAccel = 14.5 * this.activeSlope.grade * 4.0 * (1 + tuckFactor * 0.3);
    if (this.forwardSpeed < targetTopMs) {
      this.forwardSpeed = Math.min(targetTopMs, this.forwardSpeed + gradeAccel * dt);
    } else {
      const decel = brakeFactor > 0 ? 18.0 : 8.5;
      this.forwardSpeed = Math.max(targetTopMs, this.forwardSpeed - decel * dt);
    }

    const maxLatVel = 15.5 * tier.steerResp;
    const curvature = this.terrain.getCurveCurvature(this.dist);
    const curveScale = tier.id === 'kids' ? 0.24 : tier.id === 'pro' ? 0.56 : 0.42;
    const centrifugalVel = THREE.MathUtils.clamp(
      -curvature * this.forwardSpeed * this.forwardSpeed * curveScale * (onIce ? 1.38 : 1.0),
      -12.5,
      12.5
    );
    const desiredLatVel = input.steer * maxLatVel * (onIce ? 1.15 : 1.0) + centrifugalVel;
    const grip = this.inAir ? 2.2 : onIce ? 3.2 : 9.8 * tier.steerResp;
    this.lateralVel += (desiredLatVel - this.lateralVel) * (1 - Math.exp(-grip * dt));

    this.dist += this.forwardSpeed * dt;
    this.lateralX += this.lateralVel * dt;

    const side: -1 | 1 = this.lateralX < 0 ? -1 : 1;
    const cliffStr = this.terrain.getCliffStrength(this.dist, side);
    const cliffAhead = this.terrain.getCliffStrength(this.dist + 22, side);
    const hasSafetyNet =
      cliffStr <= 0.16 && this.dist >= 16 && this.dist <= this.activeSlope.length - 14;

    this.edgeDanger =
      (!hasSafetyNet && Math.abs(this.lateralX) > hw * 0.76 && cliffStr > 0.16) ||
      (Math.abs(this.lateralX) > hw * 0.78 && cliffAhead > 0.32) ||
      Math.abs(this.lateralX) > hw + 1.2
        ? side
        : 0;

    if (hasSafetyNet) {
      const netLimit = hw + 0.32;
      if (Math.abs(this.lateralX) > netLimit) {
        this.lateralX = side * netLimit;
        if (Math.sign(this.lateralVel) === side) {
          this.lateralVel = -side * Math.min(2.4, Math.abs(this.lateralVel) * 0.28);
        }
        this.forwardSpeed *= Math.max(0.85, 1 - 1.5 * dt);
      }
    } else {
      const maxAllowedLat = hw + 13.5;
      if (Math.abs(this.lateralX) > maxAllowedLat) {
        this.lateralX = Math.sign(this.lateralX) * maxAllowedLat;
        this.lateralVel *= 0.35;
      }
    }

    const worldX = this.terrain.getCenterX(this.dist) + this.lateralX;
    const worldZ = -this.dist;
    const groundY = this.terrain.getHeightAtWorld(worldX, worldZ);

    if (this.offPisteGraceTimer <= 0 && this.dist > 30 && this.dist < this.activeSlope.length - 30) {
      let cliffMargin = tier.id === 'kids' ? 2.1 : tier.id === 'pro' ? 0.75 : 1.15;
      if (this.forwardSpeed > baseMaxMs * 0.9) cliffMargin = Math.max(0.45, cliffMargin - 0.35);
      const hitCliff = cliffStr >= 0.25 && Math.abs(this.lateralX) > hw + cliffMargin;

      if (Math.abs(this.lateralX) > hw + 2.6) {
        this.offPisteTimer += dt;
      } else {
        this.offPisteTimer = Math.max(0, this.offPisteTimer - dt * 2);
      }

      const deepLimit = tier.id === 'kids' ? 8.2 : tier.id === 'pro' ? 4.6 : 5.8;
      const hitDeep = Math.abs(this.lateralX) > hw + deepLimit || this.offPisteTimer > 2.2;
      if (hitCliff || hitDeep) {
        this.triggerOffPisteTumble(
          hitCliff ? 'cliff-curve' : 'deep-snow',
          side,
          worldX,
          groundY + this.airHeight,
          worldZ
        );
        return;
      }
    }

    for (const r of this.terrain.ramps) {
      if (
        r.id !== this.lastRampId &&
        !this.inAir &&
        Math.abs(this.dist - r.dist) < r.length * 0.5 &&
        Math.abs(this.lateralX - r.lateralOffset) < r.width * 0.55
      ) {
        this.lastRampId = r.id;
        this.inAir = true;
        this.airVelY = Math.max(6.4, this.forwardSpeed * 0.28);
        this.sound.playJump();
        this.particles.emitSnowSpray(new THREE.Vector3(worldX, groundY, worldZ), 0, 16, 1.3);
        this.callbacks.onEvent({ type: 'jump' });
      }
    }

    if (this.inAir) {
      this.airVelY -= 19.5 * dt;
      this.airHeight += this.airVelY * dt;
      if (this.airHeight <= 0) {
        this.airHeight = 0;
        this.airVelY = 0;
        this.inAir = false;
        this.particles.emitSnowSpray(new THREE.Vector3(worldX, groundY, worldZ), 0, 14, 1.1);
      }
    }

    for (const g of this.terrain.gates) {
      if (g.passed || g.missed) continue;
      if (this.dist >= g.dist) {
        const hitHalfWidth = g.width * 0.5 * tier.gateAssistWidth + 0.55;
        if (Math.abs(this.lateralX - g.lateralOffset) <= hitHalfWidth) {
          g.passed = true;
          this.gatesHit++;
          this.comboCount++;
          this.sound.playGatePass(this.comboCount);
          this.markGatePassedVisual(g.id);
          this.callbacks.onEvent({ type: 'gate-pass', bonusSec: 0.5, combo: this.comboCount });
        } else {
          g.missed = true;
          this.comboCount = 0;
        }
      }
    }

    if (this.airHeight < 1.35) {
      for (const o of this.terrain.obstacles) {
        if (o.hit) continue;
        const dz = Math.abs(this.dist - o.dist);
        const dx = Math.abs(this.lateralX - o.lateralOffset);
        if (dz < o.radius + 0.55 && dx < o.radius + 0.45) {
          o.hit = true;
          this.crashes++;
          this.crashWobbleTimer = 0.65;
          this.forwardSpeed = Math.max(6.5, this.forwardSpeed * (1 - 0.36 * tier.crashPenaltyMult));
          this.sound.playCrash();
          this.particles.emitSnowSpray(new THREE.Vector3(worldX, groundY + 0.4, worldZ), 0, 24, 1.4);
          this.animateObstacleHit(o.id, o.kind);
          this.callbacks.onEvent({ type: 'crash', kind: o.kind });
        }
      }
    }

    const yaw = -Math.atan2(this.lateralVel, Math.max(8, this.forwardSpeed));
    this.positionSkierAt(
      worldX,
      groundY + this.airHeight,
      worldZ,
      yaw,
      input.steer,
      tuckFactor,
      brakeFactor
    );
    this.skierFillLight.position.set(worldX, groundY + this.airHeight + 2.8, worldZ + 2.5);

    this.skiTracks.sample(worldX, groundY, worldZ, yaw, this.dist, !this.inAir, input.steer);
    if (!this.inAir && (Math.abs(input.steer) > 0.14 || brakeFactor > 0.18)) {
      const burstCount = Math.ceil((Math.abs(input.steer) * 1.35 + brakeFactor * 1.15) * 4.5);
      this.particles.emitSnowSpray(
        new THREE.Vector3(worldX, groundY, worldZ),
        brakeFactor > 0.3 && Math.abs(input.steer) < 0.15 ? 0 : Math.sign(input.steer || 1),
        burstCount,
        0.78 + (this.forwardSpeed / 24) * 0.5,
        yaw
      );
    }

    const speedKmh = this.forwardSpeed * 3.6;
    if (speedKmh > this.maxSpeedKmh) this.maxSpeedKmh = speedKmh;
    this.sound.updateSkiAudio(
      this.forwardSpeed / Math.max(12, baseMaxMs),
      Math.max(Math.abs(input.steer), brakeFactor * 0.9),
      this.inAir,
      true
    );

    this.ghostRecordAccum += dt;
    if (this.ghostRecordAccum >= 0.08) {
      this.ghostRecordAccum = 0;
      this.recordedGhost.push({
        time: this.elapsedSec,
        dist: this.dist,
        lateralX: this.lateralX,
        lean: input.steer,
        crouch: tuckFactor,
        airY: this.airHeight,
      });
    }

    const ghostDeltaSec = this.updateGhostPlayback();

    // Skifahrer-zentrierte Verfolger-Kamera:
    // Der gesteuerte Skifahrer bleibt horizontal immer mittig im Monitor verankert,
    // während sich Piste, Tore, Fangnetze und Bergwelt beim Steuern unter ihm verschieben & drehen!
    const speedRatio = THREE.MathUtils.clamp(this.forwardSpeed / 26, 0, 1.2);
    const bodyScale = THREE.MathUtils.clamp(this.playerRig.root.scale.x, 0.72, 1.18);
    const presetCfg =
      this.cameraPreset === 'close'
        ? { dist: 2.95, distSpd: 0.52, height: 1.44, heightSpd: 0.18, fov: 53, fovSpd: 5.5, lookLift: 1.38, ahead: 16 }
        : this.cameraPreset === 'standard'
          ? { dist: 4.15, distSpd: 0.78, height: 2.02, heightSpd: 0.28, fov: 57, fovSpd: 7.5, lookLift: 1.12, ahead: 19 }
          : { dist: 5.7, distSpd: 1.05, height: 2.8, heightSpd: 0.38, fov: 61, fovSpd: 9.0, lookLift: 0.92, ahead: 23 };

    const scaleBlend = 0.36 + bodyScale * 0.64;
    const camDistBack = (presetCfg.dist + speedRatio * presetCfg.distSpd) * scaleBlend;
    const camHeight = (presetCfg.height + speedRatio * presetCfg.heightSpd) * scaleBlend + this.airHeight * 0.42;

    const targetCamYaw = yaw * 0.72 + THREE.MathUtils.clamp(-input.steer * 0.14, -0.16, 0.16);
    this.camYawSmooth = THREE.MathUtils.lerp(this.camYawSmooth, targetCamYaw, 1 - Math.exp(-9.0 * dt));
    const sinC = Math.sin(this.camYawSmooth);
    const cosC = Math.cos(this.camYawSmooth);

    const camX = worldX + sinC * camDistBack;
    const camZ = worldZ + cosC * camDistBack;
    const lookX = worldX - sinC * presetCfg.ahead;
    const lookZ = worldZ - cosC * presetCfg.ahead;

    const targetCamY = groundY + camHeight;
    const slopeDropAhead =
      this.terrain.getBaseElevation(this.dist + presetCfg.ahead * Math.max(0.35, cosC)) -
      this.terrain.getBaseElevation(this.dist);
    const targetLookY = groundY + slopeDropAhead + presetCfg.lookLift + this.airHeight * 0.35;

    this.camYSmooth = THREE.MathUtils.lerp(this.camYSmooth, targetCamY, 1 - Math.exp(-11.0 * dt));
    this.lookYSmooth = THREE.MathUtils.lerp(this.lookYSmooth, targetLookY, 1 - Math.exp(-12.0 * dt));

    this.camPosSmooth.set(camX, this.camYSmooth, camZ);
    this.camLookSmooth.set(lookX, this.lookYSmooth, lookZ);
    this.camera.position.copy(this.camPosSmooth);
    this.camera.lookAt(this.camLookSmooth);

    const targetFov = presetCfg.fov + speedRatio * presetCfg.fovSpd + (tuckFactor > 0.3 ? 2.5 : 0);
    if (Math.abs(this.camera.fov - targetFov) > 0.15) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, 1 - Math.exp(-5 * dt));
      this.camera.updateProjectionMatrix();
    }

    this.hudEmitAccum += dt;
    if (this.hudEmitAccum >= 0.05) {
      this.hudEmitAccum = 0;
      this.emitHud(ghostDeltaSec);
    }

    if (this.dist >= this.activeSlope.length) {
      this.finishRun();
    }
  }

  private triggerOffPisteTumble(
    reason: OffPisteReason,
    side: -1 | 1,
    startX: number,
    startY: number,
    startZ: number
  ): void {
    this.mode = 'offpiste-tumble';
    this.offPisteFalls++;
    this.crashes++;
    this.edgeDanger = 0;
    this.tumbleTimer = 0;
    this.tumbleLanded = false;
    this.tumbleSettledEmitted = false;
    this.tumbleReason = reason;
    this.tumbleSpeedKmh = Math.round(this.forwardSpeed * 3.6);
    this.tumbleSide = side;

    this.sound.updateSkiAudio(0, 0, false, false);
    this.sound.playOffPisteFlyOff();
    this.particles.emitSnowSpray(new THREE.Vector3(startX, startY + 0.3, startZ), side, 36, 1.8);

    this.tumblePos.set(startX, startY + 0.35, startZ);
    const outVx = side * Math.max(8.5, Math.abs(this.lateralVel) + (reason === 'cliff-curve' ? 6.0 : 3.0));
    const upVy = reason === 'cliff-curve' ? 7.4 : 4.8;
    const fwdVz = -Math.max(10.0, this.forwardSpeed * 0.72);
    this.tumbleVel.set(outVx, upVy, fwdVz);

    this.callbacks.onEvent({
      type: 'off-piste-fall',
      reason,
      speedKmh: this.tumbleSpeedKmh,
      dist: this.dist,
      phase: 'launch',
    });
  }

  private updateOffPisteTumble(dt: number): void {
    if (!this.playerRig || !this.terrain) return;
    this.tumbleTimer += dt;

    if (!this.tumbleLanded) {
      this.tumbleVel.y -= 17.5 * dt;
      this.tumblePos.addScaledVector(this.tumbleVel, dt);
      const groundY = this.terrain.getHeightAtWorld(this.tumblePos.x, this.tumblePos.z) + 0.15;

      if (this.tumblePos.y <= groundY && this.tumbleVel.y <= 0) {
        this.tumblePos.y = groundY;
        this.tumbleLanded = true;
        this.tumbleVel.set(0, 0, 0);
        this.sound.playCrash();
        this.particles.emitSnowSpray(this.tumblePos.clone(), 0, 44, 2.0);
      } else {
        this.playerRig.root.position.copy(this.tumblePos);
        this.playerRig.root.rotation.set(
          this.tumbleTimer * 7.5,
          this.tumbleSide * this.tumbleTimer * 5.2,
          -this.tumbleSide * this.tumbleTimer * 8.4
        );
        this.playerRig.leftArm.rotation.x = -2.1;
        this.playerRig.rightArm.rotation.x = -2.1;
      }
    }

    if (this.tumbleLanded) {
      this.playerRig.root.position.set(this.tumblePos.x, this.tumblePos.y + 0.15, this.tumblePos.z);
      this.playerRig.root.rotation.set(0.45, this.tumbleSide * 0.8, this.tumbleSide * 2.55);
      this.playerRig.bodyPivot.rotation.z = Math.sin(this.tumbleTimer * 8) * 0.12;
      this.playerRig.leftArm.rotation.x = -2.3 + Math.sin(this.tumbleTimer * 12) * 0.55;
      this.playerRig.rightArm.rotation.x = -2.3 + Math.cos(this.tumbleTimer * 12) * 0.55;
    }

    const targetCam = new THREE.Vector3(
      this.tumblePos.x - this.tumbleSide * 4.5,
      this.tumblePos.y + 4.8,
      this.tumblePos.z + 8.5
    );
    const targetLook = new THREE.Vector3(this.tumblePos.x, this.tumblePos.y + 0.7, this.tumblePos.z);
    this.camPosSmooth.lerp(targetCam, 1 - Math.exp(-5.5 * dt));
    this.camLookSmooth.lerp(targetLook, 1 - Math.exp(-7.5 * dt));
    this.camera.position.copy(this.camPosSmooth);
    this.camera.lookAt(this.camLookSmooth);

    if (
      !this.tumbleSettledEmitted &&
      this.tumbleTimer >= 2.0 &&
      (this.tumbleLanded || this.tumbleTimer >= 2.8)
    ) {
      this.tumbleSettledEmitted = true;
      this.callbacks.onEvent({
        type: 'off-piste-fall',
        reason: this.tumbleReason,
        speedKmh: this.tumbleSpeedKmh,
        dist: this.dist,
        phase: 'settled',
      });
    }
  }

  public resumeAfterOffPiste(penaltySec = 3.0): void {
    if (!this.terrain || !this.playerRig) return;

    this.dist = Math.max(12, this.dist - 14);
    this.lateralX = 0;
    this.lateralVel = 0;
    this.forwardSpeed = 0;
    this.airHeight = 0;
    this.airVelY = 0;
    this.inAir = false;
    this.offPisteTimer = 0;
    this.offPisteGraceTimer = 1.8;
    this.edgeDanger = 0;
    this.elapsedSec += penaltySec;

    this.playerRig.root.rotation.set(0, 0, 0);
    this.playerRig.bodyPivot.rotation.set(0, 0, 0);
    this.playerRig.leftLeg.rotation.set(0, 0, 0);
    this.playerRig.rightLeg.rotation.set(0, 0, 0);
    this.playerRig.torso.rotation.set(0, 0, 0);
    this.playerRig.head.rotation.set(0, 0, 0);
    this.playerRig.leftArm.rotation.set(0, 0, 0);
    this.playerRig.rightArm.rotation.set(0, 0, 0);

    const p = this.terrain.getTerrainPoint(0, this.dist);
    this.positionSkierAt(p.x, p.y, p.z, 0, 0, 0, 0);
    this.skierFillLight.position.set(p.x, p.y + 3.2, p.z + 2.8);
    this.camYawSmooth = 0;
    this.camYSmooth = p.y + 2.2;
    this.lookYSmooth = this.terrain.getHeightAtWorld(p.x, p.z - 16) + 1.25;
    this.camPosSmooth.set(p.x, this.camYSmooth, p.z + 4.2);
    this.camLookSmooth.set(p.x, this.lookYSmooth, p.z - 16);

    this.mode = 'countdown';
    this.paused = false;
    this.countdownTimer = 1.85;
    this.lastCountdownStep = 3;

    this.emitHud();
  }

  private applyCarvingRigAnimation(
    rig: AvatarRig,
    steer: number,
    tuck: number,
    brake: number,
    speedMs: number,
    inAir: boolean,
    phaseOffset = 0
  ): void {
    // Echte alpine Hüft-/Knie-Angulation (wie auf Screenshot 1):
    // Unterkörper legt sich stark in die Kurve, Oberkörper stabilisiert leicht dagegen!
    rig.bodyPivot.rotation.z = -steer * 0.48;
    rig.bodyPivot.position.y = 0.18 - tuck * 0.055 - Math.abs(steer) * 0.025;

    rig.torso.rotation.x = -(0.14 + tuck * 0.52 - brake * 0.18);
    rig.torso.rotation.z = steer * 0.19; // Hüftknick / Gegenstabilisierung
    rig.torso.rotation.y = -steer * 0.14;

    // Kurveninneres Knie beugt stärker ein, Außenbein streckt sich auf die Kante
    const leftInner = Math.max(0, -steer);
    const rightInner = Math.max(0, steer);
    const bumpMicro = inAir ? 0 : Math.sin(this.globalTime * 13 + phaseOffset) * Math.min(0.035, speedMs * 0.0016);
    rig.leftLeg.rotation.x = leftInner * 0.24 + tuck * 0.2 + bumpMicro;
    rig.rightLeg.rotation.x = rightInner * 0.24 + tuck * 0.2 - bumpMicro;
    rig.leftLeg.rotation.z = steer * 0.08 - brake * 0.1;
    rig.rightLeg.rotation.z = steer * 0.08 + brake * 0.1;

    // Skier aufkanten + Schneepflug-Stellung beim Bremsen
    rig.leftSki.rotation.z = -steer * 0.36;
    rig.rightSki.rotation.z = -steer * 0.36;
    rig.leftSki.rotation.y = -brake * 0.34;
    rig.rightSki.rotation.y = brake * 0.34;
    rig.leftSki.position.z = steer * 0.07; // Kurveninnerer Ski schiebt leicht vor!
    rig.rightSki.position.z = -steer * 0.07;

    // Aktiver Stockeinsatz am Kurveninnenarm & Balance-Haltung am Außenarm
    const baseArmX = inAir ? -0.82 : tuck > 0.25 ? 0.52 : -0.06;
    rig.leftArm.rotation.x = baseArmX - leftInner * 0.28 + rightInner * 0.12;
    rig.rightArm.rotation.x = baseArmX - rightInner * 0.28 + leftInner * 0.12;
    rig.leftArm.rotation.z = -0.08 - Math.abs(steer) * 0.14 - (inAir ? 0.22 : 0);
    rig.rightArm.rotation.z = 0.08 + Math.abs(steer) * 0.14 + (inAir ? 0.22 : 0);

    // Blick führt in die Kurve
    rig.head.rotation.y = -steer * 0.22;
    rig.head.rotation.z = steer * 0.12;
    rig.head.rotation.x = 0.08 + tuck * 0.32;

    if (rig.scarfTail) {
      rig.scarfTail.rotation.x =
        -0.24 - Math.min(0.62, speedMs * 0.022) + Math.sin(this.globalTime * 14 + phaseOffset) * 0.13;
      rig.scarfTail.rotation.y = steer * 0.35;
    }

    // Fließende Zöpfe & Pferdeschwänze wehen im Fahrtwind nach hinten und schwingen in Kurven aus!
    rig.hairParts.forEach((hp, idx) => {
      const sidePhase = idx * 0.9 + phaseOffset;
      hp.rotation.x =
        Math.min(0.58, 0.08 + speedMs * 0.022) +
        Math.sin(this.globalTime * 11.5 + sidePhase) * (0.04 + speedMs * 0.003);
      hp.rotation.z =
        steer * 0.38 + Math.sin(this.globalTime * 9.2 + sidePhase) * 0.07;
    });
  }

  private positionSkierAt(
    x: number,
    y: number,
    z: number,
    yaw: number,
    steer: number,
    tuck = 0,
    brake = 0
  ): void {
    if (!this.playerRig || !this.terrain) return;
    this.playerRig.root.position.set(x, y, z);

    const slopePitch = Math.atan2(this.terrain.getForwardGrade(x, -z), 1);
    const wobble = this.crashWobbleTimer > 0 ? Math.sin(this.crashWobbleTimer * 28) * 0.32 : 0;

    this.playerRig.root.rotation.set(slopePitch - (this.inAir ? 0.18 : 0), yaw, wobble);
    this.applyCarvingRigAnimation(
      this.playerRig,
      steer,
      tuck,
      brake,
      this.forwardSpeed,
      this.inAir,
      0
    );
  }

  private markGatePassedVisual(gateId: number): void {
    const vis = this.builtWorld?.gateVisuals.get(gateId);
    if (!vis) return;
    const green = new THREE.Color('#22c55e');
    [vis.leftPole, vis.rightPole].forEach((pole) => {
      const m = pole.material as THREE.MeshStandardMaterial;
      m.color.copy(green);
      m.emissive.copy(green);
      m.emissiveIntensity = 1.1;
    });
    const bm = vis.banner.material as THREE.MeshStandardMaterial;
    bm.color.copy(green);
    bm.emissive.copy(green);
    bm.emissiveIntensity = 0.7;
  }

  private animateObstacleHit(obstacleId: number, kind: 'snowman' | 'tree' | 'boulder'): void {
    const vis = this.builtWorld?.obstacleVisuals.get(obstacleId);
    if (!vis) return;
    if (kind === 'snowman') {
      vis.group.scale.multiplyScalar(0.38);
      vis.group.rotation.z = 0.9;
      vis.group.rotation.x = 0.6;
    }
  }

  private updateGhostPlayback(): number | null {
    if (!this.ghostRun || !this.terrain) return null;
    const frames = this.ghostRun.ghostFrames;
    if (frames.length < 2) return null;

    for (let i = 0; i < frames.length - 1; i++) {
      if (frames[i + 1].dist >= this.dist) {
        const dSpan = Math.max(0.001, frames[i + 1].dist - frames[i].dist);
        const da = THREE.MathUtils.clamp((this.dist - frames[i].dist) / dSpan, 0, 1);
        const ghostTimeAtDist = THREE.MathUtils.lerp(frames[i].time, frames[i + 1].time, da);
        return this.elapsedSec - ghostTimeAtDist;
      }
    }
    return null;
  }

  private finishRun(): void {
    if (!this.activeSlope || !this.currentParticipant) return;
    this.mode = 'finish-orbit';
    this.sound.updateSkiAudio(0, 0, false, false);
    this.sound.playFinishFanfare();

    this.recordedGhost.push({
      time: this.elapsedSec,
      dist: this.dist,
      lateralX: this.lateralX,
      lean: 0,
      crouch: 0,
      airY: 0,
    });

    const gateBonusSec = this.gatesHit * 0.5;
    const finalTime = Math.max(1.0, this.elapsedSec - gateBonusSec);

    const result: RunResult = {
      playerId: this.currentParticipant.id,
      participantName: this.currentParticipant.name,
      isAi: false,
      slopeId: this.activeSlope.id,
      rawTime: this.elapsedSec,
      gateBonusSec,
      finalTime,
      gatesHit: this.gatesHit,
      gatesTotal: this.activeSlope.gateCount,
      maxSpeedKmh: Math.round(this.maxSpeedKmh),
      crashes: this.crashes,
      offPisteFalls: this.offPisteFalls,
      pointsEarned: 0,
      ghostFrames: this.recordedGhost,
    };

    this.emitHud();
    this.triggerFireworks();
    this.callbacks.onEvent({ type: 'finish', result });
  }

  private triggerFireworks(): void {
    if (!this.builtWorld) return;
    const anchor = this.builtWorld.finishFireworkAnchor;
    const colors = ['#ef4444', '#facc15', '#38bdf8', '#22c55e', '#f97316'];
    for (let i = 0; i < 3; i++) {
      const pos = anchor.clone().add(new THREE.Vector3((i - 1) * 5.5, 2 + Math.random() * 4, -4));
      this.particles.emitFireworkBurst(pos, colors[Math.floor(Math.random() * colors.length)], 38);
    }
  }

  private updateFinishOrbit(dt: number): void {
    if (!this.playerRig || !this.terrain || !this.activeSlope) return;

    this.forwardSpeed = Math.max(0, this.forwardSpeed - 12 * dt);
    this.dist += this.forwardSpeed * dt;
    const wx = this.terrain.getCenterX(this.dist) + this.lateralX;
    const wz = -this.dist;
    const wy = this.terrain.getHeightAtWorld(wx, wz);
    this.positionSkierAt(wx, wy, wz, 0, 0, 0, this.forwardSpeed > 1 ? 0.6 : 0);

    // Jubel-Pose mit gehobenen Armen im Ziel!
    this.playerRig.leftArm.rotation.x = -2.2 + Math.sin(this.globalTime * 8) * 0.18;
    this.playerRig.rightArm.rotation.x = -2.2 + Math.cos(this.globalTime * 8) * 0.18;

    const angle = this.globalTime * 0.45;
    const targetPos = new THREE.Vector3(wx + Math.sin(angle) * 7.5, wy + 3.2, wz - Math.cos(angle) * 6.5);
    const targetLook = new THREE.Vector3(wx, wy + 1.1, wz);
    this.camPosSmooth.lerp(targetPos, 1 - Math.exp(-3.5 * dt));
    this.camLookSmooth.lerp(targetLook, 1 - Math.exp(-4.5 * dt));
    this.camera.position.copy(this.camPosSmooth);
    this.camera.lookAt(this.camLookSmooth);

    this.fireworkTimer += dt;
    if (this.fireworkTimer > 1.35) {
      this.fireworkTimer = 0;
      this.triggerFireworks();
    }
  }

  private updateDynamicLights(): void {
    if (!this.builtWorld || !this.activeWorld) return;

    const focus = this.camLookSmooth;
    const dir = new THREE.Vector3(...this.activeWorld.atmosphere.sunDirection).normalize();
    this.builtWorld.sunLight.position.copy(focus).addScaledVector(dir, 55);
    this.builtWorld.sunLight.target.position.copy(focus);
    this.builtWorld.sunLight.target.updateMatrixWorld();

    const pool = this.builtWorld.floodlightPool;
    const targets = this.builtWorld.floodlightTargets;
    if (pool.length > 0 && targets.length > 0) {
      const refZ = this.mode === 'menu-flyover' ? -this.flyDist : -this.dist;
      const sorted = targets
        .map((pos, idx) => ({ idx, d: Math.abs(pos.z - refZ) }))
        .sort((a, b) => a.d - b.d);

      for (let i = 0; i < pool.length; i++) {
        if (i < sorted.length) {
          pool[i].position.copy(targets[sorted[i].idx]);
        }
      }
    }
  }

  private emitHud(ghostDeltaSec: number | null = null): void {
    const len = this.activeSlope?.length ?? 1000;
    this.callbacks.onHudUpdate({
      elapsedSec: this.elapsedSec,
      speedKmh: Math.round(this.forwardSpeed * 3.6),
      progress: THREE.MathUtils.clamp(this.dist / len, 0, 1),
      gatesHit: this.gatesHit,
      gatesTotal: this.activeSlope?.gateCount ?? 0,
      gateBonusSec: this.gatesHit * 0.5,
      ghostDeltaSec,
      comboCount: this.comboCount,
      crashes: this.crashes,
      inAir: this.inAir,
      edgeDanger: this.edgeDanger,
    });
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.builtWorld?.dispose();
    this.liftScene.disposeContent();
    this.apresSkiScene.disposeContent();
    this.renderer.dispose();
  }
}
