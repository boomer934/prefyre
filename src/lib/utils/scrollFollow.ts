/**
 * Tiene in fondo una conversazione che cresce, compresi i riquadri del
 * ragionamento che scorrono al suo interno. Si ferma quando l'utente scorre in
 * su, clicca o seleziona; riparte quando torna in fondo o con `resume`.
 */

const INNER = '.reasoning-text';
/** I comandi che non contano come «mi fermo a leggere». */
const CONTROLS = '.reasoning-toggle';
const UP_KEYS = new Set(['ArrowUp', 'PageUp', 'Home']);

export interface FollowState {
  following: boolean;
  offBottom: boolean;
}

const atBottom = (el: Element): boolean => el.scrollHeight - el.clientHeight - el.scrollTop <= 4;

export function scrollFollow(node: HTMLElement, onChange: (state: FollowState) => void) {
  let following = true;
  const lastTop = new WeakMap<Element, number>();
  const boxes = (): Element[] => [node, ...node.querySelectorAll(INNER)];

  const report = (): void => onChange({ following, offBottom: !atBottom(node) });

  function set(value: boolean): void {
    following = value;
    report();
  }

  function pin(): void {
    for (const el of boxes()) {
      // la conversazione vuota si legge dall'alto
      if (el === node && !node.querySelector('article')) continue;
      el.scrollTop = el.scrollHeight;
      // lo scorrimento fatto qui non deve sembrare dell'utente
      lastTop.set(el, el.scrollTop);
    }
  }

  function grown(): void {
    if (following) pin();
    report();
  }

  function onScroll(event: Event): void {
    const el = event.target as Element;
    const before = lastTop.get(el) ?? 0;
    lastTop.set(el, el.scrollTop);
    if (el.scrollTop < before && !atBottom(el)) set(false);
    else if (el.scrollTop > before && atBottom(el) && atBottom(node)) set(true);
    else report();
  }

  // subito, prima che il testo in arrivo riporti in fondo
  function onWheel(event: WheelEvent): void {
    if (event.deltaY < 0 && boxes().some((el) => el.scrollHeight > el.clientHeight)) set(false);
  }

  function onPointerDown(event: Event): void {
    if (!(event.target as Element).closest(CONTROLS)) set(false);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (UP_KEYS.has(event.key)) set(false);
  }

  function onSelection(): void {
    const selection = document.getSelection();
    if (selection && !selection.isCollapsed && node.contains(selection.anchorNode)) set(false);
  }

  const content = new MutationObserver(grown);
  content.observe(node, { subtree: true, childList: true, characterData: true });
  const size = new ResizeObserver(grown);
  size.observe(node);
  node.addEventListener('scroll', onScroll, { capture: true, passive: true });
  node.addEventListener('wheel', onWheel, { passive: true });
  node.addEventListener('pointerdown', onPointerDown);
  node.addEventListener('keydown', onKeyDown);
  document.addEventListener('selectionchange', onSelection);
  pin();

  return {
    /** La vista resta dov'è. */
    pause(): void {
      set(false);
    },
    resume(smooth = false): void {
      set(true);
      if (smooth) node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
      else pin();
      report();
    },
    destroy(): void {
      content.disconnect();
      size.disconnect();
      node.removeEventListener('scroll', onScroll, { capture: true });
      node.removeEventListener('wheel', onWheel);
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('selectionchange', onSelection);
    },
  };
}

/** Testo che arriva a pezzi: si aggiunge in coda, così la selezione non si perde. */
export function followText(node: HTMLElement, text: string) {
  const content = document.createTextNode(text);
  node.replaceChildren(content);
  return {
    update(next: string): void {
      if (next.startsWith(content.data)) content.appendData(next.slice(content.data.length));
      else content.data = next;
    },
  };
}
