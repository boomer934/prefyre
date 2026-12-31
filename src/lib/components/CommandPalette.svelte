<script lang="ts">
  import type { HarnessInfo, ModelEntry } from '../contract';
  import { engineLabel } from '../format';
  import type { NavView } from '../state/appState.svelte';
  import { resolvePresetTheme, THEME_PRESETS } from '../themes';
  import { focusTrap } from '../utils/focusTrap';
  import AppIcon, { type IconName } from './AppIcon.svelte';

  interface CommandItem {
    id: string;
    label: string;
    category: string;
    hint: string;
    icon: IconName;
    run: () => void;
  }

  interface Props {
    open: boolean;
    models: ModelEntry[];
    harnesses: HarnessInfo[];
    isExternalActive: boolean;
    hasActiveModel: boolean;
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

  function harnessIcon(h: HarnessInfo): IconName {
    if (h.mode === 'window') return 'win';
    if (h.id === 'deepseek-harness') return 'globe';
    return 'term';
  }

  const items = $derived.by<CommandItem[]>(() => {
    const activeModel = activeModelId
      ? models.find((m) => m.manifest.id === activeModelId) ?? null
      : null;

    const base: CommandItem[] = [];

    if (isExternalActive) {
      base.push({
        id: 'act-detach',
        label: 'Scollega motore esterno (senza chiuderlo)',
        category: 'Motore',
        hint: 'Sola lettura',
        icon: 'x',
        run: onDetachExternal,
      });
    } else if (hasActiveModel) {
      base.push({
        id: 'act-stop',
        label: activeModel ? `Ferma ${activeModel.manifest.name}` : 'Ferma il modello attivo',
        category: 'Motore',
        hint: 'Arresto',
        icon: 'stop',
        run: onStopModel,
      });
    }

    base.push(
      {
        id: 'act-copy',
        label: 'Copia endpoint locale',
        category: 'Azioni',
        hint: 'Appunti',
        icon: 'copy',
        run: onCopyEndpoint,
      },
      {
        id: 'act-themes',
        label: 'Apri selettore temi e gradienti',
        category: 'Azioni',
        hint: 'Aspetto',
        icon: 'sun',
        run: onOpenThemes,
      },
      {
        id: 'act-ext',
        label: 'Gestisci motori esterni rilevati',
        category: 'Azioni',
        hint: 'Sola lettura',
        icon: 'gear',
        run: onOpenExternalDialog,
      },
    );

    const benchTarget = activeModel?.startable ? activeModel : null;
    if (benchTarget) {
      base.push({
        id: 'act-bench',
        label: `Esegui prova di velocità (${benchTarget.manifest.name})`,
        category: 'Azioni',
        hint: 'Velocità',
        icon: 'gauge',
        run: () => {
          onNavigate('bench');
          onRunBench(benchTarget.manifest.id);
        },
      });
    }

    base.push(
      { id: 'nav-monitor', label: 'Vai a Monitoraggio', category: 'Schermate', hint: '', icon: 'pulse', run: () => onNavigate('monitor') },
      { id: 'nav-library', label: 'Vai a Libreria', category: 'Schermate', hint: '', icon: 'lib', run: () => onNavigate('library') },
      { id: 'nav-harnesses', label: 'Vai a Harness', category: 'Schermate', hint: '', icon: 'term', run: () => onNavigate('harnesses') },
      { id: 'nav-bench', label: 'Vai a Velocità', category: 'Schermate', hint: '', icon: 'gauge', run: () => onNavigate('bench') },
      { id: 'nav-chat', label: 'Vai a Chat rapida', category: 'Schermate', hint: '', icon: 'chat', run: () => onNavigate('chat') },
      { id: 'nav-settings', label: 'Vai a Impostazioni', category: 'Schermate', hint: '', icon: 'gear', run: () => onNavigate('settings') },
    );

    for (const m of models) {
      if (!m.startable || m.manifest.id === activeModelId) continue;
      base.push({
        id: `start-${m.manifest.id}`,
        label: `Avvia ${m.manifest.name}`,
        category: 'Modelli',
        hint: engineLabel(m.manifest.engine),
        icon: 'play',
        run: () => onStartModel(m.manifest.id),
      });
    }

    for (const h of harnesses) {
      base.push({
        id: `harness-${h.id}`,
        label: `Apri ${h.name}`,
        category: 'Harness',
        hint: h.mode === 'window' ? 'Finestra' : 'Terminale',
        icon: harnessIcon(h),
        run: () => onOpenHarness(h),
      });
    }

    for (const t of THEME_PRESETS) {
      base.push({
        id: `theme-${t.id}`,
        label: `Tema: ${t.name}`,
        category: 'Temi',
        hint: resolvePresetTheme(t.id).polarity === 'light' ? 'Chiaro' : 'Scuro',
        icon: 'sun',
        run: () => onSelectTheme(t.id),
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) return base;
    return base.filter((i) => `${i.category} ${i.label} ${i.hint}`.toLowerCase().includes(q));
  });

  const groupedItems = $derived.by(() => {
    const out: Array<{ item: CommandItem; index: number; showHeading: boolean }> = [];
    let lastCategory = '';
    items.forEach((item, index) => {
      const showHeading = item.category !== lastCategory;
      lastCategory = item.category;
      out.push({ item, index, showHeading });
    });
    return out;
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

  function scrollActiveIntoView(): void {
    const active = items[activeIndex];
    if (!active) return;
    document.getElementById(`cmd-opt-${active.id}`)?.scrollIntoView({ block: 'nearest' });
  }

  function runSelected(): void {
    const chosen = items[activeIndex];
    if (!chosen) return;
    chosen.run();
    onClose();
  }

  function handleInputKeyDown(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (items.length === 0) return;
      activeIndex = (activeIndex + 1) % items.length;
      scrollActiveIntoView();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length === 0) return;
      activeIndex = (activeIndex - 1 + items.length) % items.length;
      scrollActiveIntoView();
    } else if (e.key === 'Home') {
      e.preventDefault();
      activeIndex = 0;
      scrollActiveIntoView();
    } else if (e.key === 'End') {
      e.preventDefault();
      activeIndex = Math.max(0, items.length - 1);
      scrollActiveIntoView();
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
    class="scrim top"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div
      class="sheet cmd"
      role="dialog"
      aria-modal="true"
      aria-label="Comandi rapidi"
      data-testid="command-palette"
      {@attach focusTrap(() => ({ active: open, onEscape: onClose }))}
    >
      <div class="cmd-q">
        <AppIcon name="search" />
        <input
          id="cmd-q"
          data-autofocus
          type="text"
          role="combobox"
          aria-label="Cerca un comando"
          aria-expanded="true"
          aria-controls="cmd-l"
          aria-activedescendant={items[activeIndex] ? `cmd-opt-${items[activeIndex].id}` : undefined}
          bind:value={query}
          placeholder="Cerca schermate, modelli, harness e temi"
          onkeydown={handleInputKeyDown}
        />
      </div>

      <div class="cmd-l" id="cmd-l" role="listbox" aria-label="Comandi">
        {#each groupedItems as entry (entry.item.id)}
          {#if entry.showHeading}
            <h3 role="presentation">{entry.item.category}</h3>
          {/if}
          <button
            type="button"
            class="mi"
            id="cmd-opt-{entry.item.id}"
            role="option"
            tabindex="-1"
            aria-selected={entry.index === activeIndex}
            onmouseenter={() => (activeIndex = entry.index)}
            onclick={() => {
              entry.item.run();
              onClose();
            }}
          >
            <AppIcon name={entry.item.icon} />
            <span class="cut">{entry.item.label}</span>
            {#if entry.item.hint}
              <span class="end">{entry.item.hint}</span>
            {/if}
          </button>
        {:else}
          <p class="dim" style="padding: 26px; text-align: center">
            Nessun comando corrispondente a “{query}”.
          </p>
        {/each}
      </div>
    </div>
  </div>
{/if}
