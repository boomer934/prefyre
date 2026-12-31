import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function assertNoSeriousA11yViolations(page: Page, contextLabel: string): Promise<void> {
  // i colori si misurano a ingressi finiti, non a metà dissolvenza
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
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
    test.setTimeout(120_000); // un solo percorso lungo, con sei passate di Axe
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

    // Una prova mai fatta si dice a parole nel dettaglio; l'unico problema vero (RAM di Brezza) si segnala
    await page.getByTestId('nav-library').click();
    const list = page.getByRole('region', { name: 'Elenco modelli' });
    await expect(list.getByText('Rischio memoria')).toHaveCount(1);
    await list.getByRole('button', { name: /^Cometa/ }).click();
    await expect(page.getByTestId('library-detail-pane')).toContainText('Nessuna prova');
    await list.getByRole('button', { name: /^Brezza 128K/ }).click();
    await expect(page.getByTestId('library-detail-pane')).toContainText('16 GB');

    // Fix #6b: le anteprime dei temi mostrano il gradiente reale (non vuote)
    await page.getByTestId('nav-settings').click();
    await page.getByRole('button', { name: 'Personalizza' }).click();
    const swatchBg = await page
      .getByTestId('theme-preset-acciaio-artico')
      .locator('i')
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(swatchBg).toContain('linear-gradient');
    await page.keyboard.press('Escape');
    await page.getByTestId('nav-monitor').click();

    // Fix #7: grafico linea velocità in basso con scala adattata e tooltip al passaggio del mouse
    const chart = page.getByTestId('speed-history-chart');
    await expect(chart).toBeVisible();
    const chartBox = await chart.boundingBox();
    expect(chartBox).not.toBeNull();
    await page.mouse.move(chartBox!.x + chartBox!.width * 0.5, chartBox!.y + chartBox!.height * 0.5);
    await expect(page.getByTestId('speed-chart-tooltip')).toBeVisible();
    await expect(page.getByTestId('speed-chart-tooltip')).toContainText('tok/s');

    // Axe a11y su Monitoraggio (decode) + vista Motore Basalt (slot, cache, record, mappa esperti)
    await expect(page.getByRole('region', { name: 'Metriche di inferenza dal vivo' })).toContainText('media durante la lettura');
    await expect(page.getByTestId('gpu-throttle-status')).toContainText('Nessun rallentamento');
    await page.keyboard.press('Control+i');
    await page.getByTestId('dock-tab-engine').click();
    await expect(page.getByTestId('expert-map-section')).toBeVisible();
    await expect(page.getByTestId('engine-slots-section')).toBeVisible();
    await expect(page.getByTestId('engine-conv-cache')).toBeVisible();
    await expect(page.getByTestId('engine-records-section')).toBeVisible();
    await assertNoSeriousA11yViolations(page, 'Monitoraggio + Motore');
    await page.keyboard.press('Control+i');

    // Fix #2: terminologia Prefill corretta ("Lettura del prompt" e "token letti", zero "Compressione")
    await page.getByTestId('mock-scenario-trigger').click();
    await page.getByTestId('scenario-prefill').click();
    await expect(page.getByTestId('run-state-pill')).toContainText('Lettura del prompt');
    const prefillText = await page.locator('main').innerText();
    expect(prefillText).toContain('token letti');
    expect(prefillText).not.toContain('Compressione');
    expect(prefillText).not.toContain('token compressi');

    // Fix #4: "Annulla caricamento" non si ripete (comando principale + capsula)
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
    // la capsula in alto tiene il modello acceso visibile in ogni schermata
    await expect(page.locator('#b-now')).toContainText('Aurora 32B Turbo');

    // Modelli nuovi trovati da configurare (DiscoveredModel)
    await expect(page.getByTestId('discovered-models-section')).toBeVisible();
    await page.getByTestId('configure-discovered-btn').first().click();
    await expect(page.getByTestId('discovered-config-form')).toBeVisible();
    await page.getByTestId('save-discovered-btn').click();

    // Conferma rimozione profilo (chiarisce che i I file dei pesi restano sul disco!)
    await page.getByRole('button', { name: 'Altre azioni' }).click();
    await page.getByTestId('remove-profile-btn').click();
    const confirmModal = page.getByTestId('confirm-modal');
    await expect(confirmModal).toBeVisible();
    await expect(confirmModal).toContainText('I file dei pesi restano sul disco');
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
    await expect(page.locator('#b-now')).toContainText('Motore esterno');
    const detach = page.getByRole('button', { name: 'Scollega', exact: true });
    await expect(detach).toBeVisible();
    // Scollega senza chiudere il processo esterno
    await detach.click();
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
    await expect(page.locator('[data-testid^="harness-card-"]')).toHaveCount(5);
    await page.getByTestId('harness-card-antigravity').click();
    await expect(page.getByTestId('harnesses-view')).toContainText('Modalità finestra');
    await expect(page.getByTestId('harnesses-view')).toContainText('non supporta modelli locali');
    await page.getByTestId('harness-card-claude-code').click();

    // Accesso completo spento di default
    await expect(page.getByTestId('full-access-checkbox')).not.toBeChecked();

    // Anteprima diff + Applica + Ripristina su OpenCode
    await page.getByTestId('harness-card-opencode').click();
    await page.getByTestId('preview-setup-opencode').click();
    await expect(page.getByTestId('harness-diff-panel')).toBeVisible();
    await page.getByTestId('apply-harness-diff-btn').click();
    await expect(page.getByTestId('harness-diff-panel')).toHaveCount(0);

    // Apri terminale xterm.js su Claude Code
    await page.getByTestId('harness-card-claude-code').click();
    await page.getByTestId('open-harness-claude-code').click();
    await expect(page.getByTestId('xterm-pane')).toBeVisible();
    await expect(page.locator('.xterm')).toBeVisible();
    await page.getByRole('button', { name: /^Cerca nel terminale/ }).click();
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
    const why = page.getByTestId('chat-reasoning-block').getByRole('button');
    await expect(why).toHaveAttribute('aria-expanded', 'false'); // richiuso all'arrivo del testo
    await why.click();
    await expect(why).toHaveAttribute('aria-expanded', 'true');
    await why.click();
    await expect(why).toHaveAttribute('aria-expanded', 'false');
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

    await expect(page.getByTestId('hero-primary-value')).toBeVisible();
    await expect(page.getByTestId('chamber-webgl-canvas')).toBeVisible();
    // i profili bloccati restano raggiungibili dalla scelta del modello
    await page.locator('#b-now').click();
    await expect(page.getByTestId('model-switcher-popover')).toContainText('18 profili con blocchi');
    await page.keyboard.press('Escape');

    // sotto 1180 px la barra laterale parte ridotta: "Dati simulati" resta visibile con il suo nome
    const simTrigger = page.getByTestId('mock-scenario-trigger');
    await expect(simTrigger).toBeVisible();
    await expect(simTrigger).toHaveAccessibleName(/Dati simulati/);

    const overflow = await page.evaluate(() => {
      return document.documentElement.scrollWidth > document.documentElement.clientWidth;
    });
    expect(overflow).toBe(false);
    await assertNoSeriousA11yViolations(page, 'Monitoraggio 1024x680');
    expect(consoleErrors).toEqual([]);
  });
});
