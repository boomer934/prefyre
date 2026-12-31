<script lang="ts">
  import { onMount } from 'svelte';
  import type { ModelSettings, RequestRecord, SlotSample } from '../contract';
  import {
    engineLabel,
    fmtCacheMemory,
    fmtDec,
    fmtDiskSpeed,
    fmtDurationMs,
    fmtGb,
    fmtInt,
    fmtPct,
    fmtTimeShort,
  } from '../format';
  import type { AppStateStore, DetailsDockTab } from '../state/appState.svelte';
  import SectionNotice from './SectionNotice.svelte';

  interface Props {
    store: AppStateStore;
  }

  let { store }: Props = $props();

  const TABS: readonly { id: DetailsDockTab; label: string }[] = [
    { id: 'requests', label: 'Richieste' },
    { id: 'engine', label: 'Motore' },
    { id: 'build', label: 'Build' },
    { id: 'settings', label: 'Modello' },
    { id: 'logs', label: 'Log' },
  ];

  const MODEL_FIELDS: readonly {
    key: keyof ModelSettings;
    label: string;
    kind: 'int' | 'float' | 'text';
    max?: number;
    step?: number;
  }[] = [
    { key: 'port', label: 'Porta', kind: 'int' },
    { key: 'contextTokens', label: 'Contesto (token)', kind: 'int' },
    { key: 'kvType', label: 'Tipo KV', kind: 'text' },
    { key: 'temperature', label: 'Temperatura', kind: 'float', max: 2, step: 0.05 },
    { key: 'reasoningEffort', label: 'Ragionamento', kind: 'text' },
    { key: 'maxOutputTokens', label: 'Max token uscita', kind: 'int' },
  ];

  let windowWidth = $state(typeof window !== 'undefined' ? window.innerWidth : 1440);
  let hoveredCell = $state<number | null>(null);
  let focusedCell = $state<number | null>(null);

  let draft = $state<ModelSettings | null>(null);
  let draftModelId = $state<string | null>(null);
  let dirty = $state(false);
  let saving = $state(false);

  const isFloating = $derived(windowWidth < 1240);
  const activeTabIdx = $derived(Math.max(0, TABS.findIndex((t) => t.id === store.activeDockTab)));
  const tick = $derived(store.latestTick);
  const convCache = $derived(tick?.conversationCache ?? null);
  const vramParts = $derived(tick?.gpu?.vramParts ?? null);
  const expertMap = $derived(store.expertMap);
  const records = $derived(store.engineRecords);
  const activeCell = $derived(hoveredCell ?? focusedCell);

  const isBusy = $derived(store.runState.state !== 'idle' && store.runState.state !== 'failed');
  const targetModel = $derived(store.activeModel ?? store.inspectedModel);

  const hasPcie = $derived(
    (tick?.gpu?.pcieRxBytesPerSec !== null && tick?.gpu?.pcieRxBytesPerSec !== undefined) ||
      (tick?.gpu?.pcieTxBytesPerSec !== null && tick?.gpu?.pcieTxBytesPerSec !== undefined),
  );

  const hasAnyEngineData = $derived(
    Boolean(
      expertMap ||
        tick?.slots?.length ||
        tick?.conversationCache ||
        records ||
        tick?.gpu?.vramParts ||
        hasPcie ||
        (tick?.experts?.lookupsPerSec !== null && tick?.experts?.lookupsPerSec !== undefined),
    ),
  );

  const expertStats = $derived.by(() => {
    if (!expertMap) return { vram: 0, ram: 0, ssd: 0, unknown: 0, maxRouted: 1 };
    let vram = 0;
    let ram = 0;
    let ssd = 0;
    let unknown = 0;
    let maxRouted = 1;
    for (let i = 0; i < expertMap.total; i++) {
      const t = expertMap.tier[i];
      if (t === 0) vram++;
      else if (t === 1) ram++;
      else if (t === 2) ssd++;
      else unknown++;
      const r = expertMap.routed[i];
      if (typeof r === 'number' && r > maxRouted) maxRouted = r;
    }
    return { vram, ram, ssd, unknown, maxRouted };
  });

  const activeCellText = $derived.by(() => {
    if (!expertMap) return '';
    if (activeCell === null) {
      const parts = [
        `VRAM ${expertStats.vram}`,
        `RAM ${expertStats.ram}`,
        `SSD ${expertStats.ssd}`,
      ];
      if (expertStats.unknown > 0) parts.push(`Senza dato ${expertStats.unknown}`);
      if (tick?.experts?.lookupsPerSec !== null && tick?.experts?.lookupsPerSec !== undefined) {
        parts.push(`${fmtInt(tick.experts.lookupsPerSec)} lookup/s`);
      }
      return parts.join(' · ');
    }
    const tier = expertMap.tier[activeCell];
    const tierName = tier === 0 ? 'VRAM' : tier === 1 ? 'RAM' : tier === 2 ? 'SSD' : 'Non disp.';
    const routed = expertMap.routed[activeCell];
    const routedTxt =
      typeof routed === 'number' ? `usata ${fmtInt(routed)} volte` : 'utilizzi non disponibili';
    return `Parte ${activeCell}: ${tierName}, ${routedTxt}`;
  });

  const modelFieldsState = $derived(
    MODEL_FIELDS.map((f) => {
      const value = draft ? draft[f.key] : null;
      return {
        ...f,
        editable: isEditable(f.key),
        value,
        inputId: `insp-f-${f.key}`,
      };
    }),
  );

  const displayLogLines = $derived(
    store.runState.state === 'failed' && store.runState.logTail.length > 0
      ? store.runState.logTail
      : store.logs,
  );

  const buildRows = $derived.by<[string, string][]>(() => {
    const b = store.buildInfo;
    if (!b) return [];
    const rs = store.runState;
    const rows: [string, string][] = [
      ['Motore', b.version ? `${engineLabel(b.engine)} ${b.version}` : engineLabel(b.engine)],
    ];
    if (rs.state === 'ready') {
      rows.push(['Indirizzo', `127.0.0.1:${rs.port}`]);
      rows.push(['PID', String(rs.pid)]);
    }
    for (const [k, v] of b.details) rows.push([k, v]);
    return rows;
  });

  onMount(() => {
    const onResize = () => {
      windowWidth = window.innerWidth;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });

  // Carica record e mappa esperti solo quando la scheda Motore è visibile (max ogni 5 s)
  $effect(() => {
    if (!store.detailsOpen || store.activeDockTab !== 'engine') return;
    void store.loadEngineRecords();
    void store.loadExpertMapIfAllowed();
    const id = setInterval(() => {
      if (!store.pageHidden) {
        void store.loadExpertMapIfAllowed();
      }
    }, 5000);
    return () => clearInterval(id);
  });

  // Non sovrascrive bozze non salvate quando arriva models://changed
  $effect(() => {
    const m = targetModel;
    if (!m) {
      draft = null;
      draftModelId = null;
      dirty = false;
      return;
    }
    if (m.manifest.id !== draftModelId || !dirty) {
      draft = { ...m.manifest.settings };
      draftModelId = m.manifest.id;
      dirty = false;
    }
  });

  function tierVar(tier: number | undefined): string {
    if (tier === 0) return 'var(--vram)';
    if (tier === 1) return 'var(--ram)';
    if (tier === 2) return 'var(--ssd)';
    return 'var(--ink-3)';
  }

  function cellOpacity(idx: number): string {
    const r = expertMap?.routed[idx];
    if (typeof r !== 'number' || !Number.isFinite(r)) return '0.50';
    return (0.35 + 0.65 * Math.sqrt(Math.max(0, r) / expertStats.maxRouted)).toFixed(2);
  }

  function handleMapKeyDown(ev: KeyboardEvent): void {
    if (!expertMap || expertMap.total === 0) return;
    const last = expertMap.total - 1;
    const cur = focusedCell ?? 0;
    let next: number | null = null;
    if (ev.key === 'ArrowRight') next = Math.min(last, cur + 1);
    else if (ev.key === 'ArrowLeft') next = Math.max(0, cur - 1);
    else if (ev.key === 'ArrowDown') next = Math.min(last, cur + 32);
    else if (ev.key === 'ArrowUp') next = Math.max(0, cur - 32);
    else if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = last;
    if (next !== null) {
      ev.preventDefault();
      hoveredCell = null;
      focusedCell = next;
    }
  }

  function slotDetailText(s: SlotSample): string {
    const promptPart =
      s.cachedTokens !== null
        ? `Prompt ${fmtInt(s.promptTokens)}, di cui ${fmtInt(s.cachedTokens)} dalla cache`
        : `Prompt ${fmtInt(s.promptTokens)}`;
    const parts = [promptPart, `generati ${fmtInt(s.generated)} di ${fmtInt(s.maxTokens)}`];
    if (s.draftLength !== null) parts.push(`bozza ${s.draftLength} tok`);
    if (s.vramHitRate !== null) parts.push(`hit VRAM ${fmtPct(s.vramHitRate, 1)}`);
    return parts.join(' · ');
  }

  function generatedTotalText(outputTokens: number, decodeMs: number | null): string {
    return decodeMs !== null
      ? `${fmtInt(outputTokens)} in ${fmtDurationMs(decodeMs)}`
      : fmtInt(outputTokens);
  }

  function reqStatusText(status: RequestRecord['status']): string {
    if (status === 'running') return 'In corso';
    if (status === 'done') return 'Fatta';
    if (status === 'error') return 'Errore';
    return 'Annullata';
  }

  function slotStateText(state: SlotSample['state']): string {
    if (state === 'prefill') return 'Lettura';
    if (state === 'decode') return 'Decode';
    if (state === 'preempted') return 'Sospeso';
    return 'Libero';
  }

  function isEditable(key: keyof ModelSettings): boolean {
    return targetModel?.editableSettings.includes(key) ?? false;
  }

  function formatSetting(key: keyof ModelSettings, val: ModelSettings[keyof ModelSettings]): string {
    if (val === null || val === undefined) return '';
    if (key === 'temperature' && typeof val === 'number') return fmtDec(val, 2);
    return String(val);
  }

  function updateSettingFromInput(
    key: keyof ModelSettings,
    kind: 'int' | 'float' | 'text',
    raw: string,
  ): void {
    if (!draft) return;
    if (kind === 'text') {
      draft = { ...draft, [key]: raw.trim() === '' ? null : raw };
    } else {
      const normalized = raw.trim().replace(',', '.');
      if (normalized === '') {
        draft = { ...draft, [key]: null };
      } else {
        const parsed = parseFloat(normalized);
        if (Number.isFinite(parsed)) {
          draft = { ...draft, [key]: kind === 'int' ? Math.round(parsed) : parsed };
        }
      }
    }
    dirty = true;
  }

  function discardDraft(): void {
    if (!targetModel) return;
    draft = { ...targetModel.manifest.settings };
    dirty = false;
  }

  async function saveDraft(): Promise<void> {
    if (!targetModel || !draft) return;
    saving = true;
    try {
      const ok = await store.saveModelSettings(targetModel.manifest.id, draft);
      if (ok) dirty = false;
    } finally {
      saving = false;
    }
  }
</script>

{#snippet calc(r: RequestRecord, field: string)}
  {#if r.derived.includes(field)}<small class="calc" title="Calcolato da Prefyre">calcolato</small>{/if}
{/snippet}

{#if store.detailsOpen}
  <aside
    class={['inspector', isFloating && 'float']}
    aria-label="Dettagli tecnici"
    data-testid="inspector-pane"
  >
    <div class="insp-h">
      <div
        class="seg wide"
        role="tablist"
        aria-label="Sezioni dettagli"
        style="--n:{TABS.length};--k:{activeTabIdx}"
      >
        {#each TABS as tab (tab.id)}
          <button
            type="button"
            role="tab"
            id="inspector-tab-{tab.id}"
            aria-controls="inspector-panel-{tab.id}"
            aria-selected={store.activeDockTab === tab.id}
            data-testid="dock-tab-{tab.id}"
            onclick={() => (store.activeDockTab = tab.id)}
          >
            {tab.label}
          </button>
        {/each}
      </div>
    </div>

    <div
      class="insp-b"
      role="tabpanel"
      id="inspector-panel-{store.activeDockTab}"
      aria-labelledby="inspector-tab-{store.activeDockTab}"
    >
      {#if store.activeDockTab === 'requests'}
        <SectionNotice
          error={store.sectionErrors.requests}
          onRetry={() => void store.retrySection('requests')}
        />
        {#if store.requests.length > 0}
          <div class="grp">
            {#each store.requests as r (r.id)}
              <div class="rq num">
                <span class="dim">{fmtTimeShort(r.at)}</span>
                <b>{r.outputTokens !== null ? `${fmtInt(r.outputTokens)} token` : 'Non disp.'}{@render calc(r, 'outputTokens')}</b>
                <span>{r.decodeTps !== null ? `${fmtDec(r.decodeTps)} tok/s` : '—'}{@render calc(r, 'decodeTps')}</span>
                <span
                  class={['sub', r.status === 'running' && 'ok', r.status === 'error' && 'err']}
                  style="grid-column: 1"
                >
                  {reqStatusText(r.status)}
                </span>
                <span class="sub">
                  Prompt {fmtInt(r.promptTokens)}{@render calc(r, 'promptTokens')} a {fmtInt(r.prefillTps)} tok/s{@render calc(r, 'prefillTps')} · TTFT {fmtDurationMs(r.ttftMs)}{@render calc(r, 'ttftMs')} · durata {fmtDurationMs(r.durationMs)}{@render calc(r, 'durationMs')}
                </span>
              </div>
            {/each}
          </div>
        {:else if !store.sectionErrors.requests}
          <p class="dim" style="padding: 8px 4px">Nessuna richiesta registrata in questa sessione.</p>
        {/if}

      {:else if store.activeDockTab === 'engine'}
        <SectionNotice
          error={store.sectionErrors.expertMap}
          onRetry={() => void store.retrySection('expertMap')}
        />
        <SectionNotice
          error={store.sectionErrors.engineRecords}
          onRetry={() => void store.retrySection('engineRecords')}
        />

        {#if !hasAnyEngineData && !store.sectionErrors.expertMap && !store.sectionErrors.engineRecords}
          <p class="dim" style="padding: 8px 4px">
            {isBusy
              ? `${store.activeModel ? engineLabel(store.activeModel.manifest.engine) : 'Questo motore'} non espone dati estesi (slot, cache conversazioni, record o mappa degli esperti).`
              : 'Nessun motore in esecuzione.'}
          </p>
        {:else}
          {#if expertMap}
            <h3>Mappa degli esperti</h3>
            <div
              class="map"
              role="listbox"
              tabindex="0"
              data-testid="expert-map-section"
              aria-label="{expertMap.total} parti dei pesi: {expertStats.vram} in VRAM, {expertStats.ram} in RAM, {expertStats.ssd} su SSD. Frecce per scorrere"
              aria-activedescendant={focusedCell !== null ? `insp-cell-${focusedCell}` : undefined}
              onkeydown={handleMapKeyDown}
              onfocus={() => {
                if (focusedCell === null) focusedCell = 0;
              }}
              onblur={() => (focusedCell = null)}
            >
              {#each { length: expertMap.total } as _, q (q)}
                <i
                  id="insp-cell-{q}"
                  role="option"
                  tabindex="-1"
                  aria-selected={activeCell === q}
                  aria-label="Parte {q}"
                  class={[activeCell === q && 'cell-active']}
                  style="--c:{tierVar(expertMap.tier[q])};--o:{cellOpacity(q)}"
                  onpointermove={() => (hoveredCell = q)}
                  onpointerleave={() => {
                    if (hoveredCell === q) hoveredCell = null;
                  }}
                ></i>
              {/each}
            </div>
            <p class="sub num" style="padding: 9px 4px 0">{activeCellText}</p>
          {/if}

          {#if tick?.experts}
            <dl class="grp kv" style="margin-top: 12px">
              <dt>Hit CPU</dt>
              <dd class="num">{fmtPct(tick.experts.cpuHitRate, 1)}</dd>
              <dt>Quota PCIe</dt>
              <dd class="num">{fmtPct(tick.experts.pcieShare, 1)}</dd>
              <dt>Quota SSD</dt>
              <dd class="num">{fmtPct(tick.experts.ssdShare, 1)}</dd>
            </dl>
          {/if}

          {#if tick?.slots && tick.slots.length > 0}
            <h3>Slot</h3>
            <div class="grp" data-testid="engine-slots-section">
              {#each tick.slots as s (s.id)}
                <div class="rq num">
                  <span>#{s.id}</span>
                  <b>{slotStateText(s.state)}</b>
                  <span>{s.tps !== null ? `${fmtDec(s.tps)} tok/s` : ''}</span>
                  {#if s.state !== 'idle'}
                    <span class="sub">{slotDetailText(s)}</span>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}

          {#if convCache}
            <h3>Cache conversazioni</h3>
            <dl class="grp kv" data-testid="engine-conv-cache">
              <dt>In memoria</dt>
              <dd class="num">
                {convCache.parked !== null ? `${fmtInt(convCache.parked)} conv` : 'Non disp.'} · {fmtCacheMemory(convCache.bytes, convCache.budgetBytes)}
              </dd>
              <dt>Su disco</dt>
              <dd class="num">
                {convCache.diskConversations !== null ? `${fmtInt(convCache.diskConversations)} conv` : 'Non disp.'} · {fmtCacheMemory(convCache.diskBytes, convCache.diskBudgetBytes)}
              </dd>
              <dt>Ripristini, espulsioni</dt>
              <dd class="num">
                {convCache.restores ?? 'Non disp.'}, {convCache.evictions ?? 'Non disp.'}
              </dd>
              <dt>Token ripristinati</dt>
              <dd class="num">{fmtInt(convCache.restoredTokens)}</dd>
            </dl>
          {/if}

          {#if records}
            <h3>Record e totali</h3>
            <dl class="grp kv" data-testid="engine-records-section">
              {#if records.decode}
                <dt>Record decode</dt>
                <dd class="num">{fmtDec(records.decode.tps)} tok/s alle {fmtTimeShort(records.decode.at)}</dd>
              {/if}
              {#if records.prefill}
                <dt>Record lettura prompt</dt>
                <dd class="num">{fmtInt(records.prefill.tps)} tok/s alle {fmtTimeShort(records.prefill.at)}</dd>
              {/if}
              {#if records.totals}
                <dt>Richieste</dt>
                <dd class="num">{fmtInt(records.totals.requests)}</dd>
                <dt>Token prompt</dt>
                <dd class="num">{fmtInt(records.totals.promptTokens)}</dd>
                <dt>Riutilizzati</dt>
                <dd class="num">{fmtInt(records.totals.reusedTokens)}</dd>
                <dt>Token generati</dt>
                <dd class="num">
                  {generatedTotalText(records.totals.outputTokens, records.totals.decodeMs)}
                </dd>
              {/if}
            </dl>
          {/if}

          {#if vramParts}
            <h3>Parti VRAM</h3>
            <dl class="grp kv">
              <dt>Esperti</dt>
              <dd class="num">{fmtGb(vramParts.experts)}</dd>
              <dt>KV</dt>
              <dd class="num">{fmtGb(vramParts.kv)}</dd>
              <dt>Altro</dt>
              <dd class="num">{fmtGb(vramParts.other)}</dd>
            </dl>
          {/if}

          {#if hasPcie}
            <h3>Traffico PCIe</h3>
            <dl class="grp kv">
              <dt>Verso la GPU</dt>
              <dd class="num">{fmtDiskSpeed(tick?.gpu?.pcieRxBytesPerSec)}</dd>
              <dt>Dalla GPU</dt>
              <dd class="num">{fmtDiskSpeed(tick?.gpu?.pcieTxBytesPerSec)}</dd>
            </dl>
          {/if}
        {/if}

      {:else if store.activeDockTab === 'build'}
        <SectionNotice
          error={store.sectionErrors.buildInfo}
          onRetry={() => void store.retrySection('buildInfo')}
        />
        {#if store.buildInfo}
          <dl class="grp kv">
            {#each buildRows as [label, value] (label)}
              <dt>{label}</dt>
              <dd class="num">{value}</dd>
            {/each}
          </dl>
          <h3>Eseguibile</h3>
          <dl class="grp kv v">
            <dt class="vh">Eseguibile</dt>
            <dd><code>{store.buildInfo.exePath}</code></dd>
          </dl>
          <h3>Argomenti effettivi</h3>
          <dl class="grp kv v">
            <dt class="vh">Argomenti effettivi</dt>
            <dd><code>{store.buildInfo.effectiveArgs.join(' ') || 'Nessuno'}</code></dd>
          </dl>
        {:else if !store.sectionErrors.buildInfo}
          <p class="dim" style="padding: 8px 4px">
            Nessun motore attivo: informazioni di build non disponibili.
          </p>
        {/if}

      {:else if store.activeDockTab === 'settings'}
        {#if store.isExternalEngine && !store.activeModel}
          <p class="dim" style="padding: 8px 4px">
            Motore esterno in sola lettura: nessun manifesto selezionato.
          </p>
        {:else if targetModel && draft}
          <h3>{targetModel.manifest.name}</h3>
          <div class="grp">
            {#each modelFieldsState as f (f.key)}
              {#if !f.editable}
                <div class="li">
                  <div class="lab">
                    {f.label}
                    <div class="sub">Sola lettura</div>
                  </div>
                  <span class="dim num">
                    {f.value === null || f.value === undefined
                      ? f.key === 'reasoningEffort'
                        ? 'Non supportato'
                        : 'Non disponibile'
                      : formatSetting(f.key, f.value)}
                  </span>
                </div>
              {:else}
                <div class="li">
                  <label class="lab" for={f.inputId}>{f.label}</label>
                  {#if f.kind === 'float' && f.max && f.step}
                    <input
                      type="range"
                      min="0"
                      max={f.max}
                      step={f.step}
                      value={typeof f.value === 'number' ? f.value : 0}
                      style="--v:{Math.max(0, Math.min(100, ((typeof f.value === 'number' ? f.value : 0) / f.max) * 100))}%;width:100px"
                      aria-label="{f.label}, cursore"
                      oninput={(e) =>
                        updateSettingFromInput(
                          f.key,
                          f.kind,
                          (e.currentTarget as HTMLInputElement).value,
                        )}
                    />
                  {/if}
                  <input
                    id={f.inputId}
                    class="field num"
                    style={f.kind === 'float' ? 'width:62px' : undefined}
                    value={formatSetting(f.key, f.value)}
                    placeholder={f.kind === 'text' ? 'Non impostato' : undefined}
                    inputmode={f.kind === 'text' ? undefined : 'decimal'}
                    oninput={(e) =>
                      updateSettingFromInput(
                        f.key,
                        f.kind,
                        (e.currentTarget as HTMLInputElement).value,
                      )}
                  />
                </div>
              {/if}
            {/each}
          </div>

          {#if dirty}
            <div class="savebar">
              <span>Modifiche non salvate</span>
              <button type="button" class="btn plain" disabled={saving} onclick={discardDraft}>
                Scarta
              </button>
              <button type="button" class="btn pri" disabled={saving} onclick={() => void saveDraft()}>
                Salva impostazioni
              </button>
            </div>
          {/if}
        {:else}
          <p class="dim" style="padding: 8px 4px">
            Nessun manifesto selezionato.
          </p>
        {/if}

      {:else}
        <SectionNotice
          error={store.sectionErrors.logs}
          onRetry={() => void store.retrySection('logs')}
        />
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="log" tabindex="0" aria-label="Log del processo">
          {#if displayLogLines.length > 0}
            {#each displayLogLines as line, idx (idx)}
              {#if idx > 0}<br />{/if}
              {#if /ERRORE|ERROR/i.test(line)}
                <em>{line}</em>
              {:else}
                {line}
              {/if}
            {/each}
          {:else}
            Nessuna riga di log disponibile.
          {/if}
        </div>
      {/if}
    </div>
  </aside>
{/if}
