/**
 * Recording-export benchmark runner — bundles bench-driver.ts with esbuild,
 * runs it in real Chromium (Playwright), prints one JSON row per encode.
 * Usage: node scripts/phases/bench.mjs
 */
import { chromium } from '@playwright/test';
import esbuild from 'esbuild';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

const bundle = await esbuild.build({
  entryPoints: [path.join(here, 'bench-driver.ts')],
  bundle: true,
  format: 'iife',
  globalName: 'Bench',
  platform: 'browser',
  target: 'chrome120',
  write: false,
  alias: { '@': path.join(root, 'src') },
  define: { 'process.env': '{}' },
  logLevel: 'warning',
});
const code = bundle.outputFiles[0].text;

const server = http.createServer((_q, res) => {
  res.writeHead(200, { 'Content-Type': 'text/javascript' });
  res.end(code);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('pageerror:', e.message));
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.setContent(`<script src="http://127.0.0.1:${port}/bundle.js"></script>`);
  const rows = await page.evaluate(async () => {
    return window.Bench.runBench();
  });
  for (const row of rows) console.log(JSON.stringify(row));
} finally {
  await browser.close();
  server.close();
}
