import { expect, test, type Page } from '@playwright/test';
import { emitEvent, fakeCalls, installFakeCore, pendingCount, readyState, rejectCall, resolveCall, tick } from './helpers/fakeTauri';

/** Avvisi, dialoghi e terminali, a 1280x800. */
test.use({ viewport: { width: 1280, height: 800 } });

const external = { pid: 4321, engine: 'llamacpp', port: 8080, servedModel: 'alfa', matchedModelId: null };

for (const [name, cmd, heading] of [
  ['aggancio', 'attach_external', 'Aggancio del motore non riuscito'],
  ['chiusura', 'stop_external', 'Chiusura del motore non riuscita'],
] as const) {
  test(`dialogo motore esterno: se ${name} fallisce l’errore e Riprova si raggiungono`, async ({ page }) => {
    await installFakeCore(page, {
      responses: { list_external_engines: [external] },
      errors: { [cmd]: { code: 'io', message: 'accesso negato' } },
    });
    await page.goto('/');
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill('motori esterni');
    await page.keyboard.press('Enter');
    const modal = page.getByTestId('external-engine-modal');
    await expect(modal).toBeVisible();
    if (cmd === 'attach_external') {
      await modal.getByTestId('attach-external-btn').click();
    } else {
      await modal.getByTestId('request-stop-external-btn').click();
      await modal.getByTestId('confirm-stop-external-btn').click();
    }
    const banner = modal.getByTestId('global-error-banner');
    await expect(banner.locator('strong')).toHaveText(heading);
    await expect(banner).toContainText('Accesso negato');
    await expect(page.getByTestId('global-error-banner')).toHaveCount(1);
    await page.screenshot({ path: `test-results/revisione/1-${name}.png` });

    // la corsia degli avvisi sta sopra lo sfondo: il suo pulsante è cliccabile
    const lane = page.getByTestId('toast-lane').getByRole('button', { name: 'Riprova' });
    await lane.click({ trial: true });

    // da tastiera: Tab resta nel dialogo e arriva a Riprova
    const retry = banner.getByRole('button', { name: 'Riprova' });
    for (let i = 0; i < 12 && !(await retry.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press('Tab');
      expect(await modal.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await expect(retry).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await fakeCalls(page, cmd)).length).toBe(2);

    // e con il mouse
    await banner.getByRole('button', { name: 'Riprova' }).click();
    await expect.poll(async () => (await fakeCalls(page, cmd)).length).toBe(3);
  });
}

const hotGpu = {
  name: 'GPU',
  utilPct: 50,
  tempC: 95,
  powerW: 100,
  vramUsedBytes: 4_000_000_000,
  vramTotalBytes: 8_000_000_000,
  throttle: null,
  vramParts: null,
  pcieRxBytesPerSec: null,
  pcieTxBytesPerSec: null,
};
const longDetail = 'Il processo ha chiuso la porta prima di rispondere. '.repeat(6) + 'Fine del testo.';

test('avviso con dettaglio lungo: titolo intero e testo leggibile da tastiera', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  await emitEvent(page, 'run://state', {
    state: 'failed',
    modelId: 'alfa',
    message: longDetail,
    exitCode: 1,
    logTail: [],
  });
  const toast = page.locator('.toast-item');
  const title = toast.locator('strong');
  await expect(title).toHaveText('Avvio modello interrotto');
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().width > 100)).toBe(true);
  const stage = page.locator('.stage');
  const before = (await stage.boundingBox())!;
  const button = toast.getByRole('button', { name: 'Dettagli' });
  await button.focus();
  await page.keyboard.press('Enter');
  const pop = page.getByTestId('toast-details');
  await expect(pop).toContainText('Fine del testo.');
  expect(await pop.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  // sta sopra il contenuto e non sposta nulla
  expect(await stage.boundingBox()).toEqual(before);
  const box = (await pop.boundingBox())!;
  const onTop = await pop.evaluate(
    (el, p) => el.contains(document.elementFromPoint(p.x, p.y)),
    { x: box.x + box.width / 2, y: box.y + box.height - 4 },
  );
  expect(onTop).toBe(true);
  await page.screenshot({ path: 'test-results/revisione/2-dettagli.png' });
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('l’errore resta davanti agli altri avvisi, non scade e +N li apre; l’avvio riuscito lo toglie', async ({ page }) => {
  await page.clock.install();
  await installFakeCore(page);
  await page.goto('/');
  const fail = { state: 'failed', modelId: 'alfa', message: 'Porta occupata', exitCode: 1, logTail: [] };
  const starting = { state: 'starting', modelId: 'alfa', phase: 'Avvio', progress: null, startedAt: '2026-12-29T15:00:00Z', pid: 1, port: 9101 };
  await emitEvent(page, 'run://state', fail);
  // un avviso arrivato dopo, che non è un errore
  await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
  const toast = page.locator('.toast-item');
  await expect(toast.locator('strong')).toHaveText('Avvio modello interrotto');

  const more = toast.getByRole('button', { name: 'Altri 1 avvisi' });
  await more.focus();
  await page.keyboard.press('Enter');
  const others = page.getByTestId('toast-others');
  await expect(others).toContainText('Temperatura GPU elevata');
  await page.keyboard.press('Escape');
  await expect(others).toHaveCount(0);
  await expect(more).toBeFocused();

  await page.clock.runFor(60_000);
  await expect(toast.locator('strong')).toHaveText('Avvio modello interrotto');
  // il modello riparte e arriva a pronto: l'errore di prima sparisce
  await emitEvent(page, 'run://state', starting);
  await expect(page.locator('.toast-item strong', { hasText: 'Avvio modello interrotto' })).toHaveCount(0);
  await emitEvent(page, 'run://state', readyState('alfa'));
  await expect(toast.locator('strong', { hasText: 'interrotto' })).toHaveCount(0);
});

test('l’errore di un’azione sparisce quando l’azione riesce', async ({ page }) => {
  await installFakeCore(page, { deferred: ['set_favorite'] });
  await page.goto('/');
  const star = page.getByTestId('startable-models-list').getByRole('button', { name: /preferit/i }).first();
  await star.click();
  await rejectCall(page, 'set_favorite', { code: 'io', message: 'disco pieno' });
  const toast = page.locator('.toast-item');
  await expect(toast).toHaveCount(1);
  await toast.getByRole('button', { name: 'Chiudi notifica' }).click();
  // il banner resta: la stessa azione, riuscita, toglie anche quello
  const banner = page.getByTestId('global-error-banner');
  await expect(banner).toBeVisible();
  await star.click();
  await resolveCall(page, 'set_favorite', null);
  await expect(banner).toHaveCount(0);
});

const session = {
  id: 't-1',
  harnessId: 'claude-code',
  modelId: null,
  cwd: 'D:\\Progetti\\Prova',
  startedAt: '2026-12-29T15:00:00Z',
  alive: true,
};

const folders = Array.from({ length: 8 }, (_, i) => `D:\\Progetti\\Cliente con un nome lungo\\cartella-numero-${i + 1}`);

test('con un terminale aperto le cartelle recenti oltre la terza si scelgono, senza barra orizzontale', async ({ page }) => {
  await installFakeCore(page, {
    responses: {
      list_terminals: [session],
      get_settings: {
        closeToTray: true,
        startWithWindows: false,
        motion: 'system',
        tempAlertC: 83,
        recentFolders: folders,
        modelFolders: [],
        theme: { preset: 'banco-di-prova', custom: null },
      },
    },
  });
  await page.goto('/?view=harnesses');
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
  const more = page.getByTestId('recent-more');
  await expect(more.locator('option:not([disabled])')).toHaveCount(5);
  await more.focus();
  await more.selectOption(folders[7]);
  await expect(page.locator('#harness-cwd-input')).toHaveValue(folders[7]);
  for (const sel of ['.recent-folders', '.stage']) {
    expect(await page.locator(sel).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  expect((await page.getByTestId('xterm-pane').boundingBox())!.height).toBeGreaterThanOrEqual(420);
  await page.screenshot({ path: 'test-results/revisione/6-cartelle.png' });
});

test('chiuso un terminale il focus va alla scheda rimasta, poi al primo «Apri»', async ({ page }) => {
  await installFakeCore(page, {
    responses: { list_terminals: [session, { ...session, id: 't-2', harnessId: 'opencode' }] },
  });
  await page.goto('/?view=harnesses');
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
  const close = async (name: string) => {
    await page.getByRole('button', { name: `Chiudi terminale ${name}` }).click();
    await page.getByTestId('confirm-modal').getByRole('button', { name: 'Chiudi terminale' }).click();
  };
  await close('claude-code');
  await expect(page.locator('.term-tab.active .term-tab-btn')).toBeFocused();
  await close('opencode');
  await expect(page.getByTestId('open-harness-claude-code')).toBeFocused();
});

const failedRun = { state: 'failed', modelId: 'beta', message: 'Porta occupata', exitCode: 1, logTail: [] };

for (const older of [false, true]) {
  test(`Riprova chiude solo il suo avviso (${older ? 'con un altro errore dietro' : 'unico errore'})`, async ({ page }) => {
    const crashes: string[] = [];
    page.on('pageerror', (e) => crashes.push(e.message));
    page.on('console', (m) => m.type() === 'error' && crashes.push(m.text()));
    await installFakeCore(page, { deferred: ['start_model'] });
    await page.goto('/');
    if (older) await emitEvent(page, 'run://state', failedRun);
    await page.getByTestId('startable-models-list').getByRole('button', { name: 'Avvia' }).first().click();
    await expect.poll(async () => (await fakeCalls(page, 'start_model')).length).toBe(1);
    await rejectCall(page, 'start_model', { code: 'io', message: 'motore assente' });
    const toast = page.locator('.toast-item');
    await toast.getByRole('button', { name: 'Riprova' }).click();
    await expect.poll(async () => (await fakeCalls(page, 'start_model')).length).toBe(2);
    if (older) await expect(toast.locator('strong')).toHaveText('Avvio modello interrotto');
    else await expect(toast).toHaveCount(0);
    expect(crashes).toEqual([]);
  });
}

test('un avviso nascosto dietro un errore non scade prima di essere visto', async ({ page }) => {
  await page.clock.install();
  await installFakeCore(page);
  await page.goto('/');
  await emitEvent(page, 'run://state', failedRun);
  await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
  await page.clock.runFor(60_000);
  const toast = page.locator('.toast-item');
  await toast.getByRole('button', { name: 'Chiudi notifica' }).click();
  await expect(toast.locator('strong')).toContainText('Temperatura GPU elevata');
  await page.clock.runFor(2_000);
  await expect(toast).toHaveCount(1);
  await page.clock.runFor(10_000);
  await expect(toast).toHaveCount(0);
});

test('Esc nei Dettagli chiude solo i Dettagli, non il dialogo sotto', async ({ page }) => {
  await installFakeCore(page, {
    responses: { list_external_engines: [external] },
    errors: { attach_external: { code: 'io', message: 'porta chiusa' } },
  });
  await page.goto('/');
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('motori esterni');
  await page.keyboard.press('Enter');
  const modal = page.getByTestId('external-engine-modal');
  await modal.getByTestId('attach-external-btn').click();
  await page.locator('.toast-item').getByRole('button', { name: 'Dettagli' }).click();
  await expect(page.getByTestId('toast-details')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('toast-details')).toHaveCount(0);
  await expect(modal).toBeVisible();
});

test('con la coda piena non si perde mai un errore: cade l’avviso meno importante', async ({ page }) => {
  await page.clock.install();
  await installFakeCore(page);
  await page.goto('/');
  const toast = page.locator('.toast-item');
  for (let i = 1; i <= 3; i++) await emitEvent(page, 'run://state', { ...failedRun, message: `guasto ${i}` });
  await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
  await page.clock.runFor(31_000);
  await emitEvent(page, 'telemetry://tick', tick({ gpu: { ...hotGpu, tempC: 96 } }));
  await toast.getByRole('button', { name: 'Altri 3 avvisi' }).click();
  const others = page.getByTestId('toast-others');
  await expect(others).toContainText('96 °C');
  await expect(others).not.toContainText('95 °C');
  // oltre quattro errori: restano tutti, se ne va l'avviso
  for (let i = 4; i <= 5; i++) await emitEvent(page, 'run://state', { ...failedRun, message: `guasto ${i}` });
  await expect(toast.getByRole('button', { name: 'Altri 4 avvisi' })).toBeVisible();
  await expect(others.locator('li')).toHaveCount(4);
  await expect(others).toContainText('guasto 1');
  await expect(others).not.toContainText('°C');
});

test('un titolo molto lungo finisce con i puntini e i pulsanti restano dentro', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  await emitEvent(page, 'run://state', failedRun);
  const toast = page.locator('.toast-item');
  const title = toast.locator('strong');
  await title.evaluate((el) => (el.textContent = 'Titolo lunghissimo '.repeat(12)));
  const state = await title.evaluate((el) => ({
    ellipsis: getComputedStyle(el).textOverflow,
    cut: el.scrollWidth > el.clientWidth,
    inside: el.getBoundingClientRect().right <= el.parentElement!.getBoundingClientRect().right + 1,
  }));
  expect(state).toEqual({ ellipsis: 'ellipsis', cut: true, inside: true });
  await toast.getByRole('button', { name: 'Chiudi notifica' }).click({ trial: true });
});

const failure = { code: 'io', message: 'non risponde' };

/** L’avviso e il banner di quell’errore ci sono; dopo `retry` riuscito non ci sono più. */
async function goneAfter(page: Page, title: string, retry: () => Promise<void>): Promise<void> {
  const banner = page.getByTestId('global-error-banner');
  const toast = page.locator('.toast-item strong', { hasText: title });
  await expect(banner.locator('strong')).toHaveText(title);
  await expect(toast).toHaveCount(1);
  await retry();
  await expect(banner).toHaveCount(0);
  await expect(toast).toHaveCount(0);
}

test('chat: l’errore di invio e quello di interruzione spariscono quando poi riescono', async ({ page }) => {
  await installFakeCore(page, {
    responses: { get_run_state: readyState('alfa') },
    deferred: ['chat_send', 'chat_cancel'],
  });
  await page.goto('/?view=chat');
  const input = page.getByTestId('chat-input');
  const send = async () => {
    await input.fill('ciao');
    await page.getByTestId('chat-send-btn').click();
  };
  await send();
  await rejectCall(page, 'chat_send', failure);
  await goneAfter(page, 'Invio del messaggio non riuscito', async () => {
    await send();
    await resolveCall(page, 'chat_send', null);
  });

  await page.getByTestId('chat-stop-composer-btn').click();
  await rejectCall(page, 'chat_cancel', failure);
  await goneAfter(page, 'Interruzione della generazione non riuscita', async () => {
    await send();
    await resolveCall(page, 'chat_send', null);
    await page.getByTestId('chat-stop-composer-btn').click();
    await resolveCall(page, 'chat_cancel', null);
  });
});

test('terminale: l’errore di invio sparisce al primo invio riuscito', async ({ page }) => {
  await installFakeCore(page, { responses: { list_terminals: [session] }, deferred: ['terminal_write'] });
  await page.goto('/?view=harnesses');
  await page.getByTestId('xterm-pane').click();
  await page.keyboard.press('a');
  await rejectCall(page, 'terminal_write', failure);
  await goneAfter(page, 'Invio al terminale non riuscito', async () => {
    await page.getByTestId('xterm-pane').click();
    await page.keyboard.press('b');
    await resolveCall(page, 'terminal_write', null);
  });
});

test('cartella: l’errore del selettore sparisce quando il selettore si apre', async ({ page }) => {
  await installFakeCore(page, { deferred: ['pick_folder'] });
  await page.goto('/?view=harnesses');
  const browse = page.getByRole('button', { name: 'Sfoglia cartella' });
  await browse.click();
  await rejectCall(page, 'pick_folder', failure);
  await goneAfter(page, 'Scelta della cartella non riuscita', async () => {
    await browse.click();
    await resolveCall(page, 'pick_folder', 'D:\\Progetti\\Prova');
  });
});

test('impostazioni non caricate: l’errore sparisce quando il caricamento riesce', async ({ page }) => {
  await installFakeCore(page, { deferred: ['get_settings'] });
  await page.goto('/');
  await expect.poll(() => pendingCount(page, 'get_settings')).toBe(1);
  await rejectCall(page, 'get_settings', failure);
  await page.getByTestId('rail-theme-swatch').click();
  await page.getByTestId('theme-preset-acciaio-artico').click();
  await goneAfter(page, 'Salvataggio delle impostazioni non riuscito', async () => {
    await page.getByTestId('global-error-banner').getByRole('button', { name: 'Ricarica impostazioni' }).click();
    await resolveCall(page, 'get_settings', {
      closeToTray: true,
      startWithWindows: false,
      motion: 'system',
      tempAlertC: 83,
      recentFolders: [],
      modelFolders: [],
      theme: { preset: 'banco-di-prova', custom: null },
    });
  });
});

test('un avviso coperto da un altro normale non scade senza essere stato visto', async ({ page }) => {
  await page.clock.install();
  await installFakeCore(page);
  await page.goto('/');
  const starting = { state: 'starting', modelId: 'alfa', phase: 'Avvio', progress: null, startedAt: '2026-12-29T15:00:00Z', pid: 1, port: 9101 };
  const title = page.locator('.toast-item strong');
  await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
  await expect(title).toContainText('Temperatura GPU');
  await page.clock.runFor(1_000);
  await emitEvent(page, 'run://state', starting);
  await emitEvent(page, 'run://state', readyState('alfa'));
  await expect(title).toHaveText('Modello pronto all’uso');
  await page.clock.runFor(3_700);
  await expect(title).toContainText('Temperatura GPU');
  // il primo dura 5,2 s: 4,7 s dopo essere tornato davanti c’è ancora, poi scade
  await page.clock.runFor(4_700);
  await expect(title).toContainText('Temperatura GPU');
  await page.clock.runFor(1_000);
  await expect(title).toHaveCount(0);
});
