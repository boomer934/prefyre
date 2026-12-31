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
    const lane = page.getByTestId('toast-stack').getByRole('button', { name: 'Riprova' });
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

const toasts = (page: Page) => page.getByTestId('toast-stack').locator('.toast');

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

test('avviso con dettaglio lungo: titolo intero e testo tutto leggibile', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  await emitEvent(page, 'run://state', {
    state: 'failed',
    modelId: 'alfa',
    message: longDetail,
    exitCode: 1,
    logTail: [],
  });
  const toast = toasts(page);
  const title = toast.locator('strong');
  await expect(title).toHaveText('Avvio modello interrotto');
  expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().width > 100)).toBe(true);
  const detail = toast.locator('.sub');
  await expect(detail).toContainText('Fine del testo.');
  expect(await detail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  // sta sopra il contenuto e il suo pulsante si raggiunge da tastiera
  const close = toast.getByRole('button', { name: 'Chiudi notifica' });
  await close.focus();
  await expect(close).toBeFocused();
  await close.click({ trial: true });
  await page.screenshot({ path: 'test-results/revisione/2-dettagli.png' });
});

test('l’errore resta in pila, non scade mentre gli altri sì; l’avvio riuscito lo toglie', async ({ page }) => {
  await page.clock.install();
  await installFakeCore(page);
  await page.goto('/');
  const starting = { state: 'starting', modelId: 'alfa', phase: 'Avvio', progress: null, startedAt: '2026-12-29T15:00:00Z', pid: 1, port: 9101 };
  await emitEvent(page, 'run://state', { ...failedRun, modelId: 'alfa' });
  // un avviso arrivato dopo, che non è un errore: si vedono entrambi
  await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
  const titles = toasts(page).locator('strong');
  await expect(titles).toHaveText(['Temperatura GPU elevata (95 °C)', 'Avvio modello interrotto']);
  await page.clock.runFor(60_000);
  await expect(titles).toHaveText(['Avvio modello interrotto']);
  // il modello riparte e arriva a pronto: l'errore di prima sparisce
  await emitEvent(page, 'run://state', starting);
  await expect(titles.filter({ hasText: 'interrotto' })).toHaveCount(0);
  await emitEvent(page, 'run://state', readyState('alfa'));
  await expect(titles.filter({ hasText: 'interrotto' })).toHaveCount(0);
});

test('l’errore di un’azione sparisce quando l’azione riesce', async ({ page }) => {
  await installFakeCore(page, { deferred: ['set_favorite'] });
  await page.goto('/?view=library');
  const star = page.getByTestId('library-detail-pane').getByRole('button', { name: /preferiti/i });
  await star.click();
  await rejectCall(page, 'set_favorite', { code: 'io', message: 'disco pieno' });
  await expect(toasts(page)).toHaveCount(1);
  // la stessa azione, riuscita, toglie il suo errore senza doverlo chiudere
  await star.click();
  await resolveCall(page, 'set_favorite', null);
  await expect(toasts(page)).toHaveCount(0);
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
  await page.getByRole('button', { name: 'Nuova sessione' }).click();
  await page.getByRole('button', { name: 'Cartelle recenti' }).click();
  const menu = page.getByRole('menu', { name: 'Cartelle recenti' });
  await expect(menu.getByRole('menuitem')).toHaveCount(8);
  await menu.getByRole('menuitem').nth(7).click();
  await expect(page.locator('#cwd')).toHaveValue(folders[7]);
  await page.getByRole('navigation', { name: 'Schede terminale' }).getByRole('button', { name: /^Claude Code ·/ }).click();
  for (const sel of ['.tw', '.main']) {
    expect(await page.locator(sel).first().evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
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
  await close('Claude Code');
  await expect(page.locator('.tabs .tab.on button[aria-current]')).toBeFocused();
  await close('OpenCode');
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
    await page.getByRole('button', { name: /^Avvia/ }).first().click();
    await expect.poll(async () => (await fakeCalls(page, 'start_model')).length).toBe(1);
    if (older) await emitEvent(page, 'run://state', failedRun);
    await rejectCall(page, 'start_model', { code: 'io', message: 'motore assente' });
    const toast = toasts(page);
    await toast.filter({ hasText: 'motore assente' }).or(toast.filter({ hasText: 'Motore assente' })).getByRole('button', { name: 'Riprova' }).click();
    await expect.poll(async () => (await fakeCalls(page, 'start_model')).length).toBe(2);
    if (older) await expect(toast.locator('strong')).toHaveText(['Avvio modello interrotto']);
    else await expect(toast).toHaveCount(0);
    expect(crashes).toEqual([]);
  });
}

test('ogni avviso in pila scade per conto suo, l’errore solo se lo si chiude', async ({ page }) => {
  await page.clock.install();
  await installFakeCore(page);
  await page.goto('/');
  await emitEvent(page, 'run://state', failedRun);
  await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
  const toast = toasts(page);
  await expect(toast).toHaveCount(2);
  await page.clock.runFor(2_000);
  await expect(toast).toHaveCount(2);
  await page.clock.runFor(10_000);
  await expect(toast.locator('strong')).toHaveText(['Avvio modello interrotto']);
  await toast.getByRole('button', { name: 'Chiudi notifica' }).click();
  await expect(toast).toHaveCount(0);
});

test('chiudere l’avviso di errore non chiude il dialogo sotto', async ({ page }) => {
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
  await toasts(page).getByRole('button', { name: 'Chiudi notifica' }).click();
  await expect(toasts(page)).toHaveCount(0);
  await expect(modal).toBeVisible();
});

test('con la coda piena non si perde mai un errore: cade l’avviso meno importante', async ({ page }) => {
  await page.clock.install();
  await installFakeCore(page);
  await page.goto('/');
  const toast = toasts(page);
  for (let i = 1; i <= 3; i++) await emitEvent(page, 'run://state', { ...failedRun, message: `guasto ${i}` });
  await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
  await page.clock.runFor(31_000);
  await emitEvent(page, 'telemetry://tick', tick({ gpu: { ...hotGpu, tempC: 96 } }));
  await page.getByRole('button', { name: 'Altri 2' }).click();
  await expect(toast).toHaveCount(4);
  await expect(toast.filter({ hasText: '96 °C' })).toHaveCount(1);
  await expect(toast.filter({ hasText: '95 °C' })).toHaveCount(0);
  // oltre quattro errori: restano tutti, se ne va l'avviso
  for (let i = 4; i <= 5; i++) await emitEvent(page, 'run://state', { ...failedRun, message: `guasto ${i}` });
  await expect(toast).toHaveCount(5);
  await expect(toast.filter({ hasText: 'guasto 1' })).toHaveCount(1);
  await expect(toast.filter({ hasText: '°C' })).toHaveCount(0);
});

test('un titolo molto lungo resta dentro l’avviso e i pulsanti si premono', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  await emitEvent(page, 'run://state', failedRun);
  const toast = toasts(page);
  await toast.locator('strong').evaluate((el) => (el.textContent = 'Titolo lunghissimo '.repeat(12)));
  expect(await toast.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
  await toast.getByRole('button', { name: 'Chiudi notifica' }).click({ trial: true });
});

const failure = { code: 'io', message: 'non risponde' };

/** L’avviso di quell’errore c’è; dopo `retry` riuscito non c’è più. */
async function goneAfter(page: Page, title: string, retry: () => Promise<void>): Promise<void> {
  const toast = toasts(page).locator('strong', { hasText: title });
  await expect(toast).toHaveCount(1);
  await retry();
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

  await page.getByTestId('chat-stop-btn').click();
  await rejectCall(page, 'chat_cancel', failure);
  await goneAfter(page, 'Interruzione della generazione non riuscita', async () => {
    await send();
    await resolveCall(page, 'chat_send', null);
    await page.getByTestId('chat-stop-btn').click();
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
  const browse = page.getByRole('button', { name: 'Sfoglia', exact: true });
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
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox').fill('Acciaio artico');
  await page.keyboard.press('Enter');
  await goneAfter(page, 'Salvataggio delle impostazioni non riuscito', async () => {
    await toasts(page).getByRole('button', { name: 'Ricarica impostazioni' }).click();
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

test('un avviso arrivato dopo non accorcia la vita di quello precedente', async ({ page }) => {
  await page.clock.install();
  await installFakeCore(page);
  await page.goto('/');
  const starting = { state: 'starting', modelId: 'alfa', phase: 'Avvio', progress: null, startedAt: '2026-12-29T15:00:00Z', pid: 1, port: 9101 };
  const titles = toasts(page).locator('strong');
  await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
  await expect(titles).toHaveText(['Temperatura GPU elevata (95 °C)']);
  await page.clock.runFor(1_000);
  await emitEvent(page, 'run://state', starting);
  await emitEvent(page, 'run://state', readyState('alfa'));
  await expect(titles).toHaveText(['Modello pronto all’uso', 'Temperatura GPU elevata (95 °C)']);
  // il secondo dura 4,2 s, il primo 5,2 s dal proprio arrivo
  await page.clock.runFor(3_700);
  await expect(titles).toHaveCount(2);
  await page.clock.runFor(1_000);
  await expect(titles).toHaveCount(0);
});

/** Pulsanti, campi e testo del log della schermata che un avviso copre (o ''). */
const covered = (page: Page) =>
  page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.toast, .toast-more')].map((el) => el.getBoundingClientRect());
    return [...document.querySelectorAll<HTMLElement>('.app-shell :is(button, input, textarea, select, .log)')]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        // si guarda la parte davvero visibile: ciò che è scorso fuori non conta
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        if (!r.width || !el.contains(document.elementFromPoint(x, y)) && !document.elementFromPoint(x, y)?.closest('.toast, .toast-more'))
          return false;
        return boxes.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top);
      })
      .map((el) => el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 40) ?? el.tagName)
      .join(' | ');
  });

const box = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!;

test.describe('a 1024x680', () => {
  test.use({ viewport: { width: 1024, height: 680 } });

  const logTail = ['llama_model_load: errore', 'bind: porta 9101 occupata', 'uscita con codice 1'];
  const fail = (message: string) => ({ ...failedRun, message, logTail });

  test('un avviso normale non muove l’app e non copre comandi', async ({ page }) => {
    await installFakeCore(page);
    await page.goto('/');
    await expect(page.getByTestId('monitor-view')).toBeVisible();
    const before = [await box(page, '.main'), await box(page, '.side'), await box(page, '.lower')];
    await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
    await expect(toasts(page)).toHaveCount(1);
    expect(await box(page, '.main')).toEqual(before[0]);
    expect(await box(page, '.side')).toEqual(before[1]);
    expect((await box(page, '.lower')).height).toBe(before[2].height);
    expect(await covered(page)).toBe('');
  });

  test('gli errori riservano spazio solo nella parte centrale, due al massimo, e il log si legge', async ({ page }) => {
    await installFakeCore(page);
    await page.goto('/');
    for (let i = 1; i <= 3; i++) await emitEvent(page, 'run://state', fail(`guasto ${i}`));
    await expect(toasts(page)).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Altri 1' })).toBeVisible();
    await expect.poll(() => covered(page)).toBe('');
    expect((await box(page, '.side')).height).toBe(680);
    // la parte centrale finisce sopra gli errori
    const main = await page.locator('.main').evaluate((el) => el.getBoundingClientRect().bottom - parseFloat(getComputedStyle(el).paddingBottom));
    expect(main).toBeLessThanOrEqual((await box(page, '.toast')).y);
    const log = page.locator('.main .log').first();
    await log.scrollIntoViewIfNeeded();
    const logBox = (await log.boundingBox())!;
    expect(logBox.height).toBeGreaterThanOrEqual(60);
    expect(logBox.y + logBox.height).toBeLessThanOrEqual(main + 1);
    await expect(log).toContainText('porta 9101 occupata');
    await page.screenshot({ path: 'test-results/revisione/7-errori-1024.png' });
    await page.getByRole('button', { name: 'Altri 1' }).click();
    await expect(toasts(page)).toHaveCount(3);
  });

  test('in Chat il campo di scrittura non è mai coperto', async ({ page }) => {
    await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
    await page.goto('/?view=chat');
    const input = page.getByTestId('chat-input');
    await expect(input).toBeEnabled();
    const clear = async () => {
      const comp = await box(page, '.comp form');
      for (const t of await toasts(page).all()) {
        const r = (await t.boundingBox())!;
        expect(r.y + r.height <= comp.y || r.y >= comp.y + comp.height, JSON.stringify({ t: r, comp })).toBe(true);
      }
    };
    const before = await box(page, '.comp form');
    await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
    await expect(toasts(page)).toHaveCount(1);
    expect(await box(page, '.comp form')).toEqual(before);
    await expect.poll(async () => (await box(page, '.toast')).y).toBeLessThan(before.y);
    await page.waitForTimeout(600);
    await clear();
    await emitEvent(page, 'run://state', failedRun);
    await expect(toasts(page)).toHaveCount(2);
    await page.waitForTimeout(600);
    await clear();
    // l’avvio fallito spegne il campo: si controlla che in quel punto ci sia lui, non un avviso
    expect(await input.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return el === document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    })).toBe(true);
  });
});
