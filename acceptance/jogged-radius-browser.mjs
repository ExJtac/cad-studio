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
  await page.locator('#file-input').setInputFiles({ name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m23-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('jogged-radius');
  await page.getByTestId('dimension-text-height').fill('1');
  await page.getByTestId('jogged-angle').fill('90');
  const circle = page.getByTestId('entity-circle').locator('.geometry');
  const point = await circle.evaluate(path => {
    const q = path.getPointAtLength(path.getTotalLength() / 4);
    return new DOMPoint(q.x, q.y).matrixTransform(path.getScreenCTM());
  });
  await page.mouse.click(point.x, point.y);
  const coordinate = async value => {
    await page.locator('#coordinate-input').fill(value);
    await page.locator('#coordinate-input').press('Enter');
  };
  await coordinate('50,-4');
  await coordinate('70,0');
  await coordinate('52,-2');
  await page.getByText('Jogged radius dimension created.', { exact: true }).waitFor();
  await page.locator('#command-input').fill('dimjogged arc 30,-4 45,0 32,-2 1 angle 90');
  await page.locator('#command-input').press('Enter');
  await page.getByText('Jogged radius dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(saved.version, 16);
  const dimensions = saved.entities.filter(e => e.kind === 'dimension' && e.mode === 'jogged-radius');
  assert.equal(dimensions.length, 2);
  assert.equal(dimensions[0].source.kind, 'circle');
  assert.equal(dimensions[1].source.kind, 'arc');
  assert.equal(dimensions[0].source.radius, 5);
  assert.equal(dimensions[1].source.radius, 5);
  assert.equal(dimensions[0].jogAngle, 90);
  await page.locator('#file-input').setInputFiles({ name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m23-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('jogged-radius');
  await page.getByTestId('jogged-angle').fill('90');
  const invalidGapSource = page.getByTestId('entity-arc').locator('.geometry');
  const invalidGapPoint = await invalidGapSource.evaluate(path => {
    const q = path.getPointAtLength(path.getTotalLength() / 2);
    return new DOMPoint(q.x, q.y).matrixTransform(path.getScreenCTM());
  });
  await page.mouse.click(invalidGapPoint.x, invalidGapPoint.y);
  await page.getByTestId('dimension-arc-gap').fill('-1');
  await page.getByTestId('dimension-mode').selectOption('radius');
  await page.getByTestId('dimension-mode').selectOption('jogged-radius');
  const circleAgain = await page.getByTestId('entity-circle').locator('.geometry').evaluate(path => {
    const q = path.getPointAtLength(path.getTotalLength() / 4);
    return new DOMPoint(q.x, q.y).matrixTransform(path.getScreenCTM());
  });
  await page.mouse.click(circleAgain.x, circleAgain.y);
  await coordinate('50,-4'); await coordinate('70,0'); await coordinate('52,-2');
  await page.getByText('Jogged radius dimension created.', { exact: true }).waitFor();
  console.log('PASS hidden invalid arc gap does not affect circle');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#file-input').setInputFiles({ name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m23-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('jogged-radius');
  await page.getByTestId('jogged-angle').fill('90');
  await page.getByTestId('grid-snap').uncheck();
  await page.getByTestId('object-snap').uncheck();
  const circleBox = await page.getByTestId('entity-circle').locator('.geometry').boundingBox();
  assert.ok(circleBox);
  const scale = circleBox.width / 10;
  const screen = (x, y) => ({ x: circleBox.x + circleBox.width / 2 + (x - 50) * scale, y: circleBox.y + circleBox.height / 2 - y * scale });
  const arcPath = page.getByTestId('entity-arc').locator('.geometry');
  const arcPoint = await arcPath.evaluate(path => {
    const q = path.getPointAtLength(path.getTotalLength() / 2);
    return new DOMPoint(q.x, q.y).matrixTransform(path.getScreenCTM());
  });
  await page.mouse.click(arcPoint.x, arcPoint.y);
  await page.getByTestId('dimension-arc-gap').fill('0');
  for (const [x, y] of [[30, -4], [40, 0], [32, -2]]) {
    const q = screen(x, y);
    await page.mouse.click(q.x, q.y);
  }
  await page.getByText('Jogged radius dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const pointerSaved = JSON.parse(await page.evaluate(() => window.testSaved));
  const pointerDimension = pointerSaved.entities.find(e => e.kind === 'dimension' && e.mode === 'jogged-radius');
  assert.equal(pointerDimension.source.kind, 'arc');
  // Pointer dispatch is quantized to CSS pixels; measure its tolerance in model units at this zoom.
  assert.ok(Math.abs(pointerDimension.aimDistance - 10) <= 2 / scale, `pointer distance ${pointerDimension.aimDistance}, scale ${scale}`);
  console.log('PASS actual source and O/P/J pointer picks');
  await page.locator('#command-input').fill('dimjogged lens @0,-4 @10,0 @2,2 1 2 angle 90');
  await page.locator('#command-input').press('Enter');
  await page.getByText('Jogged radius dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const seamSaved = JSON.parse(await page.evaluate(() => window.testSaved));
  const seam = seamSaved.entities.filter(e => e.kind === 'dimension' && e.mode === 'jogged-radius').at(-1);
  assert.equal(seam.source.kind, 'polyline-arc');
  assert.deepEqual(seam.source.start, { x: 10, y: 0 });
  assert.deepEqual(seam.source.end, { x: 0, y: 0 });
  assert.ok(Math.abs(seam.localOverride.y + 4) < 1e-8);
  assert.ok(Math.abs(seam.localJog.x - 2) < 1e-8);
  await page.locator('#new-native').click();
  const isolated = { ...seamSaved, entities: [seam] };
  await page.locator('#file-input').setInputFiles({ name: 'isolated.cadstudio', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(isolated)) });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-select').click();
  const curve = page.locator('[data-kind="dimension"] .geometry path').first();
  const hit = await curve.evaluate(path => {
    const q = path.getPointAtLength(path.getTotalLength() / 2);
    return new DOMPoint(q.x, q.y).matrixTransform(path.getScreenCTM());
  });
  await page.mouse.click(hit.x, hit.y);
  await page.getByTestId('edit-local-override').fill('0,-3');
  await page.getByTestId('edit-jog-side').selectOption('-1');
  await page.getByTestId('apply-geometry-edit').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  let edited = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(edited.entities[0].localOverride.y, -3);
  assert.equal(edited.entities[0].jogSide, -1);
  await page.locator('#undo').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  edited = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(edited.entities[0].jogSide, 1);
  assert.ok(Math.abs(edited.entities[0].localOverride.y + 4) < 1e-8);
  console.log('PASS relative closed-seam command, Properties and undo');
  console.log('PASS actual circle source, Coordinates and ARC command; native v16 save');
  await context.close();
} finally {
  await browser.close();
}
