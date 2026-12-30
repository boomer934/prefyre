<script lang="ts">
  import { tick } from 'svelte';
  import { followText, scrollFollow } from '../utils/scrollFollow';
  import { fmtTimeShort } from '../format';
  import type { AppStateStore } from '../state/appState.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  let draftPrompt = $state('');

  const isReady = $derived(store.runState.state === 'ready');
  const isStreaming = $derived(store.activeChatId !== null);

  /** la conversazione segue la risposta finché l'utente non si ferma a leggere */
  let following = $state(true);
  let offBottom = $state(false);
  let follower: ReturnType<typeof scrollFollow> | undefined;

  function attach(node: HTMLElement) {
    follower = scrollFollow(node, (state) => {
      following = state.following;
      offBottom = state.offBottom;
    });
    return follower;
  }

  // a ogni nuovo messaggio si torna in fondo; il numero cambia solo allora, non a ogni pezzo
  const messageCount = $derived(store.chatMessages.length);
  $effect(() => {
    if (messageCount > 0) void tick().then(() => follower?.resume());
  });

  async function toggleReasoning(id: string, opening: boolean): Promise<void> {
    const latest = store.chatMessages.at(-1)?.id === id;
    // rileggendo una risposta vecchia la vista resta ferma
    if (opening && !latest) follower?.pause();
    store.toggleChatReasoning(id);
    if (!opening || !latest) return;
    await tick();
    follower?.resume();
  }

  const samplePrompts = [
    'Verifica in 2 righe che il modello risponda in italiano.',
    'Spiega la differenza fra lettura del prompt e generazione token.',
    'Scrivi un comando PowerShell sicuro per elencare i file .gguf.',
  ];

  async function handleSubmit(ev?: Event): Promise<void> {
    ev?.preventDefault();
    const text = draftPrompt.trim();
    if (!text || isStreaming) return;
    draftPrompt = '';
    await store.sendChatPrompt(text);
  }
</script>

<section class="chat-page" aria-label="Chat rapida" data-testid="chat-view">
  <header class="page-head">
    <div>
      <h1>Chat rapida</h1>
      <p class="page-sub">
        {#if isReady}
          Prova immediata su <strong>{store.activeModel?.manifest.name ?? 'Motore esterno'}</strong>
          {#if store.activeEndpointUrl}
            <span class="mono"> · {store.activeEndpointUrl}</span>
          {/if}
        {:else}
          Avvia un modello per inviare messaggi di prova direttamente da qui.
        {/if}
      </p>
    </div>

    <div class="chat-head-actions">
      {#if isStreaming}
        <button
          type="button"
          class="btn-danger"
          data-testid="chat-stop-btn"
          onclick={() => void store.cancelChat()}
        >
          Ferma generazione
        </button>
      {/if}
      <button
        type="button"
        class="btn-outline-sm"
        disabled={store.chatMessages.length === 0}
        onclick={() => store.clearChat()}
      >
        Pulisci chat
      </button>
    </div>
  </header>

  <div class="thread-wrap">
  <div class="chat-thread" data-testid="chat-messages" use:attach>
    {#if store.chatMessages.length === 0}
      <div class="chat-empty">
        <h2>Prova subito il modello attivo</h2>
        {#if !isReady}
          <p>Nessun modello è in esecuzione in questo momento.</p>
          <button
            type="button"
            class="btn-primary"
            onclick={() => {
              const first = store.models.find((m) => m.startable);
              if (first) void store.startModel(first.manifest.id);
            }}
          >
            Avvia primo modello disponibile
          </button>
        {:else}
          <p>Scegli un prompt di verifica oppure scrivi la tua richiesta qui sotto.</p>
          <div class="sample-chips">
            {#each samplePrompts as sp (sp)}
              <button
                type="button"
                class="sample-chip"
                onclick={() => void store.sendChatPrompt(sp)}
              >
                {sp}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {:else}
      {#each store.chatMessages as msg (msg.id)}
        <article class={['msg-bubble', msg.role]}>
          <header class="msg-head">
            <strong>{msg.role === 'user' ? 'Tu' : (msg.modelName ?? 'Modello')}</strong>
            <span class="mono msg-time">{fmtTimeShort(msg.at)}</span>
          </header>

          <!-- Blocco ragionamento separato, espandibile/comprimibile -->
          {#if msg.role === 'assistant' && msg.reasoning}
            <div class="reasoning-box" data-testid="chat-reasoning-block">
              <button
                type="button"
                class="reasoning-toggle"
                aria-expanded={msg.reasoningOpen}
                onclick={() => void toggleReasoning(msg.id, !msg.reasoningOpen)}
              >
                <span>
                  Ragionamento {msg.streaming && !msg.content ? '(in corso...)' : ''}
                </span>
                <span class="mono">{msg.reasoningOpen ? 'Comprimi' : 'Espandi'}</span>
              </button>
              {#if msg.reasoningOpen}
                <pre class="reasoning-text mono" use:followText={msg.reasoning}></pre>
              {/if}
            </div>
          {/if}

          {#if msg.error}
            <div class="msg-err" role="alert">
              <strong>Errore:</strong> {msg.error}
            </div>
          {:else}
            <div class="msg-content" use:followText={msg.content || (msg.streaming ? 'Generazione in corso...' : '')}></div>
          {/if}
        </article>
      {/each}
    {/if}
  </div>
  {#if !following && (isStreaming || offBottom)}
    <button type="button" class="jump-btn" onclick={() => follower?.resume(!store.reducedMotion)}>
      Vai in fondo
    </button>
  {/if}
  </div>

  <form class="chat-composer" onsubmit={handleSubmit}>
    <textarea
      rows="2"
      class="chat-input"
      bind:value={draftPrompt}
      placeholder={isReady
        ? 'Scrivi un messaggio di prova (Invio per inviare, Shift+Invio a capo)...'
        : 'Avvia un modello prima di inviare un messaggio...'}
      aria-label="Messaggio per la chat rapida"
      data-testid="chat-input"
      disabled={!isReady || isStreaming}
      onkeydown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          void handleSubmit();
        }
      }}
    ></textarea>
    <div class="composer-actions">
      {#if isStreaming}
        <button
          type="button"
          class="btn-danger"
          data-testid="chat-stop-composer-btn"
          onclick={() => void store.cancelChat()}
        >
          Ferma
        </button>
      {:else}
        <button
          type="submit"
          class="btn-primary"
          data-testid="chat-send-btn"
          disabled={!isReady || draftPrompt.trim().length === 0}
        >
          Invia
        </button>
      {/if}
    </div>
  </form>
</section>

<style>
  .chat-page {
    display: flex;
    flex-direction: column;
    gap: 14px;
    flex: 1 1 auto;
    min-height: 0;
  }

  .page-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .page-head h1 {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
  }
  .page-sub {
    margin: 4px 0 0;
    color: var(--ink-secondary);
    font-size: 13px;
  }
  .chat-head-actions {
    display: flex;
    gap: 8px;
  }

  .thread-wrap {
    position: relative;
    flex: 1 1 auto;
    min-height: 220px;
    display: flex;
    flex-direction: column;
  }
  .jump-btn {
    position: absolute;
    bottom: 10px;
    left: 50%;
    transform: translateX(-50%);
    padding: 6px 14px;
    border-radius: 999px;
    border: 1px solid var(--accent-decode);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 12.5px;
    font-weight: 650;
    cursor: pointer;
  }

  .chat-thread {
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
    overflow-anchor: none;
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .chat-empty {
    margin: auto;
    max-width: 560px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
  }
  .chat-empty h2 {
    margin: 0;
    font-size: 18px;
  }
  .chat-empty p {
    margin: 0;
    color: var(--ink-secondary);
    font-size: 13px;
  }
  .sample-chips {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 100%;
    margin-top: 6px;
  }
  .sample-chip {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 12.5px;
    text-align: left;
    cursor: pointer;
  }
  .sample-chip:hover {
    border-color: var(--accent-decode);
  }

  .msg-bubble {
    padding: 12px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface-2);
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: 82ch;
  }
  .msg-bubble.user {
    align-self: flex-end;
    border-color: var(--accent-decode);
    background: var(--bg-selected);
  }
  .msg-bubble.assistant {
    align-self: flex-start;
    width: 100%;
  }
  .msg-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 12px;
  }
  .msg-time {
    color: var(--ink-muted);
    font-size: 11px;
  }

  .reasoning-box {
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-chamber);
    overflow: hidden;
  }
  .reasoning-toggle {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    border: none;
    background: var(--bg-surface);
    color: var(--accent-prefill);
    font-size: 12px;
    font-weight: 650;
    cursor: pointer;
  }
  .reasoning-text {
    margin: 0;
    max-height: min(32vh, 280px);
    overflow-y: auto;
    overflow-anchor: none;
    padding: 8px 10px;
    font-size: 11.5px;
    line-height: 1.5;
    color: var(--ink-secondary);
    white-space: pre-wrap;
    border-top: 1px solid var(--border-hairline);
  }

  .msg-content {
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--ink-primary);
    white-space: pre-wrap;
  }
  .msg-err {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: var(--accent-err-soft);
    border: 1px solid var(--accent-err);
    color: var(--accent-err-ink);
    font-size: 12.5px;
  }

  .chat-composer {
    display: flex;
    gap: 10px;
    align-items: stretch;
  }
  .chat-input {
    flex: 1 1 auto;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-family: inherit;
    font-size: 13.5px;
    resize: vertical;
  }
  .composer-actions {
    display: flex;
    align-items: flex-end;
  }

  .btn-primary,
  .btn-danger,
  .btn-outline-sm {
    padding: 8px 15px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    font-weight: 650;
    cursor: pointer;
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
  .btn-outline-sm {
    padding: 6px 11px;
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
