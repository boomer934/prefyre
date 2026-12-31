import { expect, test, type Page } from '@playwright/test';
import {
  fakeCalls,
  installFakeCore,
  pendingCount,
  readyState,
  rejectCall,
  resolveCall,
} from './helpers/fakeTauri';

const GONE = 'D:\\Progetti\\Cancellata';
const NEW = 'D:\\Progetti\\Nuova';
const missing = { code: 'not-found', message: `La cartella non esiste: ${GONE}`, detail: null };
const settings = {
  closeToTray: false,
  startWithWindows: false,
  motion: 'system',
  tempAlertC: 83,
  recentFolders: [GONE],
  modelFolders: [],
  theme: { preset: 'banco-di-prova', custom: null },
};
const session = (harnessId: string) => ({
  id: 't-1',
  harnessId,
  modelId: null,
  cwd: NEW,
  startedAt: '2026-12-29T15:00:00Z',
  alive: true,
});

const harnesses = ['claude-code', 'opencode', 'deepseek-harness', 'antigravity', 'hermes'].map((id) => ({
  id,
  name: id,
  installed: true,
  version: '1.0.0',
  exePath: `${id}.cmd`,
  mode: 'embedded',
  localModels: 'supported',
  link: 'session',
  configuredForModelId: null,
  note: null,
}));

async function open(page: Page, url = '/?view=harnesses'): Promise<void> {
  await installFakeCore(page, {
    responses: { get_settings: settings, list_harnesses: harnesses },
    deferred: ['open_harness', 'pick_folder'],
  });
  await page.goto(url);
}

/** Il primo avvio fallisce per la cartella; si sceglie quella nuova e l'avvio riparte da solo. */
async function chooseAndContinue(page: Page, harnessId: string): Promise<void> {
  await expect.poll(() => pendingCount(page, 'open_harness')).toBe(1);
  await rejectCall(page, 'open_harness', missing);
  await expect.poll(() => pendingCount(page, 'pick_folder')).toBe(1);
  await expect(page.getByText('La cartella non esiste più')).toBeVisible();
  await resolveCall(page, 'pick_folder', NEW);
  await expect.poll(() => pendingCount(page, 'open_harness')).toBe(1);
  await resolveCall(page, 'open_harness', session(harnessId));
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
  const calls = await fakeCalls(page, 'open_harness');
  expect(calls.at(-1)!.args).toMatchObject({ harnessId, cwd: NEW });
  await expect(page.getByRole('alert')).toHaveCount(0);
}

for (const h of harnesses) {
  test(`cartella sparita: ${h.id} chiede la cartella e continua`, async ({ page }) => {
    await open(page);
    await page.getByTestId(`harness-card-${h.id}`).click();
    await page.getByTestId(`open-harness-${h.id}`).click();
    await chooseAndContinue(page, h.id);
  });
}

test('cartella sparita dal Monitoraggio', async ({ page }) => {
  const model = { id: 'alfa', name: 'Alfa 4B', endpoint: { anthropic: true, port: 9101 }, settings: {} };
  await installFakeCore(page, {
    responses: {
      get_settings: settings,
      list_harnesses: harnesses,
      get_run_state: readyState('alfa'),
      list_models: [
        { manifest: { ...model, engine: 'llamacpp', capabilities: {}, tags: [] }, issues: [], startable: true },
      ],
    },
    deferred: ['open_harness', 'pick_folder'],
  });
  await page.goto('/');
  // dal Monitoraggio "Apri in" avvia subito l'harness con il modello acceso
  await page.getByRole('button', { name: 'Apri in Claude Code' }).click();
  await chooseAndContinue(page, 'claude-code');
});

test('cartella sparita da Ctrl+K', async ({ page }) => {
  await open(page, '/');
  await page.keyboard.press('Control+k');
  await page.keyboard.type('claude-code');
  await page.keyboard.press('Enter');
  // la tavolozza avvia direttamente l'harness scelto
  await chooseAndContinue(page, 'claude-code');
});

test('annullando la scelta non resta un errore', async ({ page }) => {
  await open(page);
  await page.getByTestId('harness-card-opencode').click();
  await page.getByTestId('open-harness-opencode').click();
  await expect.poll(() => pendingCount(page, 'open_harness')).toBe(1);
  await rejectCall(page, 'open_harness', missing);
  await expect.poll(() => pendingCount(page, 'pick_folder')).toBe(1);
  await resolveCall(page, 'pick_folder', null);
  await expect(page.getByText('La cartella non esiste più')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('installato e che')).toHaveCount(0);
  expect((await fakeCalls(page, 'open_harness')).length).toBe(1);
});

test('una lettura lenta non cambia la cartella appena scelta o scritta', async ({ page }) => {
  const both = { ...settings, recentFolders: ['D:\\Uno', 'D:\\Due'] };
  await installFakeCore(page, { responses: { list_harnesses: harnesses }, deferred: ['get_settings'] });
  await page.goto('/?view=harnesses');
  const input = page.getByLabel('Cartella di lavoro');
  // le letture dell'avvio: vale l'ultima
  await expect.poll(() => pendingCount(page, 'get_settings')).toBe(2);
  await resolveCall(page, 'get_settings', both, 1);
  await resolveCall(page, 'get_settings', both, 0);
  await expect(input).toHaveValue('D:\\Uno');
  for (const edit of [
    async () => {
      await page.getByRole('button', { name: 'Cartelle recenti' }).click();
      await page.getByRole('menuitemradio', { name: 'D:\\Due' }).or(page.getByRole('menuitem', { name: 'D:\\Due' })).click();
    },
    () => input.fill(''),
  ]) {
    await page.getByTestId('nav-monitor').click();
    await page.getByTestId('nav-harnesses').click();
    await expect.poll(() => pendingCount(page, 'get_settings')).toBe(1);
    await edit();
    const chosen = await input.inputValue();
    // nel frattempo la cartella scelta non è più fra le proposte
    await resolveCall(page, 'get_settings', { ...settings, recentFolders: ['D:\\Tre'] });
    await page.getByRole('button', { name: 'Cartelle recenti' }).click();
    await expect(page.getByRole('menu')).toContainText('D:\\Tre');
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue(chosen);
  }
});
