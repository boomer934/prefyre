<script lang="ts">
  import { APP_NAME } from '../brand';
  import type { ExternalEngine } from '../contract';
  import { engineLabel } from '../format';
  import { focusTrap } from '../utils/focusTrap';
  import type { GlobalErrorBanner } from '../state/appState.svelte';
  import ToastStack from './ToastStack.svelte';

  interface Props {
    open: boolean;
    engines: ExternalEngine[];
    pendingModelName: string | null;
    attachedPid: number | null;
    onAttach: (pid: number) => void;
    onDetach: () => void;
    onStopConfirmed: (pid: number) => void;
    onClose: () => void;
    /** errore da mostrare qui: dietro lo sfondo del dialogo non si raggiunge */
    errorBanner?: GlobalErrorBanner | null;
    onDismissError?: () => void;
  }

  let {
    open,
    engines,
    pendingModelName,
    attachedPid,
    onAttach,
    onDetach,
    onStopConfirmed,
    onClose,
    errorBanner = null,
    onDismissError = () => {},
  }: Props = $props();

  let confirmingStopPid = $state<number | null>(null);

  $effect(() => {
    if (!open) {
      confirmingStopPid = null;
    }
  });
</script>

{#if open}
  <div
    class="modal-backdrop"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div
      class="ext-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ext-modal-title"
      data-testid="external-engine-modal"
      {@attach focusTrap(() => ({ active: open, onEscape: onClose }))}
    >
      <header class="ext-head">
        <div>
          <h2 id="ext-modal-title">Motore esterno già attivo</h2>
          <p class="ext-sub">
            {#if pendingModelName}
              Impossibile avviare <strong>{pendingModelName}</strong> senza prima scegliere come gestire il processo già in esecuzione sulla porta locale.
            {:else}
              {APP_NAME} ha rilevato un motore non avviato dall’app. Non lo chiude mai senza la tua conferma esplicita.
            {/if}
          </p>
        </div>
        <button type="button" class="btn-close" data-autofocus onclick={onClose}>Annulla</button>
      </header>

      <ToastStack toasts={[]} {errorBanner} onDismissToast={() => {}} {onDismissError} />

      {#if engines.length === 0}
        <p class="ext-empty">Nessun motore esterno attivo rilevato in questo momento.</p>
      {:else}
        <div class="ext-list">
          {#each engines as eng (eng.pid)}
            <article class="ext-item">
              <div class="ext-info">
                <div class="ext-title-row">
                  <strong>{engineLabel(eng.engine)}</strong>
                  <span class="mono ext-badge">PID {eng.pid}</span>
                  <span class="mono ext-badge">127.0.0.1:{eng.port}</span>
                  {#if attachedPid === eng.pid}
                    <span class="ext-attached-tag">Agganciato in sola lettura</span>
                  {/if}
                </div>
                <p class="ext-detail mono">
                  Modello servito: {eng.servedModel ?? 'non esposto'}
                  {#if eng.matchedModelId}
                    · Profilo corrispondente: {eng.matchedModelId}
                  {/if}
                </p>
              </div>

              {#if confirmingStopPid === eng.pid}
                <div class="confirm-box" role="alert" data-testid="external-stop-confirm">
                  <p>
                    <strong>Confermi la chiusura forzata del processo esterno PID {eng.pid}?</strong>
                    Eventuali richieste in corso in altri programmi verranno interrotte.
                  </p>
                  <div class="confirm-actions">
                    <button
                      type="button"
                      class="btn-outline"
                      onclick={() => (confirmingStopPid = null)}
                    >
                      Annulla chiusura
                    </button>
                    <button
                      type="button"
                      class="btn-danger"
                      data-testid="confirm-stop-external-btn"
                      onclick={() => onStopConfirmed(eng.pid)}
                    >
                      Sì, chiudi motore esterno{pendingModelName ? ` e avvia ${pendingModelName}` : ''}
                    </button>
                  </div>
                </div>
              {:else}
                <div class="ext-actions">
                  {#if attachedPid === eng.pid}
                    <button
                      type="button"
                      class="btn-outline"
                      data-testid="modal-detach-external-btn"
                      onclick={() => {
                        onDetach();
                        onClose();
                      }}
                    >
                      Scollega (senza chiudere)
                    </button>
                  {:else}
                    <button
                      type="button"
                      class="btn-primary"
                      data-testid="attach-external-btn"
                      onclick={() => onAttach(eng.pid)}
                    >
                      Aggancia in sola lettura
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="btn-danger"
                    data-testid="request-stop-external-btn"
                    onclick={() => (confirmingStopPid = eng.pid)}
                  >
                    Chiudi motore esterno...
                  </button>
                </div>
              {/if}
            </article>
          {/each}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.58);
    backdrop-filter: blur(5px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    z-index: 65;
  }

  .ext-modal {
    width: min(640px, 100%);
    max-height: 92vh;
    overflow-y: auto;
    background: var(--bg-surface-2);
    border: 1px solid var(--border-strong);
    border-radius: 10px;
    padding: 20px 22px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.45);
  }

  .ext-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
  }
  .ext-head h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
  }
  .ext-sub {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--ink-secondary);
    line-height: 1.45;
  }

  .ext-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .ext-item {
    padding: 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .ext-title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .ext-badge {
    font-size: 11.5px;
    padding: 2px 7px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    color: var(--ink-secondary);
  }

  .ext-attached-tag {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: var(--radius-sm);
    background: var(--accent-decode-soft);
    border: 1px solid var(--accent-decode);
    color: var(--ink-primary);
  }

  .ext-detail {
    margin: 5px 0 0;
    font-size: 12px;
    color: var(--ink-secondary);
  }

  .ext-actions,
  .confirm-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    flex-wrap: wrap;
  }

  .confirm-box {
    padding: 12px;
    border-radius: var(--radius-sm);
    background: var(--accent-err-soft);
    border: 1px solid var(--accent-err);
    color: var(--accent-err-ink);
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-size: 12.5px;
  }
  .confirm-box p {
    margin: 0;
    line-height: 1.45;
  }

  .btn-close,
  .btn-outline,
  .btn-primary,
  .btn-danger {
    padding: 7px 13px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-close,
  .btn-outline {
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
  }
  .btn-primary {
    border: none;
    background: var(--accent-decode);
    color: var(--accent-decode-ink);
  }
  .btn-danger {
    border: 1px solid var(--accent-err);
    background: var(--accent-err-soft);
    color: var(--accent-err-ink);
  }

  .ext-empty {
    margin: 6px 0;
    color: var(--ink-secondary);
    font-size: 13px;
  }
</style>
