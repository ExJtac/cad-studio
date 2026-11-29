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
  await page.locator('#file-input').setInputFiles(resolve('verification/m23-browser-seed.cadstudio'));
  await page.getByTestId('entity-arc').waitFor();
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('dimjogged arc 30,-4 45,0 32,-2 1 angle 90');
  await command('dimjogged lens @0,-4 @10,0 @2,2 1 2 angle 90');
  const target = resolve('verification/m28-desktop-save.cadstudio');
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, target);
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(target, 'utf8'));
  assert.equal(saved.version, 16);
  const dimensions = saved.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'jogged-radius');
  assert.equal(dimensions.length, 2);
  assert.ok(dimensions.some(entity => entity.source.kind === 'arc' && entity.jogAngle === 90));
  assert.ok(dimensions.some(entity => entity.source.kind === 'polyline-arc' && entity.jogAngle === 90));
  await page.locator('#new-native').click();
  await page.locator('#file-input').setInputFiles(target);
  await page.getByTestId('entity-arc').waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), saved);
  console.log('PASS packaged ARC and polyline jogged-radius dimensions, v16 IPC save/reopen (OS save dialog stubbed)');
} finally {
  await app.close();
}
