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
export function focusTrap(getOptions: () => FocusTrapOptions = () => ({})): Attachment<HTMLElement> {
  return (node) => {
    const opts = (): FocusTrapOptions => untrack(getOptions);
    const previouslyFocused =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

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
      if (previouslyFocused && typeof previouslyFocused.focus === 'function' && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  };
}
