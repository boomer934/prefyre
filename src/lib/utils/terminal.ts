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
  const bg = theme.chamberHex;
  const fg = theme.inkPrimary;
  const cursor = theme.accentDecode;
  const selectionBg = isDark ? mixHex(theme.accentDecode, bg, 0.65) : mixHex(theme.accentDecode, bg, 0.72);

  return {
    background: bg,
    foreground: fg,
    cursor,
    cursorAccent: theme.accentDecodeInk,
    selectionBackground: selectionBg,
    selectionForeground: fg,
    black: isDark ? '#141312' : '#1E211F',
    red: theme.accentErr,
    green: theme.accentOk,
    yellow: theme.accentDecode,
    blue: theme.accentPrefill,
    magenta: isDark ? '#D29BFF' : '#7B2CBF',
    cyan: theme.accentPrefill,
    white: isDark ? '#EAE4DA' : '#4A514C',
    brightBlack: theme.inkMuted,
    brightRed: theme.accentErrInk,
    brightGreen: theme.accentOk,
    brightYellow: theme.accentWarnInk,
    brightBlue: theme.accentPrefill,
    brightMagenta: isDark ? '#E2B8FF' : '#6A1FB0',
    brightCyan: theme.accentPrefill,
    brightWhite: isDark ? '#FFFFFF' : '#111211',
  };
}
