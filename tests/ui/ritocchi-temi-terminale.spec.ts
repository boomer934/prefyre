import { expect, test } from '@playwright/test';

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1024, height: 680 },
];

test('Temi: l’anello di selezione e quello del fuoco restano interi in ogni posizione', async ({ page }) => {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.goto('/?view=monitor');
    await page.keyboard.press('Control+k');
    await page.keyboard.type('tem');
    await page.keyboard.press('Enter');
    const sheet = page.getByTestId('theme-picker-modal');
    await expect(sheet).toBeVisible();
    // il foglio entra con una scala: si misura a transizione finita
    await sheet.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
    const buttons = sheet.locator('.themes button');
    await expect(buttons).toHaveCount(8);
    await buttons.first().focus();
    for (let i = 0; i < 8; i++) {
      if (i > 0) await page.keyboard.press('Tab');
      await expect(buttons.nth(i)).toBeFocused();
      const cut = await buttons.nth(i).evaluate((el) => {
        const body = el.closest('.body')!.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const ring = 4;
        return Math.max(
          body.top - (r.top - ring),
          body.left - (r.left - ring),
          r.right + ring - body.right,
          r.top + el.querySelector('i')!.offsetHeight + ring - body.bottom,
        );
      });
      expect(cut, `tema ${i} a ${size.width}x${size.height}`).toBeLessThanOrEqual(0.5);
    }
  }
});

test('Harness: il terminale arriva in fondo e non taglia righe, anche dopo il ridimensionamento', async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await page.goto('/?view=harnesses');
  await page.getByRole('button', { name: 'Apri terminale' }).click();
  const pane = page.getByTestId('xterm-pane');
  await expect(pane).toBeVisible();

  for (const size of [SIZES[0]!, SIZES[1]!, SIZES[0]!]) {
    await page.setViewportSize(size);
    await expect(async () => {
      const gaps = await pane.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const host = el.querySelector('.xterm-host')!;
        const screen = el.querySelector('.xterm-screen')!.getBoundingClientRect();
        const row = el.querySelector('.xterm-rows > div')!.getBoundingClientRect().height;
        const limit = host.getBoundingClientRect().bottom - parseFloat(getComputedStyle(host).paddingBottom);
        return {
          bottom: innerHeight - r.bottom,
          side: innerWidth - r.right,
          spare: (limit - screen.bottom) / row,
        };
      });
      expect(gaps.bottom).toBeCloseTo(gaps.side, 0);
      // nessuna riga oltre il riquadro, e nessuna riga intera sprecata
      expect(gaps.spare).toBeGreaterThanOrEqual(-0.05);
      expect(gaps.spare).toBeLessThan(1);
    }).toPass();
  }
});
