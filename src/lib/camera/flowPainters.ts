/** Due modi di dipingere la stessa geometria: WebGL2 e, se manca, Canvas 2D. */
import type { ResolvedTheme } from '../themes';
import { FLOATS_PER_VERTEX, MAX_STRIPS, SEGMENTS, type Scene, type Strip } from './flowGeometry';
import { mix, smooth, type FlowRibbonModel } from './flowModel';

const WAVE_PX = 104;
/** Multiplo comune dei periodi nello shader (0.5497787 = 2π · 0,0875): il riavvolgimento non si vede. */
const WAVE_WRAP = 4000;

export interface FlowPalette {
  vram: string;
  ram: string;
  ssd: string;
  /** colore dei token: prompt letto e testo generato */
  token: string;
  /** bozza scartata */
  discard: string;
  error: string;
  /** il motore */
  engine: string;
  dark: boolean;
}

/** Colori delle sorgenti, uguali in tutta l'app: VRAM blu, RAM magenta, SSD arancione. */
export const TIER_COLORS = {
  dark: { vram: '#5C94FF', ram: '#C865DC', ssd: '#E8953A' },
  light: { vram: '#2F6BF0', ram: '#A637BD', ssd: '#C96A0A' },
} as const;

export function paletteFor(theme: Pick<ResolvedTheme, 'polarity' | 'accentErr' | 'inkPrimary' | 'inkMuted'>): FlowPalette {
  const dark = theme.polarity === 'dark';
  return {
    ...TIER_COLORS[theme.polarity],
    token: dark ? '#ECECF0' : '#6C6C78',
    discard: theme.inkMuted,
    error: theme.accentErr,
    engine: theme.inkPrimary,
    dark,
  };
}

/* ------------------------------------------------------------------ */
/* Pittore WebGL2                                                       */
/* ------------------------------------------------------------------ */

const VERT = `#version 300 es
layout(location=0) in vec2 aPos;
layout(location=1) in vec4 aRib;
uniform vec2 uSize;
out vec4 vRib;
void main(){
  vRib=aRib;
  gl_Position=vec4(aPos.x/uSize.x*2.-1.,1.-aPos.y/uSize.y*2.,0.,1.);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec4 vRib;            // s, d, mezza larghezza, u
out vec4 outColor;
uniform int uKind;
uniform float uDpr,uLen,uAlpha,uWave,uPromptWave,uFill,uGhost,uError,uTierMix,uBlend,uDark,uFlow,uSheen,uPulse,uPlain,uRead,uTrack;
uniform vec2 uCuts;
uniform vec3 uColor,uErr,uTier[3];

float cover(float px){ return clamp(px*uDpr+.5,0.,1.); }
float box(vec2 p,vec2 b,float r){ vec2 q=abs(p)-b+r; return length(max(q,0.))+min(max(q.x,q.y),0.)-r; }
vec3 lift(vec3 c,float k){ return k>0.?mix(c,vec3(1.),k):c*(1.+k); }

// Seta: onde di luce curve come il fronte di un fluido in un tubo, più pieghe lente.
float silk(float s,float v,float wave,float k){
  float bend=k*(.34*v*v+.10*sin(v*2.6+s*.009));
  float p=6.2831853*(s/${WAVE_PX.toFixed(1)}-wave+bend);
  float crest=.5+.5*cos(p);
  return crest*crest*(1.-.35*v*v);
}
float fold(float s,float v,float wave){
  return sin(v*3.1+1.4*sin(s*.0085-wave*.5497787)+s*.004);
}

void main(){
  float s=vRib.x,d=vRib.y,hw=vRib.z,u=vRib.w;
  float v=d/max(hw,.001);
  float a=cover(hw-abs(d));
  vec3 c=uColor;
  if(uKind==0){                                   // memoria
    a=cover(-box(vec2(s-uLen*.5-8.,d),vec2(uLen*.5+8.,hw),min(5.,hw)));
    float back=s-uLen;
    float k=mix(uDark>.5?-.36:.30,.02,smoothstep(0.,1.,u));
    float tiers=k+uFlow*(.20*silk(back,v,uWave,1.)*smoothstep(0.,.35,u)+.05*fold(back,v,uWave));
    // nastro unico: stessa seta dell'uscita, che così continua oltre il motore; da fermo è tenue e immobile
    float pass=pow(.5+.5*cos(6.2831853*(s/uLen-uPulse)),6.);
    float lone=k+(uDark>.5?-1.:1.)*uFlow*(1.-uGhost)*.17*silk(back,v,uWave+uPromptWave,3.6)*smoothstep(0.,.35,u)
      +uSheen*(1.-uGhost)*.22*pass;
    c=lift(c,mix(tiers,lone,uPlain));
    float edge=uFill*(uLen+hw*.6)-hw*.6*v*v;      // fronte arrotondato del caricamento
    float filled=mix(1.,cover(edge-s),uGhost);
    float sheen=uSheen*.16*pass;
    // errore: il colore si spegne e resta acceso solo il punto in cui il caricamento si è fermato
    float stopped=uError*uGhost;
    vec3 off=mix(vec3(dot(c,vec3(.3,.59,.11))),c,.12);
    float tip=smoothstep(max(90.,hw*3.),0.,edge-s);
    c=mix(c,mix(off,uErr,tip),stopped);
    vec3 gc=mix(uColor,off,stopped);
    c=mix(gc,c,filled);
    a*=mix(.16+sheen,mix(1.,mix(.42,1.,tip),stopped),filled);
  } else if(uKind==1){                            // testo generato
    float y=v*.5+.5;
    float bl=mix(1.,smoothstep(.0,1.,s/uBlend),uTierMix);
    float soft=max(.5/(hw*2.*uDpr),bl*.22);
    vec3 t=mix(uTier[0],uTier[1],smoothstep(uCuts.x-soft,uCuts.x+soft,y));
    t=mix(t,uTier[2],smoothstep(uCuts.y-soft,uCuts.y+soft,y));
    // il filo fra le memorie si chiude nel primo tratto
    float gap=min(abs(y-uCuts.x)+(uCuts.x<.002?1.:0.),abs(y-uCuts.y)+(uCuts.y>.998||uCuts.y-uCuts.x<.002?1.:0.))*hw*2.;
    float seam=mix(cover(gap-1.25),1.,max(smoothstep(0.,.22,s/uBlend),1.-uTierMix));
    c=mix(uColor,t,uTierMix*(1.-bl));
    float k=.02-.20*smoothstep(.25,1.,u)*uDark;
    k+=silk(s,v,uWave,mix(1.6,3.6,bl))*mix(.20*(1.-smoothstep(.0,.7,bl)),uDark>.5?-.17:.20,smoothstep(.75,1.,bl))+.05*fold(s,v,uWave);
    c=lift(c,k);
    a*=seam*(1.-smoothstep(.72,1.,u));
  } else if(uKind==2){                            // bozza scartata: solo contorno
    float ring=cover(hw-abs(d))-cover(hw-1.-abs(d));
    float fade=smoothstep(.05,.3,u)*(1.-smoothstep(.62,1.,u));
    a=(cover(hw-abs(d))*.17+ring*.7)*fade;
  } else if(uKind==3){                            // prompt da leggere
    // piena la parte che manca, appena accennata quella già letta (solo se la percentuale esiste)
    float full=cover(-box(vec2(s-uRead*.5+hw,d),vec2(uRead*.5+hw,hw),min(hw,uRead+.01)));
    float track=cover(-box(vec2(s-uLen*.5+hw,d),vec2(uLen*.5+hw,hw),hw));
    float p=silk(s,v,-uPromptWave,2.6);
    c=lift(c,uDark>.5?.0-.20*p-.10*smoothstep(0.,1.,s/uLen):.20*p+.12*smoothstep(0.,1.,s/uLen));
    c=mix(uColor,c,full);
    a=max(full,track*.09*uTrack);
  } else {                                        // motore
    a=cover(-box(vec2(d,s-uLen*.5),vec2(hw,uLen*.5),hw));
    c=mix(c,uErr,uError);
  }
  a*=uAlpha;
  outColor=vec4(clamp(c,0.,1.)*a,a);
}`;

type Rgb = [number, number, number];
function rgb(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export interface Painter {
  readonly backend: 'webgl2' | 'canvas2d';
  resize(w: number, h: number, dpr: number): void;
  setPalette(p: FlowPalette): void;
  paint(m: FlowRibbonModel, s: Scene): void;
  dispose(): void;
}

const UNIFORMS = [
  'uSize', 'uKind', 'uDpr', 'uLen', 'uAlpha', 'uWave', 'uPromptWave', 'uFill', 'uGhost', 'uError', 'uTierMix',
  'uBlend', 'uDark', 'uFlow', 'uSheen', 'uPulse', 'uPlain', 'uRead', 'uTrack', 'uCuts', 'uColor', 'uErr', 'uTier',
] as const;
type UniformName = (typeof UNIFORMS)[number];

export class WebGlPainter implements Painter {
  readonly backend = 'webgl2' as const;
  private prog!: WebGLProgram;
  private vao!: WebGLVertexArrayObject;
  private vbo!: WebGLBuffer;
  private u = {} as Record<UniformName, WebGLUniformLocation | null>;
  private colors: Rgb[] = [];
  private tiers = new Float32Array(9);
  private err: Rgb = [1, 0, 0];
  private dark = 1;
  private w = 1;
  private h = 1;
  private dpr = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    readonly gl: WebGL2RenderingContext,
  ) {
    this.init();
  }

  static create(canvas: HTMLCanvasElement): WebGlPainter | null {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false, // il bordo è calcolato nello shader
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
    });
    if (!gl) return null;
    try {
      return new WebGlPainter(canvas, gl);
    } catch {
      return null;
    }
  }

  init(): void {
    const gl = this.gl;
    const sh = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type);
      if (!s) throw new Error('shader non creabile');
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    const vs = sh(gl.VERTEX_SHADER, VERT);
    const fs = sh(gl.FRAGMENT_SHADER, FRAG);
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.prog = p;
    for (const n of UNIFORMS) this.u[n] = gl.getUniformLocation(p, n);
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    const stride = FLOATS_PER_VERTEX * 4;
    gl.bufferData(gl.ARRAY_BUFFER, MAX_STRIPS * (SEGMENTS + 1) * 2 * stride, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 8);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(p);
  }

  resize(w: number, h: number, dpr: number): void {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  setPalette(p: FlowPalette): void {
    this.colors = [p.vram, p.ram, p.ssd, p.token, p.discard, p.engine].map(rgb);
    this.tiers.set([...rgb(p.vram), ...rgb(p.ram), ...rgb(p.ssd)]);
    this.err = rgb(p.error);
    this.dark = p.dark ? 1 : 0;
  }

  paint(m: FlowRibbonModel, s: Scene): void {
    const gl = this.gl;
    const u = this.u;
    if (gl.isContextLost()) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const last = s.strips[s.strips.length - 1];
    if (!last) return;
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, s.vertices, 0, (last.first + last.count) * FLOATS_PER_VERTEX);
    gl.uniform2f(u.uSize, this.w, this.h);
    gl.uniform1f(u.uDpr, this.dpr);
    gl.uniform1f(u.uWave, m.wave % WAVE_WRAP);
    gl.uniform1f(u.uPromptWave, m.promptWave % WAVE_WRAP);
    gl.uniform1f(u.uFill, m.fill.value);
    gl.uniform1f(u.uGhost, m.ghost.value);
    gl.uniform1f(u.uError, m.error.value);
    gl.uniform1f(u.uTierMix, s.tierMix);
    gl.uniform1f(u.uBlend, s.blendPx);
    gl.uniform1f(u.uDark, this.dark);
    gl.uniform1f(u.uFlow, mix(0.35, 1, m.live.value));
    gl.uniform1f(u.uSheen, m.sheen.value);
    gl.uniform1f(u.uPulse, m.pulse % WAVE_WRAP);
    gl.uniform1f(u.uRead, s.read);
    gl.uniform1f(u.uTrack, m.readKnown ? 1 : 0);
    gl.uniform2f(u.uCuts, s.cuts[0], s.cuts[1]);
    gl.uniform3fv(u.uErr, this.err);
    gl.uniform3fv(u.uTier, this.tiers);
    for (const t of s.strips) {
      gl.uniform1i(u.uKind, t.kind);
      gl.uniform1f(u.uPlain, t.color === 3 ? 1 : 0);
      gl.uniform1f(u.uLen, t.length);
      gl.uniform1f(u.uAlpha, t.alpha);
      gl.uniform3fv(u.uColor, this.colors[t.color]);
      gl.drawArrays(gl.TRIANGLE_STRIP, t.first, t.count);
    }
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteBuffer(this.vbo);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.prog);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/* ------------------------------------------------------------------ */
/* Ripiego Canvas 2D: stesse forme, sfumature al posto della seta       */
/* ------------------------------------------------------------------ */

const css = (c: Rgb, a: number): string =>
  `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a.toFixed(3)})`;
const lift = (c: Rgb, k: number): Rgb =>
  c.map((x) => (k > 0 ? x + (1 - x) * k : x * (1 + k))) as unknown as Rgb;
const blend = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

export class CanvasPainter implements Painter {
  readonly backend = 'canvas2d' as const;
  private colors: Rgb[] = [];
  private err: Rgb = [1, 0, 0];
  private dark = true;
  private dpr = 1;
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly ctx: CanvasRenderingContext2D,
  ) {}
  resize(w: number, h: number, dpr: number): void {
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }
  setPalette(p: FlowPalette): void {
    this.colors = [p.vram, p.ram, p.ssd, p.token, p.discard, p.engine].map(rgb);
    this.err = rgb(p.error);
    this.dark = p.dark;
  }

  /** Contorno fra due frazioni della larghezza (-1..1), tolto il margine del bordo sfumato. */
  private outline(v: Float32Array, t: Strip, lo: number, hi: number, until = Infinity): void {
    const ctx = this.ctx;
    const row = FLOATS_PER_VERTEX * 2;
    const n = t.count / 2;
    ctx.beginPath();
    const point = (k: number, f: number): void => {
      const a = t.first * FLOATS_PER_VERTEX + k * row;
      const b = a + FLOATS_PER_VERTEX;
      const outer = v[b + 3];
      const q = outer > 0 ? ((f * v[a + 4]) / outer + 1) / 2 : 0.5;
      ctx.lineTo(mix(v[a], v[b], q), mix(v[a + 1], v[b + 1], q));
    };
    let stop = n - 1;
    while (stop > 0 && v[t.first * FLOATS_PER_VERTEX + stop * row + 2] > until) stop--;
    for (let k = 0; k <= stop; k++) point(k, lo);
    for (let k = stop; k >= 0; k--) point(k, hi);
    ctx.closePath();
  }

  paint(m: FlowRibbonModel, s: Scene): void {
    const ctx = this.ctx;
    const v = s.vertices;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const t of s.strips) {
      const base = t.first * FLOATS_PER_VERTEX;
      const x0 = v[base];
      const x1 = v[base + (t.count - 1) * FLOATS_PER_VERTEX];
      const c = this.colors[t.color];
      ctx.globalAlpha = t.alpha;
      if (t.kind === 0) {
        const g = ctx.createLinearGradient(x0, 0, x1, 0);
        const grey = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
        const col = blend(c, [grey * 0.5, grey * 0.5, grey * 0.5], m.error.value);
        g.addColorStop(0, css(lift(col, this.dark ? -0.36 : 0.3), 1));
        g.addColorStop(1, css(col, 1));
        if (m.ghost.value > 0.01) {
          this.outline(v, t, -1, 1);
          ctx.fillStyle = css(col, 0.16);
          ctx.fill();
          this.pass(x0, x1, m.pulse, col, 0.16 * m.sheen.value * m.ghost.value);
        }
        const until = m.ghost.value > 0.01 ? m.fill.value * t.length : Infinity;
        if (until > 0.5) {
          this.outline(v, t, -1, 1, until);
          ctx.fillStyle = g;
          ctx.fill();
          const still = 1 - m.error.value;
          if (t.color === 3) {
            const run = (1 - m.ghost.value) * still;
            this.crests(t, x0, x1, s.layout.engine.x, m.wave + m.promptWave, 0.17 * mix(0.35, 1, m.live.value) * run);
            this.pass(x0, x1, m.pulse, [1, 1, 1], 0.22 * m.sheen.value * run);
          } else this.crests(t, x0, x1, s.layout.engine.x, m.wave, 0.2 * m.live.value * still);
        }
      } else if (t.kind === 1) {
        const parts: [number, number, Rgb][] =
          s.tierMix > 0.5
            ? [
                [0, s.cuts[0], this.colors[0]],
                [s.cuts[0], s.cuts[1], this.colors[1]],
                [s.cuts[1], 1, this.colors[2]],
              ]
            : [];
        const xe = s.layout.engine.x;
        const w = this.canvas.width / this.dpr;
        const last = lift(c, this.dark ? -0.18 : 0);
        const body = ctx.createLinearGradient(xe, 0, w, 0);
        body.addColorStop(0, css(c, 1));
        body.addColorStop(0.42, css(c, 1));
        body.addColorStop(0.72, css(last, 1));
        body.addColorStop(1, css(last, 0));
        this.outline(v, t, -1, 1);
        ctx.fillStyle = body;
        ctx.fill();
        for (const [lo, hi, col] of parts) {
          if (hi - lo < 0.002) continue;
          const g = ctx.createLinearGradient(xe, 0, w, 0);
          g.addColorStop(0, css(col, 1));
          g.addColorStop(0.21, css(col, 0.5));
          g.addColorStop(0.42, css(col, 0));
          this.outline(v, t, lo * 2 - 1, hi * 2 - 1);
          ctx.fillStyle = g;
          ctx.fill();
        }
        this.outline(v, t, -1, 1);
        this.crests(t, x0, x1, xe, m.wave, 0.17);
      } else if (t.kind === 2) {
        const g = ctx.createLinearGradient(x0, 0, x1, 0);
        g.addColorStop(0.05, css(c, 0));
        g.addColorStop(0.3, css(c, 0.6));
        g.addColorStop(0.62, css(c, 0.6));
        g.addColorStop(1, css(c, 0));
        this.outline(v, t, -1, 1);
        ctx.strokeStyle = g;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalAlpha *= 0.25;
        ctx.fillStyle = g;
        ctx.fill();
      } else if (t.kind === 3) {
        const hw = v[base + 4];
        ctx.beginPath();
        const y = s.layout.prompt.y - hw;
        if (m.readKnown) {
          ctx.roundRect(x0, y, t.length, hw * 2, [0, hw, hw, 0]);
          ctx.fillStyle = css(c, 0.09);
          ctx.fill();
          ctx.beginPath();
        }
        ctx.roundRect(x0, y, s.read, hw * 2, [0, Math.min(hw, s.read), Math.min(hw, s.read), 0]);
        ctx.fillStyle = css(lift(c, this.dark ? -0.1 : 0.1), 1);
        ctx.fill();
        this.crests(t, x0, x0 + s.read, x0, -m.promptWave, 0.2);
      } else {
        const e = s.layout.engine;
        const hw = v[base + 4];
        ctx.beginPath();
        ctx.roundRect(e.x - hw, e.y - e.height / 2, hw * 2, e.height, hw);
        ctx.fillStyle = css(blend(c, this.err, m.error.value), 1);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Onde di luce: una sfumatura che scorre sul tracciato già pronto. */
  private crests(t: Strip, x0: number, x1: number, origin: number, wave: number, alpha: number): void {
    if (alpha < 0.01 || x1 - x0 < 1) return;
    const ctx = this.ctx;
    const g = ctx.createLinearGradient(x0, 0, x1, 0);
    const tint: Rgb = this.dark && t.color === 3 ? [0, 0, 0] : [1, 1, 1];
    const n = Math.min(120, Math.ceil(((x1 - x0) / WAVE_PX) * 8));
    for (let i = 0; i <= n; i++) {
      const x = mix(x0, x1, i / n);
      const c = 0.5 + 0.5 * Math.cos(Math.PI * 2 * ((x - origin) / WAVE_PX - wave));
      // sulla parte che svanisce svanisce anche l'onda
      const fade = t.kind === 1 ? 1 - smooth(0.72, 1, i / n) : 1;
      g.addColorStop(i / n, css(tint, alpha * c * c * fade));
    }
    ctx.fillStyle = g;
    ctx.fill();
  }

  /** Riflesso lento del lavoro senza misura, sul tracciato già pronto. */
  private pass(x0: number, x1: number, phase: number, tint: Rgb, alpha: number): void {
    if (alpha < 0.01 || x1 - x0 < 1) return;
    const g = this.ctx.createLinearGradient(x0, 0, x1, 0);
    for (let i = 0; i <= 32; i++) {
      g.addColorStop(i / 32, css(tint, alpha * (0.5 + 0.5 * Math.cos(Math.PI * 2 * (i / 32 - phase))) ** 6));
    }
    this.ctx.fillStyle = g;
    this.ctx.fill();
  }
  dispose(): void {}
}
