// Verifies that key pages don't push the document wider than the viewport.
import { chromium } from 'playwright-core';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const base = process.env.OAH_URL || 'http://127.0.0.1:4317';
const browser = await chromium.launch({ executablePath: edge, headless: true });
const pages = ['/', '/tasks', '/roles'];
let overflow = false;
for (const width of [1440, 1180, 1024, 768, 390]) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  for (const route of pages) {
    await page.goto(base + route, { waitUntil: 'networkidle' });
    await page.waitForTimeout(850);
    const sizes = await page.evaluate(() => ({
      viewport: window.innerWidth,
      doc: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    const bad = sizes.doc > sizes.viewport + 1 || sizes.body > sizes.viewport + 1;
    if (bad) overflow = true;
    console.log(`${bad ? 'OVERFLOW' : 'ok'} ${width}px ${route}: doc=${sizes.doc} body=${sizes.body}`);
  }
  await page.close();
}
await browser.close();
process.exitCode = overflow ? 1 : 0;
