import * as THREE from 'three';
import { hexToNumber, type SectorPalette } from '../game/palettes';
import type { EntityKind, GameState } from '../game/types';
import { V2EntityArt } from './V2EntityArt';

export type VisualKind = EntityKind | 'caw';

interface ActiveVisual {
  mesh: THREE.Group;
  kind: VisualKind;
  gen: number;
}

interface VisualData {
  halo: THREE.Sprite;
  haloScale: number;
  spin?: THREE.Object3D;
  tail?: THREE.Object3D;
  pop: number;
}

const TAU = Math.PI * 2;

function radialTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.5)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.13)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function glowSprite(tex: THREE.CanvasTexture, mat: THREE.SpriteMaterial, scale: number, z = -0.35): THREE.Sprite {
  const sprite = new THREE.Sprite(mat);
  sprite.scale.setScalar(scale);
  sprite.position.z = z;
  return sprite;
}

/**
 * Owns every pooled pickup / hazard / projectile mesh.
 * Reconciles against the simulation by stable entity ids and recycles meshes
 * aggressively, so there is no per-spawn geometry churn.
 */
export class EntityFactory {
  readonly group = new THREE.Group();
  private readonly tex: THREE.CanvasTexture;
  private readonly v2: V2EntityArt;
  private readonly pools = new Map<VisualKind, THREE.Group[]>();
  private readonly active = new Map<number, ActiveVisual>();
  private generation = 0;

  // shared materials (palette-reactive ones are kept here)
  private readonly fishMat: THREE.MeshStandardMaterial;
  private readonly finMat: THREE.MeshStandardMaterial;
  private readonly fishGlowMat: THREE.SpriteMaterial;
  private readonly dustMat: THREE.MeshStandardMaterial;
  private readonly dustWireMat: THREE.MeshBasicMaterial;
  private readonly dustGlowMat: THREE.SpriteMaterial;
  private readonly shieldMat: THREE.MeshBasicMaterial;
  private readonly shieldInnerMat: THREE.MeshStandardMaterial;
  private readonly shieldGlowMat: THREE.SpriteMaterial;
  private readonly rockMat: THREE.MeshStandardMaterial;
  private readonly rockMat2: THREE.MeshStandardMaterial;
  private readonly oreMat: THREE.MeshBasicMaterial;
  private readonly rockGlowMat: THREE.SpriteMaterial;
  private readonly mineCoreMat: THREE.MeshStandardMaterial;
  private readonly mineSpikeMat: THREE.MeshStandardMaterial;
  private readonly mineEyeMat: THREE.MeshBasicMaterial;
  private readonly mineGlowMat: THREE.SpriteMaterial;
  private readonly droneBodyMat: THREE.MeshStandardMaterial;
  private readonly droneRingMat: THREE.MeshBasicMaterial;
  private readonly droneEyeMat: THREE.MeshBasicMaterial;
  private readonly droneGlowMat: THREE.SpriteMaterial;
  private readonly crystalMat: THREE.MeshStandardMaterial;
  private readonly crystalCoreMat: THREE.MeshStandardMaterial;
  private readonly crystalWireMat: THREE.MeshBasicMaterial;
  private readonly crystalGlowMat: THREE.SpriteMaterial;
  private readonly cawMat: THREE.MeshBasicMaterial;
  private readonly cawCoreMat: THREE.MeshBasicMaterial;
  private readonly cawGlowMat: THREE.SpriteMaterial;
  private readonly geos = new Map<string, THREE.BufferGeometry>();
  private readonly mats: THREE.Material[] = [];

  constructor(palette: SectorPalette) {
    this.group.name = 'entity-visuals';
    this.tex = radialTexture();
    this.v2 = new V2EntityArt(palette);

    const track = <T extends THREE.Material>(m: T): T => {
      this.mats.push(m);
      return m;
    };

    this.fishMat = track(new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0xff9d2e, emissiveIntensity: 0.75, roughness: 0.3, metalness: 0.35 }));
    this.finMat = track(new THREE.MeshStandardMaterial({ color: 0xff64cf, emissive: 0xff3fae, emissiveIntensity: 0.65, roughness: 0.4, metalness: 0.15 }));
    this.fishGlowMat = track(new THREE.SpriteMaterial({ map: this.tex, color: 0xffd166, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.dustMat = track(new THREE.MeshStandardMaterial({ color: 0x63fff0, emissive: 0x63fff0, emissiveIntensity: 1.65, roughness: 0.15, metalness: 0.55, flatShading: true }));
    this.dustWireMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.5, toneMapped: false }));
    this.dustGlowMat = track(new THREE.SpriteMaterial({ map: this.tex, color: 0x63fff0, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.shieldMat = track(new THREE.MeshBasicMaterial({ color: 0x63fff0, wireframe: true, transparent: true, opacity: 0.62, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.shieldInnerMat = track(new THREE.MeshStandardMaterial({ color: 0x235dff, emissive: 0x62d8ff, emissiveIntensity: 0.85, roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.36, depthWrite: false }));
    this.shieldGlowMat = track(new THREE.SpriteMaterial({ map: this.tex, color: 0x63fff0, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.rockMat = track(new THREE.MeshStandardMaterial({ color: 0x5f4794, emissive: 0x382176, emissiveIntensity: 0.55, roughness: 0.82, metalness: 0.22, flatShading: true }));
    this.rockMat2 = track(new THREE.MeshStandardMaterial({ color: 0x3c2d73, emissive: 0x241a58, emissiveIntensity: 0.5, roughness: 0.88, metalness: 0.16, flatShading: true }));
    this.oreMat = track(new THREE.MeshBasicMaterial({ color: 0xffd166, toneMapped: false }));
    this.rockGlowMat = track(new THREE.SpriteMaterial({ map: this.tex, color: 0xffb347, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.mineCoreMat = track(new THREE.MeshStandardMaterial({ color: 0x191732, roughness: 0.35, metalness: 0.8, emissive: 0x26205a, emissiveIntensity: 0.55 }));
    this.mineSpikeMat = track(new THREE.MeshStandardMaterial({ color: 0xff6b6b, emissive: 0xff356c, emissiveIntensity: 0.95, roughness: 0.35, metalness: 0.35 }));
    this.mineEyeMat = track(new THREE.MeshBasicMaterial({ color: 0xfff2d0, toneMapped: false }));
    this.mineGlowMat = track(new THREE.SpriteMaterial({ map: this.tex, color: 0xff3f7a, transparent: true, opacity: 0.58, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.droneBodyMat = track(new THREE.MeshStandardMaterial({ color: 0x34246b, roughness: 0.3, metalness: 0.75, emissive: 0x34209a, emissiveIntensity: 0.35 }));
    this.droneRingMat = track(new THREE.MeshBasicMaterial({ color: 0xff64cf, toneMapped: false }));
    this.droneEyeMat = track(new THREE.MeshBasicMaterial({ color: 0xffd166, toneMapped: false }));
    this.droneGlowMat = track(new THREE.SpriteMaterial({ map: this.tex, color: 0xff64cf, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.crystalMat = track(new THREE.MeshStandardMaterial({ color: 0xb35cff, emissive: 0x8b37ff, emissiveIntensity: 0.95, roughness: 0.14, metalness: 0.48, flatShading: true, transparent: true, opacity: 0.94 }));
    this.crystalCoreMat = track(new THREE.MeshStandardMaterial({ color: 0xff8fd8, emissive: 0xff4fb8, emissiveIntensity: 1.1, roughness: 0.1, metalness: 0.5, flatShading: true }));
    this.crystalWireMat = track(new THREE.MeshBasicMaterial({ color: 0xffa7e6, wireframe: true, transparent: true, opacity: 0.55, toneMapped: false }));
    this.crystalGlowMat = track(new THREE.SpriteMaterial({ map: this.tex, color: 0xd86bff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.cawMat = track(new THREE.MeshBasicMaterial({ color: 0x63fff0, toneMapped: false }));
    this.cawCoreMat = track(new THREE.MeshBasicMaterial({ color: 0xffe08a, toneMapped: false }));
    this.cawGlowMat = track(new THREE.SpriteMaterial({ map: this.tex, color: 0x63fff0, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));

    this.setPalette(palette);
  }

  private geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
    let g = this.geos.get(key) as T | undefined;
    if (!g) {
      g = make();
      this.geos.set(key, g);
    }
    return g;
  }

  /** Recolour shared pickup / hazard materials to match the current sector. */
  setPalette(p: SectorPalette): void {
    const accent = hexToNumber(p.accent);
    const accent2 = hexToNumber(p.accent2);
    const gold = hexToNumber(p.gold);

    this.fishMat.color.setHex(gold);
    this.fishMat.emissive.setHex(gold);
    this.finMat.color.setHex(accent2);
    this.finMat.emissive.setHex(accent2);
    this.fishGlowMat.color.setHex(gold);
    this.dustMat.color.setHex(accent);
    this.dustMat.emissive.setHex(accent);
    this.dustGlowMat.color.setHex(accent);
    this.shieldMat.color.setHex(accent);
    this.shieldGlowMat.color.setHex(accent);
    this.oreMat.color.setHex(gold);
    this.rockGlowMat.color.setHex(accent);
    this.droneRingMat.color.setHex(accent2);
    this.droneGlowMat.color.setHex(accent2);
    this.crystalWireMat.color.setHex(accent2);
    this.cawMat.color.setHex(accent);
    this.cawGlowMat.color.setHex(accent);
    this.cawCoreMat.color.setHex(gold);
    if (this.v2) this.v2.setPalette(p);
  }

  /** Reconcile visual meshes with the simulation and animate them. */
  sync(state: GameState, dt: number, elapsed: number): void {
    this.generation++;
    const gen = this.generation;
    for (const e of state.entities) {
      let item = this.active.get(e.id);
      if (!item) {
        item = { mesh: this.acquire(e.kind), kind: e.kind, gen };
        this.active.set(e.id, item);
      }
      item.gen = gen;
      this.animate(item.mesh, e.kind, e.x, e.y, e.radius, e.seed, e.rot, e.age, elapsed, dt, e.w ?? 0);
    }
    for (const p of state.projectiles) {
      let item = this.active.get(p.id);
      if (!item) {
        item = { mesh: this.acquire('caw'), kind: 'caw', gen };
        this.active.set(p.id, item);
      }
      item.gen = gen;
      this.animate(item.mesh, 'caw', p.x, p.y, p.radius, 0.5, 0.5, p.age, elapsed, dt, 0);
    }
    for (const [id, item] of this.active) {
      if (item.gen !== gen) {
        this.recycle(item);
        this.active.delete(id);
      }
    }
  }

  /** Recycle everything (call on run restart). */
  reset(): void {
    for (const item of this.active.values()) this.recycle(item);
    this.active.clear();
  }

  /** Live visual mesh counts by kind (debug/E2E reconciliation guard). */
  activeKindCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const item of this.active.values()) {
      counts[item.kind] = (counts[item.kind] ?? 0) + 1;
    }
    return counts;
  }

  private acquire(kind: VisualKind): THREE.Group {
    const pool = this.pools.get(kind);
    const mesh = pool && pool.length > 0 ? pool.pop()! : this.build(kind);
    mesh.visible = true;
    this.group.add(mesh);
    return mesh;
  }

  private recycle(item: ActiveVisual): void {
    const { mesh, kind } = item;
    mesh.visible = false;
    mesh.removeFromParent();
    let pool = this.pools.get(kind);
    if (!pool) {
      pool = [];
      this.pools.set(kind, pool);
    }
    if (pool.length < 24) pool.push(mesh);
  }

  private animate(
    mesh: THREE.Group,
    kind: VisualKind,
    x: number,
    y: number,
    radius: number,
    seed: number,
    rot: number,
    age: number,
    elapsed: number,
    dt: number,
    width: number,
  ): void {
    mesh.position.set(x, y, 0);
    const data = mesh.userData as VisualData;
    const phase = seed * TAU;
    const pulse = 1 + Math.sin(elapsed * 3.4 + phase) * 0.055;
    const pulseFast = 1 + Math.sin(elapsed * 7.5 + phase) * 0.09;
    if (data.halo) {
      data.halo.scale.setScalar(data.haloScale * (0.93 + 0.1 * Math.sin(elapsed * 3 + phase)));
      (data.halo.material as THREE.SpriteMaterial).opacity = (kind === 'fish' ? 0.5 : 0.45) + 0.12 * Math.sin(elapsed * 4 + phase);
    }
    switch (kind) {
      case 'fish': {
        mesh.rotation.z = Math.sin(elapsed * 2.8 + phase) * 0.14;
        mesh.rotation.y = Math.sin(elapsed * 2.1 + phase * 0.7) * 0.5;
        mesh.scale.setScalar(pulse);
        if (data.tail) data.tail.rotation.y = Math.sin(elapsed * 9 + phase) * 0.55;
        break;
      }
      case 'stardust': {
        mesh.rotation.x = elapsed * 1.6 + phase;
        mesh.rotation.y = elapsed * 2.3 + phase;
        mesh.scale.setScalar(pulse);
        break;
      }
      case 'shield': {
        mesh.rotation.y = elapsed * 0.9 + phase;
        mesh.scale.setScalar(pulse);
        const spin = data.spin;
        if (spin) spin.rotation.z = elapsed * 1.32 + phase;
        break;
      }
      case 'asteroid': {
        mesh.rotation.x = 0.4 + Math.sin(elapsed * 0.55 + phase) * 0.22 + rot * 1.4;
        mesh.rotation.y = elapsed * (0.28 + rot * 0.35) + phase;
        mesh.rotation.z = rot * TAU + elapsed * 0.12;
        mesh.scale.setScalar(radius * 1.06);
        break;
      }
      case 'mine': {
        const spin = data.spin;
        if (spin) {
          spin.rotation.z = elapsed * 0.95 + phase;
          spin.rotation.y = Math.sin(elapsed * 0.8 + phase) * 0.35;
        }
        mesh.scale.setScalar(pulse);
        break;
      }
      case 'drone': {
        mesh.rotation.y = 0;
        mesh.rotation.z = Math.sin(elapsed * 2.6 + phase) * 0.1;
        mesh.rotation.x = 0.08;
        const spin = data.spin;
        if (spin) {
          spin.rotation.y = elapsed * 3.2 + phase;
          spin.rotation.z = Math.sin(elapsed * 1.7 + phase) * 0.16;
        }
        mesh.scale.setScalar(pulse);
        break;
      }
      case 'crystal': {
        mesh.rotation.y = elapsed * 0.85 + phase;
        mesh.rotation.z = Math.sin(elapsed * 1.2 + phase) * 0.12 + rot * 0.5 - 0.25;
        mesh.scale.setScalar(radius * 1.02 * pulse);
        break;
      }
      case 'caw': {
        mesh.rotation.z = elapsed * 11;
        mesh.scale.setScalar(pulseFast * (radius / 0.27));
        break;
      }
      case 'platform': {
        // V2EntityArt builds a 4-unit slab whose top surface is local y=0.
        // Keep it slightly behind the bike so one-way pass-throughs never
        // visually clip the hero, and stretch along X to the sim width.
        mesh.position.set(x, y, -0.3);
        mesh.scale.set(Math.max(0.5, width / 4), 1, 1);
        const spin = data.spin;
        if (spin) spin.rotation.z = elapsed * 0.55 + phase;
        break;
      }
      case 'sweeper': {
        mesh.rotation.z = 0;
        mesh.scale.setScalar(pulse);
        const spin = data.spin;
        if (spin) spin.rotation.z = -elapsed * 2.6 - phase;
        break;
      }
      default:
        break;
    }
    void age;
    void dt;
  }

  private build(kind: VisualKind): THREE.Group {
    const g = new THREE.Group();
    let haloMat: THREE.SpriteMaterial = this.fishGlowMat;
    let haloScale = 1.2;
    switch (kind) {
      case 'fish': {
        const body = new THREE.Mesh(this.geo('sphere', () => new THREE.SphereGeometry(1, 20, 14)), this.fishMat);
        body.scale.set(0.38, 0.24, 0.17);
        g.add(body);
        const belly = new THREE.Mesh(this.geo('sphere', () => new THREE.SphereGeometry(1, 18, 12)), this.finMat);
        belly.scale.set(0.28, 0.12, 0.16);
        belly.position.set(0.04, -0.1, 0.01);
        g.add(belly);
        const tail = new THREE.Group();
        tail.position.set(-0.35, 0, 0);
        const tailGeo = this.geo('fish-tail', () => new THREE.ConeGeometry(0.16, 0.34, 5));
        const upper = new THREE.Mesh(tailGeo, this.finMat);
        upper.rotation.z = Math.PI / 2 + 0.48;
        upper.position.set(-0.1, 0.1, 0);
        tail.add(upper);
        const lower = new THREE.Mesh(tailGeo, this.finMat);
        lower.rotation.z = Math.PI / 2 - 0.48;
        lower.position.set(-0.1, -0.1, 0);
        tail.add(lower);
        g.add(tail);
        const dorsal = new THREE.Mesh(tailGeo, this.finMat);
        dorsal.scale.set(0.65, 0.65, 0.5);
        dorsal.rotation.z = -0.7;
        dorsal.position.set(-0.02, 0.25, 0);
        g.add(dorsal);
        const eye = new THREE.Mesh(this.geo('eye', () => new THREE.SphereGeometry(0.045, 8, 6)), this.mineCoreMat);
        eye.position.set(0.21, 0.045, 0.14);
        g.add(eye);
        const glint = new THREE.Mesh(this.geo('glint', () => new THREE.SphereGeometry(0.018, 6, 5)), this.mineEyeMat);
        glint.position.set(0.235, 0.065, 0.17);
        g.add(glint);
        haloMat = this.fishGlowMat;
        haloScale = 1.15;
        g.userData = { halo: glowSprite(this.tex, haloMat, haloScale), haloScale, tail, pop: 0 };
        g.add((g.userData as VisualData).halo);
        break;
      }
      case 'stardust': {
        const core = new THREE.Mesh(this.geo('dust-core', () => new THREE.OctahedronGeometry(0.27, 0)), this.dustMat);
        g.add(core);
        const wire = new THREE.Mesh(this.geo('dust-wire', () => new THREE.OctahedronGeometry(0.36, 0)), this.dustWireMat);
        g.add(wire);
        haloMat = this.dustGlowMat;
        haloScale = 1.05;
        g.userData = { halo: glowSprite(this.tex, haloMat, haloScale), haloScale, pop: 0 };
        g.add((g.userData as VisualData).halo);
        break;
      }
      case 'shield': {
        const bubble = new THREE.Mesh(this.geo('shield-wire', () => new THREE.IcosahedronGeometry(0.55, 1)), this.shieldMat);
        g.add(bubble);
        const inner = new THREE.Mesh(this.geo('shield-inner', () => new THREE.SphereGeometry(0.34, 18, 12)), this.shieldInnerMat);
        g.add(inner);
        const ring = new THREE.Mesh(this.geo('shield-ring', () => new THREE.TorusGeometry(0.5, 0.045, 8, 26)), this.shieldMat);
        ring.rotation.x = Math.PI / 2.5;
        g.add(ring);
        const spin = new THREE.Group();
        const arc = new THREE.Mesh(this.geo('shield-arc', () => new THREE.TorusGeometry(0.62, 0.025, 6, 22, Math.PI * 1.1)), this.shieldMat);
        arc.rotation.x = Math.PI / 2;
        spin.add(arc);
        g.add(spin);
        haloMat = this.shieldGlowMat;
        haloScale = 1.6;
        g.userData = { halo: glowSprite(this.tex, haloMat, haloScale, -0.45), haloScale, spin, pop: 0 };
        g.add((g.userData as VisualData).halo);
        break;
      }
      case 'asteroid': {
        const rockGeo = this.geo('rock', () => new THREE.DodecahedronGeometry(1, 1));
        const rock = new THREE.Mesh(rockGeo, this.rockMat);
        rock.scale.set(0.84, 0.78, 0.68);
        g.add(rock);
        const facetWire = new THREE.Mesh(rockGeo, this.crystalWireMat);
        facetWire.scale.set(0.87, 0.81, 0.71);
        g.add(facetWire);
        const chunkA = new THREE.Mesh(rockGeo, this.rockMat2);
        chunkA.scale.set(0.38, 0.34, 0.3);
        chunkA.position.set(0.48, 0.32, 0.12);
        g.add(chunkA);
        const chunkB = new THREE.Mesh(rockGeo, this.rockMat);
        chunkB.scale.set(0.3, 0.26, 0.24);
        chunkB.position.set(-0.46, -0.26, 0.14);
        g.add(chunkB);
        const oreGeo = this.geo('ore', () => new THREE.OctahedronGeometry(0.11, 0));
        const spots: [number, number, number][] = [
          [0.36, 0.24, 0.52],
          [-0.12, 0.5, 0.46],
          [0.1, -0.28, 0.56],
          [0.66, -0.14, 0.28],
          [-0.5, 0.16, 0.4],
        ];
        for (const [ox, oy, oz] of spots) {
          const ore = new THREE.Mesh(oreGeo, this.oreMat);
          ore.position.set(ox, oy, oz);
          ore.rotation.set(ox * 3, oy * 4, oz * 5);
          ore.scale.setScalar(0.7 + ((ox + oy + oz + 9) % 0.4));
          g.add(ore);
        }
        haloMat = this.rockGlowMat;
        haloScale = 1.65;
        g.userData = { halo: glowSprite(this.tex, haloMat, haloScale, -0.6), haloScale, pop: 0 };
        g.add((g.userData as VisualData).halo);
        break;
      }
      case 'mine': {
        const spin = new THREE.Group();
        g.add(spin);
        spin.add(new THREE.Mesh(this.geo('sphere', () => new THREE.SphereGeometry(1, 20, 14)), this.mineCoreMat));
        (spin.children[0] as THREE.Mesh).scale.setScalar(0.46);
        const spikeGeo = this.geo('spike', () => new THREE.ConeGeometry(0.13, 0.5, 6));
        const dir = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const axis = new THREE.Vector3(0, 1, 0);
        for (let i = 0; i < 10; i++) {
          const y = 1 - (i / 9) * 2;
          const r = Math.sqrt(Math.max(0, 1 - y * y));
          const theta = i * 2.399963;
          dir.set(Math.cos(theta) * r, y, Math.sin(theta) * r).normalize();
          const spike = new THREE.Mesh(spikeGeo, this.mineSpikeMat);
          spike.position.copy(dir).multiplyScalar(0.58);
          quat.setFromUnitVectors(axis, dir);
          spike.quaternion.copy(quat);
          spin.add(spike);
        }
        const ringA = new THREE.Mesh(this.geo('mine-ring', () => new THREE.TorusGeometry(0.53, 0.028, 6, 24)), this.oreMat);
        ringA.rotation.x = 1.1;
        spin.add(ringA);
        const eye = new THREE.Mesh(this.geo('mine-eye', () => new THREE.SphereGeometry(0.14, 14, 10)), this.mineEyeMat);
        eye.position.set(0, 0, 0.44);
        spin.add(eye);
        const pupil = new THREE.Mesh(this.geo('mine-pupil', () => new THREE.SphereGeometry(0.07, 10, 8)), this.mineCoreMat);
        pupil.position.set(0.02, 0, 0.56);
        spin.add(pupil);
        haloMat = this.mineGlowMat;
        haloScale = 1.55;
        g.userData = { halo: glowSprite(this.tex, haloMat, haloScale, -0.5), haloScale, spin, pop: 0 };
        g.add((g.userData as VisualData).halo);
        break;
      }
      case 'drone': {
        const body = new THREE.Mesh(this.geo('drone-body', () => new THREE.SphereGeometry(1, 20, 12)), this.droneBodyMat);
        body.scale.set(0.52, 0.2, 0.44);
        g.add(body);
        const dome = new THREE.Mesh(this.geo('sphere', () => new THREE.SphereGeometry(1, 20, 14)), this.crystalCoreMat);
        dome.scale.set(0.24, 0.17, 0.22);
        dome.position.y = 0.14;
        g.add(dome);
        const spin = new THREE.Group();
        const ring = new THREE.Mesh(this.geo('drone-ring', () => new THREE.TorusGeometry(0.58, 0.06, 8, 28)), this.droneRingMat);
        ring.rotation.x = Math.PI / 2;
        spin.add(ring);
        const finGeo = this.geo('drone-fin', () => new THREE.BoxGeometry(0.06, 0.26, 0.28));
        const finL = new THREE.Mesh(finGeo, this.droneBodyMat);
        finL.position.set(-0.45, 0.1, 0);
        finL.rotation.z = 0.55;
        spin.add(finL);
        const finR = new THREE.Mesh(finGeo, this.droneBodyMat);
        finR.position.set(0.45, 0.1, 0);
        finR.rotation.z = -0.55;
        spin.add(finR);
        g.add(spin);
        const eyeRing = new THREE.Mesh(this.geo('drone-eye-ring', () => new THREE.TorusGeometry(0.14, 0.035, 8, 18)), this.droneRingMat);
        eyeRing.position.set(0.1, -0.01, 0.4);
        g.add(eyeRing);
        const eye = new THREE.Mesh(this.geo('drone-eye', () => new THREE.SphereGeometry(0.105, 14, 10)), this.droneEyeMat);
        eye.position.set(0.1, -0.01, 0.43);
        g.add(eye);
        haloMat = this.droneGlowMat;
        haloScale = 1.45;
        g.userData = { halo: glowSprite(this.tex, haloMat, haloScale, -0.5), haloScale, spin, pop: 0 };
        g.add((g.userData as VisualData).halo);
        break;
      }
      case 'crystal': {
        const spin = new THREE.Group();
        g.add(spin);
        const shardGeo = this.geo('crystal-shard', () => new THREE.OctahedronGeometry(1, 0));
        const main = new THREE.Mesh(shardGeo, this.crystalMat);
        main.scale.set(0.43, 0.98, 0.34);
        spin.add(main);
        const core = new THREE.Mesh(shardGeo, this.crystalCoreMat);
        core.scale.set(0.16, 0.6, 0.13);
        core.position.set(0.03, 0.04, 0.16);
        spin.add(core);
        const sideA = new THREE.Mesh(shardGeo, this.crystalMat);
        sideA.scale.set(0.23, 0.6, 0.2);
        sideA.position.set(-0.36, -0.2, 0.02);
        sideA.rotation.z = 0.48;
        spin.add(sideA);
        const sideB = new THREE.Mesh(shardGeo, this.crystalCoreMat);
        sideB.scale.set(0.2, 0.46, 0.18);
        sideB.position.set(0.35, -0.3, -0.02);
        sideB.rotation.z = -0.42;
        spin.add(sideB);
        const wire = new THREE.Mesh(shardGeo, this.crystalWireMat);
        wire.scale.set(0.36, 0.84, 0.28);
        spin.add(wire);
        haloMat = this.crystalGlowMat;
        haloScale = 1.75;
        g.userData = { halo: glowSprite(this.tex, haloMat, haloScale, -0.55), haloScale, spin, pop: 0 };
        g.add((g.userData as VisualData).halo);
        break;
      }
      case 'platform':
        return this.v2.createPlatform();
      case 'sweeper':
        return this.v2.createSweeper();
      case 'caw': {
        const crescent = new THREE.Mesh(this.geo('caw-arc', () => new THREE.TorusGeometry(0.27, 0.055, 8, 20, Math.PI * 1.45)), this.cawMat);
        crescent.rotation.z = Math.PI * 0.275;
        g.add(crescent);
        const core = new THREE.Mesh(this.geo('caw-core', () => new THREE.SphereGeometry(0.1, 10, 8)), this.cawCoreMat);
        core.scale.set(1.6, 0.85, 0.85);
        core.position.x = 0.12;
        g.add(core);
        haloMat = this.cawGlowMat;
        haloScale = 1.0;
        g.userData = { halo: glowSprite(this.tex, haloMat, haloScale, -0.3), haloScale, pop: 0 };
        g.add((g.userData as VisualData).halo);
        break;
      }
      default:
        break;
    }
    g.name = `visual-${kind}`;
    return g;
  }

  dispose(): void {
    this.reset();
    this.group.clear();
    for (const g of this.pools.values()) {
      for (const mesh of g) {
        mesh.removeFromParent();
      }
    }
    this.pools.clear();
    for (const g of this.geos.values()) g.dispose();
    this.geos.clear();
    for (const m of this.mats) m.dispose();
    this.mats.length = 0;
    this.v2.dispose();
    this.tex.dispose();
    this.group.removeFromParent();
  }
}
