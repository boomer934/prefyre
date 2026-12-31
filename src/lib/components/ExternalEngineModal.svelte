<script lang="ts">
  import { APP_NAME } from '../brand';
  import type { ExternalEngine } from '../contract';
  import { engineLabel } from '../format';
  import type { GlobalErrorBanner } from '../state/appState.svelte';
  import { focusTrap } from '../utils/focusTrap';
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

  let selectedPid = $state<number | null>(null);
  let confirmingStopPid = $state<number | null>(null);

  const activeEngine = $derived.by<ExternalEngine | null>(() => {
    if (engines.length === 0) return null;
    if (selectedPid !== null) {
      const found = engines.find((e) => e.pid === selectedPid);
      if (found) return found;
    }
    if (attachedPid !== null) {
      const attached = engines.find((e) => e.pid === attachedPid);
      if (attached) return attached;
    }
    return engines[0];
  });

  const modalTitle = $derived(
    pendingModelName && activeEngine
      ? `Un altro motore occupa la porta ${activeEngine.port}`
      : 'Motore esterno già attivo',
  );

  $effect(() => {
    if (!open) {
      confirmingStopPid = null;
      selectedPid = null;
    }
  });
</script>

{#if open}
  <div
    class="scrim"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div
      class="sheet"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="ext-modal-title"
      style="width: 520px"
      data-testid="external-engine-modal"
      {@attach focusTrap(() => ({ active: open, onEscape: onClose }))}
    >
      <h2 id="ext-modal-title">{modalTitle}</h2>
      <p>
        {#if pendingModelName}
          Per avviare {pendingModelName} scegli prima che cosa fare del processo già in esecuzione.
        {:else}
          {APP_NAME} ha rilevato un motore che non ha avviato. Non lo chiude mai senza la tua conferma.
        {/if}
      </p>

      {#if errorBanner}
        <div style="margin-top: 14px">
          <ToastStack toasts={[]} {errorBanner} onDismissToast={() => {}} {onDismissError} />
        </div>
      {/if}

      {#if engines.length === 0}
        <div class="body">
          <p class="dim">Nessun motore esterno attivo rilevato in questo momento.</p>
        </div>
        <div class="foot">
          <button type="button" class="btn" data-autofocus onclick={onClose}>Chiudi</button>
        </div>
      {:else if activeEngine}
        <div class="body">
          <div class="grp">
            {#each engines as eng (eng.pid)}
              {#if engines.length > 1}
                <button
                  type="button"
                  class="li"
                  style="width: 100%"
                  aria-pressed={activeEngine.pid === eng.pid}
                  onclick={() => {
                    selectedPid = eng.pid;
                    confirmingStopPid = null;
                  }}
                >
                  <div class="lab">
                    <b>{engineLabel(eng.engine)}</b>
                    <div class="sub">
                      Modello servito: {eng.servedModel ?? 'non esposto'}{#if attachedPid === eng.pid} · Agganciato{/if}
                    </div>
                  </div>
                  <span class="sub num">PID {eng.pid}, 127.0.0.1:{eng.port}</span>
                </button>
              {:else}
                <div class="li">
                  <div class="lab">
                    <b>{engineLabel(eng.engine)}</b>
                    <div class="sub">
                      Modello servito: {eng.servedModel ?? 'non esposto'}{#if attachedPid === eng.pid} · Agganciato{/if}
                    </div>
                  </div>
                  <span class="sub num">PID {eng.pid}, 127.0.0.1:{eng.port}</span>
                </div>
              {/if}
            {/each}
          </div>

          {#if confirmingStopPid === activeEngine.pid}
            <p class="err" role="alert" style="margin-top: 14px" data-testid="external-stop-confirm">
              Confermi la chiusura forzata del PID {activeEngine.pid}? Le richieste in corso in altri programmi si interrompono.
            </p>
          {/if}
        </div>

        <div class="foot">
          {#if confirmingStopPid === activeEngine.pid}
            <button
              type="button"
              class="btn"
              data-autofocus
              onclick={() => (confirmingStopPid = null)}
            >
              Annulla chiusura
            </button>
            <button
              type="button"
              class="btn bad pri"
              data-testid="confirm-stop-external-btn"
              onclick={() => onStopConfirmed(activeEngine.pid)}
            >
              {pendingModelName ? 'Chiudi e avvia' : 'Sì, chiudi motore esterno'}
            </button>
          {:else}
            <button
              type="button"
              class="btn bad plain"
              style="margin-right: auto; margin-left: -8px"
              data-testid="request-stop-external-btn"
              onclick={() => (confirmingStopPid = activeEngine.pid)}
            >
              Chiudi motore esterno…
            </button>
            <button type="button" class="btn" data-autofocus onclick={onClose}>Annulla</button>
            {#if attachedPid === activeEngine.pid}
              <button
                type="button"
                class="btn pri"
                data-testid="modal-detach-external-btn"
                onclick={() => {
                  onDetach();
                  onClose();
                }}
              >
                Scollega
              </button>
            {:else}
              <button
                type="button"
                class="btn pri"
                data-testid="attach-external-btn"
                onclick={() => onAttach(activeEngine.pid)}
              >
                Aggancia in sola lettura
              </button>
            {/if}
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}
