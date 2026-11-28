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
  await page.locator('#file-input').setInputFiles(resolve('verification/m25-browser-seed.cadstudio'));
  await page.getByTestId('entity-circle').waitFor();
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('dimangular circle circle @20,0 @0,25 @10,10 1');
  await command('dimangular lines horizontal vertical @5,5 1');
  const target = resolve('verification/m25-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 13);
  const angles = saved.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'angular');
  assert.equal(angles.length, 2);
  assert.ok(angles.some(entity => entity.source.kind === 'circle-angle' && entity.source.second.y === 25));
  assert.ok(angles.some(entity => entity.source.kind === 'line-pair' && entity.placement.x === 45));
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-circle').waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged circle and line-pair angular dimensions, v13 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
