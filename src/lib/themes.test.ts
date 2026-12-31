import { describe, expect, it } from 'vitest';
import {
  applyThemeToDocument,
  contrastRatio,
  DEFAULT_THEME_PRESET,
  hexToRgb,
  minContrastAgainstSamples,
  resolveAppTheme,
  resolveCustomTheme,
  resolvePresetTheme,
  sampleGradient,
  THEME_PRESETS,
} from './themes';

describe('Sistema Temi e Contrasto WCAG AA', () => {
  it('include 8 temi predefiniti distinti con Banco di prova predefinito e almeno 2 chiari', () => {
    expect(THEME_PRESETS).toHaveLength(8);
    expect(THEME_PRESETS[0].id).toBe(DEFAULT_THEME_PRESET);
    expect(THEME_PRESETS[0].name).toBe('Banco di prova');

    const lights = THEME_PRESETS.filter((t) => t.polarity === 'light');
    expect(lights.length).toBeGreaterThanOrEqual(2);

    // Verifica che i temi scuri non si somiglino tutti (distanza RGB reale sui colori di gradiente)
    const darks = THEME_PRESETS.filter((t) => t.polarity === 'dark');
    for (let i = 0; i < darks.length; i++) {
      for (let j = i + 1; j < darks.length; j++) {
        const a = hexToRgb(darks[i].from);
        const b = hexToRgb(darks[j].from);
        const dist = Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
        expect(dist, `Temi troppo simili: ${darks[i].id} vs ${darks[j].id}`).toBeGreaterThan(22);
      }
    }
  });

  it('garantisce WCAG AA (>= 4,5:1) su tutti gli 8 temi predefiniti per primario, secondario, attenuato e avvisi', () => {
    for (const preset of THEME_PRESETS) {
      const theme = resolvePresetTheme(preset.id);
      const gradSamples = sampleGradient(theme.from, theme.to, 5);
      const allBgs = [
        ...gradSamples,
        theme.railHex,
        theme.libraryHex,
        theme.surfaceHex,
        theme.surface2Hex,
        theme.selectedRowHex,
        theme.chamberHex,
      ];

      expect(theme.contrast.passesAA, `Preset ${preset.id}`).toBe(true);
      expect(theme.contrast.veilApplied, `Preset ${preset.id} non deve richiedere velo`).toBe(false);
      expect(minContrastAgainstSamples(theme.inkPrimary, allBgs)).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.inkSecondary, allBgs)).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.inkMuted, allBgs)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.accentDecodeInk, theme.accentDecode)).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.inkPrimary, [theme.selectedRowHex]), `${preset.id} active row primary`).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.inkSecondary, [theme.selectedRowHex]), `${preset.id} active row secondary`).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.inkMuted, [theme.selectedRowHex]), `${preset.id} active row muted`).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.accentWarnInk, [theme.accentWarnBg, theme.surfaceHex])).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.accentErrInk, [theme.accentErrBg, theme.surfaceHex])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('corregge e garantisce WCAG AA (>= 4,5:1) sui casi estremi della revisione (#000000->#FFFFFF e #808080->#808080)', () => {
    const extremes: Array<{ name: string; from: string; to: string; angleDeg: number }> = [
      { name: 'nero-bianco', from: '#000000', to: '#FFFFFF', angleDeg: 135 },
      { name: 'bianco-nero', from: '#FFFFFF', to: '#000000', angleDeg: 45 },
      { name: 'grigio-uniforme', from: '#808080', to: '#808080', angleDeg: 90 },
      { name: 'giallo-ciano', from: '#FFFF00', to: '#00FFFF', angleDeg: 120 },
      { name: 'rosso-blu', from: '#FF0000', to: '#0000FF', angleDeg: 180 },
      { name: 'chiarissimo', from: '#FFFFFF', to: '#EEEEEE', angleDeg: 135 },
      { name: 'scurissimo', from: '#000000', to: '#111111', angleDeg: 135 },
      { name: 'grigi-medi', from: '#707070', to: '#949494', angleDeg: 160 },
    ];

    for (const c of extremes) {
      const theme = resolveCustomTheme(c);
      const gradSamples = sampleGradient(theme.from, theme.to, 5);
      const allBgs = [
        ...gradSamples,
        theme.railHex,
        theme.libraryHex,
        theme.surfaceHex,
        theme.surface2Hex,
        theme.selectedRowHex,
        theme.chamberHex,
      ];

      expect(theme.contrast.passesAA, `Custom ${c.name} deve superare AA`).toBe(true);
      expect(theme.contrast.minOverallContrast, `Custom ${c.name}`).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.inkPrimary, allBgs), `${c.name} primary`).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.inkSecondary, allBgs), `${c.name} secondary`).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.inkMuted, allBgs), `${c.name} muted`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(theme.accentDecodeInk, theme.accentDecode), `${c.name} button`).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.accentWarnInk, [theme.accentWarnBg, theme.surfaceHex]), `${c.name} warn`).toBeGreaterThanOrEqual(4.5);
      expect(minContrastAgainstSamples(theme.accentErrInk, [theme.accentErrBg, theme.surfaceHex]), `${c.name} err`).toBeGreaterThanOrEqual(4.5);
    }

    // Conferma esplicita che #000000->#FFFFFF attiva il velo correttivo anziché fingere AA
    const bw = resolveCustomTheme({ from: '#000000', to: '#FFFFFF', angleDeg: 135 });
    expect(bw.contrast.rawMinPrimaryContrast).toBeLessThan(2);
    expect(bw.contrast.veilApplied).toBe(true);
    expect(bw.contrast.minOverallContrast).toBeGreaterThanOrEqual(4.5);

    const gray = resolveCustomTheme({ from: '#808080', to: '#808080', angleDeg: 135 });
    expect(gray.contrast.veilApplied).toBe(true);
    expect(gray.contrast.minMutedContrast).toBeGreaterThanOrEqual(4.5);
  });

  it('rispetta il contratto AppSettings.theme per preset vs custom', () => {
    const customObj = { from: '#123456', to: '#654321', angleDeg: 120 };
    const resolvedCustom = resolveAppTheme({ preset: 'custom', custom: customObj });
    expect(resolvedCustom.isCustom).toBe(true);
    expect(resolvedCustom.id).toBe('custom');

    // Con preset selezionato ma custom preservato, prevale il preset
    const resolvedPreset = resolveAppTheme({ preset: 'carta-svizzera', custom: customObj });
    expect(resolvedPreset.isCustom).toBe(false);
    expect(resolvedPreset.id).toBe('carta-svizzera');
    expect(resolvedPreset.polarity).toBe('light');
  });

  it('mantiene decode distinto da errore e da pronto in tutti i preset e nei temi personalizzati', () => {
    const rgbDist = (hexA: string, hexB: string) => {
      const a = hexToRgb(hexA);
      const b = hexToRgb(hexB);
      return Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);
    };

    const resolvedAll = [
      ...THEME_PRESETS.map((p) => resolvePresetTheme(p.id)),
      resolveCustomTheme({ from: '#000000', to: '#FFFFFF', angleDeg: 135 }),
      resolveCustomTheme({ from: '#808080', to: '#808080', angleDeg: 90 }),
      resolveCustomTheme({ from: '#0E3525', to: '#08120E', angleDeg: 148 }),
      resolveCustomTheme({ from: '#3F1426', to: '#13090E', angleDeg: 132 }),
      resolveCustomTheme({ from: '#FF0000', to: '#0000FF', angleDeg: 180 }),
      resolveCustomTheme({ from: '#00FF00', to: '#004400', angleDeg: 120 }),
    ];

    for (const theme of resolvedAll) {
      expect(theme.accentDecode, `${theme.id}: decode != err`).not.toBe(theme.accentErr);
      expect(theme.accentDecode, `${theme.id}: decode != ok`).not.toBe(theme.accentOk);
      expect(theme.accentOk, `${theme.id}: ok != err`).not.toBe(theme.accentErr);
      expect(rgbDist(theme.accentDecode, theme.accentErr), `${theme.id}: distanza decode/err`).toBeGreaterThanOrEqual(45);
      expect(rgbDist(theme.accentDecode, theme.accentOk), `${theme.id}: distanza decode/ok`).toBeGreaterThanOrEqual(45);
    }
  });

  const PROTOTYPE_TOKENS = [
    'from', 'to', 'canvas', 'ink', 'on-ink', 'ink-2', 'ink-3', 'm-side', 'm-panel', 'm-raised', 'm-now',
    'm-log', 'm-bar', 'm-pop', 'scrim', 'line', 'line-2', 'hover', 'fill-0', 'fill', 'fill-2', 'fill-3',
    'thumb', 'shadow', 'vram', 'ram', 'ssd', 'ok', 'ok-fill', 'warn', 'err', 'err-fill', 'focus', 'chev',
  ];

  it('emette tutti i token del prototipo, gli alias legacy e colori sorgente fissi per polarità', () => {
    for (const preset of THEME_PRESETS) {
      const theme = resolvePresetTheme(preset.id);
      const v = theme.cssVars;
      for (const token of PROTOTYPE_TOKENS) expect(v[`--${token}`], `${preset.id} --${token}`).toBeTruthy();
      const light = theme.polarity === 'light';
      expect(theme.polarity).toBe(preset.polarity);
      expect(v['--vram']).toBe(light ? '#2F6BF0' : '#5C94FF');
      expect(v['--ram']).toBe(light ? '#A637BD' : '#C865DC');
      expect(v['--ssd']).toBe(light ? '#C96A0A' : '#E8953A');
      expect(v['--accent-decode']).toBe(v['--vram']);
      expect(v['--accent-prefill']).toBe(v['--ram']);
      expect(v['--accent-ok']).toBe(v['--ok']);
      expect(new Set(['--vram', '--ram', '--ssd', '--ok', '--err'].map((k) => v[k])).size).toBe(5);
      for (const k of ['--ink-2', '--ok', '--warn', '--err']) {
        const bgs = [...sampleGradient(theme.from, theme.to, 5), v['--m-side'], v['--m-panel'], v['--m-raised']];
        expect(minContrastAgainstSamples(v[k], bgs), `${preset.id} ${k}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('applica variabili, colorScheme e movimento ridotto al documento', () => {
    const props: Record<string, string> = {};
    const root = {
      dataset: {} as Record<string, string>,
      style: { colorScheme: '', setProperty: (k: string, value: string) => (props[k] = value) },
    };
    const theme = resolvePresetTheme('carta-svizzera');
    applyThemeToDocument(theme, { documentElement: root } as unknown as Document, { reducedMotion: true });
    expect(props).toEqual(theme.cssVars);
    expect(root.style.colorScheme).toBe('light');
    expect(root.dataset.moto).toBe('reduced');
    expect(root.dataset.reducedMotion).toBe('true');
  });
});
