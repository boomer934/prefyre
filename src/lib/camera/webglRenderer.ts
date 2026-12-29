import { hexToRgb, type ResolvedTheme } from '../themes';
import {
  type CameraSnapshot,
  HISTORY_SAMPLES,
  INSTANCE_STRIDE,
  MAX_INSTANCES,
} from './engine';

export interface CameraRenderer {
  readonly backend: 'webgl2' | 'canvas2d';
  resize(widthCss: number, heightCss: number, dpr: number): void;
  setTheme(theme: ResolvedTheme): void;
  render(
    snapshot: CameraSnapshot,
    instanceBuffer: Float32Array,
    historyCurve: Float32Array,
  ): void;
  dispose(): void;
}

interface Vec3 {
  r: number;
  g: number;
  b: number;
}

function toVec3(hex: string): Vec3 {
  const { r, g, b } = hexToRgb(hex);
  return { r: r / 255, g: g / 255, b: b / 255 };
}

const BG_VERTEX_SRC = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

const BG_FRAGMENT_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform vec2 uRes;
uniform float uTime;
uniform float uAngleRad;
uniform float uIsLight;
uniform vec3 uGradFrom;
uniform vec3 uGradTo;
uniform vec3 uChamberBase;
uniform vec3 uDecodeCol;
uniform vec3 uPrefillCol;
uniform vec3 uNeutralCol;
uniform vec3 uErrCol;
uniform vec3 uInkCol;

uniform int uRegime; // 0=idle, 1=starting, 2=prefill, 3=decode, 4=failed
uniform float uGateX;
uniform float uGateY;
uniform float uHasExperts;
uniform float uDecodeNorm;
uniform float uPrefillProgress;
uniform float uIgnition;
uniform float uWake;
uniform float uStartingProgress; // < 0 se null (indeterminato)
uniform float uHistory[64];
uniform float uHistoryAvgNorm;

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}

float evalCubicY(float p0, float p1, float p2, float p3, float t) {
  float u = 1.0 - t;
  return u*u*u*p0 + 3.0*u*u*t*p1 + 3.0*u*t*t*p2 + t*t*t*p3;
}

float sampleHistory(float x) {
  float fx = clamp(x, 0.0, 1.0) * 63.0;
  int i0 = int(floor(fx));
  int i1 = min(63, i0 + 1);
  return mix(uHistory[i0], uHistory[i1], fract(fx));
}

void main() {
  // Coordinate schermo con y=0 in alto (coerente con la simulazione)
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  float aspect = uRes.x / max(uRes.y, 1.0);

  // 1. Gradiente atmosferico reale del tema infuso nella camera ottica
  vec2 dir = vec2(sin(uAngleRad), -cos(uAngleRad));
  float gradT = clamp(dot(uv - 0.5, dir) + 0.5, 0.0, 1.0);
  vec3 themeGrad = mix(uGradFrom, uGradTo, gradT);
  vec3 col = mix(uChamberBase, themeGrad, uIsLight > 0.5 ? 0.58 : 0.72);

  // Vignettatura ottica morbida ai bordi
  vec2 centered = (uv - 0.5) * vec2(1.0, 1.15);
  float vig = smoothstep(0.95, 0.12, length(centered));
  col = mix(col * (uIsLight > 0.5 ? 0.94 : 0.74), col, vig);

  // Micro-reticolo ottico calibrato (discreto, non griglia da grafico)
  float gridX = abs(fract(uv.x * 16.0) - 0.5);
  float gridY = abs(fract(uv.y * 8.0) - 0.5);
  float tickLine = smoothstep(0.492, 0.5, max(gridX, gridY));
  col = mix(col, uInkCol, tickLine * (uIsLight > 0.5 ? 0.045 : 0.032));

  // Asse focale orizzontale
  float axisGlow = exp(-abs(uv.y - uGateY) * 95.0);
  col = mix(col, uInkCol, axisGlow * (uIsLight > 0.5 ? 0.05 : 0.04));

  // 2. La curva storica interattiva adattiva viene renderizzata nel livello SVG inferiore con tooltip esatto

  // 3. Atmosfera specifica per regime
  vec2 gatePos = vec2(uGateX, uGateY);
  vec2 dGate = (uv - gatePos) * vec2(aspect, 1.0);
  float distGate = length(dGate);

  if (uRegime == 3) {
    // DECODE: fascio volumetrico diffuso dietro alle particelle + condotti esperti
    if (uv.x > uGateX - 0.03) {
      float u = clamp((uv.x - uGateX) / max(1.0 - uGateX, 0.01), 0.0, 1.0);
      float jetHalf = 0.055 + 0.31 * pow(u, 0.58);
      float jetEnv = exp(-pow((uv.y - uGateY) / max(jetHalf, 0.02), 2.0) * 1.45);
      float wave = 0.88 + 0.12 * sin(uv.x * 16.0 - uTime * (4.0 + uDecodeNorm * 3.0));
      float jetField = jetEnv * wave * smoothstep(uGateX - 0.02, uGateX + 0.04, uv.x) * (1.0 - u * 0.38);
      float intensity = (0.14 + uDecodeNorm * 0.10) * (uIsLight > 0.5 ? 0.85 : 1.0);
      col = mix(col, uDecodeCol, clamp(jetField * intensity, 0.0, 0.42));
    }

    // Guide luminose dei 3 condotti esperti Basalt (solo se experts != null, alzate sopra il grafico inferiore)
    if (uHasExperts > 0.5 && uv.x <= uGateX + 0.01) {
      float ct = clamp(uv.x / max(uGateX, 0.01), 0.0, 1.0);
      float yVram = evalCubicY(0.17, 0.17, mix(0.17, uGateY, 0.72), uGateY, ct);
      float yRam  = evalCubicY(0.41, 0.41, uGateY, uGateY, ct);
      float ySsd  = evalCubicY(0.65, 0.65, mix(0.65, uGateY, 0.72), uGateY, ct);

      float dV = abs(uv.y - yVram);
      float dR = abs(uv.y - yRam);
      float dS = abs(uv.y - ySsd);

      col = mix(col, uDecodeCol, exp(-dV * 68.0) * 0.28 + smoothstep(0.0038, 0.0007, dV) * 0.45);
      col = mix(col, uPrefillCol, exp(-dR * 68.0) * 0.24 + smoothstep(0.0036, 0.0007, dR) * 0.38);
      col = mix(col, uNeutralCol, exp(-dS * 68.0) * 0.18 + smoothstep(0.0034, 0.0007, dS) * 0.32);
    }

    // Fenditura focale del gate MTP
    float slit = exp(-abs(uv.x - uGateX) * 180.0) * exp(-abs(uv.y - uGateY) * 6.5);
    float coreHalo = exp(-distGate * 7.5) * (0.28 + 0.08 * sin(uTime * 5.0));
    col = mix(col, uDecodeCol, clamp(coreHalo, 0.0, 0.5));
    col = mix(col, uIsLight > 0.5 ? uDecodeCol : vec3(1.0, 0.96, 0.88), clamp(slit * 0.92, 0.0, 0.95));
  } else if (uRegime == 2) {
    // PREFILL: imbuto di compressione ad alta pressione verso la barriera mobile
    float frontX = uGateX;
    if (uv.x <= frontX + 0.02) {
      float u = clamp(uv.x / max(frontX, 0.01), 0.0, 1.0);
      float pressure = pow(clamp(uPrefillProgress, 0.0, 1.0), 1.35);
      float mouthHalf = 0.42;
      float throatHalf = mix(0.11, 0.042, pressure);
      float envHalf = mix(mouthHalf, throatHalf, pow(u, 0.85));

      float inside = smoothstep(envHalf + 0.03, envHalf - 0.03, abs(uv.y - uGateY));
      float border = smoothstep(0.005, 0.0009, abs(abs(uv.y - uGateY) - envHalf));
      // Onde stazionarie di pressione che si infittiscono verso la fenditura
      float standing = 0.5 + 0.5 * sin(u * (18.0 + pressure * 24.0) - uTime * (6.5 + pressure * 6.0));
      float density = pow(u, 1.4) * (0.18 + pressure * 0.28) * (0.7 + 0.3 * standing);

      vec3 hotTint = mix(uPrefillCol, uDecodeCol, smoothstep(0.68, 1.0, u * pressure));
      col = mix(col, hotTint, inside * density * (uIsLight > 0.5 ? 0.85 : 1.0));
      col = mix(col, hotTint, border * (0.42 + pressure * 0.35));
    }

    // Barriera di compressione verticale incandescente
    float barrierX = abs(uv.x - frontX);
    float pressure = clamp(uPrefillProgress, 0.0, 1.0);
    float barrierGlow = exp(-barrierX * 34.0) * exp(-abs(uv.y - uGateY) * (2.6 + pressure * 2.5));
    float barrierSlit = exp(-barrierX * 220.0) * exp(-abs(uv.y - uGateY) * 4.2);
    vec3 barrierCol = mix(uPrefillCol, uDecodeCol, smoothstep(0.75, 1.0, pressure));
    col = mix(col, barrierCol, clamp(barrierGlow * (0.36 + pressure * 0.38), 0.0, 0.72));
    col = mix(col, uIsLight > 0.5 ? barrierCol : vec3(0.98, 0.99, 1.0), clamp(barrierSlit * 0.95, 0.0, 0.95));
  } else if (uRegime == 1) {
    // CARICAMENTO NELLA STESSA CAMERA: risonatore ottico centrale + onde verso banchi VRAM/RAM/SSD
    float rDist = length((uv - vec2(uGateX, uGateY)) * vec2(aspect, 1.0));
    float ring1 = smoothstep(0.008, 0.0012, abs(rDist - 0.135));
    float ring2 = smoothstep(0.007, 0.0012, abs(rDist - 0.215));
    float ring3 = smoothstep(0.006, 0.0012, abs(rDist - 0.295));

    float ang = atan(uv.y - uGateY, (uv.x - uGateX) * aspect);
    float normAng = fract((ang + 1.5707963) / 6.2831853);

    float arcMask = 1.0;
    if (uStartingProgress >= 0.0) {
      arcMask = smoothstep(uStartingProgress + 0.015, uStartingProgress - 0.015, normAng);
    } else {
      // Progress null -> onda di scansione armonica continua (nessuna percentuale inventata!)
      float scan = fract(normAng - uTime * 0.42);
      arcMask = smoothstep(0.55, 0.0, scan);
    }

    col = mix(col, uDecodeCol, ring1 * (0.22 + arcMask * 0.65));
    col = mix(col, uPrefillCol, ring2 * (0.18 + arcMask * 0.45));
    col = mix(col, uNeutralCol, ring3 * 0.25);

    // Alone del nucleo che si accende
    float corePulse = 0.22 + 0.08 * sin(uTime * 3.8);
    col = mix(col, uDecodeCol, exp(-rDist * 7.0) * corePulse);

    // Tre binari orizzontali leggeri a sinistra per i banchi reali (VRAM, RAM, SSD)
    if (uv.x < uGateX - 0.08) {
      float tLeft = smoothstep(0.03, 0.12, uv.x) * smoothstep(uGateX - 0.08, uGateX - 0.22, uv.x);
      float s0 = smoothstep(0.004, 0.0008, abs(uv.y - 0.18));
      float s1 = smoothstep(0.004, 0.0008, abs(uv.y - 0.45));
      float s2 = smoothstep(0.004, 0.0008, abs(uv.y - 0.72));
      col = mix(col, uDecodeCol, s0 * tLeft * 0.32);
      col = mix(col, uPrefillCol, s1 * tLeft * 0.28);
      col = mix(col, uNeutralCol, s2 * tLeft * 0.24);
    }
  } else if (uRegime == 4) {
    // FAILED: linea rossa statica, calma e leggibile
    float errLine = smoothstep(0.005, 0.001, abs(uv.y - uGateY));
    float errBand = exp(-abs(uv.y - uGateY) * 14.0);
    col = mix(col, uErrCol, errBand * 0.14 + errLine * 0.75);
  } else {
    // IDLE: calma totale, anello e fenditura a riposo
    float rDist = length((uv - vec2(0.5, uGateY)) * vec2(aspect, 1.0));
    float restRing = smoothstep(0.006, 0.001, abs(rDist - 0.15));
    float restSlit = exp(-abs(uv.x - 0.5) * 160.0) * exp(-abs(uv.y - uGateY) * 8.0);
    col = mix(col, uInkCol, restRing * 0.16 + restSlit * 0.26);
  }

  // 4. INNESCO PREFILL -> DECODE: onda d'urto radiale anamorfica + lampo orizzontale
  if (uIgnition > 0.001) {
    float p = uIgnition;
      // Fase A: compressione critica (0..0.24)
    float pA = (p - 0.12) / 0.10;
    float pinch = exp(-(pA * pA));
    float pinchSlit = exp(-abs(uv.x - uGateX) * (140.0 + pinch * 180.0)) * exp(-abs(uv.y - uGateY) * 3.2);
    col = mix(col, vec3(1.0, 0.97, 0.90), clamp(pinch * pinchSlit * 0.95, 0.0, 0.95));

    // Fase B: onda radiale anamorfica + flare orizzontale (0.14..0.88)
    float waveT = clamp((p - 0.12) / 0.76, 0.0, 1.0);
    if (waveT > 0.0) {
      float radius = pow(waveT, 0.65) * 1.45;
      float ringDist = length((uv - gatePos) * vec2(aspect * 0.82, 1.15));
      float thickness = mix(0.055, 0.014, waveT);
      float rt = (ringDist - radius) / thickness;
      float shockRing = exp(-(rt * rt));
      float decay = (1.0 - waveT) * (1.0 - waveT);

      // Bordo cromatico (prefill -> decode -> bianco caldo)
      vec3 shockCol = mix(uPrefillCol, uDecodeCol, smoothstep(0.0, 0.5, waveT));
      vec3 hotCol = mix(shockCol, vec3(1.0, 0.97, 0.88), 0.55 * (1.0 - waveT));
      col = mix(col, hotCol, clamp(shockRing * decay * 0.92, 0.0, 0.92));

      // Lampo anamorfico orizzontale lungo l'asse di espulsione
      float flare = exp(-abs(uv.y - uGateY) * mix(16.0, 58.0, waveT)) * exp(-abs(uv.x - uGateX) * 2.2);
      col = mix(col, hotCol, clamp(flare * decay * 0.78, 0.0, 0.85));
    }
  }

  // Impulso breve all'accensione da caricamento -> pronto
  if (uWake > 0.001) {
    float wt = uWake;
    float r = sqrt(wt) * 1.1;
    float d = length((uv - gatePos) * vec2(aspect, 1.0));
    float dr = (d - r) / 0.032;
    float ring = exp(-(dr * dr)) * (1.0 - wt);
    col = mix(col, uDecodeCol, clamp(ring * 0.62, 0.0, 0.65));
  }

  outColor = vec4(col, 1.0);
}
`;

const PARTICLE_VERTEX_SRC = `#version 300 es
precision highp float;

// Quad unitario (-0.5..0.5)
layout(location = 0) in vec2 aQuad;
// Attributi istanziati (10 float / istanza -> 3 vec4/vec2)
layout(location = 1) in vec4 aPosSize;   // x, y, len, thick
layout(location = 2) in vec4 aProps;     // angle, depth, alpha, colorMix
layout(location = 3) in vec2 aStyle;     // heat, shape

uniform vec2 uRes;

out vec2 vLocal;
out float vDepth;
out float vAlpha;
out float vColorMix;
out float vHeat;
out float vShape;

void main() {
  float aspect = uRes.x / max(uRes.y, 1.0);
  float len = aPosSize.z;
  float thick = aPosSize.w;
  float angle = aProps.x;

  // Scala nello spazio normalizzato tenendo conto del rapporto d'aspetto
  vec2 localPx = vec2(aQuad.x * len, aQuad.y * thick * aspect);
  float c = cos(angle);
  float s = sin(angle);
  vec2 rot = vec2(localPx.x * c - localPx.y * s, localPx.x * s + localPx.y * c);
  vec2 world = vec2(aPosSize.x + rot.x, aPosSize.y + rot.y / aspect);

  // Converti da (0..1, y giù) a NDC (-1..1, y su)
  vec2 ndc = vec2(world.x * 2.0 - 1.0, 1.0 - world.y * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);

  vLocal = aQuad * 2.0; // -1..1
  vDepth = aProps.y;
  vAlpha = aProps.z;
  vColorMix = aProps.w;
  vHeat = aStyle.x;
  vShape = aStyle.y;
}
`;

const PARTICLE_FRAGMENT_SRC = `#version 300 es
precision highp float;

in vec2 vLocal;
in float vDepth;
in float vAlpha;
in float vColorMix;
in float vHeat;
in float vShape;

uniform float uIsLight;
uniform vec3 uDecodeCol;
uniform vec3 uPrefillCol;
uniform vec3 uNeutralCol;
uniform vec3 uInkCol;

out vec4 outColor;

void main() {
  vec3 baseCol = uDecodeCol;
  if (vColorMix > 2.5) {
    baseCol = mix(uDecodeCol, uIsLight > 0.5 ? uInkCol : vec3(1.0, 0.98, 0.93), 0.72);
  } else if (vColorMix > 1.5) {
    baseCol = uNeutralCol;
  } else if (vColorMix > 0.5) {
    baseCol = uPrefillCol;
  }

  float shapeAlpha = 0.0;
  float coreBoost = 0.0;

  if (vShape > 1.5) {
    // shape == 2: pacchetto prismatico prefill / caricamento
    vec2 p = abs(vLocal);
    float box = max(p.x * 0.92, p.y);
    float body = smoothstep(1.0, 0.25, box);
    float core = smoothstep(0.62, 0.0, length(vLocal * vec2(0.8, 1.2)));
    shapeAlpha = body;
    coreBoost = core * vHeat;
  } else if (vShape > 0.5) {
    // shape == 1: anello cavo MTP bozza scartata
    float r = length(vLocal);
    float ring = smoothstep(0.28, 0.05, abs(r - 0.64));
    shapeAlpha = ring;
    coreBoost = ring * 0.2;
  } else {
    // shape == 0: filamento / cometa token con testa nitida e scia rastremata
    // vLocal.x in [-1, 1]: +1 è la testa del token, -1 è la coda
    float headT = clamp((vLocal.x + 1.0) * 0.5, 0.0, 1.0); // 0 coda -> 1 testa
    float yProfile = abs(vLocal.y) / mix(0.42, 1.0, pow(headT, 0.55));
    float radial = smoothstep(1.05, 0.08, yProfile);
    float tailFade = pow(headT, 1.25) * smoothstep(1.02, 0.84, headT);
    // Testa leggermente più densa e luminosa
    float headDot = exp(-pow((vLocal.x - 0.72) * 3.8, 2.0) - pow(vLocal.y * 2.2, 2.0));
    shapeAlpha = clamp(radial * tailFade * 1.15 + headDot * 0.85, 0.0, 1.0);
    coreBoost = headDot * (0.45 + vHeat * 0.55);
  }

  float finalAlpha = shapeAlpha * vAlpha;
  if (finalAlpha < 0.008) discard;

  vec3 coreTarget = uIsLight > 0.5 ? mix(baseCol, uInkCol, 0.28) : vec3(1.0, 0.98, 0.92);
  vec3 col = mix(baseCol, coreTarget, clamp(coreBoost * 0.78, 0.0, 0.88));

  // Sui temi chiari rinforziamo leggermente la saturazione/opacità per nitidezza su carta
  float alphaGain = uIsLight > 0.5 ? 0.92 : 0.96;
  outColor = vec4(col, clamp(finalAlpha * alphaGain, 0.0, 1.0));
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Impossibile creare shader WebGL2');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? 'Errore compilazione shader';
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

function createProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Impossibile creare program WebGL2');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? 'Errore link program';
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

function regimeToInt(regime: CameraSnapshot['regime']): number {
  switch (regime) {
    case 'starting':
      return 1;
    case 'prefill':
      return 2;
    case 'decode':
      return 3;
    case 'failed':
      return 4;
    default:
      return 0;
  }
}

class WebGL2CameraRenderer implements CameraRenderer {
  readonly backend = 'webgl2' as const;

  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private bgProg!: WebGLProgram;
  private ptProg!: WebGLProgram;
  private bgVao!: WebGLVertexArrayObject;
  private ptVao!: WebGLVertexArrayObject;
  private quadVbo!: WebGLBuffer;
  private instanceVbo!: WebGLBuffer;

  private widthPx = 1;
  private heightPx = 1;
  private theme: ResolvedTheme | null = null;
  private contextLost = false;
  private readonly onContextLost: (ev: Event) => void;
  private readonly onContextRestored: () => void;
  private readonly onContextStateChange?: (lost: boolean) => void;

  private bgLoc: Record<string, WebGLUniformLocation | null> = {};
  private ptLoc: Record<string, WebGLUniformLocation | null> = {};

  constructor(
    canvas: HTMLCanvasElement,
    gl: WebGL2RenderingContext,
    onContextStateChange?: (lost: boolean) => void,
  ) {
    this.canvas = canvas;
    this.gl = gl;
    this.onContextStateChange = onContextStateChange;
    this.initGpuResources();

    // Blocker 6: gestione webglcontextlost + preventDefault() e ripristino su webglcontextrestored
    this.onContextLost = (ev: Event) => {
      ev.preventDefault();
      this.contextLost = true;
      this.onContextStateChange?.(true);
    };
    this.onContextRestored = () => {
      try {
        this.initGpuResources();
        this.gl.viewport(0, 0, this.widthPx, this.heightPx);
        this.contextLost = false;
        this.onContextStateChange?.(false);
      } catch {
        this.contextLost = true;
      }
    };
    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
  }

  private initGpuResources(): void {
    const gl = this.gl;
    this.bgProg = createProgram(gl, BG_VERTEX_SRC, BG_FRAGMENT_SRC);
    this.ptProg = createProgram(gl, PARTICLE_VERTEX_SRC, PARTICLE_FRAGMENT_SRC);

    const bgVao = gl.createVertexArray();
    const ptVao = gl.createVertexArray();
    const quadVbo = gl.createBuffer();
    const instanceVbo = gl.createBuffer();
    if (!bgVao || !ptVao || !quadVbo || !instanceVbo) {
      throw new Error('Impossibile allocare buffer WebGL2');
    }
    this.bgVao = bgVao;
    this.ptVao = ptVao;
    this.quadVbo = quadVbo;
    this.instanceVbo = instanceVbo;

    const quadVerts = new Float32Array([
      -0.5, -0.5,
      0.5, -0.5,
      -0.5, 0.5,
      -0.5, 0.5,
      0.5, -0.5,
      0.5, 0.5,
    ]);

    gl.bindVertexArray(this.ptVao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      MAX_INSTANCES * INSTANCE_STRIDE * Float32Array.BYTES_PER_ELEMENT,
      gl.DYNAMIC_DRAW,
    );

    const strideBytes = INSTANCE_STRIDE * Float32Array.BYTES_PER_ELEMENT;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, strideBytes, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, strideBytes, 4 * 4);
    gl.vertexAttribDivisor(2, 1);

    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, strideBytes, 8 * 4);
    gl.vertexAttribDivisor(3, 1);

    gl.bindVertexArray(null);

    const bgNames = [
      'uRes',
      'uTime',
      'uAngleRad',
      'uIsLight',
      'uGradFrom',
      'uGradTo',
      'uChamberBase',
      'uDecodeCol',
      'uPrefillCol',
      'uNeutralCol',
      'uErrCol',
      'uInkCol',
      'uRegime',
      'uGateX',
      'uGateY',
      'uHasExperts',
      'uDecodeNorm',
      'uPrefillProgress',
      'uIgnition',
      'uWake',
      'uStartingProgress',
      'uHistory[0]',
      'uHistoryAvgNorm',
    ];
    this.bgLoc = {};
    for (const name of bgNames) {
      this.bgLoc[name] = gl.getUniformLocation(this.bgProg, name);
    }

    const ptNames = ['uRes', 'uIsLight', 'uDecodeCol', 'uPrefillCol', 'uNeutralCol', 'uInkCol'];
    this.ptLoc = {};
    for (const name of ptNames) {
      this.ptLoc[name] = gl.getUniformLocation(this.ptProg, name);
    }
  }

  resize(widthCss: number, heightCss: number, _dpr: number): void {
    // Risoluzione 1:1 CSS sul buffer WebGL2 (l'antialiasing è analitico negli shader SDF;
    // l'HUD testuale 2D mantiene DPR fino a 1.5x): abbatte VRAM e carico GPU restando nitido a 1440p.
    const w = Math.max(1, Math.round(widthCss));
    const h = Math.max(1, Math.round(heightCss));
    if (w !== this.widthPx || h !== this.heightPx) {
      this.widthPx = w;
      this.heightPx = h;
      this.canvas.width = w;
      this.canvas.height = h;
      this.gl.viewport(0, 0, w, h);
    }
  }

  setTheme(theme: ResolvedTheme): void {
    this.theme = theme;
  }

  render(
    snapshot: CameraSnapshot,
    instanceBuffer: Float32Array,
    historyCurve: Float32Array,
  ): void {
    if (!this.theme || this.contextLost || this.gl.isContextLost()) return;
    const gl = this.gl;
    const t = this.theme;
    const isLight = t.polarity === 'light' ? 1 : 0;

    const gradFrom = toVec3(t.from);
    const gradTo = toVec3(t.to);
    const chamberBase = toVec3(t.chamberHex);
    const decodeCol = toVec3(t.accentDecode);
    const prefillCol = toVec3(t.accentPrefill);
    const neutralCol = toVec3(t.inkSecondary);
    const errCol = toVec3(t.accentErr);
    const inkCol = toVec3(t.inkPrimary);

    // Pass 1: Campo ottico + gradiente + onda d'innesco + storia in secondo piano
    gl.disable(gl.BLEND);
    gl.useProgram(this.bgProg);
    gl.bindVertexArray(this.bgVao);

    gl.uniform2f(this.bgLoc.uRes, this.widthPx, this.heightPx);
    gl.uniform1f(this.bgLoc.uTime, snapshot.timeSec);
    gl.uniform1f(this.bgLoc.uAngleRad, (t.angleDeg * Math.PI) / 180);
    gl.uniform1f(this.bgLoc.uIsLight, isLight);
    gl.uniform3f(this.bgLoc.uGradFrom, gradFrom.r, gradFrom.g, gradFrom.b);
    gl.uniform3f(this.bgLoc.uGradTo, gradTo.r, gradTo.g, gradTo.b);
    gl.uniform3f(this.bgLoc.uChamberBase, chamberBase.r, chamberBase.g, chamberBase.b);
    gl.uniform3f(this.bgLoc.uDecodeCol, decodeCol.r, decodeCol.g, decodeCol.b);
    gl.uniform3f(this.bgLoc.uPrefillCol, prefillCol.r, prefillCol.g, prefillCol.b);
    gl.uniform3f(this.bgLoc.uNeutralCol, neutralCol.r, neutralCol.g, neutralCol.b);
    gl.uniform3f(this.bgLoc.uErrCol, errCol.r, errCol.g, errCol.b);
    gl.uniform3f(this.bgLoc.uInkCol, inkCol.r, inkCol.g, inkCol.b);

    gl.uniform1i(this.bgLoc.uRegime, regimeToInt(snapshot.regime));
    gl.uniform1f(this.bgLoc.uGateX, snapshot.gateX);
    gl.uniform1f(this.bgLoc.uGateY, snapshot.gateY);
    gl.uniform1f(this.bgLoc.uHasExperts, snapshot.hasExperts ? 1 : 0);
    gl.uniform1f(this.bgLoc.uDecodeNorm, Math.min(2.2, snapshot.smoothDecodeTps / 120));
    gl.uniform1f(this.bgLoc.uPrefillProgress, snapshot.smoothPrefillProgress);
    gl.uniform1f(this.bgLoc.uIgnition, snapshot.ignitionPhase);
    gl.uniform1f(this.bgLoc.uWake, snapshot.wakePhase);
    gl.uniform1f(
      this.bgLoc.uStartingProgress,
      snapshot.startingProgress === null ? -1 : snapshot.startingProgress,
    );
    gl.uniform1fv(this.bgLoc['uHistory[0]'], historyCurve, 0, HISTORY_SAMPLES);
    gl.uniform1f(
      this.bgLoc.uHistoryAvgNorm,
      snapshot.historyMaxTps > 0 ? snapshot.historyAvgTps / snapshot.historyMaxTps : 0,
    );

    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Pass 2: Particelle/filamenti WebGL2 istanziati (1 sola draw call!)
    if (snapshot.instanceCount > 0) {
      gl.enable(gl.BLEND);
      if (isLight > 0.5) {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }

      gl.useProgram(this.ptProg);
      gl.bindVertexArray(this.ptVao);

      gl.uniform2f(this.ptLoc.uRes, this.widthPx, this.heightPx);
      gl.uniform1f(this.ptLoc.uIsLight, isLight);
      gl.uniform3f(this.ptLoc.uDecodeCol, decodeCol.r, decodeCol.g, decodeCol.b);
      gl.uniform3f(this.ptLoc.uPrefillCol, prefillCol.r, prefillCol.g, prefillCol.b);
      gl.uniform3f(this.ptLoc.uNeutralCol, neutralCol.r, neutralCol.g, neutralCol.b);
      gl.uniform3f(this.ptLoc.uInkCol, inkCol.r, inkCol.g, inkCol.b);

      gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
      gl.bufferSubData(
        gl.ARRAY_BUFFER,
        0,
        instanceBuffer.subarray(0, snapshot.instanceCount * INSTANCE_STRIDE),
      );

      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, snapshot.instanceCount);
    }

    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
    const gl = this.gl;
    if (!gl.isContextLost()) {
      gl.deleteBuffer(this.quadVbo);
      gl.deleteBuffer(this.instanceVbo);
      gl.deleteVertexArray(this.bgVao);
      gl.deleteVertexArray(this.ptVao);
      gl.deleteProgram(this.bgProg);
      gl.deleteProgram(this.ptProg);
      // Il browser concede pochi contesti: va rilasciato subito, non alla raccolta dei rifiuti
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  }
}

/** Fallback pulito Canvas 2D se WebGL2 non è disponibile nell'ambiente */
class Fallback2DCameraRenderer implements CameraRenderer {
  readonly backend = 'canvas2d' as const;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private widthPx = 1;
  private heightPx = 1;
  private theme: ResolvedTheme | null = null;

  constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
    this.canvas = canvas;
    this.ctx = ctx;
  }

  resize(widthCss: number, heightCss: number, dpr: number): void {
    const safeDpr = Math.min(Math.max(dpr, 1), 1.5);
    this.widthPx = Math.max(1, Math.round(widthCss * safeDpr));
    this.heightPx = Math.max(1, Math.round(heightCss * safeDpr));
    this.canvas.width = this.widthPx;
    this.canvas.height = this.heightPx;
  }

  setTheme(theme: ResolvedTheme): void {
    this.theme = theme;
  }

  render(
    snapshot: CameraSnapshot,
    instanceBuffer: Float32Array,
    historyCurve: Float32Array,
  ): void {
    if (!this.theme) return;
    const ctx = this.ctx;
    const w = this.widthPx;
    const h = this.heightPx;
    const t = this.theme;

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, t.from);
    grad.addColorStop(1, t.to);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    void historyCurve;

    // Particelle
    for (let i = 0; i < snapshot.instanceCount; i++) {
      const o = i * INSTANCE_STRIDE;
      const x = instanceBuffer[o] * w;
      const y = instanceBuffer[o + 1] * h;
      const len = instanceBuffer[o + 2] * w;
      const thick = instanceBuffer[o + 3] * w * 0.5;
      const angle = instanceBuffer[o + 4];
      const alpha = instanceBuffer[o + 6];
      const colorMix = instanceBuffer[o + 7];
      const shape = instanceBuffer[o + 9];

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.globalAlpha = alpha;
      const strokeOrFill =
        colorMix > 2.5
          ? t.inkPrimary
          : colorMix > 1.5
            ? t.inkSecondary
            : colorMix > 0.5
              ? t.accentPrefill
              : t.accentDecode;
      if (shape > 0.5 && shape < 1.5) {
        ctx.strokeStyle = strokeOrFill;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(2, thick), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = strokeOrFill;
        ctx.fillRect(-len * 0.5, -Math.max(1, thick * 0.5), Math.max(2, len), Math.max(1.5, thick));
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  dispose(): void {
    // Nessuna risorsa GPU da rilasciare nel fallback 2D
  }
}

export function createCameraRenderer(
  canvas: HTMLCanvasElement,
  options?: {
    onContextStateChange?: (lost: boolean) => void;
    replaceCanvasForFallback?: () => HTMLCanvasElement;
  },
): CameraRenderer {
  let webglAttempted = false;
  try {
    webglAttempted = true;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
      preserveDrawingBuffer: false,
    });
    if (gl) {
      return new WebGL2CameraRenderer(canvas, gl, options?.onContextStateChange);
    }
  } catch {
    // Fallback trasparente su Canvas 2D con un nuovo elemento <canvas>
  }

  // Blocker 6: non si può ottenere contesto '2d' su un canvas che ha già acquisito 'webgl2'
  let targetCanvas = canvas;
  if (webglAttempted) {
    if (options?.replaceCanvasForFallback) {
      targetCanvas = options.replaceCanvasForFallback();
    } else if (canvas.parentElement) {
      const fresh = canvas.ownerDocument.createElement('canvas');
      fresh.className = canvas.className;
      fresh.setAttribute('data-testid', canvas.getAttribute('data-testid') ?? 'chamber-webgl-canvas');
      canvas.parentElement.replaceChild(fresh, canvas);
      targetCanvas = fresh;
    }
  }

  const ctx = targetCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Impossibile inizializzare il contesto grafico della Camera di Flusso');
  }
  return new Fallback2DCameraRenderer(targetCanvas, ctx);
}
