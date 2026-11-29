import { launchBrowser } from './browser-launch.mjs';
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
    return JSON.parse(await page.evaluate(() => window.testSaved));
  };
  await command('dimordinate x 10,20 90 @-3,4 @5,5 1');
  await page.getByText('Ordinate dimension created.', { exact: true }).waitFor();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('ordinate');
  await page.getByTestId('ordinate-axis').selectOption('x');
  await page.getByTestId('dimension-text-height').fill('1');
  for (const value of ['10,20', '@0,10', '@-3,4', '@5,5']) await point(value);
  await page.getByText('Ordinate dimension created.', { exact: true }).waitFor();
  let drawing = await save();
  assert.equal(drawing.version, 15);
  let dimensions = drawing.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'ordinate');
  assert.equal(dimensions.length, 2);
  assert.deepEqual(dimensions[0].datum, dimensions[1].datum);
  assert.deepEqual(dimensions[0].localFeature, dimensions[1].localFeature);
  assert.deepEqual(dimensions[0].localLeader, dimensions[1].localLeader);
  assert.deepEqual(dimensions[0].localFeature, { x: 4, y: 3 });
  assert.deepEqual(dimensions[0].localLeader, { x: 9, y: -2 });
  await page.locator('#new-native').click();
  await command('line 0,0 10,0');
  await page.locator('#fit').click();
  for (let index = 0; index < 4; index++) await page.locator('#zoom-out').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('ordinate');
  await page.getByTestId('ordinate-axis').selectOption('x');
  await page.locator('#grid-snap').uncheck();
  await page.locator('#object-snap').uncheck();
  const line = (await page.locator('[data-kind="line"] .geometry').getAttribute('points')).split(' ').map(value => value.split(',').map(Number));
  const canvas = await page.locator('#drawing').boundingBox();
  const scale = (line[1][0] - line[0][0]) / 10;
  const screen = (x, y) => [canvas.x + line[0][0] + x * scale, canvas.y + line[0][1] - y * scale];
  for (const [x, y] of [[0, 0], [10, 0], [5, 5], [10, 5]]) await page.mouse.click(...screen(x, y));
  await page.getByText('Ordinate dimension created.', { exact: true }).waitFor();
  drawing = await save();
  dimensions = drawing.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'ordinate');
  assert.equal(dimensions.length, 1);
  assert.ok(Math.abs(dimensions[0].localFeature.x - 5) < 2 / scale);
  await page.locator('#new-native').click();
  const isolated = { ...drawing, entities: [dimensions[0]] };
  await page.locator('#file-input').setInputFiles({ name: 'ordinate.cadstudio', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(isolated)) });
  await page.locator('[data-kind="dimension"]').waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-select').click();
  const leader = page.locator('[data-kind="dimension"] .geometry polyline').first();
  const leaderPoints = (await leader.getAttribute('points')).split(' ').map(value => value.split(',').map(Number));
  const view = await page.locator('#drawing').boundingBox();
  await page.mouse.click(view.x + (leaderPoints[0][0] + leaderPoints[1][0]) / 2, view.y + (leaderPoints[0][1] + leaderPoints[1][1]) / 2);
  await page.getByTestId('edit-local-feature').fill('7,5');
  await page.getByTestId('apply-geometry-edit').click();
  drawing = await save();
  assert.deepEqual(drawing.entities[0].localFeature, { x: 7, y: 5 });
  await page.locator('#undo').click();
  drawing = await save();
  assert.ok(Math.abs(drawing.entities[0].localFeature.x - 5) < 2 / scale);
  for (const [mode, expected] of [['ordinate', /datum \+X/i], ['angular-points', /first ray/i]]) {
    await page.getByTestId('tool-dimension').click();
    await page.getByTestId('dimension-mode').selectOption(mode);
    await point('0,0');
    await page.locator('#drawing-name').fill(`Changed during ${mode}`);
    await page.locator('#drawing-name').dispatchEvent('change');
    await point('2,0');
    assert.match(await page.locator('#status').innerText(), expected);
  }
  console.log('PASS local Properties edit/undo and ordinate/angular draft revision invalidation');
  console.log('PASS numeric/relative Coordinates parity and actual four-pointer ordinate creation');
  await context.close();
} finally {
  await browser.close();
}
