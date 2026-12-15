import * as THREE from 'three';
import type { RaceParticipant } from '../types/game';
import { buildAvatarRig, attachFloatingBadge, type AvatarRig } from './AvatarBuilder';
import { ParticleSystem } from './ParticleSystem';
import { getSnowTextures, getSoftGlowTexture, getWoodTexture } from './ProceduralTextures';
import { buildAlpineMassifMesh, buildSingleSnowPine, disposeObject3D } from './WorldBuilder';

interface PartyDancer {
  rig: AvatarRig;
  basePos: THREE.Vector3;
  baseYaw: number;
  phase: number;
  mugGroup: THREE.Group;
}

export class ApresSkiScene {
  public readonly scene = new THREE.Scene();
  private contentGroup = new THREE.Group();
  private particles = new ParticleSystem();

  private dancers: PartyDancer[] = [];
  private flameMeshes: THREE.Mesh[] = [];
  private fireLight: THREE.PointLight | null = null;
  private spotPivot: THREE.Group | null = null;
  private skyUniforms: { uTime: { value: number } } | null = null;

  private elapsed = 0;
  private cheersTimer = 0;
  private fireworkTimer = 0;

  constructor() {
    this.scene.add(this.contentGroup);
    this.scene.add(this.particles.group);
  }

  public setup(participants: RaceParticipant[], mode: 'party' | 'pitstop'): void {
    this.disposeContent();
    this.elapsed = 0;
    this.cheersTimer = mode === 'party' ? 1.8 : 0.8;
    this.fireworkTimer = 0;

    this.scene.fog = new THREE.FogExp2('#0c1b33', 0.013);
    this.particles.setAtmosphere(0.6, 2.8);

    // Lichter
    const ambient = new THREE.AmbientLight('#8fb3e8', 0.72);
    const hemi = new THREE.HemisphereLight('#4873b8', '#2a1c14', 0.65);
    const moonLight = new THREE.DirectionalLight('#cce4ff', 0.9);
    moonLight.position.set(-18, 28, 22);
    this.contentGroup.add(ambient, hemi, moonLight);

    // Nachthimmel + Polarlicht
    const skyUniforms = { uTime: { value: 0 } };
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
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.3, 1.0);
          vec3 col = mix(vec3(0.08, 0.16, 0.30), vec3(0.02, 0.05, 0.14), pow(max(0.0, h), 0.6));
          if (d.y > 0.06 && d.y < 0.6) {
            float w = sin(d.x * 6.0 + uTime * 0.4) * 0.5 + 0.5;
            float m = smoothstep(0.06, 0.25, d.y) * (1.0 - smoothstep(0.28, 0.6, d.y));
            col += vec3(0.1, 0.85, 0.62) * w * m * 0.28;
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.contentGroup.add(new THREE.Mesh(new THREE.SphereGeometry(280, 24, 16), skyMat));

    // Sterne
    const starCount = 420;
    const sPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(0.12 + Math.random() * 0.88);
      sPos[i * 3] = 240 * Math.sin(ph) * Math.cos(th);
      sPos[i * 3 + 1] = 240 * Math.cos(ph);
      sPos[i * 3 + 2] = 240 * Math.sin(ph) * Math.sin(th);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    this.contentGroup.add(
      new THREE.Points(sg, new THREE.PointsMaterial({ color: '#ffffff', size: 1.4, fog: false, depthWrite: false }))
    );

    // Schnee-Platz mit Pisten-Textur
    const snowTex = getSnowTextures();
    const groundGeo = new THREE.CircleGeometry(75, 48);
    groundGeo.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(
      groundGeo,
      new THREE.MeshStandardMaterial({
        color: '#dbeafe',
        map: snowTex.map,
        bumpMap: snowTex.bumpMap,
        bumpScale: 0.12,
        roughness: 0.82,
      })
    );
    this.contentGroup.add(ground);

    // Realistische 3D-Alpenmassive rund um den Après-Ski-Platz
    const snowCapMat = new THREE.MeshStandardMaterial({ color: '#dceafa', roughness: 0.75 });
    for (let m = 0; m < 3; m++) {
      const ang = -Math.PI * 0.5 + (m - 1) * 1.15;
      const massif = buildAlpineMassifMesh({
        widthX: 165,
        depthZ: 75,
        segX: 44,
        segZ: 20,
        maxHeight: 58 + (m % 2) * 12,
        rockHex: '#2c3d55',
        snowHex: '#d8e9ff',
        shadowHex: '#6382ad',
        hazeHex: '#0c1b33',
        seed: 4.2 + m * 3.7,
      });
      massif.position.set(Math.cos(ang) * 76, -4, Math.sin(ang) * 76);
      massif.lookAt(0, 8, 0);
      this.contentGroup.add(massif);
    }

    // Weich verschneite Alpentannen im Halbkreis hinter Hütte & Schirmbar
    const woodTex = getWoodTexture();
    const trunkMat = new THREE.MeshStandardMaterial({ map: woodTex, color: '#5c3a24', roughness: 0.9 });
    const pineMat = new THREE.MeshStandardMaterial({ color: '#133f30', roughness: 0.85, flatShading: false });
    for (let i = 0; i < 30; i++) {
      const ang = (i / 30) * Math.PI * 2 + 0.15;
      if (Math.sin(ang) > 0.68 && Math.abs(Math.cos(ang)) < 0.48) continue;
      const dist = 16.5 + (i % 5) * 4.5;
      const sc = 0.88 + (i % 4) * 0.16;
      const t = buildSingleSnowPine(trunkMat, pineMat, snowCapMat);
      t.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
      t.rotation.y = i * 0.9;
      t.scale.setScalar(sc);
      this.contentGroup.add(t);
    }

    // Gemütliche Almhütte hinten links
    const hut = new THREE.Group();
    hut.position.set(-7.5, 0, -6.5);
    hut.rotation.y = 0.52;
    const hBody = new THREE.Mesh(
      new THREE.BoxGeometry(7.2, 4.0, 5.6),
      new THREE.MeshStandardMaterial({ map: woodTex, color: '#9c6644', roughness: 0.85 })
    );
    hBody.position.y = 2.0;
    const darkWood = new THREE.MeshStandardMaterial({ color: '#4a2c18', roughness: 0.9 });
    const hRoofL = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.3, 6.4), darkWood);
    hRoofL.position.set(-1.95, 4.7, 0);
    hRoofL.rotation.z = 0.52;
    const hRoofR = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.3, 6.4), darkWood);
    hRoofR.position.set(1.95, 4.7, 0);
    hRoofR.rotation.z = -0.52;
    const snowRoofL = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.24, 6.5), snowCapMat);
    snowRoofL.position.set(-2.0, 4.92, 0);
    snowRoofL.rotation.z = 0.52;
    const snowRoofR = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.24, 6.5), snowCapMat);
    snowRoofR.position.set(2.0, 4.92, 0);
    snowRoofR.rotation.z = -0.52;
    const winMat = new THREE.MeshStandardMaterial({
      color: '#ffd166',
      emissive: new THREE.Color('#ffaa33'),
      emissiveIntensity: 1.9,
    });
    for (const wx of [-1.8, 1.8]) {
      const w = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.1, 0.2), winMat);
      w.position.set(wx, 2.2, 2.82);
      hut.add(w);
    }
    const hutGlow = new THREE.PointLight('#ffaa44', 28, 22, 1.5);
    hutGlow.position.set(0, 2.5, 4.0);
    hut.add(hBody, hRoofL, hRoofR, snowRoofL, snowRoofR, hutGlow);
    this.contentGroup.add(hut);

    // Legendäre Schirmbar hinten rechts
    const bar = new THREE.Group();
    bar.position.set(4.5, 0, -4.2);

    const counter = new THREE.Mesh(
      new THREE.CylinderGeometry(2.6, 2.4, 1.15, 8),
      new THREE.MeshStandardMaterial({ map: woodTex, color: '#7c4a2d', roughness: 0.85 })
    );
    counter.position.y = 0.58;
    const counterTop = new THREE.Mesh(
      new THREE.CylinderGeometry(2.85, 2.85, 0.16, 8),
      new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.45 })
    );
    counterTop.position.y = 1.2;
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.16, 4.8, 8),
      new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.5 })
    );
    pole.position.y = 2.4;

    // Rot-weiß gestreifter Schirm-Baldachin
    const umbrella = new THREE.Group();
    umbrella.position.y = 4.55;
    for (let s = 0; s < 8; s++) {
      const seg = new THREE.Mesh(
        new THREE.ConeGeometry(3.8, 1.35, 8, 1, false, (s * Math.PI) / 4, Math.PI / 4),
        new THREE.MeshStandardMaterial({
          color: s % 2 === 0 ? '#dc2626' : '#f8fafc',
          roughness: 0.55,
          side: THREE.DoubleSide,
        })
      );
      umbrella.add(seg);
    }

    // Glühende Lichterkette um den Schirmrand
    const glowTex = getSoftGlowTexture();
    const bulbColors = ['#fde047', '#ff595e', '#38bdf8', '#4ade80'];
    for (let b = 0; b < 12; b++) {
      const ang = (b / 12) * Math.PI * 2;
      const col = bulbColors[b % bulbColors.length];
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 6, 6),
        new THREE.MeshStandardMaterial({ color: col, emissive: new THREE.Color(col), emissiveIntensity: 2.0 })
      );
      bulb.position.set(Math.cos(ang) * 3.65, 3.85, Math.sin(ang) * 3.65);
      bar.add(bulb);

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTex,
          color: col,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      halo.position.copy(bulb.position);
      halo.scale.set(1.2, 1.2, 1);
      bar.add(halo);
    }

    // Kupferner Jagertee-Kessel auf dem Tresen
    const kettle = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 10, 10),
      new THREE.MeshStandardMaterial({ color: '#d97706', metalness: 0.72, roughness: 0.25 })
    );
    kettle.position.set(-0.9, 1.62, 1.1);
    const barLight = new THREE.PointLight('#ffcf75', 32, 18, 1.4);
    barLight.position.set(0, 3.3, 0);
    bar.add(counter, counterTop, pole, umbrella, kettle, barLight);

    // Rotierende Party-Lichtkegel unter dem Schirm
    this.spotPivot = new THREE.Group();
    this.spotPivot.position.set(0, 3.7, 0);
    const coneMat = new THREE.MeshBasicMaterial({
      color: '#fde047',
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    for (let c = 0; c < 2; c++) {
      const beam = new THREE.Mesh(new THREE.ConeGeometry(1.6, 5.2, 10, 1, true), coneMat);
      beam.position.set(c === 0 ? 1.4 : -1.4, -2.0, 0);
      beam.rotation.z = c === 0 ? -0.45 : 0.45;
      this.spotPivot.add(beam);
    }
    bar.add(this.spotPivot);
    this.contentGroup.add(bar);

    // Lagerfeuer / Feuerschale im Vordergrund
    const firePit = new THREE.Group();
    firePit.position.set(0.3, 0, -0.4);
    for (let r = 0; r < 10; r++) {
      const ang = (r / 10) * Math.PI * 2;
      const stone = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.24, 0),
        new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.9 })
      );
      stone.position.set(Math.cos(ang) * 0.9, 0.14, Math.sin(ang) * 0.9);
      firePit.add(stone);
    }
    for (let l = 0; l < 3; l++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 1.2, 6), darkWood);
      log.rotation.z = Math.PI / 2;
      log.rotation.y = (l * Math.PI) / 3;
      log.position.y = 0.15;
      firePit.add(log);
    }
    const flameColors = ['#ff5a1f', '#ff9800', '#fde047'];
    for (let f = 0; f < 3; f++) {
      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.36 - f * 0.08, 1.15 - f * 0.18, 7),
        new THREE.MeshBasicMaterial({ color: flameColors[f], transparent: true, opacity: 0.9 })
      );
      flame.position.set((f - 1) * 0.12, 0.55 + f * 0.1, 0);
      firePit.add(flame);
      this.flameMeshes.push(flame);
    }
    this.fireLight = new THREE.PointLight('#ff8c2b', 34, 16, 1.4);
    this.fireLight.position.set(0, 1.2, 0);
    firePit.add(this.fireLight);
    this.contentGroup.add(firePit);

    // Tanzende Avatare mit dampfendem Jagertee / Kinderpunsch-Becher
    const list = mode === 'pitstop' ? participants.slice(0, 1) : participants;
    const count = list.length;
    const radius = count === 1 ? 2.1 : 3.4;
    const spanAngle = Math.min(Math.PI * 1.15, Math.max(0.65, count * 0.46));

    list.forEach((part, idx) => {
      const rig = buildAvatarRig({
        avatarId: part.avatarId,
        hairStyle: part.hairStyle,
        hairColor: part.hairColor,
      });
      rig.leftSki.visible = false;
      rig.rightSki.visible = false;
      rig.poles.forEach((p) => {
        p.visible = false;
      });
      attachFloatingBadge(rig.root, part.name, part.color);

      // Becher in die rechte Hand setzen
      const mugGroup = new THREE.Group();
      const mugBody = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.09, 0.22, 10),
        new THREE.MeshStandardMaterial({
          color: part.tier === 'kids' ? '#38bdf8' : '#b45309',
          roughness: 0.4,
        })
      );
      const drinkTop = new THREE.Mesh(
        new THREE.CircleGeometry(0.095, 10),
        new THREE.MeshBasicMaterial({ color: part.tier === 'kids' ? '#fde047' : '#d97706' })
      );
      drinkTop.rotation.x = -Math.PI / 2;
      drinkTop.position.y = 0.112;
      mugGroup.add(mugBody, drinkTop);
      mugGroup.position.set(0.11, -0.27, -0.22);
      rig.rightArm.add(mugGroup);

      const t = count === 1 ? 0 : (idx / (count - 1) - 0.5) * spanAngle;
      const px = Math.sin(t) * radius + 0.35;
      const pz = Math.cos(t) * radius * 0.65 - 2.1;
      const basePos = new THREE.Vector3(px, 0, pz);
      const baseYaw = Math.atan2(0.3 - px, -0.4 - pz) + Math.PI;

      rig.root.position.copy(basePos);
      rig.root.rotation.y = baseYaw;
      this.contentGroup.add(rig.root);

      this.dancers.push({
        rig,
        basePos,
        baseYaw,
        phase: idx * 1.15,
        mugGroup,
      });
    });
  }

  public triggerCheers(): void {
    this.cheersTimer = 2.6;
    const colors = ['#facc15', '#ef4444', '#38bdf8', '#22c55e', '#f97316'];
    for (let i = 0; i < 3; i++) {
      const pos = new THREE.Vector3((i - 1) * 3.8, 5.5 + Math.random() * 2.0, -3.5);
      this.particles.emitFireworkBurst(pos, colors[i % colors.length], 28);
    }
  }

  public update(dt: number): void {
    const safeDt = Math.min(dt, 0.05);
    this.elapsed += safeDt;

    if (this.skyUniforms) {
      this.skyUniforms.uTime.value = this.elapsed;
    }

    if (this.spotPivot) {
      this.spotPivot.rotation.y += safeDt * 1.15;
    }

    // Flackerndes Lagerfeuer
    this.flameMeshes.forEach((fl, i) => {
      const s = 0.85 + Math.sin(this.elapsed * 12 + i * 2.1) * 0.22;
      fl.scale.set(1, s, 1);
      fl.rotation.z = Math.sin(this.elapsed * 9 + i) * 0.14;
    });
    if (this.fireLight) {
      this.fireLight.intensity = 30 + Math.sin(this.elapsed * 16) * 6;
    }

    const cheering = this.cheersTimer > 0;
    if (this.cheersTimer > 0) {
      this.cheersTimer = Math.max(0, this.cheersTimer - safeDt);
      this.fireworkTimer += safeDt;
      if (this.fireworkTimer > 0.75) {
        this.fireworkTimer = 0;
        const colors = ['#fde047', '#ef4444', '#38bdf8'];
        this.particles.emitFireworkBurst(
          new THREE.Vector3((Math.random() - 0.5) * 6, 5.5, -3.5),
          colors[Math.floor(Math.random() * colors.length)],
          24
        );
      }
    }

    for (const d of this.dancers) {
      const bounceSpeed = cheering ? 9.5 : 5.2;
      const hop = Math.abs(Math.sin(this.elapsed * bounceSpeed + d.phase)) * (cheering ? 0.34 : 0.14);
      d.rig.root.position.set(d.basePos.x, hop, d.basePos.z);
      d.rig.root.rotation.y = d.baseYaw + Math.sin(this.elapsed * 2.4 + d.phase) * 0.18;
      d.rig.bodyPivot.rotation.z = Math.sin(this.elapsed * 4.5 + d.phase) * 0.12;

      if (cheering) {
        d.rig.rightArm.rotation.x = -1.65 + Math.sin(this.elapsed * 10 + d.phase) * 0.25;
        d.rig.leftArm.rotation.x = -1.45 + Math.cos(this.elapsed * 10 + d.phase) * 0.25;
      } else {
        d.rig.rightArm.rotation.x = -0.65 + Math.sin(this.elapsed * 3.5 + d.phase) * 0.2;
        d.rig.leftArm.rotation.x = Math.sin(this.elapsed * 4.2 + d.phase) * 0.35;
      }

      for (const hp of d.rig.hairParts) {
        hp.rotation.z = Math.sin(this.elapsed * 6.5 + d.phase) * 0.16;
      }
    }
  }

  public applyCamera(camera: THREE.PerspectiveCamera): void {
    const orbit = Math.sin(this.elapsed * 0.22) * 0.32;
    const dist = 11.8;
    camera.position.set(
      Math.sin(orbit) * dist,
      4.5 + Math.sin(this.elapsed * 0.3) * 0.22,
      Math.cos(orbit) * dist + 0.8
    );
    // Tiefes LookAt hebt Lagerfeuer, Schirmbar und alle Tänzer sauber über die untere UI-Leiste!
    camera.lookAt(0.2, 0.35, -1.8);
    camera.fov = 53;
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
    this.dancers = [];
    this.flameMeshes = [];
    this.fireLight = null;
    this.spotPivot = null;
    this.skyUniforms = null;
    this.particles.clearSpray();
  }
}
