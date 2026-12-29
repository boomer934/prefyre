<script lang="ts">
  import { APP_NAME } from '../brand';

  interface Props {
    startableCount: number;
    discoveredCount: number;
    onStartFirst: () => void;
    onOpenLibrary: () => void;
    onOpenThemes: () => void;
    onDismiss: () => void;
  }

  let {
    startableCount,
    discoveredCount,
    onStartFirst,
    onOpenLibrary,
    onOpenThemes,
    onDismiss,
  }: Props = $props();
</script>

<section class="first-run" aria-label="Guida iniziale" data-testid="first-run-banner">
  <div class="fr-head">
    <div>
      <h2>Benvenuto in {APP_NAME}</h2>
      <p>
        Trovati <strong>{startableCount} modelli pronti all’avvio</strong>
        {#if discoveredCount > 0}
          e <strong>{discoveredCount} nuovi modelli</strong> su disco da configurare
        {/if}.
        Scegli un primo passo oppure premi <kbd class="mono">Ctrl K</kbd> in qualsiasi momento.
      </p>
    </div>
    <button type="button" class="fr-dismiss" onclick={onDismiss}>Nascondi guida</button>
  </div>

  <div class="fr-steps">
    <div class="fr-step">
      <span class="fr-num mono">01</span>
      <div>
        <strong>Avvia il primo modello</strong>
        <p>Un solo clic: monitora lettura prompt, decode e GPU in tempo reale.</p>
      </div>
      <button type="button" class="btn-primary" onclick={onStartFirst} disabled={startableCount === 0}>
        Avvia ora
      </button>
    </div>

    <div class="fr-step">
      <span class="fr-num mono">02</span>
      <div>
        <strong>Esplora la Libreria</strong>
        <p>Filtra profili, configura i nuovi modelli rilevati e regola contesto o porta.</p>
      </div>
      <button type="button" class="btn-outline" onclick={onOpenLibrary}>Apri Libreria</button>
    </div>

    <div class="fr-step">
      <span class="fr-num mono">03</span>
      <div>
        <strong>Personalizza il tema</strong>
        <p>8 gradienti curati (scuri e chiari) o gradiente personalizzato WCAG AA.</p>
      </div>
      <button type="button" class="btn-outline" onclick={onOpenThemes}>Scegli tema</button>
    </div>
  </div>
</section>

<style>
  .first-run {
    padding: 16px 18px;
    border-radius: var(--radius-md);
    border: 1px solid var(--accent-decode);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 14px;
    flex-shrink: 0;
  }
  .fr-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
  }
  .fr-head h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
  }
  .fr-head p {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--ink-secondary);
  }
  .fr-head kbd {
    padding: 1px 5px;
    border-radius: 3px;
    border: 1px solid var(--border-strong);
    font-size: 11px;
  }
  .fr-dismiss {
    padding: 4px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background: transparent;
    color: var(--ink-secondary);
    font-size: 12px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .fr-steps {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  .fr-step {
    padding: 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface-2);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .fr-num {
    font-size: 11px;
    color: var(--accent-decode);
    font-weight: 700;
  }
  .fr-step strong {
    display: block;
    font-size: 13.5px;
  }
  .fr-step p {
    margin: 3px 0 0;
    font-size: 12px;
    color: var(--ink-secondary);
  }
  .btn-primary,
  .btn-outline {
    margin-top: auto;
    align-self: flex-start;
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-primary {
    border: none;
    background: var(--accent-decode);
    color: var(--accent-decode-ink);
  }
  .btn-outline {
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
  }

  @media (max-width: 1100px) {
    .fr-steps {
      grid-template-columns: 1fr;
    }
  }
</style>
