<script lang="ts">
  import { APP_NAME } from '../brand';
  import AppIcon from './AppIcon.svelte';

  interface Props {
    startableCount: number;
    discoveredCount: number;
    onOpenLibrary: () => void;
    onOpenThemes: () => void;
    onDismiss: () => void;
  }

  let {
    startableCount,
    discoveredCount,
    onOpenLibrary,
    onOpenThemes,
    onDismiss,
  }: Props = $props();
  const summaryText = $derived.by(() => {
    const readyPart = `${startableCount} ${startableCount === 1 ? 'modello è pronto' : 'modelli sono pronti'} all’avvio`;
    if (discoveredCount > 0) {
      return `${readyPart} e ${discoveredCount} ${discoveredCount === 1 ? 'nuovo aspetta' : 'nuovi aspettano'} sul disco.`;
    }
    return `${readyPart}.`;
  });
</script>

<section class="guide grp" aria-label="Guida iniziale" data-testid="first-run-banner">
  <div class="grow">
    <b>Benvenuto in {APP_NAME}.</b>
    <span class="dim">{summaryText}</span>
  </div>
  <button type="button" class="btn" onclick={onOpenLibrary}>
    {discoveredCount > 0 ? 'Configura i nuovi' : 'Apri la Libreria'}
  </button>
  <button type="button" class="btn" onclick={onOpenThemes}>Scegli tema</button>
  <button
    type="button"
    class="ib"
    aria-label="Nascondi guida"
    title="Nascondi guida"
    onclick={onDismiss}
  >
    <AppIcon name="x" />
  </button>
</section>
