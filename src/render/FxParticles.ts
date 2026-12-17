import * as THREE from 'three';

export interface BurstOptions {
  /** Base radial speed in world units/s. */
  speed?: number;
  /** Random extra speed as a fraction of base. */
  speedVar?: number;
  /** Particle life in seconds. */
  life?: number;
  /** Life variation as a fraction. */
  lifeVar?: number;
  /** World-space diameter at birth. */
  size?: number;
  /** World-space diameter at death. */
  sizeEnd?: number;
  gravity?: number;
  /** Emit direction in radians (defaults to all directions). */
  angle?: number;
  /** Angular spread in radians around angle (default 2π). */
  spread?: number;
  /** Initial velocity added to every particle. */
  vx?: number;
  vy?: number;
  drag?: number;
  /** 0..1 alpha multiplier. */
  alpha?: number;
  /** Initial z position. */
  z?: number;
}

const TAU = Math.PI * 2;
const MAX_PARTICLES = 720;

/**
 * A single pooled additive THREE.Points system for sparks, stardust, exhaust
 * and explosion debris. Zero allocations in update(); emit uses preallocated arrays.
 */
export class FxParticles {
  readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly sizes = new Float32Array(MAX_PARTICLES);
  private readonly alphas = new Float32Array(MAX_PARTICLES);
  private readonly vx = new Float32Array(MAX_PARTICLES);
  private readonly vy = new Float32Array(MAX_PARTICLES);
  private readonly vz = new Float32Array(MAX_PARTICLES);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly maxLife = new Float32Array(MAX_PARTICLES);
  private readonly size0 = new Float32Array(MAX_PARTICLES);
  private readonly size1 = new Float32Array(MAX_PARTICLES);
  private readonly alpha0 = new Float32Array(MAX_PARTICLES);
  private readonly gravity = new Float32Array(MAX_PARTICLES);
  private readonly drag = new Float32Array(MAX_PARTICLES);
  private cursor = 0;
  private liveCount = 0;
  private colorsDirty = true;
  private readonly tmpColor = new THREE.Color();

  constructor() {
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setDrawRange(0, MAX_PARTICLES);

    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 900 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = max(1.0, aSize * uScale / max(1.0, -mv.z));
          vColor = aColor;
          vAlpha = aAlpha;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          if (d > 0.5) discard;
          float core = smoothstep(0.5, 0.04, d);
          float hot = smoothstep(0.22, 0.0, d);
          vec3 col = vColor * (1.35 + hot * 1.6) + vec3(1.0) * hot * 0.35;
          gl_FragColor = vec4(col, core * vAlpha);
        }
      `,
    });
    // ShaderMaterial outputs are multiplied by vColor and vAlpha; keep blending additive & HDR-ish.
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.name = 'fx-particles';
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    this.points.visible = false;
  }

  /** Number of particles still alive (used by debug stats and perf tests). */
  get activeCount(): number {
    return this.liveCount;
  }

  resize(heightCss: number, dpr: number): void {
    // Converts a world-space diameter to pixel size for a 40° vertical FOV camera.
    this.material.uniforms.uScale.value = (heightCss * dpr * 0.5) / Math.tan((40 * Math.PI) / 360);
  }

  /**
   * Emit a burst of particles. `color` is any CSS/hex value accepted by THREE.Color.
   * Colors may also be passed as a pre-linearized [r,g,b] triple.
   */
  burst(
    x: number,
    y: number,
    color: THREE.ColorRepresentation | [number, number, number],
    count: number,
    opts: BurstOptions = {},
  ): void {
    const speed = opts.speed ?? 5;
    const speedVar = opts.speedVar ?? 0.55;
    const lifeBase = opts.life ?? 0.55;
    const lifeVar = opts.lifeVar ?? 0.45;
    const size = opts.size ?? 0.16;
    const sizeEnd = opts.sizeEnd ?? 0.02;
    const gravity = opts.gravity ?? -5;
    const drag = opts.drag ?? 1.7;
    const alpha0 = opts.alpha ?? 1;
    const spread = opts.spread ?? TAU;
    const hasAngle = opts.angle !== undefined;
    const baseAngle = opts.angle ?? 0;
    const z0 = opts.z ?? 0.45;

    let r: number;
    let g: number;
    let b: number;
    if (Array.isArray(color)) {
      [r, g, b] = color;
    } else {
      this.tmpColor.set(color);
      r = this.tmpColor.r;
      g = this.tmpColor.g;
      b = this.tmpColor.b;
    }
    const n = Math.min(Math.max(0, count | 0), MAX_PARTICLES);
    for (let k = 0; k < n; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      if (this.life[i] <= 0) this.liveCount++;
      const angle = hasAngle ? baseAngle + (Math.random() - 0.5) * spread : Math.random() * TAU;
      const sp = speed * (1 - speedVar + Math.random() * speedVar * 2) * (0.55 + Math.random() * 0.65);
      const i3 = i * 3;
      this.positions[i3] = x + (Math.random() - 0.5) * 0.14;
      this.positions[i3 + 1] = y + (Math.random() - 0.5) * 0.14;
      this.positions[i3 + 2] = z0 + (Math.random() - 0.5) * 0.18;
      this.vx[i] = Math.cos(angle) * sp + (opts.vx ?? 0);
      this.vy[i] = Math.sin(angle) * sp + (opts.vy ?? 0);
      this.vz[i] = (Math.random() - 0.5) * 0.7;
      const lf = Math.max(0.05, lifeBase * (1 - lifeVar + Math.random() * lifeVar * 2));
      this.life[i] = lf;
      this.maxLife[i] = lf;
      this.size0[i] = size * (0.65 + Math.random() * 0.75);
      this.size1[i] = sizeEnd;
      this.alpha0[i] = alpha0 * (0.65 + Math.random() * 0.35);
      this.gravity[i] = gravity;
      this.drag[i] = drag;
      const tint = 0.78 + Math.random() * 0.55;
      this.colors[i3] = r * tint;
      this.colors[i3 + 1] = g * tint;
      this.colors[i3 + 2] = b * tint;
      this.sizes[i] = this.size0[i];
      this.alphas[i] = this.alpha0[i];
    }
    if (n > 0) {
      this.colorsDirty = true;
      this.points.visible = this.liveCount > 0;
      const attrs = this.geometry.attributes;
      (attrs.position as THREE.BufferAttribute).needsUpdate = true;
      (attrs.aColor as THREE.BufferAttribute).needsUpdate = true;
      (attrs.aSize as THREE.BufferAttribute).needsUpdate = true;
      (attrs.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      this.colorsDirty = false;
    }
  }

  update(dt: number): void {
    if (dt <= 0 || this.liveCount <= 0) {
      if (this.liveCount <= 0) this.points.visible = false;
      return;
    }
    const step = Math.min(dt, 0.05);
    const pos = this.positions;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const l = this.life[i];
      if (l <= 0) continue;
      const nl = l - step;
      if (nl <= 0) {
        this.life[i] = 0;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        this.liveCount--;
        continue;
      }
      // Half-step integration keeps fast sparkles from stuttering at low frame rates.
      const damp = Math.max(0, 1 - this.drag[i] * step);
      this.vx[i] *= damp;
      this.vy[i] = this.vy[i] * damp + this.gravity[i] * step;
      this.vz[i] *= damp;
      const i3 = i * 3;
      pos[i3] += this.vx[i] * step;
      pos[i3 + 1] += this.vy[i] * step;
      pos[i3 + 2] += this.vz[i] * step;
      this.life[i] = nl;
      const t = nl / this.maxLife[i]; // 1 → 0
      // Quick rise, slow graceful fade.
      const fade = t > 0.82 ? (1 - t) / 0.18 : t / 0.82;
      this.alphas[i] = this.alpha0[i] * Math.max(0, Math.min(1, fade));
      this.sizes[i] = this.size1[i] + (this.size0[i] - this.size1[i]) * Math.pow(t, 0.65);
    }
    const attrs = this.geometry.attributes;
    (attrs.position as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aSize as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    if (this.colorsDirty) {
      (attrs.aColor as THREE.BufferAttribute).needsUpdate = true;
      this.colorsDirty = false;
    }
    this.points.visible = this.liveCount > 0;
  }

  clear(): void {
    this.life.fill(0);
    this.alphas.fill(0);
    this.sizes.fill(0);
    this.liveCount = 0;
    this.cursor = 0;
    this.colorsDirty = true;
    this.points.visible = false;
    const attrs = this.geometry.attributes;
    (attrs.position as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aColor as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aSize as THREE.BufferAttribute).needsUpdate = true;
    (attrs.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.points.removeFromParent();
  }
}
