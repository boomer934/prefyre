<script lang="ts">
  import type { AppError } from '../contract';

  interface Props {
    error: AppError | string | null | undefined;
    staleNote?: string | null;
    onRetry?: () => void;
    retryLabel?: string;
    retrying?: boolean;
    testid?: string;
  }

  let {
    error,
    staleNote = 'I dati qui sotto sono gli ultimi letti.',
    onRetry,
    retryLabel = 'Riprova',
    retrying = false,
    testid = 'section-notice',
  }: Props = $props();

  const message = $derived.by(() => {
    if (!error) return null;
    if (typeof error === 'string') return error;
    return [error.message, error.detail].filter(Boolean).join(' · ') || `Codice errore: ${error.code}`;
  });
</script>

{#if message}
  <div class="avviso" role="alert" data-testid={testid}>
    <p>
      {message}{#if staleNote} {staleNote}{/if}
    </p>
    {#if onRetry}
      <button type="button" class="btn" disabled={retrying} onclick={onRetry}>
        {retrying ? 'Aggiornamento…' : retryLabel}
      </button>
    {/if}
  </div>
{/if}
