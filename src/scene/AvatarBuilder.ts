import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { AVATAR_MAP, HAIR_COLOR_MAP } from '../data/avatars';
import type { AvatarAppearance, AvatarDef, HairColorId, OutfitPattern } from '../types/game';
import {
  createBibNumberTexture,
  getOutfitPatternTextures,
  getPantsFabricTexture,
} from './ProceduralTextures';

export interface AvatarRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  leftSki: THREE.Group;
  rightSki: THREE.Group;
  poles: THREE.Object3D[];
  scarfTail: THREE.Mesh | null;
  hairParts: THREE.Object3D[];
}

const RAINBOW_HEXES = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#0ea5e9', '#ec4899'];
const UP = new THREE.Vector3(0, 1, 0);

function makeMat(hex: string, roughness = 0.65, metalness = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex),
    roughness,
    metalness,
  });
}

function getHairSegmentColor(colorId: HairColorId, segmentIdx: number): string {
  if (colorId === 'rainbow') {
    return RAINBOW_HEXES[segmentIdx % RAINBOW_HEXES.length];
  }
  return HAIR_COLOR_MAP[colorId]?.hex ?? '#dca54c';
}

function addShadow(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

/** Glattes, konisches Körpersegment exakt zwischen zwei Gelenkpunkten. */
function limbBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  radiusA: number,
  radiusB: number,
  mat: THREE.Material,
  radialSegments = 24
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radiusB, radiusA, len, radialSegments, 1, false),
    mat
  );
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  return mesh;
}

function jointSphere(p: THREE.Vector3, r: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 18), mat);
  m.position.copy(p);
  return m;
}

/** Tailliertes Carving-Ski mit aufgebogener Schaufel, leichtem Tail-Rocker und Kantenprofil. */
function createCarvingSkiGeometry(
  length: number,
  tipW: number,
  waistW: number,
  tailW: number,
  thick: number
): THREE.BufferGeometry {
  const half = length / 2;
  const shape = new THREE.Shape();
  const N = 20;
  const widthAt = (u: number) => {
    const edge = u >= 0 ? tipW : tailW;
    return waistW + (edge - waistW) * Math.min(1, u * u * 1.15);
  };
  const tipRound = 0.11;
  const tailRound = 0.05;
  const yStart = -half + tailRound;
  const yEnd = half - tipRound;

  shape.moveTo(widthAt(-1) / 2, yStart);
  for (let i = 1; i <= N; i++) {
    const y = yStart + (i / N) * (yEnd - yStart);
    shape.lineTo(widthAt(y / half) / 2, y);
  }
  shape.quadraticCurveTo(tipW / 2, half, 0, half);
  shape.quadraticCurveTo(-tipW / 2, half, -widthAt(yEnd / half) / 2, yEnd);
  for (let i = N - 1; i >= 0; i--) {
    const y = yStart + (i / N) * (yEnd - yStart);
    shape.lineTo(-widthAt(y / half) / 2, y);
  }
  shape.quadraticCurveTo(-tailW / 2, -half, 0, -half);
  shape.quadraticCurveTo(tailW / 2, -half, widthAt(-1) / 2, yStart);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thick,
    bevelEnabled: true,
    bevelThickness: thick * 0.25,
    bevelSize: thick * 0.25,
    bevelSegments: 2,
    curveSegments: 12,
    steps: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -thick / 2, 0);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const tipStart = half - 0.36;
  const tailStart = half - 0.14;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    let y = pos.getY(i);
    if (-z > tipStart) {
      const k = (-z - tipStart) / 0.36;
      y += k * k * 0.14;
    } else if (z > tailStart) {
      const k = (z - tailStart) / 0.14;
      y += k * k * 0.04;
    }
    pos.setY(i, y);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Gebogenes Brillen-/Riemen-Segment, das sich um Kopf oder Helm schmiegt (-Z = vorne). */
function headBand(
  radius: number,
  height: number,
  arc: number,
  mat: THREE.Material,
  front = true
): THREE.Mesh {
  const start = front ? Math.PI - arc / 2 : -arc / 2;
  const geo = new THREE.CylinderGeometry(radius, radius * 0.98, height, 40, 1, true, start, arc);
  const m = new THREE.Mesh(geo, mat);
  if (!Array.isArray(m.material)) {
    (m.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  }
  return m;
}

function hashNumber(text: string): number {
  let h = 7;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) % 997;
  return 1 + (h % 98);
}

export function buildAvatarRig(appearance: AvatarAppearance): AvatarRig {
  const def: AvatarDef = AVATAR_MAP[appearance.avatarId] ?? AVATAR_MAP['kid-leo'];
  const hairColorId: HairColorId = appearance.hairColor || def.defaultHairColor;
  const hairStyle = appearance.hairStyle || def.defaultHairStyle;
  const pattern: OutfitPattern = def.outfitPattern ?? 'quilted-down';
  const isOnePiece =
    Boolean(def.isOnesieSuit) ||
    (pattern === 'polka-snow' && def.jacketColor.toLowerCase() === def.pantsColor.toLowerCase());

  const jacketTextures = getOutfitPatternTextures(pattern, def.jacketColor, def.accentColor);
  const pantsTextures = isOnePiece
    ? getOutfitPatternTextures(pattern, def.pantsColor, def.accentColor)
    : getPantsFabricTexture();

  const root = new THREE.Group();
  root.scale.setScalar(def.scale);

  // ─────────── Ski, Bindung & realistische Mehrschnallen-Skischuhe (-Z = bergab) ───────────
  const leftSki = new THREE.Group();
  const rightSki = new THREE.Group();
  leftSki.position.set(-0.18, 0.03, 0);
  rightSki.position.set(0.18, 0.03, 0);

  const skiMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(def.skiColor),
    roughness: 0.24,
    metalness: 0.16,
    clearcoat: 0.85,
    clearcoatRoughness: 0.16,
  });
  const skiTipAccentMat = makeMat('#e0f2fe', 0.3, 0.15);
  const skiStripeMat = makeMat(def.accentColor, 0.35, 0.2);
  const skiEdgeMat = makeMat('#cbd5e1', 0.22, 0.88);
  const bindingMat = makeMat('#1e293b', 0.4, 0.45);
  const bindingChromeMat = makeMat('#e2e8f0', 0.2, 0.9);
  const bootShellHex = def.bootColor ?? '#f8fafc';
  const bootShellMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(bootShellHex),
    roughness: 0.28,
    metalness: 0.06,
    clearcoat: 0.72,
    clearcoatRoughness: 0.2,
  });
  const bootDarkMat = makeMat('#0f172a', 0.52, 0.12);
  const buckleMat = makeMat('#334155', 0.25, 0.82);

  const skiGeo = createCarvingSkiGeometry(1.88, 0.136, 0.098, 0.122, 0.024);
  const buildSingleSki = (group: THREE.Group, side: -1 | 1) => {
    const ski = new THREE.Mesh(skiGeo, skiMat);
    ski.position.set(0, 0, -0.06);
    group.add(ski);

    // Helle Schaufel-Kappe & Mittelstreifen wie auf echten Carving-Skiern (Screenshot 1 & 2)
    const tipSplash = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.008, 0.34, 2, 0.004), skiTipAccentMat);
    tipSplash.position.set(0, 0.038, -0.78);
    tipSplash.rotation.x = 0.24;
    group.add(tipSplash);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.006, 1.12), skiStripeMat);
    stripe.position.set(0, 0.017, -0.18);
    group.add(stripe);

    const base = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.006, 1.56), skiEdgeMat);
    base.position.set(0, -0.015, -0.06);
    group.add(base);

    // Bindungsplatte, Vorder- & Fersenautomat + Skibremse
    const plate = new THREE.Mesh(new RoundedBoxGeometry(0.084, 0.032, 0.46, 2, 0.01), bindingMat);
    plate.position.set(0, 0.028, 0.02);
    group.add(plate);
    const toe = new THREE.Mesh(new RoundedBoxGeometry(0.096, 0.056, 0.085, 2, 0.02), bindingChromeMat);
    toe.position.set(0, 0.056, -0.19);
    group.add(toe);
    const heel = new THREE.Mesh(new RoundedBoxGeometry(0.096, 0.078, 0.11, 2, 0.022), bindingMat);
    heel.position.set(0, 0.068, 0.235);
    group.add(heel);
    const stopper = new THREE.Mesh(new THREE.BoxGeometry(0.128, 0.012, 0.03), bindingChromeMat);
    stopper.position.set(0, 0.038, 0.165);
    group.add(stopper);

    // Realistischer Alpin-Skischuh: Sohle, weiße Hartschale, dunkler Innenschuh, Fersenkappe, 4 Schnallen
    const sole = new THREE.Mesh(new RoundedBoxGeometry(0.112, 0.032, 0.33, 2, 0.01), bootDarkMat);
    sole.position.set(0, 0.058, 0.02);
    group.add(sole);

    const shell = new THREE.Mesh(new RoundedBoxGeometry(0.118, 0.125, 0.295, 3, 0.042), bootShellMat);
    shell.position.set(0, 0.13, 0.02);
    group.add(shell);

    // Dunkler Fersen-/Sohlenkeil hinten (gut aus der Verfolger-Kamera sichtbar wie in Screenshot 2!)
    const heelSpine = new THREE.Mesh(new RoundedBoxGeometry(0.068, 0.22, 0.055, 2, 0.018), bootDarkMat);
    heelSpine.position.set(0, 0.2, 0.145);
    heelSpine.rotation.x = -0.16;
    group.add(heelSpine);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.073, 0.079, 0.215, 26), bootShellMat);
    cuff.position.set(0, 0.285, 0.042);
    cuff.rotation.x = -0.2;
    group.add(cuff);

    const innerLiner = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.068, 0.055, 24), bootDarkMat);
    innerLiner.position.set(0, 0.39, 0.022);
    innerLiner.rotation.x = -0.2;
    group.add(innerLiner);

    const powerStrap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.076, 0.076, 0.036, 26, 1, true),
      bootDarkMat
    );
    powerStrap.position.set(0, 0.355, 0.027);
    powerStrap.rotation.x = -0.2;
    group.add(powerStrap);

    for (let b = 0; b < 4; b++) {
      const buckle = new THREE.Mesh(new RoundedBoxGeometry(0.048, 0.015, 0.028, 1, 0.005), buckleMat);
      const by = 0.135 + b * 0.064;
      buckle.position.set(side * 0.052, by, -0.065 + b * 0.024);
      buckle.rotation.set(-0.2, 0, side * 0.1);
      group.add(buckle);
    }
  };

  buildSingleSki(leftSki, -1);
  buildSingleSki(rightSki, 1);
  root.add(leftSki, rightSki);

  // ─────────── Körper-Pivot über den Bindungen für aktive Carving-Arbeit ───────────
  const bodyPivot = new THREE.Group();
  bodyPivot.position.set(0, 0.18, 0);
  root.add(bodyPivot);

  // Bei Einteilern ('polka-snow' / 'onesie-plush') trägt die Hose direkt die gemusterte Textur;
  // bei normalen Hosen wird die weiße Twill-/Falten-Textur mit pantsColor eingefärbt.
  const pantsMat = new THREE.MeshStandardMaterial({
    color: isOnePiece ? new THREE.Color('#ffffff') : new THREE.Color(def.pantsColor),
    roughness: pattern === 'onesie-plush' ? 0.9 : 0.78,
    map: pantsTextures.map,
    bumpMap: pantsTextures.bumpMap,
    bumpScale: 0.028,
  });

  const jacketMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ffffff'),
    roughness:
      pattern === 'knit-sweater' || pattern === 'nordic-sweater'
        ? 0.88
        : pattern === 'onesie-plush'
          ? 0.92
          : 0.54,
    map: jacketTextures.map,
    bumpMap: jacketTextures.bumpMap,
    bumpScale: pattern === 'quilted-down' ? 0.045 : 0.032,
  });

  const accentMat = makeMat(def.accentColor, 0.52);
  const skinMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(def.skinColor),
    roughness: 0.58,
    sheen: 0.35,
    sheenColor: new THREE.Color('#ffd8c4'),
  });
  const hatMat = makeMat(def.helmetOrHatColor, 0.48);
  const gloveMat = makeMat('#18212f', 0.65);

  // ─────────── Echt artikulierte 2-Segment-Beine (Oberschenkel + Kniegelenk + Unterschenkel) ───────────
  const THIGH_LEN = 0.335;
  const SHIN_LEN = 0.295;

  const buildLeg = (side: -1 | 1): { legGroup: THREE.Group; kneeGroup: THREE.Group } => {
    const legGroup = new THREE.Group();
    legGroup.position.set(side * 0.135, 0.72, 0.04);

    const hipOrigin = new THREE.Vector3(0, 0, 0);
    const kneePos = new THREE.Vector3(0, -THIGH_LEN, 0);
    legGroup.add(jointSphere(hipOrigin, 0.103, pantsMat));
    legGroup.add(limbBetween(hipOrigin, kneePos, 0.105, 0.083, pantsMat, 26));

    const kneeGroup = new THREE.Group();
    kneeGroup.position.copy(kneePos);
    const kneeOrigin = new THREE.Vector3(0, 0, 0);
    const anklePos = new THREE.Vector3(0, -SHIN_LEN, 0);
    kneeGroup.add(jointSphere(kneeOrigin, 0.082, pantsMat));
    kneeGroup.add(limbBetween(kneeOrigin, anklePos, 0.081, 0.072, pantsMat, 26));

    // Hosen-Schneefang / Saum sauber über dem Skischuhschaft
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.089, 0.095, 0.085, 24), pantsMat);
    cuff.position.set(0, -SHIN_LEN + 0.032, 0);
    kneeGroup.add(cuff);

    legGroup.add(kneeGroup);

    // Sportliche Grundstellung (für Studio-Vorschau, Lift & Après-Ski)
    legGroup.rotation.set(0.44, 0, -side * 0.06);
    kneeGroup.rotation.set(-0.72, 0, 0);

    return { legGroup, kneeGroup };
  };

  const builtLeftLeg = buildLeg(-1);
  const builtRightLeg = buildLeg(1);
  const leftLeg = builtLeftLeg.legGroup;
  const rightLeg = builtRightLeg.legGroup;
  const leftKnee = builtLeftLeg.kneeGroup;
  const rightKnee = builtRightLeg.kneeGroup;
  bodyPivot.add(leftLeg, rightLeg);

  // Hüft-/Gesäßpartie mit realistischer menschlicher Form (verbindet Beine und Oberkörper nahtlos)
  const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.195, 28, 20), pantsMat);
  pelvis.scale.set(1.06, 0.72, 0.82);
  pelvis.position.set(0, 0.72, 0.055);
  bodyPivot.add(pelvis);

  // ─────────── Menschlicher Oberkörper (Schultern, Brust, Taille, Jacke/Pullover) ───────────
  const torso = new THREE.Group();
  torso.position.set(0, 0.72, 0.045);
  bodyPivot.add(torso);

  const isSweater = pattern === 'knit-sweater' || pattern === 'nordic-sweater';
  const torsoProfile = (
    isSweater
      ? [
          [0.0, -0.05],
          [0.175, -0.045],
          [0.196, 0.02],
          [0.2, 0.14],
          [0.214, 0.28],
          [0.232, 0.42],
          [0.236, 0.5],
          [0.21, 0.57],
          [0.155, 0.61],
          [0.095, 0.635],
          [0.0, 0.64],
        ]
      : [
          [0.0, -0.05],
          [0.182, -0.045],
          [0.206, 0.02],
          [0.212, 0.14],
          [0.226, 0.28],
          [0.244, 0.42],
          [0.248, 0.5],
          [0.222, 0.57],
          [0.165, 0.61],
          [0.102, 0.635],
          [0.0, 0.64],
        ]
  ).map(([r, y]) => new THREE.Vector2(r, y));

  const jacketGeo = new THREE.LatheGeometry(torsoProfile, 40);
  const jacket = new THREE.Mesh(jacketGeo, jacketMat);
  jacket.scale.set(1.04, 1, 0.76);
  torso.add(jacket);

  // Rippstrick-Bund bei Pullovern, Jackensaum bei Skijacken (nicht bei Einteilern)
  if (!isOnePiece) {
    const hemMat = isSweater
      ? makeMat(def.jacketColor, 0.9)
      : makeMat(def.jacketColor, 0.6);
    const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.2, 0.055, 36), hemMat);
    hem.scale.set(1.04, 1, 0.77);
    hem.position.y = 0.0;
    torso.add(hem);
  }

  // Kragen / Rollkragen / Kapuze
  if (isSweater) {
    const ribCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.092, 0.115, 0.09, 30),
      makeMat(def.jacketColor, 0.9)
    );
    ribCollar.position.set(0, 0.645, -0.005);
    torso.add(ribCollar);
  } else {
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.125, 0.1, 30), jacketMat);
    collar.position.set(0, 0.645, 0);
    torso.add(collar);

    const zipper = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, 0.54, 0.014),
      makeMat('#cbd5e1', 0.28, 0.78)
    );
    zipper.position.set(0, 0.31, -0.176);
    torso.add(zipper);

    // Realistisch anliegende Jackenkapuze im Nacken (außer bei Kapuzen-Onesies, wo die Kapuze auf dem Kopf sitzt)
    if (!def.isOnesieSuit) {
      const backHood = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 16), jacketMat);
      backHood.scale.set(1.22, 0.58, 0.72);
      backHood.position.set(0, 0.6, 0.145);
      torso.add(backHood);
    }
  }

  // Sanft gerundete Schultern
  for (const side of [-1, 1] as const) {
    const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.088, 22, 16), jacketMat);
    shoulder.scale.set(1.02, 0.88, 0.92);
    shoulder.position.set(side * 0.228, 0.52, 0);
    torso.add(shoulder);
  }

  // Spezielle Kostüm-Onesie- & Kinder-Details (an echten menschlichen Skifahrern!)
  if (def.isToddler && !isOnePiece) {
    for (const sx of [-0.095, 0.095]) {
      const strapF = new THREE.Mesh(new RoundedBoxGeometry(0.044, 0.44, 0.018, 1, 0.006), pantsMat);
      strapF.position.set(sx, 0.3, -0.175);
      const strapB = strapF.clone();
      strapB.position.z = 0.175;
      torso.add(strapF, strapB);
    }
  }

  if (def.id === 'penguin') {
    // Weißes Pinguin-Bauchfeld am Kuschel-Onesie
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.18, 24, 18), makeMat('#f8fafc', 0.85));
    belly.scale.set(0.88, 1.38, 0.32);
    belly.position.set(0, 0.3, -0.148);
    torso.add(belly);
  } else if (def.id === 'santa') {
    const belt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.214, 0.212, 0.068, 36),
      makeMat('#111827', 0.4, 0.2)
    );
    belt.scale.set(1.05, 1, 0.78);
    belt.position.set(0, 0.17, 0);
    torso.add(belt);
    const buckle = new THREE.Mesh(
      new RoundedBoxGeometry(0.1, 0.08, 0.025, 2, 0.008),
      makeMat('#facc15', 0.25, 0.85)
    );
    buckle.position.set(0, 0.17, -0.172);
    const furTrim = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.56, 0.022), makeMat('#ffffff', 0.95));
    furTrim.position.set(0, 0.33, -0.178);
    torso.add(buckle, furTrim);
  } else if (def.id === 'dino-rexi') {
    // Plüsch-Dinoschwanz & Rückenzacken auf dem Kostüm-Skianzug
    const tail = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.48, 20), jacketMat);
    tail.rotation.x = Math.PI * 0.62;
    tail.position.set(0, 0.1, 0.32);
    torso.add(tail);
    for (let s = 0; s < 4; s++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.14, 14), accentMat);
      spike.rotation.x = Math.PI * 0.48;
      spike.position.set(0, 0.18 + s * 0.13, 0.2);
      torso.add(spike);
    }
  }

  // Dezente Startnummer nur bei sportlichen Rennjacken (NICHT auf Punkte-Anzug, Strickpulli oder Onesies,
  // damit die Outfits aus Screenshot 1 & 2 von hinten unverdeckt zur Geltung kommen!)
  if (pattern === 'retro-chevron') {
    const bibGroup = new THREE.Group();
    bibGroup.position.set(0, 0.35, 0.176);
    bibGroup.rotation.x = -0.05;
    const numberTex = createBibNumberTexture(hashNumber(def.id), def.accentColor);
    const numberPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.21, 0.18),
      new THREE.MeshStandardMaterial({ map: numberTex, roughness: 0.65 })
    );
    bibGroup.add(numberPlane);
    torso.add(bibGroup);
  }

  // Schal
  let scarfTail: THREE.Mesh | null = null;
  if (def.accessory === 'scarf') {
    const scarfCollar = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.042, 14, 32), accentMat);
    scarfCollar.rotation.x = Math.PI / 2;
    scarfCollar.position.set(0, 0.65, 0);
    torso.add(scarfCollar);

    scarfTail = new THREE.Mesh(new RoundedBoxGeometry(0.095, 0.028, 0.38, 2, 0.01), accentMat);
    scarfTail.position.set(0.085, 0.61, 0.22);
    scarfTail.rotation.x = -0.26;
    torso.add(scarfTail);
  }

  // ─────────── Natürliche Arme, Handschuhe & dünne Metall-Skistöcke ───────────
  const poleShaftMat = makeMat('#334155', 0.25, 0.85);
  const poleBasketMat = makeMat('#0f172a', 0.5, 0.2);
  const poleGripMat = makeMat('#0f172a', 0.62, 0.1);

  const poles: THREE.Object3D[] = [];

  const buildArm = (side: -1 | 1): { armGroup: THREE.Group; elbowGroup: THREE.Group } => {
    const armGroup = new THREE.Group();
    armGroup.position.set(side * 0.232, 0.52, 0);

    // Sportliche Skihaltung: Oberarm + artikuliertes Ellbogengelenk für echten Stockeinsatz!
    const shoulderP = new THREE.Vector3(0, 0, 0);
    const elbowPos = new THREE.Vector3(side * 0.105, -0.23, -0.04);

    armGroup.add(jointSphere(shoulderP, 0.068, jacketMat));
    armGroup.add(limbBetween(shoulderP, elbowPos, 0.068, 0.058, jacketMat, 24));

    const elbowGroup = new THREE.Group();
    elbowGroup.position.copy(elbowPos);
    const elbowOrigin = new THREE.Vector3(0, 0, 0);
    const wrist = new THREE.Vector3(-side * 0.02, -0.17, -0.18);

    elbowGroup.add(jointSphere(elbowOrigin, 0.058, jacketMat));
    elbowGroup.add(limbBetween(elbowOrigin, wrist, 0.057, 0.049, jacketMat, 24));

    const cuffDir = new THREE.Vector3().subVectors(wrist, elbowOrigin).normalize();
    const sleeveCuff = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.052, 0.036, 20),
      isSweater ? makeMat(def.jacketColor, 0.9) : gloveMat
    );
    sleeveCuff.position.copy(wrist).addScaledVector(cuffDir, -0.015);
    sleeveCuff.quaternion.setFromUnitVectors(UP, cuffDir);
    elbowGroup.add(sleeveCuff);

    // Skihandschuh mit Daumen
    const glove = new THREE.Mesh(new THREE.SphereGeometry(0.052, 20, 16), gloveMat);
    glove.scale.set(0.92, 1.0, 1.25);
    glove.position.copy(wrist).addScaledVector(cuffDir, 0.038);
    elbowGroup.add(glove);

    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.035, 6, 10), gloveMat);
    thumb.position.copy(glove.position).add(new THREE.Vector3(-side * 0.032, 0.016, -0.025));
    thumb.rotation.set(0.55, 0, side * 0.55);
    elbowGroup.add(thumb);

    // Schlanker Alpin-Skistock schräg nach außen-hinten wie im Video!
    const poleHolder = new THREE.Group();
    const gripCenter = glove.position.clone();
    const poleDir = new THREE.Vector3(side * 0.38, -0.66, 0.65).normalize();
    const poleLen = 1.18;
    const gripTop = gripCenter.clone().addScaledVector(poleDir, -0.065);
    const gripBottom = gripCenter.clone().addScaledVector(poleDir, 0.085);
    poleHolder.add(limbBetween(gripTop, gripBottom, 0.018, 0.016, poleGripMat, 14));

    const poleTip = gripCenter.clone().addScaledVector(poleDir, poleLen);
    poleHolder.add(limbBetween(gripBottom, poleTip, 0.0085, 0.006, poleShaftMat, 12));

    // Schneeteller + Stahlspitze
    const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.01, 20), poleBasketMat);
    basket.position.copy(gripCenter).addScaledVector(poleDir, poleLen - 0.075);
    basket.quaternion.setFromUnitVectors(UP, poleDir);
    poleHolder.add(basket);

    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0045, 8, 18), poleGripMat);
    strap.position.copy(gripTop).add(new THREE.Vector3(0, 0.01, 0.01));
    strap.rotation.y = Math.PI / 2;
    poleHolder.add(strap);

    elbowGroup.add(poleHolder);
    poles.push(poleHolder);

    armGroup.add(elbowGroup);
    return { armGroup, elbowGroup };
  };

  const builtLeftArm = buildArm(-1);
  const builtRightArm = buildArm(1);
  const leftArm = builtLeftArm.armGroup;
  const rightArm = builtRightArm.armGroup;
  const leftElbow = builtLeftArm.elbowGroup;
  const rightElbow = builtRightArm.elbowGroup;
  torso.add(leftArm, rightArm);

  // ─────────── Menschlicher Hals, Kopf & Gesicht (natürliche Kopfgröße!) ───────────
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.068, 0.11, 22), skinMat);
  neck.position.set(0, 0.675, -0.01);
  torso.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.805, -0.018);
  head.scale.setScalar(def.headScale);
  torso.add(head);

  // Anatomisch geformter menschlicher Kopf (leicht oval statt Kugelballon)
  const headSphere = new THREE.Mesh(new THREE.SphereGeometry(0.155, 36, 28), skinMat);
  headSphere.scale.set(0.92, 1.08, 0.98);
  head.add(headSphere);

  // Augen, Augenbrauen, Nase, dezenter Mund & Ohren (-Z ist vorne)
  const eyeWhiteMat = makeMat('#ffffff', 0.22);
  const irisMat = makeMat('#3b2a1a', 0.2);
  const glintMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  for (const ex of [-0.052, 0.052]) {
    const white = new THREE.Mesh(new THREE.SphereGeometry(0.021, 18, 14), eyeWhiteMat);
    white.scale.set(1, 0.95, 0.5);
    white.position.set(ex, 0.022, -0.138);
    head.add(white);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), irisMat);
    iris.scale.set(1, 1, 0.45);
    iris.position.set(ex, 0.021, -0.149);
    head.add(iris);
    const glint = new THREE.Mesh(new THREE.SphereGeometry(0.004, 8, 6), glintMat);
    glint.position.set(ex + 0.004, 0.027, -0.154);
    head.add(glint);

    const brow = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.005, 0.028, 4, 8),
      makeMat(getHairSegmentColor(hairColorId, 0), 0.8)
    );
    brow.rotation.z = Math.PI / 2 + (ex < 0 ? -0.12 : 0.12);
    brow.position.set(ex, 0.058, -0.142);
    head.add(brow);
  }

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.042, 16), skinMat);
  nose.rotation.x = -Math.PI * 0.36;
  nose.position.set(0, -0.006, -0.154);
  head.add(nose);

  const lips = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.007, 0.032, 6, 12),
    makeMat('#b85d5d', 0.55)
  );
  lips.rotation.z = Math.PI / 2;
  lips.position.set(0, -0.052, -0.14);
  head.add(lips);

  for (const side of [-1, 1] as const) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.032, 16, 12), skinMat);
    ear.scale.set(0.45, 0.95, 0.72);
    ear.position.set(side * 0.144, 0.005, 0.005);
    head.add(ear);
  }

  // Gesunde frische Winterwangen
  if (def.isToddler || def.category === 'kids') {
    const blushMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#f48c8c'),
      roughness: 0.8,
      transparent: true,
      opacity: 0.45,
    });
    for (const bx of [-0.082, 0.082]) {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.024, 16, 12), blushMat);
      cheek.scale.set(1.15, 0.75, 0.35);
      cheek.position.set(bx, -0.024, -0.13);
      head.add(cheek);
    }
  }

  // Accessoires (Alpin-Skibrille mit Band, Sonnenbrille, Bart, Schnauzer)
  if (
    def.accessory === 'goggles' ||
    def.accessory === 'yeti-goggles' ||
    def.accessory === 'sunglasses' ||
    def.accessory === 'heart-glasses'
  ) {
    const lensHex =
      def.accessory === 'sunglasses'
        ? '#0f172a'
        : def.accessory === 'yeti-goggles'
          ? '#38bdf8'
          : def.accessory === 'heart-glasses'
            ? '#f43f5e'
            : '#f97316';
    const frameMat = makeMat(def.accessory === 'heart-glasses' ? '#ffffff' : '#111827', 0.32, 0.2);
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(lensHex),
      roughness: 0.06,
      metalness: 0.55,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
      emissive: new THREE.Color(lensHex),
      emissiveIntensity: 0.14,
      iridescence: 0.65,
    });
    const isSporty = def.accessory === 'goggles' || def.accessory === 'yeti-goggles';
    const g = new THREE.Group();
    g.position.set(0, 0.028, 0);
    const frame = headBand(0.168, isSporty ? 0.074 : 0.056, isSporty ? 1.85 : 1.65, frameMat);
    const lens = headBand(0.173, isSporty ? 0.058 : 0.044, isSporty ? 1.68 : 1.5, lensMat);
    g.add(frame, lens);
    if (isSporty) {
      const strapMat = makeMat('#1e293b', 0.65);
      const strapBand = headBand(0.171, 0.032, Math.PI * 2 - 1.8, strapMat, false);
      g.add(strapBand);
    }
    head.add(g);
  } else if (def.accessory === 'round-glasses') {
    const rimMat = makeMat('#d97706', 0.3, 0.75);
    for (const sx of [-0.052, 0.052]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.0055, 10, 28), rimMat);
      ring.position.set(sx, 0.022, -0.15);
      head.add(ring);
    }
    const bridge = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.03, 8), rimMat);
    bridge.rotation.z = Math.PI / 2;
    bridge.position.set(0, 0.028, -0.153);
    head.add(bridge);
  } else if (def.accessory === 'mustache') {
    const stacheMat = makeMat('#e2e8f0', 0.82);
    for (const side of [-1, 1] as const) {
      const half = new THREE.Mesh(new THREE.CapsuleGeometry(0.015, 0.042, 6, 12), stacheMat);
      half.rotation.z = Math.PI / 2 + side * 0.32;
      half.position.set(side * 0.032, -0.032, -0.15);
      head.add(half);
    }
  } else if (def.accessory === 'santa-beard') {
    const beardMat = makeMat('#f8fafc', 0.92);
    const beard = new THREE.Mesh(
      new THREE.SphereGeometry(0.125, 24, 18, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.65),
      beardMat
    );
    beard.scale.set(0.95, 1.35, 0.88);
    beard.position.set(0, -0.048, -0.038);
    head.add(beard);
  }

  // Frisur, Helm oder Onesie-Kapuze
  const hairParts: THREE.Object3D[] = [];
  buildHairAndHeadwear(head, def, hairStyle, hairColorId, hatMat, accentMat, jacketMat, hairParts);

  addShadow(root);

  return {
    root,
    bodyPivot,
    leftLeg,
    rightLeg,
    leftKnee,
    rightKnee,
    torso,
    head,
    leftArm,
    rightArm,
    leftElbow,
    rightElbow,
    leftSki,
    rightSki,
    poles,
    scarfTail,
    hairParts,
  };
}

function buildNaturalHairCrown(head: THREE.Group, colorId: HairColorId, withParting = true): void {
  const hairHex = getHairSegmentColor(colorId, 0);
  const baseMat = makeMat(hairHex, 0.72);
  const cap = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 36, 24, 0, Math.PI * 2, 0, Math.PI * 0.62),
    baseMat
  );
  cap.scale.set(0.95, 1.07, 1.02);
  cap.position.set(0, 0.015, 0.012);
  cap.rotation.x = -0.18;
  head.add(cap);

  // Nackenhaar-Abdeckung hinten
  const nape = new THREE.Mesh(
    new THREE.SphereGeometry(0.148, 28, 18, -Math.PI * 0.42, Math.PI * 0.84, Math.PI * 0.35, Math.PI * 0.42),
    baseMat
  );
  nape.rotation.y = Math.PI;
  nape.position.set(0, -0.01, 0.018);
  head.add(nape);

  if (withParting) {
    // Dezenter Mittelscheitel + seitliche Haarsträhnen (wie beim Mädchen in Screenshot 2!)
    const partLine = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.008, 0.18, 4, 10),
      makeMat('#3b2316', 0.9)
    );
    partLine.rotation.x = Math.PI / 2 - 0.12;
    partLine.position.set(0, 0.162, 0.01);
    head.add(partLine);
  }
}

/** Baut einen geflochtenen Zopf, der natürlich über den Rücken/die Schulter fällt und im Wind mitschwingt. */
function buildFlowingBraid(
  side: -1 | 1 | 0,
  colorId: HairColorId,
  accentMat: THREE.Material,
  outwardFlare = 0.0
): THREE.Group {
  const braid = new THREE.Group();
  if (side === 0) {
    braid.position.set(0, 0.02, 0.155);
  } else {
    braid.position.set(side * 0.105, -0.02, 0.12);
  }

  const tieTop = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.009, 10, 24), accentMat);
  tieTop.rotation.x = Math.PI / 2;
  braid.add(tieTop);

  const segments = 7;
  for (let b = 0; b < segments; b++) {
    const t = b / (segments - 1);
    const r = 0.033 - t * 0.012;
    const segMat = makeMat(getHairSegmentColor(colorId, b + (side > 0 ? 1 : 0)), 0.72);
    const seg = new THREE.Mesh(new THREE.SphereGeometry(r, 18, 14), segMat);
    // Zopfglieder leicht versetzt für echte Flecht-Optik!
    const weaveX = (b % 2 === 0 ? 1 : -1) * 0.007;
    const x =
      side * (0.012 + t * 0.045 + outwardFlare * t * 0.24) + weaveX;
    const y = -0.032 - b * 0.046 + outwardFlare * t * t * 0.14;
    const z = 0.014 + t * 0.055;
    seg.scale.set(1.05, 1.28, 0.92);
    seg.position.set(x, y, z);
    braid.add(seg);
  }

  // Kleines Haargummi + Quaste am Zopfende
  const endY = -0.032 - (segments - 1) * 0.046 + outwardFlare * 0.14;
  const endX = side * (0.057 + outwardFlare * 0.24);
  const endZ = 0.069;
  const tieEnd = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.006, 8, 20), accentMat);
  tieEnd.rotation.x = Math.PI / 2;
  tieEnd.position.set(endX, endY - 0.02, endZ);
  braid.add(tieEnd);

  const tassel = new THREE.Mesh(
    new THREE.ConeGeometry(0.02, 0.065, 14),
    makeMat(getHairSegmentColor(colorId, segments), 0.75)
  );
  tassel.rotation.x = Math.PI;
  tassel.position.set(endX, endY - 0.055, endZ + 0.008);
  braid.add(tassel);

  return braid;
}

/** Baut eine kuschelige Kostüm-Onesie-Kapuze um den menschlichen Kopf (Gesicht bleibt vorne frei!). */
function buildOnesieHoodShell(
  head: THREE.Group,
  hoodMat: THREE.Material
): THREE.Group {
  const hoodGroup = new THREE.Group();
  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(0.174, 36, 26, 0, Math.PI * 2, 0, Math.PI * 0.74),
    hoodMat
  );
  shell.scale.set(0.98, 1.08, 1.05);
  shell.rotation.x = -0.34;
  shell.position.set(0, 0.008, 0.022);
  hoodGroup.add(shell);
  head.add(hoodGroup);
  return hoodGroup;
}

function buildSkiHelmet(
  head: THREE.Group,
  hatMat: THREE.MeshStandardMaterial,
  accentMat: THREE.MeshStandardMaterial
): void {
  const helmetMat = new THREE.MeshPhysicalMaterial({
    color: hatMat.color,
    roughness: 0.34,
    metalness: 0.12,
    clearcoat: 0.55,
    clearcoatRoughness: 0.25,
  });
  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(0.172, 36, 24, 0, Math.PI * 2, 0, Math.PI * 0.6),
    helmetMat
  );
  shell.scale.set(0.97, 1.05, 1.04);
  shell.position.set(0, 0.022, 0.012);
  shell.rotation.x = -0.14;
  head.add(shell);

  // Ohrpolster & Belüftungsstreifen wie bei modernen Alpin-Helmen
  const padMat = makeMat('#1e293b', 0.75);
  for (const side of [-1, 1] as const) {
    const earPad = new THREE.Mesh(new THREE.SphereGeometry(0.044, 16, 12), padMat);
    earPad.scale.set(0.55, 1.15, 0.95);
    earPad.position.set(side * 0.152, -0.012, 0.015);
    head.add(earPad);
  }

  // Hochgeschobenes Skibrillen-Akzentband an der Helmstirn (wie in Screenshot 2!)
  const topGoggleRim = headBand(0.178, 0.048, 1.45, padMat, true);
  topGoggleRim.position.set(0, 0.11, -0.004);
  const topGoggleLens = headBand(
    0.182,
    0.036,
    1.32,
    new THREE.MeshPhysicalMaterial({
      color: accentMat.color,
      roughness: 0.12,
      metalness: 0.45,
      clearcoat: 0.9,
    }),
    true
  );
  topGoggleLens.position.set(0, 0.11, -0.004);
  head.add(topGoggleRim, topGoggleLens);
}

function buildHairAndHeadwear(
  head: THREE.Group,
  def: AvatarDef,
  hairStyle: AvatarAppearance['hairStyle'],
  hairColorId: HairColorId,
  hatMat: THREE.MeshStandardMaterial,
  accentMat: THREE.MeshStandardMaterial,
  jacketMat: THREE.MeshStandardMaterial,
  hairParts: THREE.Object3D[]
): void {
  // 1) Kostüm-Onesies im Standard-Look: echte Menschen mit Kapuzen-Details auf dem Kopf!
  if (def.isOnesieSuit && hairStyle === 'default') {
    if (def.headwear === 'penguin-head') {
      const hood = buildOnesieHoodShell(head, jacketMat);
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.1, 18), makeMat('#f97316', 0.4));
      beak.rotation.x = -Math.PI * 0.36;
      beak.position.set(0, 0.165, -0.145);
      hood.add(beak);
      for (const sx of [-0.055, 0.055]) {
        const eyeBtn = new THREE.Mesh(new THREE.SphereGeometry(0.018, 14, 12), makeMat('#ffffff', 0.3));
        eyeBtn.position.set(sx, 0.18, -0.115);
        hood.add(eyeBtn);
      }
      return;
    }
    if (def.headwear === 'yeti-horns') {
      const hood = buildOnesieHoodShell(head, jacketMat);
      const hornMat = makeMat('#fef3c7', 0.45);
      for (const side of [-1, 1] as const) {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.14, 18), hornMat);
        horn.position.set(side * 0.115, 0.18, -0.01);
        horn.rotation.z = -side * 0.48;
        hood.add(horn);
      }
      return;
    }
    if (def.headwear === 'dino-crest') {
      const hood = buildOnesieHoodShell(head, jacketMat);
      for (let i = 0; i < 4; i++) {
        const sp = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.11, 16), accentMat);
        const ang = (i - 1.5) * 0.36;
        sp.position.set(0, Math.cos(ang) * 0.19, Math.sin(ang) * 0.18 + 0.02);
        sp.rotation.x = ang;
        hood.add(sp);
      }
      return;
    }
    if (def.headwear === 'unicorn-horn') {
      const hood = buildOnesieHoodShell(head, jacketMat);
      const horn = new THREE.Mesh(
        new THREE.ConeGeometry(0.034, 0.18, 20),
        makeMat('#facc15', 0.22, 0.78)
      );
      horn.position.set(0, 0.21, -0.08);
      horn.rotation.x = 0.36;
      hood.add(horn);
      for (let i = 0; i < 4; i++) {
        const tuft = new THREE.Mesh(
          new THREE.SphereGeometry(0.048, 18, 14),
          makeMat(getHairSegmentColor(hairColorId, i), 0.7)
        );
        tuft.position.set(0, 0.14 - i * 0.055, 0.14 + i * 0.02);
        hood.add(tuft);
      }
      return;
    }
  }

  // 2) Zwei lange Flechtzöpfe (Screenshot 2: wahlweise mit Helm/Stirnschutz bei Kindern oder natürlichem Scheitel)
  if (hairStyle === 'pigtails') {
    buildNaturalHairCrown(head, hairColorId, true);
    if (def.id === 'toddler-lotta') {
      // Leichter Alpin-Kopfschutz/Helm oben auf dem Scheitel genau wie auf Screenshot 2!
      buildSkiHelmet(head, hatMat, accentMat);
    }
    for (const side of [-1, 1] as const) {
      const braid = buildFlowingBraid(side, hairColorId, accentMat, 0.0);
      head.add(braid);
      hairParts.push(braid);
    }
    return;
  }

  if (hairStyle === 'pippi') {
    buildNaturalHairCrown(head, hairColorId, true);
    for (const side of [-1, 1] as const) {
      const braid = buildFlowingBraid(side, hairColorId, accentMat, 0.65);
      head.add(braid);
      hairParts.push(braid);
    }
    return;
  }

  if (hairStyle === 'ponytail') {
    buildNaturalHairCrown(head, hairColorId, false);
    const tail = buildFlowingBraid(0, hairColorId, accentMat, 0.0);
    head.add(tail);
    hairParts.push(tail);
    return;
  }

  if (hairStyle === 'mohawk') {
    buildSkiHelmet(head, hatMat, accentMat);
    for (let i = 0; i < 6; i++) {
      const brush = new THREE.Mesh(
        new RoundedBoxGeometry(0.032, 0.095, 0.055, 2, 0.01),
        makeMat(getHairSegmentColor(hairColorId, i), 0.65)
      );
      const ang = (i - 2.5) * 0.28;
      brush.position.set(0, Math.cos(ang) * 0.195, Math.sin(ang) * 0.19);
      brush.rotation.x = ang;
      head.add(brush);
    }
    return;
  }

  if (hairStyle === 'afro') {
    buildNaturalHairCrown(head, hairColorId, false);
    const offsets: [number, number, number, number][] = [
      [0, 0.13, 0.02, 0.11],
      [-0.1, 0.1, 0.02, 0.09],
      [0.1, 0.1, 0.02, 0.09],
      [-0.12, 0.02, 0.06, 0.085],
      [0.12, 0.02, 0.06, 0.085],
      [0, 0.06, 0.12, 0.095],
      [-0.08, 0.11, 0.1, 0.085],
      [0.08, 0.11, 0.1, 0.085],
    ];
    offsets.forEach(([x, y, z, r], i) => {
      const curl = new THREE.Mesh(
        new THREE.SphereGeometry(r, 20, 16),
        makeMat(getHairSegmentColor(hairColorId, i), 0.85)
      );
      curl.position.set(x, y, z);
      head.add(curl);
    });
    return;
  }

  if (hairStyle === 'spacebuns') {
    buildNaturalHairCrown(head, hairColorId, true);
    for (const side of [-1, 1] as const) {
      const bun = new THREE.Mesh(
        new THREE.SphereGeometry(0.068, 22, 18),
        makeMat(getHairSegmentColor(hairColorId, side > 0 ? 2 : 0), 0.76)
      );
      bun.position.set(side * 0.125, 0.135, 0.02);
      head.add(bun);

      const band = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.01, 10, 24), accentMat);
      band.position.set(side * 0.11, 0.115, 0.02);
      band.rotation.y = Math.PI / 2;
      band.rotation.x = side * 0.45;
      head.add(band);
    }
    return;
  }

  if (hairStyle === 'spiky') {
    buildNaturalHairCrown(head, hairColorId, false);
    for (let i = 0; i < 9; i++) {
      const gx = ((i % 3) - 1) * 0.065;
      const gz = (Math.floor(i / 3) - 1) * 0.065;
      const lock = new THREE.Mesh(
        new THREE.ConeGeometry(0.038, 0.095, 14),
        makeMat(getHairSegmentColor(hairColorId, i), 0.72)
      );
      lock.position.set(gx, 0.155, gz);
      lock.rotation.set(gz * 1.4 - 0.15, 0, -gx * 1.6);
      head.add(lock);
    }
    return;
  }

  if (hairStyle === 'beanie') {
    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.148, 0.032, 12, 30), accentMat);
    brim.rotation.x = Math.PI / 2;
    brim.position.set(0, 0.075, 0.005);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.156, 30, 20, 0, Math.PI * 2, 0, Math.PI * 0.56),
      hatMat
    );
    dome.scale.set(1, 1.18, 1.04);
    dome.position.set(0, 0.07, 0.01);
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.048, 20, 16), makeMat('#f8fafc', 0.92));
    pom.position.set(0, 0.255, 0.03);
    head.add(brim, dome, pom);
    return;
  }

  if (hairStyle === 'helmet') {
    buildSkiHelmet(head, hatMat, accentMat);
    return;
  }

  // 'default': Charakter-typischer realistischer Look
  if (def.headwear === 'pom-beanie' || def.headwear === 'santa-hat' || def.headwear === 'elf-hat') {
    const brim = new THREE.Mesh(
      new THREE.TorusGeometry(0.15, 0.034, 12, 30),
      def.headwear === 'pom-beanie' ? accentMat : makeMat('#ffffff', 0.92)
    );
    brim.rotation.x = Math.PI / 2;
    brim.position.set(0, 0.075, 0.005);
    head.add(brim);

    const coneHeight = def.headwear === 'pom-beanie' ? 0.2 : 0.3;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.148, coneHeight, 24), hatMat);
    cone.position.set(0, def.headwear === 'pom-beanie' ? 0.165 : 0.205, 0.03);
    cone.rotation.x = 0.26;
    head.add(cone);

    const tipColor = def.headwear === 'elf-hat' ? '#facc15' : '#ffffff';
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.046, 20, 16), makeMat(tipColor, 0.6));
    pom.position.set(0, def.headwear === 'pom-beanie' ? 0.26 : 0.33, 0.085);
    head.add(pom);
  } else if (def.headwear === 'retro-headband') {
    buildNaturalHairCrown(head, hairColorId, false);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.163, 0.163, 0.052, 32), hatMat);
    band.position.set(0, 0.07, 0.005);
    head.add(band);
  } else if (def.headwear === 'fur-hood') {
    const hood = buildOnesieHoodShell(head, hatMat);
    const furRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.152, 0.034, 12, 30),
      makeMat('#f8fafc', 0.95)
    );
    furRim.position.set(0, 0.015, -0.095);
    hood.add(furRim);
  } else if (def.headwear === 'alpine-hat') {
    buildNaturalHairCrown(head, hairColorId, false);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.23, 0.022, 32), hatMat);
    brim.position.set(0, 0.095, 0);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.148, 0.135, 32), hatMat);
    crown.position.set(0, 0.165, 0);
    const feather = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.14, 12), makeMat('#fef3c7', 0.7));
    feather.position.set(0.13, 0.21, 0);
    feather.rotation.z = -0.32;
    head.add(brim, crown, feather);
  } else {
    buildNaturalHairCrown(head, hairColorId, false);
  }
}

export function attachFloatingBadge(root: THREE.Group, labelText: string, borderHex: string): void {
  const canvas = document.createElement('canvas');
  canvas.width = 280;
  canvas.height = 68;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(13, 25, 42, 0.82)';
    ctx.beginPath();
    ctx.roundRect(10, 10, 260, 48, 24);
    ctx.fill();
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText.slice(0, 16), 140, 35);
  }

  const tex = new THREE.CanvasTexture(canvas);
  const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(spriteMat);
  sprite.position.set(0, 2.15, 0);
  sprite.scale.set(2.1, 0.52, 1);
  root.add(sprite);
}

export function buildGhostSkier(
  appearance: AvatarAppearance,
  colorHex: string,
  labelText: string
): AvatarRig {
  const rig = buildAvatarRig(appearance);
  const ghostColor = new THREE.Color(colorHex);

  const ghostMat = new THREE.MeshStandardMaterial({
    color: ghostColor,
    emissive: ghostColor,
    emissiveIntensity: 0.45,
    transparent: true,
    opacity: 0.42,
    roughness: 0.3,
    depthWrite: false,
  });

  rig.root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.material = ghostMat;
      obj.castShadow = false;
      obj.receiveShadow = false;
    }
  });

  attachFloatingBadge(rig.root, `👻 ${labelText}`, colorHex);
  return rig;
}
