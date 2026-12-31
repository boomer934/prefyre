import type { AppSettings } from './contract';

export type ThemePolarity = 'dark' | 'light';

export interface ThemePresetDefinition {
  id: string;
  name: string;
  character: string;
  polarity: ThemePolarity;
  from: string;
  to: string;
  angleDeg: number;
  accentDecode: string;
  accentPrefill: string;
}

export interface ThemeContrastReport {
  minPrimaryContrast: number;
  minSecondaryContrast: number;
  minMutedContrast: number;
  minAccentButtonContrast: number;
  minWarnContrast: number;
  minErrContrast: number;
  minOverallContrast: number;
  rawMinPrimaryContrast: number;
  veilApplied: boolean;
  veilAlpha: number;
  passesAA: boolean;
}

export interface ResolvedTheme {
  id: string;
  name: string;
  isCustom: boolean;
  polarity: ThemePolarity;
  /** Colori originali scelti (o del preset) */
  rawFrom: string;
  rawTo: string;
  /** Colori effettivi del gradiente di sfondo (eventualmente stabilizzati da velo WCAG AA) */
  from: string;
  to: string;
  angleDeg: number;
  /** Superfici opache/compositate per la verifica reale del contrasto */
  surfaceHex: string;
  surface2Hex: string;
  railHex: string;
  libraryHex: string;
  selectedRowHex: string;
  chamberHex: string;
  /** Inchiostri */
  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  /** Accenti e stati */
  accentDecode: string;
  accentDecodeInk: string;
  accentPrefill: string;
  accentPrefillInk: string;
  accentOk: string;
  accentWarn: string;
  accentWarnInk: string;
  accentWarnBg: string;
  accentErr: string;
  accentErrInk: string;
  accentErrBg: string;
  /** CSS variables pronte da applicare a :root */
  cssVars: Record<string, string>;
  /** Report contrasto reale WCAG AA */
  contrast: ThemeContrastReport;
}

export const DEFAULT_THEME_PRESET = 'banco-di-prova';
export const DEFAULT_CUSTOM_THEME: { from: string; to: string; angleDeg: number } = {
  from: '#163B4D',
  to: '#0A1724',
  angleDeg: 140,
};

/**
 * 8 temi predefiniti puliti e ad alto contrasto:
 * - Predefinito: Banco di prova (nero neutro e grafite, colore solo ai dati e agli stati)
 * - 6 scuri ben distinti (distanza RGB > 22 su ogni coppia)
 * - 2 chiari (Carta svizzera, Sabbia solare)
 */
export const THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    id: 'banco-di-prova',
    name: 'Banco di prova',
    character: 'Nero neutro e grafite',
    polarity: 'dark',
    from: '#0B0B0D',
    to: '#09090B',
    angleDeg: 135,
    accentDecode: '#5C94FF',
    accentPrefill: '#C865DC',
  },
  {
    id: 'acciaio-artico',
    name: 'Acciaio artico',
    character: 'Ardesia fredda e ciano',
    polarity: 'dark',
    from: '#0E2235',
    to: '#09121A',
    angleDeg: 142,
    accentDecode: '#5C94FF',
    accentPrefill: '#C865DC',
  },
  {
    id: 'forgia-rame',
    name: 'Forgia di rame',
    character: 'Grafite calda e rame',
    polarity: 'dark',
    from: '#2E1A14',
    to: '#120C0A',
    angleDeg: 130,
    accentDecode: '#5C94FF',
    accentPrefill: '#C865DC',
  },
  {
    id: 'foresta-smeraldo',
    name: 'Foresta smeraldo',
    character: 'Muschio scuro e smeraldo',
    polarity: 'dark',
    from: '#0E3525',
    to: '#08120E',
    angleDeg: 148,
    accentDecode: '#5C94FF',
    accentPrefill: '#C865DC',
  },
  {
    id: 'blu-prussia',
    name: 'Blu Prussia',
    character: 'Notte blu e ambra',
    polarity: 'dark',
    from: '#182952',
    to: '#090F1E',
    angleDeg: 140,
    accentDecode: '#5C94FF',
    accentPrefill: '#C865DC',
  },
  {
    id: 'cremisi-vulcanico',
    name: 'Cremisi vulcanico',
    character: 'Bordeaux scuro e magenta',
    polarity: 'dark',
    from: '#3F1426',
    to: '#13090E',
    angleDeg: 132,
    accentDecode: '#5C94FF',
    accentPrefill: '#C865DC',
  },
  {
    id: 'carta-svizzera',
    name: 'Carta svizzera',
    character: 'Bianco neutro e grafite',
    polarity: 'light',
    from: '#FAFAFA',
    to: '#F2F2F4',
    angleDeg: 148,
    accentDecode: '#2F6BF0',
    accentPrefill: '#A637BD',
  },
  {
    id: 'sabbia-solare',
    name: 'Sabbia solare',
    character: 'Pietra calda e ottanio',
    polarity: 'light',
    from: '#FAF7F2',
    to: '#EFEAE0',
    angleDeg: 135,
    accentDecode: '#2F6BF0',
    accentPrefill: '#A637BD',
  },
] as const;

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeHex(input: string, fallback = '#1A1816'): string {
  const cleaned = input.trim();
  if (HEX_RE.test(cleaned)) return cleaned.toUpperCase();
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return `#${cleaned.toUpperCase()}`;
  return fallback.toUpperCase();
}

export function hexToRgb(hex: string): Rgb {
  const norm = normalizeHex(hex);
  const n = parseInt(norm.slice(1), 16);
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
}

export function mixHex(hexA: string, hexB: string, t: number): string {
  return rgbToHex(mixRgb(hexToRgb(hexA), hexToRgb(hexB), t));
}

export function rgbToRgbaString(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Number(alpha.toFixed(3))})`;
}

/** Luminanza relativa W3C WCAG 2.1 */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Rapporto di contrasto W3C WCAG 2.1 (1..21) */
export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Campiona 5 punti equidistanti lungo il gradiente lineare (estremi inclusi) */
export function sampleGradient(fromHex: string, toHex: string, steps = 5): string[] {
  const a = hexToRgb(fromHex);
  const b = hexToRgb(toHex);
  const out: string[] = [];
  for (let i = 0; i < steps; i++) {
    const t = steps === 1 ? 0 : i / (steps - 1);
    out.push(rgbToHex(mixRgb(a, b, t)));
  }
  return out;
}

export function minContrastAgainstSamples(fgHex: string, bgSamples: readonly string[]): number {
  let minCr = Infinity;
  for (const bg of bgSamples) {
    const cr = contrastRatio(fgHex, bg);
    if (cr < minCr) minCr = cr;
  }
  return minCr;
}

const DARK_ON_INK = '#111113';

/** Token del prototipo per un gradiente già deciso (porting di `temaDa()` in app.js). */
function temaDa(from: string, to: string, angleDeg: number, light: boolean) {
  const mix = mixHex;
  const k = light ? '#000000' : '#FFFFFF';
  const ink = light ? '#1A1A1D' : '#F5F5F7';
  const panel = light ? mix(from, '#FFFFFF', 0.9) : mix(to, k, 0.062);
  const raised = light ? mix(from, '#FFFFFF', 0.95) : mix(to, k, 0.115);
  const side = light ? mix(to, k, 0.022) : mix(from, k, 0.04);
  const selected = mix(raised, k, 0.1);
  // Il testo secondario si schiarisce o scurisce finché regge su ogni superficie, anche sopra il riempimento dei controlli
  const worst = [
    ...sampleGradient(from, to, 5),
    side,
    panel,
    raised,
    mix(raised, k, 0.14),
    mix(side, k, 0.08),
    mix(from, k, 0.08),
  ];
  const reach = (c: string, min: number, over: readonly string[] = worst) => {
    let o = c;
    for (let i = 0; i < 30 && minContrastAgainstSamples(o, over) < min; i++) o = mix(o, ink, 0.07);
    return o;
  };
  const ink2 = reach(mix(ink, to, 0.42), 4.6);
  const ok = reach(light ? '#157F3C' : '#3ECF73', 4.5);
  const warn = reach(light ? '#8F5F00' : '#F2BD3F', 4.5);
  const err = reach(light ? '#C41F33' : '#FF6B72', 4.5);
  const warnBg = mix(panel, warn, 0.12);
  const errBg = mix(panel, err, 0.12);
  const rgba = (a: number) => (light ? `rgb(0 0 0 / ${a})` : `rgb(255 255 255 / ${a})`);
  const vars: Record<string, string> = {
    '--from': from,
    '--to': to,
    '--canvas': `linear-gradient(${angleDeg}deg, ${from}, ${to})`,
    '--ink': ink,
    '--on-ink': light ? '#FFFFFF' : DARK_ON_INK,
    '--ink-2': ink2,
    '--ink-3': mix(ink, to, light ? 0.5 : 0.52),
    '--m-side': side,
    '--m-panel': panel,
    '--m-raised': raised,
    '--m-now': light ? '#FFFFFF' : mix(to, k, 0.085),
    '--m-log': light ? mix(to, k, 0.035) : mix(to, '#000000', 0.35),
    '--m-bar': `${from}d9`,
    '--m-pop': `${raised}ee`,
    '--scrim': light ? 'rgb(20 20 24 / .28)' : 'rgb(0 0 0 / .55)',
    '--line': light ? 'rgb(0 0 0 / .09)' : 'rgb(255 255 255 / .085)',
    '--line-2': light ? 'rgb(0 0 0 / .16)' : 'rgb(255 255 255 / .18)',
    '--hover': light ? 'rgb(0 0 0 / .04)' : 'rgb(255 255 255 / .05)',
    '--fill-0': rgba(light ? 0.032 : 0.045),
    '--fill': rgba(light ? 0.06 : 0.085),
    '--fill-2': rgba(light ? 0.1 : 0.13),
    '--fill-3': rgba(light ? 0.17 : 0.22),
    '--thumb': light ? '#FFFFFF' : mix(to, k, 0.3),
    '--shadow': light
      ? '0 0 0 .5px rgb(0 0 0 / .12), 0 18px 50px -8px rgb(0 0 0 / .24), 0 4px 12px rgb(0 0 0 / .06)'
      : '0 0 0 1px rgb(255 255 255 / .09), 0 24px 60px -8px rgb(0 0 0 / .7), 0 4px 14px rgb(0 0 0 / .3)',
    '--vram': light ? '#2F6BF0' : '#5C94FF',
    '--ram': light ? '#A637BD' : '#C865DC',
    '--ssd': light ? '#C96A0A' : '#E8953A',
    '--ok': ok,
    '--ok-fill': light ? '#2AA556' : '#2FAE5D',
    '--warn': warn,
    '--err': err,
    '--err-fill': '#CF2F3D',
    '--focus': light ? '#2F6BF0' : '#7EAAFF',
    '--chev': `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%23${ink2.slice(1)}' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M8 9.500L12 5.500l4 4M8 14.500l4 4 4-4'/%3E%3C/svg%3E")`,
  };
  return {
    vars,
    ink,
    ink2,
    panel,
    raised,
    side,
    selected,
    warnBg,
    errBg,
    warnInk: reach(warn, 4.5, [...worst, warnBg]),
    errInk: reach(err, 4.5, [...worst, errBg]),
    min: Math.min(minContrastAgainstSamples(ink, worst), minContrastAgainstSamples(ink2, worst)),
  };
}

/** Porting di `calcolaTema()`: scurisce (o schiarisce) i colori troppo medi finché il testo regge. */
function calcolaTema(rawFrom: string, rawTo: string, angleDeg: number) {
  const light = relativeLuminance(rawFrom) > 0.35;
  let from = rawFrom;
  let to = rawTo;
  let alpha = 0;
  let t = temaDa(from, to, angleDeg, light);
  for (let k = 1; k <= 24 && t.min < 4.5; k++) {
    alpha = k * 0.04;
    const toward = light ? '#FFFFFF' : '#000000';
    from = mixHex(rawFrom, toward, alpha);
    to = mixHex(rawTo, toward, alpha);
    t = temaDa(from, to, angleDeg, light);
  }
  return { ...t, light, from, to, alpha: Number(alpha.toFixed(2)) };
}

const bestInk = (bg: string) =>
  contrastRatio('#FFFFFF', bg) >= contrastRatio(DARK_ON_INK, bg) ? '#FFFFFF' : DARK_ON_INK;

function buildResolvedTheme(params: {
  id: string;
  name: string;
  isCustom: boolean;
  from: string;
  to: string;
  angleDeg: number;
}): ResolvedTheme {
  const rawFrom = normalizeHex(params.from, DEFAULT_CUSTOM_THEME.from);
  const rawTo = normalizeHex(params.to, DEFAULT_CUSTOM_THEME.to);
  const angleDeg = Number.isFinite(params.angleDeg) ? params.angleDeg : DEFAULT_CUSTOM_THEME.angleDeg;
  const t = calcolaTema(rawFrom, rawTo, angleDeg);
  const v = t.vars;
  const polarity: ThemePolarity = t.light ? 'light' : 'dark';

  const inkPrimary = t.ink;
  const inkSecondary = mixHex(t.ink2, t.ink, 0.3);
  const inkMuted = t.ink2;
  const surfaceHex = t.panel;
  const surface2Hex = t.raised;
  const railHex = t.side;
  const libraryHex = t.side;
  const selectedRowHex = t.selected;
  const chamberHex = v['--m-log']; // fondo del terminale e della camera

  const accentDecode = v['--vram'];
  const accentPrefill = v['--ram'];
  const accentDecodeInk = bestInk(accentDecode);
  const accentPrefillInk = bestInk(accentPrefill);
  const accentOk = v['--ok'];
  const accentWarn = v['--warn'];
  const accentErr = v['--err'];
  const btnPrimaryBg = inkPrimary;
  const btnPrimaryInk = v['--on-ink'];

  const soft = (hex: string) => rgbToRgbaString(hex, t.light ? 0.12 : 0.16);
  const cssVars: Record<string, string> = {
    ...v,
    // Alias legacy usati da FlowChamber, camera e XtermPane
    '--grad-from': t.from,
    '--grad-to': t.to,
    '--grad-raw-from': rawFrom,
    '--grad-raw-to': rawTo,
    '--grad-angle': `${angleDeg}deg`,
    '--bg-app': v['--canvas'],
    '--bg-canvas': t.from,
    '--bg-rail': railHex,
    '--bg-library': libraryHex,
    '--bg-surface': surfaceHex,
    '--bg-surface-2': surface2Hex,
    '--bg-elevated': surface2Hex,
    '--bg-chamber': chamberHex,
    '--bg-hover': v['--hover'],
    '--bg-selected': selectedRowHex,
    '--border-hairline': v['--line'],
    '--border-strong': v['--line-2'],
    '--ink-primary': inkPrimary,
    '--ink-secondary': inkSecondary,
    '--ink-muted': inkMuted,
    '--btn-primary-bg': btnPrimaryBg,
    '--btn-primary-ink': btnPrimaryInk,
    '--btn-primary-hover': mixHex(btnPrimaryBg, t.to, 0.12),
    '--bar-primary': inkPrimary,
    '--bar-secondary': inkMuted,
    '--sparkline-stroke': accentDecode,
    '--focus-ring': v['--focus'],
    '--accent-decode': accentDecode,
    '--accent-decode-ink': accentDecodeInk,
    '--accent-decode-soft': soft(accentDecode),
    '--accent-prefill': accentPrefill,
    '--accent-prefill-ink': accentPrefillInk,
    '--accent-prefill-soft': soft(accentPrefill),
    '--accent-ok': accentOk,
    '--accent-warn': accentWarn,
    '--accent-warn-ink': t.warnInk,
    '--accent-warn-soft': t.warnBg,
    '--accent-err': accentErr,
    '--accent-err-ink': t.errInk,
    '--accent-err-soft': t.errBg,
  };

  const backgrounds = [
    ...sampleGradient(t.from, t.to, 5),
    railHex,
    surfaceHex,
    surface2Hex,
    selectedRowHex,
    chamberHex,
  ];
  const minPrimaryContrast = minContrastAgainstSamples(inkPrimary, backgrounds);
  const minSecondaryContrast = minContrastAgainstSamples(inkSecondary, backgrounds);
  const minMutedContrast = minContrastAgainstSamples(inkMuted, backgrounds);
  const minAccentButtonContrast = Math.min(
    contrastRatio(accentDecodeInk, accentDecode),
    contrastRatio(accentPrefillInk, accentPrefill),
    contrastRatio(btnPrimaryInk, btnPrimaryBg),
  );
  const minWarnContrast = minContrastAgainstSamples(t.warnInk, [t.warnBg, surfaceHex, libraryHex]);
  const minErrContrast = minContrastAgainstSamples(t.errInk, [t.errBg, surfaceHex, libraryHex]);
  const minOverallContrast = Math.min(
    minPrimaryContrast,
    minSecondaryContrast,
    minMutedContrast,
    minAccentButtonContrast,
    minWarnContrast,
    minErrContrast,
  );
  const rawMinPrimaryContrast = minContrastAgainstSamples(inkPrimary, sampleGradient(rawFrom, rawTo, 5));
  const round = (n: number) => Math.floor(n * 100) / 100;

  return {
    id: params.id,
    name: params.name,
    isCustom: params.isCustom,
    polarity,
    rawFrom,
    rawTo,
    from: t.from,
    to: t.to,
    angleDeg,
    surfaceHex,
    surface2Hex,
    railHex,
    libraryHex,
    selectedRowHex,
    chamberHex,
    inkPrimary,
    inkSecondary,
    inkMuted,
    accentDecode,
    accentDecodeInk,
    accentPrefill,
    accentPrefillInk,
    accentOk,
    accentWarn,
    accentWarnInk: t.warnInk,
    accentWarnBg: t.warnBg,
    accentErr,
    accentErrInk: t.errInk,
    accentErrBg: t.errBg,
    cssVars,
    contrast: {
      minPrimaryContrast: round(minPrimaryContrast),
      minSecondaryContrast: round(minSecondaryContrast),
      minMutedContrast: round(minMutedContrast),
      minAccentButtonContrast: round(minAccentButtonContrast),
      minWarnContrast: round(minWarnContrast),
      minErrContrast: round(minErrContrast),
      minOverallContrast: round(minOverallContrast),
      rawMinPrimaryContrast: round(rawMinPrimaryContrast),
      veilApplied: t.alpha > 0,
      veilAlpha: t.alpha,
      passesAA: minOverallContrast >= 4.5,
    },
  };
}

export function resolvePresetTheme(presetId: string): ResolvedTheme {
  const def = THEME_PRESETS.find((p) => p.id === presetId) ?? THEME_PRESETS[0];
  return buildResolvedTheme({
    id: def.id,
    name: def.name,
    isCustom: false,
    from: def.from,
    to: def.to,
    angleDeg: def.angleDeg,
  });
}

export function resolveCustomTheme(custom: { from: string; to: string; angleDeg: number }): ResolvedTheme {
  return buildResolvedTheme({
    id: 'custom',
    name: 'Personalizzato',
    isCustom: true,
    from: custom.from,
    to: custom.to,
    angleDeg: custom.angleDeg,
  });
}

export function resolveAppTheme(themeSetting: AppSettings['theme']): ResolvedTheme {
  if (themeSetting.preset === 'custom' && themeSetting.custom !== null) {
    return resolveCustomTheme(themeSetting.custom);
  }
  return resolvePresetTheme(themeSetting.preset);
}

export function applyThemeToDocument(
  theme: ResolvedTheme,
  doc: Document = document,
  options: { reducedMotion?: boolean } = {},
): void {
  const root = doc.documentElement;
  root.dataset.theme = theme.id;
  root.dataset.polarity = theme.polarity;
  root.style.colorScheme = theme.polarity;
  if (options.reducedMotion !== undefined) {
    root.dataset.moto = options.reducedMotion ? 'reduced' : '';
    root.dataset.reducedMotion = String(options.reducedMotion);
  }
  for (const [key, value] of Object.entries(theme.cssVars)) {
    root.style.setProperty(key, value);
  }
}
