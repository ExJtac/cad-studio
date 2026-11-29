import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const app = await electron.launch({
  executablePath: resolve(process.env.CAD_DESKTOP_PATH || 'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),
  args: process.env.CAD_TEST_NO_SANDBOX === '1' ? ['--no-sandbox'] : [], timeout: 20000,
});
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(8000);
  await page.locator('#file-input').setInputFiles(resolve('verification/m30-browser-seed.cadstudio'));
  await page.getByTestId('entity-reference').waitFor({ state: 'attached' });
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('rectangle dimensions 0,0 2 2 fillet 1');
  await command('rectangle area 20,0 80 length 10 chamfer 1 2');
  const target = resolve('verification/m33-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 16);
  const dimensions = saved.entities.filter(entity => entity.kind === 'polyline');
  assert.equal(dimensions.length, 2);
  assert.ok(dimensions.some(entity => entity.closed && entity.vertices.length === 4 && entity.vertices.every(vertex => vertex.bulge !== 0)));
  assert.ok(dimensions.some(entity => entity.closed && entity.vertices.length === 8 && entity.vertices.every(vertex => vertex.bulge === 0)));
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-reference').waitFor({ state: 'attached' });
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged compacted fillet and area chamfer polylines, v16 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
