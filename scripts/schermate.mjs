#!/usr/bin/env node
// Rifà le immagini di docs/immagini con i dati simulati. Serve `ffmpeg` nel PATH.
// Uso: npm run build && node scripts/schermate.mjs
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const URL = 'http://127.0.0.1:4173';
const OUT = 'docs/immagini';
const misura = { width: 1600, height: 1000 };
mkdirSync(OUT, { recursive: true });

const server = spawn('npx vite preview --host 127.0.0.1 --port 4173 --strictPort', { shell: true });
const video = mkdtempSync(join(tmpdir(), 'prefyre-video-'));
try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(URL).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const browser = await chromium.launch({
    channel: 'msedge',
    args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle'],
  });

  const page = await browser.newPage({ viewport: misura });
  await page.goto(URL);
  const attesa = (ms = 2500) => page.waitForTimeout(ms);
  const scatta = (nome) => page.screenshot({ path: join(OUT, `${nome}.png`) });
  await attesa(4000);
  await scatta('monitoraggio');
  await page.getByTestId('nav-library').click();
  await attesa();
  await scatta('libreria');
  await page.getByTestId('nav-harnesses').click();
  await page.getByRole('button', { name: 'Apri terminale' }).first().click();
  await attesa();
  await scatta('harness');
  await page.getByTestId('nav-monitor').click();
  await page.getByTestId('rail-theme-swatch').click();
  await attesa();
  await scatta('temi');

  const contesto = await browser.newContext({ viewport: misura, recordVideo: { dir: video, size: misura } });
  const giro = await contesto.newPage();
  await giro.goto(URL);
  await giro.waitForTimeout(1500);
  await giro.getByTestId('mock-scenario-trigger').click();
  await giro.getByTestId('scenario-loading-to-decode').click();
  await giro.waitForTimeout(9000);
  await giro.getByTestId('nav-library').click();
  await giro.waitForTimeout(2000);
  await giro.getByTestId('nav-harnesses').click();
  await giro.waitForTimeout(2000);
  const registrato = giro.video();
  await contesto.close();
  const grezzo = await registrato.path();
  await browser.close();

  execFileSync('ffmpeg', [
    '-loglevel', 'error', '-y', '-ss', '1', '-i', grezzo,
    '-vf', 'fps=5,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none',
    '-map_metadata', '-1', '-fflags', '+bitexact', join(OUT, 'flusso.gif'),
  ]);
} finally {
  // con `shell: true` il server è un nipote: si chiude tutto l'albero
  if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(server.pid), '/t', '/f']);
  else server.kill();
  rmSync(video, { recursive: true, force: true });
}
