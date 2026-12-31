import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { emitEvent, fakeCalls, installFakeCore, readyState } from './helpers/fakeTauri';

test.use({ viewport: { width: 1440, height: 900 } });

const session = {
  id: 't-1', harnessId: 'claude-code', modelId: null, cwd: 'D:\\Progetti\\Prova',
  startedAt: '2026-12-29T15:00:00Z', alive: true,
};
const failure = { code: 'io', message: 'accesso negato' };

async function expectNoSevereViolations(page: Page, label: string): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const results = await new AxeBuilder({ page }).exclude('.xterm').analyze();
  const severe = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(severe.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.html) })), label).toEqual([]);
}

test('Ctrl+B chiude e riapre la barra laterale', async ({ page }) => {
  await installFakeCore(page);
  await page.goto('/');
  const shell = page.locator('.app-shell');
  await expect(shell).toHaveAttribute('data-side', 'full');
  await page.keyboard.press('Control+b');
  await expect(shell).toHaveAttribute('data-side', 'mini');
  await page.keyboard.press('Control+b');
  await expect(shell).toHaveAttribute('data-side', 'full');
});

test('sotto 1180 la barra laterale parte chiusa', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await installFakeCore(page);
  await page.goto('/');
  await expect(page.locator('.app-shell')).toHaveAttribute('data-side', 'mini');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator('.app-shell')).toHaveAttribute('data-side', 'full');
});

test('Ctrl+I apre l’ispettore con 5 schede: agganciato da 1240, sovrapposto sotto', async ({ page }) => {
  await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
  await page.goto('/');
  const pane = page.getByTestId('inspector-pane');
  await expect(pane).toHaveCount(0);
  await page.keyboard.press('Control+i');
  await expect(pane).toBeVisible();
  await expect(pane.getByRole('tab')).toHaveText(['Richieste', 'Motore', 'Build', 'Modello', 'Log']);
  for (const name of ['Motore', 'Build', 'Modello', 'Log', 'Richieste']) {
    await pane.getByRole('tab', { name, exact: true }).click();
    await expect(pane.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
  }
  await expect(pane).not.toHaveClass(/float/);
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(pane).toHaveClass(/float/);
  await page.keyboard.press('Control+i');
  await expect(pane).toHaveCount(0);
});

test('la barra laterale elenca i preferiti e i terminali aperti', async ({ page }) => {
  await installFakeCore(page, { responses: { list_terminals: [session] } });
  await page.addInitScript(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke(c: string, a?: unknown): Promise<unknown> } };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      const res = await invoke(cmd, args);
      if (cmd !== 'list_models') return res;
      return (res as { manifest: { id: string } }[]).map((m) => (m.manifest.id === 'beta' ? { ...m, favorite: true } : m));
    };
  });
  await page.goto('/');
  const side = page.locator('.app-shell');
  await expect(side.getByRole('heading', { name: 'Preferiti' })).toBeVisible();
  await expect(side.getByRole('button', { name: /Beta 8B/ }).first()).toBeVisible();
  await expect(side.getByRole('heading', { name: 'Terminali aperti' })).toBeVisible();
  await side.getByRole('button', { name: /Claude Code.*Prova/ }).first().click();
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
});

test('ogni schermata con dati non letti mostra l’avviso di sezione con Riprova', async ({ page }) => {
  await installFakeCore(page, {
    errors: { list_models: failure, list_harnesses: failure, list_bench: failure, get_settings: failure },
  });
  await page.goto('/');
  const main = page.locator('.main');
  for (const view of ['monitor', 'library', 'harnesses', 'bench', 'settings']) {
    await page.getByTestId(`nav-${view}`).click();
    await expect(main.getByRole('button', { name: /Riprova|Ricarica/ }).first(), view).toBeVisible();
  }
  await page.getByTestId('nav-library').click();
  const before = (await fakeCalls(page, 'list_models')).length;
  await main.getByRole('button', { name: 'Riprova' }).first().click();
  await expect.poll(async () => (await fakeCalls(page, 'list_models')).length).toBeGreaterThan(before);
});

test('un errore di risposta resta nella chat con Riprova', async ({ page }) => {
  await installFakeCore(page, { responses: { get_run_state: readyState('alfa') } });
  await page.goto('/?view=chat');
  await page.getByTestId('chat-input').fill('ciao');
  await page.getByTestId('chat-send-btn').click();
  await expect.poll(async () => (await fakeCalls(page, 'chat_send')).length).toBe(1);
  const chatId = (await fakeCalls(page, 'chat_send'))[0].args.chatId as string;
  await emitEvent(page, 'chat://delta', { chatId, text: '', reasoning: false, done: true, error: 'il motore ha chiuso la connessione' });
  const alert = page.getByTestId('chat-messages').getByRole('alert');
  await expect(alert).toContainText('il motore ha chiuso la connessione');
  await alert.getByRole('button', { name: 'Riprova' }).click();
  await expect.poll(async () => (await fakeCalls(page, 'chat_send')).length).toBe(2);
});

test('nel browser, chiudere con un terminale attivo chiede "Uscire da Prefyre?"', async ({ page }) => {
  await page.goto('/?view=harnesses');
  await page.getByTestId('open-harness-claude-code').click();
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
  await page.locator('.caption').getByRole('button', { name: 'Chiudi' }).click();
  const sheet = page.getByRole('alertdialog', { name: 'Uscire da Prefyre?' });
  await expect(sheet).toBeVisible();
  await expectNoSevereViolations(page, 'conferma di uscita');
  await sheet.getByRole('button', { name: 'Annulla' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByTestId('xterm-pane')).toBeVisible();
});

test('le prove col testo precedente sono in secondo piano', async ({ page }) => {
  const run = (id: string, promptVersion: number | null) => ({
    id, modelId: 'alfa', at: `2026-12-2${id}T15:00:00Z`, engineVersion: 'b1', promptTokens: 512, outputTokens: 128,
    prefillTps: 900, decodeTps: 90, ttftMs: 300, peakTempC: null, peakVramBytes: null, derived: [], promptVersion,
  });
  await installFakeCore(page, { responses: { list_bench: [run('3', 2), run('1', null)] } });
  await page.goto('/?view=bench');
  const rows = page.locator('table tbody tr');
  await expect(rows).toHaveCount(2);
  const old = page.locator('table tbody tr.dim td').nth(3);
  const ink2 = await old.evaluate((el) => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--ink-2)';
    el.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  await expect(old).toHaveCSS('color', ink2);
  await expect(page.getByText('Le prove con un testo precedente non entrano nel confronto.')).toBeVisible();
});

for (const size of [
  { width: 1440, height: 900 },
  { width: 1024, height: 680 },
]) {
  for (const theme of ['banco-di-prova', 'acciaio-artico']) {
    test(`Axe ${size.width}x${size.height}, tema ${theme}: tutte le schermate e l’ispettore`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize(size);
      await installFakeCore(page, {
        responses: {
          get_run_state: readyState('alfa'),
          get_settings: {
            closeToTray: true, startWithWindows: false, motion: 'system', tempAlertC: 83,
            recentFolders: [], modelFolders: [], theme: { preset: theme, custom: null },
          },
        },
      });
      await page.goto('/');
      for (const view of ['monitor', 'library', 'harnesses', 'bench', 'chat', 'settings']) {
        await page.getByTestId(`nav-${view}`).click();
        await expectNoSevereViolations(page, `${view} ${theme}`);
      }
      await page.getByTestId('nav-monitor').click();
      await page.keyboard.press('Control+i');
      await expect(page.getByTestId('inspector-pane')).toBeVisible();
      await expectNoSevereViolations(page, `ispettore ${theme}`);
    });
  }
}
