import type { ITheme } from '@xterm/xterm';
import type { ResolvedTheme } from '../themes';
import { mixHex } from '../themes';

/** Dimensioni chieste al core in open_harness: valgono finché il riquadro non le misura. */
export const TERMINAL_COLS = 110;
export const TERMINAL_ROWS = 30;

/** Decodifica base64 in Uint8Array byte-safe (senza alterare byte binari o UTF-8 multi-byte). */
export function decodeBase64ToBytes(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0);
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/** Codifica Uint8Array o stringa UTF-8 in base64 byte-safe. */
export function encodeBytesToBase64(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

/** Deriva i colori del terminale xterm.js dal tema attivo, rispettando polarità e contrasto. */
export function buildXtermTheme(theme: ResolvedTheme): ITheme {
  const isDark = theme.polarity === 'dark';
  const vars = theme.cssVars;
  const fg = vars['--ink'];
  const blue = vars['--vram'];
  const selectionBg = isDark
    ? mixHex(theme.surface2Hex, '#FFFFFF', 0.14)
    : mixHex(theme.surface2Hex, '#09090B', 0.12);

  return {
    background: vars['--m-log'],
    foreground: fg,
    cursor: blue,
    cursorAccent: theme.accentDecodeInk,
    selectionBackground: selectionBg,
    selectionForeground: fg,
    black: isDark ? '#111113' : '#18181B',
    red: theme.accentErr,
    green: theme.accentOk,
    yellow: theme.accentWarn,
    blue,
    magenta: isDark ? '#C084FC' : '#7E22CE',
    cyan: blue,
    white: isDark ? '#E4E4E7' : '#52525B',
    brightBlack: vars['--ink-2'],
    brightRed: theme.accentErrInk,
    brightGreen: theme.accentOk,
    brightYellow: theme.accentWarnInk,
    brightBlue: blue,
    brightMagenta: isDark ? '#D8B4FE' : '#6B21A8',
    brightCyan: blue,
    brightWhite: isDark ? '#FAFAFA' : '#09090B',
  };
}
