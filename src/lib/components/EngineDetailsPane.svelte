<script lang="ts">
  import type {
    EngineRecords,
    ExpertMap,
    TelemetryTick,
  } from '../contract';
  import { fmtCacheMemory, fmtDec, fmtDiskSpeed, fmtDurationMs, fmtGb, fmtInt, fmtPct, fmtTimeShort } from '../format';

  interface Props {
    tick: TelemetryTick | null;
    records: EngineRecords | null;
    expertMap: ExpertMap | null;
    expertMapError: string | null;
    engineName: string | null;
    onRefreshExpertMap: () => void;
  }

  let {
    tick,
    records,
    expertMap,
    expertMapError,
    engineName,
    onRefreshExpertMap,
  }: Props = $props();

  let hoveredExpertIdx = $state<number | null>(null);
  let focusedExpertIdx = $state<number | null>(null);
  let expertGridEl: HTMLDivElement | undefined = $state();

  const hasValue = (v: number | null | undefined): boolean => v !== null && v !== undefined;

  const diskCacheMem = $derived(
    tick?.conversationCache
      ? fmtCacheMemory(tick.conversationCache.diskBytes, tick.conversationCache.diskBudgetBytes)
      : 'Non disp.',
  );

  // Un campo mancante (tick assente o GPU/esperti non esposti) è "nessun dato", mai "dato presente"
  const hasPcie = $derived(
    hasValue(tick?.gpu?.pcieRxBytesPerSec) || hasValue(tick?.gpu?.pcieTxBytesPerSec),
  );

  const hasAnyEngineData = $derived(
    Boolean(
      tick?.slots?.length ||
        tick?.conversationCache ||
        records ||
        expertMap ||
        tick?.gpu?.vramParts ||
        hasPcie ||
        hasValue(tick?.experts?.lookupsPerSec),
    ),
  );

  type ExpertTier = 'vram' | 'ram' | 'ssd' | 'unknown';

  // Ogni cella è una parte dei pesi: fette di coppie strato/esperto, o dei pesi di un modello denso
  /** Una cella senza dato di posizione non è su SSD: resta "senza dato". */
  function tierOf(idx: number): ExpertTier {
    const t = expertMap?.tier[idx];
    if (t === 0) return 'vram';
    if (t === 1) return 'ram';
    if (t === 2) return 'ssd';
    return 'unknown';
  }

  const expertStats = $derived.by(() => {
    if (!expertMap) return { vram: 0, ram: 0, ssd: 0, unknown: 0, maxRouted: 1 };
    let vram = 0;
    let ram = 0;
    let ssd = 0;
    let unknown = 0;
    let maxRouted = 1;
    for (let i = 0; i < expertMap.total; i++) {
      const t = tierOf(i);
      if (t === 'vram') vram++;
      else if (t === 'ram') ram++;
      else if (t === 'ssd') ssd++;
      else unknown++;
      const r = expertMap.routed[i];
      if (typeof r === 'number' && r > maxRouted) maxRouted = r;
    }
    return { vram, ram, ssd, unknown, maxRouted };
  });

  function tierLabel(t: ExpertTier): string {
    if (t === 'vram') return 'VRAM';
    if (t === 'ram') return 'RAM';
    if (t === 'ssd') return 'SSD';
    return 'Posizione non disponibile';
  }

  function routedLabel(idx: number): string {
    const r = expertMap?.routed[idx];
    return typeof r === 'number' ? `${fmtInt(r)} instradamenti` : 'instradamenti non disponibili';
  }

  function expertLabel(idx: number): string {
    return `Cella ${idx}: una parte dei pesi del modello · ${tierLabel(tierOf(idx))} · ${routedLabel(idx)}`;
  }

  function cellOpacity(idx: number): string {
    const r = expertMap?.routed[idx];
    const heat = typeof r === 'number' ? 0.28 + 0.72 * (r / expertStats.maxRouted) : 0.5;
    return heat.toFixed(2);
  }

  const shownExpertIdx = $derived(hoveredExpertIdx ?? focusedExpertIdx);

  /** Mappa navigabile da tastiera: frecce, Home e Fine spostano la cella letta. */
  function handleGridKey(ev: KeyboardEvent): void {
    if (!expertMap || expertMap.total === 0) return;
    const cols = Math.max(
      1,
      expertGridEl ? getComputedStyle(expertGridEl).gridTemplateColumns.split(' ').length : 32,
    );
    const last = expertMap.total - 1;
    const cur = focusedExpertIdx ?? 0;
    let next: number | null = null;
    if (ev.key === 'ArrowRight') next = Math.min(last, cur + 1);
    else if (ev.key === 'ArrowLeft') next = Math.max(0, cur - 1);
    else if (ev.key === 'ArrowDown') next = Math.min(last, cur + cols);
    else if (ev.key === 'ArrowUp') next = Math.max(0, cur - cols);
    else if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = last;
    if (next !== null) {
      ev.preventDefault();
      hoveredExpertIdx = null;
      focusedExpertIdx = next;
    }
  }

  function slotStateLabel(st: 'idle' | 'prefill' | 'decode' | 'preempted'): string {
    switch (st) {
      case 'decode':
        return 'Decode';
      case 'prefill':
        return 'Lettura prompt';
      case 'preempted':
        return 'Sospeso';
      default:
        return 'In attesa';
    }
  }
</script>

<div class="engine-pane" data-testid="engine-details-pane">
  {#if !hasAnyEngineData}
    <p class="empty-note">
      {engineName === null
        ? 'Nessun motore in esecuzione.'
        : `${engineName} non espone dati estesi (slot, cache conversazioni, record o mappa degli esperti).`}
      Consulta Richieste recenti, Build e hardware e Log processo.
    </p>
  {:else}
    <!-- 1. Mappa degli esperti (secondo momento visivo forte, letto solo a vista aperta max ogni 5s) -->
    {#if expertMap}
      <section class="eng-block" aria-label="Mappa degli esperti" data-testid="expert-map-section">
        <div class="eng-head">
          <div>
            <h3>Mappa degli esperti ({expertMap.total} celle)</h3>
            <span class="eng-sub">Ogni cella è una parte dei pesi del modello.</span>
            <span class="mono eng-sub">
              Celle:
              <span class="stat-nowrap">VRAM {expertStats.vram}</span> ·
              <span class="stat-nowrap">RAM {expertStats.ram}</span> ·
              <span class="stat-nowrap">SSD {expertStats.ssd}</span>
              {#if expertStats.unknown > 0}
                · <span class="stat-nowrap">Senza dato {expertStats.unknown}</span>
              {/if}
              {#if tick?.experts?.lookupsPerSec !== null && tick?.experts?.lookupsPerSec !== undefined}
                · {fmtInt(tick.experts.lookupsPerSec)} lookup/s
              {/if}
              {#if tick?.experts?.cpuHitRate !== null && tick?.experts?.cpuHitRate !== undefined}
                · Hit CPU {fmtPct(tick.experts.cpuHitRate, 1)}
              {/if}
              {#if tick?.experts?.pcieShare !== null && tick?.experts?.pcieShare !== undefined}
                · PCIe {fmtPct(tick.experts.pcieShare, 1)}
              {/if}
              {#if tick?.experts?.ssdShare !== null && tick?.experts?.ssdShare !== undefined}
                · SSD {fmtPct(tick.experts.ssdShare, 1)}
              {/if}
            </span>
          </div>

          <div class="map-legend-right">
            {#if shownExpertIdx !== null}
              <span class="mono hover-readout">
                {expertLabel(shownExpertIdx)}
              </span>
            {:else}
              <span class="map-leg">
                <span class="leg-item"><i class="dot vram"></i>VRAM</span>
                <span class="leg-item"><i class="dot ram"></i>RAM</span>
                <span class="leg-item"><i class="dot ssd"></i>SSD</span>
                {#if expertStats.unknown > 0}
                  <span class="leg-item"><i class="dot unknown"></i>Senza dato</span>
                {/if}
              </span>
            {/if}
          </div>
        </div>

        <!-- Mappa navigabile da tastiera: listbox con aria-activedescendant -->
        <div
          class="expert-grid"
          role="listbox"
          tabindex="0"
          bind:this={expertGridEl}
          aria-label="Posizione di {expertMap.total} parti dei pesi del modello tra VRAM, RAM e SSD (frecce per scorrere)"
          aria-activedescendant={focusedExpertIdx !== null ? `exp-cell-${focusedExpertIdx}` : undefined}
          onkeydown={handleGridKey}
          onfocus={() => {
            if (focusedExpertIdx === null) focusedExpertIdx = 0;
          }}
          onblur={() => (focusedExpertIdx = null)}
        >
          {#each { length: expertMap.total } as _, idx (idx)}
            <span
              id="exp-cell-{idx}"
              role="option"
              tabindex="-1"
              aria-selected={shownExpertIdx === idx}
              aria-label={expertLabel(idx)}
              class={['exp-cell', tierOf(idx), focusedExpertIdx === idx && 'focused']}
              style:opacity={cellOpacity(idx)}
              onpointermove={() => (hoveredExpertIdx = idx)}
              onpointerleave={() => {
                if (hoveredExpertIdx === idx) hoveredExpertIdx = null;
              }}
            ></span>
          {/each}
        </div>
      </section>
    {:else if expertMapError}
      <div class="eng-warn">
        <span>Mappa degli esperti non disponibile: {expertMapError}</span>
        <button type="button" class="btn-xs" onclick={onRefreshExpertMap}>Riprova</button>
      </div>
    {/if}

    <!-- 2. Slot attivi -->
    {#if tick?.slots && tick.slots.length > 0}
      <section class="eng-block" aria-label="Slot del motore" data-testid="engine-slots-section">
        <h3>Slot ({tick.slots.length})</h3>
        <div class="tbl-wrap">
          <table class="eng-table mono">
            <thead>
              <tr>
                <th>Slot</th>
                <th>Stato</th>
                <th class="num">Prompt / Cache</th>
                <th class="num">Generati</th>
                <th class="num">Velocità</th>
                <th class="num">Contesto</th>
                <th class="num">Bozza</th>
                <th class="num">Hit VRAM</th>
              </tr>
            </thead>
            <tbody>
              {#each tick.slots as s (s.id)}
                <tr>
                  <td>#{s.id}</td>
                  <td>{slotStateLabel(s.state)}</td>
                  <td class="num">
                    {s.promptTokens !== null ? fmtInt(s.promptTokens) : '—'}
                    {#if s.cachedTokens !== null}
                      / {fmtInt(s.cachedTokens)}
                    {/if}
                  </td>
                  <td class="num">
                    {s.generated !== null ? fmtInt(s.generated) : '—'}
                    {#if s.maxTokens !== null}
                      / {fmtInt(s.maxTokens)}
                    {/if}
                  </td>
                  <td class="num">{s.tps !== null ? `${fmtDec(s.tps)} tok/s` : '—'}</td>
                  <td class="num">
                    {s.contextUsed !== null ? fmtInt(s.contextUsed) : '—'}
                    {#if s.contextTotal !== null}
                      / {fmtInt(s.contextTotal)}
                    {/if}
                  </td>
                  <td class="num">{s.draftLength !== null ? `${s.draftLength} tok` : '—'}</td>
                  <td class="num">{s.vramHitRate !== null ? fmtPct(s.vramHitRate, 1) : '—'}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </section>
    {/if}

    <!-- 3. Cache conversazioni + VRAM parti/PCIe + Record e totali (senza costUsd) -->
    <div class="eng-cols">
      {#if tick?.conversationCache}
        <section class="eng-block" aria-label="Cache delle conversazioni" data-testid="engine-conv-cache">
          <h3>Cache conversazioni</h3>
          <dl class="kv-list mono">
            <div>
              <dt>Parcheggiate (RAM)</dt>
              <dd>{tick.conversationCache.parked !== null ? fmtInt(tick.conversationCache.parked) : '—'}</dd>
            </div>
            <div>
              <dt>Memoria RAM</dt>
              <dd data-testid="conv-cache-ram">
                {fmtCacheMemory(tick.conversationCache.bytes, tick.conversationCache.budgetBytes)}
              </dd>
            </div>
            <div>
              <dt>Ripristini / Espulsioni</dt>
              <dd>
                {tick.conversationCache.restores ?? '—'} / {tick.conversationCache.evictions ?? '—'}
                {#if tick.conversationCache.restoredTokens !== null}
                  ({fmtInt(tick.conversationCache.restoredTokens)} tok)
                {/if}
              </dd>
            </div>
            <div>
              <dt>Su disco</dt>
              <dd data-testid="conv-cache-disk">
                {#if tick.conversationCache.diskConversations === null && diskCacheMem === 'Non disp.'}
                  Non disp.
                {:else}
                  {tick.conversationCache.diskConversations ?? '—'} conv · {diskCacheMem}
                {/if}
              </dd>
            </div>
          </dl>
        </section>
      {/if}

      {#if records}
        <section class="eng-block" aria-label="Record e totali motore" data-testid="engine-records-section">
          <h3>Record e totali</h3>
          <dl class="kv-list mono">
            {#if records.decode}
              <div>
                <dt>Record decode</dt>
                <dd>{fmtDec(records.decode.tps)} tok/s ({fmtInt(records.decode.tokens)} tok · {fmtTimeShort(records.decode.at)})</dd>
              </div>
            {/if}
            {#if records.prefill}
              <div>
                <dt>Record lettura prompt</dt>
                <dd>{fmtInt(records.prefill.tps)} tok/s ({fmtInt(records.prefill.tokens)} tok · {fmtTimeShort(records.prefill.at)})</dd>
              </div>
            {/if}
            {#if records.totals}
              <div>
                <dt>Richieste totali</dt>
                <dd>{fmtInt(records.totals.requests)}</dd>
              </div>
              <div>
                <dt>Token prompt / riutilizzati</dt>
                <dd>
                  {fmtInt(records.totals.promptTokens)}
                  {#if records.totals.reusedTokens !== null}
                    / {fmtInt(records.totals.reusedTokens)}
                  {/if}
                </dd>
              </div>
              <div>
                <dt>Token generati</dt>
                <dd>
                  {fmtInt(records.totals.outputTokens)}
                  {#if records.totals.decodeMs !== null}
                    ({fmtDurationMs(records.totals.decodeMs)})
                  {/if}
                </dd>
              </div>
            {/if}
          </dl>
        </section>
      {/if}

      {#if tick?.gpu?.vramParts || hasPcie}
        <section class="eng-block" aria-label="Dettaglio VRAM e PCIe">
          <h3>VRAM per parte e PCIe</h3>
          <dl class="kv-list mono">
            {#if tick?.gpu?.vramParts}
              <div>
                <dt>Esperti / KV / Altro</dt>
                <dd>
                  {fmtGb(tick.gpu.vramParts.experts)} · {fmtGb(tick.gpu.vramParts.kv)} · {fmtGb(tick.gpu.vramParts.other)}
                </dd>
              </div>
            {/if}
            {#if hasPcie}
              <div>
                <dt>Traffico PCIe RX / TX</dt>
                <dd>
                  {fmtDiskSpeed(tick?.gpu?.pcieRxBytesPerSec)} / {fmtDiskSpeed(tick?.gpu?.pcieTxBytesPerSec)}
                </dd>
              </div>
            {/if}
          </dl>
        </section>
      {/if}
    </div>
  {/if}
</div>

<style>
  .engine-pane {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .empty-note {
    margin: 6px 0;
    font-size: 12.5px;
    color: var(--ink-muted);
  }

  .eng-block {
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .eng-block h3 {
    margin: 0;
    font-size: 12.5px;
    font-weight: 700;
    color: var(--ink-primary);
  }

  .eng-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .eng-sub {
    display: block;
    margin-top: 2px;
    font-size: 11px;
    color: var(--ink-secondary);
  }

  .map-legend-right {
    font-size: 11px;
    color: var(--ink-secondary);
  }
  .map-leg {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }
  .leg-item,
  .stat-nowrap {
    white-space: nowrap;
  }
  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    margin-right: 3px;
  }
  .dot.vram {
    background: var(--accent-decode);
  }
  .dot.ram {
    background: var(--accent-prefill);
  }
  .dot.ssd {
    background: var(--ink-muted);
  }
  .dot.unknown {
    background: transparent;
    border: 1px dashed var(--ink-muted);
  }
  .hover-readout {
    color: var(--ink-primary);
    font-weight: 600;
  }

  .expert-grid {
    display: grid;
    grid-template-columns: repeat(32, minmax(0, 1fr));
    gap: 2px;
  }
  .exp-cell {
    height: 9px;
    border-radius: 1.5px;
    cursor: crosshair;
  }
  .exp-cell.vram {
    background: var(--accent-decode);
  }
  .exp-cell.ram {
    background: var(--accent-prefill);
  }
  .exp-cell.ssd {
    background: var(--ink-muted);
  }
  .exp-cell.unknown {
    background: transparent;
    outline: 1px dashed var(--ink-muted);
    outline-offset: -1px;
  }
  .exp-cell.focused {
    outline: 2px solid var(--ink-primary);
    outline-offset: 1px;
  }
  .expert-grid:focus-visible {
    outline: 2px solid var(--accent-decode);
    outline-offset: 3px;
    border-radius: 3px;
  }

  .eng-warn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    background: var(--accent-warn-soft);
    border: 1px solid var(--accent-warn);
    color: var(--accent-warn-ink);
    font-size: 12px;
  }
  .btn-xs {
    padding: 3px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-primary);
    font-size: 11px;
    cursor: pointer;
  }

  .tbl-wrap {
    overflow-x: auto;
  }
  .eng-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11.5px;
  }
  .eng-table th {
    text-align: left;
    padding: 4px 6px;
    color: var(--ink-muted);
    border-bottom: 1px solid var(--border-hairline);
  }
  .eng-table td {
    padding: 5px 6px;
    color: var(--ink-secondary);
    border-bottom: 1px solid var(--border-hairline);
  }
  .eng-table .num {
    text-align: right;
  }

  .eng-cols {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 10px;
  }

  .kv-list {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11.5px;
  }
  .kv-list > div {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .kv-list dt {
    color: var(--ink-muted);
    font-family: var(--font-ui);
  }
  .kv-list dd {
    margin: 0;
    color: var(--ink-primary);
    text-align: right;
  }

  @media (max-width: 1100px) {
    .expert-grid {
      grid-template-columns: repeat(16, minmax(0, 1fr));
    }
  }
</style>
