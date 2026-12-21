// Quick local screenshot helper used while polishing the interface.
// Usage: node scripts/screenshot.mjs [url] [outfile] [width] [height] [fullPage]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const url = process.argv[2] || 'http://127.0.0.1:4317/';
const out = process.argv[3] || 'screenshots/dashboard.png';
const width = Number(process.argv[4] || 1440);
const height = Number(process.argv[5] || 1000);
const fullPage = process.argv[6] === 'full';
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const browser = await chromium.launch({ executablePath: edge, headless: true });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (error) => errors.push(String(error)));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
fs.mkdirSync(path.dirname(out), { recursive: true });
await page.screenshot({ path: out, fullPage });
console.log(`saved ${out} (${width}x${height})${fullPage ? ' full' : ''}`);
if (errors.length) console.log('BROWSER ERRORS:\n' + errors.join('\n'));
await browser.close();
