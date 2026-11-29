import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' } : {}) });
try {
  const page = await browser.newPage();
  const svg = readFileSync('verification/m28-jog-inside.svg', 'utf8');
  const result = await page.evaluate(async text => {
    const element = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    const items = [...element.querySelector('g').children];
    const box = element.getAttribute('viewBox').split(/\s+/).map(Number);
    async function mask(label) {
      items.forEach((item, index) => item.setAttribute('display', (index === items.length - 1) === label ? 'inline' : 'none'));
      const image = new Image(); image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(element)); await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = Math.ceil(box[2] * 10); canvas.height = Math.ceil(box[3] * 10);
      const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    }
    const geometry = await mask(false), label = await mask(true);
    let overlap = 0, ink = 0;
    for (let i = 3; i < label.length; i += 4) { if (label[i] > 128) ink++; if (label[i] > 128 && geometry[i] > 128) overlap++; }
    return { ink, overlap, itemCount: items.length };
  }, svg);
  assert.ok(result.ink > 0 && result.itemCount >= 4, JSON.stringify(result));
  assert.equal(result.overlap, 0, JSON.stringify(result));
  console.log('PASS inside label ink clears all leader, arrow and source extension geometry at 254dpi', result);
} finally { await browser.close(); }
