// Browser check for the Revolve preview, stored solids and the docked 3D view. Serve a production build and run:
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
  // The app ships no favicon; the browser's own request for one is the only tolerated failure.
  const favicon = url => new URL(url, base).pathname === '/favicon.ico';
  const watch = view => {
    view.on('pageerror', error => errors.push(String(error)));
    view.on('console', entry => {
      if (entry.type() === 'error' && !favicon(entry.location().url)) errors.push(`${entry.text()} [${entry.location().url}]`);
    });
  };
  const page = await context.newPage();
  watch(page);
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
  assert.match(await page.getByTestId('solid-note').innerText(), /until then the drawing is unchanged/);
  assert.equal(await page.getByTestId('solid-add').isEnabled(), true);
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

  // Stored solids. Add to drawing is one undoable change; the list, the file and the views follow it.
  const add = page.getByTestId('solid-add');
  const list = page.getByTestId('solids');
  const tally = page.locator('#entity-count');
  const row = id => page.getByTestId(`solid-row-${id}`);
  const withoutSolids = await save();
  assert.equal(JSON.parse(withoutSolids).version, 20);
  assert.deepEqual(JSON.parse(withoutSolids).solids, []);
  assert.match(await list.innerText(), /No solids/);
  await command('revolve entity-1 0,0 0,1 90');
  await ready();
  await add.click();
  const quarter = await dialog.getAttribute('data-solid-id');
  assert.match(quarter, /^solid-\d+$/);
  assert.equal(await add.isDisabled(), true);
  assert.equal(await add.innerText(), 'Added');
  assert.equal(await page.locator('#solid-title').innerText(), `Solid ${quarter}`);
  assert.match(await page.getByTestId('solid-status').innerText(), new RegExp(`Stored in the drawing as ${quarter}`));
  await close();
  await row(quarter).waitFor();
  assert.match(await row(quarter).innerText(), /revolve 90° · polyline/);
  assert.match(await tally.innerText(), /3 entities · 1 solid$/);
  const withQuarter = await save();
  const file = JSON.parse(withQuarter);
  assert.equal(file.entities.length, 3, 'adding a solid adds no entity');
  assert.deepEqual(file.solids, [{
    kind: 'revolve', id: quarter, layerId: '0',
    profile: { kind: 'polyline', closed: true, vertices: file.entities[0].vertices.map(({ point, bulge }) => ({ point, bulge })) },
    axisStart: { x: 0, y: 0 }, axisEnd: { x: 0, y: 1 }, angleDegrees: 90,
  }]);

  await page.getByTestId('undo').click();
  await row(quarter).waitFor({ state: 'detached' });
  assert.equal(await save(), withoutSolids, 'undo removes exactly the solid');
  await page.getByTestId('redo').click();
  await row(quarter).waitFor();
  assert.equal(await save(), withQuarter, 'redo restores exactly the solid');
  console.log('PASS Add to drawing stores the definition only, lists the solid, and is one undo/redo step');

  // Viewing a stored solid rebuilds it from the stored definition and changes nothing.
  await page.getByTestId(`solid-open-${quarter}`).click();
  await ready();
  near(await volume(), 375 * Math.PI);
  assert.match(await page.getByTestId('solid-facts').innerText(), /6 faces/);
  assert.equal(await add.isHidden(), true);
  assert.equal(await dialog.getAttribute('data-solid-id'), quarter);
  assert.match(await page.getByTestId('solid-note').innerText(), /rebuilt by the kernel each time it is viewed/);
  // The modal dialog owns the keyboard: shortcuts do not reach the drawing behind it.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Delete');
  if (evidence) await page.screenshot({ path: join(evidence, 'solid-stored-quarter.png') });
  await close();
  assert.equal(await save(), withQuarter, 'viewing a stored solid does not change the drawing');

  // The solid has its own profile: erasing the source entity leaves it intact.
  const source = await geometry.evaluate(element => {
    const at = element.getPointAtLength(element.getTotalLength() * 0.1);
    const screen = new DOMPoint(at.x, at.y).matrixTransform(element.getScreenCTM());
    return { x: screen.x, y: screen.y };
  });
  await page.mouse.click(source.x, source.y);
  await page.keyboard.press('Delete');
  await page.getByTestId('entity-entity-1').waitFor({ state: 'detached' });
  assert.deepEqual(JSON.parse(await save()).solids, file.solids);
  await page.getByTestId(`solid-open-${quarter}`).click();
  await ready();
  near(await volume(), 375 * Math.PI);
  await close();
  await page.getByTestId('undo').click();
  await page.getByTestId('entity-entity-1').waitFor({ state: 'attached' });
  console.log('PASS a stored solid rebuilds from its own definition, with or without the source entity');

  await command('revolve entity-3 0,0 0,1');
  await ready();
  await add.click();
  const torus = await dialog.getAttribute('data-solid-id');
  assert.notEqual(torus, quarter);
  await close();
  assert.match(await row(torus).innerText(), /revolve 360° · circle/);
  assert.match(await tally.innerText(), /3 entities · 2 solids$/);
  const withBoth = await save();

  // 2D outputs leave solids out and say so.
  for (const [button, text] of [
    ['export-dxf', /DXF export omitted 2 stored solids\. This export writes planar geometry only\./],
    ['export-svg', /2 stored solids are not included in SVG output/],
    ['export-pdf', /2 stored solids are not included in PDF output/],
  ]) {
    await page.locator('#export').click();
    const download = page.waitForEvent('download');
    await page.getByTestId(button).click();
    await (await download).cancel();
    await page.waitForFunction(pattern => new RegExp(pattern).test(document.getElementById('status').textContent), text.source);
    assert.equal(await status.getAttribute('data-error'), 'false');
  }
  console.log('PASS DXF, SVG and PDF exports report the solids they leave out');

  await page.getByTestId(`solid-delete-${quarter}`).click();
  await row(quarter).waitFor({ state: 'detached' });
  assert.match(await status.innerText(), new RegExp(`Solid ${quarter} deleted`));
  assert.deepEqual(JSON.parse(await save()).solids.map(item => item.id), [torus]);
  await page.getByTestId('undo').click();
  await row(quarter).waitFor();
  assert.equal(await save(), withBoth, 'undo restores the deleted solid in place');
  console.log('PASS Delete removes one solid and Undo restores it');

  // Reopen the saved file in a fresh page: both solids return and rebuild to the same measurements.
  const reopened = await context.newPage();
  watch(reopened);
  await reopened.goto(base);
  await reopened.getByTestId('tool-revolve').waitFor();
  const open = (view, name, text) => view.locator('#file-input').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  await open(reopened, 'solids.cadstudio', withBoth);
  await reopened.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  assert.match(await reopened.locator('#entity-count').innerText(), /3 entities · 2 solids$/);
  for (const [id, expected] of [[quarter, 375 * Math.PI], [torus, 2 * Math.PI ** 2 * 30 * 25]]) {
    await reopened.getByTestId(`solid-open-${id}`).click();
    await reopened.locator('#solid-dialog[data-state="ready"]').waitFor({ timeout: 30000 });
    near(Number(await reopened.getByTestId('solid-dialog').getAttribute('data-volume')), expected);
    await reopened.getByTestId('solid-close').click();
    await reopened.getByTestId('solid-dialog').waitFor({ state: 'hidden' });
  }
  await reopened.locator('#save-native').click();
  await reopened.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.equal(await reopened.evaluate(() => window.testSaved), withBoth, 'save, reopen, save is byte-identical');
  // A new solid in the reopened drawing does not reuse a stored ID.
  await reopened.locator('#command-input').fill('revolve entity-3 0,0 0,1 45');
  await reopened.locator('#command-input').press('Enter');
  await reopened.locator('#solid-dialog[data-state="ready"]').waitFor({ timeout: 30000 });
  await reopened.getByTestId('solid-add').click();
  const third = await reopened.getByTestId('solid-dialog').getAttribute('data-solid-id');
  assert.ok(![quarter, torus, 'entity-1', 'entity-2', 'entity-3'].includes(third), third);
  await reopened.getByTestId('solid-close').click();
  await reopened.close();
  console.log('PASS a saved drawing reopens with both solids, rebuilds them, and saves back byte-identical');

  // A file whose solid cannot be rebuilt, or a version 19 file that carries solids, is refused whole.
  const unbuildable = JSON.parse(withBoth);
  unbuildable.solids[0].axisStart = { x: 7, y: 0 };
  unbuildable.solids[0].axisEnd = { x: 7, y: 1 };
  for (const [text, reason] of [
    [JSON.stringify(unbuildable), new RegExp(`Solid "${quarter}" cannot be rebuilt\\..*axis crosses the profile`)],
    [JSON.stringify({ ...JSON.parse(withBoth), version: 19 }), /Unsupported field "solids"/],
  ]) {
    await open(page, 'bad.cadstudio', text);
    await page.waitForFunction(pattern => new RegExp(pattern).test(document.getElementById('status').textContent), reason.source);
    assert.equal(await status.getAttribute('data-error'), 'true');
    assert.equal(await save(), withBoth, 'a refused file leaves the open drawing unchanged');
  }
  // A version 19 file without solids still opens, and saves as version 20 with an empty solid list.
  const { solids: _solids, ...older } = JSON.parse(withBoth);
  const legacy = await context.newPage();
  watch(legacy);
  await legacy.goto(base);
  await legacy.getByTestId('tool-revolve').waitFor();
  await open(legacy, 'older.cadstudio', JSON.stringify({ ...older, version: 19 }));
  await legacy.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  assert.match(await legacy.getByTestId('solids').innerText(), /No solids/);
  assert.match(await legacy.locator('#entity-count').innerText(), /3 entities$/);
  await legacy.close();
  console.log('PASS unbuildable and mis-versioned solid files are refused without changing the drawing; version 19 files open');

  // The docked 3D view: every stored solid on a visible layer, rebuilt as soon as the drawing has it.
  const docked = await context.newPage();
  watch(docked);
  docked.setDefaultTimeout(8000);
  await docked.goto(base);
  await docked.getByTestId('tool-revolve').waitFor();
  const pane = docked.getByTestId('model-view');
  const modelCanvas = docked.getByTestId('model-canvas');
  const paneState = state => docked.locator(`#model-view[data-state="${state}"]`).waitFor({ timeout: 30000 });
  const shownIds = async () => (await pane.getAttribute('data-shown')).split(',').filter(Boolean);
  const shownAre = ids => docked.waitForFunction(expected => {
    const { state, shown } = document.getElementById('model-view').dataset;
    return state !== 'building' && shown === expected;
  }, ids.join(','), { timeout: 30000 });
  const paneVolume = async () => Number(await pane.getAttribute('data-volume'));
  const builds = async () => Number(await pane.getAttribute('data-builds') ?? 0);
  const modelCamera = async () => JSON.parse(await modelCanvas.getAttribute('data-camera'));
  const modelTriangles = async () => Number(await modelCanvas.getAttribute('data-triangles'));
  const modelRedrawn = async since => { await docked.waitForFunction(
    count => Number(document.getElementById('model-canvas').dataset.frames) > count, since); };
  const modelFrames = async () => Number(await modelCanvas.getAttribute('data-frames'));
  // The canvas reports what its last frame drew, so wait for the frame that follows a scene change.
  const drawnTriangles = async (least, most) => { await docked.waitForFunction(([low, high]) => {
    const drawn = Number(document.getElementById('model-canvas').dataset.triangles);
    return drawn >= low && drawn <= high;
  }, [least, most]); };
  const dockedSave = async () => {
    await docked.locator('#save-native').click();
    await docked.getByText('Drawing saved.', { exact: true }).waitFor();
    return docked.evaluate(() => window.testSaved);
  };
  const quarterVolume = 375 * Math.PI;
  const torusVolume = 2 * Math.PI ** 2 * 30 * 25;

  assert.equal(await pane.isVisible(), false, 'the 3D view is closed until asked for');
  const drawingWidth = (await docked.getByTestId('drawing').boundingBox()).width;
  await docked.getByTestId('model-toggle').click();
  await paneState('empty');
  assert.equal(await docked.getByTestId('model-toggle').getAttribute('aria-pressed'), 'true');
  assert.match(await docked.getByTestId('model-status').innerText(), /No solids in the drawing/);
  assert.ok((await docked.getByTestId('drawing').boundingBox()).width < drawingWidth, 'the 2D drawing shares the workspace');
  assert.equal(await builds(), 0, 'an empty drawing asks nothing of the kernel');

  // Opening a drawing rebuilds every solid at once: no View click is needed.
  await open(docked, 'solids.cadstudio', withBoth);
  await docked.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  await shownAre([quarter, torus]);
  await paneState('ready');
  near(await paneVolume(), quarterVolume + torusVolume);
  assert.equal(await builds(), 2);
  assert.match(await docked.getByTestId('model-status').innerText(), /^2 solids shown · total volume [\d.]+ mm³\.$/);
  assert.equal(await docked.getByTestId('solid-dialog').isVisible(), false);
  const bothTriangles = await modelTriangles();
  assert.ok(bothTriangles > 0);
  const paneCoverage = () => modelCanvas.evaluate(element => {
    const copy = document.createElement('canvas');
    copy.width = element.width;
    copy.height = element.height;
    const pen = copy.getContext('2d');
    pen.drawImage(element, 0, 0);
    const { data } = pen.getImageData(0, 0, copy.width, copy.height);
    let drawn = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (Math.abs(data[index] - 16) + Math.abs(data[index + 1] - 22) + Math.abs(data[index + 2] - 24) > 24) drawn++;
    }
    return drawn / (data.length / 4);
  });
  await modelRedrawn(0);
  assert.ok(await paneCoverage() > 0.05, 'the solids are drawn');
  assert.equal(await dockedSave(), withBoth, 'showing the solids does not change the drawing');
  if (evidence) await docked.screenshot({ path: join(evidence, `m63-model-view-${process.env.CAD_BROWSER || 'chromium'}.png`) });
  console.log('PASS the 3D view rebuilds every stored solid when a drawing opens and leaves the file unchanged');

  // The view follows delete, undo and redo. Orbit angles survive; a rebuilt solid comes from the cache.
  await docked.getByTestId('model-view-top').click();
  const startFrames = await modelFrames();
  await modelCanvas.focus();
  await docked.keyboard.press('ArrowLeft');
  await modelRedrawn(startFrames);
  const paneTurned = await modelCamera();
  assert.equal(paneTurned.elevation, 90);
  assert.equal(await dockedSave(), withBoth, 'orbit keys in the 3D view do not edit the drawing');
  await docked.getByTestId(`solid-delete-${quarter}`).click();
  await shownAre([torus]);
  near(await paneVolume(), torusVolume);
  await drawnTriangles(1, bothTriangles - 1);
  assert.deepEqual(await modelCamera(), { ...paneTurned, zoom: 1, panX: 0, panY: 0 }, 'a changed scene is refitted at the same angles');
  await docked.getByTestId('undo').click();
  await shownAre([quarter, torus]);
  near(await paneVolume(), quarterVolume + torusVolume);
  await drawnTriangles(bothTriangles, bothTriangles);
  await docked.getByTestId('redo').click();
  await shownAre([torus]);
  await docked.getByTestId('undo').click();
  await shownAre([quarter, torus]);
  assert.equal(await builds(), 2, 'undo and redo reuse the solids already built');
  console.log('PASS the 3D view follows delete, undo and redo without rebuilding');

  // A hidden layer hides its solids from the 3D view, not from the drawing.
  await docked.getByRole('button', { name: 'Hide layer 0' }).click();
  await paneState('empty');
  assert.deepEqual(await shownIds(), []);
  assert.match(await docked.getByTestId('model-status').innerText(), /No solid is on a visible layer\. 2 solids on hidden layers are not shown\./);
  await drawnTriangles(0, 0);
  assert.match(await docked.locator('#entity-count').innerText(), /2 solids$/);
  await docked.getByRole('button', { name: 'Show layer 0' }).click();
  await shownAre([quarter, torus]);
  assert.equal(await builds(), 2);
  console.log('PASS solids on a hidden layer leave the 3D view and return when the layer is shown');

  // A solid added from the preview appears beside the others.
  const ring = JSON.parse(withBoth).entities.find(entity => entity.kind === 'circle');
  await docked.locator('#command-input').fill(`revolve ${ring.id} 0,0 0,1 90`);
  await docked.locator('#command-input').press('Enter');
  await docked.locator('#solid-dialog[data-state="ready"]').waitFor({ timeout: 30000 });
  assert.deepEqual(await shownIds(), [quarter, torus], 'a preview is not in the 3D view');
  await docked.getByTestId('solid-add').click();
  const added = await docked.getByTestId('solid-dialog').getAttribute('data-solid-id');
  await docked.getByTestId('solid-close').click();
  await shownAre([quarter, torus, added]);
  near(await paneVolume(), quarterVolume + torusVolume * 1.25);
  assert.equal(await builds(), 3);
  assert.match(await docked.getByTestId('model-status').innerText(), /^3 solids shown/);
  await docked.getByTestId('undo').click();
  await shownAre([quarter, torus]);
  console.log('PASS a solid added from the preview joins the 3D view and Undo removes it');

  // Closing the view gives the workspace back; reopening rebuilds from the drawing.
  await docked.getByTestId('model-close').click();
  await pane.waitFor({ state: 'hidden' });
  assert.equal(await docked.getByTestId('model-toggle').getAttribute('aria-pressed'), 'false');
  assert.equal((await docked.getByTestId('drawing').boundingBox()).width, drawingWidth);
  await docked.getByTestId('model-toggle').click();
  await shownAre([quarter, torus]);
  near(await paneVolume(), quarterVolume + torusVolume);
  assert.equal(await dockedSave(), withBoth);
  await docked.close();
  console.log('PASS the 3D view closes and reopens without changing the drawing');

  assert.deepEqual(errors, []);
  console.log(`PASS no page or console errors (${process.env.CAD_BROWSER || 'chromium'})`);
} finally {
  await browser.close();
}
