import { launchBrowser } from './browser-launch.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
  await page.locator('#file-input').setInputFiles({ name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m23-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  await page.getByTestId('entity-arc').waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('arc-length');
  await page.getByTestId('arc-length-partial').check();
  await page.getByTestId('arc-length-symbol').selectOption('above');
  await page.getByTestId('dimension-text-height').fill('1');
  const box = await page.getByTestId('entity-arc').locator('.geometry').boundingBox();
  assert.ok(box);
  await page.mouse.click(box.x + box.width * .7071, box.y + box.height * .2929);
  const coordinate = async value => {
    await page.locator('#coordinate-input').fill(value);
    await page.locator('#coordinate-input').press('Enter');
  };
  for (const angle of [67.5, 22.5]) {
    const radians = angle * Math.PI / 180;
    await coordinate(`${30 + 5 * Math.cos(radians)},${5 * Math.sin(radians)}`);
  }
  assert.equal(await page.getByTestId('arc-length-partial-marker').count(), 2);
  await coordinate('40,0');
  await page.getByText('Arc length dimension created.', { exact: true }).waitFor();
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('dimarc lens 5,12 1 2 symbol none partial 0.2 0.8');
  await page.getByText('Arc length dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(drawing.version, 15);
  const dimensions = drawing.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'arc-length');
  assert.equal(dimensions.length, 2);
  assert.equal(dimensions[0].source.kind, 'arc');
  assert.ok(Math.abs(dimensions[0].span.start - .25) < 1e-10);
  assert.ok(Math.abs(dimensions[0].span.end - .75) < 1e-10);
  assert.equal(dimensions[0].symbol, 'above');
  assert.equal(dimensions[1].source.kind, 'polyline-arc');
  assert.equal(dimensions[1].symbol, 'none');
  assert.deepEqual(dimensions[1].span, { start: .2, end: .8 });
  await page.locator('#file-input').setInputFiles({ name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m23-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  await page.getByTestId('entity-arc').waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('arc-length');
  await page.getByTestId('arc-length-partial').check();
  const at = async fraction => page.getByTestId('entity-arc').locator('.geometry').evaluate((path, fraction) => {
    const point = path.getPointAtLength(path.getTotalLength() * fraction);
    return new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM());
  }, fraction);
  for (const fraction of [.5, .25, .75]) {
    const target = await at(fraction);
    await page.mouse.click(target.x, target.y);
  }
  assert.equal(await page.getByTestId('arc-length-partial-marker').count(), 2);
  await coordinate('40,0');
  await page.getByText('Arc length dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const pointerSaved = JSON.parse(await page.evaluate(() => window.testSaved));
  const pointerDimension = pointerSaved.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'arc-length').at(-1);
  assert.ok(Math.abs(pointerDimension.span.start - .25) < .05);
  assert.ok(Math.abs(pointerDimension.span.end - .75) < .05);
  console.log('PASS actual source stroke and two finite-edge partial pointer picks');
  await page.locator('#new-native').click();
  const isolated = { ...drawing, entities: [dimensions[0]] };
  await page.locator('#file-input').setInputFiles({ name: 'length.cadstudio', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(isolated)) });
  await page.locator('[data-kind="dimension"]').waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-select').click();
  const curve = page.locator('[data-kind="dimension"] .geometry path').first();
  const hit = await curve.evaluate(path => {
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    return new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM());
  });
  await page.mouse.click(hit.x, hit.y);
  await page.getByTestId('edit-span-start').fill('0.3');
  await page.getByTestId('edit-arc-length-symbol').selectOption('before');
  await page.getByTestId('apply-geometry-edit').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  let edited = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(edited.entities[0].span.start, .3);
  assert.equal(edited.entities[0].symbol, 'before');
  await page.locator('#undo').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  edited = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.ok(Math.abs(edited.entities[0].span.start - .25) < 1e-10);
  assert.equal(edited.entities[0].symbol, 'above');
  console.log('PASS actual arc-length curve selection, span/symbol Properties and undo');
  console.log('PASS real ARC pick, reversed partial Coordinates, polyline segment command, symbol choices and native save');
  await context.close();
} finally {
  await browser.close();
}
