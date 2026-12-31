import { expect, test, type Page } from '@playwright/test';
import { emitEvent, installFakeCore, tick } from './helpers/fakeTauri';

const hotGpu = { name: 'GPU', utilPct: 50, vramUsedBytes: 1, vramTotalBytes: 2, tempC: 91, powerW: 100 };

/** Comandi del foglio (visibili) che l'avviso galleggiante copre. */
function coveredInSheet(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const toast = document.querySelector('.toasts-float .toast')!.getBoundingClientRect();
    const hit: string[] = [];
    for (const el of document.querySelectorAll('[aria-modal="true"] :is(button, input, select, textarea, a[href])')) {
      const rect = el.getBoundingClientRect();
      const { left, right } = rect;
      let { top, bottom } = rect;
      const body = el.closest('.body')?.getBoundingClientRect();
      if (body) [top, bottom] = [Math.max(top, body.top), Math.min(bottom, body.bottom)];
      if (right > left && bottom > top && left < toast.right && right > toast.left && top < toast.bottom && bottom > toast.top)
        hit.push(el.getAttribute('aria-label') ?? el.textContent!.trim());
    }
    return hit;
  });
}

for (const [width, height] of [
  [1280, 800],
  [1024, 680],
] as const) {
  test(`foglio Temi a ${width}x${height}: un avviso normale non ne copre i comandi`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await installFakeCore(page);
    await page.goto('/');
    await page.keyboard.press('Control+k');
    await page.getByRole('combobox').fill('temi');
    await page.keyboard.press('Enter');
    const sheet = page.getByTestId('theme-picker-modal');
    await expect(sheet).toBeVisible();
    await emitEvent(page, 'telemetry://tick', tick({ gpu: hotGpu }));
    await expect(page.locator('.toasts-float .toast')).toHaveCount(1);
    await expect.poll(() => coveredInSheet(page)).toEqual([]);
    // resta libero anche dopo i successivi ricalcoli
    await page.waitForTimeout(500);
    expect(await coveredInSheet(page)).toEqual([]);
    await page.screenshot({ path: `test-results/ritocchi/temi-${width}.png` });
    await sheet.getByRole('button', { name: 'Usa personalizzato' }).click({ trial: true });
    await sheet.getByRole('button', { name: 'Fine' }).click();
    await expect(sheet).toHaveCount(0);
  });
}

test('Esc sulla tavolozza non riporta il fuoco sui comandi della finestra', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  const palette = page.getByTestId('command-palette');
  const inCaption = () => page.evaluate(() => !!document.activeElement?.closest('.caption'));
  const openAndClose = async () => {
    await page.keyboard.press('Control+k');
    await expect(palette).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
  };

  // da un normale pulsante dell'app il ripristino continua a funzionare
  const appButton = page.locator('.side button').first();
  await appButton.focus();
  await openAndClose();
  await expect(appButton).toBeFocused();

  await page.locator('.caption').getByRole('button', { name: 'Riduci a icona' }).click();
  await openAndClose();
  await expect(appButton).toBeFocused();
  expect(await inCaption()).toBe(false);
});
