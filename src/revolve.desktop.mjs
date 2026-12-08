// Desktop check for the Revolve preview and stored solids: the Electron renderer loads the kernel from file://.
// Build first (npm run build), then run from the checkout:
//   node src/revolve.desktop.mjs                         unpackaged, dist/ through `electron .`
//   CAD_DESKTOP_PATH=/path/to/packaged/executable node src/revolve.desktop.mjs
// CAD_EVIDENCE_DIR (outside the checkout) receives a screenshot when set.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { _electron as electron } from '../acceptance/node_modules/playwright/index.mjs';

const evidence = process.env.CAD_EVIDENCE_DIR;
const packaged = process.env.CAD_DESKTOP_PATH;
const sandbox = process.env.CAD_TEST_NO_SANDBOX === '1' ? ['--no-sandbox'] : [];
const near = (actual, expected, relative = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= relative * Math.abs(expected), `${actual} is not within ${relative} of ${expected}`);

const app = await electron.launch(packaged
  ? { executablePath: resolve(packaged), args: sandbox, timeout: 20000 }
  : { executablePath: createRequire(import.meta.url)('electron'), args: ['.', ...sandbox], timeout: 20000 });
try {
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  page.on('console', entry => { if (entry.type() === 'error') errors.push(`${entry.text()} [${entry.location().url}]`); });
  page.setDefaultTimeout(8000);
  await page.getByTestId('tool-revolve').waitFor();
  assert.match(page.url(), /^file:/);

  const dialog = page.getByTestId('solid-dialog');
  const canvas = page.getByTestId('solid-canvas');
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  const ready = () => page.locator('#solid-dialog[data-state="ready"]').waitFor({ timeout: 30000 });

  await command('rectangle 5,0 10,20');
  await page.getByTestId('entity-entity-1').waitFor({ state: 'attached' });
  await command('revolve entity-1 0,0 0,1');
  await ready();
  near(Number(await dialog.getAttribute('data-volume')), 1500 * Math.PI);
  near(Number(await dialog.getAttribute('data-surface-area')), 2 * Math.PI * 15 * 20 + 2 * Math.PI * 75);
  assert.match(await page.getByTestId('solid-facts').innerText(), /4 faces/);
  assert.ok(Number(await canvas.getAttribute('data-triangles')) > 100);
  const frames = Number(await canvas.getAttribute('data-frames'));
  assert.ok(frames > 0);

  // Orbit changes the camera and redraws; the build is not repeated.
  const before = await canvas.getAttribute('data-camera');
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(count => Number(document.getElementById('solid-canvas').dataset.frames) > count, frames);
  assert.notEqual(await canvas.getAttribute('data-camera'), before);
  if (evidence) await page.screenshot({ path: join(evidence, `revolve-desktop-${packaged ? 'packaged' : 'unpackaged'}.png`) });
  await page.getByTestId('solid-close').click();
  await dialog.waitFor({ state: 'hidden' });

  await command('revolve entity-1 0,0 0,1 90');
  await ready();
  near(Number(await dialog.getAttribute('data-volume')), 375 * Math.PI);
  assert.match(await page.getByTestId('solid-facts').innerText(), /6 faces/);
  await page.getByTestId('solid-close').click();
  await dialog.waitFor({ state: 'hidden' });

  // A preview alone never edits the drawing: the rectangle is still the only undo step.
  const undo = page.getByTestId('undo');
  const tally = page.locator('#entity-count');
  assert.match(await tally.innerText(), /1 entity$/);

  // Add to drawing stores the solid as one undoable step; the stored solid rebuilds when viewed.
  await command('revolve entity-1 0,0 0,1 90');
  await ready();
  await page.getByTestId('solid-add').click();
  const solid = await dialog.getAttribute('data-solid-id');
  assert.match(solid, /^solid-\d+$/);
  await page.getByTestId('solid-close').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByTestId(`solid-row-${solid}`).waitFor();
  assert.match(await tally.innerText(), /1 entity · 1 solid$/);
  await page.getByTestId(`solid-open-${solid}`).click();
  await ready();
  near(Number(await dialog.getAttribute('data-volume')), 375 * Math.PI);
  assert.equal(await page.getByTestId('solid-add').isHidden(), true);
  if (evidence) await page.screenshot({ path: join(evidence, `solid-desktop-${packaged ? 'packaged' : 'unpackaged'}.png`) });
  await page.getByTestId('solid-close').click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByTestId(`solid-delete-${solid}`).click();
  await page.getByTestId(`solid-row-${solid}`).waitFor({ state: 'detached' });
  await undo.click();
  await page.getByTestId(`solid-row-${solid}`).waitFor();

  // The docked 3D view rebuilds the stored solid without a View click and follows Undo.
  const pane = page.locator('#model-view');
  const shown = wanted => page.waitForFunction(
    ids => document.getElementById('model-view').dataset.shown === ids, wanted, { timeout: 30000 });
  assert.equal(await pane.isVisible(), false);
  await page.getByTestId('model-toggle').click();
  await shown(solid);
  assert.equal(await pane.getAttribute('data-state'), 'ready');
  near(Number(await pane.getAttribute('data-volume')), 375 * Math.PI);
  await page.waitForFunction(() => Number(document.getElementById('model-canvas').dataset.triangles) > 0);
  assert.equal(await dialog.isVisible(), false);
  if (evidence) await page.screenshot({ path: join(evidence, `model-view-desktop-${packaged ? 'packaged' : 'unpackaged'}.png`) });

  // Undo everything so nothing is unsaved to prompt about on close: delete, add, rectangle.
  await undo.click();
  await page.getByTestId(`solid-row-${solid}`).waitFor({ state: 'detached' });
  await shown('');
  await page.waitForFunction(() => Number(document.getElementById('model-canvas').dataset.triangles) === 0);
  await page.getByTestId('model-close').click();
  await pane.waitFor({ state: 'hidden' });
  await undo.click();
  assert.equal(await page.getByTestId('entity-entity-1').count(), 0);
  assert.equal(await undo.isDisabled(), true);

  assert.deepEqual(errors, []);
  console.log(`PASS ${packaged ? 'packaged' : 'unpackaged'} Electron builds full and quarter bushings from file://, orbits, stores, views, deletes and undoes a solid, shows it in the docked 3D view, no page or console errors`);
} finally {
  await app.close();
}
