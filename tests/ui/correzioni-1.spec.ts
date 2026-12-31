import { expect, test } from '@playwright/test';
import { emitEvent, inference, installFakeCore, readyState, tick } from './helpers/fakeTauri';

test.use({ viewport: { width: 1440, height: 900 } });

// Con un foglio aperto i comandi dell'app sono coperti; restano vivi solo trascinamento e barra del titolo (CORREZIONI-2, punto 7)
async function expectTopBarCoveredByScrim(page: import('@playwright/test').Page): Promise<void> {
  const result = await page.evaluate(() => {
    const hitOn = (sel: string) => {
      const btn = document.querySelector<HTMLElement>(sel);
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { self: Boolean(hit && btn.contains(hit)), cls: hit?.className?.toString() ?? '' };
    };
    return { commands: hitOn('.tb [aria-label^="Comandi rapidi"]'), close: hitOn('.caption [aria-label="Chiudi"]') };
  });

  expect(result.commands?.self, 'Comandi rapidi non deve stare sopra lo scrim').toBe(false);
  expect(result.commands?.cls).toMatch(/scrim|drag-strip/);
  expect(result.close?.self, 'Chiudi della finestra resta cliccabile').toBe(true);
}

test('Punto 2: top bar sotto lo scrim dei dialoghi, corsia avvisi sopra e cliccabile', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');

  await page.getByTestId('nav-settings').click();
  await page.getByRole('button', { name: 'Personalizza' }).click();
  await expect(page.getByTestId('theme-picker-modal')).toBeVisible();
  await expectTopBarCoveredByScrim(page);

  await emitEvent(page, 'run://state', {
    state: 'failed',
    modelId: 'alfa',
    message: 'Porta occupata',
    exitCode: 1,
    logTail: [],
  });

  const toast = page.getByTestId('toast-stack').locator('.toast');
  await expect(toast).toBeVisible();

  const closeBtn = toast.getByRole('button', { name: 'Chiudi notifica' });
  const hitIsToast = await closeBtn.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(hit && (hit === el || el.contains(hit)));
  });
  expect(hitIsToast).toBe(true);

  await closeBtn.click();
  await expect(toast).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('theme-picker-modal')).toHaveCount(0);
});

test('Punto 2: tavolozza comandi con conferma aperta e passaggio inverso', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/?view=library');

  // Conferma aperta -> top bar coperta dallo scrim, Ctrl+K non apre la tavolozza sopra
  await page.getByRole('button', { name: 'Altre azioni' }).click();
  await page.getByTestId('remove-profile-btn').click();
  const confirmModal = page.getByTestId('confirm-modal');
  await expect(confirmModal).toBeVisible();
  await expectTopBarCoveredByScrim(page);

  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('command-palette')).toHaveCount(0);
  await expect(confirmModal).toBeVisible();
  const focusInsideConfirm = await confirmModal.evaluate((el) => el.contains(document.activeElement));
  expect(focusInsideConfirm).toBe(true);

  await page.keyboard.press('Escape');
  await expect(confirmModal).toHaveCount(0);

  // Caso inverso: modifica non salvata -> Ctrl+K -> Vai a Chat rapida -> ConfirmModal prende il focus
  const input = page.getByTestId('library-detail-pane').locator('input:not([disabled])').first();
  await input.fill('12345');

  await page.keyboard.press('Control+k');
  const palette = page.getByTestId('command-palette');
  await expect(palette).toBeVisible();
  await palette.getByText('Vai a Chat rapida').click();

  await expect(palette).toHaveCount(0);
  await expect(confirmModal).toBeVisible();
  const focusInsideConfirmAfterNav = await confirmModal.evaluate((el) => el.contains(document.activeElement));
  expect(focusInsideConfirmAfterNav).toBe(true);

  await page.keyboard.press('Escape');
  await expect(confirmModal).toHaveCount(0);
  await expect(page.getByTestId('library-view')).toBeVisible();
  await expect(input).toHaveValue('12345');
});

test('Punto 11: testi corretti durante il caricamento (progress reale e null)', async ({ page }) => {
  await page.goto('/?scenario=starting');
  await expect(page.getByTestId('run-state-pill')).toContainText('Caricamento');
  await expect(page.getByTestId('hero-primary-value')).toContainText('%');
  const metrics = page.getByRole('region', { name: 'Metriche di inferenza dal vivo' });
  // nessuna metrica dal vivo finché il modello non è pronto
  await expect(metrics).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Velocità decode');

  await page.goto('/?scenario=starting-indeterminate');
  await expect(page.getByTestId('active-model-title')).toHaveText('Avvio in corso');
  await expect(page.getByTestId('hero-primary-value')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Il motore non dice a che punto è');
  await expect(metrics).toHaveCount(0);
});

test('Punto 11: transizione da caricamento a motore pronto senza metriche esposte', async ({ page }) => {
  await installFakeCore(page, {
    responses: {
      get_run_state: {
        state: 'starting',
        modelId: 'alfa',
        startedAt: '2026-12-29T15:00:00Z',
        phase: 'Allocazione strati GPU',
        progress: 0.35,
      },
    },
  });
  await page.goto('/');

  const metrics = page.getByRole('region', { name: 'Metriche di inferenza dal vivo' });
  await expect(page.getByTestId('hero-primary-value')).toContainText('35');
  await expect(metrics).toHaveCount(0);
  await expect(page.locator('main')).not.toContainText('Non disponibile da questo motore');

  await emitEvent(page, 'run://state', readyState('alfa'));
  await emitEvent(page, 'telemetry://tick', tick({ inference: inference() }));

  await expect(metrics).toContainText('Non disponibile da questo motore');
});
