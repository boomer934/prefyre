import { untrack } from 'svelte';
import type { Attachment } from 'svelte/attachments';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

export interface FocusTrapOptions {
  active?: boolean;
  onEscape?: () => void;
}

const activeTraps: HTMLElement[] = [];

/**
 * Attachment Svelte per intrappolare il focus tastiera dentro un dialogo modale,
 * spostare il focus iniziale all'apertura, gestire Esc e ripristinare il focus precedente alla chiusura.
 * Le opzioni si passano come funzione: vengono lette al momento dell'evento, così un cambio di
 * callback non riavvia la trappola né sposta il focus.
 */
/** Ultimo elemento che ha avuto il fuoco: a chi tornare quando si chiude un foglio. */
let lastFocused: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (ev) => {
    const target = ev.target as HTMLElement;
    if (!target.closest('[aria-modal="true"], .caption')) lastFocused = target;
  });
}

export function focusTrap(getOptions: () => FocusTrapOptions = () => ({})): Attachment<HTMLElement> {
  return (node) => {
    const opts = (): FocusTrapOptions => untrack(getOptions);
    // il contenuto dietro può essere già `inert` e aver perso il fuoco: vale l'ultimo comando che l'ha avuto
    const active =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    // i comandi della finestra (`.caption`) non sono un posto a cui tornare
    const previouslyFocused =
      active && active !== document.body && !active.closest('.caption') ? active : lastFocused;

    activeTraps.push(node);

    function focusInitial(): void {
      if (!(opts().active ?? true)) return;
      const focusables = getFocusableElements(node);
      const preferred = node.querySelector<HTMLElement>('[data-autofocus]');
      if (preferred && !preferred.hasAttribute('disabled')) {
        preferred.focus();
        return;
      }
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        node.setAttribute('tabindex', '-1');
        node.focus();
      }
    }

    function handleKeyDown(ev: KeyboardEvent): void {
      if (activeTraps[activeTraps.length - 1] !== node) return;
      const current = opts();
      if (!(current.active ?? true)) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        current.onEscape?.();
        return;
      }
      if (ev.key !== 'Tab') return;

      const focusables = getFocusableElements(node);
      if (focusables.length === 0) {
        ev.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const focused = document.activeElement as HTMLElement | null;

      if (ev.shiftKey) {
        if (!focused || focused === first || !node.contains(focused)) {
          ev.preventDefault();
          last.focus();
        }
      } else if (!focused || focused === last || !node.contains(focused)) {
        ev.preventDefault();
        first.focus();
      }
    }

    focusInitial();
    const raf = requestAnimationFrame(() => {
      if (!node.contains(document.activeElement)) {
        focusInitial();
      }
    });
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', handleKeyDown);
      const idx = activeTraps.lastIndexOf(node);
      if (idx >= 0) activeTraps.splice(idx, 1);
      // dopo l'aggiornamento della pagina: prima va tolto `inert` da ciò che sta dietro
      queueMicrotask(() => {
        const topTrap = activeTraps[activeTraps.length - 1];
        if (
          previouslyFocused?.isConnected &&
          (!topTrap || topTrap.contains(previouslyFocused))
        ) {
          previouslyFocused.focus();
        }
      });
    };
  };
}
