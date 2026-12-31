/**
 * Comandi della barra del titolo integrata. Fuori da Tauri (browser, test) non fanno nulla.
 * La chiusura usa `close()`, mai `destroy()`: passa da `CloseRequested` in desktop.rs (docs/CHIUSURA.md).
 */
export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function currentWindow() {
  if (!isTauriDesktop()) return null;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return getCurrentWindow();
  } catch {
    return null;
  }
}

export async function minimizeWindow(): Promise<void> {
  const win = await currentWindow();
  await win?.minimize().catch(() => {});
}

/** Restituisce lo stato dopo il cambio. */
export async function toggleMaximizeWindow(): Promise<boolean> {
  const win = await currentWindow();
  await win?.toggleMaximize().catch(() => {});
  return getWindowMaximized();
}

/** In Tauri chiude la finestra passando dal core; in browser restituisce 'web'. */
export async function requestWindowClose(): Promise<'tauri' | 'web'> {
  const win = await currentWindow();
  if (!win) return 'web';
  await win.close();
  return 'tauri';
}

export async function getWindowMaximized(): Promise<boolean> {
  const win = await currentWindow();
  return win ? win.isMaximized().catch(() => false) : false;
}

/** Avvisa subito e a ogni ridimensionamento; restituisce la funzione per smettere. */
export async function subscribeWindowMaximized(
  cb: (maximized: boolean) => void,
): Promise<() => void> {
  const win = await currentWindow();
  if (!win) return () => {};
  const notify = () => void getWindowMaximized().then(cb);
  try {
    const unlisten = await win.onResized(notify);
    notify();
    return unlisten;
  } catch {
    return () => {};
  }
}
