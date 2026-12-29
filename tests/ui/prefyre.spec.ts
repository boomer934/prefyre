import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function assertNoSeriousA11yViolations(page: Page, contextLabel: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .exclude('.xterm') // Canvas/screen interni di xterm.js gestiti dalla libreria
    .analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(
    severe,
    `Violazioni accessibilità critical/serious in ${contextLabel}: ${JSON.stringify(
      severe.map((s) => ({ id: s.id, impact: s.impact, nodes: s.nodes.map((n) => n.html) })),
      null,
      2,
    )}`,
  ).toEqual([]);
}

test.describe('Prefyre F2b — Tutte le schermate, 8 ritocchi, flussi completi e Axe WCAG AA', () => {
  test('2560x1440: 8 ritocchi Monitoraggio, grafico tooltip, tutte le schermate, xterm.js, Ctrl+K e 0 violazioni Axe', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.goto('/');

    // 1. Titolo e marchio Prefyre, zero residui Plancia
    await expect(page).toHaveTitle('Prefyre');
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('Plancia');

    // Fix #3: via gergo interno "WebGL2 · 2 Hz · pausa a finestra nascosta"
    expect(bodyText).not.toContain('pausa a finestra nascosta');
    expect(bodyText).not.toContain('WebGL2 · 2 Hz');

    // Fix #1: never-tested è una nota breve discreta "Nessuna prova di velocità", MAI un riquadro arancione per ogni modello
    await expect(page.getByTestId('never-tested-note').first()).toHaveText('Nessuna prova di velocità');
    // Solo i problemi veri (memory-risk su Brezza) hanno il riquadro avviso compatto su una riga
    await expect(page.getByTestId('model-real-warning')).toHaveCount(1);
    await page.getByTestId('model-real-warning').getByRole('button', { name: 'Dettagli' }).click();
    await expect(page.getByTestId('model-real-warning')).toContainText('16 GB');

    // Fix #6b: cerchio tema nella barra laterale mostra il gradiente reale (non vuoto!)
    const swatchBg = await page
      .getByTestId('rail-theme-swatch')
      .evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(swatchBg).toContain('linear-gradient');

    // Fix #7: grafico linea velocità in basso con scala adattata e tooltip al passaggio del mouse
    const chart = page.getByTestId('speed-history-chart');
    await expect(chart).toBeVisible();
    const chartBox = await chart.boundingBox();
    expect(chartBox).not.toBeNull();
    await page.mouse.move(chartBox!.x + chartBox!.width * 0.5, chartBox!.y + chartBox!.height * 0.5);
    await expect(page.getByTestId('speed-chart-tooltip')).toBeVisible();
    await expect(page.getByTestId('speed-chart-tooltip')).toContainText('tok/s');

    // Axe a11y su Monitoraggio (decode) + vista Motore Basalt (slot, cache, record, mappa esperti)
    await expect(page.getByTestId('basalt-prefill-mean-tag')).toHaveText('media durante la lettura');
    await expect(page.getByTestId('gpu-throttle-status')).toContainText('Nessun rallentamento');
    await page.getByTestId('dock-tab-engine').click();
    await expect(page.getByTestId('expert-map-section')).toBeVisible();
    await expect(page.getByTestId('engine-slots-section')).toBeVisible();
    await expect(page.getByTestId('engine-conv-cache')).toBeVisible();
    await expect(page.getByTestId('engine-records-section')).toBeVisible();
    await assertNoSeriousA11yViolations(page, 'Monitoraggio + Motore');

    // Fix #2: terminologia Prefill corretta ("Lettura del prompt" e "token letti", zero "Compressione")
    await page.getByTestId('mock-scenario-trigger').click();
    await page.getByTestId('scenario-prefill').click();
    await expect(page.getByTestId('run-state-pill')).toContainText('Lettura del prompt');
    const prefillText = await page.locator('main').innerText();
    expect(prefillText).toContain('token letti');
    expect(prefillText).not.toContain('Compressione');
    expect(prefillText).not.toContain('token compressi');

    // Fix #4: "Annulla caricamento" NON compare 3 volte (solo 1 principale + 1 sulla riga modello = 2)
    await page.getByTestId('mock-scenario-trigger').click();
    await page.getByTestId('scenario-starting').click();
    await expect(page.getByRole('button', { name: 'Annulla caricamento' })).toHaveCount(2);

    // Fix #5: "Non disponibile da questo motore" per intero, senza ripetere "Non disp." sotto
    await page.getByTestId('mock-scenario-trigger').click();
    await page.getByTestId('scenario-decode-llamacpp').click();
    const llamaText = await page.locator('main').innerText();
    expect(llamaText).toContain('Non disponibile da questo motore');
    expect(llamaText).not.toContain('Non disp.');

    // Torna a decode-basalt per proseguire sulle altre schermate
    await page.getByTestId('mock-scenario-trigger').click();
    await page.getByTestId('scenario-decode-basalt').click();

    // --- SCHERMATA LIBRERIA ---
    await page.getByTestId('nav-library').click();
    await expect(page.getByTestId('library-view')).toBeVisible();
    await expect(page.getByTestId('sidebar-mini-flow')).toBeVisible(); // continuità visiva mini-flusso!

    // Modelli nuovi trovati da configurare (DiscoveredModel)
    await expect(page.getByTestId('discovered-models-section')).toBeVisible();
    await page.getByTestId('configure-discovered-btn').first().click();
    await expect(page.getByTestId('discovered-config-form')).toBeVisible();
    await page.getByTestId('save-discovered-btn').click();

    // Conferma rimozione profilo (chiarisce che i pesi sul disco restano intatti!)
    await page.getByTestId('remove-profile-btn').click();
    const confirmModal = page.getByTestId('confirm-modal');
    await expect(confirmModal).toBeVisible();
    await expect(confirmModal).toContainText('pesi sul disco restano intatti');
    await page.getByTestId('confirm-modal-ok').click();
    await expect(confirmModal).toHaveCount(0);

    await assertNoSeriousA11yViolations(page, 'Libreria');

    // --- MODALE MOTORE ESTERNO ---
    await page.getByTestId('mock-scenario-trigger').click();
    await page.getByTestId('scenario-external-conflict').click();
    const extModal = page.getByTestId('external-engine-modal');
    await expect(extModal).toBeVisible();
    await assertNoSeriousA11yViolations(page, 'Modale Motore Esterno');

    // Aggancio in sola lettura
    await page.getByTestId('attach-external-btn').click();
    await expect(extModal).toHaveCount(0);
    await expect(page.getByTestId('external-readonly-banner')).toBeVisible();
    await expect(page.getByTestId('detach-external-btn')).toBeVisible();
    // Scollega senza chiudere il processo esterno
    await page.getByTestId('detach-external-btn').click();
    await expect(page.getByTestId('run-state-pill')).toContainText('Fermo');

    // Riapri modale motore esterno e testa la chiusura solo dopo conferma esplicita
    await page.getByTestId('mock-scenario-trigger').click();
    await page.getByTestId('scenario-external-conflict').click();
    await expect(extModal).toBeVisible();
    await page.getByTestId('request-stop-external-btn').click();
    await expect(page.getByTestId('external-stop-confirm')).toBeVisible();
    await page.getByTestId('confirm-stop-external-btn').click();
    await expect(extModal).toHaveCount(0);

    // Ripristina decode-basalt
    await page.getByTestId('mock-scenario-trigger').click();
    await page.getByTestId('scenario-decode-basalt').click();

    // --- SCHERMATA HARNESS + DIFF + XTERM.JS ---
    await page.getByTestId('nav-harnesses').click();
    await expect(page.getByTestId('harnesses-view')).toBeVisible();
    // Tutti i 5 harness
    await expect(page.getByTestId('harnesses-grid').locator('article')).toHaveCount(5);
    await expect(page.getByTestId('harness-card-antigravity')).toContainText('Modalità finestra');
    await expect(page.getByTestId('harness-card-antigravity')).toContainText('Non supporta modelli locali');

    // Accesso completo spento di default
    await expect(page.getByTestId('full-access-checkbox')).not.toBeChecked();

    // Anteprima diff + Applica + Ripristina su OpenCode
    await page.getByTestId('preview-setup-opencode').click();
    await expect(page.getByTestId('harness-diff-panel')).toBeVisible();
    await page.getByTestId('apply-harness-diff-btn').click();
    await expect(page.getByTestId('harness-diff-panel')).toHaveCount(0);

    // Apri terminale xterm.js su Claude Code
    await page.getByTestId('open-harness-claude-code').click();
    await expect(page.getByTestId('xterm-pane')).toBeVisible();
    await expect(page.locator('.xterm')).toBeVisible();
    await page.getByRole('button', { name: 'Cerca', exact: true }).click();
    await expect(page.getByTestId('xterm-search-bar')).toBeVisible();
    await page.getByTestId('xterm-search-bar').getByRole('button', { name: 'Chiudi' }).click();

    await assertNoSeriousA11yViolations(page, 'Harness');

    // --- SCHERMATA VELOCITÀ (BENCHMARK) ---
    await page.getByTestId('nav-bench').click();
    await expect(page.getByTestId('bench-view')).toBeVisible();
    await expect(page.getByTestId('bench-cross-model')).toBeVisible();
    await expect(page.getByTestId('bench-same-model')).toBeVisible();
    await page.getByTestId('run-bench-btn').click();
    await expect(page.getByTestId('bench-progress-bar')).toBeVisible();
    await expect(page.getByTestId('bench-progress-bar')).toHaveCount(0, { timeout: 10_000 });
    await assertNoSeriousA11yViolations(page, 'Velocità');

    // --- SCHERMATA CHAT RAPIDA ---
    await page.getByTestId('nav-chat').click();
    await expect(page.getByTestId('chat-view')).toBeVisible();
    await page.getByTestId('chat-input').fill('Verifica risposta locale');
    await page.getByTestId('chat-send-btn').click();
    await expect(page.getByTestId('chat-reasoning-block')).toBeVisible();
    await expect(page.getByTestId('chat-messages')).toContainText('Risposta rapida');
    // Comprimi ed espandi blocco ragionamento
    await page.getByTestId('chat-reasoning-block').getByRole('button').click();
    await expect(page.getByTestId('chat-reasoning-block')).toContainText('Espandi');
    await assertNoSeriousA11yViolations(page, 'Chat rapida');

    // --- SCHERMATA IMPOSTAZIONI ---
    await page.getByTestId('nav-settings').click();
    await expect(page.getByTestId('settings-view')).toBeVisible();
    await page.getByTestId('toggle-start-windows').click();
    await expect(page.getByTestId('toggle-start-windows')).toHaveAttribute('aria-checked', 'true');
    await page.getByLabel('Percorso nuova cartella modelli').fill('C:\\Users\\utente\\llm\\extra');
    await page.getByTestId('add-model-folder-btn').click();
    await expect(page.getByTestId('model-folders-list')).toContainText('C:\\Users\\utente\\llm\\extra');
    await assertNoSeriousA11yViolations(page, 'Impostazioni');

    // --- CTRL+K TAVOLOZZA COMANDI ---
    await page.keyboard.press('Control+k');
    const palette = page.getByTestId('command-palette');
    await expect(palette).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);

    // --- PRIMA APERTURA ---
    await page.getByTestId('mock-scenario-trigger').click();
    await page.getByTestId('scenario-first-open').click();
    await expect(page.getByTestId('first-run-banner')).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('1024x680: layout compatto pulito, "Dati simulati" sempre visibile, zero overflow orizzontale e Axe OK', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.setViewportSize({ width: 1024, height: 680 });
    await page.goto('/');

    await expect(page.getByTestId('active-model-title')).toBeVisible();
    await expect(page.getByTestId('chamber-webgl-canvas')).toBeVisible();
    await expect(page.getByTestId('blocked-models-dock')).toBeVisible();

    // Reviewer fix: badge "Dati simulati" visibile col testo anche sotto 1320px!
    const simTrigger = page.getByTestId('mock-scenario-trigger');
    await expect(simTrigger).toBeVisible();
    await expect(simTrigger).toContainText('Dati simulati');

    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    expect(overflow).toBe(false);
    await assertNoSeriousA11yViolations(page, 'Monitoraggio 1024x680');
    expect(consoleErrors).toEqual([]);
  });
});
