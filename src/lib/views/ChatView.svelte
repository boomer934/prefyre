<script lang="ts">
  import { tick } from 'svelte';
  import { fmtTimeShort } from '../format';
  import type { AppStateStore } from '../state/appState.svelte';
  import { scrollFollow } from '../utils/scrollFollow';
  import AppIcon from '../components/AppIcon.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  const SAMPLE_PROMPTS = [
    'Verifica in 2 righe che il modello risponda in italiano.',
    'Spiega la differenza fra lettura del prompt e generazione token.',
    'Scrivi un comando PowerShell sicuro per elencare i file .gguf.',
  ] as const;

  let draftPrompt = $state('');
  let following = $state(true);
  let offBottom = $state(false);
  let follower: ReturnType<typeof scrollFollow> | undefined;

  const isReady = $derived(store.runState.state === 'ready');
  const isStreaming = $derived(store.activeChatId !== null);
  const activeName = $derived(store.activeModel?.manifest.name ?? 'Motore esterno');
  const firstStartable = $derived.by(() => {
    const startable = store.models.filter((m) => m.startable);
    return (
      [...startable]
        .filter((m) => m.lastUsedAt !== null)
        .sort((a, b) => (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? ''))[0] ??
      startable[0] ??
      null
    );
  });

  const textNodes = new WeakMap<HTMLElement, Text>();

  function attachFollow(node: HTMLElement) {
    const ctrl = scrollFollow(node, (state) => {
      following = state.following;
      offBottom = state.offBottom;
    });
    follower = ctrl;
    return () => {
      ctrl.destroy();
      if (follower === ctrl) follower = undefined;
    };
  }

  function followTextAttach(text: string) {
    return (node: HTMLElement) => {
      let content = textNodes.get(node);
      if (!content || content.parentNode !== node) {
        content = document.createTextNode(text);
        node.replaceChildren(content);
        textNodes.set(node, content);
        return;
      }
      if (text.startsWith(content.data)) {
        content.appendData(text.slice(content.data.length));
      } else {
        content.data = text;
      }
    };
  }

  const messageCount = $derived(store.chatMessages.length);
  $effect(() => {
    if (messageCount > 0) void tick().then(() => follower?.resume());
  });

  async function toggleReasoning(id: string, opening: boolean): Promise<void> {
    const latest = store.chatMessages.at(-1)?.id === id;
    if (opening && !latest) follower?.pause();
    store.toggleChatReasoning(id);
    if (!opening || !latest) return;
    await tick();
    follower?.resume();
  }

  async function handleSubmit(ev?: Event): Promise<void> {
    ev?.preventDefault();
    const text = draftPrompt.trim();
    if (!text || !isReady || isStreaming) return;
    draftPrompt = '';
    await store.sendChatPrompt(text);
  }

  // gli avvisi galleggianti stanno sopra il campo di scrittura
  let compHeight = $state(0);
  $effect(() => {
    const root = document.documentElement;
    root.style.setProperty('--comp-h', `${compHeight}px`);
    return () => root.style.removeProperty('--comp-h');
  });
</script>

<section class="chat" aria-label="Chat rapida" data-testid="chat-view">
  <div class="chat-s" data-testid="chat-messages" {@attach attachFollow}>
    <div class="chat-c">
      {#if store.chatMessages.length > 0}
        <div class="row" style="justify-content: space-between">
          <span class="sub num">{store.activeEndpointUrl ?? 'Modello fermo'}</span>
          <button type="button" class="btn plain" onclick={() => store.clearChat()}>
            Pulisci chat
          </button>
        </div>

        {#each store.chatMessages as msg (msg.id)}
          {#if msg.role === 'user'}
            <article class="msg u">{msg.content}</article>
          {:else}
            <article class="msg">
              <div class="m">
                {msg.modelName ?? 'Modello'}, <span class="num">{fmtTimeShort(msg.at)}</span>
              </div>

              {#if msg.reasoning}
                <div class="why" data-testid="chat-reasoning-block">
                  <button
                    type="button"
                    class="reasoning-toggle"
                    aria-expanded={msg.reasoningOpen}
                    onclick={() => void toggleReasoning(msg.id, !msg.reasoningOpen)}
                  >
                    <AppIcon name="right" size="sm" />
                    {msg.streaming && !msg.content ? 'Ragionamento in corso' : 'Ragionamento'}
                  </button>
                  {#if msg.reasoningOpen}
                    <p class="reasoning-text" {@attach followTextAttach(msg.reasoning)}></p>
                  {/if}
                </div>
              {/if}

              {#if msg.error}
                <div class="chat-err" role="alert">
                  <p>{msg.error}</p>
                  {#if msg.id === store.chatMessages.at(-1)?.id && !isStreaming}
                    <button type="button" class="btn" onclick={() => void store.retryLastChat()}>
                      Riprova
                    </button>
                  {/if}
                </div>
              {:else}
                <div
                  {@attach followTextAttach(
                    msg.content || (msg.streaming ? 'Generazione in corso…' : ''),
                  )}
                ></div>
              {/if}
            </article>
          {/if}
        {/each}
      {:else}
        <div class="empty">
          {#if isReady}
            <h1>Prova {activeName}</h1>
            <p class="dim">Scegli una richiesta oppure scrivi la tua qui sotto.</p>
            <div class="grp">
              {#each SAMPLE_PROMPTS as prompt (prompt)}
                <button
                  type="button"
                  class="li"
                  onclick={() => void store.sendChatPrompt(prompt)}
                >
                  <span class="lab">{prompt}</span>
                  <AppIcon name="up" size="sm" class="dim" />
                </button>
              {/each}
            </div>
          {:else}
            <h1>Nessun modello acceso</h1>
            <p class="dim" style="margin-bottom: 20px">
              Avviane uno per inviare messaggi di prova direttamente da qui.
            </p>
            {#if firstStartable}
              <button
                type="button"
                class="btn pri big"
                onclick={() => void store.startModel(firstStartable.manifest.id)}
              >
                Avvia {firstStartable.manifest.name}
              </button>
            {:else}
              <button
                type="button"
                class="btn pri big"
                onclick={() => (store.activeView = 'library')}
              >
                Apri la Libreria
              </button>
            {/if}
          {/if}
        </div>
      {/if}
    </div>
  </div>

  <div class="comp" bind:offsetHeight={compHeight}>
    {#if !following && (isStreaming || offBottom)}
      <button
        type="button"
        class="btn"
        onclick={() => follower?.resume(!store.reducedMotion)}
      >
        <AppIcon name="down" size="sm" />
        Vai in fondo
      </button>
    {/if}

    <form onsubmit={handleSubmit}>
      <textarea
        rows="1"
        bind:value={draftPrompt}
        aria-label="Messaggio per la chat rapida"
        data-testid="chat-input"
        placeholder={isReady ? `Scrivi a ${activeName}` : 'Avvia un modello prima di scrivere'}
        disabled={!isReady}
        onkeydown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void handleSubmit();
          }
        }}
      ></textarea>
      {#if isStreaming}
        <button
          type="button"
          class="send"
          data-testid="chat-stop-btn"
          aria-label="Ferma generazione"
          title="Ferma generazione"
          onclick={() => void store.cancelChat()}
        >
          <AppIcon name="stop" />
        </button>
      {:else}
        <button
          type="submit"
          class="send"
          data-testid="chat-send-btn"
          aria-label="Invia"
          title="Invia (Invio)"
          disabled={!isReady || draftPrompt.trim().length === 0}
        >
          <AppIcon name="up" />
        </button>
      {/if}
    </form>
  </div>
</section>
