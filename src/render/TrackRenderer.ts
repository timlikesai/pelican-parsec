import * as THREE from 'three';
import { hexToNumber, type SectorPalette } from '../game/palettes';

const TRACK_LENGTH = 92;
const TRACK_HALF = TRACK_LENGTH / 2;
const PYLON_SPACING = 7.4;
const PYLON_COUNT = 13;

/**
 * The luminous starlight causeway the bike rides on: a custom-shader ribbon
 * with flowing energy rails, a soft abyss halo underneath, and floating
 * side beacons that stream past to sell speed.
 */
export class TrackRenderer {
  readonly group = new THREE.Group();
  private readonly ribbonMat: THREE.ShaderMaterial;
  private readonly haloMat: THREE.ShaderMaterial;
  private readonly railMat: THREE.MeshBasicMaterial;
  private readonly pylonAccent: THREE.MeshBasicMaterial;
  private readonly pylonGold: THREE.MeshBasicMaterial;
  private readonly pylons: THREE.InstancedMesh[] = [];
  private readonly pylonX = new Float32Array(PYLON_COUNT);
  private readonly pylonDummy = new THREE.Object3D();
  private readonly curTrack = new THREE.Color();
  private readonly curGlow = new THREE.Color();
  private readonly curAccent = new THREE.Color();
  private readonly curAccent2 = new THREE.Color();
  private readonly curGold = new THREE.Color();
  private readonly tgtTrack = new THREE.Color();
  private readonly tgtGlow = new THREE.Color();
  private readonly tgtAccent = new THREE.Color();
  private readonly tgtAccent2 = new THREE.Color();
  private readonly tgtGold = new THREE.Color();
  private readonly white = new THREE.Color(1, 1, 1);
  private scroll = 0;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];

  constructor(palette: SectorPalette) {
    this.group.name = 'starlight-track';

    /* ---------------- abyss halo ---------------- */
    this.haloMat = new THREE.ShaderMaterial({
      uniforms: {
        uGlow: { value: this.curGlow },
        uAccent: { value: this.curAccent },
        uAccent2: { value: this.curAccent2 },
        uScroll: { value: 0 },
        uTime: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec3 vWorld;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: `
        uniform vec3 uGlow;
        uniform vec3 uAccent;
        uniform vec3 uAccent2;
        uniform float uScroll;
        uniform float uTime;
        varying vec3 vWorld;
        varying vec2 vUv;
        void main() {
          float az = abs(vWorld.z);
          float s = vWorld.x + uScroll;
          float fall = exp(-az * az / 11.0);
          float wave = 0.55 + 0.45 * sin(s * 0.22 + az * 0.9 - uTime * 0.8);
          vec3 col = mix(uGlow, mix(uAccent, uAccent2, 0.5 + 0.5 * sin(s * 0.1 + az)), wave);
          float lane = 0.5 + 0.5 * sin(s * 0.05 + uTime * 0.35);
          float a = fall * (0.1 + 0.06 * lane) * (0.72 + 0.28 * smoothstep(1.0, 5.0, az));
          gl_FragColor = vec4(col * (0.55 + wave * 0.5), a);
        }
      `,
    });
    const haloPlane = new THREE.Mesh(new THREE.PlaneGeometry(TRACK_LENGTH, 17, 1, 1), this.haloMat);
    haloPlane.rotation.x = -Math.PI / 2;
    haloPlane.position.set(1, -0.32, 0);
    haloPlane.renderOrder = -4;
    this.group.add(haloPlane);
    this.geos.push(haloPlane.geometry);
    this.mats.push(this.haloMat);

    /* ---------------- main ribbon ---------------- */
    this.ribbonMat = new THREE.ShaderMaterial({
      uniforms: {
        uScroll: { value: 0 },
        uTime: { value: 0 },
        uBoost: { value: 0 },
        uTrack: { value: this.curTrack },
        uGlow: { value: this.curGlow },
        uAccent: { value: this.curAccent },
        uAccent2: { value: this.curAccent2 },
        uGold: { value: this.curGold },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: `
        uniform float uScroll;
        uniform float uTime;
        uniform float uBoost;
        uniform vec3 uTrack;
        uniform vec3 uGlow;
        uniform vec3 uAccent;
        uniform vec3 uAccent2;
        uniform vec3 uGold;
        varying vec3 vWorld;

        float dash(float x, float duty) {
          float f = fract(x);
          return smoothstep(0.0, 0.08, f) * (1.0 - smoothstep(duty, duty + 0.08, f));
        }

        void main() {
          float s = vWorld.x + uScroll;
          float az = abs(vWorld.z);
          float edge = smoothstep(3.42, 2.78, az);

          // Deep, glossy causeway deck.
          vec3 col = uTrack * (0.72 + 0.5 * smoothstep(2.6, 0.0, az));
          float sheen = smoothstep(0.3, 0.95, 0.5 + 0.5 * sin(s * 0.085 + sin(s * 0.031) * 1.8 + az * 0.7));
          col += mix(uGlow, uAccent2, 0.35) * sheen * 0.055;

          // Soft cross glow at sector-ish intervals.
          float band = exp(-pow((fract(s * 0.034 + 0.12) - 0.5) / 0.055, 2.0));
          col += uGlow * band * smoothstep(2.7, 0.3, az) * 0.055;

          // Dashed inner lane markers at z = ±1.32.
          float lane = exp(-pow((az - 1.32) / 0.05, 2.0));
          float laneDash = dash(s * 0.072 + az * 0.13, 0.46);
          col += mix(uGlow, uAccent2, 0.4 + 0.3 * sin(s * 0.02)) * lane * laneDash * 0.44;

          // Dotted star-line down the middle of the lane.
          float centerLine = exp(-pow(az / 0.045, 2.0));
          float centerDash = dash(s * 0.105, 0.32);
          col += uGlow * centerLine * centerDash * 0.28;

          // Outer energy rails (two-scale glow: soft halo + hot core).
          float railDist = az - 2.72;
          float rail = exp(-pow(railDist / 0.085, 2.0));
          float railHi = exp(-pow(railDist / 0.024, 2.0));
          float railHalo = exp(-pow(railDist / 0.36, 2.0));
          col += uGlow * railHalo * 0.09;
          col += mix(uGlow, uAccent, 0.35) * rail * 0.82;
          col += mix(uGlow, vec3(1.0, 0.98, 0.95), 0.42) * railHi * 0.95;

          // Traveling chevron pulses that lean inward across the deck.
          float pulseWave = 0.5 + 0.5 * sin((s * 0.31 + az * 1.45) * 3.0 - uTime * 2.6);
          float pulse = pow(pulseWave, 10.0);
          col += uAccent * pulse * smoothstep(2.6, 0.2, az) * 0.16 * (1.0 + uBoost * 1.5);
          col += uAccent2 * pulse * rail * 0.5 * (0.4 + uBoost);

          // Gold cross-ticks near the rails, like metre markers.
          float tickCoord = fract(s * 0.118);
          float tick = smoothstep(0.78, 0.86, tickCoord) * (1.0 - smoothstep(0.9, 0.97, tickCoord));
          col += uGold * tick * smoothstep(2.72, 2.1, az) * smoothstep(0.9, 2.0, az) * 0.32;

          // Boost heats the whole core slightly.
          col *= 1.0 + uBoost * 0.08;
          gl_FragColor = vec4(col, edge);
        }
      `,
    });
    const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(TRACK_LENGTH, 7.4, 1, 1), this.ribbonMat);
    ribbon.rotation.x = -Math.PI / 2;
    ribbon.position.set(1, -0.04, 0);
    ribbon.renderOrder = -2;
    this.group.add(ribbon);
    this.geos.push(ribbon.geometry);
    this.mats.push(this.ribbonMat);

    /* ---------------- bright side rails ---------------- */
    this.railMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const railGeo = new THREE.BoxGeometry(TRACK_LENGTH, 0.075, 0.085);
    const railL = new THREE.Mesh(railGeo, this.railMat);
    railL.position.set(1, 0.015, 2.72);
    const railR = railL.clone();
    railR.position.z = -2.72;
    this.group.add(railL, railR);
    this.geos.push(railGeo);
    this.mats.push(this.railMat);

    /* ---------------- side beacons ---------------- */
    this.pylonAccent = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.pylonGold = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.mats.push(this.pylonAccent, this.pylonGold);
    const poleGeo = new THREE.CylinderGeometry(0.032, 0.055, 0.62, 6);
    const orbGeo = new THREE.SphereGeometry(0.11, 10, 8);
    const crystalGeo = new THREE.OctahedronGeometry(0.17, 0);
    const stemGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.5, 5);
    this.geos.push(poleGeo, orbGeo, crystalGeo, stemGeo);

    // Instanced beacons: the same 104 parts as before, submitted as 5 draw calls.
    const makeInstances = (geo: THREE.BufferGeometry, mat: THREE.Material, count: number): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(geo, mat, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false; // they wrap across the entire wide ribbon
      this.group.add(mesh);
      return mesh;
    };
    this.pylons.push(
      makeInstances(poleGeo, this.pylonAccent, PYLON_COUNT * 2),
      makeInstances(stemGeo, this.pylonAccent, PYLON_COUNT * 2),
      makeInstances(orbGeo, this.pylonGold, PYLON_COUNT * 2),
      makeInstances(crystalGeo, this.pylonAccent, PYLON_COUNT),
      makeInstances(crystalGeo, this.pylonGold, PYLON_COUNT),
    );
    for (let i = 0; i < PYLON_COUNT; i++) {
      this.pylonX[i] = -TRACK_HALF + 4 + i * PYLON_SPACING;
    }
    this.writePylonMatrices(0);

    this.setPalette(palette, true);
  }

  setPalette(p: SectorPalette, immediate = false): void {
    this.tgtTrack.setHex(hexToNumber(p.track));
    this.tgtGlow.setHex(hexToNumber(p.trackGlow));
    this.tgtAccent.setHex(hexToNumber(p.accent));
    this.tgtAccent2.setHex(hexToNumber(p.accent2));
    this.tgtGold.setHex(hexToNumber(p.gold));
    if (immediate) {
      this.curTrack.copy(this.tgtTrack);
      this.curGlow.copy(this.tgtGlow);
      this.curAccent.copy(this.tgtAccent);
      this.curAccent2.copy(this.tgtAccent2);
      this.curGold.copy(this.tgtGold);
      this.applyColors();
    }
  }

  private applyColors(): void {
    this.railMat.color.copy(this.curGlow).lerp(this.white, 0.18);
    this.pylonAccent.color.copy(this.curGlow);
    this.pylonGold.color.copy(this.curGold);
  }

  /** Compose all beacon transforms into the five instanced part buffers. */
  private writePylonMatrices(elapsed: number): void {
    const d = this.pylonDummy;
    const poles = this.pylons[0];
    const stems = this.pylons[1];
    const orbs = this.pylons[2];
    const shardsAccent = this.pylons[3];
    const shardsGold = this.pylons[4];
    let pi = 0;
    let si = 0;
    let oi = 0;
    let ai = 0;
    let gi = 0;
    for (let i = 0; i < PYLON_COUNT; i++) {
      const x = this.pylonX[i];
      const bob = Math.sin(elapsed * 1.7 + x * 0.3) * 0.025;
      for (const side of [-1, 1]) {
        d.position.set(x, bob + 0.26, side * 3.12);
        d.rotation.set(0, 0, side * -0.08);
        d.scale.set(1, 1, 1);
        d.updateMatrix();
        poles.setMatrixAt(pi++, d.matrix);

        d.position.set(x, bob + 0.12, side * 2.9);
        d.rotation.set(side * 0.95, 0, 0);
        d.updateMatrix();
        stems.setMatrixAt(si++, d.matrix);

        d.position.set(x, bob + 0.68, side * 3.16);
        d.rotation.set(0, 0, 0);
        d.updateMatrix();
        orbs.setMatrixAt(oi++, d.matrix);

        d.position.set(x - 0.62, bob + 0.36, side * 3.85);
        d.rotation.set(0.4, 0.8, 0.25);
        d.scale.set(0.75, 1.5, 0.75);
        d.updateMatrix();
        if (side === -1) shardsAccent.setMatrixAt(ai++, d.matrix);
        else shardsGold.setMatrixAt(gi++, d.matrix);
      }
    }
    poles.instanceMatrix.needsUpdate = true;
    stems.instanceMatrix.needsUpdate = true;
    orbs.instanceMatrix.needsUpdate = true;
    shardsAccent.instanceMatrix.needsUpdate = true;
    shardsGold.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, elapsed: number, speed: number, boost: number): void {
    const step = Math.max(0, dt);
    this.scroll += speed * step;
    const k = 1 - Math.exp(-step * 2.4);
    this.curTrack.lerp(this.tgtTrack, k);
    this.curGlow.lerp(this.tgtGlow, k);
    this.curAccent.lerp(this.tgtAccent, k);
    this.curAccent2.lerp(this.tgtAccent2, k);
    this.curGold.lerp(this.tgtGold, k);
    this.applyColors();
    this.ribbonMat.uniforms.uScroll.value = this.scroll;
    this.ribbonMat.uniforms.uTime.value = elapsed;
    this.ribbonMat.uniforms.uBoost.value = boost;
    this.haloMat.uniforms.uScroll.value = this.scroll;
    this.haloMat.uniforms.uTime.value = elapsed;

    const shift = Math.min(4, speed * step);
    for (let i = 0; i < PYLON_COUNT; i++) {
      this.pylonX[i] -= shift;
      if (this.pylonX[i] < -TRACK_HALF - 2) this.pylonX[i] += PYLON_COUNT * PYLON_SPACING;
    }
    this.writePylonMatrices(elapsed);
  }

  dispose(): void {
    for (const mesh of this.pylons) mesh.dispose();
    this.pylons.length = 0;
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
    this.group.clear();
    this.group.removeFromParent();
  }
}
