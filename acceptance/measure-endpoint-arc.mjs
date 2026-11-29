import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' } : {}) });
try {
  const context = await browser.newContext({ deviceScaleFactor: 254 / 96 });
  const page = await context.newPage();
  await page.goto(pathToFileURL(resolve('verification/m35-endpoint.svg')).href);
  const screenshot = await page.locator('svg').screenshot();
  const url = 'data:image/png;base64,' + screenshot.toString('base64');
  const samples = JSON.parse(readFileSync('verification/m35-endpoint-samples.json'));
  const result = await page.evaluate(async ({ url, samples }) => {
    const image = new Image(); image.src = url; await image.decode();
    const canvas = document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, image.width, image.height).data;
    const sample = point => {
      let darkest = 255;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) {
        darkest = Math.min(darkest, data[((Math.round(point.y) + y) * image.width + Math.round(point.x) + x) * 4]);
      }
      return darkest;
    };
    return Object.fromEntries(Object.entries(samples).map(([key, value]) => [key, sample(value)]));
  }, { url, samples });
  for (const key of ['first', 'middle', 'last']) assert.ok(result[key] < 128, `${key} missing ink: ${result[key]}`);
  assert.ok(result.fakeChord > 230, `excluded minor quadrant ink ${result.fakeChord}`);
  console.log('SVG 254dpi all major arc cardinal points present, excluded minor quadrant empty', result);
} finally {
  await browser.close();
}
