import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ headless: true, ...(process.platform === 'darwin' ? { executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' } : {}) });
try {
  const page = await browser.newPage();
  const names = [];
  for (const angle of [45, 135, 225, 315]) {
    for (const radius of [.5, 5, 20]) for (const symbol of ['before', 'above', 'none']) names.push(`${angle}-${radius}-${symbol}`);
    names.push(`angular-${angle}`);
  }
  const failures = [];
  for (const name of names) {
    const svg = readFileSync(`verification/m27-${name}.svg`, 'utf8');
    const result = await page.evaluate(async svg => {
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const element = doc.documentElement, group = element.querySelector('g'), items = [...group.children];
      const bounds = element.getAttribute('viewBox').split(/\s+/).map(Number);
      const width = Math.ceil(bounds[2] * 10), height = Math.ceil(bounds[3] * 10);
      async function mask(index) {
        items.forEach((item, current) => item.setAttribute('display', current === index ? 'inline' : 'none'));
        const text = new XMLSerializer().serializeToString(element);
        const image = new Image(); image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text); await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const context = canvas.getContext('2d'); context.drawImage(image, 0, 0, width, height);
        return context.getImageData(0, 0, width, height).data;
      }
      const line = await mask(0), label = await mask(items.length - 1);
      let overlap = 0, ink = 0;
      for (let index = 3; index < line.length; index += 4) {
        if (label[index] > 128) ink++;
        if (label[index] > 128 && line[index] > 128) overlap++;
      }
      return { overlap, ink };
    }, svg);
    assert.ok(result.ink > 0, `${name} label has no ink`);
    console.log(name, JSON.stringify(result));
    if (result.overlap > 0) failures.push({ name, ...result });
  }
  assert.deepEqual(failures, [], 'dimension arc intersects label ink');
  console.log('PASS 254dpi output separates dimension arc from label ink in every quadrant and symbol position');
} finally {
  await browser.close();
}
