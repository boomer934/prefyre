<script lang="ts">
  import type { AppSettings } from '../contract';
  import { fmtDec } from '../format';
  import type { AppStateStore } from '../state/appState.svelte';
  import { THEME_PRESETS } from '../themes';
  import AppIcon from '../components/AppIcon.svelte';
  import SectionNotice from '../components/SectionNotice.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  const MOTION_OPTIONS: readonly { id: AppSettings['motion']; label: string }[] = [
    { id: 'system', label: 'Sistema' },
    { id: 'full', label: 'Completo' },
    { id: 'reduced', label: 'Ridotto' },
  ];

  let newFolderInput = $state('');
  let draggingTemp = $state<number | null>(null);

  const motionIdx = $derived(
    Math.max(0, MOTION_OPTIONS.findIndex((m) => m.id === store.settings.motion)),
  );

  const shownTempAlert = $derived(draggingTemp ?? store.settings.tempAlertC);
  const tempSliderPct = $derived(Math.max(0, Math.min(100, ((shownTempAlert - 60) / 35) * 100)));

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
    if (picked) await handleAddFolder(picked);
  }

  async function handleRemoveFolder(folder: string): Promise<void> {
    const ok = await patchSettings({
      modelFolders: store.settings.modelFolders.filter((f) => f !== folder),
    });
    if (ok) {
      store.pushToast({ tone: 'info', title: 'Cartella rimossa dall’elenco', detail: folder });
    }
  }

  function handleFolderSubmit(ev: Event): void {
    ev.preventDefault();
    void handleAddFolder();
  }
</script>

<div class="page" data-testid="settings-view">
  <div class="set">
    <h1>Impostazioni</h1>

    {#if !store.settingsLoaded && !store.sectionErrors.settings}
      <SectionNotice
        error="Impostazioni non ancora caricate dal core."
        staleNote="Il salvataggio è bloccato finché la lettura iniziale non riesce."
        onRetry={() => void store.retrySettingsLoad()}
        testid="settings-load-guard"
      />
    {:else if store.sectionErrors.settings}
      <SectionNotice
        error={store.sectionErrors.settings}
        staleNote={!store.settingsLoaded
          ? 'Il salvataggio è bloccato finché la lettura iniziale non riesce.'
          : 'I dati qui sotto sono gli ultimi letti.'}
        onRetry={() => void store.retrySettingsLoad()}
        testid="settings-load-guard"
      />
    {/if}

    <div class="gh"><h2>Aspetto</h2></div>
    <div class="grp">
      <div class="sws" role="group" aria-label="Tema">
        {#each THEME_PRESETS as t (t.id)}
          <button
            type="button"
            class="swt"
            aria-pressed={store.settings.theme.preset === t.id}
            disabled={!store.settingsLoaded}
            onclick={() => void store.selectPresetTheme(t.id)}
          >
            <i style="background: linear-gradient({t.angleDeg}deg, {t.from}, {t.to})"></i>
            {t.name}
          </button>
        {/each}
      </div>

      <div class="li">
        <div class="lab">
          Gradiente personalizzato
          <div class="sub num">
            Attivo: {store.activeTheme.name}. Contrasto minimo {fmtDec(store.activeTheme.contrast.minOverallContrast)}:1
          </div>
        </div>
        <button
          type="button"
          class="btn"
          disabled={!store.settingsLoaded}
          onclick={() => (store.themeModalOpen = true)}
        >
          Personalizza
        </button>
      </div>

      <div class="li">
        <div class="lab">
          Movimento
          <div class="sub">L’animazione si ferma sempre a finestra nascosta e a riposo.</div>
        </div>
        <div
          class="seg"
          role="group"
          aria-label="Preferenza movimento"
          style="--n:{MOTION_OPTIONS.length};--k:{motionIdx}"
        >
          {#each MOTION_OPTIONS as m (m.id)}
            <button
              type="button"
              aria-pressed={store.settings.motion === m.id}
              disabled={!store.settingsLoaded}
              onclick={() => void patchSettings({ motion: m.id })}
            >
              {m.label}
            </button>
          {/each}
        </div>
      </div>
    </div>

    <div class="gh"><h2>Chiusura e avvio</h2></div>
    <div class="grp">
      <div class="li">
        <span class="lab">Riduci nell’area di notifica alla chiusura</span>
        <button
          type="button"
          class="sw"
          role="switch"
          aria-checked={store.settings.closeToTray}
          aria-label="Riduci nell’area di notifica alla chiusura"
          data-testid="toggle-close-to-tray"
          disabled={!store.settingsLoaded}
          onclick={() => void patchSettings({ closeToTray: !store.settings.closeToTray })}
        ></button>
      </div>
      <div class="li">
        <div class="lab">
          Avvio automatico con Windows
          <div class="sub">Senza avviare alcun modello.</div>
        </div>
        <button
          type="button"
          class="sw"
          role="switch"
          aria-checked={store.settings.startWithWindows}
          aria-label="Avvio automatico con Windows"
          data-testid="toggle-start-windows"
          disabled={!store.settingsLoaded}
          onclick={() =>
            void patchSettings({ startWithWindows: !store.settings.startWithWindows })}
        ></button>
      </div>
    </div>
    <p class="gf">
      {store.settings.closeToTray
        ? 'Chiudendo la finestra, modelli e harness restano accesi e l’icona resta vicino all’orologio.'
        : 'Chiudendo la finestra si ferma tutto ciò che Prefyre ha avviato.'} «Esci» dal menu dell’icona ferma sempre tutto.
    </p>

    <div class="gh"><h2>GPU</h2></div>
    <div class="grp">
      <div class="li">
        <div class="lab">
          Soglia avviso temperatura
          <div class="sub">Una notifica quando la GPU la raggiunge.</div>
        </div>
        <input
          type="range"
          min="60"
          max="95"
          step="1"
          value={shownTempAlert}
          style="--v: {tempSliderPct}%"
          aria-label="Soglia temperatura GPU in gradi Celsius"
          disabled={!store.settingsLoaded}
          oninput={(e) => {
            draggingTemp = Number((e.currentTarget as HTMLInputElement).value);
          }}
          onchange={(e) => {
            const val = Number((e.currentTarget as HTMLInputElement).value);
            draggingTemp = null;
            void patchSettings({ tempAlertC: val });
          }}
        />
        <span
          class="num"
          style="width: 44px; text-align: right"
          data-testid="temp-alert-value"
        >
          {shownTempAlert} °C
        </span>
      </div>
    </div>

    <div class="gh">
      <h2>Cartelle dei modelli</h2>
      <button
        type="button"
        class="btn"
        disabled={!store.settingsLoaded}
        onclick={() => void handlePickModelFolder()}
      >
        Sfoglia e aggiungi
      </button>
    </div>
    <div class="grp" data-testid="model-folders-list">
      {#each store.settings.modelFolders as folder (folder)}
        <div class="li">
          <AppIcon name="folder" class="dim" />
          <code class="lab cut" title={folder}>{folder}</code>
          <button
            type="button"
            class="ib"
            aria-label="Rimuovi {folder}"
            title="Rimuovi {folder}"
            disabled={!store.settingsLoaded}
            onclick={() => void handleRemoveFolder(folder)}
          >
            <AppIcon name="x" size="sm" />
          </button>
        </div>
      {/each}

      <form class="li" onsubmit={handleFolderSubmit}>
        <AppIcon name="plus" class="dim" />
        <input
          class="field l mono"
          style="flex: 1; width: auto"
          bind:value={newFolderInput}
          placeholder="C:\Users\utente\llm\nuovi-modelli"
          aria-label="Percorso nuova cartella modelli"
          disabled={!store.settingsLoaded}
        />
        <button
          type="submit"
          class="btn"
          data-testid="add-model-folder-btn"
          disabled={!store.settingsLoaded || newFolderInput.trim().length === 0}
        >
          Aggiungi
        </button>
      </form>
    </div>
    <p class="gf">Prefyre le osserva per scoprire nuovi pesi GGUF e profili locali.</p>

    <div class="gh"><h2>Caratteri</h2></div>
    <div class="grp">
      <div class="li">
        <div class="lab">
          Inter e JetBrains Mono
          <div class="sub">Inclusi nell’app con licenza SIL OFL 1.1, senza richieste di rete.</div>
        </div>
        <a class="link" href="/fonts/LICENZA-Inter-OFL.txt" target="_blank" rel="noreferrer">
          Licenza Inter
        </a>
        <a class="link" href="/fonts/LICENZA-JetBrainsMono-OFL.txt" target="_blank" rel="noreferrer">
          Licenza JetBrains Mono
        </a>
      </div>
    </div>
  </div>
</div>
