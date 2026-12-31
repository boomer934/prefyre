<script lang="ts">
  import { onMount } from 'svelte';
  import type { TerminalSession } from '../contract';
  import type { TerminalRegistry, TerminalView } from '../terminal/xtermRegistry';
  import { openExternalLink, safeHttpUrl } from '../utils/externalLinks';
  import AppIcon from './AppIcon.svelte';
  import ConfirmModal from './ConfirmModal.svelte';

  interface Props {
    session: TerminalSession;
    views: TerminalRegistry;
  }

  let { session, views }: Props = $props();

  let hostEl: HTMLDivElement | undefined = $state();
  let searchOpen = $state(false);
  let searchQuery = $state('');
  let searchInputEl: HTMLInputElement | undefined = $state();
  let copyFeedback = $state<string | null>(null);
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

  function triggerPaste(): void {
    const term = view?.term;
    if (!session.alive || !term) return;
    void navigator.clipboard
      .readText()
      .then((text) => {
        if (text && session.alive) term.paste(text);
      })
      .catch(() => {
        copyFeedback = 'Appunti non disponibili';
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

<div class="term" data-testid="xterm-pane">
  {#if session.harnessId === 'deepseek-harness'}
    <p class="xterm-notice" data-testid="deepseek-browser-note">
      {session.alive
        ? 'DeepSeek Harness lavora nel browser: questo terminale resta aperto per tenere acceso il server locale.'
        : 'DeepSeek Harness lavora nel browser: il server locale di questa scheda è terminato.'}
    </p>
  {/if}

  <div class="xterm-host" bind:this={hostEl}></div>

  <div class="term-f">
    <span class="cut grow dim">
      {session.cwd}{session.alive ? '' : ', terminato'}
    </span>

    {#if copyFeedback}
      <span class="sub ok">{copyFeedback}</span>
    {/if}

    {#if searchOpen}
      <div class="row" role="search" data-testid="xterm-search-bar" style="gap: 4px">
        <label class="search" style="width: 210px">
          <AppIcon name="search" size="sm" />
          <input
            bind:this={searchInputEl}
            type="search"
            class="field"
            bind:value={searchQuery}
            placeholder="Cerca nel terminale"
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
        </label>
        <button type="button" class="btn plain" onclick={findPrev}>Prec.</button>
        <button type="button" class="btn plain" onclick={findNext}>Succ.</button>
        <button
          type="button"
          class="ib"
          aria-label="Chiudi ricerca"
          title="Chiudi ricerca"
          onclick={closeSearch}
        >
          <AppIcon name="x" size="sm" />
        </button>
      </div>
    {:else}
      <button
        type="button"
        class="ib"
        aria-label="Cerca nel terminale (Ctrl F)"
        title="Cerca nel terminale (Ctrl F)"
        onclick={openSearch}
      >
        <AppIcon name="search" size="sm" />
      </button>
    {/if}

    <button
      type="button"
      class="btn plain"
      title="Copia selezione (Ctrl Maiusc C)"
      onclick={triggerCopy}
    >
      Copia
    </button>
    <button
      type="button"
      class="btn plain"
      disabled={!session.alive}
      title="Incolla (Ctrl Maiusc V)"
      onclick={triggerPaste}
    >
      Incolla
    </button>
  </div>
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
  .xterm-notice {
    padding: 9px 16px;
    border-bottom: 1px solid var(--line);
    color: var(--ink-2);
    font-size: var(--t-sub);
    flex: none;
  }

  .xterm-host {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 220px;
    padding: 14px 16px;
    overflow: hidden;
  }
</style>
