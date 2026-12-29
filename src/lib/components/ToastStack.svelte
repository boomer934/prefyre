<script lang="ts">
  import type { GlobalErrorBanner, ToastItem } from '../state/appState.svelte';

  interface Props {
    toasts: ToastItem[];
    errorBanner: GlobalErrorBanner | null;
    onDismissToast: (id: string) => void;
    onDismissError: () => void;
  }

  let { toasts, errorBanner, onDismissToast, onDismissError }: Props = $props();

  // un errore non lascia il posto ad avvisi meno importanti arrivati dopo
  const activeToast = $derived(
    [...toasts].reverse().find((t) => t.tone === 'err') ?? toasts.at(-1) ?? null,
  );
  const others = $derived(toasts.filter((t) => t.id !== activeToast?.id).reverse());
  const extraCount = $derived(Math.max(0, toasts.length - 1));
  const hasMore = $derived(activeToast !== null && (activeToast.tone === 'err' || !!activeToast.detail));

  // testo intero sopra il contenuto: la finestra non si muove
  let openFor = $state<string | null>(null);
  const detailsOpen = $derived(openFor !== null && openFor === activeToast?.id);
  let detailsBtn: HTMLButtonElement | undefined = $state();
  let showOthers = $state(false);
  const othersOpen = $derived(showOthers && others.length > 0);
  let moreBtn: HTMLButtonElement | undefined = $state();

  function closeOnEscape(ev: KeyboardEvent): void {
    if (ev.key !== 'Escape' || !(detailsOpen || othersOpen)) return;
    ev.preventDefault();
    // Esc chiude solo il riquadro, non il dialogo sotto
    ev.stopPropagation();
    (detailsOpen ? detailsBtn : moreBtn)?.focus();
    openFor = null;
    showOthers = false;
  }
</script>

{#if errorBanner}
  <div class="error-banner" role="alert" data-testid="global-error-banner">
    <div class="err-body">
      <strong>{errorBanner.title}</strong>
      <span class="err-cause">{errorBanner.cause}</span>
      <span class="err-sug">Azione consigliata: {errorBanner.suggestion}</span>
    </div>
    <div class="err-actions">
      {#if errorBanner.actionLabel && errorBanner.onAction}
        <button
          type="button"
          class="err-btn"
          onclick={() => {
            errorBanner.onAction?.();
            onDismissError();
          }}
        >
          {errorBanner.actionLabel}
        </button>
      {/if}
      <button type="button" class="err-btn subtle" onclick={onDismissError}>Chiudi</button>
    </div>
  </div>
{/if}

{#if activeToast}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="toast-stack"
    aria-live="polite"
    aria-label="Notifiche"
    data-testid="toast-stack"
    onkeydown={closeOnEscape}
  >
    <div
      class="toast-item {activeToast.tone}"
      role="status"
      title={activeToast.detail ? `${activeToast.title} — ${activeToast.detail}` : activeToast.title}
    >
      <div class="toast-copy">
        <strong>{activeToast.title}</strong>
        {#if activeToast.detail}
          <span class="toast-detail">{activeToast.detail}</span>
        {/if}
      </div>
      <div class="toast-btns">
        {#if extraCount > 0}
          <button
            bind:this={moreBtn}
            type="button"
            class="toast-more mono"
            aria-label="Altri {extraCount} avvisi"
            aria-expanded={othersOpen}
            onclick={() => {
              showOthers = !othersOpen;
              openFor = null;
            }}
          >
            +{extraCount}
          </button>
        {/if}
        {#if hasMore}
          <button
            bind:this={detailsBtn}
            type="button"
            class="toast-act"
            aria-expanded={detailsOpen}
            onclick={() => {
              openFor = detailsOpen ? null : activeToast.id;
              showOthers = false;
            }}
          >
            Dettagli
          </button>
        {/if}
        {#if activeToast.actionLabel && activeToast.onAction}
          <button
            type="button"
            class="toast-act"
            onclick={() => {
              // l'azione può cambiare l'elenco: si chiude l'avviso premuto, non quello che gli subentra
              const id = activeToast.id;
              activeToast.onAction?.();
              onDismissToast(id);
            }}
          >
            {activeToast.actionLabel}
          </button>
        {/if}
        <button
          type="button"
          class="toast-close"
          aria-label="Chiudi notifica"
          onclick={() => onDismissToast(activeToast.id)}
        >
          ×
        </button>
      </div>
    </div>
    {#if othersOpen}
      <div class="toast-pop" role="region" aria-label="Altri avvisi" data-testid="toast-others">
        <ul>
          {#each others as t (t.id)}
            <li>
              <div>
                <strong>{t.title}</strong>
                {#if t.detail}<p>{t.detail}</p>{/if}
              </div>
              {#if t.actionLabel && t.onAction}
                <button
                  type="button"
                  class="toast-act"
                  onclick={() => {
                    t.onAction?.();
                    onDismissToast(t.id);
                  }}
                >
                  {t.actionLabel}
                </button>
              {/if}
              <button type="button" class="toast-close" aria-label="Chiudi: {t.title}" onclick={() => onDismissToast(t.id)}>
                ×
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
    {#if detailsOpen}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="toast-pop" role="region" aria-label="Dettagli dell'avviso" tabindex="0" data-testid="toast-details">
        <strong>{activeToast.title}</strong>
        {#if activeToast.detail}<p>{activeToast.detail}</p>{/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding: 10px 14px;
    border-radius: var(--radius-md);
    background: var(--accent-err-soft);
    border: 1px solid var(--accent-err);
    color: var(--accent-err-ink);
    font-size: 12.5px;
    flex-shrink: 0;
  }
  .err-body {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .err-cause {
    opacity: 0.92;
  }
  .err-sug {
    font-weight: 550;
  }
  .err-actions {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }
  .err-btn {
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--accent-err);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .err-btn.subtle {
    background: transparent;
    color: var(--accent-err-ink);
  }

  .toast-stack {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    max-width: min(520px, 100%);
    pointer-events: none;
  }
  .toast-item {
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    max-width: 100%;
    height: 28px;
    padding: 0 10px;
    border-radius: var(--radius-md);
    background: var(--bg-surface-2);
    border: 1px solid var(--border-strong);
    color: var(--ink-primary);
    font-size: 12px;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
    overflow: hidden;
  }
  .toast-item.ok {
    border-left: 3px solid var(--accent-ok);
  }
  .toast-item.warn {
    border-left: 3px solid var(--accent-warn);
  }
  .toast-item.err {
    border-left: 3px solid var(--accent-err);
  }
  .toast-item.info {
    border-left: 3px solid var(--accent-prefill);
  }
  .toast-copy {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
  }
  /* il titolo non si restringe: cede solo il dettaglio */
  .toast-copy strong {
    white-space: nowrap;
    flex: 0 0 auto;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .toast-detail {
    font-size: 11.5px;
    color: var(--ink-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex: 1 1 0;
  }
  .toast-detail::before {
    content: '·';
    margin-right: 6px;
    opacity: 0.65;
  }
  .toast-pop {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    right: 0;
    max-height: 60vh;
    overflow-y: auto;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    /* fondo pieno: sotto c'è del testo */
    background: linear-gradient(var(--bg-surface-2), var(--bg-surface-2)), var(--bg-chamber);
    border: 1px solid var(--border-strong);
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.4);
    color: var(--ink-primary);
    font-size: 12.5px;
    line-height: 1.45;
    overflow-wrap: anywhere;
    pointer-events: auto;
  }
  .toast-pop p {
    margin: 4px 0 0;
  }
  .toast-pop ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .toast-pop li {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .toast-pop li > div {
    flex: 1 1 auto;
    min-width: 0;
  }
  .toast-more {
    background: transparent;
    cursor: pointer;
    font-size: 10.5px;
    padding: 1px 5px;
    border-radius: 999px;
    border: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
    flex-shrink: 0;
  }
  .toast-btns {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .toast-act {
    padding: 3px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .toast-close {
    border: none;
    background: transparent;
    color: var(--ink-secondary);
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
    padding: 0 2px;
  }
</style>
