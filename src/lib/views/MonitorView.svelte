<script lang="ts">
  import { APP_NAME } from '../brand';
  import {
    engineLabel,
    fmtContextShort,
    fmtDec,
    fmtDiskSpeed,
    fmtDurationMs,
    fmtGb,
    fmtInt,
    fmtPct,
  } from '../format';
  import type { AppStateStore } from '../state/appState.svelte';
  import FlowChamber from '../components/FlowChamber.svelte';
  import TechDetailsDock from '../components/TechDetailsDock.svelte';
  import FirstRunBanner from '../components/FirstRunBanner.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  type HeroMode =
    | 'decode'
    | 'prefill'
    | 'starting'
    | 'stopping'
    | 'ready-idle'
    | 'ready-no-telemetry'
    | 'idle'
    | 'failed';

  // Blocker 3: stati distinti e onesti di RunState + inference
  const heroMode = $derived.by<HeroMode>(() => {
    const rs = store.runState;
    if (rs.state === 'failed') return 'failed';
    if (rs.state === 'starting') return 'starting';
    if (rs.state === 'stopping') return 'stopping';
    if (rs.state === 'idle') return 'idle';
    const inf = store.latestTick?.inference;
    // activity null = il motore non dice cosa sta facendo: mai "Pronto in attesa"
    if (!inf || inf.activity === null) return 'ready-no-telemetry';
    if (inf.activity === 'prefill') return 'prefill';
    if (inf.activity === 'decode') return 'decode';
    return 'ready-idle';
  });

  const derivedSet = $derived(new Set(store.latestTick?.inference?.derived ?? []));

  const peakDecodeTps = $derived.by<number | null>(() => {
    let peak = -1;
    for (const tk of store.history) {
      const v = tk.inference?.decodeTps;
      if (v !== null && v !== undefined && v > peak) peak = v;
    }
    return peak >= 0 ? peak : null;
  });

  const avgDecodeTps = $derived.by<number | null>(() => {
    let sum = 0;
    let count = 0;
    for (const tk of store.history) {
      const v = tk.inference?.decodeTps;
      if (v !== null && v !== undefined) {
        sum += v;
        count++;
      }
    }
    return count > 0 ? sum / count : null;
  });

  const vramRatio = $derived.by<number | null>(() => {
    const u = store.latestTick?.gpu?.vramUsedBytes;
    const tot = store.latestTick?.gpu?.vramTotalBytes;
    if (u === null || u === undefined || tot === null || tot === undefined || tot <= 0) return null;
    return Math.max(0, Math.min(1, u / tot));
  });

  const ramRatio = $derived.by<number | null>(() => {
    const s = store.latestTick?.system;
    if (!s || s.ramTotalBytes <= 0) return null;
    return Math.max(0, Math.min(1, s.ramUsedBytes / s.ramTotalBytes));
  });

  // Blocker 5: nome GPU reale dal contratto (mai "RTX 5060" hardcoded!)
  const gpuLabel = $derived.by(() => {
    const name = store.latestTick?.gpu?.name;
    if (!name) return 'GPU / VRAM';
    const short = name.replace(/^NVIDIA\s+GeForce\s+/i, '').trim();
    return `VRAM ${short || name}`;
  });

  // Basalt prefill dal vivo è una media durante la lettura
  // Richieste del motore acceso adesso (le precedenti sono di un altro avvio), la più recente per prima
  const currentRequests = $derived.by(() => {
    const run = store.runState;
    if (run.state !== 'ready') return [];
    const since = Date.parse(run.startedAt);
    return store.requests
      .filter((r) => !(Date.parse(r.at) < since))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  });
  const lastPrefillTps = $derived(
    currentRequests.find((r) => r.prefillTps !== null)?.prefillTps ?? null,
  );
  const lastTtftMs = $derived(currentRequests.find((r) => r.ttftMs !== null)?.ttftMs ?? null);
  // llama.cpp e Ollama la velocità di lettura la dicono: finché non è finita
  // nessuna richiesta non si può dire che manchi
  const awaitingFirstRequest = $derived.by(() => {
    const run = store.runState;
    if (run.state !== 'ready') return false;
    const engine = store.models.find((m) => m.manifest.id === run.modelId)?.manifest.engine;
    return (
      (engine === 'llamacpp' || engine === 'ollama') &&
      !currentRequests.some((r) => r.status !== 'running')
    );
  });

  const isBasaltActive = $derived(
    store.activeModel?.manifest.engine === 'basalt' || store.buildInfo?.engine === 'basalt',
  );

  // Polling get_expert_map SOLO quando la vista Motore è aperta e al massimo ogni 5 secondi!
  $effect(() => {
    const canPoll =
      store.detailsOpen &&
      store.activeDockTab === 'engine' &&
      store.activeView === 'monitor' &&
      !store.pageHidden &&
      store.runState.state === 'ready';
    if (!canPoll) return;

    void store.loadEngineRecords();
    void store.loadExpertMapIfAllowed(false);

    const id = setInterval(() => {
      void store.loadExpertMapIfAllowed(false);
    }, 5000);
    return () => clearInterval(id);
  });

  // Blocker 4: titolo coerente anche quando external ha matchedModelId !== null
  const headerTitle = $derived.by(() => {
    if (store.isExternalEngine) {
      return store.activeModel
        ? `${store.activeModel.manifest.name} (motore esterno)`
        : 'Motore esterno (sola lettura)';
    }
    if (store.activeModel) return store.activeModel.manifest.name;
    return 'Nessun modello attivo';
  });

  const headerContextTokens = $derived.by<number | null>(() => {
    const live = store.latestTick?.inference?.contextTotal;
    if (live !== null && live !== undefined && Number.isFinite(live) && live > 0) {
      return live;
    }
    const configured = store.activeModel?.manifest.settings.contextTokens;
    if (configured !== null && configured !== undefined && Number.isFinite(configured) && configured > 0) {
      return configured;
    }
    return null;
  });

  // A motore fermo il dato manca perché non gira niente, non perché il motore non lo fornisce
  const engineStopped = $derived(store.runState.state === 'idle' || store.runState.state === 'failed');
  const missingText = $derived(engineStopped ? 'Nessun motore in esecuzione' : 'Non disponibile da questo motore');
</script>

{#if store.showFirstRunGuide}
  <FirstRunBanner
    startableCount={store.models.filter((m) => m.startable).length}
    discoveredCount={store.discoveredModels.length}
    onStartFirst={() => {
      const first = store.models.find((m) => m.startable);
      if (first) void store.startModel(first.manifest.id);
    }}
    onOpenLibrary={() => {
      store.dismissFirstRunGuide();
      store.activeView = 'library';
    }}
    onOpenThemes={() => (store.themeModalOpen = true)}
    onDismiss={() => store.dismissFirstRunGuide()}
  />
{/if}

<!-- Header modello attivo -->
<header class="stage-header">
  <div class="model-identity">
    <div class="title-row">
      <h1 class="model-title" data-testid="active-model-title">{headerTitle}</h1>

      <span class="state-pill {heroMode}" data-testid="run-state-pill">
        <span class="pill-dot"></span>
        {#if heroMode === 'decode'}
          Decode attivo
        {:else if heroMode === 'prefill'}
          Lettura del prompt
        {:else if heroMode === 'starting'}
          Caricamento
        {:else if heroMode === 'stopping'}
          Arresto in corso
        {:else if heroMode === 'ready-idle'}
          Pronto in attesa
        {:else if heroMode === 'ready-no-telemetry'}
          Attività non disponibile
        {:else if heroMode === 'failed'}
          Errore avvio
        {:else}
          Fermo
        {/if}
      </span>
    </div>

    <p class="meta-line mono" data-testid="header-meta-line">
      {#if store.isExternalEngine && store.runState.state === 'ready'}
        PID {store.runState.pid}
        · {store.activeEndpointUrl ? store.activeEndpointUrl.replace(/^http:\/\//, '').replace(/\/v1$/, '') : 'porta non disponibile'}
        · {store.runState.readyAt ? `pronto dalle ${store.runState.readyAt}` : 'ora pronto: non disponibile (motore esterno)'}
      {:else if store.activeModel}
        {engineLabel(store.activeModel.manifest.engine)}
        {store.buildInfo?.version ? ` ${store.buildInfo.version}` : ''}
        · 127.0.0.1:{store.runState.state === 'ready'
          ? store.runState.port
          : store.activeModel.manifest.endpoint.port}
        {#if headerContextTokens !== null}
          · {fmtInt(headerContextTokens)} ctx
        {/if}
        · KV {store.activeModel.manifest.settings.kvType ?? 'Non disponibile'}
        {#if store.latestTick?.gpu}
          · Driver {store.latestTick.gpu.driver}{store.latestTick.gpu.cuda ? ` · CUDA ${store.latestTick.gpu.cuda}` : ''}
        {/if}
      {:else}
        Scegli un modello dalla libreria a destra o premi Ctrl+K.
      {/if}
    </p>
  </div>

  <div class="header-actions">
    {#if store.runState.state === 'ready'}
      <button
        type="button"
        class="btn-outline"
        disabled={!store.activeEndpointUrl}
        title={store.activeEndpointUrl ?? 'Endpoint non disponibile per questo motore'}
        onclick={() => void store.copyEndpoint()}
      >
        Copia endpoint
      </button>
      <button
        type="button"
        class="btn-outline"
        onclick={() => (store.activeView = 'chat')}
      >
        Chat rapida
      </button>
      {#if store.activeModel?.manifest.endpoint.anthropic}
        <button
          type="button"
          class="btn-primary"
          onclick={() => {
            const claude = store.harnesses.find((h) => h.id === 'claude-code');
            if (claude) void store.openHarness(claude);
          }}
        >
          Apri in Claude Code
        </button>
      {/if}
      {#if store.isExternalEngine}
        <button
          type="button"
          class="btn-outline"
          data-testid="detach-external-btn"
          onclick={() => void store.detachExternal()}
        >
          Scollega
        </button>
      {:else}
        <button type="button" class="btn-danger" onclick={() => void store.stopModel()}>
          Ferma
        </button>
      {/if}
    {:else if store.runState.state === 'starting'}
      <!-- Fix #4: unico pulsante principale "Annulla caricamento" (l'altro è solo sulla riga modello) -->
      <button type="button" class="btn-danger" data-testid="cancel-loading-primary" onclick={() => void store.stopModel()}>
        Annulla caricamento
      </button>
    {:else if store.externalEngines.length > 0}
      <button type="button" class="btn-outline" onclick={() => void store.openExternalEngineDialog()}>
        Motore esterno rilevato ({store.externalEngines.length})
      </button>
    {/if}
  </div>
</header>

{#if store.isExternalEngine && store.runState.state === 'ready'}
  <div class="external-banner" role="status" data-testid="external-readonly-banner">
    <span>
      Motore rilevato fuori da {APP_NAME} (PID {store.runState.pid}). Monitoraggio in sola lettura:
      {APP_NAME} non lo chiude mai da sola.
    </span>
    <div class="ext-banner-btns">
      <button type="button" class="btn-outline-sm" onclick={() => void store.openExternalEngineDialog()}>
        Opzioni motore esterno
      </button>
      <button type="button" class="btn-outline-sm" onclick={() => void store.detachExternal()}>
        Scollega
      </button>
    </div>
  </div>
{/if}

<!-- Numeri eroici non incorniciati (Fix 6c: unità tok/s ben accostata al numero; Fix #2: Lettura del prompt / token letti; Fix #5: dicitura piena senza ripetizione) -->
<section class="hero-strip" aria-label="Metriche di inferenza dal vivo">
  <div class="hero-primary">
    {#if heroMode === 'decode'}
      <div class="hero-val-row">
        {#if store.latestTick?.inference?.decodeTps !== null && store.latestTick?.inference?.decodeTps !== undefined}
          <span class="hero-number mono" data-testid="hero-primary-value">
            {fmtDec(store.latestTick.inference.decodeTps)}
          </span>
          <span class="hero-unit">tok/s</span>
        {:else}
          <span class="hero-unavail" data-testid="hero-primary-value">Non disponibile da questo motore</span>
        {/if}
      </div>
      <div class="hero-sub mono">
        {#if peakDecodeTps !== null && avgDecodeTps !== null}
          Picco {fmtDec(peakDecodeTps)} tok/s · Media {fmtDec(avgDecodeTps)} tok/s
        {:else}
          In attesa di campioni decode
        {/if}
        {#if derivedSet.has('decodeTps')}
          <span class="calc-tag" data-testid="derived-tag-decodeTps">Calcolato</span>
        {/if}
      </div>
    {:else if heroMode === 'prefill'}
      <div class="hero-val-row">
        <span class="hero-number mono" data-testid="hero-primary-value">
          {store.latestTick?.inference?.prefillProgress !== null &&
          store.latestTick?.inference?.prefillProgress !== undefined
            ? `${Math.round(store.latestTick.inference.prefillProgress * 100)}%`
            : 'In corso'}
        </span>
        <span class="hero-unit">lettura prompt</span>
        {#if derivedSet.has('prefillProgress')}
          <span class="calc-tag" data-testid="derived-tag-prefillProgress">Calcolato</span>
        {/if}
      </div>
      <div class="hero-sub mono">
        {fmtInt(store.latestTick?.inference?.contextUsed)} token letti ·
        {store.latestTick?.inference?.prefillTps !== null && store.latestTick?.inference?.prefillTps !== undefined
          ? `${fmtInt(store.latestTick.inference.prefillTps)} tok/s${isBasaltActive ? ' (media durante la lettura)' : ''}`
          : 'velocità non disponibile'}
      </div>
    {:else if heroMode === 'starting' && store.runState.state === 'starting'}
      <div class="hero-val-row">
        <span class="hero-number mono" data-testid="hero-primary-value">
          {store.runState.progress !== null ? `${Math.round(store.runState.progress * 100)}%` : 'In corso'}
        </span>
        <span class="hero-unit">avvio</span>
      </div>
      <div class="hero-sub">{store.runState.phase}</div>
    {:else if heroMode === 'stopping'}
      <div class="hero-val-row">
        <span class="hero-number mono muted" data-testid="hero-primary-value">Arresto</span>
      </div>
      <div class="hero-sub">Arresto in corso · attesa rilascio della VRAM.</div>
    {:else if heroMode === 'ready-idle'}
      <div class="hero-val-row">
        <span class="hero-number mono ready" data-testid="hero-primary-value">Pronto</span>
      </div>
      <div class="hero-sub">Modello caricato e in attesa di richieste.</div>
    {:else if heroMode === 'ready-no-telemetry'}
      <div class="hero-val-row">
        <span class="hero-unavail" data-testid="hero-primary-value">Attività non disponibile</span>
      </div>
      <div class="hero-sub">
        {#if store.latestTick?.inference}
          Il motore non indica se sta leggendo il prompt o generando.
        {:else}
          Motore attivo · nessuna telemetria dal vivo (consulta Richieste recenti, Log processo e Build).
        {/if}
      </div>
    {:else if heroMode === 'failed'}
      <div class="hero-val-row">
        <span class="hero-number mono err" data-testid="hero-primary-value">Errore</span>
      </div>
      <div class="hero-sub">Avvio non riuscito: consulta causa e log nella camera qui sotto.</div>
    {:else}
      <div class="hero-val-row">
        <span class="hero-number mono muted" data-testid="hero-primary-value">Fermo</span>
      </div>
      <div class="hero-sub">Nessun motore in esecuzione · GPU a riposo.</div>
    {/if}
  </div>

  <div class="hero-secondary">
    <!-- Lettura prompt (Prefill) -->
    <div class="sec-metric">
      <span class="sec-lbl">
        Lettura prompt
        {#if (store.latestTick?.inference?.prefillTps ?? null) === null && lastPrefillTps !== null}
          <span class="calc-tag">ultima richiesta</span>
        {/if}
        {#if isBasaltActive && store.latestTick?.inference?.prefillTps !== null && store.latestTick?.inference?.prefillTps !== undefined}
          <span class="calc-tag" data-testid="basalt-prefill-mean-tag">media durante la lettura</span>
        {/if}
        {#if derivedSet.has('prefillTps') || derivedSet.has('requestsRunning') || derivedSet.has('requestsWaiting')}
          <span class="calc-tag" data-testid="derived-tag-prefill">Calcolato</span>
        {/if}
      </span>
      {#if store.latestTick?.inference?.prefillTps !== null && store.latestTick?.inference?.prefillTps !== undefined}
        <span class="sec-val mono">{fmtInt(store.latestTick.inference.prefillTps)} tok/s</span>
        <span class="sec-sub mono">
          {#if store.latestTick.inference.requestsRunning !== null}
            {store.latestTick.inference.requestsRunning} attive
            {#if store.latestTick.inference.requestsWaiting !== null}
              · {store.latestTick.inference.requestsWaiting} in coda
            {:else}
              · coda non disponibile
            {/if}
          {:else}
            Richieste: non disponibile da questo motore
          {/if}
        </span>
      {:else if lastPrefillTps !== null}
        <span class="sec-val mono" data-testid="last-prefill">{fmtInt(lastPrefillTps)} tok/s</span>
      {:else if awaitingFirstRequest}
        <span class="sec-unavail" data-testid="prefill-waiting">Arriva a fine richiesta</span>
      {:else}
        <span class="sec-unavail" title={engineStopped ? missingText : "Il motore attivo non espone la velocità di lettura del prompt"}>
          {missingText}
        </span>
      {/if}
    </div>

    <!-- Primo token (TTFT) -->
    <div class="sec-metric">
      <span class="sec-lbl">
        Primo token
        {#if (store.latestTick?.inference?.ttftMs ?? null) === null && lastTtftMs !== null}
          <span class="calc-tag">ultima richiesta</span>
        {/if}
        {#if derivedSet.has('ttftMs')}
          <span class="calc-tag" data-testid="derived-tag-ttftMs">Calcolato</span>
        {/if}
      </span>
      {#if store.latestTick?.inference?.ttftMs !== null && store.latestTick?.inference?.ttftMs !== undefined}
        <span class="sec-val mono">{fmtDurationMs(store.latestTick.inference.ttftMs)}</span>
        <span class="sec-sub mono">Tempo al primo token</span>
      {:else if lastTtftMs !== null}
        <span class="sec-val mono">{fmtDurationMs(lastTtftMs)}</span>
      {:else}
        <span class="sec-unavail" title={engineStopped ? missingText : "Il motore attivo non espone il tempo al primo token"}>
          {missingText}
        </span>
      {/if}
    </div>

    <!-- Contesto attivo -->
    <div class="sec-metric">
      <span class="sec-lbl">
        Contesto attivo
        {#if derivedSet.has('contextUsed') || derivedSet.has('contextTotal')}
          <span class="calc-tag" data-testid="derived-tag-context">Calcolato</span>
        {/if}
      </span>
      {#if store.latestTick?.inference?.contextUsed !== null && store.latestTick?.inference?.contextUsed !== undefined}
        <span class="sec-val mono">
          {fmtInt(store.latestTick.inference.contextUsed)}
          {#if store.latestTick.inference.contextTotal !== null}
            <span class="sec-denom">/ {fmtContextShort(store.latestTick.inference.contextTotal)}</span>
          {/if}
        </span>
        <span class="sec-sub mono">
          {#if store.latestTick.inference.contextTotal}
            {Math.round((store.latestTick.inference.contextUsed / store.latestTick.inference.contextTotal) * 100)}% occupato
          {:else}
            Limite contesto non esposto
          {/if}
        </span>
      {:else}
        <span class="sec-unavail" title={engineStopped ? missingText : "Il motore attivo non espone l'occupazione del contesto"}>
          {missingText}
        </span>
      {/if}
    </div>

    <!-- Bozza MTP (Fix #5: una sola dicitura intera, zero ripetizioni "Non disp.") -->
    <div class="sec-metric">
      <span class="sec-lbl">
        Bozza MTP
        {#if derivedSet.has('draftAcceptance')}
          <span class="calc-tag" data-testid="derived-tag-draftAcceptance">Calcolato</span>
        {/if}
      </span>
      {#if store.latestTick?.inference?.draftAcceptance !== null && store.latestTick?.inference?.draftAcceptance !== undefined}
        <span class="sec-val mono">{fmtPct(store.latestTick.inference.draftAcceptance)}</span>
        <span class="sec-sub mono">
          Accettati · {Math.round((1 - store.latestTick.inference.draftAcceptance) * 100)}% scartati
        </span>
      {:else}
        <span class="sec-unavail" title={engineStopped ? missingText : "La decodifica speculativa MTP non è esposta da questo motore"}>
          {missingText}
        </span>
      {/if}
    </div>
  </div>
</section>

<!-- PROTAGONISTA: CAMERA DI FLUSSO WEBGL2 -->
<FlowChamber
  theme={store.activeTheme}
  runState={store.runState}
  tick={store.latestTick}
  history={store.history}
  reducedMotion={store.reducedMotion}
  hidden={store.pageHidden}
  onRetryModel={store.runState.state === 'failed'
    ? () => {
        if (store.runState.state === 'failed') void store.startModel(store.runState.modelId);
      }
    : undefined}
/>

<!-- FASCIA HARDWARE LINEARE (4 COLONNE SENZA CARD) -->
<section class="hw-strip" aria-label="Stato hardware">
  <div class="hw-col">
    <div class="hw-top">
      <span class="hw-lbl">{gpuLabel}</span>
      {#if store.latestTick?.gpu?.vramUsedBytes !== null && store.latestTick?.gpu?.vramUsedBytes !== undefined && store.latestTick?.gpu?.vramTotalBytes !== null && store.latestTick?.gpu?.vramTotalBytes !== undefined}
        <span class="hw-val mono">
          {fmtGb(store.latestTick.gpu.vramUsedBytes)} / {fmtGb(store.latestTick.gpu.vramTotalBytes)}
        </span>
      {/if}
    </div>
    <div class="hw-bar">
      <div class="hw-bar-fill decode" style:transform="scaleX({vramRatio ?? 0})"></div>
    </div>
    <div class="hw-sub mono" data-testid="gpu-throttle-status">
      {#if vramRatio !== null && store.latestTick?.gpu}
        {Math.round(vramRatio * 100)}% allocata · {store.latestTick.gpu.throttle ?? 'Nessun rallentamento'}
      {:else if store.latestTick?.gpu}
        VRAM non disponibile · {store.latestTick.gpu.throttle ?? 'Nessun rallentamento'}
      {:else}
        GPU NVIDIA non rilevata
      {/if}
    </div>
  </div>

  <div class="hw-col">
    <div class="hw-top">
      <span class="hw-lbl">Termica e potenza</span>
      {#if store.latestTick?.gpu?.tempC !== null && store.latestTick?.gpu?.tempC !== undefined}
        <span class="hw-val mono">
          {store.latestTick.gpu.tempC} °C
          {#if store.latestTick.gpu.powerW !== null}
            · {Math.round(store.latestTick.gpu.powerW)} W
          {/if}
        </span>
      {/if}
    </div>
    <div class="hw-bar">
      <div
        class="hw-bar-fill prefill"
        style:transform="scaleX({store.latestTick?.gpu?.utilPct !== null && store.latestTick?.gpu?.utilPct !== undefined ? store.latestTick.gpu.utilPct / 100 : 0})"
      ></div>
    </div>
    <div class="hw-sub mono">
      {#if store.latestTick?.gpu}
        GPU {store.latestTick.gpu.utilPct !== null ? `${store.latestTick.gpu.utilPct}%` : 'n/d'}
        · Ventola {store.latestTick.gpu.fanPct !== null ? `${store.latestTick.gpu.fanPct}%` : 'n/d'}
        · {store.latestTick.gpu.coreMhz !== null ? `${store.latestTick.gpu.coreMhz} MHz` : 'n/d'}
      {:else}
        Telemetria NVML non disponibile
      {/if}
    </div>
  </div>

  <div class="hw-col">
    <div class="hw-top">
      <span class="hw-lbl">Esperti MoE</span>
      {#if store.latestTick?.experts?.hitRate !== null && store.latestTick?.experts?.hitRate !== undefined}
        <span class="hw-val mono">Hit {fmtPct(store.latestTick.experts.hitRate, 1)}</span>
      {/if}
    </div>
    <div class="hw-bar">
      <div
        class="hw-bar-fill ok"
        style:transform="scaleX({store.latestTick?.experts?.hitRate ?? 0})"
      ></div>
    </div>
    <div class="hw-sub" title="Distribuzione degli esperti MoE tra VRAM, RAM e SSD">
      {#if store.latestTick?.experts}
        <span class="mono">
          VRAM {fmtGb(store.latestTick.experts.vramBytes)} · RAM {fmtGb(store.latestTick.experts.ramBytes)} · SSD {fmtGb(store.latestTick.experts.diskBytes)}
        </span>
      {:else}
        {missingText}
      {/if}
    </div>
  </div>

  <div class="hw-col">
    <div class="hw-top">
      <span class="hw-lbl">Sistema e SSD</span>
      {#if store.latestTick}
        <span class="hw-val mono">
          {fmtGb(store.latestTick.system.ramUsedBytes)} / {fmtGb(store.latestTick.system.ramTotalBytes)}
        </span>
      {/if}
    </div>
    <div class="hw-bar">
      <div class="hw-bar-fill decode" style:transform="scaleX({ramRatio ?? 0})"></div>
    </div>
    <div class="hw-sub mono">
      {#if store.latestTick}
        CPU {fmtDec(store.latestTick.system.cpuPct)}% ·
        SSD {store.latestTick.system.diskReadBytesPerSec !== null ? fmtDiskSpeed(store.latestTick.system.diskReadBytesPerSec) : 'non disponibile'}
      {:else}
        In attesa di telemetria di sistema
      {/if}
    </div>
  </div>
</section>

<!-- DETTAGLI TECNICI APRIBILI (con vista Motore per Basalt) -->
<TechDetailsDock
  open={store.detailsOpen}
  activeTab={store.activeDockTab}
  onSelectTab={(t) => (store.activeDockTab = t)}
  onToggleOpen={() => (store.detailsOpen = !store.detailsOpen)}
  requests={store.requests}
  buildInfo={store.buildInfo}
  activeModel={store.inspectedModel}
  engineRunning={!engineStopped}
  logs={store.logs}
  tick={store.latestTick}
  engineRecords={store.engineRecords}
  expertMap={store.expertMap}
  expertMapError={store.sectionErrors.expertMap?.message ?? null}
  onRefreshExpertMap={() => void store.loadExpertMapIfAllowed(false)}
  onSaveModelSettings={(id, next) => store.saveModelSettings(id, next)}
  onRestoreModelSettings={(id) => store.restoreModelSettings(id)}
/>

<style>
  .stage-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    flex-shrink: 0;
  }

  .model-identity {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .model-title {
    margin: 0;
    font-size: 29px;
    font-weight: 700;
    line-height: 1.1;
    letter-spacing: -0.025em;
  }

  .state-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3.5px 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-secondary);
  }
  .pill-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ink-muted);
  }
  .state-pill.decode {
    border-color: var(--accent-decode);
    background: var(--accent-decode-soft);
    color: var(--ink-primary);
  }
  .state-pill.decode .pill-dot {
    background: var(--accent-decode);
  }
  .state-pill.prefill {
    border-color: var(--accent-prefill);
    background: var(--accent-prefill-soft);
    color: var(--ink-primary);
  }
  .state-pill.prefill .pill-dot {
    background: var(--accent-prefill);
  }
  .state-pill.starting {
    border-color: var(--accent-decode);
    color: var(--ink-primary);
  }
  .state-pill.starting .pill-dot {
    background: var(--accent-decode);
  }
  .state-pill.ready-idle {
    border-color: var(--accent-ok);
    color: var(--ink-primary);
  }
  .state-pill.ready-idle .pill-dot {
    background: var(--accent-ok);
  }
  .state-pill.stopping {
    border-color: var(--accent-warn);
    background: var(--accent-warn-soft);
    color: var(--accent-warn-ink);
  }
  .state-pill.stopping .pill-dot {
    background: var(--accent-warn);
  }
  .state-pill.failed {
    border-color: var(--accent-err);
    background: var(--accent-err-soft);
    color: var(--accent-err-ink);
  }
  .state-pill.failed .pill-dot {
    background: var(--accent-err);
  }

  .meta-line {
    margin: 0;
    font-size: 12.5px;
    color: var(--ink-secondary);
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    flex-wrap: wrap;
  }

  .btn-outline,
  .btn-primary,
  .btn-danger,
  .btn-outline-sm {
    padding: 7px 13px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    text-decoration: none;
    white-space: nowrap;
    transition: opacity var(--dur-fast) var(--ease-spring), background var(--dur-fast) var(--ease-spring);
  }
  .btn-outline,
  .btn-outline-sm {
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
  }
  .btn-outline:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .btn-outline-sm {
    padding: 4px 10px;
    font-size: 12px;
  }
  .btn-outline:hover:not(:disabled),
  .btn-outline-sm:hover {
    background: var(--bg-surface-2);
  }
  .btn-primary {
    border: none;
    background: var(--accent-decode);
    color: var(--accent-decode-ink);
  }
  .btn-primary:hover {
    opacity: 0.92;
  }
  .btn-danger {
    border: 1px solid var(--accent-err);
    background: var(--accent-err-soft);
    color: var(--accent-err-ink);
  }

  .external-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 9px 14px;
    border-radius: var(--radius-md);
    border: 1px solid var(--accent-warn);
    background: var(--accent-warn-soft);
    color: var(--accent-warn-ink);
    font-size: 12.5px;
    flex-shrink: 0;
  }
  .ext-banner-btns {
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }

  /* HERO STRIP */
  .hero-strip {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 24px;
    flex-shrink: 0;
  }

  .hero-primary {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex-shrink: 0;
    min-width: 240px;
  }

  /* Fix 6c: unità tok/s ben accostata al numero (niente min-width che la stacca!) */
  .hero-val-row {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
  }

  .hero-number {
    font-size: 54px;
    font-weight: 600;
    line-height: 0.98;
    letter-spacing: -0.03em;
  }
  .hero-number.err {
    color: var(--accent-err-ink);
  }
  .hero-number.muted {
    color: var(--ink-secondary);
  }
  .hero-number.ready {
    color: var(--accent-ok);
  }

  .hero-unavail {
    font-size: 18px;
    font-weight: 600;
    color: var(--ink-secondary);
    line-height: 1.25;
  }

  .hero-unit {
    font-size: 16px;
    color: var(--ink-secondary);
    font-weight: 500;
  }

  .hero-sub {
    font-size: 12.5px;
    color: var(--ink-secondary);
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .calc-tag {
    font-family: var(--font-ui);
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 3px;
    border: 1px solid var(--border-strong);
    color: var(--ink-secondary);
  }

  .hero-secondary {
    display: grid;
    grid-template-columns: repeat(4, minmax(145px, 1fr));
    gap: 0;
    flex: 1 1 auto;
    max-width: 920px;
  }

  .sec-metric {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 0 16px;
    border-left: 1px solid var(--border-hairline);
    min-width: 0;
  }

  .sec-lbl {
    font-size: 12px;
    color: var(--ink-secondary);
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .sec-val {
    font-size: 21px;
    font-weight: 600;
    line-height: 1.15;
    color: var(--ink-primary);
    white-space: nowrap;
  }

  /* Fix #5: dicitura completa senza troncamento né ripetizione */
  .sec-unavail {
    font-size: 12px;
    line-height: 1.35;
    color: var(--ink-muted);
    padding-top: 2px;
  }

  .sec-denom {
    font-size: 13px;
    color: var(--ink-muted);
    font-weight: 400;
  }

  .sec-sub {
    font-size: 11.5px;
    color: var(--ink-muted);
    line-height: 1.3;
  }

  /* HARDWARE STRIP */
  .hw-strip {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 18px;
    flex-shrink: 0;
  }

  .hw-col {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }

  .hw-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    font-size: 12.5px;
  }

  .hw-lbl {
    color: var(--ink-secondary);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .hw-val {
    color: var(--ink-primary);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .hw-bar {
    height: 4px;
    background: var(--border-hairline);
    border-radius: 2px;
    overflow: hidden;
  }

  .hw-bar-fill {
    height: 100%;
    transform-origin: left center;
    transition: transform var(--dur-base) var(--ease-spring);
  }
  .hw-bar-fill.decode {
    background: var(--accent-decode);
  }
  .hw-bar-fill.prefill {
    background: var(--accent-prefill);
  }
  .hw-bar-fill.ok {
    background: var(--accent-ok);
  }

  .hw-sub {
    font-size: 11.5px;
    color: var(--ink-muted);
    line-height: 1.35;
  }

  /* Finestra media, con la libreria a fianco: le quattro colonne sono strette */
  @media (min-width: 1321px) and (max-width: 1800px) {
    .hero-secondary {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
    .sec-metric {
      padding: 0 10px;
    }
    .sec-val {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      column-gap: 4px;
      white-space: normal;
      font-size: 18px;
    }
    .hw-top {
      flex-direction: column;
      align-items: flex-start;
      gap: 1px;
    }
  }

  @media (max-width: 1320px) {
    .stage-header {
      flex-direction: column;
      gap: 8px;
    }

    .model-title {
      font-size: 20px;
    }

    .meta-line {
      font-size: 11.5px;
    }

    .hero-strip {
      flex-direction: column;
      align-items: stretch;
      gap: 8px;
    }

    .hero-primary {
      flex-direction: row;
      align-items: baseline;
      justify-content: space-between;
      min-width: 0;
    }

    .hero-number {
      font-size: 32px;
    }

    .hero-secondary {
      max-width: none;
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    .sec-metric {
      padding: 0 8px;
    }
    .sec-metric:first-child {
      padding-left: 0;
      border-left: none;
    }

    .sec-val {
      font-size: 14px;
    }

    .sec-unavail {
      font-size: 10.5px;
    }

    .sec-sub {
      display: none;
    }

    .hw-strip {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px 14px;
    }
  }
</style>
