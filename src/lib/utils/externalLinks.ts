import { openUrl } from '@tauri-apps/plugin-opener';

/**
 * Apertura dei link esterni (oggi: quelli stampati nel terminale).
 *
 * Nell'app desktop si apre il browser di sistema (plugin opener, limitato a http e https dalle
 * capacità di Tauri): una pagina remota non deve finire in una finestra della webview.
 */

/** Restituisce l'URL normalizzato se è http o https, altrimenti null. */
export function safeHttpUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * `false` = non è stato aperto: chi chiama deve offrire un ripiego (copia). Nell'app la risposta
 * del sistema arriva dopo: se l'apertura fallisce l'indirizzo finisce negli appunti.
 */
export function openExternalLink(url: string): boolean {
  const safe = safeHttpUrl(url);
  if (safe === null) return false;
  if ('__TAURI_INTERNALS__' in window) {
    void openUrl(safe).catch(() => navigator.clipboard.writeText(safe).catch(() => undefined));
  } else {
    window.open(safe, '_blank', 'noopener,noreferrer');
  }
  return true;
}
