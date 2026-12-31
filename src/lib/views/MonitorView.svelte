<script lang="ts">
  import { onMount } from 'svelte';
  import type { HarnessInfo } from '../contract';
  import {
    fmtContextShort,
    fmtDec,
    fmtDiskSpeed,
    fmtDurationMs,
    fmtGb,
    fmtInt,
    fmtPct,
    fmtTimeShort,
  } from '../format';
  import type { AppStateStore } from '../state/appState.svelte';
  import AppIcon, { type IconName } from '../components/AppIcon.svelte';
  import FirstRunBanner from '../components/FirstRunBanner.svelte';
  import FlowChamber from '../components/FlowChamber.svelte';
  import InspectorPane from '../components/InspectorPane.svelte';
  import SectionNotice from '../components/SectionNotice.svelte';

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

  const heroMode = $derived.by<HeroMode>(() => {
    const rs = store.runState;
    if (rs.state === 'failed') return 'failed';
    if (rs.state === 'starting') return 'starting';
    if (rs.state === 'stopping') return 'stopping';
    if (rs.state === 'idle') return 'idle';
    const inf = store.latestTick?.inference;
    if (!inf || inf.activity === null) return 'ready-no-telemetry';
    if (inf.activity === 'prefill') return 'prefill';
    if (inf.activity === 'decode') return 'decode';
    return 'ready-idle';
  });

  const PHASE_META: Record<HeroMode, { label: string; dot: string }> = {
    idle: { label: 'Fermo', dot: 'off' },
    starting: { label: 'Caricamento', dot: 'warn' },
    stopping: { label: 'Arresto in corso', dot: 'warn' },
    failed: { label: 'Errore avvio', dot: 'err' },
    'ready-idle': { label: 'Pronto in attesa', dot: 'ok' },
    prefill: { label: 'Lettura del prompt', dot: 'ok' },
    decode: { label: 'Decode attivo', dot: 'ok' },
    'ready-no-telemetry': { label: 'Attività non disponibile', dot: '' },
  };

  const phase = $derived(PHASE_META[heroMode]);
  const inf = $derived(store.latestTick?.inference ?? null);
  const gpu = $derived(store.latestTick?.gpu ?? null);
  const sys = $derived(store.latestTick?.system ?? null);
  const experts = $derived(store.latestTick?.experts ?? null);
  const derivedList = $derived(inf?.derived ?? []);
  const isReady = $derived(store.runState.state === 'ready');
  const isBasaltActive = $derived(
    store.activeModel?.manifest.engine === 'basalt' || store.buildInfo?.engine === 'basalt',
  );
  const missingText = $derived(
    store.runState.state === 'idle' || store.runState.state === 'failed'
      ? 'Nessun motore in esecuzione'
      : 'Non disponibile da questo motore',
  );

  // Stato misurato per evitare qualsiasi sovrapposizione fra FlowChamber e testata/azioni
  let stageEl: HTMLElement | undefined = $state();
  let heroEl: HTMLDivElement | undefined = $state();
  let actsEl: HTMLDivElement | undefined = $state();
  let flowTopInset = $state(230);

  let elapsedStartSec = $state(0);

  // Popover "Scegli l'harness"
  let hinBtnEl: HTMLButtonElement | undefined = $state();
  let hinPopEl: HTMLDivElement | undefined = $state();
  let hinPopStyle = $state('');

  const decodeHistory = $derived(
    store.history
      .map((t) => t.inference?.decodeTps)
      .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v)),
  );

  const peakDecodeTps = $derived(
    decodeHistory.length > 0 ? Math.max(...decodeHistory) : null,
  );

  const avgDecodeTps = $derived(
    decodeHistory.length > 0
      ? decodeHistory.reduce((acc, v) => acc + v, 0) / decodeHistory.length
      : null,
  );

  // Richieste del motore acceso adesso (le precedenti sono di un altro avvio), la più recente per prima
  const currentRequests = $derived.by(() => {
    const run = store.runState;
    if (run.state !== 'ready') return [];
    const since = Date.parse(run.startedAt);
    return store.requests
      .filter((r) => !(Date.parse(r.at) < since))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  });
  const lastPrefillReq = $derived(currentRequests.find((r) => r.prefillTps !== null) ?? null);
  const lastTtftReq = $derived(currentRequests.find((r) => r.ttftMs !== null) ?? null);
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

  const lastUsedModel = $derived.by(() => {
    const startable = store.models.filter((m) => m.startable);
    const withDate = [...startable]
      .filter((m) => m.lastUsedAt !== null)
      .sort((a, b) => (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? ''));
    return withDate[0] ?? startable[0] ?? null;
  });

  const vramRatio = $derived.by(() => {
    if (!gpu || gpu.vramUsedBytes === null || !gpu.vramTotalBytes || gpu.vramTotalBytes <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, gpu.vramUsedBytes / gpu.vramTotalBytes));
  });

  const ramRatio = $derived.by(() => {
    if (!sys || sys.ramTotalBytes <= 0) return 0;
    return Math.max(0, Math.min(1, sys.ramUsedBytes / sys.ramTotalBytes));
  });

  const vramSub = $derived.by(() => {
    if (!gpu) return '';
    const vp = gpu.vramParts;
    if (vp) {
      const parts: string[] = [];
      if (vp.experts !== null) parts.push(`esperti ${fmtDec(vp.experts / 1024 ** 3)}`);
      if (vp.kv !== null) parts.push(`KV ${fmtDec(vp.kv / 1024 ** 3)}`);
      if (vp.other !== null) parts.push(`altro ${fmtDec(vp.other / 1024 ** 3)}`);
      if (parts.length > 0) return parts.join(' · ');
    }
    if (gpu.vramUsedBytes !== null && gpu.vramTotalBytes && gpu.vramTotalBytes > 0) {
      return `${Math.round((gpu.vramUsedBytes / gpu.vramTotalBytes) * 100)}% allocata`;
    }
    return 'Non disp.';
  });

  const gpuSubBase = $derived.by(() => {
    if (!gpu) return '';
    const parts: string[] = [];
    parts.push(gpu.utilPct !== null ? `${gpu.utilPct}%` : 'utilizzo non disponibile');
    if (gpu.powerW !== null) parts.push(`${Math.round(gpu.powerW)} W`);
    parts.push(gpu.fanPct !== null ? `ventola ${gpu.fanPct}%` : 'ventola non disponibile');
    return parts.join(' · ');
  });

  /** "alle 16:06" se è di oggi, altrimenti "il 29/12 alle 16:06" */
  function lastUseText(iso: string): string {
    const at = new Date(iso);
    const time = fmtTimeShort(iso).slice(0, 5);
    if (at.toDateString() === new Date().toDateString()) return `alle ${time}`;
    const two = (n: number) => String(n).padStart(2, '0');
    return `il ${two(at.getDate())}/${two(at.getMonth() + 1)} alle ${time}`;
  }

  const idleSummary = $derived.by(() => {
    // "a riposo" solo se la GPU lo dice davvero
    const rest = gpu?.utilPct !== null && gpu?.utilPct !== undefined && gpu.utilPct < 5;
    const lead = rest ? 'La GPU è a riposo. ' : '';
    if (!lastUsedModel) return `${lead}Aggiungi o configura un modello nella Libreria.`;
    if (lastUsedModel.lastUsedAt) {
      return `${lead}L’ultimo usato è ${lastUsedModel.manifest.name}, ${lastUseText(lastUsedModel.lastUsedAt)}.`;
    }
    return `${lead}${lastUsedModel.manifest.name} è pronto da avviare.`;
  });

  const prefillSummary = $derived.by(() => {
    if (inf?.contextUsed !== null && inf?.contextUsed !== undefined) {
      const speedPart = inf.prefillTps !== null ? ` a ${fmtInt(inf.prefillTps)} tok/s` : '';
      return `${fmtInt(inf.contextUsed)} token letti${speedPart}`;
    }
    const speedPart = inf?.prefillTps !== null && inf?.prefillTps !== undefined ? ` a ${fmtInt(inf.prefillTps)} tok/s` : '';
    return `Lettura prompt in corso${speedPart}`;
  });

  const prefillMetaText = $derived.by(() => {
    if (!inf) return '';
    const queue = inf.requestsWaiting !== null ? `${inf.requestsWaiting} in coda` : 'coda non disp.';
    return isBasaltActive ? `media durante la lettura · ${queue}` : queue;
  });

  const failedModelName = $derived.by(() => {
    if (store.runState.state !== 'failed') return '';
    const id = store.runState.modelId;
    return store.models.find((m) => m.manifest.id === id)?.manifest.name ?? id;
  });

  const startableCount = $derived(store.models.filter((m) => m.startable).length);

  function harnessIcon(h: HarnessInfo): IconName {
    if (h.mode === 'window') return 'win';
    if (h.id === 'deepseek-harness') return 'globe';
    return 'term';
  }

  function openHarnessById(id: HarnessInfo['id']): void {
    const harness = store.harnesses.find((h) => h.id === id);
    if (harness) void store.openHarness(harness);
    else store.openHarnessView(id);
  }

  function retryFailedModel(): void {
    if (store.runState.state === 'failed') {
      void store.startModel(store.runState.modelId);
    }
  }

  function openFailedSettings(): void {
    if (store.runState.state === 'failed') {
      store.inspectedModelId = store.runState.modelId;
      store.activeDockTab = 'settings';
      store.detailsOpen = true;
    }
  }

  function measureFlowTopInset(): void {
    if (!stageEl || heroMode === 'failed') return;
    const stageRect = stageEl.getBoundingClientRect();
    let maxBottom = stageRect.top + (window.innerHeight <= 760 ? 186 : 206);
    if (heroEl) {
      maxBottom = Math.max(maxBottom, heroEl.getBoundingClientRect().bottom + 12);
    }
    if (actsEl && actsEl.getBoundingClientRect().height > 0) {
      maxBottom = Math.max(maxBottom, actsEl.getBoundingClientRect().bottom + 12);
    }
    const raw = Math.round(maxBottom - stageRect.top);
    const cap = Math.max(140, Math.round(stageRect.height * 0.56));
    flowTopInset = Math.max(120, Math.min(raw, cap));
  }

  function updateHinPopPosition(): void {
    if (!hinBtnEl || !hinPopEl) return;
    const r = hinBtnEl.getBoundingClientRect();
    const w = 300;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    const top = r.bottom + 6;
    const originX = r.left + r.width / 2 - left;
    hinPopStyle = `width:${w}px;left:${left}px;top:${top}px;transform-origin:${originX}px 0;`;
  }

  function handleHinKeyDown(ev: KeyboardEvent): void {
    if (!hinPopEl) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      store.closePopover();
      hinBtnEl?.focus();
      return;
    }
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    const items = Array.from(hinPopEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'));
    if (items.length === 0) return;
    ev.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'ArrowDown') items[(cur + 1) % items.length].focus();
    else items[(cur <= 0 ? items.length : cur) - 1].focus();
  }

  onMount(() => {
    const ro = new ResizeObserver(() => measureFlowTopInset());
    if (stageEl) ro.observe(stageEl);
    if (heroEl) ro.observe(heroEl);
    if (actsEl) ro.observe(actsEl);
    measureFlowTopInset();
    return () => ro.disconnect();
  });

  $effect(() => {
    void heroMode;
    void store.showFirstRunGuide;
    void store.detailsOpen;
    void store.sidebarCollapsed;
    void store.runState;
    requestAnimationFrame(measureFlowTopInset);
  });

  $effect(() => {
    if (store.runState.state !== 'starting') {
      elapsedStartSec = 0;
      return;
    }
    const startedMs = Date.parse(store.runState.startedAt) || Date.now();
    const update = () => {
      elapsedStartSec = Math.max(0, (Date.now() - startedMs) / 1000);
    };
    update();
    const id = setInterval(update, 250);
    return () => clearInterval(id);
  });

  $effect(() => {
    if (store.activePopover !== 'hin') return;
    requestAnimationFrame(() => {
      updateHinPopPosition();
      hinPopEl?.querySelector<HTMLButtonElement>('[role="menuitem"]:enabled')?.focus();
    });
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (hinPopEl?.contains(target) || hinBtnEl?.contains(target)) return;
      store.closePopover();
    };
    const onResize = () => updateHinPopPosition();
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
    };
  });
</script>

{#snippet calc(on: boolean)}
  {#if on}<small class="calc" title="Calcolato da Prefyre">calcolato</small>{/if}
{/snippet}

<div class={['mon', store.showFirstRunGuide && 'has-guide']} data-testid="monitor-view">
  {#if heroMode !== 'idle'}<h1 class="vh">Monitoraggio: {phase.label}</h1>{/if}
  <div class="mon-c">
    {#if store.showFirstRunGuide}
      <FirstRunBanner
        {startableCount}
        discoveredCount={store.discoveredModels.length}
        onOpenLibrary={() => {
          store.dismissFirstRunGuide();
          store.activeView = 'library';
        }}
        onOpenThemes={() => (store.themeModalOpen = true)}
        onDismiss={() => store.dismissFirstRunGuide()}
      />
    {/if}

    <SectionNotice
      error={store.sectionErrors.runState}
      onRetry={() => void store.retrySection('runState')}
    />
    <SectionNotice
      error={store.sectionErrors.models}
      onRetry={() => void store.retrySection('models')}
    />

    <section class="stage" aria-label="Modello acceso" bind:this={stageEl}>
      <div class="flow" style:visibility={heroMode === 'failed' ? 'hidden' : undefined}>
        <FlowChamber
          theme={store.activeTheme}
          runState={store.runState}
          tick={store.latestTick}
          history={store.history}
          reducedMotion={store.reducedMotion}
          hidden={store.pageHidden || heroMode === 'failed'}
          topInset={flowTopInset}
          modelName={store.activeModel?.manifest.name ?? null}
          modelSizeBytes={store.activeModel?.sizeBytes ?? null}
          showFailure={false}
          showElapsed={false}
          onRetryModel={retryFailedModel}
        />
      </div>

      {#if store.runState.state === 'failed'}
        <div class="fail" role="alert" data-testid="monitor-failed-panel">
          <div class="hero" bind:this={heroEl}>
            <div class="st">
              <i class="dot err" aria-hidden="true"></i>
              Errore avvio{#if store.runState.exitCode !== null}, codice di uscita {store.runState.exitCode}{/if}
            </div>
            <div class="w" data-testid="active-model-title">{failedModelName} non si è avviato</div>
            <p>{store.runState.message}</p>
          </div>

          <div class="row" style="flex-wrap: wrap">
            <button type="button" class="btn pri" onclick={retryFailedModel}>
              Riprova avvio
            </button>
            <button type="button" class="btn" onclick={openFailedSettings}>
              Apri le impostazioni del modello
            </button>
            <button type="button" class="btn plain" onclick={() => store.togglePopover('now')}>
              Scegli un altro
            </button>
          </div>

          {#if store.runState.logTail.length > 0}
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <div
              class="log"
              style="max-width: 820px; max-height: 260px"
              tabindex="0"
              aria-label="Ultime righe del log"
            >
              {#each store.runState.logTail as line, idx (idx)}
                {#if idx > 0}<br />{/if}
                {#if /ERRORE|ERROR/i.test(line)}
                  <em>{line}</em>
                {:else}
                  {line}
                {/if}
              {/each}
            </div>
          {/if}
        </div>
      {:else}
        <div class="hero" role="status" aria-live="off" bind:this={heroEl}>
          <div class="st" data-testid="run-state-pill">
            <i class={['dot', phase.dot]} aria-hidden="true"></i>
            {phase.label}
          </div>

          {#if heroMode === 'idle'}
            <h1 class="w" data-testid="active-model-title">Nessun modello acceso</h1>
            <p>{idleSummary}</p>
            <div class="row" style="margin-top: 22px; flex-wrap: wrap">
              {#if lastUsedModel}
                <button
                  type="button"
                  class="btn pri big"
                  onclick={() => void store.startModel(lastUsedModel.manifest.id)}
                >
                  <AppIcon name="play" size="sm" />Avvia {lastUsedModel.manifest.name}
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
              {#if store.externalEngines.length > 0}
                <button
                  type="button"
                  class="btn big"
                  onclick={() => void store.openExternalEngineDialog()}
                >
                  Motore esterno rilevato ({store.externalEngines.length})
                </button>
              {:else}
                <button
                  type="button"
                  class="btn big"
                  onclick={() => store.togglePopover('now')}
                >
                  Scegli un altro
                </button>
              {/if}
            </div>
          {:else if heroMode === 'decode'}
            <div class="n num" data-testid="hero-primary-value">
              {fmtDec(inf?.decodeTps)}<span>tok/s</span>
              {@render calc(derivedList.includes('decodeTps'))}
            </div>
            <p class="num">
              Picco {fmtDec(peakDecodeTps)}, media {fmtDec(avgDecodeTps)}
            </p>
          {:else if heroMode === 'prefill'}
            {#if inf?.prefillProgress !== null && inf?.prefillProgress !== undefined}
              <div class="n num" data-testid="hero-primary-value">
                {Math.round(inf.prefillProgress * 100)}<span>%</span>
                {@render calc(derivedList.includes('prefillProgress'))}
              </div>
            {:else}
              <div class="w" data-testid="hero-primary-value">In corso</div>
            {/if}
            <p class="num">{prefillSummary}</p>
          {:else if heroMode === 'starting' && store.runState.state === 'starting'}
            {#if store.runState.progress === null}
              <div class="w" data-testid="active-model-title">Avvio in corso</div>
              <div class="prog ind" aria-hidden="true"><i></i></div>
              <p class="num">
                {store.runState.phase}. Avvio da {fmtDec(elapsedStartSec)} s. Il motore non dice a che punto è
              </p>
            {:else}
              <div class="n num" data-testid="hero-primary-value">
                {Math.round(store.runState.progress * 100)}<span>%</span>
              </div>
              <div class="prog" aria-hidden="true">
                <i style:width="{Math.max(0, Math.min(100, store.runState.progress * 100))}%"></i>
              </div>
              <p class="num">
                {store.runState.phase}. Avvio da {fmtDec(elapsedStartSec)} s
              </p>
            {/if}
          {:else if heroMode === 'stopping'}
            <div class="w" data-testid="active-model-title">Arresto</div>
            <p>In attesa che la VRAM si liberi.</p>
          {:else if heroMode === 'ready-idle'}
            <div class="w" data-testid="active-model-title">Pronto</div>
            <p>Modello caricato e in attesa di richieste.</p>
          {:else}
            <div class="w" data-testid="active-model-title">
              {store.isExternalEngine ? 'Motore esterno' : 'In funzione'}
            </div>
            <p>
              {#if inf}
                Il motore non indica se sta leggendo il prompt o generando.
              {:else}
                Motore attivo, nessuna telemetria dal vivo.
              {/if}
            </p>
          {/if}
          {#if store.isExternalEngine && store.runState.state === 'ready'}
            <p class="num ext-note" data-testid="external-note">
              Rilevato fuori da Prefyre (PID {store.runState.pid}). Monitoraggio in sola lettura: Prefyre non lo chiude mai da sola.
            </p>
          {/if}
        </div>

        <div class="acts" bind:this={actsEl}>
          {#if isReady && store.runState.state === 'ready'}
            <button
              type="button"
              class="btn"
              title="Copia endpoint: {store.activeEndpointUrl ?? ''}"
              onclick={() => void store.copyEndpoint()}
            >
              <span class="hide-n num" style="font-weight: 450">127.0.0.1:{store.runState.port}</span>
              <AppIcon name="copy" size="sm" />
              <span class="vh">Copia endpoint</span>
            </button>
            <button type="button" class="btn" onclick={() => (store.activeView = 'chat')}>
              Chat rapida
            </button>
            {#if store.isExternalEngine}
              <button
                type="button"
                class="btn"
                onclick={() => void store.openExternalEngineDialog()}
              >
                Opzioni motore esterno
              </button>
              <button
                type="button"
                class="btn pri"
                onclick={() => void store.detachExternal()}
              >
                Scollega
              </button>
            {:else}
              <div class="split-b">
                {#if store.activeModel?.manifest.endpoint.anthropic && store.harnesses.find((h) => h.id === 'claude-code')?.installed !== false}
                  <button
                    type="button"
                    class="btn pri"
                    onclick={() =>
                      openHarnessById('claude-code')}
                  >
                    Apri in Claude Code
                  </button>
                {:else}
                  <button
                    type="button"
                    class="btn pri"
                    onclick={() => store.togglePopover('hin')}
                  >
                    Apri in un harness
                  </button>
                {/if}
                <button
                  bind:this={hinBtnEl}
                  type="button"
                  class="btn pri"
                  id="b-hin"
                  aria-label="Scegli l’harness"
                  title="Scegli l’harness"
                  aria-haspopup="menu"
                  aria-expanded={store.activePopover === 'hin'}
                  onclick={() => store.togglePopover('hin')}
                >
                  <AppIcon name="updown" size="sm" />
                </button>
              </div>
            {/if}
          {:else if heroMode === 'starting'}
            <button type="button" class="btn" onclick={() => void store.stopModel()}>
              Annulla caricamento
            </button>
          {/if}
        </div>
      {/if}
    </section>

    {#if isReady}
      <section aria-label="Metriche di inferenza dal vivo">
        <dl class="facts">
          <div>
            <dt>Lettura prompt</dt>
            {#if inf?.prefillTps !== null && inf?.prefillTps !== undefined}
              <dd class="num">
                {fmtInt(inf.prefillTps)}<small>tok/s</small>{#if derivedList.some((f) => f === 'prefillTps' || f === 'requestsRunning' || f === 'requestsWaiting')}<small title="Calcolato da Prefyre">calcolato</small>{/if}
              </dd>
              <dd class="sub num cut">{prefillMetaText}</dd>
            {:else if lastPrefillReq}
              <dd class="num" data-testid="last-prefill">
                {fmtInt(lastPrefillReq.prefillTps)} <small>tok/s</small>{@render calc(lastPrefillReq.derived.includes('prefillTps'))}
              </dd>
              <dd class="sub num cut">ultima richiesta</dd>
            {:else if awaitingFirstRequest}
              <dd class="na" data-testid="prefill-waiting">Arriva a fine richiesta</dd>
            {:else}
              <dd class="na">{missingText}</dd>
            {/if}
          </div>

          <div>
            <dt>Primo token</dt>
            {#if inf?.ttftMs !== null && inf?.ttftMs !== undefined}
              <dd class="num">
                {fmtDurationMs(inf.ttftMs)}{#if derivedList.includes('ttftMs')} <small title="Calcolato da Prefyre">calcolato</small>{/if}
              </dd>
              <dd class="sub num cut">tempo al primo token</dd>
            {:else if lastTtftReq}
              <dd class="num">
                {fmtDurationMs(lastTtftReq.ttftMs)}{@render calc(lastTtftReq.derived.includes('ttftMs'))}
              </dd>
              <dd class="sub num cut">ultima richiesta</dd>
            {:else if awaitingFirstRequest}
              <dd class="na">Arriva a fine richiesta</dd>
            {:else}
              <dd class="na">{missingText}</dd>
            {/if}
          </div>

          <div>
            <dt>Contesto attivo</dt>
            {#if inf?.contextUsed !== null && inf?.contextUsed !== undefined}
              <dd class="num">
                {fmtInt(inf.contextUsed)}{#if inf.contextTotal} <small>di {fmtContextShort(inf.contextTotal)}</small>{/if}{@render calc(derivedList.includes('contextUsed') || derivedList.includes('contextTotal'))}
              </dd>
              {#if inf.contextTotal}
                <dd class="sub num cut">
                  {Math.round((inf.contextUsed / inf.contextTotal) * 100)}% occupato
                </dd>
              {/if}
            {:else}
              <dd class="na">{missingText}</dd>
            {/if}
          </div>

          <div>
            <dt>Bozza MTP</dt>
            {#if inf?.draftAcceptance !== null && inf?.draftAcceptance !== undefined}
              <dd class="num">{fmtPct(inf.draftAcceptance)} <small>accettati</small>{@render calc(derivedList.includes('draftAcceptance'))}</dd>
              <dd class="sub num cut">
                {Math.round((1 - inf.draftAcceptance) * 100)}% scartati
              </dd>
            {:else if isBasaltActive && inf?.activity && inf.activity !== 'decode'}
              <dd class="na">Si misura durante il decode</dd>
            {:else}
              <dd class="na">{missingText}</dd>
            {/if}
          </div>
        </dl>
      </section>
    {/if}

    <div class="lower single" style={isReady ? undefined : 'padding-top: 16px'}>
      <section class={['grp pc wide', !gpu && 'no-gpu']} aria-label="Stato hardware">
        <div class="row">
          <h2 class="grow">Questo PC</h2>
          {#if experts?.hitRate !== null && experts?.hitRate !== undefined}
            <span class="sub num" title="Quota di esperti già pronti quando servono">
              Esperti MoE, hit {fmtPct(experts.hitRate, 1)}
            </span>
          {/if}
          {#if gpu}
            <span class="sub" data-testid="gpu-throttle-status">
              {gpu.throttle ?? 'Nessun rallentamento'}
            </span>
          {/if}
        </div>
        <ul>
          {#if gpu}
            <li>
              <span>VRAM</span>
              <div class="bar" aria-hidden="true">
                <i style:width="{Math.round(vramRatio * 100)}%"></i>
              </div>
              <span class="num">
                {gpu.vramUsedBytes !== null && gpu.vramTotalBytes !== null
                  ? `${fmtDec(gpu.vramUsedBytes / 1024 ** 3)} di ${fmtGb(gpu.vramTotalBytes)}`
                  : 'Non disp.'}
              </span>
              <span class="sub num">{vramSub}</span>
            </li>
            <li>
              <span>GPU</span>
              <div class="bar" aria-hidden="true">
                <i style:width="{Math.round((gpu.utilPct ?? 0))}%"></i>
              </div>
              <span class="num">{gpu.tempC !== null ? `${gpu.tempC} °C` : 'Non disp.'}</span>
              <span class="sub num">
                {gpuSubBase}{#if gpu.coreMhz !== null && gpuSubBase !== 'Non disp.'}<span class="hide-n">{` · ${fmtInt(gpu.coreMhz)} MHz`}</span>{/if}
              </span>
            </li>
          {:else}
            <li>
              <span>GPU</span>
              <span class="dim" style="grid-column: 2 / 4">GPU NVIDIA non rilevata</span>
            </li>
          {/if}
          <li>
            <span>RAM</span>
            <div class="bar" aria-hidden="true">
              <i style:width="{Math.round(ramRatio * 100)}%"></i>
            </div>
            <span class="num">
              {sys
                ? `${fmtDec(sys.ramUsedBytes / 1024 ** 3)} di ${fmtGb(sys.ramTotalBytes)}`
                : 'Non disp.'}
            </span>
            <span class="sub num">
              {#if sys}
                CPU {fmtDec(sys.cpuPct)}% · lettura SSD {fmtDiskSpeed(sys.diskReadBytesPerSec)}
              {:else}
                Non disp.
              {/if}
            </span>
          </li>
        </ul>
      </section>
    </div>
  </div>

  <InspectorPane {store} />
</div>

{#if store.activePopover === 'hin'}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    bind:this={hinPopEl}
    class="pop menu"
    role="menu"
    aria-label="Scegli l’harness"
    style={hinPopStyle}
    onkeydown={handleHinKeyDown}
  >
    {#each store.harnesses as h (h.id)}
      <button
        type="button"
        class="mi"
        role="menuitem"
        disabled={!h.installed}
        onclick={() => {
          store.closePopover();
          void store.openHarness(h);
        }}
      >
        <AppIcon name={harnessIcon(h)} size="sm" />
        <span>{h.name}</span>
        <span class="end">
          {!h.installed
            ? 'Non installato'
            : h.localModels === 'unsupported'
            ? 'Modelli propri'
            : h.configuredForModelId
              ? 'Collegato'
              : ''}
        </span>
      </button>
    {/each}
  </div>
{/if}
