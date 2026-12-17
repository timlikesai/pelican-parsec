/**
 * CosmosBackdrop — the infinite cosmic skybox for "Pelican Parsec".
 *
 * Layers (all behind gameplay at z <= -5, celestial bodies at z -35..-130):
 *   1. Inverted sky dome with gradient + animated fbm nebula, grain, vignette.
 *   2. Three parallax star layers (Points, shader-wrapped scroll, twinkle).
 *   3. Ringed gas giant, crystal crescent moon, far spiral galaxy, asteroids.
 *   4. Nebula wisps / aurora ribbons, a recycled comet, near dust motes.
 *
 * Everything is palette-driven: setPalette() eases the shared colour
 * instances toward the new sector over ~1.6s (immediate snaps).
 * No textures, no DOM, no lights — deterministic and renderer-agnostic.
 */
import * as THREE from 'three';
import { hexToRgb01 } from '../game/palettes';
import type { SectorPalette } from '../game/palettes';

export interface CosmosBackdropOptions {
  /** Calm the scene: cut drift/twinkle/comet speed by ~85-100%. */
  reducedMotion?: boolean;
  /** PRNG seed; same seed always produces the same sky. */
  seed?: number;
}

const FOV_DEG = 40;
const HALF_FOV_TAN = Math.tan((FOV_DEG * Math.PI) / 360);

const PALETTE_KEYS = [
  'skyTop',
  'skyBottom',
  'nebulaA',
  'nebulaB',
  'star',
  'accent',
  'accent2',
  'gold',
  'planetA',
  'planetB',
  'ring',
] as const;

type PaletteKey = (typeof PALETTE_KEYS)[number];

/** Deterministic PRNG (mulberry32). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Join GLSL lines without using template literals / backticks anywhere. */
function glsl(lines: string[]): string {
  return lines.join('\n');
}

const NOISE_GLSL = glsl([
  'float hash31(vec3 p) {',
  '  p = fract(p * 0.3183099 + 0.1);',
  '  p *= 17.0;',
  '  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));',
  '}',
  'float noise3(vec3 x) {',
  '  vec3 i = floor(x);',
  '  vec3 f = fract(x);',
  '  f = f * f * (3.0 - 2.0 * f);',
  '  return mix(',
  '    mix(mix(hash31(i + vec3(0.0, 0.0, 0.0)), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),',
  '        mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),',
  '    mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),',
  '        mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),',
  '  f.z);',
  '}',
  'float fbm(vec3 p) {',
  '  float v = 0.0;',
  '  float a = 0.5;',
  '  for (int i = 0; i < 4; i++) {',
  '    v += a * noise3(p);',
  '    p = p * 2.03 + vec3(11.3, 7.1, 3.7);',
  '    a *= 0.5;',
  '  }',
  '  return v;',
  '}',
]);

const WORLD_NORMAL_GLSL = glsl([
  'varying vec3 vN;',
  'varying vec3 vP;',
  'varying vec3 vViewDir;',
  'void main() {',
  '  vP = position;',
  '  vN = normalize(mat3(modelMatrix) * normal);',
  '  vec4 wp = modelMatrix * vec4(position, 1.0);',
  '  vViewDir = cameraPosition - wp.xyz;',
  '  gl_Position = projectionMatrix * viewMatrix * wp;',
  '}',
]);

const DOME_VERT = glsl([
  'varying vec3 vDir;',
  'void main() {',
  '  vDir = position;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '}',
]);

const DOME_FRAG = glsl([
  'uniform vec3 uSkyTop;',
  'uniform vec3 uSkyBottom;',
  'uniform vec3 uNebulaA;',
  'uniform vec3 uNebulaB;',
  'uniform vec3 uGlow;',
  'uniform float uTime;',
  'uniform float uBoost;',
  'uniform vec2 uResolution;',
  'varying vec3 vDir;',
  NOISE_GLSL,
  'void main() {',
  '  vec3 d = normalize(vDir);',
  '  float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);',
  '  vec3 col = mix(uSkyBottom, uSkyTop, smoothstep(0.05, 0.9, h));',
  '  float lowMask = smoothstep(0.10, 0.46, h);',
  '  vec3 q = d * 2.7 + vec3(uTime * 0.005, uTime * 0.0016, uTime * 0.003);',
  '  float warp = noise3(q * 1.4 + vec3(3.1));',
  '  float n1 = fbm(q + warp * 0.55);',
  '  float n2 = fbm(q * 2.1 - vec3(uTime * 0.004, 0.0, uTime * 0.002) + 7.7);',
  '  float clouds = smoothstep(0.46, 0.92, n1 * 0.62 + n2 * 0.5);',
  '  vec3 neb = mix(uNebulaA, uNebulaB, smoothstep(0.3, 0.75, n2 + warp * 0.2));',
  '  col += neb * clouds * 0.30 * lowMask * (0.85 + uBoost * 0.25);',
  '  float coreDir = max(dot(d, normalize(vec3(0.35, 0.5, -0.78))), 0.0);',
  '  col += uGlow * pow(coreDir, 7.0) * 0.12 * lowMask;',
  '  float horizon = exp(-abs(d.y + 0.03) * 8.0);',
  '  col += uGlow * horizon * 0.045;',
  '  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)) + fract(uTime) * 43.0) * 43758.5453);',
  '  col += (grain - 0.5) * 0.014;',
  '  vec2 sc = gl_FragCoord.xy / max(uResolution, vec2(1.0));',
  '  float rr = length(sc - 0.5) * 1.55;',
  '  col *= 1.0 - 0.38 * smoothstep(0.62, 1.15, rr);',
  '  gl_FragColor = vec4(col, 1.0);',
  '}',
]);

const STAR_VERT = glsl([
  'attribute float aSize;',
  'attribute float aPhase;',
  'attribute float aTint;',
  'uniform float uOffset;',
  'uniform float uWidth;',
  'uniform float uPointScale;',
  'uniform float uTime;',
  'uniform float uTwinkle;',
  'uniform float uBoost;',
  'varying float vGlow;',
  'varying float vTint;',
  'void main() {',
  '  vec3 p = position;',
  '  p.x = mod(p.x + uOffset, uWidth) - uWidth * 0.5;',
  '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
  '  float tw = 1.0 + uTwinkle * 0.45 * sin(uTime * (1.2 + fract(aPhase) * 2.2) + aPhase * 6.28318);',
  '  vGlow = tw * (1.0 + uBoost * 0.55);',
  '  vTint = aTint;',
  '  float sz = aSize * uPointScale / max(1.0, -mv.z) * (1.0 + uBoost * 0.3);',
  '  gl_PointSize = clamp(sz, 1.0, 64.0);',
  '  gl_Position = projectionMatrix * mv;',
  '}',
]);

const STAR_FRAG = glsl([
  'uniform vec3 uStarColor;',
  'uniform vec3 uTintA;',
  'uniform vec3 uTintB;',
  'varying float vGlow;',
  'varying float vTint;',
  'void main() {',
  '  vec2 c = gl_PointCoord - 0.5;',
  '  float d = length(c);',
  '  float disc = smoothstep(0.5, 0.06, d);',
  '  float core = smoothstep(0.26, 0.0, d);',
  '  vec3 col = uStarColor;',
  '  if (vTint > 1.5) { col = uTintB; }',
  '  else if (vTint > 0.5) { col = uTintA; }',
  '  float a = disc * (0.42 + 0.46 * core);',
  '  gl_FragColor = vec4(col * vGlow * (0.5 + core * 1.25), a);',
  '}',
]);

const PLANET_FRAG = glsl([
  'uniform vec3 uColorA;',
  'uniform vec3 uColorB;',
  'uniform vec3 uRim;',
  'uniform vec3 uLightDir;',
  'uniform float uTime;',
  'varying vec3 vN;',
  'varying vec3 vP;',
  'varying vec3 vViewDir;',
  NOISE_GLSL,
  'void main() {',
  '  vec3 n = normalize(vN);',
  '  float t = uTime * 0.02;',
  '  float warp = fbm(vP * 0.14 + vec3(t * 0.6, 0.0, 0.0));',
  '  float bands = sin(vP.y * 0.5 + warp * 3.4 + t * 0.4);',
  '  float bandMask = smoothstep(-0.45, 0.65, bands);',
  '  vec3 col = mix(uColorB, uColorA, bandMask);',
  '  float spot = smoothstep(0.6, 0.78, fbm(vP * 0.27 + 9.1));',
  '  col = mix(col, uColorA * 1.3 + vec3(0.06), spot * 0.55);',
  '  float diff = clamp(dot(n, uLightDir) * 0.5 + 0.5, 0.0, 1.0);',
  '  col *= 0.32 + 0.8 * diff * diff;',
  '  vec3 v = normalize(vViewDir);',
  '  float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.6);',
  '  col += uRim * fres * 0.6;',
  '  gl_FragColor = vec4(col, 1.0);',
  '}',
]);

const RING_VERT = glsl([
  'varying vec2 vLocal;',
  'void main() {',
  '  vLocal = position.xy;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '}',
]);

const RING_FRAG = glsl([
  'uniform vec3 uRingColor;',
  'uniform float uOpacity;',
  'varying vec2 vLocal;',
  'void main() {',
  '  float r = length(vLocal);',
  '  float t = clamp((r - 20.0) / 13.0, 0.0, 1.0);',
  '  float band = 0.5 + 0.5 * sin(t * 44.0 + sin(t * 9.0) * 2.4);',
  '  float gap = smoothstep(0.4, 0.45, t) * (1.0 - smoothstep(0.5, 0.55, t));',
  '  float edge = smoothstep(0.0, 0.07, t) * (1.0 - smoothstep(0.92, 1.0, t));',
  '  float a = edge * (0.22 + 0.78 * band) * (1.0 - gap * 0.88) * uOpacity;',
  '  vec3 col = uRingColor * (0.65 + 0.7 * band);',
  '  gl_FragColor = vec4(col, a);',
  '}',
]);

const MOON_FRAG = glsl([
  'uniform vec3 uColorA;',
  'uniform vec3 uColorB;',
  'uniform vec3 uAccent;',
  'uniform vec3 uLightDir;',
  'varying vec3 vN;',
  'varying vec3 vP;',
  'varying vec3 vViewDir;',
  NOISE_GLSL,
  'void main() {',
  '  vec3 n = normalize(vN);',
  '  float d1 = dot(n, uLightDir);',
  '  float lit = smoothstep(-0.2, 0.6, d1);',
  '  vec3 col = mix(uColorB * 0.22, uColorA * 0.62, lit);',
  '  float spark = pow(max(fbm(vP * 1.4 + 13.7), 0.0), 3.0) * lit;',
  '  col += uAccent * spark * 0.3;',
  '  float rim = pow(1.0 - abs(d1), 3.0);',
  '  col += uAccent * rim * 0.3;',
  '  col += uColorA * smoothstep(0.72, 1.0, d1) * 0.18;',
  '  gl_FragColor = vec4(col, 1.0);',
  '}',
]);

const UV_VERT = glsl([
  'varying vec2 vUv;',
  'void main() {',
  '  vUv = uv;',
  '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
  '}',
]);

const GALAXY_FRAG = glsl([
  'uniform vec3 uCore;',
  'uniform vec3 uArm;',
  'uniform float uTime;',
  'uniform float uBoost;',
  'varying vec2 vUv;',
  'void main() {',
  '  vec2 p = vUv * 2.0 - 1.0;',
  '  float r = length(p);',
  '  float ang = atan(p.y, p.x);',
  '  float swirl = ang + r * 4.5 - uTime * 0.03;',
  '  float arms = 0.5 + 0.5 * sin(swirl * 2.0);',
  '  arms = pow(arms, 2.2);',
  '  float disk = smoothstep(1.0, 0.15, r) * smoothstep(0.0, 0.18, r);',
  '  float core = exp(-r * r * 14.0);',
  '  vec3 col = uArm * arms * disk * 0.34 + uCore * (core * 0.42 + disk * 0.045);',
  '  col *= 1.0 + uBoost * 0.35;',
  '  float a = clamp(arms * disk * 0.42 + core * 0.55 + disk * 0.08, 0.0, 1.0);',
  '  gl_FragColor = vec4(col, a * 0.78);',
  '}',
]);

const WISP_FRAG = glsl([
  'uniform vec3 uColA;',
  'uniform vec3 uColB;',
  'uniform float uTime;',
  'uniform float uDrift;',
  'uniform float uOpacity;',
  'varying vec2 vUv;',
  NOISE_GLSL,
  'void main() {',
  '  vec2 q = vec2(vUv.x * 3.2 + uDrift * 0.02, vUv.y * 1.7);',
  '  float n = fbm(vec3(q, uTime * 0.03 + 2.0));',
  '  float band = smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.62, 1.0, vUv.y));',
  '  float ribbon = smoothstep(0.42, 0.85, n) * band;',
  '  vec3 col = mix(uColA, uColB, clamp(vUv.x + 0.25 * sin(uTime * 0.04 + vUv.y * 3.0), 0.0, 1.0));',
  '  gl_FragColor = vec4(col, ribbon * uOpacity);',
  '}',
]);

const COMET_FRAG = glsl([
  'uniform vec3 uHeadColor;',
  'uniform vec3 uTailColor;',
  'uniform float uLife;',
  'varying vec2 vUv;',
  'void main() {',
  '  vec2 p = vUv;',
  '  float taper = mix(0.16, 0.015, p.x);',
  '  float body = smoothstep(taper, taper * 0.15, abs(p.y - 0.5));',
  '  float tail = body * pow(max(1.0 - p.x, 0.0), 1.7);',
  '  vec2 hp = vec2((p.x - 0.03) * 5.0, (p.y - 0.5) * 11.0);',
  '  float head = exp(-dot(hp, hp) * 2.2);',
  '  float envelope = uLife * (1.0 - uLife) * 4.0;',
  '  vec3 col = uTailColor * tail * 1.1 + uHeadColor * head * 2.2;',
  '  float a = clamp(tail + head, 0.0, 1.0) * envelope;',
  '  gl_FragColor = vec4(col, a);',
  '}',
]);

const ASTEROID_FRAG = glsl([
  'uniform vec3 uRimColor;',
  'uniform float uIntensity;',
  'varying vec3 vN;',
  'varying vec3 vP;',
  'varying vec3 vViewDir;',
  'void main() {',
  '  vec3 n = normalize(vN);',
  '  vec3 v = normalize(vViewDir);',
  '  float fres = pow(1.0 - abs(dot(n, v)), 2.2);',
  '  vec3 col = vec3(0.012, 0.014, 0.03) + uRimColor * fres * uIntensity;',
  '  gl_FragColor = vec4(col, 1.0);',
  '}',
]);

interface StarLayerSpec {
  count: number;
  width: number;
  xHalf: number;
  zMin: number;
  zMax: number;
  sizeMin: number;
  sizeMax: number;
  factor: number;
  amber: number;
  cyan: number;
}

const STAR_LAYERS: readonly StarLayerSpec[] = [
  { count: 1000, width: 280, xHalf: 140, zMin: -130, zMax: -80, sizeMin: 0.1, sizeMax: 0.34, factor: 0.1, amber: 0.07, cyan: 0.06 },
  { count: 780, width: 240, xHalf: 120, zMin: -80, zMax: -34, sizeMin: 0.14, sizeMax: 0.46, factor: 0.26, amber: 0.09, cyan: 0.08 },
  { count: 550, width: 200, xHalf: 100, zMin: -34, zMax: -9, sizeMin: 0.2, sizeMax: 0.62, factor: 0.5, amber: 0.1, cyan: 0.09 },
];

const DUST_COUNT = 170;
const ASTEROID_COUNT = 6;

interface StarLayer {
  points: THREE.Points;
  material: THREE.ShaderMaterial;
  spec: StarLayerSpec;
  offset: number;
}

interface WispEntry {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  baseX: number;
  baseY: number;
  portraitX: number;
  portraitY: number;
}

export class CosmosBackdrop {
  readonly group: THREE.Group;
  /**
   * Uniform budget hint for star/dust density (0.3..1), set by the renderer's
   * adaptive quality governor. Alters only draw ranges, never RNG state.
   */
  qualityScale = 1;

  private readonly reducedMotion: boolean;
  private readonly rand: () => number;
  private readonly curColors: Record<PaletteKey, THREE.Color>;
  private readonly tgtColors: Record<PaletteKey, THREE.Color>;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly timedMaterials: THREE.ShaderMaterial[] = [];
  private readonly pointMaterials: THREE.ShaderMaterial[] = [];
  private readonly boostMaterials: THREE.ShaderMaterial[] = [];

  private domeMaterial: THREE.ShaderMaterial | null = null;
  private starLayers: StarLayer[] = [];
  private dustLayer: StarLayer | null = null;

  private giantGroup: THREE.Group | null = null;
  private giantMesh: THREE.Mesh | null = null;
  private giantMaterial: THREE.ShaderMaterial | null = null;
  private readonly giantBase = new THREE.Vector3();
  private giantDriftPhase = 0;

  private moonMesh: THREE.Mesh | null = null;
  private moonMaterial: THREE.ShaderMaterial | null = null;
  private readonly moonBase = new THREE.Vector3();

  private galaxyMesh: THREE.Mesh | null = null;
  private galaxyMaterial: THREE.ShaderMaterial | null = null;
  private readonly galaxyBase = new THREE.Vector3();

  private asteroidMeshes: THREE.Mesh[] = [];
  private asteroidMaterial: THREE.ShaderMaterial | null = null;
  private readonly asteroidBaseY: number[] = [];
  private readonly asteroidFactors: number[] = [];
  private readonly asteroidSpins: number[] = [];
  private asteroidLimit = 85;
  private asteroidPortraitLift = 0;

  private wispEntries: WispEntry[] = [];
  private wispDrift = 0;

  private cometMesh: THREE.Mesh | null = null;
  private cometMaterial: THREE.ShaderMaterial | null = null;
  private cometActive = false;
  private cometTimer = 3.5;
  private cometX = 0;
  private cometY = 0;
  private cometZ = 0;
  private cometVX = 0;
  private cometVY = 0;
  private cometLife = 0;
  private cometMax = 9;

  private flowTime = 0;
  private aspect = 16 / 9;
  private disposed = false;

  constructor(palette: SectorPalette, options: CosmosBackdropOptions = {}) {
    this.reducedMotion = options.reducedMotion === true;
    const seedInput = typeof options.seed === 'number' && Number.isFinite(options.seed) ? options.seed : 0;
    this.rand = mulberry32((Math.imul(seedInput | 0, 2654435761) ^ 0x9e3779b9) >>> 0);

    this.group = new THREE.Group();
    this.group.name = 'cosmos-backdrop';

    this.curColors = {} as Record<PaletteKey, THREE.Color>;
    this.tgtColors = {} as Record<PaletteKey, THREE.Color>;
    for (const key of PALETTE_KEYS) {
      this.curColors[key] = new THREE.Color(1, 1, 1);
      this.tgtColors[key] = new THREE.Color(1, 1, 1);
    }

    this.buildDome();
    this.buildStars();
    this.buildDust();
    this.buildGasGiant();
    this.buildMoon();
    this.buildGalaxy();
    this.buildAsteroids();
    this.buildWisps();
    this.buildComet();

    this.layout(this.aspect);
    this.setPalette(palette, true);
  }

  private trackGeometry<T extends THREE.BufferGeometry>(geometry: T): T {
    this.geometries.push(geometry);
    return geometry;
  }

  private trackMaterial<T extends THREE.Material>(material: T): T {
    this.materials.push(material);
    return material;
  }

  private buildDome(): void {
    const geometry = this.trackGeometry(new THREE.SphereGeometry(260, 64, 40));
    const material = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: DOME_VERT,
        fragmentShader: DOME_FRAG,
        uniforms: {
          uSkyTop: { value: this.curColors.skyTop },
          uSkyBottom: { value: this.curColors.skyBottom },
          uNebulaA: { value: this.curColors.nebulaA },
          uNebulaB: { value: this.curColors.nebulaB },
          uGlow: { value: this.curColors.accent },
          uTime: { value: 0 },
          uBoost: { value: 0 },
          uResolution: { value: new THREE.Vector2(1280, 720) },
        },
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );
    this.domeMaterial = material;
    this.timedMaterials.push(material);
    this.boostMaterials.push(material);
    const dome = new THREE.Mesh(geometry, material);
    dome.position.set(0, 10, -40);
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.group.add(dome);
  }

  private makeStarGeometry(spec: {
    count: number;
    xHalf: number;
    zMin: number;
    zMax: number;
    sizeMin: number;
    sizeMax: number;
    amber: number;
    cyan: number;
  }): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(spec.count * 3);
    const sizes = new Float32Array(spec.count);
    const phases = new Float32Array(spec.count);
    const tints = new Float32Array(spec.count);
    const rand = this.rand;
    for (let i = 0; i < spec.count; i++) {
      positions[i * 3] = (rand() * 2 - 1) * spec.xHalf;
      positions[i * 3 + 1] = -25 + rand() * 70;
      positions[i * 3 + 2] = spec.zMin + rand() * (spec.zMax - spec.zMin);
      const sizeRoll = rand();
      sizes[i] = spec.sizeMin + (spec.sizeMax - spec.sizeMin) * sizeRoll * sizeRoll;
      phases[i] = rand() * 100;
      const tintRoll = rand();
      tints[i] = tintRoll < spec.cyan ? 2 : tintRoll < spec.cyan + spec.amber ? 1 : 0;
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aTint', new THREE.BufferAttribute(tints, 1));
    return this.trackGeometry(geometry);
  }

  private makeStarMaterial(): THREE.ShaderMaterial {
    const material = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: STAR_VERT,
        fragmentShader: STAR_FRAG,
        uniforms: {
          uOffset: { value: 0 },
          uWidth: { value: 1 },
          uPointScale: { value: 1000 },
          uTime: { value: 0 },
          uTwinkle: { value: this.reducedMotion ? 0.15 : 1 },
          uBoost: { value: 0 },
          uStarColor: { value: this.curColors.star },
          uTintA: { value: this.curColors.gold },
          uTintB: { value: this.curColors.accent },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    this.timedMaterials.push(material);
    this.pointMaterials.push(material);
    this.boostMaterials.push(material);
    return material;
  }

  private buildStars(): void {
    for (const spec of STAR_LAYERS) {
      const geometry = this.makeStarGeometry(spec);
      const material = this.makeStarMaterial();
      material.uniforms.uWidth.value = spec.width;
      const points = new THREE.Points(geometry, material);
      points.frustumCulled = false;
      this.group.add(points);
      this.starLayers.push({ points, material, spec, offset: 0 });
    }
  }

  private buildDust(): void {
    const spec = {
      count: DUST_COUNT,
      width: 90,
      xHalf: 45,
      zMin: -14,
      zMax: -5,
      sizeMin: 0.02,
      sizeMax: 0.07,
      factor: 0.85,
      amber: 0.12,
      cyan: 0.1,
    };
    const geometry = this.makeStarGeometry(spec);
    const material = this.makeStarMaterial();
    material.uniforms.uWidth.value = spec.width;
    material.uniforms.uTwinkle.value = this.reducedMotion ? 0.06 : 0.4;
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.group.add(points);
    this.dustLayer = { points, material, spec, offset: 0 };
  }

  private buildGasGiant(): void {
    const group = new THREE.Group();
    const bodyGeometry = this.trackGeometry(new THREE.SphereGeometry(16, 48, 32));
    const bodyMaterial = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: WORLD_NORMAL_GLSL,
        fragmentShader: PLANET_FRAG,
        uniforms: {
          uColorA: { value: this.curColors.planetA },
          uColorB: { value: this.curColors.planetB },
          uRim: { value: this.curColors.accent },
          uLightDir: { value: new THREE.Vector3(-0.55, 0.42, 0.72).normalize() },
          uTime: { value: 0 },
        },
        fog: false,
      }),
    );
    this.timedMaterials.push(bodyMaterial);
    const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
    group.add(body);

    const ringGeometry = this.trackGeometry(new THREE.RingGeometry(20, 33, 128, 1));
    const ringMaterial = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: {
          uRingColor: { value: this.curColors.ring },
          uOpacity: { value: 0.9 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.rotation.set(-1.25, 0.12, 0.35);
    ring.renderOrder = 2;
    group.add(ring);

    this.giantGroup = group;
    this.giantMesh = body;
    this.giantMaterial = bodyMaterial;
    this.group.add(group);
  }

  private buildMoon(): void {
    const geometry = this.trackGeometry(new THREE.SphereGeometry(3.6, 32, 24));
    const material = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: WORLD_NORMAL_GLSL,
        fragmentShader: MOON_FRAG,
        uniforms: {
          uColorA: { value: this.curColors.accent },
          uColorB: { value: this.curColors.planetB },
          uAccent: { value: this.curColors.accent2 },
          uLightDir: { value: new THREE.Vector3(0.62, 0.3, 0.72).normalize() },
        },
        fog: false,
      }),
    );
    const mesh = new THREE.Mesh(geometry, material);
    this.moonMesh = mesh;
    this.moonMaterial = material;
    this.group.add(mesh);
  }

  private buildGalaxy(): void {
    const geometry = this.trackGeometry(new THREE.PlaneGeometry(34, 34));
    const material = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: UV_VERT,
        fragmentShader: GALAXY_FRAG,
        uniforms: {
          uCore: { value: this.curColors.star },
          uArm: { value: this.curColors.accent },
          uTime: { value: 0 },
          uBoost: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
    );
    this.timedMaterials.push(material);
    this.boostMaterials.push(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.set(-0.35, 0.2, 0.4);
    this.galaxyMesh = mesh;
    this.galaxyMaterial = material;
    this.group.add(mesh);
  }

  private buildAsteroids(): void {
    const geometry = this.trackGeometry(new THREE.IcosahedronGeometry(1, 0));
    const material = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: WORLD_NORMAL_GLSL,
        fragmentShader: ASTEROID_FRAG,
        uniforms: {
          uRimColor: { value: this.curColors.accent },
          uIntensity: { value: 0.55 },
        },
        fog: false,
      }),
    );
    this.asteroidMaterial = material;
    const rand = this.rand;
    for (let i = 0; i < ASTEROID_COUNT; i++) {
      const mesh = new THREE.Mesh(geometry, material);
      const scale = 0.7 + rand() * 1.1;
      mesh.scale.setScalar(scale);
      mesh.position.set((rand() * 2 - 1) * 85, 14 + rand() * 16, -60 - rand() * 45);
      mesh.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
      this.asteroidBaseY.push(mesh.position.y);
      this.asteroidFactors.push(0.12 + rand() * 0.1);
      this.asteroidSpins.push(0.05 + rand() * 0.15);
      this.asteroidMeshes.push(mesh);
      this.group.add(mesh);
    }
  }

  private buildWisps(): void {
    const geometry = this.trackGeometry(new THREE.PlaneGeometry(1, 1));
    const rand = this.rand;
    const specs = [
      { w: 86, h: 22, z: -58, opacity: 0.13 },
      { w: 108, h: 26, z: -78, opacity: 0.1 },
      { w: 76, h: 19, z: -98, opacity: 0.12 },
    ];
    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      const material = this.trackMaterial(
        new THREE.ShaderMaterial({
          vertexShader: UV_VERT,
          fragmentShader: WISP_FRAG,
          uniforms: {
            uColA: { value: this.curColors.nebulaA },
            uColB: { value: this.curColors.nebulaB },
            uTime: { value: 0 },
            uDrift: { value: 0 },
            uOpacity: { value: spec.opacity },
          },
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        }),
      );
      this.timedMaterials.push(material);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.set(spec.w, spec.h, 1);
      mesh.position.z = spec.z;
      mesh.rotation.z = (rand() - 0.5) * 0.24;
      this.wispEntries.push({
        mesh,
        material,
        baseX: -30 + i * 30 + (rand() - 0.5) * 14,
        baseY: 24 + i * 7 + (rand() - 0.5) * 6,
        portraitX: (rand() - 0.5) * 16,
        portraitY: 34 + i * 5,
      });
      this.group.add(mesh);
    }
  }

  private buildComet(): void {
    const geometry = this.trackGeometry(new THREE.PlaneGeometry(1, 1));
    geometry.translate(0.5, 0, 0);
    const material = this.trackMaterial(
      new THREE.ShaderMaterial({
        vertexShader: UV_VERT,
        fragmentShader: COMET_FRAG,
        uniforms: {
          uHeadColor: { value: this.curColors.star },
          uTailColor: { value: this.curColors.accent },
          uLife: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    const mesh = new THREE.Mesh(geometry, material);
    mesh.scale.set(18, 3.6, 1);
    mesh.visible = false;
    mesh.frustumCulled = false;
    this.cometMesh = mesh;
    this.cometMaterial = material;
    this.group.add(mesh);
  }

  setPalette(palette: SectorPalette, immediate = false): void {
    for (const key of PALETTE_KEYS) {
      const [r, g, b] = hexToRgb01(palette[key]);
      this.tgtColors[key].setRGB(r, g, b, THREE.SRGBColorSpace);
    }
    if (immediate) {
      for (const key of PALETTE_KEYS) {
        this.curColors[key].copy(this.tgtColors[key]);
      }
    }
  }

  /**
   * Advance the backdrop.
   * @param dt seconds since last frame (clamped internally).
   * @param elapsed total seconds (kept for API symmetry; animation uses an
   *   internal flow clock so reducedMotion can slow it independently).
   * @param scrollSpeed world units per second (~14-40).
   * @param boost 0..1 boost feel: brighter stars, stronger nebula/galaxy.
   */
  update(dt: number, elapsed: number, scrollSpeed: number, boost: number): void {
    if (this.disposed) return;
    const step = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), 0.1);
    const speed = Math.max(0, Number.isFinite(scrollSpeed) ? scrollSpeed : 0);
    const b = Math.min(Math.max(Number.isFinite(boost) ? boost : 0, 0), 1);
    const motion = this.reducedMotion ? 0.15 : 1;
    const scrollMotion = this.reducedMotion ? 0.25 : 1;
    void elapsed;

    // Palette easing: ~1.6s exponential approach to the target colours.
    const k = 1 - Math.exp(-step * 2.2);
    for (const key of PALETTE_KEYS) {
      this.curColors[key].lerp(this.tgtColors[key], k);
    }

    // Shared clocks and boost.
    this.flowTime += step * (this.reducedMotion ? 0.12 : 1);
    const t = this.flowTime;
    for (const material of this.timedMaterials) {
      material.uniforms.uTime.value = t;
    }
    for (const material of this.boostMaterials) {
      material.uniforms.uBoost.value = b;
    }

    // Star parallax scroll (GPU-side modulo wrap, offsets wrapped on CPU).
    const q = Math.min(1, Math.max(0.3, Number.isFinite(this.qualityScale) ? this.qualityScale : 1));
    for (const layer of this.starLayers) {
      const factor = layer.spec.factor * (1 + b * 0.5);
      layer.offset += step * speed * factor * scrollMotion;
      if (layer.offset >= layer.spec.width) layer.offset %= layer.spec.width;
      layer.material.uniforms.uOffset.value = layer.offset;
      const budget = Math.max(140, Math.floor(layer.spec.count * q));
      layer.points.geometry.setDrawRange(0, budget);
    }
    if (this.dustLayer) {
      this.dustLayer.offset += step * speed * this.dustLayer.spec.factor * scrollMotion;
      if (this.dustLayer.offset >= this.dustLayer.spec.width) {
        this.dustLayer.offset %= this.dustLayer.spec.width;
      }
      this.dustLayer.material.uniforms.uOffset.value = this.dustLayer.offset;
      this.dustLayer.points.geometry.setDrawRange(0, Math.max(50, Math.floor(DUST_COUNT * q)));
    }

    // Gas giant: slow bob + super-slow oscillating parallax drift.
    if (this.giantGroup) {
      this.giantDriftPhase += step * speed * 0.0035 * scrollMotion;
      const bob = Math.sin(t * 0.16) * 0.9 * motion;
      this.giantGroup.position.set(
        this.giantBase.x + Math.sin(this.giantDriftPhase) * 5,
        this.giantBase.y + bob,
        this.giantBase.z,
      );
      if (this.giantMesh) this.giantMesh.rotation.y += step * 0.006 * motion;
    }

    // Crystal moon: gentle bob and very slow spin.
    if (this.moonMesh) {
      this.moonMesh.position.set(
        this.moonBase.x,
        this.moonBase.y + Math.sin(t * 0.22 + 2.1) * 0.5 * motion,
        this.moonBase.z,
      );
      this.moonMesh.rotation.y += step * 0.01 * motion;
    }

    // Far galaxy: imperceptibly slow rotation.
    if (this.galaxyMesh) {
      this.galaxyMesh.rotation.z += step * 0.004 * motion;
    }

    // Nebula wisps drift with the world.
    this.wispDrift += step * speed * scrollMotion;
    for (const wisp of this.wispEntries) {
      wisp.material.uniforms.uDrift.value = this.wispDrift;
    }

    // Asteroid silhouettes: far parallax drift, wrap, tumble.
    const limit = this.asteroidLimit;
    const lift = this.asteroidPortraitLift;
    for (let i = 0; i < this.asteroidMeshes.length; i++) {
      const mesh = this.asteroidMeshes[i];
      let x = mesh.position.x - step * speed * this.asteroidFactors[i] * scrollMotion;
      if (x < -limit) x += limit * 2;
      mesh.position.x = x;
      mesh.position.y = this.asteroidBaseY[i] + lift + Math.sin(t * 0.3 + i * 2.1) * 0.6 * motion;
      mesh.rotation.y += step * this.asteroidSpins[i] * motion;
      mesh.rotation.x += step * this.asteroidSpins[i] * 0.6 * motion;
    }

    this.updateComet(step);
  }

  private spawnComet(): void {
    if (!this.cometMesh) return;
    this.cometActive = true;
    this.cometLife = 0;
    this.cometMax = 7 + this.rand() * 6;
    const fromLeft = this.rand() < 0.5;
    const speed = 7 + this.rand() * 6;
    const angle = (this.rand() - 0.5) * 0.5;
    this.cometVX = (fromLeft ? 1 : -1) * speed * Math.cos(angle);
    this.cometVY = -speed * Math.sin(angle) * 0.4 - this.rand() * 1.2;
    this.cometX = fromLeft ? -70 : 70;
    this.cometY = 22 + this.rand() * 20;
    this.cometZ = -60 - this.rand() * 40;
    this.cometMesh.rotation.z = Math.atan2(-this.cometVY, -this.cometVX);
    this.cometMesh.visible = true;
  }

  private updateComet(step: number): void {
    if (!this.cometMesh || !this.cometMaterial) return;
    if (!this.cometActive) {
      this.cometTimer -= step;
      if (this.cometTimer <= 0) this.spawnComet();
      return;
    }
    const mv = step * (this.reducedMotion ? 0.25 : 1);
    this.cometX += this.cometVX * mv;
    this.cometY += this.cometVY * mv;
    this.cometLife += step / this.cometMax;
    if (this.cometLife >= 1 || this.cometX < -85 || this.cometX > 85) {
      this.cometActive = false;
      this.cometMesh.visible = false;
      this.cometTimer = 5 + this.rand() * 9;
      return;
    }
    this.cometMesh.visible = true;
    this.cometMesh.position.set(this.cometX, this.cometY, this.cometZ);
    this.cometMaterial.uniforms.uLife.value = this.cometLife;
  }

  /** Recompose the scene for a given aspect ratio (landscape vs portrait). */
  private layout(aspect: number): void {
    const t = THREE.MathUtils.clamp((1.05 - aspect) / 0.55, 0, 1);
    const wide = THREE.MathUtils.clamp((aspect - 1.9) / 0.6, 0, 1);
    const lerp = THREE.MathUtils.lerp;

    if (this.giantGroup) {
      this.giantBase.set(lerp(58, 15, t) + wide * 8, lerp(28, 38, t), -100);
      this.giantGroup.scale.setScalar(lerp(1, 0.78, t));
      this.giantGroup.position.copy(this.giantBase);
    }
    if (this.moonMesh) {
      this.moonBase.set(lerp(-42, -14, t), lerp(25, 33, t), -78);
      this.moonMesh.scale.setScalar(lerp(1, 0.78, t));
      this.moonMesh.position.copy(this.moonBase);
    }
    if (this.galaxyMesh) {
      this.galaxyBase.set(lerp(26, 4, t), lerp(45, 48, t), -140);
      this.galaxyMesh.scale.setScalar(lerp(1, 0.72, t));
      this.galaxyMesh.position.copy(this.galaxyBase);
    }
    for (const wisp of this.wispEntries) {
      wisp.mesh.position.set(
        lerp(wisp.baseX, wisp.portraitX, t),
        lerp(wisp.baseY, wisp.portraitY, t),
        wisp.mesh.position.z,
      );
    }
    this.asteroidLimit = lerp(85, 42, t);
    this.asteroidPortraitLift = lerp(0, 8, t);
    for (const mesh of this.asteroidMeshes) {
      mesh.position.x = THREE.MathUtils.clamp(mesh.position.x, -this.asteroidLimit, this.asteroidLimit);
    }
  }

  /**
   * Viewport size in CSS pixels. Adapts point-size scaling (pixel ratio is
   * clamped to 2), the dome vignette resolution and the aspect layout.
   */
  resize(width: number, height: number): void {
    if (this.disposed) return;
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.aspect = w / h;
    const pixelRatio = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const pointScale = (h * pixelRatio * 0.5) / HALF_FOV_TAN;
    for (const material of this.pointMaterials) {
      material.uniforms.uPointScale.value = pointScale;
    }
    if (this.domeMaterial) {
      (this.domeMaterial.uniforms.uResolution.value as THREE.Vector2).set(w * pixelRatio, h * pixelRatio);
    }
    this.layout(this.aspect);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.timedMaterials.length = 0;
    this.pointMaterials.length = 0;
    this.boostMaterials.length = 0;
    this.group.clear();
    this.group.removeFromParent();
    this.starLayers = [];
    this.dustLayer = null;
    this.asteroidMeshes = [];
    this.wispEntries = [];
    this.domeMaterial = null;
    this.giantGroup = null;
    this.giantMesh = null;
    this.giantMaterial = null;
    this.moonMesh = null;
    this.moonMaterial = null;
    this.galaxyMesh = null;
    this.galaxyMaterial = null;
    this.asteroidMaterial = null;
    this.cometMesh = null;
    this.cometMaterial = null;
  }
}
