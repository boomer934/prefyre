<script lang="ts" module>
  let nextDialogId = 0;
</script>

<script lang="ts">
  import { focusTrap } from '../utils/focusTrap';

  interface Props {
    open: boolean;
    title: string;
    message: string;
    note?: string;
    confirmLabel: string;
    cancelLabel?: string;
    danger?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }

  let {
    open,
    title,
    message,
    note,
    confirmLabel,
    cancelLabel = 'Annulla',
    danger = false,
    onConfirm,
    onCancel,
  }: Props = $props();

  const uid = `confirm-dialog-${++nextDialogId}`;
  const describedBy = $derived(
    [message ? `${uid}-desc` : null, note ? `${uid}-note` : null].filter(Boolean).join(' ') || undefined,
  );
</script>

{#if open}
  <div
    class="scrim"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onCancel();
    }}
  >
    <div
      class="sheet"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="{uid}-title"
      aria-describedby={describedBy}
      tabindex="-1"
      data-testid="confirm-modal"
      {@attach focusTrap(() => ({ active: open, onEscape: onCancel }))}
    >
      <h2 id="{uid}-title">{title}</h2>
      {#if message}
        <p id="{uid}-desc">{message}</p>
      {/if}
      {#if note}
        <p id="{uid}-note" class="sub">{note}</p>
      {/if}
      <div class="foot">
        <button type="button" class="btn" data-autofocus onclick={onCancel}>
          {cancelLabel}
        </button>
        <button
          type="button"
          class={['btn pri', danger && 'bad']}
          data-testid="confirm-modal-ok"
          onclick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  </div>
{/if}
