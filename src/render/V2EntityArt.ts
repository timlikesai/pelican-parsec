import * as THREE from 'three';
import { hexToNumber, type SectorPalette } from '../game/palettes';

/**
 * Palette-reactive art kit for the v2 simulation entities (skyway platform
 * and orbital void-sweeper). EntityFactory owns pooling and animation; this
 * class only builds groups and recolors the shared materials.
 *
 * Conventions (mirroring EntityFactory):
 *  - every geometry / material / texture is created ONCE here and shared by
 *    all instances; create*() only allocates Mesh/Sprite/Group objects;
 *  - userData = { halo, haloScale, spin, pop } drives halo pulsing, spin and
 *    hit-flash in the factory;
 *  - setPalette() only calls setHex() on shared materials (no allocations).
 */
export class V2EntityArt {
  private readonly tex: THREE.CanvasTexture;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private disposed = false;

  // ---- shared geometry (built once) ----
  // platform (unit slab: 4.0 long X, 1.7 deep Z, riding surface at y = 0)
  private readonly deckGeo: THREE.BoxGeometry;
  private readonly bevelGeo: THREE.BoxGeometry;
  private readonly laneGeo: THREE.BoxGeometry;
  private readonly railGeo: THREE.CylinderGeometry;
  private readonly dashGeo: THREE.BoxGeometry;
  private readonly lipGeo: THREE.BoxGeometry;
  private readonly finGeo: THREE.ConeGeometry;
  private readonly dotGeo: THREE.OctahedronGeometry;
  private readonly moteGeo: THREE.OctahedronGeometry;
  // sweeper
  private readonly coreGeo: THREE.SphereGeometry;
  private readonly bladeGeo: THREE.ConeGeometry;
  private readonly gearRingGeo: THREE.TorusGeometry;
  private readonly toothGeo: THREE.BoxGeometry;
  private readonly eyeGeo: THREE.SphereGeometry;

  // ---- shared materials (palette-reactive) ----
  private readonly deckMat: THREE.MeshStandardMaterial;
  private readonly bevelMat: THREE.MeshStandardMaterial;
  private readonly laneMat: THREE.MeshBasicMaterial;
  private readonly railMat: THREE.MeshStandardMaterial;
  private readonly dashMat: THREE.MeshBasicMaterial;
  private readonly lipMat: THREE.MeshBasicMaterial;
  private readonly finMat: THREE.MeshStandardMaterial;
  private readonly starMat: THREE.MeshBasicMaterial;
  private readonly platformHaloMat: THREE.SpriteMaterial;
  private readonly coreMat: THREE.MeshStandardMaterial;
  private readonly bladeMat: THREE.MeshStandardMaterial;
  private readonly ringMat: THREE.MeshStandardMaterial;
  private readonly toothMat: THREE.MeshBasicMaterial;
  private readonly eyeMat: THREE.MeshBasicMaterial;
  private readonly sweeperHaloMat: THREE.SpriteMaterial;

  constructor(palette: SectorPalette) {
    this.tex = radialGlowTexture();

    this.deckGeo = this.track(new THREE.BoxGeometry(4.0, 0.14, 1.7));
    this.bevelGeo = this.track(new THREE.BoxGeometry(3.64, 0.09, 1.34));
    this.laneGeo = this.track(new THREE.BoxGeometry(3.8, 0.02, 0.1));
    this.railGeo = this.track(new THREE.CylinderGeometry(0.05, 0.05, 4.0, 8));
    this.dashGeo = this.track(new THREE.BoxGeometry(0.18, 0.03, 0.18));
    this.lipGeo = this.track(new THREE.BoxGeometry(4.0, 0.05, 0.06));
    this.finGeo = this.track(new THREE.ConeGeometry(0.09, 0.24, 4));
    this.dotGeo = this.track(new THREE.OctahedronGeometry(0.035, 0));
    this.moteGeo = this.track(new THREE.OctahedronGeometry(0.06, 0));
    this.coreGeo = this.track(new THREE.SphereGeometry(0.3, 18, 12));
    this.bladeGeo = this.track(new THREE.ConeGeometry(0.085, 0.34, 5));
    this.gearRingGeo = this.track(new THREE.TorusGeometry(0.5, 0.035, 6, 26));
    this.toothGeo = this.track(new THREE.BoxGeometry(0.055, 0.1, 0.05));
    this.eyeGeo = this.track(new THREE.SphereGeometry(0.11, 12, 10));

    this.deckMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x100d35, emissive: 0xff64cf, emissiveIntensity: 0.16, roughness: 0.28, metalness: 0.5,
    }));
    this.bevelMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x100d35, emissive: 0x61f5ff, emissiveIntensity: 0.3, roughness: 0.4, metalness: 0.45,
    }));
    this.laneMat = this.trackMat(new THREE.MeshBasicMaterial({
      color: 0x61f5ff, transparent: true, opacity: 0.85, toneMapped: false,
    }));
    this.railMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x61f5ff, emissive: 0x61f5ff, emissiveIntensity: 1.5, roughness: 0.2, metalness: 0.4,
    }));
    this.dashMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffd166, toneMapped: false }));
    this.lipMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffd166, toneMapped: false }));
    this.finMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x241a4d, emissive: 0xff64cf, emissiveIntensity: 0.8, roughness: 0.3, metalness: 0.4, flatShading: true,
    }));
    this.starMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfff2ff, toneMapped: false }));
    this.platformHaloMat = this.trackMat(new THREE.SpriteMaterial({
      map: this.tex, color: 0x61f5ff, transparent: true, opacity: 0.42,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    this.coreMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x171126, emissive: 0xff64cf, emissiveIntensity: 0.3, roughness: 0.32, metalness: 0.85,
    }));
    this.bladeMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xff64cf, emissive: 0xff64cf, emissiveIntensity: 0.85, roughness: 0.3, metalness: 0.6,
    }));
    this.ringMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xffd166, emissive: 0xffd166, emissiveIntensity: 0.5, roughness: 0.3, metalness: 0.8,
    }));
    this.toothMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xff64cf, toneMapped: false }));
    this.eyeMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffd166, toneMapped: false }));
    // Fixed warm hazard colour: keeps the sweeper readable as "danger" in
    // every sector, unlike the sector-tinted pickups.
    this.sweeperHaloMat = this.trackMat(new THREE.SpriteMaterial({
      map: this.tex, color: 0xff5a33, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));

    this.setPalette(palette);
  }

  private track<T extends THREE.BufferGeometry>(g: T): T {
    this.geos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.mats.push(m);
    return m;
  }

  /** Recolour the shared materials to match the current sector. */
  setPalette(p: SectorPalette): void {
    const accent = hexToNumber(p.accent);
    const accent2 = hexToNumber(p.accent2);
    const gold = hexToNumber(p.gold);
    const track = hexToNumber(p.track);
    const trackGlow = hexToNumber(p.trackGlow);
    const star = hexToNumber(p.star);

    // platform: dark indigo glass deck, glowing rails / lane, gold trim
    this.deckMat.color.setHex(track);
    this.deckMat.emissive.setHex(accent2);
    this.bevelMat.color.setHex(track);
    this.bevelMat.emissive.setHex(accent);
    this.laneMat.color.setHex(trackGlow);
    this.railMat.color.setHex(accent);
    this.railMat.emissive.setHex(trackGlow);
    this.dashMat.color.setHex(gold);
    this.lipMat.color.setHex(gold);
    this.finMat.emissive.setHex(accent2);
    this.starMat.color.setHex(star);
    this.platformHaloMat.color.setHex(trackGlow);

    // sweeper: dark metal core, hot-pink blades/teeth, gold ring + eye
    this.coreMat.emissive.setHex(accent2);
    this.bladeMat.color.setHex(accent2);
    this.bladeMat.emissive.setHex(accent2);
    this.ringMat.color.setHex(gold);
    this.ringMat.emissive.setHex(gold);
    this.toothMat.color.setHex(accent2);
    this.eyeMat.color.setHex(gold);
  }

  /**
   * Floating starlit skyway slab. Group origin sits exactly on the top
   * riding surface (local y = 0); the slab hangs between y = -0.05 and
   * y = -0.27 with fins / anti-grav motes below. Unit length is 4.0 along X,
   * so EntityFactory can scale group.scale.x = width / 4 and every detail
   * (rails, dashes, fins, stars) stretches cleanly.
   */
  createPlatform(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'visual-platform';

    // deck + bevel under-plate (stacked boxes fake a beveled silhouette)
    const deck = new THREE.Mesh(this.deckGeo, this.deckMat);
    deck.position.y = -0.12; // spans y -0.19 .. -0.05
    g.add(deck);

    const bevel = new THREE.Mesh(this.bevelGeo, this.bevelMat);
    bevel.position.y = -0.225; // spans y -0.27 .. -0.18
    g.add(bevel);

    // subtle emissive lane line down the centre of the deck
    const lane = new THREE.Mesh(this.laneGeo, this.laneMat);
    lane.position.y = -0.042;
    g.add(lane);

    // bright edge rails running the full unit length at z = +/-0.82
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(this.railGeo, this.railMat);
      rail.rotation.z = Math.PI / 2; // cylinder axis -> X
      rail.position.set(0, -0.05, side * 0.82);
      g.add(rail);
    }

    // gold chevron-dash row on the camera-facing half of the deck
    for (let i = 0; i < 5; i++) {
      const dash = new THREE.Mesh(this.dashGeo, this.dashMat);
      dash.rotation.y = Math.PI / 4;
      dash.position.set(-1.6 + i * 0.8, -0.036, 0.45);
      g.add(dash);
    }

    // glowing gold top lip along the front (+Z) edge
    const lip = new THREE.Mesh(this.lipGeo, this.lipMat);
    lip.position.set(0, -0.055, 0.86);
    g.add(lip);

    // small crystal thruster fins under the slab
    const finSpots: Array<[number, number]> = [
      [-1.35, 0.42], [-1.35, -0.42], [1.35, 0.42], [1.35, -0.42],
    ];
    for (const [fx, fz] of finSpots) {
      const fin = new THREE.Mesh(this.finGeo, this.finMat);
      fin.rotation.x = Math.PI; // tip points down
      fin.position.set(fx, -0.35, fz);
      g.add(fin);
    }

    // tiny starlight dots embedded in the deck (tile along X)
    const dotSpots: Array<[number, number]> = [
      [-1.1, -0.5], [0.55, 0.35], [1.7, -0.3],
    ];
    for (const [dx, dz] of dotSpots) {
      const dot = new THREE.Mesh(this.dotGeo, this.starMat);
      dot.position.set(dx, -0.04, dz);
      g.add(dot);
    }

    // spinning star-diamond anti-grav ring beneath the slab (userData.spin)
    const spin = new THREE.Group();
    spin.position.set(0, -0.62, 0);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const mote = new THREE.Mesh(this.moteGeo, this.starMat);
      mote.position.set(Math.cos(a) * 0.3, Math.sin(a) * 0.3, 0);
      spin.add(mote);
    }
    const hub = new THREE.Mesh(this.moteGeo, this.dashMat);
    hub.scale.setScalar(1.2);
    spin.add(hub);
    g.add(spin);

    // soft additive glow beneath / behind the slab
    const haloScale = 2.6;
    const halo = new THREE.Sprite(this.platformHaloMat);
    halo.scale.setScalar(haloScale);
    halo.position.set(0, -0.3, -0.5);
    g.add(halo);

    g.userData = { halo, haloScale, spin, pop: 0 };
    return g;
  }

  /**
   * Orbital void-saw: dark metallic core, 8 radial blade spikes and a gold
   * gear ring with hot-pink teeth, all spinning in the XY plane (viewed from
   * +Z), with a static gold pulsar eye and a faint red-orange halo behind.
   * Visual outer radius ~0.62. Distinct from the spiked mine (3D spikes +
   * single eye) and the saucer drone (horizontal ring).
   */
  createSweeper(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'visual-sweeper';

    // rotating assembly: blades + gear ring + teeth (userData.spin)
    const spin = new THREE.Group();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const blade = new THREE.Mesh(this.bladeGeo, this.bladeMat);
      blade.position.set(Math.cos(a) * 0.4, Math.sin(a) * 0.4, 0);
      blade.rotation.z = a - Math.PI / 2; // cone tip points outward
      blade.scale.set(1, 1, 0.55); // flattened -> blade-like
      spin.add(blade);
    }
    const ring = new THREE.Mesh(this.gearRingGeo, this.ringMat);
    spin.add(ring);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.15;
      const tooth = new THREE.Mesh(this.toothGeo, this.toothMat);
      tooth.position.set(Math.cos(a) * 0.55, Math.sin(a) * 0.55, 0);
      tooth.rotation.z = a - Math.PI / 2;
      spin.add(tooth);
    }
    g.add(spin);

    // static dark-metal core + gold pulsar eye facing the camera
    const core = new THREE.Mesh(this.coreGeo, this.coreMat);
    g.add(core);
    const eye = new THREE.Mesh(this.eyeGeo, this.eyeMat);
    eye.position.z = 0.27;
    g.add(eye);

    // faint red-orange halo behind the hazard
    const haloScale = 1.6;
    const halo = new THREE.Sprite(this.sweeperHaloMat);
    halo.scale.setScalar(haloScale);
    halo.position.z = -0.4;
    g.add(halo);

    g.userData = { halo, haloScale, spin, pop: 0 };
    return g;
  }

  /** Release every shared resource. Safe to call more than once. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const g of this.geos) g.dispose();
    this.geos.length = 0;
    for (const m of this.mats) m.dispose();
    this.mats.length = 0;
    this.tex.dispose();
  }
}

/** One shared 128px radial glow texture for both entity kinds. */
function radialGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.28, 'rgba(255,255,255,0.5)');
  grad.addColorStop(0.6, 'rgba(255,255,255,0.13)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}