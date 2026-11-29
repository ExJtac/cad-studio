import { launchBrowser } from './browser-launch.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const browser = await launchBrowser();
try {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    window.showSaveFilePicker = async () => ({ createWritable: async () => ({
      write: async value => { window.testSaved = value; }, close: async () => {}, abort: async () => {},
    }) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(process.env.CAD_BASE_URL || 'http://127.0.0.1:5179/');
  await page.locator('#file-input').setInputFiles({ name: 'series.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m29-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  const command = async value => { await page.locator('#command-input').fill(value); await page.locator('#command-input').press('Enter'); };
  const coordinate = async value => { await page.locator('#coordinate-input').fill(value); await page.locator('#coordinate-input').press('Enter'); };
  await command('dimcontinue base second 8,10 properties inherit');
  await page.getByTestId('dimension-series-anchor').waitFor();
  await coordinate('@4,-12');
  await page.getByTestId('dimension-series-undo').click();
  await page.getByText(/Dimension row undone/).waitFor();
  await page.getByTestId('dimension-series-finish').click();
  await page.getByText('Dimension series finished.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  let drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  let rows = drawing.entities.filter(e => e.kind === 'dimension' && e.id !== 'base');
  assert.equal(rows.length, 1); assert.deepEqual(rows[0].start, { x: 3, y: 4 }); assert.deepEqual(rows[0].end, { x: 8, y: 10 });
  assert.equal(rows[0].angle, 0); assert.equal(rows[0].layerId, 'source');
  await command('dimbaseline base first 3 8,10 properties inherit side positive');
  await page.getByTestId('dimension-series-spacing').fill('4');
  await page.getByTestId('dimension-series-properties').selectOption('current');
  await page.getByTestId('dimension-text-height').fill('2');
  await command('dimbaseline base first 3 properties inherit properties current');
  await page.getByText(/^Use dimbaseline ID/).waitFor();
  await page.getByTestId('dimension-series-anchor').waitFor();
  await coordinate('12,-2');
  await page.getByTestId('dimension-series-finish').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  rows = drawing.entities.filter(e => e.kind === 'dimension' && e.id !== 'base');
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1].start, { x: 0, y: 0 }); assert.deepEqual(rows[2].start, { x: 0, y: 0 });
  assert.equal(rows[1].placement.y, 11); assert.equal(rows[2].placement.y, 15);
  assert.equal(rows[1].layerId, 'source'); assert.equal(rows[1].textHeight, 1);
  assert.equal(rows[2].layerId, '0'); assert.equal(rows[2].textHeight, 2);
  console.log('PASS command, relative continued Coordinates, local undo, baseline spacing, native save');
  await page.locator('#file-input').setInputFiles({ name: 'series.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m29-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('continued');
  await page.getByTestId('dimension-series-endpoint').selectOption('second');
  const path = page.getByTestId('entity-base').locator('.geometry polyline').first();
  await page.waitForFunction(() => {
    const element = document.querySelector('[data-testid="entity-base"] .geometry polyline');
    if (!element) return false;
    const a = element.points.getItem(0), b = element.points.getItem(1);
    const point = new DOMPoint(a.x * .75 + b.x * .25, a.y * .75 + b.y * .25).matrixTransform(element.getScreenCTM());
    return Boolean(document.elementFromPoint(point.x, point.y)?.closest('[data-testid="entity-base"]'));
  });
  const point = await path.evaluate(element => { const a = element.points.getItem(0), b = element.points.getItem(1); return new DOMPoint(a.x * .75 + b.x * .25, a.y * .75 + b.y * .25).matrixTransform(element.getScreenCTM()); });
  await page.mouse.click(point.x, point.y);
  await page.getByTestId('dimension-series-anchor').waitFor();
  await page.getByTestId('grid-snap').uncheck();
  await page.getByTestId('object-snap').uncheck();
  const axes = await path.evaluate(element => {
    const a = element.points.getItem(0), b = element.points.getItem(1), ctm = element.getScreenCTM();
    return [new DOMPoint(a.x, a.y).matrixTransform(ctm), new DOMPoint(b.x, b.y).matrixTransform(ctm)];
  });
  const scale = (axes[1].x - axes[0].x) / 3;
  for (const [x, y] of [[4, 5], [5, 6]]) await page.mouse.click(axes[0].x + x * scale, axes[0].y + (8 - y) * scale);
  await page.getByTestId('dimension-series-finish').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  rows = drawing.entities.filter(e => e.kind === 'dimension' && e.id !== 'base');
  assert.equal(rows.length, 2); assert.deepEqual(rows[0].start, { x: 3, y: 4 });
  for (const [index, expected] of [[0, { x: 4, y: 5 }], [1, { x: 5, y: 6 }]]) {
    assert.ok(Math.abs(rows[index].end.x - expected.x) <= 2 / scale);
    assert.ok(Math.abs(rows[index].end.y - expected.y) <= 2 / scale);
  }
  console.log('PASS actual dimension source and two repeated target clicks, second-endpoint selection');
  await command('dimcontinue base second 8,10 properties inherit');
  await page.getByTestId('dimension-series-anchor').waitFor();
  await page.locator('#undo').click();
  assert.equal(await page.getByTestId('dimension-series-anchor').count(), 0);
  assert.equal(await page.getByTestId('dimension-series-reselect').isDisabled(), true);
  await command('dimcontinue base second 8,10 properties inherit');
  await page.getByTestId('dimension-series-anchor').waitFor();
  await page.getByTestId('dimension-series-finish').click();
  console.log('PASS global Undo invalidates draft and source can be reselected');
  await context.close();
} finally { await browser.close(); }
