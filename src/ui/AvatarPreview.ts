import * as THREE from 'three';
import { buildAvatarRig, type AvatarRig } from '../scene/AvatarBuilder';
import { getSnowTextures } from '../scene/ProceduralTextures';
import { disposeObject3D } from '../scene/WorldBuilder';
import type { AvatarAppearance } from '../types/game';

export class AvatarPreview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private turntable = new THREE.Group();
  private currentRig: AvatarRig | null = null;
  private currentKey = '';
  private active = false;
  private rafId = 0;
  private lastMs = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    });
    this.renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio || 1, 1.5), 2));
    this.renderer.setSize(220, 235, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;

    this.camera = new THREE.PerspectiveCamera(34, 220 / 235, 0.1, 30);
    this.camera.position.set(0, 1.24, 3.35);
    this.camera.lookAt(0, 0.92, 0);

    const hemi = new THREE.HemisphereLight('#cce8ff', '#7ea6cf', 0.95);
    const keyLight = new THREE.DirectionalLight('#fff8eb', 1.85);
    keyLight.position.set(2.4, 4.2, 3.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    const rimLight = new THREE.DirectionalLight('#7dd3fc', 1.05);
    rimLight.position.set(-3.0, 2.2, -2.5);
    this.scene.add(hemi, keyLight, rimLight);

    const snowTex = getSnowTextures();
    const snowBase = new THREE.Mesh(
      new THREE.CylinderGeometry(1.12, 1.22, 0.16, 44),
      new THREE.MeshStandardMaterial({
        color: '#eef7ff',
        map: snowTex.map,
        bumpMap: snowTex.bumpMap,
        bumpScale: 0.05,
        roughness: 0.72,
      })
    );
    snowBase.position.y = -0.08;
    snowBase.receiveShadow = true;
    this.turntable.add(snowBase);
    this.scene.add(this.turntable);
  }

  public setAppearance(appearance: AvatarAppearance): void {
    const key = `${appearance.avatarId}:${appearance.hairStyle}:${appearance.hairColor}`;
    if (this.currentKey === key && this.currentRig) return;
    this.currentKey = key;

    if (this.currentRig) {
      this.turntable.remove(this.currentRig.root);
      disposeObject3D(this.currentRig.root);
      this.currentRig = null;
    }

    this.currentRig = buildAvatarRig(appearance);
    this.currentRig.root.rotation.y = Math.PI * 0.88;
    this.turntable.add(this.currentRig.root);
    this.renderer.render(this.scene, this.camera);
  }

  public setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      this.lastMs = performance.now();
      this.rafId = requestAnimationFrame(this.loop);
    } else {
      cancelAnimationFrame(this.rafId);
    }
  }

  private loop = (nowMs: number): void => {
    if (!this.active) return;
    this.rafId = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastMs) / 1000));
    this.lastMs = nowMs;

    this.turntable.rotation.y += dt * 0.75;
    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    if (this.currentRig) disposeObject3D(this.currentRig.root);
    this.renderer.dispose();
  }
}
