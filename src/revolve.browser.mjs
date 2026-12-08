// Browser check for the Revolve preview. Serve a production build and run:
//   CAD_BASE_URL=http://127.0.0.1:PORT/ node src/revolve.browser.mjs
// CAD_EVIDENCE_DIR (outside the checkout) receives screenshots when set.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { launchBrowser } from '../acceptance/browser-launch.mjs';

const base = process.env.CAD_BASE_URL || 'http://127.0.0.1:5179/';
const evidence = process.env.CAD_EVIDENCE_DIR;
const near = (actual, expected, relative = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= relative * Math.abs(expected), `${actual} is not within ${relative} of ${expected}`);

const browser = await launchBrowser();
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  await context.addInitScript(() => {
    window.showSaveFilePicker = async () => ({ createWritable: async () => ({
      write: async value => { window.testSaved = value; }, close: async () => {}, abort: async () => {},
    }) });
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(String(error)));
  // The app ships no favicon; the browser's own request for one is the only tolerated failure.
  const favicon = url => new URL(url, base).pathname === '/favicon.ico';
  page.on('console', entry => {
    if (entry.type() === 'error' && !favicon(entry.location().url)) errors.push(`${entry.text()} [${entry.location().url}]`);
  });
  context.on('response', response => {
    if (response.status() >= 400 && !favicon(response.url())) errors.push(`${response.status()} ${response.url()}`);
  });
  page.setDefaultTimeout(8000);
  await page.goto(base);
  await page.getByTestId('tool-revolve').waitFor();
  await page.getByTestId('grid-snap').uncheck();
  await page.getByTestId('object-snap').uncheck();

  const dialog = page.getByTestId('solid-dialog');
  const canvas = page.getByTestId('solid-canvas');
  const status = page.locator('#status');
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  const point = async value => {
    await page.locator('#coordinate-input').fill(value);
    await page.locator('#coordinate-input').press('Enter');
  };
  const save = async () => {
    await page.locator('#save-native').click();
    await page.getByText('Drawing saved.', { exact: true }).waitFor();
    return page.evaluate(() => window.testSaved);
  };
  const ready = () => page.locator('#solid-dialog[data-state="ready"]').waitFor({ timeout: 30000 });
  const volume = async () => Number(await dialog.getAttribute('data-volume'));
  const area = async () => Number(await dialog.getAttribute('data-surface-area'));
  const camera = async () => JSON.parse(await canvas.getAttribute('data-camera'));
  const frames = async () => Number(await canvas.getAttribute('data-frames'));
  const redrawn = async since => { await page.waitForFunction(
    count => Number(document.getElementById('solid-canvas').dataset.frames) > count, since); };
  const close = async () => {
    await page.getByTestId('solid-close').click();
    await dialog.waitFor({ state: 'hidden' });
  };
  // Fraction of canvas pixels that are not the background colour.
  const coverage = () => canvas.evaluate(element => {
    const copy = document.createElement('canvas');
    copy.width = element.width;
    copy.height = element.height;
    const pen = copy.getContext('2d');
    pen.drawImage(element, 0, 0);
    const { data } = pen.getImageData(0, 0, copy.width, copy.height);
    let lit = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (Math.abs(data[index] - 16) + Math.abs(data[index + 1] - 22) + Math.abs(data[index + 2] - 24) > 24) lit++;
    }
    return lit / (data.length / 4);
  });

  await command('rectangle 5,0 10,20');
  await page.getByTestId('entity-entity-1').waitFor({ state: 'attached' });
  await page.locator('#fit').click();
  const before = await save();

  // Typed command with an explicit profile ID: the canonical 5/10/20 bushing.
  await command('revolve entity-1 0,0 0,1');
  await ready();
  near(await volume(), 1500 * Math.PI);
  near(await area(), 2 * Math.PI * 15 * 20 + 2 * Math.PI * 75);
  const facts = await page.getByTestId('solid-facts').innerText();
  assert.match(facts, /Volume\s+4712\.38898 mm³/);
  assert.match(facts, /Surface area\s+2356\.19449 mm²/);
  assert.match(facts, /Centre of mass\s+0, 10, 0 mm/);
  assert.match(facts, /Extents\s+20, 20, 20 mm/);
  assert.match(facts, /4 faces/);
  assert.match(await dialog.innerText(), /not stored in the drawing/);
  assert.ok(Number(await canvas.getAttribute('data-triangles')) > 100);
  const shaded = await coverage();
  assert.ok(shaded > 0.08 && shaded < 0.9, `shaded fraction ${shaded}`);
  if (evidence) await page.screenshot({ path: join(evidence, 'revolve-bushing.png') });
  console.log(`PASS typed revolve builds the bushing: volume, area, facts and a shaded view (${(shaded * 100).toFixed(1)}% of the canvas)`);

  // Orbit, zoom, pan, standard views and keyboard.
  const box = await canvas.boundingBox();
  const centre = [box.x + box.width / 2, box.y + box.height / 2];
  const start = await camera();
  let count = await frames();
  await page.mouse.move(...centre);
  await page.mouse.down();
  await page.mouse.move(centre[0] + 80, centre[1] + 30, { steps: 4 });
  await page.mouse.up();
  await redrawn(count);
  const turned = await camera();
  assert.ok(Math.abs(turned.azimuth - (start.azimuth - 32)) < 0.01 && Math.abs(turned.elevation - (start.elevation + 12)) < 0.01);
  count = await frames();
  await page.mouse.wheel(0, -350);
  await redrawn(count);
  const zoomed = await camera();
  assert.ok(zoomed.zoom > turned.zoom * 1.3);
  count = await frames();
  await page.mouse.move(...centre);
  await page.keyboard.down('Shift');
  await page.mouse.down();
  await page.mouse.move(centre[0] + 40, centre[1], { steps: 2 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await redrawn(count);
  const panned = await camera();
  assert.ok(Math.abs(panned.panX - zoomed.panX - 80 / box.width) < 1e-3 && Math.abs(panned.panY - zoomed.panY) < 1e-3);
  assert.deepEqual([panned.azimuth, panned.elevation, panned.zoom], [zoomed.azimuth, zoomed.elevation, zoomed.zoom]);
  count = await frames();
  await page.getByTestId('solid-view-top').click();
  await redrawn(count);
  const top = await camera();
  assert.deepEqual([top.azimuth, top.elevation], [-90, 90]);
  // Seen from above, the bushing's 20 × 20 footprint is the profile strip and its mirror image.
  count = await frames();
  await page.getByTestId('solid-view-fit').click();
  await redrawn(count);
  assert.deepEqual([(await camera()).zoom, (await camera()).panX], [1, 0]);
  count = await frames();
  await canvas.focus();
  await page.keyboard.press('ArrowLeft');
  await redrawn(count);
  assert.equal((await camera()).azimuth, -75);
  count = await frames();
  await page.getByTestId('solid-edges').uncheck();
  await redrawn(count);
  await page.getByTestId('solid-view-iso').click();
  if (evidence) await page.screenshot({ path: join(evidence, 'revolve-bushing-no-edges.png') });
  await close();
  assert.equal(await save(), before, 'the preview does not change the drawing');
  assert.ok(await page.locator('#redo').isDisabled());
  console.log('PASS orbit, wheel zoom, Shift-pan, Top, Fit, arrow keys and edge toggle; closing leaves the drawing unchanged');

  // Pointer workflow: select the profile, choose Revolve, set a half turn, give the axis.
  const geometry = page.getByTestId('entity-entity-1').locator('.geometry').first();
  const pick = await geometry.evaluate(element => {
    const at = element.getPointAtLength(element.getTotalLength() * 0.1);
    const screen = new DOMPoint(at.x, at.y).matrixTransform(element.getScreenCTM());
    return { x: screen.x, y: screen.y };
  });
  await page.mouse.click(pick.x, pick.y);
  await page.getByTestId('tool-revolve').click();
  assert.match(await page.locator('body').innerText(), /Revolve · Specify the first point of the axis/);
  await page.getByTestId('revolve-angle').fill('180');
  await point('0,0');
  const drawing = await page.locator('#drawing').boundingBox();
  await page.mouse.move(drawing.x + drawing.width * 0.3, drawing.y + drawing.height * 0.3);
  await page.getByTestId('revolve-axis-preview').waitFor({ state: 'attached' });
  await point('0,1');
  await ready();
  near(await volume(), 750 * Math.PI);
  near(await area(), Math.PI * 15 * 20 + Math.PI * 75 + 2 * 100);
  assert.match(await page.getByTestId('solid-facts').innerText(), /Sweep\s+180°/);
  assert.match(await page.getByTestId('solid-facts').innerText(), /6 faces/);
  if (evidence) await page.screenshot({ path: join(evidence, 'revolve-half-bushing.png') });
  await close();
  // Closing releases the displayed mesh.
  await page.waitForFunction(() => document.getElementById('solid-canvas').dataset.triangles === '0');
  console.log('PASS pointer workflow with axis preview builds the 180° bushing');

  // Rejections leave the dialog closed and report the reason; the same worker then serves a retry.
  for (const [input, reason] of [
    ['revolve entity-1 7,0 7,1', /axis crosses the profile/],
    ['revolve entity-1 0,0 0,0', /axis points must be distinct/],
    ['revolve entity-1 0,0 0,1 400', /sweep angle/],
    ['revolve entity-9 0,0 0,1', /ID of a circle or closed polyline/],
    ['revolve 0,0', /Use revolve \[ID\] P1 P2 \[DEGREES\]/],
  ]) {
    await command(input);
    assert.equal(await status.getAttribute('data-error'), 'true', input);
    assert.match(await status.innerText(), reason);
    assert.equal(await dialog.evaluate(element => element.open), false, input);
  }
  await command('line 20,0 30,10');
  await command('revolve entity-2 0,0 0,1');
  assert.match(await status.innerText(), /circle or a closed polyline/);
  await command('circle 30,0 5');
  await command('revolve entity-3 0,0 0,1 90');
  await ready();
  near(await volume(), 2 * Math.PI ** 2 * 30 * 25 / 4);
  await close();
  console.log('PASS invalid axis, angle, ID, syntax and profile are rejected with reasons; a quarter torus then builds');

  // Closing during a build cancels it; the next request starts a fresh kernel.
  await command('revolve entity-3 0,0 0,1');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await command('revolve entity-3 0,0 0,1');
  await ready();
  near(await volume(), 2 * Math.PI ** 2 * 30 * 25);
  await close();
  console.log('PASS closing mid-build cancels; the next revolve succeeds');

  assert.deepEqual(errors, []);
  console.log(`PASS no page or console errors (${process.env.CAD_BROWSER || 'chromium'})`);
} finally {
  await browser.close();
}
