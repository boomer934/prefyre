<script lang="ts">
  import type { HarnessInfo, ModelEntry } from '../contract';
  import { engineLabel } from '../format';
  import { THEME_PRESETS } from '../themes';
  import type { NavView } from '../state/appState.svelte';
  import { focusTrap } from '../utils/focusTrap';

  interface CommandItem {
    id: string;
    label: string;
    category: string;
    hint: string;
    run: () => void;
  }

  interface Props {
    open: boolean;
    models: ModelEntry[];
    harnesses: HarnessInfo[];
    isExternalActive: boolean;
    hasActiveModel: boolean;
    /** modello pronto adesso, o null: la prova di velocità parte solo su questo */
    activeModelId: string | null;
    onClose: () => void;
    onStartModel: (id: string) => void;
    onStopModel: () => void;
    onDetachExternal: () => void;
    onOpenExternalDialog: () => void;
    onOpenThemes: () => void;
    onSelectTheme: (presetId: string) => void;
    onOpenHarness: (h: HarnessInfo) => void;
    onRunBench: (modelId: string) => void;
    onNavigate: (view: NavView) => void;
    onCopyEndpoint: () => void;
  }

  let {
    open,
    models,
    harnesses,
    isExternalActive,
    hasActiveModel,
    activeModelId,
    onClose,
    onStartModel,
    onStopModel,
    onDetachExternal,
    onOpenExternalDialog,
    onOpenThemes,
    onSelectTheme,
    onOpenHarness,
    onRunBench,
    onNavigate,
    onCopyEndpoint,
  }: Props = $props();

  let query = $state('');
  let activeIndex = $state(0);

  const items = $derived.by<CommandItem[]>(() => {
    const base: CommandItem[] = [
      // Navigazione schermate
      { id: 'nav-monitor', label: 'Vai a Monitoraggio', category: 'Schermate', hint: 'Camera live', run: () => onNavigate('monitor') },
      { id: 'nav-library', label: 'Vai a Libreria modelli', category: 'Schermate', hint: `${models.length} profili`, run: () => onNavigate('library') },
      { id: 'nav-harnesses', label: 'Vai a Harness e terminali', category: 'Schermate', hint: `${harnesses.length} harness`, run: () => onNavigate('harnesses') },
      { id: 'nav-bench', label: 'Vai a Prove di velocità', category: 'Schermate', hint: 'Benchmark', run: () => onNavigate('bench') },
      { id: 'nav-chat', label: 'Vai a Chat rapida', category: 'Schermate', hint: 'Prova modello', run: () => onNavigate('chat') },
      { id: 'nav-settings', label: 'Vai a Impostazioni', category: 'Schermate', hint: 'Preferenze', run: () => onNavigate('settings') },

      // Azioni rapide
      { id: 'act-themes', label: 'Apri selettore temi e gradienti', category: 'Azioni', hint: 'Aspetto', run: onOpenThemes },
      { id: 'act-copy', label: 'Copia endpoint locale', category: 'Azioni', hint: 'Appunti', run: onCopyEndpoint },
      { id: 'act-ext', label: 'Gestisci motori esterni rilevati', category: 'Azioni', hint: 'Sola lettura', run: onOpenExternalDialog },
    ];

    // Blocker 4: mai "Ferma" diretto su motore esterno!
    if (isExternalActive) {
      base.push({
        id: 'act-detach',
        label: 'Scollega motore esterno (senza chiuderlo)',
        category: 'Motore',
        hint: 'Sola lettura',
        run: onDetachExternal,
      });
    } else if (hasActiveModel) {
      base.push({
        id: 'act-stop',
        label: 'Ferma il modello attivo',
        category: 'Motore',
        hint: 'Arresto',
        run: onStopModel,
      });
    }

    // La prova parte solo sul modello attivo: nessun modello scelto al posto dell'utente
    const benchTarget = models.find((m) => m.manifest.id === activeModelId && m.startable);
    if (benchTarget) {
      base.push({
        id: 'act-bench',
        label: `Esegui prova di velocità (${benchTarget.manifest.name})`,
        category: 'Velocità',
        hint: 'Benchmark',
        run: () => {
          onNavigate('bench');
          onRunBench(benchTarget.manifest.id);
        },
      });
    }

    // Modelli avviabili
    for (const m of models) {
      if (!m.startable) continue;
      base.push({
        id: `start-${m.manifest.id}`,
        label: `Avvia ${m.manifest.name}`,
        category: 'Modelli',
        hint: engineLabel(m.manifest.engine),
        run: () => onStartModel(m.manifest.id),
      });
    }

    // Harness
    for (const h of harnesses) {
      base.push({
        id: `harness-${h.id}`,
        label: `Apri ${h.name}`,
        category: 'Harness',
        hint: h.mode === 'window' ? 'Finestra' : 'Terminale',
        run: () => onOpenHarness(h),
      });
    }

    // Temi
    for (const t of THEME_PRESETS) {
      base.push({
        id: `theme-${t.id}`,
        label: `Tema: ${t.name}`,
        category: 'Temi',
        hint: t.polarity === 'light' ? 'Chiaro' : 'Scuro',
        run: () => onSelectTheme(t.id),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return base.slice(0, 18);
    return base.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        i.hint.toLowerCase().includes(q),
    );
  });

  $effect(() => {
    if (open) {
      query = '';
      activeIndex = 0;
    }
  });

  $effect(() => {
    if (activeIndex >= items.length) {
      activeIndex = Math.max(0, items.length - 1);
    }
  });

  function runSelected(): void {
    const chosen = items[activeIndex];
    if (!chosen) return;
    chosen.run();
    onClose();
  }

  function handleInputKeyDown(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = items.length > 0 ? (activeIndex + 1) % items.length : 0;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = items.length > 0 ? (activeIndex - 1 + items.length) % items.length : 0;
    } else if (e.key === 'Home') {
      e.preventDefault();
      activeIndex = 0;
    } else if (e.key === 'End') {
      e.preventDefault();
      activeIndex = Math.max(0, items.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      runSelected();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }
</script>

{#if open}
  <div
    class="cmd-backdrop"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div
      class="cmd-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Tavolozza comandi"
      data-testid="command-palette"
      {@attach focusTrap(() => ({ active: open, onEscape: onClose }))}
    >
      <div class="cmd-input-wrap">
        <input
          data-autofocus
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls="cmd-listbox"
          aria-activedescendant={items[activeIndex] ? `cmd-opt-${items[activeIndex].id}` : undefined}
          class="cmd-input"
          bind:value={query}
          placeholder="Cerca schermate, modelli, temi, harness o prove di velocità..."
          onkeydown={handleInputKeyDown}
        />
        <kbd class="cmd-esc">Esc</kbd>
      </div>

      <div class="cmd-list" id="cmd-listbox" role="listbox" aria-label="Risultati comandi">
        {#each items as item, idx (item.id)}
          <button
            type="button"
            id="cmd-opt-{item.id}"
            role="option"
            aria-selected={idx === activeIndex}
            class={['cmd-row', idx === activeIndex && 'active']}
            onmouseenter={() => (activeIndex = idx)}
            onclick={() => {
              item.run();
              onClose();
            }}
          >
            <span class="cmd-main">
              <span class="cmd-cat">{item.category}</span>
              <span class="cmd-lbl" title={item.label}>{item.label}</span>
            </span>
            <span class="cmd-hint mono">{item.hint}</span>
          </button>
        {/each}
        {#if items.length === 0}
          <p class="cmd-empty">Nessun comando corrispondente a "{query}".</p>
        {/if}
      </div>

      <footer class="cmd-foot">
        <span>↑ ↓ sposta · Invio esegui · Esc chiudi</span>
        <span class="mono">{items.length} risultati</span>
      </footer>
    </div>
  </div>
{/if}

<style>
  .cmd-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.56);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 10vh;
    z-index: 70;
  }

  .cmd-dialog {
    width: min(620px, calc(100vw - 32px));
    background: var(--bg-surface-2);
    border: 1px solid var(--border-strong);
    border-radius: 10px;
    overflow: hidden;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.48);
  }

  .cmd-input-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 12px 0 0;
    border-bottom: 1px solid var(--border-hairline);
  }

  .cmd-input {
    width: 100%;
    padding: 13px 16px;
    border: none;
    background: transparent;
    color: var(--ink-primary);
    font-size: 14px;
    outline: none;
  }

  .cmd-esc {
    font-family: var(--font-mono);
    font-size: 11px;
    padding: 2px 6px;
    border: 1px solid var(--border-strong);
    border-radius: 3px;
    color: var(--ink-muted);
    flex-shrink: 0;
  }

  .cmd-list {
    max-height: 380px;
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .cmd-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 10px;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--ink-primary);
    font-size: 13px;
    cursor: pointer;
    text-align: left;
  }
  .cmd-row:hover,
  .cmd-row.active {
    background: var(--bg-selected);
    border-color: var(--accent-decode);
  }

  .cmd-main {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .cmd-cat {
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 3px;
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
    flex-shrink: 0;
  }

  .cmd-lbl {
    overflow-wrap: anywhere;
    min-width: 0;
  }

  .cmd-hint {
    font-size: 11.5px;
    color: var(--ink-muted);
    flex-shrink: 0;
  }

  .cmd-empty {
    margin: 16px;
    font-size: 12.5px;
    color: var(--ink-muted);
    text-align: center;
  }

  .cmd-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 14px;
    border-top: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    font-size: 11px;
    color: var(--ink-muted);
  }
</style>
