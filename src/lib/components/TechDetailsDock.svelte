<script lang="ts">
  import type {
    BuildInfo,
    EngineRecords,
    ExpertMap,
    ModelEntry,
    ModelSettings,
    RequestRecord,
    TelemetryTick,
  } from '../contract';
  import type { DetailsDockTab } from '../state/appState.svelte';
  import { engineLabel, fmtDec, fmtDurationMs, fmtInt, fmtTimeShort } from '../format';
  import EngineDetailsPane from './EngineDetailsPane.svelte';

  interface Props {
    open: boolean;
    activeTab: DetailsDockTab;
    onSelectTab: (tab: DetailsDockTab) => void;
    onToggleOpen: () => void;
    requests: RequestRecord[];
    buildInfo: BuildInfo | null;
    activeModel: ModelEntry | null;
    /** un motore è acceso (anche esterno, anche in caricamento o arresto) */
    engineRunning: boolean;
    logs: string[];
    tick: TelemetryTick | null;
    engineRecords: EngineRecords | null;
    expertMap: ExpertMap | null;
    expertMapError: string | null;
    onRefreshExpertMap: () => void;
    onSaveModelSettings: (id: string, next: ModelSettings) => Promise<boolean>;
    onRestoreModelSettings: (id: string) => Promise<boolean>;
  }

  let {
    open,
    activeTab,
    onSelectTab,
    onToggleOpen,
    requests,
    buildInfo,
    activeModel,
    engineRunning,
    logs,
    tick,
    engineRecords,
    expertMap,
    expertMapError,
    onRefreshExpertMap,
    onSaveModelSettings,
    onRestoreModelSettings,
  }: Props = $props();

  let draft = $state<ModelSettings | null>(null);
  let draftModelId = $state<string | null>(null);
  let dirty = $state(false);
  let saving = $state(false);
  let savedMsg = $state<string | null>(null);

  // Reviewer fix: models://changed non deve cancellare modifiche non salvate dall'utente!
  $effect(() => {
    const id = activeModel?.manifest.id ?? null;
    if (!activeModel) {
      draft = null;
      draftModelId = null;
      dirty = false;
      return;
    }
    if (id !== draftModelId || !dirty) {
      draft = { ...activeModel.manifest.settings };
      draftModelId = id;
      dirty = false;
      savedMsg = null;
    }
  });

  function isEditable(key: keyof ModelSettings): boolean {
    if (!activeModel) return false;
    return activeModel.editableSettings.includes(key);
  }

  function updateField<K extends keyof ModelSettings>(key: K, value: ModelSettings[K]): void {
    if (!draft) return;
    draft = { ...draft, [key]: value };
    dirty = true;
    savedMsg = null;
  }

  function discardDraft(): void {
    if (!activeModel) return;
    draft = { ...activeModel.manifest.settings };
    dirty = false;
    savedMsg = 'Modifiche scartate';
  }

  async function handleSave(): Promise<void> {
    if (!activeModel || !draft) return;
    saving = true;
    savedMsg = null;
    try {
      const ok = await onSaveModelSettings(activeModel.manifest.id, draft);
      if (ok) {
        dirty = false;
        savedMsg = 'Impostazioni salvate';
      }
    } finally {
      saving = false;
    }
  }

  async function handleRestore(): Promise<void> {
    if (!activeModel) return;
    saving = true;
    savedMsg = null;
    try {
      const ok = await onRestoreModelSettings(activeModel.manifest.id);
      if (ok) {
        dirty = false;
        savedMsg = 'Valori originali ripristinati';
      }
    } finally {
      saving = false;
    }
  }

  function reqStatusLabel(status: RequestRecord['status']): string {
    switch (status) {
      case 'running':
        return 'In corso';
      case 'done':
        return 'Fatto';
      case 'error':
        return 'Errore';
      case 'cancelled':
        return 'Annullata';
    }
  }
</script>

{#snippet calc(fields: string[], name: string)}
  {#if fields.includes(name)}
    <span class="calc-tag">Calcolato</span>
  {/if}
{/snippet}

<section class={['dock', open && 'open']} aria-label="Dettagli tecnici">
  <div class="dock-head">
    <div class="dock-tabs" role="tablist" aria-label="Sezioni dettagli tecnici">
      <button
        type="button"
        role="tab"
        id="dock-tab-requests"
        aria-controls="dock-panel-requests"
        aria-selected={open && activeTab === 'requests'}
        class={['dock-tab', open && activeTab === 'requests' && 'active']}
        onclick={() => {
          onSelectTab('requests');
          if (!open) onToggleOpen();
        }}
      >
        Richieste recenti ({requests.length})
      </button>
      <button
        type="button"
        role="tab"
        id="dock-tab-engine"
        data-testid="dock-tab-engine"
        aria-controls="dock-panel-engine"
        aria-selected={open && activeTab === 'engine'}
        class={['dock-tab', open && activeTab === 'engine' && 'active']}
        onclick={() => {
          onSelectTab('engine');
          if (!open) onToggleOpen();
        }}
      >
        Motore
      </button>
      <button
        type="button"
        role="tab"
        id="dock-tab-build"
        aria-controls="dock-panel-build"
        aria-selected={open && activeTab === 'build'}
        class={['dock-tab', open && activeTab === 'build' && 'active']}
        onclick={() => {
          onSelectTab('build');
          if (!open) onToggleOpen();
        }}
      >
        Build e hardware
      </button>
      <button
        type="button"
        role="tab"
        id="dock-tab-settings"
        aria-controls="dock-panel-settings"
        aria-selected={open && activeTab === 'settings'}
        class={['dock-tab', open && activeTab === 'settings' && 'active']}
        onclick={() => {
          onSelectTab('settings');
          if (!open) onToggleOpen();
        }}
      >
        Impostazioni modello{dirty ? ' •' : ''}
      </button>
      <button
        type="button"
        role="tab"
        id="dock-tab-logs"
        aria-controls="dock-panel-logs"
        aria-selected={open && activeTab === 'logs'}
        class={['dock-tab', open && activeTab === 'logs' && 'active']}
        onclick={() => {
          onSelectTab('logs');
          if (!open) onToggleOpen();
        }}
      >
        Log processo
      </button>
    </div>

    <button type="button" class="dock-toggle" aria-expanded={open} onclick={onToggleOpen}>
      {open ? 'Nascondi dettagli' : 'Mostra dettagli'}
    </button>
  </div>

  {#if open}
    <div
      class="dock-body"
      role="tabpanel"
      tabindex="0"
      id="dock-panel-{activeTab}"
      aria-labelledby="dock-tab-{activeTab}"
    >
      {#if activeTab === 'requests'}
        {#if requests.length > 0}
          <table class="req-table">
            <thead>
              <tr>
                <th>Ora</th>
                <th class="num">Prompt</th>
                <th class="num">Uscita</th>
                <th class="num">Prefill</th>
                <th class="num">Decode</th>
                <th class="num">TTFT</th>
                <th class="num">Durata</th>
                <th class="num">Stato</th>
              </tr>
            </thead>
            <tbody>
              {#each requests as r (r.id)}
                <tr>
                  <td class="mono">{fmtTimeShort(r.at)}</td>
                  <td class="mono num">{fmtInt(r.promptTokens)}{@render calc(r.derived, 'promptTokens')}</td>
                  <td class="mono num">{fmtInt(r.outputTokens)}{@render calc(r.derived, 'outputTokens')}</td>
                  <td class="mono num">{fmtInt(r.prefillTps)}{@render calc(r.derived, 'prefillTps')}</td>
                  <td class="mono num">{fmtDec(r.decodeTps)}{@render calc(r.derived, 'decodeTps')}</td>
                  <td class="mono num">{fmtDurationMs(r.ttftMs)}{@render calc(r.derived, 'ttftMs')}</td>
                  <td class="mono num">{fmtDurationMs(r.durationMs)}{@render calc(r.derived, 'durationMs')}</td>
                  <td class="num">
                    <span class="req-status {r.status}">{reqStatusLabel(r.status)}</span>{@render calc(r.derived, 'status')}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        {:else}
          <p class="dock-empty">Nessuna richiesta registrata in questa sessione.</p>
        {/if}
      {:else if activeTab === 'engine'}
        <EngineDetailsPane
          {tick}
          records={engineRecords}
          {expertMap}
          {expertMapError}
          engineName={engineRunning ? (activeModel ? engineLabel(activeModel.manifest.engine) : 'Questo motore') : null}
          {onRefreshExpertMap}
        />
      {:else if activeTab === 'build'}
        {#if buildInfo}
          <div class="build-grid">
            {#each buildInfo.details as [label, val] (label)}
              <div class="build-row">
                <span class="build-lbl">{label}</span>
                <span class="build-val mono">{val}</span>
              </div>
            {/each}
            <div class="build-row full">
              <span class="build-lbl">Eseguibile</span>
              <span class="build-val mono">{buildInfo.exePath}</span>
            </div>
            <div class="build-row full">
              <span class="build-lbl">Argomenti effettivi</span>
              <span class="build-val mono">{buildInfo.effectiveArgs.join(' ')}</span>
            </div>
          </div>
        {:else}
          <p class="dock-empty">Nessun motore attivo: informazioni di build non disponibili.</p>
        {/if}
      {:else if activeTab === 'settings'}
        {#if activeModel && draft}
          <div class="settings-grid">
            <label class="set-field">
              <span class="set-lbl">
                Porta locale
                {#if !isEditable('port')}<em class="ro-tag">Sola lettura</em>{/if}
              </span>
              <input
                type="number"
                class="set-input mono"
                disabled={!isEditable('port')}
                value={draft.port ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateField('port', v === '' ? null : Number(v));
                }}
              />
            </label>

            <label class="set-field">
              <span class="set-lbl">
                Contesto (token)
                {#if !isEditable('contextTokens')}<em class="ro-tag">Sola lettura</em>{/if}
              </span>
              <input
                type="number"
                class="set-input mono"
                disabled={!isEditable('contextTokens')}
                value={draft.contextTokens ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateField('contextTokens', v === '' ? null : Number(v));
                }}
              />
            </label>

            <label class="set-field">
              <span class="set-lbl">
                Cache KV
                {#if !isEditable('kvType')}<em class="ro-tag">Sola lettura</em>{/if}
              </span>
              <input
                type="text"
                class="set-input mono"
                disabled={!isEditable('kvType')}
                value={draft.kvType ?? ''}
                placeholder="Non disponibile"
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateField('kvType', v.trim() === '' ? null : v);
                }}
              />
            </label>

            <label class="set-field">
              <span class="set-lbl">
                Temperatura
                {#if !isEditable('temperature')}<em class="ro-tag">Sola lettura</em>{/if}
              </span>
              <input
                type="number"
                step="0.05"
                class="set-input mono"
                disabled={!isEditable('temperature')}
                value={draft.temperature ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateField('temperature', v === '' ? null : Number(v));
                }}
              />
            </label>

            <label class="set-field">
              <span class="set-lbl">
                Ragionamento
                {#if !isEditable('reasoningEffort')}<em class="ro-tag">Sola lettura</em>{/if}
              </span>
              <input
                type="text"
                class="set-input mono"
                disabled={!isEditable('reasoningEffort')}
                value={draft.reasoningEffort ?? ''}
                placeholder="Non supportato"
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateField('reasoningEffort', v.trim() === '' ? null : v);
                }}
              />
            </label>

            <label class="set-field">
              <span class="set-lbl">
                Max token uscita
                {#if !isEditable('maxOutputTokens')}<em class="ro-tag">Sola lettura</em>{/if}
              </span>
              <input
                type="number"
                class="set-input mono"
                disabled={!isEditable('maxOutputTokens')}
                value={draft.maxOutputTokens ?? ''}
                oninput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  updateField('maxOutputTokens', v === '' ? null : Number(v));
                }}
              />
            </label>
          </div>
          <div class="settings-foot">
            <span class="saved-msg">
              {#if dirty}
                Modifiche non salvate · {activeModel.manifest.id}
              {:else}
                {savedMsg ?? `Profilo: ${activeModel.manifest.id}`}
              {/if}
            </span>
            <div class="settings-btns">
              {#if dirty}
                <button type="button" class="btn-subtle" disabled={saving} onclick={discardDraft}>
                  Scarta
                </button>
              {/if}
              <button type="button" class="btn-subtle" disabled={saving} onclick={handleRestore}>
                Ripristina
              </button>
              <button type="button" class="btn-save" disabled={saving} onclick={handleSave}>
                Salva impostazioni
              </button>
            </div>
          </div>
        {:else}
          <p class="dock-empty">Nessun manifesto selezionato (motore fermo o esterno in sola lettura).</p>
        {/if}
      {:else}
        <pre class="log-box mono">{logs.join('\n') || 'Nessuna riga di log disponibile.'}</pre>
      {/if}
    </div>
  {/if}
</section>

<style>
  .calc-tag {
    font-family: var(--font-ui);
    font-size: 10.5px;
    font-weight: 600;
    margin-left: 5px;
    padding: 1px 6px;
    border-radius: 3px;
    border: 1px solid var(--border-strong);
    color: var(--ink-secondary);
    white-space: nowrap;
  }
  .dock {
    border-top: 1px solid var(--border-hairline);
    padding-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    flex-shrink: 0;
  }

  .dock-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .dock-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    overflow-x: auto;
  }

  .dock-tab {
    padding: 5px 10px;
    border: none;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--ink-secondary);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .dock-tab:hover {
    color: var(--ink-primary);
  }
  .dock-tab.active {
    color: var(--ink-primary);
    border-bottom-color: var(--accent-decode);
  }

  .dock-toggle {
    padding: 4px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    color: var(--ink-secondary);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .dock-toggle:hover {
    color: var(--ink-primary);
    border-color: var(--border-strong);
  }

  .dock-body {
    max-height: 205px;
    overflow-y: auto;
    padding-right: 4px;
  }

  .req-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
  }
  .req-table th {
    text-align: left;
    font-weight: 600;
    color: var(--ink-muted);
    padding: 5px 8px 7px;
    border-bottom: 1px solid var(--border-hairline);
  }
  .req-table td {
    padding: 7px 8px;
    border-bottom: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
  }
  .req-table .num {
    text-align: right;
  }
  .req-status.running {
    color: var(--accent-decode);
    font-weight: 600;
  }
  .req-status.done {
    color: var(--accent-ok);
  }
  .req-status.error {
    color: var(--accent-err-ink);
  }

  .build-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 20px;
  }

  .build-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 5px 0;
    border-bottom: 1px solid var(--border-hairline);
    font-size: 12.5px;
  }
  .build-row.full {
    grid-column: 1 / -1;
  }
  .build-lbl {
    color: var(--ink-muted);
    flex-shrink: 0;
  }
  .build-val {
    color: var(--ink-primary);
    text-align: right;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .settings-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px 14px;
  }

  .set-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .set-lbl {
    font-size: 11.5px;
    color: var(--ink-secondary);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .ro-tag {
    font-style: normal;
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 3px;
    border: 1px solid var(--border-hairline);
    color: var(--ink-muted);
  }

  .set-input {
    padding: 5px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 12px;
  }
  .set-input:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .settings-foot {
    margin-top: 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .saved-msg {
    font-size: 12px;
    color: var(--ink-secondary);
  }
  .settings-btns {
    display: flex;
    gap: 8px;
  }
  .btn-subtle {
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: transparent;
    color: var(--ink-primary);
    font-size: 12px;
    cursor: pointer;
  }
  .btn-save {
    padding: 5px 12px;
    border-radius: var(--radius-sm);
    border: none;
    background: var(--accent-decode);
    color: var(--accent-decode-ink);
    font-size: 12px;
    font-weight: 650;
    cursor: pointer;
  }

  .log-box {
    margin: 0;
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    color: var(--ink-secondary);
    font-size: 11.5px;
    line-height: 1.55;
    white-space: pre-wrap;
  }

  .dock-empty {
    margin: 8px 0;
    font-size: 12.5px;
    color: var(--ink-muted);
  }

  @media (max-width: 1320px) {
    .dock-tabs {
      gap: 2px;
    }

    .dock-tab {
      padding: 4px 6px;
      font-size: 11.5px;
    }

    .dock-toggle {
      padding: 3px 8px;
      font-size: 11px;
    }

    .settings-grid,
    .build-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
