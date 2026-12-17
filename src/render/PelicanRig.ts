import * as THREE from 'three';
import type { GameState } from '../game/types';
import { PLAYER_X } from '../game/simulation';

/**
 * The hero: a plucky cosmic pelican on a gilded star-bike, assembled entirely
 * from primitives. Rig origin = tyre contact point. Forward is +X, up is +Y,
 * and the camera looks from +Z (so +Z is the near, camera-facing side).
 */

const C = {
  feather: 0xf5f3ff,
  featherCool: 0xcfe4ff,
  featherFar: 0x8296e2,
  featherTip: 0xa9f5ff,
  gold: 0xffb347,
  goldHot: 0xffd76a,
  orange: 0xff8d3f,
  pouch: 0xff8b4d,
  dark: 0x17152f,
  tire: 0x14132a,
  steel: 0x5a6394,
  neon: 0x5ff4ff,
  teal: 0x2be8cf,
  tealDark: 0x0e9da4,
  eye: 0x0d0b1c,
};

const UP = new THREE.Vector3(0, 1, 0);

function beam(a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 7, 1), material);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  return mesh;
}

function std(
  color: number,
  o: { emissive?: number; emissiveIntensity?: number; metalness?: number; roughness?: number; transparent?: boolean; opacity?: number } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    emissive: o.emissive ?? 0x000000,
    emissiveIntensity: o.emissiveIntensity ?? 0,
    metalness: o.metalness ?? 0.15,
    roughness: o.roughness ?? 0.5,
    transparent: o.transparent ?? false,
    opacity: o.opacity ?? 1,
  });
}

function glowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function sphere(r: number, w = 20, h = 14): THREE.SphereGeometry {
  return new THREE.SphereGeometry(r, w, h);
}

export class PelicanRig {
  readonly group = new THREE.Group();
  readonly exhaustAnchor = new THREE.Object3D();

  private readonly tiltGroup = new THREE.Group();
  private readonly bodyGroup = new THREE.Group();
  private readonly rearWheel = new THREE.Group();
  private readonly frontWheel = new THREE.Group();
  private readonly crankGroup = new THREE.Group();
  private readonly nearWing = new THREE.Group();
  private readonly farWing = new THREE.Group();
  private readonly scarfSegs: { mesh: THREE.Mesh; baseX: number; baseY: number; phase: number; idx: number }[] = [];
  private readonly nearLeg: THREE.Mesh;
  private readonly farLeg: THREE.Mesh;
  private readonly nearFoot: THREE.Mesh;
  private readonly farFoot: THREE.Mesh;
  private readonly shieldBubble: THREE.Mesh;
  private readonly shieldShell: THREE.Mesh;
  private readonly headlight: THREE.Mesh;
  private readonly headlightMat: THREE.ShaderMaterial;
  private readonly glowTex: THREE.CanvasTexture;
  private readonly neonMat: THREE.MeshBasicMaterial;
  private readonly aura: THREE.PointLight;
  private readonly wingMats: THREE.MeshStandardMaterial[] = [];

  private wheelSpin = 0;
  private wingBlend = 0;
  private flapPhase = 0;
  private tilt = 0;
  private crashTime = 0;
  private hitFlash = 0;
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpLeg = new THREE.Vector3();

  constructor() {
    this.group.name = 'pelican-rig';
    this.group.scale.setScalar(0.9);
    this.group.add(this.tiltGroup);
    this.tiltGroup.add(this.bodyGroup);
    this.glowTex = glowTexture();

    /* ---------------- materials ---------------- */
    const matFeather = std(C.feather, { roughness: 0.62, emissive: 0x6f8cff, emissiveIntensity: 0.16 });
    const matCool = std(C.featherCool, { roughness: 0.55, emissive: 0x7ab4ff, emissiveIntensity: 0.2 });
    const wingWhite = std(C.featherCool, { roughness: 0.46, emissive: 0x6f9dff, emissiveIntensity: 0.34 });
    const wingFar = std(C.featherFar, { roughness: 0.65, emissive: 0x4258c8, emissiveIntensity: 0.25 });
    const matTip = std(C.featherTip, { roughness: 0.35, emissive: C.neon, emissiveIntensity: 0.65 });
    this.wingMats.push(wingWhite, wingFar, matTip);

    const matGold = std(C.gold, { roughness: 0.3, metalness: 0.75, emissive: 0xff8a1e, emissiveIntensity: 0.25 });
    const matGoldHot = std(C.goldHot, { roughness: 0.25, metalness: 0.65, emissive: 0xffb23e, emissiveIntensity: 0.55 });
    const matDark = std(C.dark, { roughness: 0.55, metalness: 0.55 });
    const matTire = std(C.tire, { roughness: 0.82, metalness: 0.1 });
    const matSteel = std(C.steel, { roughness: 0.32, metalness: 0.9, emissive: 0x27336a, emissiveIntensity: 0.2 });
    const matOrange = std(C.orange, { roughness: 0.38, metalness: 0.1, emissive: 0xff6a1e, emissiveIntensity: 0.3 });
    const matBeak = std(C.goldHot, { roughness: 0.35, metalness: 0.2, emissive: 0xff8a1e, emissiveIntensity: 0.34 });
    const matPouch = std(C.pouch, {
      roughness: 0.48, metalness: 0.05, emissive: 0xff5b2a, emissiveIntensity: 0.32, transparent: true, opacity: 0.96,
    });
    const matTeal = std(C.teal, { roughness: 0.45, emissive: 0x13d9c4, emissiveIntensity: 0.45 });
    const matTealDark = std(C.tealDark, { roughness: 0.5, emissive: 0x0a8b90, emissiveIntensity: 0.3 });
    const matEye = std(C.eye, { roughness: 0.15, metalness: 0.2 });
    this.neonMat = new THREE.MeshBasicMaterial({ color: C.neon, toneMapped: false });
    const matHalo = new THREE.MeshBasicMaterial({
      color: C.neon, transparent: true, opacity: 0.24, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });

    /* ---------------- wheels ---------------- */
    const tireGeo = new THREE.TorusGeometry(0.43, 0.055, 10, 28);
    const rimGeo = new THREE.TorusGeometry(0.345, 0.026, 8, 26);
    const haloGeo = new THREE.TorusGeometry(0.44, 0.085, 8, 28);
    const hubGeo = sphere(0.09, 12, 8);
    const spokeGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.31, 5);
    const stripeGeo = new THREE.TorusGeometry(0.385, 0.014, 6, 22, Math.PI * 0.46);
    const buildWheel = (wheel: THREE.Group, x: number): void => {
      wheel.add(new THREE.Mesh(tireGeo, matTire));
      wheel.add(new THREE.Mesh(rimGeo, this.neonMat));
      wheel.add(new THREE.Mesh(haloGeo, matHalo));
      wheel.add(new THREE.Mesh(hubGeo, matGoldHot));
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.15;
        const spoke = new THREE.Mesh(spokeGeo, i % 2 === 0 ? this.neonMat : matSteel);
        spoke.position.set(Math.cos(a) * 0.185, Math.sin(a) * 0.185, 0);
        spoke.rotation.z = a - Math.PI / 2;
        wheel.add(spoke);
      }
      const stripe = new THREE.Mesh(stripeGeo, matGoldHot);
      stripe.rotation.z = 0.5;
      wheel.add(stripe);
      wheel.position.set(x, 0.43, 0);
      this.tiltGroup.add(wheel);
    };
    buildWheel(this.rearWheel, -0.7);
    buildWheel(this.frontWheel, 0.66);

    /* ---------------- frame ---------------- */
    const frame = new THREE.Group();
    this.tiltGroup.add(frame);
    const rearHub = new THREE.Vector3(-0.7, 0.43, 0);
    const frontHub = new THREE.Vector3(0.66, 0.43, 0);
    const bracket = new THREE.Vector3(-0.02, 0.5, 0);
    const seatTop = new THREE.Vector3(-0.3, 1.2, 0);
    const headTop = new THREE.Vector3(0.36, 1.24, 0);
    frame.add(beam(rearHub, bracket, 0.034, matGold));
    frame.add(beam(rearHub, seatTop, 0.028, matGold));
    frame.add(beam(bracket, seatTop, 0.036, matGoldHot));
    frame.add(beam(seatTop, headTop, 0.04, matGold));
    frame.add(beam(bracket, headTop, 0.042, matGoldHot));
    frame.add(beam(headTop, frontHub, 0.034, matSteel));
    frame.add(beam(headTop, new THREE.Vector3(0.47, 1.42, 0), 0.03, matSteel));

    // chain + saddle
    const chainGeo = new THREE.BoxGeometry(0.66, 0.022, 0.022);
    const chainA = new THREE.Mesh(chainGeo, matDark);
    chainA.position.set(-0.36, 0.72, 0.05);
    chainA.rotation.z = 0.24;
    frame.add(chainA);
    const chainB = new THREE.Mesh(chainGeo, matDark);
    chainB.position.set(-0.36, 0.47, 0.05);
    chainB.rotation.z = -0.06;
    frame.add(chainB);
    const saddle = new THREE.Mesh(sphere(1, 16, 10), matDark);
    saddle.scale.set(0.24, 0.075, 0.13);
    saddle.position.set(-0.33, 1.24, 0);
    saddle.rotation.z = -0.08;
    frame.add(saddle);

    // swept handlebar + grip
    frame.add(beam(new THREE.Vector3(0.47, 1.42, 0), new THREE.Vector3(0.55, 1.46, 0.3), 0.026, matSteel));
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.18, 8), matDark);
    grip.position.set(0.56, 1.46, 0.36);
    grip.rotation.x = Math.PI / 2;
    frame.add(grip);
    const barEnd = new THREE.Mesh(sphere(0.05, 10, 8), matTeal);
    barEnd.position.set(0.56, 1.46, 0.45);
    frame.add(barEnd);

    // headlamp + fenders
    const lamp = new THREE.Mesh(sphere(0.1, 12, 10), this.neonMat);
    lamp.scale.set(0.85, 0.9, 0.85);
    lamp.position.set(0.68, 1.23, 0.08);
    frame.add(lamp);
    const lampRing = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.025, 8, 16), matGoldHot);
    lampRing.position.copy(lamp.position);
    frame.add(lampRing);
    const fenderGeo = new THREE.TorusGeometry(0.49, 0.018, 6, 18, Math.PI * 0.62);
    const rearFender = new THREE.Mesh(fenderGeo, matGoldHot);
    rearFender.position.set(-0.7, 0.43, 0);
    rearFender.rotation.z = Math.PI * 0.38;
    this.tiltGroup.add(rearFender);
    const frontFender = new THREE.Mesh(fenderGeo, matGoldHot);
    frontFender.position.set(0.66, 0.43, 0);
    frontFender.rotation.z = Math.PI * 0.42;
    this.tiltGroup.add(frontFender);

    /* ---------------- crank + pedals ---------------- */
    this.crankGroup.position.set(-0.02, 0.5, 0.06);
    this.tiltGroup.add(this.crankGroup);
    this.crankGroup.add(new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.026, 8, 20), this.neonMat));
    const armGeo = new THREE.BoxGeometry(0.035, 0.3, 0.028);
    this.crankGroup.add(new THREE.Mesh(armGeo, matSteel));
    const pedalGeo = new THREE.BoxGeometry(0.17, 0.04, 0.16);
    const pedalA = new THREE.Mesh(pedalGeo, matGoldHot);
    pedalA.position.set(0, 0.15, 0.08);
    this.crankGroup.add(pedalA);
    const pedalB = new THREE.Mesh(pedalGeo, matDark);
    pedalB.position.set(0, -0.15, 0.06);
    this.crankGroup.add(pedalB);

    // (model body + wings + animation methods are appended below by the class)
    void matFeather; void matCool; void matOrange; void matBeak; void matPouch; void matTeal; void matTealDark; void matEye; void wingWhite; void wingFar; void matTip;
    this.nearLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 1, 6), matOrange);
    this.farLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 1, 6), matOrange);
    this.nearFoot = new THREE.Mesh(sphere(0.09, 10, 8), matOrange);
    this.farFoot = new THREE.Mesh(sphere(0.09, 10, 8), matOrange);
    this.shieldBubble = new THREE.Mesh(new THREE.IcosahedronGeometry(1.35, 1), matHalo);
    this.shieldShell = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.035, 6, 36), matHalo);
    this.headlightMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(C.neon) }, uPower: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uPower;
        varying vec2 vUv;
        void main() {
          float fade = pow(max(vUv.y, 0.0), 2.4);
          float streaks = 0.72 + 0.28 * sin(vUv.x * 34.0 + 1.7);
          gl_FragColor = vec4(uColor * 1.45, fade * streaks * (0.075 + uPower * 0.09));
        }
      `,
    });
    this.headlight = new THREE.Mesh(new THREE.ConeGeometry(0.34, 2.6, 20, 1, true), this.headlightMat);
    this.aura = new THREE.PointLight(C.goldHot, 0.9, 2.6, 2);
    this.group.add(this.aura);
    this.buildRestOfRig(matFeather, matCool, matOrange, matBeak, matPouch, matTeal, matTealDark, matEye, wingWhite, wingFar, matTip, matHalo, matGoldHot);
  }

  private buildRestOfRig(
    matFeather: THREE.MeshStandardMaterial,
    matCool: THREE.MeshStandardMaterial,
    matOrange: THREE.MeshStandardMaterial,
    matBeak: THREE.MeshStandardMaterial,
    matPouch: THREE.MeshStandardMaterial,
    matTeal: THREE.MeshStandardMaterial,
    matTealDark: THREE.MeshStandardMaterial,
    matEye: THREE.MeshStandardMaterial,
    wingWhite: THREE.MeshStandardMaterial,
    wingFar: THREE.MeshStandardMaterial,
    matTip: THREE.MeshStandardMaterial,
    matHalo: THREE.MeshBasicMaterial,
    matGoldHot: THREE.MeshStandardMaterial,
  ): void {
    /* ---------------- pelican body ---------------- */
    this.bodyGroup.position.y = 0.02;
    const torso = new THREE.Mesh(sphere(1, 28, 20), matFeather);
    torso.scale.set(0.55, 0.52, 0.42);
    torso.position.set(-0.16, 1.49, 0);
    torso.rotation.z = 0.24;
    this.bodyGroup.add(torso);

    const chest = new THREE.Mesh(sphere(1, 20, 14), matCool);
    chest.scale.set(0.3, 0.36, 0.33);
    chest.position.set(0.16, 1.62, 0.04);
    chest.rotation.z = -0.2;
    this.bodyGroup.add(chest);

    const neckCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.02, 1.78, 0.01),
      new THREE.Vector3(0.06, 1.93, 0.02),
      new THREE.Vector3(0.12, 2.09, 0.03),
      new THREE.Vector3(0.32, 2.16, 0.04),
    ]);
    this.bodyGroup.add(new THREE.Mesh(new THREE.TubeGeometry(neckCurve, 18, 0.175, 10, false), matFeather));

    const head = new THREE.Mesh(sphere(1, 24, 16), matFeather);
    head.scale.set(0.255, 0.245, 0.24);
    head.position.set(0.42, 2.2, 0.03);
    this.bodyGroup.add(head);

    const crestGeo = new THREE.ConeGeometry(0.07, 0.32, 7);
    for (let i = 0; i < 3; i++) {
      const crest = new THREE.Mesh(crestGeo, i === 1 ? matTeal : matCool);
      crest.position.set(0.24 - i * 0.05, 2.41 - i * 0.025, 0.04);
      crest.rotation.z = 0.95 + i * 0.24;
      this.bodyGroup.add(crest);
    }

    // iconic beak: long golden upper mandible + peach throat pouch
    const beakGroup = new THREE.Group();
    beakGroup.position.set(0.5, 2.19, 0.05);
    this.bodyGroup.add(beakGroup);
    const upperBeak = new THREE.Mesh(new THREE.ConeGeometry(0.185, 1.04, 8, 1), matBeak);
    upperBeak.rotation.z = -Math.PI / 2 - 0.1;
    upperBeak.scale.set(0.74, 1, 0.68);
    upperBeak.position.set(0.49, -0.015, 0);
    beakGroup.add(upperBeak);
    const beakTip = new THREE.Mesh(sphere(0.075, 10, 8), matOrange);
    beakTip.scale.set(0.85, 1.15, 0.7);
    beakTip.position.set(1.005, -0.115, 0);
    beakGroup.add(beakTip);
    const ridge = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.74, 6), matGoldHot);
    ridge.rotation.z = -Math.PI / 2 - 0.1;
    ridge.position.set(0.46, 0.065, 0.055);
    beakGroup.add(ridge);

    const pouchGeo = new THREE.SphereGeometry(1, 22, 14);
    const pouch = new THREE.Mesh(pouchGeo, matPouch);
    pouch.scale.set(0.5, 0.25, 0.2);
    pouch.position.set(0.27, -0.27, 0.02);
    pouch.rotation.z = 0.07;
    beakGroup.add(pouch);
    const pouchFront = new THREE.Mesh(pouchGeo, matPouch);
    pouchFront.scale.set(0.24, 0.105, 0.12);
    pouchFront.position.set(0.62, -0.145, 0.025);
    beakGroup.add(pouchFront);
    const throat = new THREE.Mesh(pouchGeo, matPouch);
    throat.scale.set(0.2, 0.24, 0.17);
    throat.position.set(0.03, -0.14, 0.01);
    beakGroup.add(throat);

    // eye + aviator goggle
    const eyeWhite = new THREE.Mesh(sphere(1, 14, 10), matEye);
    eyeWhite.scale.set(0.075, 0.085, 0.055);
    eyeWhite.position.set(0.505, 2.275, 0.205);
    this.bodyGroup.add(eyeWhite);
    const iris = new THREE.Mesh(sphere(1, 12, 8), matTeal);
    iris.scale.set(0.046, 0.052, 0.03);
    iris.position.set(0.513, 2.278, 0.247);
    this.bodyGroup.add(iris);
    const pupil = new THREE.Mesh(sphere(1, 10, 8), matEye);
    pupil.scale.set(0.024, 0.03, 0.02);
    pupil.position.set(0.519, 2.279, 0.263);
    this.bodyGroup.add(pupil);
    const glint = new THREE.Mesh(sphere(1, 8, 6), this.neonMat);
    glint.scale.set(0.011, 0.012, 0.008);
    glint.position.set(0.528, 2.292, 0.275);
    this.bodyGroup.add(glint);
    const goggle = new THREE.Mesh(new THREE.TorusGeometry(0.097, 0.022, 8, 20), matGoldHot);
    goggle.position.set(0.505, 2.278, 0.262);
    this.bodyGroup.add(goggle);
    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.088, 20),
      new THREE.MeshBasicMaterial({ color: C.neon, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide }),
    );
    lens.position.set(0.505, 2.278, 0.26);
    this.bodyGroup.add(lens);

    // scarf collar + trailing segments
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.055, 8, 20), matTeal);
    collar.position.set(0.08, 1.91, 0.03);
    collar.rotation.x = Math.PI / 2 - 0.15;
    collar.rotation.z = 0.2;
    this.bodyGroup.add(collar);
    const segGeo = new THREE.BoxGeometry(0.2, 0.115, 0.055);
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(segGeo, i % 2 === 0 ? matTeal : matTealDark);
      const bx = 0.0 - i * 0.152;
      const by = 1.875 - i * 0.012;
      mesh.position.set(bx, by, 0.1 - i * 0.008);
      mesh.rotation.z = -0.16;
      this.bodyGroup.add(mesh);
      this.scarfSegs.push({ mesh, baseX: bx, baseY: by, phase: i * 0.58, idx: i });
    }

    // tail feathers
    const tailGeo = new THREE.ConeGeometry(0.09, 0.55, 7);
    for (let i = 0; i < 3; i++) {
      const tail = new THREE.Mesh(tailGeo, i === 1 ? matTip : matTeal);
      tail.scale.set(0.72, 0.9, 0.72);
      tail.position.set(-0.64, 1.46 + i * 0.055, -0.08 + i * 0.06);
      tail.rotation.z = 1.2 + i * 0.17;
      this.bodyGroup.add(tail);
    }

    /* ---------------- wings ---------------- */
    const wingBodyGeo = sphere(1, 18, 10);
    const featherGeo = sphere(1, 16, 8);
    const buildWing = (wing: THREE.Group, near: boolean): void => {
      const white = near ? wingWhite : wingFar;
      const main = new THREE.Mesh(wingBodyGeo, white);
      main.scale.set(0.42, 0.17, 0.075);
      main.position.set(-0.33, 0.03, near ? 0.03 : -0.03);
      wing.add(main);
      for (let i = 0; i < 3; i++) {
        const f = new THREE.Mesh(featherGeo, i === 1 ? matTip : white);
        f.scale.set(0.36, 0.062, 0.042);
        f.position.set(-0.72 + i * 0.035, 0.09 - i * 0.09, near ? 0.045 - i * 0.02 : -0.045 + i * 0.02);
        f.rotation.z = -0.12 + i * 0.14;
        wing.add(f);
      }
      wing.position.set(0.04, 1.72, near ? 0.37 : -0.34);
      wing.rotation.z = 0.82;
      this.tiltGroup.add(wing);
    };
    buildWing(this.nearWing, true);
    buildWing(this.farWing, false);

    /* ---------------- legs & feet ---------------- */
    this.tiltGroup.add(this.nearLeg, this.farLeg, this.nearFoot, this.farFoot);

    /* ---------------- shield bubble ---------------- */
    this.shieldBubble.position.set(0.05, 1.35, 0);
    this.shieldBubble.geometry.dispose();
    this.shieldBubble.geometry = new THREE.IcosahedronGeometry(1.36, 1);
    const wireMat = new THREE.MeshBasicMaterial({
      color: C.neon, wireframe: true, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.shieldBubble.material = wireMat;
    this.shieldBubble.visible = false;
    this.tiltGroup.add(this.shieldBubble);

    this.shieldShell.geometry.dispose();
    this.shieldShell.geometry = new THREE.TorusGeometry(1.28, 0.035, 6, 40, Math.PI * 1.25);
    this.shieldShell.position.set(0.05, 1.35, 0);
    this.shieldShell.rotation.x = Math.PI / 2.35;
    const ringMat = new THREE.MeshBasicMaterial({
      color: C.teal, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    this.shieldShell.material = ringMat;
    this.shieldShell.visible = false;
    this.tiltGroup.add(this.shieldShell);

    /* ---------------- headlight beam ---------------- */
    this.headlight.position.set(1.98, 1.25, 0.03);
    this.headlight.rotation.z = Math.PI / 2;
    this.tiltGroup.add(this.headlight);

    /* ---------------- exhaust anchor ---------------- */
    this.exhaustAnchor.position.set(-0.95, 0.5, 0);
    this.tiltGroup.add(this.exhaustAnchor);

    /* ---------------- warm aura light ---------------- */
    this.aura.position.set(0.4, 1.2, 1.1);
  }

  /** Call when a hazard lands so the rig flashes/blinks briefly. */
  flashHit(): void {
    this.hitFlash = 0.4;
  }

  update(state: GameState, dt: number, elapsed: number, worldSpeed: number, paused = false): void {
    const p = state.player;
    const step = paused ? 0 : dt;
    const phase = state.phase;
    const playing = phase === 'playing';
    const title = phase === 'title';
    const grounded = playing ? p.grounded : title ? true : p.grounded;

    /* wheels + pedals */
    const wheelRate = worldSpeed / 0.43;
    if (step > 0) {
      this.wheelSpin -= wheelRate * step;
      this.flapPhase += step * (playing && !grounded ? (this.wingBlend > 0.5 ? 17 : 5) : 4);
      this.crashTime = phase === 'gameover' ? this.crashTime + step : 0;
      this.hitFlash = Math.max(0, this.hitFlash - step);
    }
    this.rearWheel.rotation.z = this.wheelSpin;
    this.frontWheel.rotation.z = this.wheelSpin;
    const crank = this.wheelSpin * 0.62;
    this.crankGroup.rotation.z = crank;

    /* body tilt */
    let tiltTarget = 0;
    let hover = 0;
    if (phase === 'gameover') {
      tiltTarget = -0.62 - Math.min(0.25, this.crashTime * 0.5);
      hover = -0.02 + Math.sin(this.crashTime * 6) * 0.03 * Math.exp(-this.crashTime * 2);
    } else if (playing && !grounded) {
      tiltTarget = THREE.MathUtils.clamp(p.vy / 15, -0.5, 0.55) * 0.36 + 0.05;
      hover = 0.015 * Math.sin(elapsed * 5.2);
    } else if (title) {
      tiltTarget = 0;
      hover = 0.018 * Math.sin(elapsed * 2.2);
    } else if (playing) {
      tiltTarget = Math.sin(elapsed * 2.4) * 0.012 + (p.boosting ? -0.085 : 0);
    }
    const tiltEase = 1 - Math.exp(-step * 9);
    this.tilt = THREE.MathUtils.lerp(this.tilt, tiltTarget, tiltEase);
    this.group.rotation.z = this.tilt;
    const baseY = title ? 0 : p.y;
    this.group.position.x = PLAYER_X;
    this.group.position.y = baseY + hover;
    this.group.rotation.y = title ? Math.sin(elapsed * 0.8) * 0.08 : 0;

    /* wings */
    let wingTarget = 0;
    if (phase === 'gameover') wingTarget = 0.2;
    else if (playing && !grounded) wingTarget = 1;
    else if (title) wingTarget = 0.12 + Math.sin(elapsed * 1.3) * 0.05;
    const wingEase = 1 - Math.exp(-step * (wingTarget > this.wingBlend ? 16 : 7));
    this.wingBlend = THREE.MathUtils.lerp(this.wingBlend, wingTarget, wingEase);
    const flappingNow = playing && !grounded;
    const glide = flappingNow ? -0.26 + Math.sin(elapsed * 2.4) * 0.06 : 0;
    const flapAmt = flappingNow ? 0.86 : 0;
    const flapWave = Math.sin(this.flapPhase);
    const spreadAngle = glide + flapAmt * flapWave;
    const foldedAngle = 0.92 + Math.sin(elapsed * 2.3) * 0.025;
    const wingAngle = THREE.MathUtils.lerp(foldedAngle, spreadAngle, this.wingBlend);
    this.nearWing.rotation.z = wingAngle;
    this.farWing.rotation.z = wingAngle - 0.08 + this.wingBlend * 0.05 * Math.sin(this.flapPhase + 0.3);
    this.nearWing.rotation.y = 0.08;
    this.farWing.rotation.y = -0.1;

    /* neck/head bob, scarf, tail are inside bodyGroup; subtle breathing */
    this.bodyGroup.position.y = 0.02 + Math.sin(elapsed * 2.2) * 0.012 - this.wingBlend * 0.02;
    this.bodyGroup.rotation.x = title ? Math.sin(elapsed * 0.9) * 0.06 : 0;

    /* scarf ribbon */
    const scarfSpeed = p.boosting ? 2.0 : 1;
    for (const seg of this.scarfSegs) {
      const i = seg.idx;
      const wave = Math.sin(elapsed * 7.5 * scarfSpeed - seg.phase * 2.2);
      seg.mesh.position.x = seg.baseX - this.wingBlend * 0.02 * i;
      seg.mesh.position.y = seg.baseY + wave * (0.018 + 0.017 * i) * scarfSpeed - this.wingBlend * 0.035 * i;
      seg.mesh.rotation.z = -0.16 + Math.sin(elapsed * 7.5 * scarfSpeed - seg.phase * 2.2 + 0.5) * (0.09 + 0.022 * i);
      seg.mesh.rotation.y = Math.sin(elapsed * 4 - seg.phase) * 0.14;
    }

    /* legs: near/far pedals follow the crank, hips stay tucked under the body */
    const crankA = crank;
    const hipNear = this.tmpA.set(-0.12, 1.22, 0.15);
    const hipFar = this.tmpB.set(-0.12, 1.22, -0.15);
    const pxN = -0.02 + Math.cos(crankA) * 0.15;
    const pyN = 0.5 + Math.sin(crankA) * 0.15;
    const pxF = -0.02 - Math.cos(crankA) * 0.15;
    const pyF = 0.5 - Math.sin(crankA) * 0.15;
    this.placeLeg(this.nearLeg, hipNear, pxN, pyN + 0.04, 0.17);
    this.placeLeg(this.farLeg, hipFar, pxF, pyF + 0.04, -0.17);
    this.nearFoot.position.set(pxN + 0.06, pyN + 0.05, 0.17);
    this.farFoot.position.set(pxF + 0.06, pyF + 0.05, -0.17);
    this.nearFoot.scale.set(1.25, 0.55, 0.9);
    this.farFoot.scale.set(1.25, 0.55, 0.9);

    /* shield bubble */
    const shields = playing ? p.shields : 0;
    this.shieldBubble.visible = shields > 0;
    this.shieldShell.visible = shields > 0;
    if (shields > 0) {
      const power = 0.75 + shields * 0.2;
      const pulse = 1 + Math.sin(elapsed * 3) * 0.025;
      this.shieldBubble.scale.setScalar(power * pulse);
      this.shieldBubble.rotation.y = elapsed * 0.5;
      this.shieldBubble.rotation.x = Math.sin(elapsed * 0.6) * 0.2;
      (this.shieldBubble.material as THREE.MeshBasicMaterial).opacity = 0.24 + shields * 0.07;
      this.shieldShell.scale.setScalar(power);
      this.shieldShell.rotation.z = elapsed * 1.1;
      this.shieldShell.rotation.y = Math.sin(elapsed * 0.8) * 0.3;
    }

    /* invulnerability shimmer: slight z wobble instead of fully hiding the hero */
    const invuln = playing && p.invulnerable > 0 && !state.debug.godMode ? 1 : 0;
    let wobbleX = 0;
    if (invuln > 0) {
      this.group.position.z = Math.sin(elapsed * 52) * 0.045;
      wobbleX += Math.sin(elapsed * 37) * 0.04;
    } else {
      this.group.position.z = 0;
    }
    if (this.hitFlash > 0) {
      wobbleX += Math.sin(this.hitFlash * 95) * 0.07 * (this.hitFlash / 0.4);
    }
    this.group.position.x = PLAYER_X + wobbleX;

    /* headlight beam + aura breathe with boost */
    const boost = p.boosting ? 1 : 0;
    this.headlight.rotation.z = Math.PI / 2 + Math.sin(elapsed * 2.1) * 0.018;
    this.headlightMat.uniforms.uPower.value = boost + Math.sin(elapsed * 3.2) * 0.06;
    this.headlight.scale.set(1, 1 + boost * 0.3, 1 + boost * 0.1);
    this.aura.intensity = 0.4 + boost * 0.35 + Math.sin(elapsed * 4.2) * 0.04;

    /* dead pose visibility */
    this.group.visible = true;
    void grounded;
  }

  private placeLeg(leg: THREE.Mesh, hip: THREE.Vector3, x: number, y: number, z: number): void {
    const dx = x - hip.x;
    const dy = y - hip.y;
    const dz = z - hip.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    leg.position.set((hip.x + x) / 2, (hip.y + y) / 2, (hip.z + z) / 2);
    leg.scale.set(1, len, 1);
    this.tmpLeg.set(dx, dy, dz).normalize();
    leg.quaternion.setFromUnitVectors(UP, this.tmpLeg);
  }

  dispose(): void {
    this.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
    this.aura.dispose();
    this.glowTex.dispose();
    this.group.removeFromParent();
  }
}
