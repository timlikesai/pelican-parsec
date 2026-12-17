import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CosmosBackdrop } from './CosmosBackdrop';
import { TrackRenderer } from './TrackRenderer';
import { EntityFactory } from './EntityFactory';
import { PelicanRig } from './PelicanRig';
import { FxParticles } from './FxParticles';
import { PerformanceGovernor } from './PerformanceGovernor';
import { hexToNumber, paletteForSector, type SectorPalette } from '../game/palettes';
import { PLAYER_X, TITLE_SPEED } from '../game/simulation';
import type { GameState, SimEvent } from '../game/types';

const BASE_FOV = 40;
const CAM_X = 0.8;
const CAM_Y = 3.55;
const LOOK_Y = 3.35;
const BASE_Z = 15.1;
const MIN_HALF_WIDTH = 8.2;
const FOV_TAN = Math.tan((BASE_FOV * Math.PI) / 360);
const POPUP_LIFETIME = 1.15;
/** Menu scenes only need 30 fps; gameplay stays uncapped for the governor. */
const MENU_FRAME_INTERVAL = 1 / 30;

/** True for CPU rasterizers (SwiftShader/llvmpipe): drop costly MSAA and HiDPI. */
function isSoftwareRenderer(gl: WebGLRenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info') as { UNMASKED_RENDERER_WEBGL: number } | null;
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '') : '';
    return /swiftshader|llvmpipe|softpipe|software/i.test(name);
  } catch {
    return false;
  }
}

export interface GameRendererOptions {
  canvas: HTMLCanvasElement;
  popupLayer: HTMLElement;
  reducedMotion?: boolean;
  seed?: number;
  /** Adaptive resolution governor (default true). Disable for fixed-quality captures/tests. */
  autoQuality?: boolean;
}

export interface RendererStats {
  calls: number;
  triangles: number;
  /** Visible mesh/points/sprite objects in the scene (renderable parts of the world). */
  sceneObjects: number;
  /** Approximate triangles submitted by visible scene geometry. */
  sceneTriangles: number;
  width: number;
  height: number;
  /** Effective device pixel ratio after adaptive quality scaling. */
  pixelRatio: number;
  bloomStrength: number;
  /** Adaptive quality multiplier (1 = full, ~0.6 = floor). */
  renderScale: number;
  /** Most recent completed governor sampling window in frames per second (0 before first). */
  fpsEstimate: number;
  autoQuality: boolean;
  /** True when running on a CPU WebGL rasterizer (MSAA + HiDPI automatically lowered). */
  softwareRenderer: boolean;
  governorReductions: number;
  governorUpgrades: number;
  liveParticles: number;
  /** Currently rendered entity groups by kind (id reconciliation guard). */
  entityVisuals: Record<string, number>;
}

interface PopupItem {
  el: HTMLDivElement;
  world: THREE.Vector3;
  age: number;
  life: number;
  rise: number;
  drift: number;
  scale: number;
}

interface RingFx {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  active: boolean;
  age: number;
  life: number;
  from: number;
  to: number;
  opacity: number;
}

/**
 * Owns everything Three.js: renderer, camera, post-processing, world layers,
 * pooled entity visuals, FX, floating score text and screen shake.
 * Game logic stays in the deterministic simulation; this class is pure presentation.
 */
export class GameRenderer {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly rig: PelicanRig;

  private readonly canvas: HTMLCanvasElement;
  private readonly popupLayer: HTMLElement;
  private readonly reducedMotion: boolean;
  private readonly backdrop: CosmosBackdrop;
  private readonly track: TrackRenderer;
  private readonly entities: EntityFactory;
  private readonly particles: FxParticles;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly ambient: THREE.AmbientLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.PointLight;
  private readonly ringGroup = new THREE.Group();
  private readonly rings: RingFx[] = [];
  private readonly popups: PopupItem[] = [];
  private readonly popupPool: HTMLDivElement[] = [];
  private readonly governor: PerformanceGovernor;
  private readonly softwareRenderer: boolean;

  private palette: SectorPalette = paletteForSector(0);
  private lastSector = -1;
  private elapsed = 0;
  private baseDpr = 1;
  private wasPaused = false;
  private menuAcc = 0;
  private needsRedraw = true;
  private boostBlur = 0;
  private shake = 0;
  private viewW = 1280;
  private viewH = 720;
  private aspect = 16 / 9;
  private dpr = 1;
  private camZ = BASE_Z;
  private camX = CAM_X;
  private popupSeq = 0;

  private exhaustAcc = 0;
  private cawAcc = 0;
  private lastSmallPopup = -10;
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpWorld = new THREE.Vector3();
  private readonly popupProject = new THREE.Vector3();

  constructor(options: GameRendererOptions) {
    this.canvas = options.canvas;
    this.popupLayer = options.popupLayer;
    this.reducedMotion = options.reducedMotion ?? false;
    this.governor = new PerformanceGovernor({ initialScale: 1, minScale: 0.6, maxScale: 1 });
    if (options.autoQuality === false) this.governor.reset(1, false);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false, // scene MSAA lives on the composer target; default framebuffer is a quad
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = false;
    // Keep accumulating renderer.info across all composer passes; stats reset per frame below.
    this.renderer.info.autoReset = false;
    this.renderer.setClearColor(0x050217, 1);
    this.softwareRenderer = isSoftwareRenderer(this.renderer.getContext());

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050217);
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 16 / 9, 0.1, 420);
    this.camera.position.set(CAM_X, CAM_Y, BASE_Z);
    this.camera.lookAt(CAM_X, LOOK_Y, 0);

    this.backdrop = new CosmosBackdrop(this.palette, {
      reducedMotion: this.reducedMotion,
      seed: options.seed ?? 20260616,
    });
    this.scene.add(this.backdrop.group);

    this.track = new TrackRenderer(this.palette);
    this.scene.add(this.track.group);

    this.entities = new EntityFactory(this.palette);
    this.scene.add(this.entities.group);

    this.rig = new PelicanRig();
    this.scene.add(this.rig.group);

    this.particles = new FxParticles();
    this.scene.add(this.particles.points);

    this.ringGroup.name = 'ring-fx';
    this.scene.add(this.ringGroup);
    const ringGeo = new THREE.RingGeometry(0.4, 0.5, 36);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.position.z = 0.9;
      mesh.visible = false;
      mesh.renderOrder = 7;
      this.ringGroup.add(mesh);
      this.rings.push({ mesh, active: false, age: 0, life: 0.4, from: 0.5, to: 2.5, opacity: 1 });
    }

    this.ambient = new THREE.AmbientLight(0xc4d2ff, 0.55);
    this.scene.add(this.ambient);
    this.keyLight = new THREE.DirectionalLight(0xfff3e0, 1.25);
    this.keyLight.position.set(5, 9, 13);
    this.scene.add(this.keyLight);
    this.fillLight = new THREE.DirectionalLight(0x62d8ff, 0.55);
    this.fillLight.position.set(-8, 4, 8);
    this.scene.add(this.fillLight);
    this.rimLight = new THREE.PointLight(0xff6fd0, 16, 34, 2);
    this.rimLight.position.set(3, 6.5, -5);
    this.scene.add(this.rimLight);

    const renderTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: this.softwareRenderer ? 0 : 4,
    });
    this.composer = new EffectComposer(this.renderer, renderTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.46, 0.44, 0.7);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    this.applyPaletteVisuals(this.palette, true);
    this.resize(this.canvas.clientWidth || 1280, this.canvas.clientHeight || 720);
  }

  /** Resize renderer, post stack, camera framing and backdrop layout. */
  resize(width: number, height: number): void {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));
    this.viewW = w;
    this.viewH = h;
    this.aspect = w / h;
    const cap = this.softwareRenderer ? 1 : this.aspect < 1 ? 1.5 : 1.75;
    this.baseDpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, cap);
    this.dpr = this.resolveDpr();
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.dpr);
    this.composer.setSize(w, h);

    // Keep the hero and incoming hazards comfortably framed. Narrow/portrait
    // screens pull the camera back so the full lane remains playable.
    this.camX = this.aspect < 0.8 ? 0.35 : CAM_X;
    this.camZ = Math.max(BASE_Z, MIN_HALF_WIDTH / Math.max(0.08, this.aspect * FOV_TAN));
    this.camera.aspect = this.aspect;
    this.camera.fov = BASE_FOV;
    this.camera.position.set(this.camX, CAM_Y, this.camZ);
    this.camera.lookAt(this.camX, LOOK_Y, 0);
    this.camera.updateProjectionMatrix();

    this.backdrop.resize(w, h);
    this.particles.resize(h, this.dpr);
    this.needsRedraw = true;
    this.wasPaused = false;
  }

  private resolveDpr(): number {
    return Math.max(0.5, Math.min(1.75, this.baseDpr * this.governor.scale));
  }

  /** Reallocate buffers only when the governor actually changes resolution. */
  private applyGovernorScale(): void {
    const next = this.resolveDpr();
    if (Math.abs(next - this.dpr) < 0.015) {
      this.dpr = next;
      return;
    }
    this.dpr = next;
    this.renderer.setPixelRatio(next);
    this.composer.setPixelRatio(next);
    this.composer.setSize(this.viewW, this.viewH);
    this.particles.resize(this.viewH, next);
    this.backdrop.qualityScale = this.governor.scale;
    this.needsRedraw = true;
  }

  /** Toggle adaptive resolution at runtime (debug/E2E and preference controls). */
  setAutoQuality(enabled: boolean): void {
    if (enabled === this.governor.enabled) return;
    if (enabled) {
      this.governor.setEnabled(true);
    } else {
      this.governor.reset(1, false);
      this.applyGovernorScale();
    }
  }

  private applyPaletteVisuals(p: SectorPalette, immediate: boolean): void {
    this.palette = p;
    this.track.setPalette(p, immediate);
    this.entities.setPalette(p);
    this.backdrop.setPalette(p, immediate);
    this.fillLight.color.setHex(hexToNumber(p.accent));
    this.rimLight.color.setHex(hexToNumber(p.accent2));
    this.scene.background = new THREE.Color(hexToNumber(p.skyBottom));
  }

  /** End-of-frame debug metrics for E2E tests and the debug overlay. */
  getStats(): RendererStats {
    const info = this.renderer.info;
    let sceneObjects = 0;
    let sceneTriangles = 0;
    this.scene.traverseVisible((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!(mesh as { isMesh?: boolean }).isMesh && !(obj as { isPoints?: boolean }).isPoints) return;
      if ((obj as { isSprite?: boolean }).isSprite) {
        sceneObjects += 1;
        return;
      }
      sceneObjects += 1;
      const geom = mesh.geometry as THREE.BufferGeometry | undefined;
      if (!geom) return;
      const tri = geom.getIndex() ? geom.getIndex()!.count / 3 : (geom.getAttribute('position')?.count ?? 0) / 3;
      const instances = (mesh as { isInstancedMesh?: boolean; count?: number }).isInstancedMesh
        ? (mesh as { count: number }).count
        : 1;
      sceneTriangles += tri * instances;
    });
    return {
      calls: info.render.calls,
      triangles: info.render.triangles,
      sceneObjects,
      sceneTriangles: Math.round(sceneTriangles),
      width: this.viewW,
      height: this.viewH,
      pixelRatio: this.dpr,
      bloomStrength: this.bloomPass.strength,
      renderScale: this.governor.scale,
      fpsEstimate: this.governor.fps,
      autoQuality: this.governor.enabled,
      softwareRenderer: this.softwareRenderer,
      governorReductions: this.governor.reductions,
      governorUpgrades: this.governor.upgrades,
      liveParticles: this.particles.activeCount,
      entityVisuals: this.entities.activeKindCounts(),
    };
  }

  /** Camera framing numbers (debug/E2E). */
  getCameraInfo(): { aspect: number; fov: number; z: number; camZ: number; x: number; viewW: number; viewH: number } {
    return {
      aspect: this.camera.aspect,
      fov: this.camera.fov,
      z: this.camera.position.z,
      camZ: this.camZ,
      x: this.camera.position.x,
      viewW: this.viewW,
      viewH: this.viewH,
    };
  }

  /** Number of live floating score popups (mostly for tests/debug). */
  getPopupCount(): number {
    return this.popups.length;
  }

  /** Camera-space projection of a world point into canvas CSS pixels. */
  projectToScreen(x: number, y: number, z = 0): { x: number; y: number } {
    this.tmpVec.set(x, y, z).project(this.camera);
    return {
      x: (this.tmpVec.x * 0.5 + 0.5) * this.viewW,
      y: (-this.tmpVec.y * 0.5 + 0.5) * this.viewH,
    };
  }

  /* ------------------------------------------------------------------ */
  /*  Visual feedback                                                    */
  /* ------------------------------------------------------------------ */

  private addShake(amount: number): void {
    const scaled = this.reducedMotion ? amount * 0.2 : amount;
    this.shake = Math.min(1.6, Math.max(this.shake, scaled));
  }

  private addPopup(
    text: string,
    x: number,
    y: number,
    tone: 'gold' | 'accent' | 'pink' | 'white' | 'big' = 'white',
  ): void {
    while (this.popups.length >= 20) {
      const old = this.popups.shift()!;
      this.releasePopup(old.el);
    }
    const el = this.popupPool.pop() ?? document.createElement('div');
    el.className = 'popup popup--' + tone;
    el.textContent = text;
    el.style.opacity = '0';
    el.style.transform = '';
    this.popupLayer.appendChild(el);
    // Stagger rapid popups through five visual lanes so combo clusters stay legible.
    const slot = this.popupSeq++ % 5;
    this.popups.push({
      el,
      world: new THREE.Vector3(x + (slot % 2 === 0 ? -0.2 : 0.2), y + (slot - 2) * 0.25, 0.7),
      age: 0,
      life: POPUP_LIFETIME,
      rise: 40 + Math.min(22, text.length * 1.0) + (tone === 'big' ? 18 : 0),
      drift: (slot % 2 === 0 ? -1 : 1) * (12 + slot * 5) + (Math.random() - 0.5) * 10,
      scale: tone === 'big' ? 1.18 : 1,
    });
  }

  /** Detach a finished popup but keep its node for reuse (no DOM churn). */
  private releasePopup(el: HTMLDivElement): void {
    el.remove();
    el.style.opacity = '0';
    el.style.transform = '';
    if (this.popupPool.length < 24) this.popupPool.push(el);
  }

  private addRing(
    x: number,
    y: number,
    color: THREE.ColorRepresentation,
    from: number,
    to: number,
    life: number,
    opacity = 1,
  ): void {
    let pick = this.rings.find((r) => !r.active);
    if (!pick) {
      // Recycle whichever ring is closest to finishing.
      pick = this.rings.reduce((a, b) => (a.age / Math.max(0.001, a.life) > b.age / Math.max(0.001, b.life) ? a : b));
    }
    pick.active = true;
    pick.age = 0;
    pick.life = Math.max(0.08, life);
    pick.from = from;
    pick.to = to;
    pick.opacity = opacity;
    pick.mesh.position.set(x, y, 0.92);
    pick.mesh.rotation.z = Math.random() * Math.PI * 2;
    pick.mesh.scale.setScalar(from);
    pick.mesh.material.color.set(color);
    pick.mesh.material.opacity = opacity;
    pick.mesh.visible = true;
  }

  private updateRings(dt: number): void {
    if (dt <= 0) return;
    for (const ring of this.rings) {
      if (!ring.active) continue;
      ring.age += dt;
      const t = ring.age / ring.life;
      if (t >= 1) {
        ring.active = false;
        ring.mesh.visible = false;
        continue;
      }
      const eased = 1 - Math.pow(1 - t, 3);
      ring.mesh.scale.setScalar(ring.from + (ring.to - ring.from) * eased);
      ring.mesh.material.opacity = ring.opacity * Math.pow(1 - t, 1.7);
    }
  }

  private updatePopups(dt: number, frozen: boolean): void {
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      if (!frozen) p.age += dt;
      if (p.age >= p.life) {
        this.releasePopup(p.el);
        continue;
      }
      const t = p.age / p.life;
      this.popupProject.copy(p.world).project(this.camera);
      const px = (this.popupProject.x * 0.5 + 0.5) * this.viewW + p.drift * t;
      const py = (-this.popupProject.y * 0.5 + 0.5) * this.viewH - p.rise * (1 - Math.pow(1 - t, 2.2));
      const inAlpha = Math.min(1, t / 0.1);
      const outAlpha = t > 0.68 ? Math.max(0, 1 - (t - 0.68) / 0.32) : 1;
      const pop = 0.78 + 0.22 * Math.min(1, t / 0.14);
      p.el.style.opacity = String(inAlpha * outAlpha);
      p.el.style.transform =
        'translate(-50%, -50%) translate3d(' + px.toFixed(1) + 'px,' + py.toFixed(1) + 'px,0) scale(' +
        (p.scale * pop).toFixed(3) + ')';
    }
  }

  /**
   * Spawn particles, rings, popups and screen shake for simulation events.
   * Called by the app loop once per fixed simulation step (after stepGame).
   */
  handleEvents(events: readonly SimEvent[], state: GameState): void {
    const p = this.palette;
    const py = state.player.y;
    for (const ev of events) {
      const x = ev.x ?? PLAYER_X;
      const y = ev.y ?? py + 1.2;
      const value = ev.value ?? 0;
      switch (ev.type) {
        case 'jump':
          this.particles.burst(PLAYER_X, 0.1, p.accent, 5, {
            speed: 2.6, life: 0.34, size: 0.11, sizeEnd: 0.02, gravity: -4, alpha: 0.8,
            angle: Math.PI, spread: 1.6,
          });
          this.addRing(PLAYER_X, 0.22, p.accent, 0.35, 1.15, 0.26, 0.5);
          break;
        case 'flap':
          this.particles.burst(PLAYER_X + 0.1, py + 1.85, p.star, 4, {
            speed: 2.3, life: 0.38, size: 0.12, sizeEnd: 0.02, gravity: -1.2, alpha: 0.85,
            angle: Math.PI, spread: 1.5, vx: -state.speed * 0.22,
          });
          break;
        case 'land': {
          const groundY = Math.max(0.08, y + 0.06);
          this.particles.burst(PLAYER_X - 0.1, groundY, p.trackGlow, 7, {
            speed: 2.7, life: 0.4, size: 0.13, sizeEnd: 0.02, gravity: -3.5, alpha: 0.75,
            angle: Math.PI, spread: 2.2, vx: -state.speed * 0.16,
          });
          this.addRing(PLAYER_X, groundY + 0.04, p.trackGlow, 0.4, 1.5, 0.3, y > 0.05 ? 0.72 : 0.55);
          this.addShake(Math.min(0.16, Math.max(0.03, value / 140)));
          break;
        }
        case 'fire':
          this.particles.burst(x, y, p.accent, 5, {
            speed: 6.8, life: 0.24, size: 0.16, sizeEnd: 0.02, gravity: -1, alpha: 0.95,
            angle: 0, spread: 1.15, vx: 2.5,
          });
          this.particles.burst(x, y, p.gold, 2, {
            speed: 4.2, life: 0.22, size: 0.11, sizeEnd: 0.02, gravity: 0, angle: 0, spread: 0.7,
          });
          this.addRing(x + 0.1, y, p.accent, 0.22, 0.9, 0.2, 0.75);
          this.addShake(0.035);
          break;
        case 'pickup': {
          // Fish arrive in quick arcs; show one crisp number per volley instead of a pile-up.
          if (this.elapsed - this.lastSmallPopup > 0.16) {
            this.lastSmallPopup = this.elapsed;
            this.addPopup('+' + value, x, y + 0.5, 'gold');
          }
          this.particles.burst(x, y, p.gold, 11, {
            speed: 5.2, speedVar: 0.6, life: 0.56, size: 0.17, sizeEnd: 0.025, gravity: -2.6, alpha: 1,
          });
          this.particles.burst(x, y, '#ffffff', 4, {
            speed: 7, life: 0.3, size: 0.1, sizeEnd: 0.02, gravity: 0, alpha: 0.9,
          });
          this.addRing(x, y, p.gold, 0.3, 1.25, 0.34, 0.62);
          break;
        }
        case 'stardust': {
          if (this.elapsed - this.lastSmallPopup > 0.16) {
            this.lastSmallPopup = this.elapsed;
            this.addPopup('+' + value, x, y + 0.35, 'accent');
          }
          this.particles.burst(x, y, p.accent, 6, {
            speed: 3.8, life: 0.42, size: 0.13, sizeEnd: 0.02, gravity: -1.6, alpha: 0.95,
          });
          this.addRing(x, y, p.accent, 0.26, 1.05, 0.28, 0.6);
          break;
        }
        case 'shield':
          this.addPopup('SHIELD +1', x, y + 0.55, 'accent');
          this.particles.burst(x, y, p.accent, 18, {
            speed: 6.4, life: 0.68, size: 0.17, sizeEnd: 0.025, gravity: -1.2, alpha: 1,
          });
          this.particles.burst(x, y, '#ffffff', 6, {
            speed: 8.5, life: 0.4, size: 0.11, sizeEnd: 0.02, gravity: 0, alpha: 0.9,
          });
          this.addRing(x, y, p.accent, 0.35, 2.7, 0.48, 0.9);
          this.addRing(x, y, p.accent2, 0.2, 1.7, 0.36, 0.7);
          this.addShake(0.12);
          break;
        case 'overshield':
          this.addPopup('MAX +' + value, x, y + 0.5, 'gold');
          this.particles.burst(x, y, p.gold, 14, {
            speed: 6.4, life: 0.62, size: 0.17, sizeEnd: 0.025, gravity: -1.5, alpha: 1,
          });
          this.addRing(x, y, p.gold, 0.35, 2.4, 0.44, 0.9);
          break;
        case 'shieldBreak':
          this.addPopup('SHIELD BREAK', PLAYER_X + 0.2, py + 2.3, 'accent');
          this.particles.burst(x, y, p.accent, 28, {
            speed: 8.8, speedVar: 0.6, life: 0.62, size: 0.21, sizeEnd: 0.025, gravity: -2, alpha: 1,
          });
          this.particles.burst(x, y, '#ffffff', 10, {
            speed: 11, life: 0.36, size: 0.12, sizeEnd: 0.02, gravity: 0, alpha: 0.9,
          });
          this.addRing(x, y, p.accent, 0.45, 3.4, 0.5, 0.95);
          this.addRing(x, y, '#ffffff', 0.25, 1.8, 0.32, 0.75);
          this.addShake(0.68);
          this.rig.flashHit();
          break;
        case 'hit':
          this.addPopup('OUCH!', PLAYER_X + 0.1, py + 2.45, 'pink');
          this.particles.burst(x, y, '#ff527d', 28, {
            speed: 9.4, speedVar: 0.65, life: 0.68, size: 0.22, sizeEnd: 0.03, gravity: -4.5, alpha: 1,
          });
          this.particles.burst(x, y, p.gold, 10, {
            speed: 6.2, life: 0.5, size: 0.14, sizeEnd: 0.02, gravity: -2, alpha: 0.95,
          });
          this.addRing(x, y, '#ff5f7a', 0.4, 3.1, 0.46, 1);
          this.addRing(x, y, p.gold, 0.25, 1.7, 0.34, 0.75);
          this.addShake(1.02);
          this.rig.flashHit();
          break;
        case 'destroy': {
          const burstColor =
            ev.kind === 'drone'
              ? p.accent2
              : ev.kind === 'crystal'
                ? '#c58cff'
                : ev.kind === 'sweeper'
                  ? '#ffb15c'
                  : '#ff6b8a';
          this.addPopup('+' + value, x, y + 0.5, 'gold');
          this.particles.burst(x, y, burstColor, 24, {
            speed: 9, speedVar: 0.65, life: 0.72, size: 0.22, sizeEnd: 0.025, gravity: -4, alpha: 1,
          });
          this.particles.burst(x, y, p.gold, 10, {
            speed: 5.2, life: 0.52, size: 0.15, sizeEnd: 0.02, gravity: -2.4, alpha: 0.95,
          });
          this.particles.burst(x, y, '#ffffff', 5, {
            speed: 11, life: 0.28, size: 0.1, sizeEnd: 0.02, gravity: 0, alpha: 0.9,
          });
          this.addRing(x, y, burstColor, 0.5, 3.2, 0.48, 0.95);
          this.addRing(x, y, p.gold, 0.3, 1.7, 0.32, 0.7);
          this.addShake(0.36);
          break;
        }
        case 'clank':
          this.particles.burst(x, y, p.gold, 6, {
            speed: 5, life: 0.3, size: 0.12, sizeEnd: 0.02, gravity: -6, alpha: 0.9, angle: Math.PI, spread: 2.2,
          });
          this.addRing(x, y, p.gold, 0.2, 0.85, 0.2, 0.7);
          this.addShake(0.06);
          break;
        case 'sector': {
          const next = paletteForSector(ev.sector ?? state.sector);
          const cy = py + 1.35;
          this.addRing(PLAYER_X + 0.1, cy, next.accent, 0.9, 5.4, 0.95, 0.65);
          this.addRing(PLAYER_X + 0.1, cy, next.gold, 0.5, 3.4, 0.7, 0.6);
          this.particles.burst(PLAYER_X + 0.2, cy, next.accent, 20, {
            speed: 7.5, speedVar: 0.6, life: 0.8, size: 0.18, sizeEnd: 0.02, gravity: 0.4, alpha: 0.95,
          });
          this.particles.burst(PLAYER_X + 0.2, cy, next.gold, 12, {
            speed: 5, life: 0.7, size: 0.15, sizeEnd: 0.02, gravity: 0.6, alpha: 0.9,
          });
          if (value > 0) {
            this.addPopup((ev.clean ? 'FLAWLESS +' : 'SECTOR CLEAR +') + value, PLAYER_X + 0.2, py + 2.65, 'big');
          }
          this.addShake(0.18);
          break;
        }
        case 'boostStart':
          this.particles.burst(PLAYER_X - 0.85, py + 0.65, p.gold, 18, {
            speed: 6.4, speedVar: 0.7, life: 0.48, size: 0.19, sizeEnd: 0.025, gravity: -1.5, alpha: 0.95,
            angle: Math.PI, spread: 1.5, vx: -state.speed * 0.35,
          });
          this.addRing(PLAYER_X - 0.15, py + 0.75, p.gold, 0.4, 1.9, 0.3, 0.75);
          this.addShake(0.16);
          break;
        case 'combo':
          this.addPopup('COMBO ×' + (ev.multiplier ?? 1), PLAYER_X + 0.1, py + 3.0, 'big');
          this.addRing(PLAYER_X + 0.05, py + 1.35, p.gold, 0.7, 2.7, 0.48, 0.8);
          this.addShake(0.1);
          break;
        case 'gameover':
          this.particles.burst(PLAYER_X, py + 1.25, '#ff5f7a', 42, {
            speed: 11.5, speedVar: 0.7, life: 0.95, size: 0.28, sizeEnd: 0.03, gravity: -5, alpha: 1,
          });
          this.particles.burst(PLAYER_X, py + 1.25, p.gold, 20, {
            speed: 7.5, life: 0.85, size: 0.2, sizeEnd: 0.025, gravity: -3, alpha: 0.95,
          });
          this.addRing(PLAYER_X, py + 1.3, '#ff5f7a', 0.5, 4.6, 0.72, 0.95);
          this.addRing(PLAYER_X, py + 1.3, p.gold, 0.3, 2.6, 0.52, 0.8);
          this.addShake(1.5);
          this.rig.flashHit();
          break;
        default:
          break;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Per-frame update                                                   */
  /* ------------------------------------------------------------------ */

  private updateFx(step: number, state: GameState, speed: number, title: boolean, frozen: boolean): void {
    if (!frozen) this.particles.update(step);
    if (frozen || step <= 0) return;
    const phase = state.phase;
    const p = state.player;

    if (title || phase === 'playing') {
      const boost = phase === 'playing' ? this.boostBlur : 0;
      this.exhaustAcc += step * (14 + speed * 0.72 + boost * 34);
      let emit = Math.min(5, Math.floor(this.exhaustAcc));
      this.exhaustAcc -= Math.floor(this.exhaustAcc);
      if (emit > 0) {
        // Matches the rig's exhaust anchor (scaled 0.9) without forcing an extra
        // matrix-tree update; the renderer refreshes matrices once during draw.
        this.tmpWorld.set(PLAYER_X - 0.82, (title ? 0 : p.y) + 0.43, 0.5);
        for (let i = 0; i < emit; i++) {
          const useGold = boost > 0.35 && i % 2 === 0;
          this.particles.burst(this.tmpWorld.x + 0.05, this.tmpWorld.y + 0.02, useGold ? this.palette.gold : this.palette.trackGlow, 1, {
            speed: 2.4 + boost * 3.2 + Math.random() * 1.2,
            speedVar: 0.5,
            life: 0.3 + boost * 0.12,
            lifeVar: 0.35,
            size: useGold ? 0.17 : 0.115,
            sizeEnd: 0.02,
            gravity: -1.4,
            drag: 1.5,
            alpha: 0.8,
            angle: Math.PI + 0.12,
            spread: 0.95,
            vx: -speed * 0.18,
            z: 0.5,
          });
        }
      }
      if (phase === 'playing' && boost > 0.3) {
        // Golden speed-motes peeling off the scarf and rear wheel.
        if (Math.random() < step * 22) {
          this.particles.burst(PLAYER_X - 0.5 - Math.random() * 0.9, p.y + 0.7 + Math.random() * 0.9, this.palette.gold, 1, {
            speed: 1.6, life: 0.46, size: 0.1, sizeEnd: 0.02, gravity: -0.5, drag: 0.8, alpha: 0.85,
            angle: Math.PI, spread: 0.8, vx: -speed * 0.42, z: 0.7,
          });
        }
      }
      if (phase === 'playing' && !p.grounded) {
        if (Math.random() < step * 12) {
          this.particles.burst(PLAYER_X - 0.3, p.y + 1.5, this.palette.star, 1, {
            speed: 1.5, life: 0.42, size: 0.09, sizeEnd: 0.02, gravity: -1.8, drag: 0.9, alpha: 0.75,
            angle: Math.PI, spread: 1.0, vx: -speed * 0.28, z: 0.6,
          });
        }
      }
      // Caw shot comet trails.
      if (state.projectiles.length > 0) {
        this.cawAcc += step * 72 * state.projectiles.length;
        let n = Math.min(6, Math.floor(this.cawAcc));
        this.cawAcc -= Math.floor(this.cawAcc);
        let idx = 0;
        while (n > 0 && state.projectiles.length > 0) {
          const proj = state.projectiles[idx % state.projectiles.length];
          const count = Math.min(n, 2);
          this.particles.burst(proj.x - 0.22, proj.y, idx % 3 === 0 ? this.palette.gold : this.palette.accent, count, {
            speed: 1.7, life: 0.3, size: 0.14, sizeEnd: 0.02, gravity: 0, drag: 2.4, alpha: 0.85,
            angle: Math.PI, spread: 1.0, vx: -1.8, z: 0.55,
          });
          n -= count;
          idx++;
        }
      }
    }
  }

  private updateCamera(dt: number, frozen: boolean, boostTarget: number): void {
    const step = frozen ? 0 : dt;
    const boostEase = 1 - Math.exp(-step * 8);
    this.boostBlur = THREE.MathUtils.lerp(this.boostBlur, boostTarget, boostEase);
    this.shake *= Math.exp(-step * 6.8);
    if (this.shake < 0.002) this.shake = 0;
    const mult = this.reducedMotion ? 0.28 : 1;
    const s = this.shake * 0.32 * mult;
    const sx = (Math.random() - 0.5) * 2 * s;
    const sy = (Math.random() - 0.5) * 2 * s;
    const sz = (Math.random() - 0.5) * s * 0.8;
    this.camera.position.set(this.camX + sx, CAM_Y + sy, this.camZ + sz);
    this.camera.lookAt(this.camX + sx * 0.3, LOOK_Y + sy * 0.3, 0);
    this.camera.rotation.z = (Math.random() - 0.5) * this.shake * 0.018 * mult;

    const targetFov = BASE_FOV - this.boostBlur * 1.1 + this.shake * 0.55 * mult;
    if (Math.abs(this.camera.fov - targetFov) > 0.002) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }

  /**
   * Advance presentation by dt real seconds and draw one frame.
   * Call once per animation frame; simulation stepping happens in the app loop.
   */
  update(state: GameState, dtInput: number): void {
    const rawDt = Math.max(0, Math.min(dtInput, 0.05));
    const frozen = state.phase === 'paused';
    // While paused the world is provably static: draw one frozen frame, then
    // skip all GPU work until resumed (or resized, which marks needsRedraw).
    if (frozen && this.wasPaused && !this.needsRedraw) return;
    this.wasPaused = frozen;

    // Menus (title/results) are near-static: draw at ~30 fps using the
    // accumulated dt so every animation stays real-time correct. Gameplay
    // remains uncapped, and only gameplay frames feed the quality governor.
    const menu = state.phase === 'title' || state.phase === 'gameover';
    let drawDt = rawDt;
    if (menu && !frozen) {
      if (!this.needsRedraw) {
        this.menuAcc += rawDt;
        if (this.menuAcc < MENU_FRAME_INTERVAL) return;
        drawDt = this.menuAcc;
        this.menuAcc = 0;
      } else {
        this.menuAcc = 0;
      }
    } else if (!menu) {
      this.menuAcc = 0;
    }

    const step = frozen ? 0 : drawDt;
    if (step > 0) this.elapsed += step;

    const title = state.phase === 'title';
    const sector = title ? 0 : state.sector;
    if (sector !== this.lastSector) {
      const immediate = this.lastSector < 0;
      this.applyPaletteVisuals(paletteForSector(sector), immediate);
      this.lastSector = sector;
    }

    const speed = title ? TITLE_SPEED : state.speed;
    const boostTarget = state.phase === 'playing' && state.player.boosting ? 1 : 0;
    const backdropSpeed = title ? TITLE_SPEED * 0.85 : state.phase === 'gameover' ? 0.55 : speed;
    const trackSpeed = title ? TITLE_SPEED : state.phase === 'gameover' ? 0 : speed;
    const rigSpeed = state.phase === 'gameover' ? 0 : speed;

    this.backdrop.update(step, this.elapsed, backdropSpeed, this.boostBlur);
    this.track.update(step, this.elapsed, trackSpeed, this.boostBlur);
    this.entities.sync(state, step, this.elapsed);
    this.rig.update(state, step, this.elapsed, rigSpeed, frozen);

    this.updateFx(step, state, speed, title, frozen);
    this.updateCamera(drawDt, frozen, boostTarget);
    this.updatePopups(step, frozen);
    this.updateRings(step);

    this.renderer.info.reset();
    this.composer.render(frozen ? 0 : drawDt);
    this.needsRedraw = false;

    if (!frozen && state.phase === 'playing') {
      this.governor.record(drawDt);
      this.applyGovernorScale();
    }
  }

  /** Clear transient visual state between runs (particles, popups, rings, shake). */
  resetEffects(): void {
    this.particles.clear();
    for (const p of this.popups) this.releasePopup(p.el);
    this.popups.length = 0;
    for (const r of this.rings) {
      r.active = false;
      r.mesh.visible = false;
    }
    this.entities.reset();
    this.shake = 0;
    this.exhaustAcc = 0;
    this.cawAcc = 0;
    this.boostBlur = 0;
    this.lastSmallPopup = -10;
    this.needsRedraw = true;
  }

  dispose(): void {
    this.resetEffects();
    for (const r of this.rings) {
      r.mesh.geometry.dispose();
      r.mesh.material.dispose();
    }
    this.rings.length = 0;
    this.ringGroup.clear();
    this.scene.remove(this.ringGroup);
    this.backdrop.dispose();
    this.track.dispose();
    this.entities.dispose();
    this.particles.dispose();
    this.rig.dispose();
    this.rimLight.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.scene.clear();
  }
}
