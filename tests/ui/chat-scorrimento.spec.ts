import { expect, test, type Locator, type Page } from '@playwright/test';
import { emitEvent, fakeCalls, installFakeCore, readyState } from './helpers/fakeTauri';

const lines = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix} riga ${i + 1}`).join('\n') + '\n';

/** Distanza dal fondo, in pixel. */
const gap = (box: Locator) => box.evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));
const top = (box: Locator) => box.evaluate((el) => Math.round(el.scrollTop));

async function start(page: Page) {
  await installFakeCore(page, {
    responses: { get_run_state: readyState('alfa'), chat_send: null, chat_cancel: null },
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?view=chat');
  const thread = page.getByTestId('chat-messages');
  const thought = thread.locator('.reasoning-text');
  const jump = page.getByRole('button', { name: 'Vai in fondo' });
  let chatId = '';
  let sent = 0;
  const send = async (text = 'Domanda di prova') => {
    await page.getByTestId('chat-input').fill(text);
    await page.getByTestId('chat-send-btn').click();
    await expect.poll(async () => (await fakeCalls(page, 'chat_send')).length).toBe(++sent);
    chatId = (await fakeCalls(page, 'chat_send')).at(-1)!.args.chatId as string;
  };
  const delta = (text: string, reasoning = false, done = false) =>
    emitEvent(page, 'chat://delta', { chatId, text, reasoning, done, error: null });
  await send();
  return { thread, thought, jump, send, delta };
}

/** La posizione resta dov'è anche se arriva altro testo. */
async function stays(thread: Locator, delta: (t: string) => Promise<void>): Promise<void> {
  const before = await top(thread);
  await delta(lines('dopo', 40));
  await expect(thread).toContainText('dopo riga 40');
  expect(await top(thread)).toBe(before);
}

test('la conversazione segue la risposta che cresce', async ({ page }) => {
  const { thread, jump, delta } = await start(page);
  for (let i = 0; i < 3; i++) await delta(lines(`blocco ${i}`, 30));
  await expect(thread).toContainText('blocco 2 riga 30');
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
  expect(await top(thread)).toBeGreaterThan(0);
  await expect(jump).toHaveCount(0);
});

test('segue anche il ragionamento aperto, dentro il suo riquadro', async ({ page }) => {
  const { thread, thought, delta } = await start(page);
  await delta(lines('penso', 60), true);
  await delta(lines('ancora', 60), true);
  await expect(thought).toContainText('ancora riga 60');
  expect(await top(thought)).toBeGreaterThan(0);
  await expect.poll(() => gap(thought)).toBeLessThanOrEqual(1);
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
});

test('scorrendo in su si ferma; tornando in fondo riparte', async ({ page }) => {
  const { thread, jump, delta } = await start(page);
  await delta(lines('prima', 60));
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
  await thread.hover();
  await page.mouse.wheel(0, -300);
  await expect(jump).toBeVisible();
  await expect.poll(() => gap(thread)).toBeGreaterThan(100);
  await stays(thread, delta);
  await page.mouse.wheel(0, 100_000);
  await expect(jump).toHaveCount(0);
  await delta(lines('ripreso', 20));
  await expect(thread).toContainText('ripreso riga 20');
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
});

test('il pulsante «Vai in fondo» fa ripartire', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { thread, jump, delta } = await start(page);
  await delta(lines('prima', 60));
  await thread.hover();
  await page.mouse.wheel(0, -400);
  await jump.click();
  // movimento ridotto: in fondo subito
  expect(await gap(thread)).toBeLessThanOrEqual(1);
  await expect(jump).toHaveCount(0);
  await delta(lines('ripreso', 20));
  await expect(thread).toContainText('ripreso riga 20');
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
});

test('un clic nella conversazione la ferma', async ({ page }) => {
  const { thread, jump, delta } = await start(page);
  await delta(lines('prima', 60));
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
  await thread.click({ position: { x: 200, y: 100 } });
  await stays(thread, delta);
  await expect(jump).toBeVisible();
});

test('selezionando del testo si ferma e la selezione resta', async ({ page }) => {
  const { thread, delta } = await start(page);
  await delta(lines('prima', 60));
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
  // senza puntatore, come con «seleziona tutto» da tastiera
  await thread.locator('article.msg:not(.u) > div:not(.why)').last().evaluate((el) => {
    const range = document.createRange();
    range.setStart(el.firstChild!, 0);
    range.setEnd(el.firstChild!, 11);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
  await page.waitForTimeout(100);
  await stays(thread, delta);
  expect(await page.evaluate(() => getSelection()!.toString())).toBe('prima riga ');
});

test('un nuovo messaggio fa ripartire', async ({ page }) => {
  const { thread, send, delta } = await start(page);
  await delta(lines('prima', 60));
  await thread.hover();
  await page.mouse.wheel(0, -400);
  await delta('', false, true);
  await send('Seconda domanda');
  await delta(lines('seconda', 30));
  await expect(thread).toContainText('seconda riga 30');
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
});

test('riaprendo il ragionamento di una risposta vecchia la vista resta ferma', async ({ page }) => {
  const { thread, send, delta } = await start(page);
  await delta(lines('penso', 30), true);
  await delta(lines('prima', 30), false, true);
  await send('Seconda domanda');
  await delta(lines('rifletto', 30), true);
  await delta(lines('seconda', 30));
  await expect(thread).toContainText('seconda riga 30');
  const toggles = thread.getByRole('button', { name: /Ragionamento/ });
  // il ragionamento si richiude quando inizia il testo: si riapre quello recente, il vecchio resta chiuso
  await expect(thread.locator('.reasoning-text')).toHaveCount(0);
  await toggles.nth(1).click();
  await expect(thread.locator('.reasoning-text')).toHaveCount(1);
  await toggles.first().evaluate((el: HTMLElement) => el.scrollIntoView({ block: 'start' }));
  const before = await top(thread);
  await toggles.first().click();
  await expect(thread.locator('.reasoning-text')).toHaveCount(2);
  await delta(lines('dopo', 10));
  await expect(thread).toContainText('dopo riga 10');
  expect(await top(thread)).toBe(before);
});

test('chiudere il riquadro non interrompe; aprirlo porta in fondo', async ({ page }) => {
  const { thread, thought, jump, delta } = await start(page);
  await delta(lines('penso', 60), true);
  await delta(lines('risposta', 40));
  const toggle = thread.getByRole('button', { name: /Ragionamento/ });
  await expect(thought).toHaveCount(0); // richiuso da solo all'arrivo del testo
  await toggle.click();
  await expect(thought).toHaveCount(1);
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
  await toggle.evaluate((el: HTMLElement) => el.scrollIntoView());
  await expect(jump).toBeVisible();
  await jump.click();
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
  // seguendo: chiuso, il testo continua a essere seguito
  await toggle.dispatchEvent('pointerdown');
  await toggle.dispatchEvent('click');
  await expect(thought).toHaveCount(0);
  await delta(lines('altro', 20));
  await expect(thread).toContainText('altro riga 20');
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
  // fermi in alto: aprendo il riquadro si va in fondo
  await thread.hover();
  await page.mouse.wheel(0, -100_000);
  await expect.poll(() => top(thread)).toBe(0);
  await toggle.click();
  await expect.poll(() => gap(thread)).toBeLessThanOrEqual(1);
  await expect.poll(() => gap(thought)).toBeLessThanOrEqual(1);
  await expect(jump).toHaveCount(0);
});
