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
 * 8 temi predefiniti a gradiente lineare chiaramente riconoscibili a colpo d'occhio:
 * - Predefinito: Banco di prova
 * - 6 scuri ben distinti (inclusi 4 cromatici decisi/vivaci: Acciaio artico, Forgia di rame, Foresta smeraldo, Blu Prussia, Cremisi vulcanico)
 * - 2 chiari (Carta svizzera, Sabbia solare)
 */
export const THEME_PRESETS: readonly ThemePresetDefinition[] = [
  {
    id: 'banco-di-prova',
    name: 'Banco di prova',
    character: 'Grafite calda e ottone',
    polarity: 'dark',
    from: '#272018',
    to: '#0F0D0B',
    angleDeg: 135,
    accentDecode: '#F0B342',
    accentPrefill: '#49C7B0',
  },
  {
    id: 'acciaio-artico',
    name: 'Acciaio artico',
    character: 'Fiordo ghiaccio e ciano',
    polarity: 'dark',
    from: '#10354A',
    to: '#071521',
    angleDeg: 142,
    accentDecode: '#43E6CD',
    accentPrefill: '#6CBAFF',
  },
  {
    id: 'forgia-rame',
    name: 'Forgia di rame',
    character: 'Terracotta viva e rame',
    polarity: 'dark',
    from: '#4A1F12',
    to: '#160B08',
    angleDeg: 130,
    accentDecode: '#FF9B4F',
    accentPrefill: '#4CD6BA',
  },
  {
    id: 'foresta-smeraldo',
    name: 'Foresta smeraldo',
    character: 'Pino profondo e smeraldo',
    polarity: 'dark',
    from: '#0E3A28',
    to: '#071610',
    angleDeg: 148,
    accentDecode: '#7AE882',
    accentPrefill: '#F3C34B',
  },
  {
    id: 'blu-prussia',
    name: 'Blu Prussia',
    character: 'Blu navale e ambra viva',
    polarity: 'dark',
    from: '#153166',
    to: '#08132B',
    angleDeg: 140,
    accentDecode: '#FFB84C',
    accentPrefill: '#6AC8FF',
  },
  {
    id: 'cremisi-vulcanico',
    name: 'Cremisi vulcanico',
    character: 'Granata vivo e brace',
    polarity: 'dark',
    from: '#4C1328',
    to: '#17080F',
    angleDeg: 132,
    accentDecode: '#FF7D5C',
    accentPrefill: '#F8C652',
  },
  {
    id: 'carta-svizzera',
    name: 'Carta svizzera',
    character: 'Alabastro e segnale',
    polarity: 'light',
    from: '#F7F8F5',
    to: '#D5DFD4',
    angleDeg: 148,
    accentDecode: '#C73312',
    accentPrefill: '#1253B5',
  },
  {
    id: 'sabbia-solare',
    name: 'Sabbia solare',
    character: 'Lino caldo e ottanio',
    polarity: 'light',
    from: '#FDF5E7',
    to: '#DFC7A4',
    angleDeg: 135,
    accentDecode: '#096962',
    accentPrefill: '#B54812',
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

function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }
  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) {
    r = c;
    g = x;
  } else if (hn < 120) {
    r = x;
    g = c;
  } else if (hn < 180) {
    g = c;
    b = x;
  } else if (hn < 240) {
    g = x;
    b = c;
  } else if (hn < 300) {
    r = x;
    b = c;
  } else {
    r = c;
    b = x;
  }
  return {
    r: (r + m) * 255,
    g: (g + m) * 255,
    b: (b + m) * 255,
  };
}

/**
 * Regola un inchiostro lungo l'asse verso il suo estremo (bianco o nero)
 * finché raggiunge almeno `targetCr` su tutti gli sfondi forniti.
 */
function ensureInkContrast(
  baseInk: string,
  targetExtreme: string,
  backgrounds: readonly string[],
  targetCr: number,
): string {
  if (minContrastAgainstSamples(baseInk, backgrounds) >= targetCr) {
    return baseInk;
  }
  for (let i = 1; i <= 40; i++) {
    const candidate = mixHex(baseInk, targetExtreme, i / 40);
    if (minContrastAgainstSamples(candidate, backgrounds) >= targetCr) {
      return candidate;
    }
  }
  return targetExtreme;
}

/**
 * Sceglie l'inchiostro migliore (#121110 oppure #FFFFFF) per testo sopra un accento pieno.
 */
function bestButtonInk(accentHex: string): string {
  const darkInk = '#11100F';
  const lightInk = '#FFFFFF';
  return contrastRatio(darkInk, accentHex) >= contrastRatio(lightInk, accentHex)
    ? darkInk
    : lightInk;
}

/**
 * Garantisce che un colore di accento usato su sfondi abbia almeno `minBgCr` contro lo sfondo
 * E un inchiostro di pulsante leggibile (`>= 4.5:1`).
 */
function calibrateAccent(
  accentHex: string,
  polarity: ThemePolarity,
  backgrounds: readonly string[],
): { accent: string; ink: string } {
  const extreme = polarity === 'dark' ? '#FFFFFF' : '#11100F';
  let current = normalizeHex(accentHex);
  for (let i = 0; i <= 30; i++) {
    const candidate = i === 0 ? current : mixHex(current, extreme, i / 30);
    const bgCr = minContrastAgainstSamples(candidate, backgrounds);
    const ink = bestButtonInk(candidate);
    const btnCr = contrastRatio(ink, candidate);
    if (bgCr >= 4.55 && btnCr >= 4.55) {
      return { accent: candidate, ink };
    }
  }
  current = ensureInkContrast(current, extreme, backgrounds, 4.55);
  return { accent: current, ink: bestButtonInk(current) };
}

function choosePolarity(rawFrom: string, rawTo: string, forcedPolarity?: ThemePolarity): ThemePolarity {
  if (forcedPolarity) return forcedPolarity;
  const samples = sampleGradient(rawFrom, rawTo, 5);
  const darkInkMin = minContrastAgainstSamples('#F5F2EC', samples);
  const lightInkMin = minContrastAgainstSamples('#121413', samples);
  if (Math.abs(darkInkMin - lightInkMin) > 0.35) {
    return lightInkMin > darkInkMin ? 'light' : 'dark';
  }
  const avgLum = (relativeLuminance(rawFrom) + relativeLuminance(rawTo)) / 2;
  return avgLum > 0.32 ? 'light' : 'dark';
}

function buildResolvedTheme(params: {
  id: string;
  name: string;
  isCustom: boolean;
  from: string;
  to: string;
  angleDeg: number;
  polarity?: ThemePolarity;
  accentDecode?: string;
  accentPrefill?: string;
}): ResolvedTheme {
  const rawFrom = normalizeHex(params.from, '#1F1A15');
  const rawTo = normalizeHex(params.to, '#0E0D0C');
  const angleDeg = Number.isFinite(params.angleDeg)
    ? ((Math.round(params.angleDeg) % 360) + 360) % 360
    : 135;

  const polarity = choosePolarity(rawFrom, rawTo, params.polarity);
  const isDark = polarity === 'dark';

  const rawSamples = sampleGradient(rawFrom, rawTo, 5);
  const basePrimary = isDark ? '#F4F0E8' : '#141715';
  const baseSecondary = isDark ? '#C9C2B6' : '#353C37';
  const baseMuted = isDark ? '#A59E92' : '#4C544E';
  const inkExtreme = isDark ? '#FFFFFF' : '#0B0C0B';
  const veilAnchor = isDark ? '#0D0C0B' : '#F6F5F1';

  const rawMinPrimaryContrast = minContrastAgainstSamples(basePrimary, rawSamples);

  // Calcola il minimo velo di stabilizzazione necessario affinché ANCHE il testo primario/secondario/attenuato
  // sia garantito >= 4,5:1 lungo TUTTO il gradiente (es. #000000 -> #FFFFFF o #808080 -> #808080).
  let veilAlpha = 0;
  let effectiveFrom = rawFrom;
  let effectiveTo = rawTo;

  const checkGradientSupportsAA = (fromC: string, toC: string): boolean => {
    const s = sampleGradient(fromC, toC, 5);
    // Verifica che l'inchiostro estremo raggiunga >= 6.5 su ogni punto (lascia margine reale per secondario e attenuato >= 4.5)
    return minContrastAgainstSamples(inkExtreme, s) >= 6.6;
  };

  if (!checkGradientSupportsAA(effectiveFrom, effectiveTo)) {
    for (let step = 1; step <= 44; step++) {
      const alpha = step * 0.02;
      const candFrom = mixHex(rawFrom, veilAnchor, alpha);
      const candTo = mixHex(rawTo, veilAnchor, alpha);
      if (checkGradientSupportsAA(candFrom, candTo)) {
        veilAlpha = Number(alpha.toFixed(2));
        effectiveFrom = candFrom;
        effectiveTo = candTo;
        break;
      }
    }
    if (veilAlpha === 0) {
      veilAlpha = 0.88;
      effectiveFrom = mixHex(rawFrom, veilAnchor, veilAlpha);
      effectiveTo = mixHex(rawTo, veilAnchor, veilAlpha);
    }
  }

  const gradSamples = sampleGradient(effectiveFrom, effectiveTo, 5);
  const midGrad = mixHex(effectiveFrom, effectiveTo, 0.5);

  // Superfici derivate armonicamente dal punto medio del gradiente
  const railHex = isDark ? mixHex(midGrad, '#070707', 0.42) : mixHex(midGrad, '#FFFFFF', 0.46);
  const libraryHex = isDark ? mixHex(midGrad, '#090909', 0.36) : mixHex(midGrad, '#FFFFFF', 0.42);
  const surfaceHex = isDark ? mixHex(midGrad, '#1D1B1A', 0.35) : mixHex(midGrad, '#FFFFFF', 0.64);
  const surface2Hex = isDark ? mixHex(midGrad, '#2A2724', 0.45) : mixHex(midGrad, '#FFFFFF', 0.78);
  const chamberHex = isDark ? mixHex(effectiveTo, '#060606', 0.48) : mixHex(effectiveFrom, '#FFFFFF', 0.52);

  // Accenti: per i preset usa quelli progettati; per custom li deriva armonicamente dalla tinta scelta
  let rawDecode = params.accentDecode;
  let rawPrefill = params.accentPrefill;
  if (!rawDecode || !rawPrefill) {
    const hsl = rgbToHsl(hexToRgb(rawFrom));
    const baseHue = hsl.s < 0.08 ? 38 : (hsl.h + 32) % 360;
    const prefillHue = (baseHue + 148) % 360;
    rawDecode = rgbToHex(hslToRgb(baseHue, isDark ? 0.84 : 0.78, isDark ? 0.63 : 0.38));
    rawPrefill = rgbToHex(hslToRgb(prefillHue, isDark ? 0.72 : 0.76, isDark ? 0.60 : 0.36));
  }

  const decodeCal = calibrateAccent(rawDecode, polarity, [surfaceHex, chamberHex, ...gradSamples]);
  const prefillCal = calibrateAccent(rawPrefill, polarity, [surfaceHex, chamberHex, ...gradSamples]);

  // Riga selezionata/attiva compositata realmente sopra libraryHex (alpha calibrata per AA >= 4,5:1)
  const selectedAlpha = isDark ? 0.14 : 0.12;
  const selectedRowHex = mixHex(libraryHex, decodeCal.accent, selectedAlpha);

  // Verifica che anche le superfici e la riga selezionata abbiano contrasto >= 4,5:1
  const allBackgrounds = [
    ...gradSamples,
    railHex,
    libraryHex,
    surfaceHex,
    surface2Hex,
    selectedRowHex,
    chamberHex,
  ];

  // Calibra i 3 livelli di inchiostro in modo da garantire >= 4,55:1 su TUTTI gli sfondi (gradiente + superfici + riga attiva)
  const inkPrimary = ensureInkContrast(basePrimary, inkExtreme, allBackgrounds, 7.2);
  const inkSecondary = ensureInkContrast(baseSecondary, inkPrimary, allBackgrounds, 5.2);
  const inkMuted = ensureInkContrast(baseMuted, inkPrimary, allBackgrounds, 4.65);

  const accentOk = ensureInkContrast(isDark ? '#6DD486' : '#166F3A', inkExtreme, allBackgrounds, 4.65);

  const accentWarn = isDark ? '#EE9E3C' : '#9C5205';
  const accentWarnBg = isDark ? mixHex(surfaceHex, '#4A2B05', 0.52) : mixHex(surfaceHex, '#FCE8C5', 0.78);
  const accentWarnInk = ensureInkContrast(
    isDark ? '#FFE2B3' : '#572A00',
    inkExtreme,
    [accentWarnBg, surfaceHex, libraryHex, selectedRowHex, ...gradSamples],
    5.6,
  );

  const accentErr = isDark ? '#F06452' : '#B92218';
  const accentErrBg = isDark ? mixHex(surfaceHex, '#4B100D', 0.56) : mixHex(surfaceHex, '#FCDAD7', 0.8);
  const accentErrInk = ensureInkContrast(
    isDark ? '#FFD4CE' : '#6A0E09',
    inkExtreme,
    [accentErrBg, surfaceHex, libraryHex, selectedRowHex, ...gradSamples],
    5.8,
  );

  const borderHairline = isDark
    ? rgbToRgbaString(inkPrimary, 0.12)
    : rgbToRgbaString(inkPrimary, 0.13);
  const borderStrong = isDark
    ? rgbToRgbaString(inkPrimary, 0.24)
    : rgbToRgbaString(inkPrimary, 0.25);
  const hoverBg = isDark
    ? rgbToRgbaString(inkPrimary, 0.06)
    : rgbToRgbaString(inkPrimary, 0.055);
  const selectedBg = selectedRowHex;

  // Calcolo reale del contrasto WCAG (nessun valore hardcoded!)
  const minPrimaryContrast = minContrastAgainstSamples(inkPrimary, allBackgrounds);
  const minSecondaryContrast = minContrastAgainstSamples(inkSecondary, allBackgrounds);
  const minMutedContrast = minContrastAgainstSamples(inkMuted, allBackgrounds);
  const minAccentButtonContrast = Math.min(
    contrastRatio(decodeCal.ink, decodeCal.accent),
    contrastRatio(prefillCal.ink, prefillCal.accent),
  );
  const minWarnContrast = minContrastAgainstSamples(accentWarnInk, [accentWarnBg, surfaceHex, libraryHex]);
  const minErrContrast = minContrastAgainstSamples(accentErrInk, [accentErrBg, surfaceHex, libraryHex]);
  const minOverallContrast = Math.min(
    minPrimaryContrast,
    minSecondaryContrast,
    minMutedContrast,
    minAccentButtonContrast,
    minWarnContrast,
    minErrContrast,
  );

  const cssVars: Record<string, string> = {
    '--grad-from': effectiveFrom,
    '--grad-to': effectiveTo,
    '--grad-raw-from': rawFrom,
    '--grad-raw-to': rawTo,
    '--grad-angle': `${angleDeg}deg`,
    '--bg-app': `linear-gradient(${angleDeg}deg, ${effectiveFrom} 0%, ${effectiveTo} 100%)`,
    '--bg-rail': rgbToRgbaString(railHex, isDark ? 0.86 : 0.88),
    '--bg-library': rgbToRgbaString(libraryHex, isDark ? 0.84 : 0.86),
    '--bg-surface': rgbToRgbaString(surfaceHex, isDark ? 0.88 : 0.90),
    '--bg-surface-2': rgbToRgbaString(surface2Hex, isDark ? 0.94 : 0.96),
    '--bg-chamber': chamberHex,
    '--bg-hover': hoverBg,
    '--bg-selected': selectedBg,
    '--border-hairline': borderHairline,
    '--border-strong': borderStrong,
    '--ink-primary': inkPrimary,
    '--ink-secondary': inkSecondary,
    '--ink-muted': inkMuted,
    '--accent-decode': decodeCal.accent,
    '--accent-decode-ink': decodeCal.ink,
    '--accent-decode-soft': rgbToRgbaString(decodeCal.accent, isDark ? 0.16 : 0.12),
    '--accent-prefill': prefillCal.accent,
    '--accent-prefill-ink': prefillCal.ink,
    '--accent-prefill-soft': rgbToRgbaString(prefillCal.accent, isDark ? 0.16 : 0.12),
    '--accent-ok': accentOk,
    '--accent-warn': accentWarn,
    '--accent-warn-ink': accentWarnInk,
    '--accent-warn-soft': accentWarnBg,
    '--accent-err': accentErr,
    '--accent-err-ink': accentErrInk,
    '--accent-err-soft': accentErrBg,
  };

  return {
    id: params.id,
    name: params.name,
    isCustom: params.isCustom,
    polarity,
    rawFrom,
    rawTo,
    from: effectiveFrom,
    to: effectiveTo,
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
    accentDecode: decodeCal.accent,
    accentDecodeInk: decodeCal.ink,
    accentPrefill: prefillCal.accent,
    accentPrefillInk: prefillCal.ink,
    accentOk,
    accentWarn,
    accentWarnInk,
    accentWarnBg,
    accentErr,
    accentErrInk,
    accentErrBg,
    cssVars,
    contrast: {
      minPrimaryContrast: Number(minPrimaryContrast.toFixed(2)),
      minSecondaryContrast: Number(minSecondaryContrast.toFixed(2)),
      minMutedContrast: Number(minMutedContrast.toFixed(2)),
      minAccentButtonContrast: Number(minAccentButtonContrast.toFixed(2)),
      minWarnContrast: Number(minWarnContrast.toFixed(2)),
      minErrContrast: Number(minErrContrast.toFixed(2)),
      minOverallContrast: Number(minOverallContrast.toFixed(2)),
      rawMinPrimaryContrast: Number(rawMinPrimaryContrast.toFixed(2)),
      veilApplied: veilAlpha > 0,
      veilAlpha,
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
    polarity: def.polarity,
    accentDecode: def.accentDecode,
    accentPrefill: def.accentPrefill,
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

export function applyThemeToDocument(theme: ResolvedTheme, doc: Document = document): void {
  const root = doc.documentElement;
  root.dataset.theme = theme.id;
  root.dataset.polarity = theme.polarity;
  for (const [key, value] of Object.entries(theme.cssVars)) {
    root.style.setProperty(key, value);
  }
}
