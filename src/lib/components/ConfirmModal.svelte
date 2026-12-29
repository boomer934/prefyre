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
    class="modal-backdrop"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onCancel();
    }}
  >
    <div
      class="confirm-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="{uid}-title"
      aria-describedby={describedBy}
      tabindex="-1"
      data-testid="confirm-modal"
      {@attach focusTrap(() => ({ active: open, onEscape: onCancel }))}
    >
      <h2 id="{uid}-title">{title}</h2>
      {#if message}
        <p id="{uid}-desc" class="confirm-msg">{message}</p>
      {/if}
      {#if note}
        <p id="{uid}-note" class="confirm-note">{note}</p>
      {/if}
      <div class="confirm-foot">
        <button type="button" class="btn-outline" data-autofocus onclick={onCancel}>
          {cancelLabel}
        </button>
        <button
          type="button"
          class={danger ? 'btn-danger' : 'btn-primary'}
          data-testid="confirm-modal-ok"
          onclick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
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
    z-index: 75;
  }
  .confirm-dialog {
    width: min(480px, 100%);
    background: var(--bg-surface-2);
    border: 1px solid var(--border-strong);
    border-radius: 10px;
    padding: 20px 22px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.48);
  }
  .confirm-dialog h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
  }
  .confirm-msg {
    margin: 0;
    font-size: 13.5px;
    color: var(--ink-primary);
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .confirm-note {
    margin: 0;
    padding: 9px 11px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
    font-size: 12.5px;
    line-height: 1.45;
  }
  .confirm-foot {
    margin-top: 6px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .btn-outline,
  .btn-primary,
  .btn-danger {
    padding: 7px 14px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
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
</style>
