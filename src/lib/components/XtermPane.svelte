<script lang="ts">
  import { onMount } from 'svelte';
  import type { TerminalSession } from '../contract';
  import type { TerminalRegistry, TerminalView } from '../terminal/xtermRegistry';
  import { openExternalLink, safeHttpUrl } from '../utils/externalLinks';
  import ConfirmModal from './ConfirmModal.svelte';

  interface Props {
    session: TerminalSession;
    /** istanze xterm vive quanto la sessione: il riquadro le attacca soltanto */
    views: TerminalRegistry;
  }

  let { session, views }: Props = $props();

  let hostEl: HTMLDivElement | undefined = $state();
  let searchOpen = $state(false);
  let searchQuery = $state('');
  let searchInputEl: HTMLInputElement | undefined = $state();
  let copyFeedback = $state<string | null>(null);
  /** link cliccato in attesa di conferma */
  let pendingLink = $state<string | null>(null);

  let view: TerminalView | null = null;

  function triggerCopy(): void {
    if (!view) return;
    const sel = view.term.getSelection();
    if (!sel) {
      copyFeedback = 'Nessun testo selezionato';
      setTimeout(() => (copyFeedback = null), 1600);
      return;
    }
    void navigator.clipboard
      .writeText(sel)
      .then(() => {
        copyFeedback = 'Copiato';
        setTimeout(() => (copyFeedback = null), 1400);
      })
      .catch(() => {
        copyFeedback = 'Copia non permessa';
        setTimeout(() => (copyFeedback = null), 1600);
      });
  }

  /**
   * Incolla passando da term.paste(): xterm normalizza gli a capo e, se il processo ha attivato
   * l'incolla protetto (ESC[?2004h), racchiude il testo fra ESC[200~ e ESC[201~. Il testo non va
   * mai inviato grezzo al processo.
   */
  function triggerPaste(): void {
    const term = view?.term;
    if (!session.alive || !term) return;
    void navigator.clipboard
      .readText()
      .then((text) => {
        if (text && session.alive) term.paste(text);
      })
      .catch(() => {
        copyFeedback = 'Incolla dagli appunti non disponibile';
        setTimeout(() => (copyFeedback = null), 1800);
      });
  }

  function requestLink(uri: string): void {
    const safe = safeHttpUrl(uri);
    if (safe !== null) pendingLink = safe;
  }

  function confirmLink(): void {
    const url = pendingLink;
    pendingLink = null;
    // il ripiego (copia negli appunti) è dentro `openExternalLink`
    if (url !== null) openExternalLink(url);
  }

  function openSearch(): void {
    searchOpen = true;
    setTimeout(() => searchInputEl?.focus(), 10);
  }

  function closeSearch(): void {
    searchOpen = false;
    searchQuery = '';
    view?.search.clearDecorations();
    view?.term.focus();
  }

  function findNext(): void {
    if (searchQuery) view?.search.findNext(searchQuery);
  }

  function findPrev(): void {
    if (searchQuery) view?.search.findPrevious(searchQuery);
  }

  onMount(() => {
    if (!hostEl) return;
    const current = views.ensure(session);
    view = current;
    current.ui = { openSearch, copy: triggerCopy, paste: triggerPaste, openLink: requestLink };
    const detach = current.mount(hostEl);
    return () => {
      current.search.clearDecorations();
      current.ui = null;
      detach();
      view = null;
    };
  });
</script>

<div class="xterm-shell" data-testid="xterm-pane">
  <div class="xterm-toolbar">
    <span class="xterm-meta mono">
      {session.cwd} · {session.alive ? 'Attivo' : 'Terminato'}
    </span>
    <div class="xterm-actions">
      {#if copyFeedback}
        <span class="copy-fb">{copyFeedback}</span>
      {/if}
      <button type="button" class="xt-btn" onclick={triggerCopy} title="Copia selezione (Ctrl+Shift+C)">
        Copia
      </button>
      <button type="button" class="xt-btn" onclick={triggerPaste} disabled={!session.alive} title="Incolla (Ctrl+Shift+V)">
        Incolla
      </button>
      <button type="button" class="xt-btn" onclick={openSearch} title="Cerca nel terminale (Ctrl+F)">
        Cerca
      </button>
    </div>
  </div>

  {#if session.harnessId === 'deepseek-harness'}
    <p class="xterm-notice" data-testid="deepseek-browser-note">
      {#if session.alive}
        DeepSeek Harness lavora nel browser: questo terminale resta vuoto perché tiene acceso il server locale.
      {:else}
        DeepSeek Harness lavora nel browser: il server locale di questa scheda è terminato.
      {/if}
    </p>
  {/if}

  {#if searchOpen}
    <div class="xterm-search-bar" role="search" data-testid="xterm-search-bar">
      <input
        bind:this={searchInputEl}
        type="search"
        class="xt-search-input"
        bind:value={searchQuery}
        placeholder="Cerca nel terminale..."
        aria-label="Cerca nel terminale"
        oninput={findNext}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (e.shiftKey) findPrev();
            else findNext();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            closeSearch();
          }
        }}
      />
      <button type="button" class="xt-btn" onclick={findPrev}>Precedente</button>
      <button type="button" class="xt-btn" onclick={findNext}>Successivo</button>
      <button type="button" class="xt-btn" onclick={closeSearch}>Chiudi</button>
    </div>
  {/if}

  <div class="xterm-host" bind:this={hostEl}></div>
</div>

<ConfirmModal
  open={pendingLink !== null}
  title="Aprire questo collegamento?"
  message={pendingLink ?? ''}
  note="Il collegamento arriva dall’output del terminale: aprilo solo se riconosci l’indirizzo."
  confirmLabel="Apri nel browser"
  onConfirm={confirmLink}
  onCancel={() => (pendingLink = null)}
/>

<style>
  .xterm-shell {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 280px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-chamber);
    overflow: hidden;
  }

  .xterm-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 10px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-hairline);
    font-size: 11.5px;
    flex-shrink: 0;
  }

  .xterm-meta {
    color: var(--ink-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .xterm-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .copy-fb {
    font-size: 11px;
    color: var(--accent-ok);
  }

  .xt-btn {
    padding: 3px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 11.5px;
    font-weight: 550;
    cursor: pointer;
  }
  .xt-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .xterm-notice {
    margin: 0;
    padding: 6px 10px;
    background: var(--bg-surface-2);
    border-bottom: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
    font-size: 12px;
    line-height: 1.35;
    flex-shrink: 0;
  }

  .xterm-search-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    background: var(--bg-surface-2);
    border-bottom: 1px solid var(--border-hairline);
    flex-shrink: 0;
  }

  .xt-search-input {
    flex: 1 1 auto;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12px;
  }

  .xterm-host {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 220px;
    padding: 8px;
    overflow: hidden;
  }
</style>
