/**
 * Istanze xterm che vivono quanto la sessione, non quanto il riquadro.
 *
 * Il riquadro (XtermPane) attacca e stacca il contenitore: l'istanza resta, continua a ricevere i
 * dati e a rispondere alle domande del programma, e conserva i modi mandati una sola volta
 * (incolla protetto, schermo alternativo). Si distrugge solo quando la sessione viene chiusa.
 */
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import '@xterm/xterm/css/xterm.css';
import type { TerminalSession } from '../contract';
import type { ResolvedTheme } from '../themes';
import { buildXtermTheme, TERMINAL_COLS, TERMINAL_ROWS } from '../utils/terminal';

const SCROLLBACK_LINES = 2500;

/** Azioni che dipendono dal riquadro visibile in quel momento. */
export interface TerminalUi {
  openSearch(): void;
  copy(): void;
  paste(): void;
  openLink(uri: string): void;
}

export interface TerminalView {
  readonly term: Terminal;
  readonly search: SearchAddon;
  ui: TerminalUi | null;
  /** attacca il contenitore al riquadro; la funzione restituita lo stacca senza distruggere nulla */
  mount(host: HTMLElement): () => void;
}

export interface TerminalRegistry {
  ensure(session: TerminalSession): TerminalView;
  /** allinea le istanze alle sessioni aperte e al tema; restituisce quante istanze restano */
  sync(sessions: readonly TerminalSession[], theme: ResolvedTheme): number;
  disposeAll(): void;
}

export interface TerminalRegistryDeps {
  attach: (id: string, sink: (bytes: Uint8Array) => void) => () => void;
  write: (id: string, data: string) => void;
  resize: (id: string, cols: number, rows: number) => void;
  theme: () => ResolvedTheme;
}

interface Entry extends TerminalView {
  alive: boolean;
  dispose(): void;
}

export function createTerminalRegistry(deps: TerminalRegistryDeps): TerminalRegistry {
  const entries = new Map<string, Entry>();

  function create(session: TerminalSession): Entry {
    const id = session.id;
    const element = document.createElement('div');
    element.style.cssText = 'flex:1 1 auto;min-width:0;min-height:0;overflow:hidden';
    let opened = false;

    const term = new Terminal({
      cols: TERMINAL_COLS,
      rows: TERMINAL_ROWS,
      fontFamily: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.35,
      cursorBlink: true,
      scrollback: SCROLLBACK_LINES,
      theme: buildXtermTheme(deps.theme()),
      // Senza questo xterm chiede conferma in inglese e apre da sé; restano solo http e https
      linkHandler: {
        activate: (_event, uri) => entry.ui?.openLink(uri),
        allowNonHttpProtocols: false,
      },
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(search);

    // Ctrl+F (ricerca), Ctrl+Shift+C (copia), Ctrl+Shift+V (incolla)
    term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
      if (ev.type !== 'keydown' || !entry.ui || !(ev.ctrlKey || ev.metaKey)) return true;
      const key = ev.key.toLowerCase();
      let action: (() => void) | null = null;
      if (key === 'f') action = entry.ui.openSearch;
      else if (ev.shiftKey && key === 'c') action = entry.ui.copy;
      else if (ev.shiftKey && key === 'v') action = entry.ui.paste;
      if (!action) return true;
      ev.preventDefault();
      action();
      return false;
    });

    term.onData((data) => {
      if (entry.alive) deps.write(id, data);
    });

    function doFit(): void {
      if (element.clientWidth < 40 || element.clientHeight < 40) return;
      try {
        fit.fit();
        deps.resize(id, term.cols, term.rows);
      } catch {
        // Ignora resize durante transizioni
      }
    }

    let detachData: () => void = () => {};
    const entry: Entry = {
      term,
      search,
      ui: null,
      alive: session.alive,
      mount(host) {
        host.appendChild(element);
        // open() misura i caratteri: va fatto la prima volta che il contenitore è nel documento
        if (!opened) {
          term.open(element);
          opened = true;
        } else {
          term.refresh(0, term.rows - 1);
        }
        let frame = requestAnimationFrame(doFit);
        const ro = new ResizeObserver(() => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(doFit);
        });
        ro.observe(element);
        return () => {
          cancelAnimationFrame(frame);
          ro.disconnect();
          element.remove();
        };
      },
      dispose() {
        detachData();
        element.remove();
        term.dispose();
      },
    };
    // Consegna i byte arrivati prima che l'istanza esistesse, poi riceve direttamente
    detachData = deps.attach(id, (bytes) => term.write(bytes));
    return entry;
  }

  function ensureEntry(session: TerminalSession): Entry {
    let entry = entries.get(session.id);
    if (!entry) {
      entry = create(session);
      entries.set(session.id, entry);
    }
    entry.alive = session.alive;
    return entry;
  }

  return {
    ensure: ensureEntry,
    sync(sessions, theme) {
      const open = new Set(sessions.map((s) => s.id));
      for (const [id, entry] of entries) {
        if (!open.has(id)) {
          entry.dispose();
          entries.delete(id);
        }
      }
      const colors = buildXtermTheme(theme);
      for (const session of sessions) ensureEntry(session).term.options.theme = colors;
      return entries.size;
    },
    disposeAll() {
      for (const entry of entries.values()) entry.dispose();
      entries.clear();
    },
  };
}
