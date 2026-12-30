<script lang="ts">
  import { APP_NAME } from '../brand';
  import type { AppSettings } from '../contract';
  import { THEME_PRESETS } from '../themes';
  import type { AppStateStore } from '../state/appState.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  let newFolderInput = $state('');

  async function patchSettings(partial: Partial<AppSettings>): Promise<boolean> {
    const snap = $state.snapshot(store.settings);
    return store.saveSettings({ ...snap, ...partial });
  }

  async function handleAddFolder(path?: string): Promise<void> {
    const raw = (path ?? newFolderInput).trim();
    if (!raw) return;
    if (store.settings.modelFolders.includes(raw)) {
      store.pushToast({ tone: 'info', title: 'Cartella già presente nell’elenco' });
      return;
    }
    const ok = await patchSettings({
      modelFolders: [...store.settings.modelFolders, raw],
    });
    if (ok) {
      newFolderInput = '';
      store.pushToast({ tone: 'ok', title: 'Cartella modelli aggiunta', detail: raw });
    }
  }

  async function handlePickModelFolder(): Promise<void> {
    const picked = await store.pickFolder();
    if (picked) {
      await handleAddFolder(picked);
    }
  }

  async function handleRemoveFolder(folder: string): Promise<void> {
    const ok = await patchSettings({
      modelFolders: store.settings.modelFolders.filter((f) => f !== folder),
    });
    if (ok) {
      store.pushToast({ tone: 'info', title: 'Cartella rimossa dall’elenco', detail: folder });
    }
  }
</script>

<section class="settings-page" aria-label="Impostazioni" data-testid="settings-view">
  <header class="page-head">
    <h1>Impostazioni di {APP_NAME}</h1>
    <p class="page-sub">
      Temi WCAG AA, movimento, comportamento su Windows, soglia termica e cartelle dei modelli.
    </p>
  </header>

  {#if !store.settingsLoaded}
    <div class="sec-err" role="alert" data-testid="settings-load-guard">
      <div>
        <strong>Impostazioni non ancora caricate dal core.</strong>
        <p>
          {store.sectionErrors.settings?.message ?? 'Il salvataggio è bloccato finché la lettura iniziale non riesce, per proteggere la tua configurazione.'}
        </p>
      </div>
      <button type="button" class="btn-outline-sm" onclick={() => void store.retrySettingsLoad()}>
        Riprova caricamento
      </button>
    </div>
  {/if}

  <div class="settings-list">
    <!-- Temi (8 preset + custom WCAG AA) -->
    <section class="set-card">
      <div class="set-row-top">
        <div>
          <h2>Tema e gradiente</h2>
          <p class="sub-note">
            Attivo: <strong>{store.activeTheme.name}</strong> ·
            Contrasto minimo reale verificato:
            <span class="mono">{store.activeTheme.contrast.minOverallContrast.toFixed(1).replace('.', ',')}:1 (WCAG AA)</span>
          </p>
        </div>
        <button
          type="button"
          class="btn-primary-sm"
          disabled={!store.settingsLoaded}
          onclick={() => (store.themeModalOpen = true)}
        >
          Personalizza gradiente
        </button>
      </div>

      <div class="preset-chips">
        {#each THEME_PRESETS as p (p.id)}
          <button
            type="button"
            class={['preset-chip', store.settings.theme.preset === p.id && 'active']}
            aria-pressed={store.settings.theme.preset === p.id}
            disabled={!store.settingsLoaded}
            onclick={() => void store.selectPresetTheme(p.id)}
          >
            <span
              class="chip-swatch"
              style="background: linear-gradient({p.angleDeg}deg, {p.from}, {p.to} 70%, {p.accentDecode})"
            ></span>
            <span>{p.name}</span>
          </button>
        {/each}
      </div>
    </section>

    <!-- Movimento e animazioni -->
    <div class="set-row">
      <div>
        <strong>Movimento e riduzione animazioni</strong>
        <p class="sub-note">
          Predefinito: Sistema. La camera si ferma sempre a finestra nascosta e in quiete (0% GPU).
        </p>
      </div>
      <div class="motion-btns" role="group" aria-label="Preferenza movimento">
        <button
          type="button"
          class={['btn-outline-sm', store.settings.motion === 'system' && 'selected-opt']}
          aria-pressed={store.settings.motion === 'system'}
          disabled={!store.settingsLoaded}
          onclick={() => void patchSettings({ motion: 'system' })}
        >
          Sistema
        </button>
        <button
          type="button"
          class={['btn-outline-sm', store.settings.motion === 'full' && 'selected-opt']}
          aria-pressed={store.settings.motion === 'full'}
          disabled={!store.settingsLoaded}
          onclick={() => void patchSettings({ motion: 'full' })}
        >
          Completo
        </button>
        <button
          type="button"
          class={['btn-outline-sm', store.settings.motion === 'reduced' && 'selected-opt']}
          aria-pressed={store.settings.motion === 'reduced'}
          disabled={!store.settingsLoaded}
          onclick={() => void patchSettings({ motion: 'reduced' })}
        >
          Ridotto
        </button>
      </div>
    </div>

    <!-- Area di notifica -->
    <div class="set-row">
      <div>
        <strong>Riduci nell’area di notifica alla chiusura</strong>
        <p class="sub-note">
          Se è attivo, chiudendo la finestra modelli e harness restano accesi e l’icona resta vicino all’orologio. Se è
          disattivo, la chiusura ferma tutto ciò che Prefyre ha avviato. «Esci» dal menu dell’icona ferma sempre tutto.
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={store.settings.closeToTray}
        data-testid="toggle-close-to-tray"
        class={['switch-btn', store.settings.closeToTray && 'on']}
        disabled={!store.settingsLoaded}
        onclick={() => void patchSettings({ closeToTray: !store.settings.closeToTray })}
      >
        <span class="switch-knob"></span>
        <span class="switch-lbl">{store.settings.closeToTray ? 'Attivo' : 'Disattivo'}</span>
      </button>
    </div>

    <!-- Avvio con Windows -->
    <div class="set-row">
      <div>
        <strong>Avvio automatico con Windows</strong>
        <p class="sub-note">Avvia {APP_NAME} all’accesso su Windows 11 senza avviare alcun modello automaticamente.</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={store.settings.startWithWindows}
        data-testid="toggle-start-windows"
        class={['switch-btn', store.settings.startWithWindows && 'on']}
        disabled={!store.settingsLoaded}
        onclick={() => void patchSettings({ startWithWindows: !store.settings.startWithWindows })}
      >
        <span class="switch-knob"></span>
        <span class="switch-lbl">{store.settings.startWithWindows ? 'Attivo' : 'Disattivo'}</span>
      </button>
    </div>

    <!-- Soglia temperatura GPU -->
    <div class="set-row">
      <div>
        <strong>Soglia avviso temperatura GPU</strong>
        <p class="sub-note">Mostra una notifica se la GPU raggiunge o supera questa soglia termica.</p>
      </div>
      <div class="temp-ctrl">
        <input
          type="range"
          min="60"
          max="95"
          step="1"
          aria-label="Soglia temperatura GPU in gradi Celsius"
          disabled={!store.settingsLoaded}
          value={store.settings.tempAlertC}
          onchange={(e) => void patchSettings({ tempAlertC: Number((e.currentTarget as HTMLInputElement).value) })}
        />
        <span class="mono temp-val" data-testid="temp-alert-value">{store.settings.tempAlertC} °C</span>
      </div>
    </div>

    <!-- Cartelle dei modelli (modelFolders) -->
    <section class="set-card" aria-label="Cartelle dei modelli">
      <div class="set-row-top">
        <div>
          <h2>Cartelle dei modelli ({store.settings.modelFolders.length})</h2>
          <p class="sub-note">Cartelle osservate da {APP_NAME} per scoprire nuovi pesi GGUF e profili locali.</p>
        </div>
        <button
          type="button"
          class="btn-outline-sm"
          disabled={!store.settingsLoaded}
          onclick={() => void handlePickModelFolder()}
        >
          Sfoglia e aggiungi
        </button>
      </div>

      <div class="folder-add-row">
        <input
          type="text"
          class="mono folder-input"
          bind:value={newFolderInput}
          placeholder="Es. C:\Users\utente\llm\nuovi-modelli"
          aria-label="Percorso nuova cartella modelli"
          disabled={!store.settingsLoaded}
        />
        <button
          type="button"
          class="btn-outline-sm"
          data-testid="add-model-folder-btn"
          disabled={!store.settingsLoaded || newFolderInput.trim().length === 0}
          onclick={() => void handleAddFolder()}
        >
          Aggiungi percorso
        </button>
      </div>

      <div class="folders-list" data-testid="model-folders-list">
        {#each store.settings.modelFolders as folder (folder)}
          <div class="folder-item">
            <span class="mono folder-path">{folder}</span>
            <button
              type="button"
              class="btn-danger-xs"
              disabled={!store.settingsLoaded}
              onclick={() => void handleRemoveFolder(folder)}
            >
              Rimuovi
            </button>
          </div>
        {/each}
        {#if store.settings.modelFolders.length === 0}
          <p class="sub-note">Nessuna cartella configurata.</p>
        {/if}
      </div>
    </section>

    <!-- Licenza caratteri locali -->
    <div class="set-row">
      <div>
        <strong>Caratteri locali (SIL OFL 1.1)</strong>
        <p class="sub-note">Mona Sans Variable e JetBrains Mono inclusi localmente senza richieste di rete.</p>
      </div>
      <a class="btn-outline-sm" href="/fonts/OFL.txt" target="_blank" rel="noreferrer">
        Licenza OFL.txt
      </a>
    </div>
  </div>
</section>

<style>
  .settings-page {
    display: flex;
    flex-direction: column;
    gap: 14px;
    flex: 1 1 auto;
    min-height: 0;
  }

  .page-head h1 {
    margin: 0;
    font-size: 24px;
    font-weight: 700;
  }
  .page-sub {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--ink-secondary);
  }

  .sec-err {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    border-radius: var(--radius-md);
    background: var(--accent-err-soft);
    border: 1px solid var(--accent-err);
    color: var(--accent-err-ink);
    font-size: 12.5px;
  }
  .sec-err p {
    margin: 2px 0 0;
  }

  .settings-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .set-row,
  .set-card {
    padding: 14px 16px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
  }

  .set-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }

  .set-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .set-card h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
  }
  .set-row-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .sub-note {
    margin: 3px 0 0;
    font-size: 12.5px;
    color: var(--ink-secondary);
  }

  .preset-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 7px;
  }
  .preset-chip {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 5px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 12px;
    cursor: pointer;
  }
  .preset-chip.active {
    border-color: var(--accent-decode);
    background: var(--bg-selected);
  }
  .chip-swatch {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 1px solid var(--border-strong);
  }

  .motion-btns {
    display: flex;
    gap: 6px;
  }
  /* stessa specificità di .btn-outline-sm, che viene dopo: serve la doppia classe per vincere */
  .btn-outline-sm.selected-opt {
    border-color: var(--accent-decode);
    background: var(--accent-decode-soft);
  }

  .switch-btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .switch-knob {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--ink-muted);
  }
  .switch-btn.on {
    border-color: var(--accent-ok);
  }
  .switch-btn.on .switch-knob {
    background: var(--accent-ok);
  }

  .temp-ctrl {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .temp-ctrl input[type='range'] {
    accent-color: var(--accent-decode);
    width: 150px;
  }
  .temp-val {
    min-width: 5ch;
    text-align: right;
    font-weight: 650;
  }

  .folder-add-row {
    display: flex;
    gap: 8px;
  }
  .folder-input {
    flex: 1 1 auto;
    padding: 6px 9px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
    font-size: 12px;
  }

  .folders-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .folder-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-2);
    border: 1px solid var(--border-hairline);
  }
  .folder-path {
    font-size: 12px;
    color: var(--ink-secondary);
    word-break: break-all;
  }

  .btn-primary-sm,
  .btn-outline-sm,
  .btn-danger-xs {
    padding: 5px 11px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-decoration: none;
  }
  .btn-primary-sm {
    border: none;
    background: var(--accent-decode);
    color: var(--accent-decode-ink);
  }
  .btn-outline-sm {
    border: 1px solid var(--border-strong);
    background: var(--bg-surface-2);
    color: var(--ink-primary);
  }
  .btn-danger-xs {
    padding: 3px 8px;
    border: 1px solid var(--accent-err);
    background: var(--accent-err-soft);
    color: var(--accent-err-ink);
  }
  button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
