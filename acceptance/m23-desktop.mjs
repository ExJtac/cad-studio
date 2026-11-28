import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const app = await electron.launch({
  executablePath: resolve(process.env.CAD_DESKTOP_PATH || 'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),
  args: process.env.CAD_TEST_NO_SANDBOX === '1' ? ['--no-sandbox'] : [], timeout: 20000,
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  const seed = JSON.parse(await readFile('verification/m23-browser-seed.cadstudio', 'utf8'));
  seed.entities.find(entity => entity.id === 'lens').vertices[1].bulge = -.5;
  const seedFile = resolve('verification/m23-desktop-seed.cadstudio');
  await writeFile(seedFile, JSON.stringify(seed));
  await page.locator('#file-input').setInputFiles(seedFile);
  await page.getByTestId('entity-lens').waitFor();
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('dimradius arc 40,-10 1');
  await command('dimdiameter lens 5,-12 1 2');
  const target = resolve('verification/m23-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 11);
  const dimensions = saved.entities.filter(entity => entity.kind === 'dimension');
  assert.equal(dimensions.length, 2);
  assert.ok(dimensions.some(entity => entity.source.kind === 'arc' && entity.source.radius === 5));
  assert.ok(dimensions.some(entity => entity.source.kind === 'polyline-arc' && entity.source.bulge === -.5));
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-lens').waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged ARC and signed polyline radial dimensions, v11 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
